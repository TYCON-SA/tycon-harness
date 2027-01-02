'use strict';
/**
 * run-mode.js — los pasos, el orden y los topes de una corrida con historia según el modo de trabajo que eligió el dev.
 *
 * El modo sale del registro aceptado de la rama (scripts/lib/work-mode-choice.js `read`, contra `origin/main`): nunca de
 * un argumento, de `marker.js set` ni de un archivo que el agente pueda escribir. Sin registro aceptado no responde nada
 * y todo es como hoy. Con registro, el marcador guarda `workMode: { id, nombre, huella_modo, tanda, pasos, topes, checks }`;
 * los frenos de cada edición o cierre de turno leen sólo eso, y los que corren al cerrar un paso sincronizan antes.
 * `checks` son las casillas de los controles de adentro de cada paso: los frenos las leen sólo por `checkOn` (o, al pasar
 * a `done` sin corrida viva, por `checkOnStamp`), nunca del registro ni de la copia.
 *
 * El núcleo no se apaga: el arranque, programar, las pruebas y guardar están aunque la copia del modo diga `on: false`, y
 * si el cambio toca quién ve qué dato, borra datos o no se puede medir, vuelven los revisores aunque el modo no los tenga.
 *
 * La constancia del modo: `sync` deja en el repo de la historia `.tycon/work-mode-choices/historias/<huella>.json` con
 * una copia del registro que la respalda, para que el paso a `done` después del merge (sin corrida) sepa si el modo tenía
 * «Probar en vivo». Sin `workMode`, la borra. La cuida el mismo freno que la carpeta del registro.
 *
 *   stepsFor(copia, { log })          los ids de steps.js que corren, en su orden; el núcleo siempre
 *   requiresFor(copia, paso)          lo que pide ORDER_REQUIRES, salteando los pasos que el modo no tiene
 *   topesOf(copia)                    { reviewers, 'plan-review' (null si no está), 'run-tests' }
 *   workModeOf(registro)              lo que guarda el marcador
 *   capOf(marker, paso)               { value, source: 'modo' } o null
 *   has(marker, paso)                 ¿la corrida hace ese paso? (sin modo: sí)
 *   checkOn(marker, casilla)          ¿corre la casilla? true/false con modo, null sin modo (el freno hace lo de hoy)
 *   checkOnStamp({ storyPath, marker, casilla })  lo mismo al pasar a `done`: la corrida viva o la constancia de cada tanda
 *   checksOf(copia, { conHistoria })  las casillas que ya deciden algo, con su estado (si, no, no-aplica), para mostrarlas
 *   flagCheck(marker, casilla, bandera)  { accion: 'refuse' | 'redundant' | null, texto }: una bandera de salteo frente a la casilla
 *   qaGuideModeFor(marker, modoDelRepo)  el modo de la guía para el tester (auto, off, always) con la casilla
 *   modeOf({ repo, tanda, casa })     el registro vigente aceptado, o null
 *   sync(marker, o)                   { marker, entraron, salieron }: el marcador con el modo del registro, y la constancia
 *   pideModo(marker, { sesion })      la pausa de una corrida abierta sin modo cuando su repo ya los tiene, o null
 *   modoAlArrancar({ eleccion, vigente })  la pausa del arranque (`modo-sin-historia`, `modo-sin-elegir`) o null
 *   buscarEnCorrida(o, senales)       las señales del núcleo en el diff de la corrida (source-signals.js)
 *   nucleo(marker, { log, step })     el marcador con los revisores sumados por el núcleo, si hace falta
 *   addCore(marker, hallazgos, o)     lo mismo, con los hallazgos ya medidos
 *   stampPath / stampedSteps / checkStamp / liveCheckOff / leerTandasDe / tandasDe   la constancia y el paso a `done`
 *   modoQuePide({ marker, storyPath, regla })  el modo por el que el portón pide algo que el de la corrida no tiene, o null
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const S = require('./steps.js');
const RF = require('./run-facts.js');
const { isInside, spawnGit } = require('./path-resolver.js');
const WMC = () => require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const WM = () => require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));

const CORE = Object.freeze(S.STEPS.filter((s) => s.mode && s.mode.core).map((s) => s.id));
const IDS = S.STEPS.map((s) => s.id);
const isFlag = (id) => Boolean(S.byId(id) && S.byId(id).flag);
const STAMP_DIR = path.join('.tycon', 'work-mode-choices', 'historias');
const STAMP_VERSION = 1;
// `sumados`, sólo si hay: los pasos que se le sumaron a la corrida y el modo no trae. Los lee el portón (work-mode-gate.js).
// `base`, si se sabe: el commit desde donde midió la primera corrida de la historia en la rama (`runBase`)
const STAMP_KEYS = Object.freeze(['version', 'historia', 'tanda', 'cambio', 'modo', 'nombre', 'huella_modo', 'pasos', 'registro', 'en']);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const ordered = (ids) => IDS.filter((id) => ids.includes(id));
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };

/** Un renglón en un registro de la máquina (`gates.log`, `bypass.log`). Nunca tira. */
function appendLine(file, obj) {
  try {
    const dir = require('./state-dir.js').stateDir();
    if (file === 'bypass.log') {
      require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-log.js')).appendEscape(dir, { ts: new Date().toISOString(), ...obj }, { aviso: 'run-mode' });
      return;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, file), `${JSON.stringify({ ts: new Date().toISOString(), ...obj })}\n`);
  } catch (_) { /* un registro que no se escribe no frena la corrida */ }
}
const gatesLog = (obj) => appendLine('gates.log', obj);
const bypassLog = (obj) => appendLine('bypass.log', obj);

function git(cwd, args) {
  const r = spawnGit(String(cwd), args, { timeout: 'none', maxBuffer: 1024 * 1024,
    env: require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre() });
  return r.status === 0 ? r.stdout : null;
}
const branchOf = (repo) => { const r = repo ? git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']) : null; return r ? r.trim() : null; };

// --- los pasos ---------------------------------------------------------------------------------------------------------

function stepsFor(copia, { log } = {}) {
  const pasos = new Set(WM().stepsOf(copia));
  for (const id of CORE) {
    if (pasos.has(id)) continue;
    pasos.add(id);
    if (log) log({ name: 'mode-core-kept', status: 'ok', step: id, modo: copia && copia.id });
  }
  return ordered([...pasos]);
}

function requiresFor(copia, paso) { return requiresIn(stepsFor(copia), paso); }

/** Lo que pide `paso` entre los `pasos` de la corrida (los de `marker.workMode.pasos`): el orden de hoy, sin los que faltan. */
function requiresIn(lista, paso) {
  const pasos = new Set(lista);
  const out = [];
  const ver = (p, vistos) => {
    for (const r of S.ORDER_REQUIRES[p] || []) {
      if (vistos.has(r)) continue;
      vistos.add(r);
      if (pasos.has(r)) out.push(r); else ver(r, vistos);
    }
  };
  ver(paso, new Set());
  return [...new Set(out)];
}

function topesOf(copia) {
  const st = (copia && copia.steps) || {};
  const n = (id) => (st[id] && Number.isInteger(st[id].max_rounds) ? st[id].max_rounds : null);
  return { reviewers: n('reviewers'), 'plan-review': st['plan-review'] && st['plan-review'].on === true ? n('plan-review') : null, 'run-tests': n('run-tests') };
}

/** El `workMode` del marcador: sale de la copia completa del registro, con lo que esta versión conoce. */
function workModeOf(registro, { log } = {}) {
  const reg = WMC().withFullCopy(registro, { log });
  const wm = { id: reg.modo, nombre: reg.nombre, huella_modo: reg.huella_modo, en: reg.en, tanda: reg.tanda == null ? null : String(reg.tanda),
    pasos: stepsFor(reg.copia, { log }), topes: topesOf(reg.copia), checks: checksOfCopia(reg.copia) };
  // las acciones extra de la copia, por paso y momento (lib/extra-actions.js, la única que lee `actions`): sólo si hay
  const acciones = require('./extra-actions.js').momentsOf(reg.copia);
  if (Object.keys(acciones).length) wm.acciones = acciones;
  return wm;
}

/** El nombre de un paso para la persona: el del modo («Programar»), o el de steps.js si el modo no lo tiene. */
function stepName(id) {
  const m = WM().MODE_STEPS.find((s) => s.id === id);
  if (m) return m.name;
  const s = S.byId(id);
  return (s && (s.name || s.label)) || String(id);
}

// `capOf`, `has` y la casilla de `checkOn` sólo leen `marker.workMode`: viven en run-facts.js, que cargan los frenos sin
// subir al pipeline. Acá se devuelven los mismos.
const { capOf, has, checkDef, exigirCasilla } = RF;

// --- las casillas de adentro de cada paso ------------------------------------------------------------------------------

/**
 * `{ <casilla>: booleano }` con todas: el valor de la copia, y `false` si el modo no tiene el paso de la casilla. «Revisar
 * el plan» no está entre los pasos de la corrida (corre adentro de «Aprobar el plan»): lo dice la copia.
 */
function checksOfCopia(copia) {
  const pasos = new Set(stepsFor(copia));
  const st = (copia && copia.steps) || {};
  return Object.fromEntries(WM().MODE_CHECKS.map((c) => [c.id,
    Boolean(st[c.step] && (pasos.has(c.step) || st[c.step].on === true) && st[c.step].checks && st[c.step].checks[c.id] === true)]));
}

/**
 * ¿Corre la casilla en esta corrida? La respuesta es la de run-facts.js `checkOn`; acá, sin `log`, una casilla faltante
 * se anota en `gates.log`.
 */
function checkOn(marker, casilla, { log = gatesLog } = {}) {
  return RF.checkOn(marker, casilla, { log });
}

/** ¿Se pide la maqueta? La respuesta es la de run-facts.js `asksMockup`; acá, la casilla que le falta a una corrida se anota en `gates.log`. */
const asksMockup = (q) => RF.asksMockup({ log: gatesLog, ...q });

/**
 * La casilla al pasar una historia a `done`: la corrida viva de esa historia manda; si no, la constancia del modo de
 * cada tanda. `false` sólo si está apagada en todas; `true` si alguna la tiene prendida; `null` si falta o no vale una
 * constancia, o la historia no se puede leer (el freno hace lo de hoy).
 */
function checkOnStamp({ storyPath, marker = null, casilla, log = gatesLog } = {}) {
  exigirCasilla(casilla);
  if (!storyPath) return null;
  const vivo = Boolean(marker && marker.workMode && marker.storyPath && real(marker.storyPath) === real(storyPath));
  const leidas = leerTandasDe(storyPath);
  if (!leidas.ok) return null;
  const tandaViva = vivo ? (marker.batch == null ? null : String(marker.batch)) : undefined;
  let prendida = false;
  for (const t of leidas.tandas.length ? leidas.tandas : [null]) {
    if (vivo && t === tandaViva) {
      if (checkOn(marker, casilla, { log }) !== false) prendida = true;
      continue;
    }
    const s = stampedSteps({ storyPath, tanda: t });
    if (!s.ok) return null;
    if (s.checks[casilla] !== false) prendida = true;
  }
  return prendida;
}

/**
 * Las casillas de una copia que ya deciden algo, en el orden de `MODE_CHECKS`, con su estado (`si`, `no`, `no-aplica`). Las
 * que necesitan una historia no aplican si no la hubo (`conHistoria`); sin ese dato, si el modo no la lleva.
 */
function checksOf(copia, { conHistoria = !noHistoria(copia) } = {}) {
  const valores = checksOfCopia(copia);
  return WM().MODE_CHECKS.filter((c) => !c.onlyData).map((c) => ({ id: c.id, nombre: c.name, paso: c.step,
    estado: !conHistoria && c.needsStory ? 'no-aplica' : (valores[c.id] ? 'si' : 'no') }));
}

/**
 * Una bandera de la corrida que pide saltear una casilla: `{ accion: 'refuse' }` con la casilla prendida (sólo se
 * saltea cambiando de modo, y queda su renglón), `{ accion: 'redundant' }` con la casilla apagada (el control no corre), o
 * `{ accion: null }` sin modo (lo de hoy). Se pregunta antes de pedir o mostrar una firma.
 */
function flagCheck(marker, casilla, bandera, { log = gatesLog } = {}) {
  const on = checkOn(marker, casilla, { log });
  if (on === null) return { accion: null, texto: null };
  const wm = marker.workMode;
  const modo = wm.nombre || wm.id;
  const nombre = checkDef(casilla).name;
  if (on === false) return { accion: 'redundant', texto: `con el modo ${modo}, ${nombre} no corre: la bandera sobra (${bandera})` };
  log({ name: 'mode-check-flag-refused', status: 'blocked', casilla, bandera, modo: wm.id || null, repo: marker.repoPath || null,
    rama: branchOf(marker.repoPath), story: marker.storyId || null });
  return { accion: 'refuse', texto: `con el modo ${modo}, ${nombre} no se saltea: sólo cambiando de modo (${bandera}). No se escribió nada.` };
}

/** El modo de la guía para el tester: con modo de trabajo, la casilla (el repo sólo suma con `always`); sin modo, el del repo. */
function qaGuideModeFor(marker, modoDelRepo) {
  const on = checkOn(marker, 'tester_guide');
  if (on === null) return modoDelRepo;
  if (modoDelRepo === 'always') return 'always';
  return on ? 'auto' : 'off';
}

/** Un renglón `mode-check` por cada casilla apagada del modo nuevo (al entrar o cambiar de huella; nunca en cada pasada). */
function anotarCasillasApagadas(wm, donde, log) {
  for (const c of WM().MODE_CHECKS) {
    if (c.onlyData || wm.checks[c.id] === true) continue;
    log({ name: 'mode-check', status: 'ok', casilla: c.id, estado: 'apagada', paso: c.step, modo: wm.id, ...donde });
  }
}

// --- el registro -------------------------------------------------------------------------------------------------------

/**
 * El registro vigente para leer el modo: con la copia completa, la misma que usa la corrida. Lo que se completó lo anota
 * `sync`; la constancia guarda el registro tal como se escribió (`writtenRecord`).
 */
function modeOf(o) {
  const reg = writtenRecord(o);
  return reg && WMC().withFullCopy(reg);
}

/**
 * El registro vigente de la rama del repo, o null. Sólo cuentan los aceptados cuyo `cambio` es la rama de ahora: uno de
 * otra rama que llegó al árbol (un merge, un cherry-pick) no le cambia el modo a la corrida. Sin rama (HEAD suelto),
 * ninguno. Si leerlo falla, la corrida sigue como sin registro y queda `mode-read-failed`.
 *
 * Con `corrida` (el `workMode` que ya tiene) y su registro perdido o ilegible, `SIGUE`: ni uno sin persona ni uno
 * de antes le cambian el modo. El que una persona elige después, sí. Lo que no contó queda en `mode-kept`.
 *
 * Con `historia`, sólo los que valen para ella (`paraLaHistoria`): el de un arreglo de la misma rama no se lo baja.
 * `arranca`: la corrida todavía no cerró ningún paso.
 *
 * Con `alAbrir` (un arreglo sin historia), uno ilegible escrito después del que vale cuenta como no poder leer: puede ser el
 * que la persona acaba de elegir. El que se elige después manda, aunque el roto siga ahí.
 */
const SIGUE = 'sigue';
function writtenRecord({ repo, tanda = null, casa, log = gatesLog, corrida = null, historia = null, arranca = false, alAbrir = false } = {}) {
  if (!repo) return null;
  const t = tanda == null ? null : String(tanda);
  const queda = (modo, motivo) => log({ name: 'mode-kept', status: 'warning', repo, tanda: t, modo, motivo });
  try {
    const r = WMC().read({ repo, tanda: t, ...(casa ? { casa } : {}) });
    const todos = (r && r.aceptados) || [];
    const aceptados = historia ? paraLaHistoria(todos, { historia, corrida, arranca }) : todos;
    const roto = ((r && r.rechazados) || []).find((x) => x.ilegible);
    if (!aceptados.length) {
      if (roto) throw new Error(`no pude leer ${path.basename(roto.archivo)}`);
      if (corrida && todos.length) throw new Error('su registro no está, y el que hay es de un arreglo sin historia');
      return null;
    }
    const rama = branchOf(repo);
    const deLaRama = rama && rama !== 'HEAD' ? aceptados.filter((x) => x && x.cambio === rama) : [];
    if (deLaRama.length < aceptados.length) {
      log({ name: 'mode-other-branch', status: 'warning', repo, rama: rama || null, tanda: t, otros: aceptados.length - deLaRama.length });
    }
    const [vale = null] = WMC().vigentesDe(deLaRama);
    const masNuevo = alAbrir && WMC().ilegibleDespues(r.rechazados, vale);
    if (masNuevo) throw new Error(`no pude leer ${path.basename(masNuevo.archivo)}`);
    if (corrida && (vale || roto) && !deLaRama.some((x) => x.huella_modo === corrida.huella_modo)
      && (!vale || vale.como === 'sin-persona' || Date.parse(vale.en) < Date.parse(corrida.en))) {
      queda(corrida.id, roto ? `no pude leer ${path.basename(roto.archivo)}` : 'su registro no está, y el que hay no lo eligió una persona o es de antes');
      return SIGUE;
    }
    if (corrida && vale && roto) queda(vale.modo, `no pude leer ${path.basename(roto.archivo)}`);
    if (vale && vale !== deLaRama[deLaRama.length - 1]) queda(vale.modo, 'llegó uno que no eligió una persona y pide menos');
    if (vale && todos.some((x) => !aceptados.includes(x) && x.cambio === rama && Date.parse(x.en) > Date.parse(vale.en))) queda(vale.modo, 'el de un arreglo de la misma rama no pide más, y no es el de la historia');
    return vale;
  } catch (e) {
    if (corrida) { queda(corrida.id, String((e && e.message) || e).split('\n')[0]); return SIGUE; }
    log({ name: 'mode-read-failed', status: 'warning', repo, tanda: t, error: String((e && e.message) || e).split('\n')[0] });
    return null;
  }
}

/**
 * De los registros de la rama, los que valen para `historia`: los que se eligieron con ella, el que ya lleva la corrida, y de
 * los demás, los de antes y los que piden más: uno con los mismos pasos puede tener otra prioridad y otros topes. Si ninguno
 * es de ella, un modo sin historia es de un arreglo o de otra, y no cuenta. Salvo para la que `arranca` en una rama que
 * empezó sin historia: sigue con el que ya eligió la persona, si es lo único que hay.
 */
function paraLaHistoria(todos, { historia, corrida, arranca }) {
  const valen = todos.filter((x) => !(noHistoria(x.copia) && (x.como === 'sin-persona' || (x.historia && x.historia !== historia))));
  const suyos = valen.filter((x) => x.historia === historia || (corrida && x.en === corrida.en && x.huella_modo === corrida.huella_modo));
  const [suyo] = WMC().vigentesDe(suyos);
  if (suyo) return valen.filter((x) => suyos.includes(x) || Date.parse(x.en) < Date.parse(suyo.en) || WMC().pideMas(suyo.copia, x.copia));
  const conHistoria = valen.filter((x) => !noHistoria(x.copia));
  return conHistoria.length || !arranca ? conHistoria : valen;
}

/** Lo que lee la persona cuando la corrida pierde su modo `nombre`: por qué pide todos los pasos y cómo recuperarlo. */
function avisoDeModoPerdido(nombre, rama) {
  const conRama = rama && rama !== 'HEAD';
  const porque = conRama ? `no encuentro su registro en la rama «${WMC().una(rama, 120)}»` : 'la copia no está en una rama';
  const vuelta = conRama ? 'Si la rama cambió de nombre, devolvele el de antes (git branch -m <nombre de antes>)' : 'Volvé a la rama de la ejecución';
  return `MODO: esta ejecución perdió su modo («${WMC().una(nombre, 60)}»): ${porque}, y ahora pide todos los pasos. ${vuelta} y corré \`pipeline.js next\`: si pregunta el modo, elegilo de nuevo. Con código ya escrito puede no aceptar uno que pida menos.`;
}

/**
 * El marcador con el modo del registro vigente: `workMode`, `stepsPending` = los pasos del modo que no están hechos (sin
 * los de bandera), y la constancia al día. Sin registro, un marcador que tenía modo vuelve a los pasos de hoy, y se dice
 * por la salida de errores; una parte nueva de la historia que todavía no eligió el suyo no lo perdió.
 */
function sync(marker, o = {}) {
  if (!marker || marker.stepScheme !== S.SCHEME || !marker.repoPath) return { marker, entraron: [], salieron: [] };
  const log = o.log || gatesLog;
  const tanda = marker.batch == null ? null : String(marker.batch);
  const antes = marker.workMode || null;
  // una parte nueva de la historia trae su propio modo: no se compara con el de la anterior
  const corrida = antes && (antes.tanda == null ? null : antes.tanda) === tanda ? antes : null;
  const reg = writtenRecord({ repo: marker.repoPath, tanda, casa: o.casa, log, corrida, historia: marker.storyId ? String(marker.storyId) : null,
    arranca: !antes && !(marker.stepsCompleted || []).length });
  const hechos = new Set((marker.stepsCompleted || []).map(String));
  const out = { ...marker };
  const actuales = (out.stepsPending || []).map(String);
  const donde = { repo: marker.repoPath, rama: branchOf(marker.repoPath), tanda };
  if (!reg) {
    delete out.workMode;
    let entraron = [];
    if (antes) {
      entraron = S.STEPS.filter((s) => !s.flag && !hechos.has(s.id) && !actuales.includes(s.id)).map((s) => s.id);
      out.stepsPending = ordered([...actuales, ...entraron]);
      log({ name: 'mode-changed', status: 'ok', ...donde, de: antes.id, a: null, entraron, salieron: [] });
      if (corrida) console.error(avisoDeModoPerdido(antes.nombre, donde.rama));
    }
    writeStamp(out, null, { log });
    return { marker: out, entraron, salieron: [] };
  }
  const wm = reg === SIGUE ? { ...antes } : workModeOf(reg, { log });
  // una corrida nueva de la misma historia en la misma rama sigue con lo que ya se le sumó, y con la base de la primera
  const previa = antes ? null : previousStamp({ repo: marker.repoPath, storyPath: marker.storyPath, tanda });
  // un modo que aparece con la corrida empezada (su registro no se podía leer al arrancar) saca pasos: también ahí cuenta lo
  // que la rama ya traía. La base se cambia en el marcador de quien llama, que es el que se guarda
  const empezada = !antes && (marker.stepsCompleted || []).length && marker.baseSha;
  // dónde estaba la rama al arrancar: lo que sigue igual que ahí no lo tocó la corrida, aunque la base sea más vieja
  // (undeclared-changes.js). Empezada sin modo, es su base; al arrancar, la punta
  const startHead = antes ? antes.startHead : (empezada ? marker.baseSha : (git(marker.repoPath, ['rev-parse', 'HEAD']) || '').trim());
  if (startHead) wm.startHead = startHead;
  if (antes && antes.baseMovedAt) wm.baseMovedAt = antes.baseMovedAt;
  if (empezada) {
    const say = (t) => { log({ name: 'run-base', status: 'warning', ...donde, motivo: t }); console.error(t); };
    marker.baseSha = out.baseSha = runBase({ repo: marker.repoPath, storyPath: marker.storyPath, tanda, head: marker.baseSha, say });
    if (marker.baseSha !== startHead) {
      wm.baseMovedAt = new Date().toISOString(); // una vuelta de revisores anterior no vio esos archivos (branch-files.js)
      if (hechos.has('reviewers')) say('BASE: los revisores de esta corrida ya habían pasado: para que miren esos archivos, lanzalos otra vez con --force-full-reloop');
    }
  }
  const nucleo = antes || previa ? [...new Set([...(antes && Array.isArray(antes.nucleo) ? antes.nucleo : []), ...stampedAdds(marker)])] : [];
  const base = antes ? antes.base : (previa && isBefore(marker.repoPath, previa.base, marker.baseSha) ? previa.base : marker.baseSha);
  if (base) wm.base = base;
  if (nucleo.length) { wm.nucleo = nucleo; wm.pasos = ordered([...wm.pasos, ...nucleo]); }
  // lo que sumaron las reglas (rule-check.js) se conserva con el modo nuevo, como el núcleo
  if (antes && Array.isArray(antes.delNucleo) && antes.delNucleo.length) wm.delNucleo = antes.delNucleo;
  const sumados = antes && Array.isArray(antes.sumados) ? antes.sumados : [];
  if (sumados.length) { wm.sumados = sumados; wm.pasos = ordered([...wm.pasos, ...sumados.map((s) => s.paso)]); }
  const deseados = wm.pasos.filter((id) => !isFlag(id) && !hechos.has(id));
  const entraron = deseados.filter((id) => !actuales.includes(id));
  const salieron = actuales.filter((id) => !deseados.includes(id) && !hechos.has(id));
  out.stepsPending = ordered(deseados);
  out.workMode = wm;
  if (antes && antes.huella_modo !== wm.huella_modo) {
    const apagados = (antes.pasos || []).filter((id) => !wm.pasos.includes(id));
    log({ name: 'mode-changed', status: 'ok', ...donde, de: antes.id, a: wm.id,
      entraron: wm.pasos.filter((id) => !(antes.pasos || []).includes(id)), salieron: apagados });
    anotarAccionesSinCorrer(marker, apagados.filter((id) => !RF.isDone(marker, id)), donde, log);
  }
  if (!antes || antes.huella_modo !== wm.huella_modo) anotarCasillasApagadas(wm, donde, log);
  if (reg !== SIGUE) writeStamp(out, reg, { log });
  return { marker: out, entraron, salieron };
}

/** Un renglón por cada acción extra de los pasos sin hacer que `apagados` nombra (el modo nuevo no los tiene) y que no corrió. */
function anotarAccionesSinCorrer(marker, apagados, donde, log) {
  let corridas = {};
  let motivo = 'no corrió: el modo cambió y ese paso quedó apagado';
  try { corridas = JSON.parse(fs.readFileSync(require('./extra-actions.js').lugarDe(marker).resultsFile, 'utf8')).momentos || {}; } catch (e) {
    if (e.code !== 'ENOENT') motivo = 'no sé si corrió: no pude leer los resultados, y el modo cambió';
  }
  for (const [clave, filas] of Object.entries(marker.workMode.acciones || {}).filter(([k]) => apagados.includes(k.split('.')[0]))) {
    const [paso, momento] = clave.split('.');
    for (const f of filas.filter((x) => !(corridas[clave] || {})[x.action])) {
      log({ name: 'extra-action-not-run', status: 'warning', ...donde, paso, momento, accion: f.action, nombre: f.action, motivo, stop_on_fail: f.stop_on_fail });
    }
  }
}

/**
 * Si el cuadro del modo sigue sin contestar, o el modo no lleva historia y no lo eligió una persona, la pausa del arranque;
 * si no, null. Una persona puede hacer una historia con cualquier modo.
 */
function modoAlArrancar({ eleccion = null, vigente = null } = {}) {
  if (eleccion && !eleccion.ok && eleccion.cuadro) {
    return { id: 'modo-sin-elegir', detail: eleccion.motivo, cuadro: eleccion.cuadro };
  }
  const reg = (eleccion && eleccion.ok && eleccion.registro) || vigente;
  // el único modo activo no se puede volver a elegir: la historia corre con todos los controles
  if (noHistoria(reg && reg.copia) && reg.como === 'sin-persona' && reg.sin_persona_por !== 'only-mode') {
    return { id: 'modo-sin-historia', detail: `el modo ${reg.nombre} no lleva historia y no lo eligió una persona: elegilo en el cuadro, o andá por el camino corto (\`marker.js adhoc set\`)` };
  }
  return null;
}

/**
 * Una corrida con historia que se abrió sin modo, en un repo que ya los tiene (modes-launch.js): la elección que falta, o
 * null si no falta nada. Con la persona, el cuadro de siempre; en una corrida autónoma o con la persona ausente, queda
 * registrado el predeterminado. Lo hecho no se toca: el modo lo suma `sync`, que se llama después. Hasta acá la corrida
 * pedía lo del predeterminado: con código ya escrito, uno que pide menos no vale y se vuelve a preguntar. Si no se pudo
 * pedir, la corrida sigue con los pasos que tenía y se dice por qué.
 */
function pideModo(marker, { sesion, log = gatesLog } = {}) {
  if (!marker || !marker.storyId || marker.workMode || marker.stepScheme !== S.SCHEME || !marker.repoPath || !(marker.stepsPending || []).length) return null;
  const o = { repo: marker.repoPath, sesion, tanda: marker.batch == null ? null : String(marker.batch), historia: marker.storyId,
    ...(marker.autonomous === true ? { presencia: { causa: 'proceso' } } : {}) };
  const noPude = (porque) => process.stderr.write(`⚠️  no pude pedir el modo de trabajo de esta corrida (${porque}): sigue con los pasos que tenía\n`);
  try {
    const r = WMC().atEntry(o);
    if (r && !r.ok && !r.cuadro && !r.sinModos) noPude(r.motivo);
    return modoAlArrancar({ eleccion: r });
  } catch (e) {
    const error = String((e && e.message) || e).split('\n')[0];
    noPude(error);
    log({ name: 'mode-read-failed', status: 'warning', repo: marker.repoPath, tanda: o.tanda, error });
    return null;
  }
}
function noHistoria(copia) { return Boolean(copia && copia.story === 'none'); }

// --- el núcleo ---------------------------------------------------------------------------------------------------------

function buscarEnCorrida(o, senales) { return require('./source-signals.js').buscarEnCorrida(o, senales); }

function addCore(marker, hallazgos, { log = gatesLog, step = null } = {}) {
  const wm = marker && marker.workMode;
  const fuertes = (hallazgos || []).filter((h) => h && h.strength === 'strong');
  if (!wm || !fuertes.length || (wm.pasos || []).includes('reviewers')) return marker;
  const hechos = new Set((marker.stepsCompleted || []).map(String));
  // se une a lo que ya tenía `nucleo` (los pasos que sumó una regla también viven ahí): reemplazarlo los perdería
  const nucleo = [...new Set([...(Array.isArray(wm.nucleo) ? wm.nucleo : []), 'reviewers', 'findings'])];
  // lo que sumó el núcleo, aparte: rule-check.js no se lo atribuye a una regla
  const delNucleo = [...new Set([...(Array.isArray(wm.delNucleo) ? wm.delNucleo : []), 'reviewers', 'findings'])];
  const out = { ...marker, workMode: { ...wm, nucleo, delNucleo, pasos: ordered([...(wm.pasos || []), 'reviewers', 'findings']) } };
  out.stepsPending = ordered([...(marker.stepsPending || []).map(String), ...['reviewers', 'findings'].filter((id) => !hechos.has(id))]);
  const vistos = new Set();
  // el renglón va con el repo y la rama de la corrida, donde vive el registro del modo: es lo que lee `pr-line` de ese
  // repo. Un hallazgo de un repo hermano nombra su repo en el archivo y en `repo_del_archivo`
  const deLaCorrida = real(marker.repoPath || '.');
  const rama = branchOf(marker.repoPath);
  for (const h of fuertes) {
    const clave = `${h.repo}\0${h.id}\0${h.file}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    // la raíz del repo de una corrida que arrancó en una carpeta de adentro es la misma corrida, no un hermano
    const suyo = h.repo ? real(h.repo) : deLaCorrida;
    const hermano = isInside(deLaCorrida, suyo) ? null : h.repo;
    log({ name: 'mode-core-added', status: 'ok', repo: marker.repoPath, rama, tanda: wm.tanda == null ? null : wm.tanda,
      step, motivo: h.id, archivo: hermano ? `(${path.basename(hermano)}) ${h.file}` : h.file, ...(hermano ? { repo_del_archivo: hermano } : {}) });
  }
  // la constancia lo dice ya: los revisores la sellan con lo sumado, y «Preparar» no la reescribe después del sello
  return stampAdded(out, { log });
}

/** El marcador con los revisores sumados si el cambio de la corrida tiene una señal fuerte (o no se puede medir). */
function nucleo(marker, { log = gatesLog, step = null } = {}) {
  const wm = marker && marker.workMode;
  if (!wm || (wm.pasos || []).includes('reviewers') || !marker.repoPath) return marker;
  const SS = require('./source-signals.js');
  // sin el arnés, packs.js lo dice en el detalle: el primer renglón de su error habla de un paquete roto, y no hay ninguno
  const sinArnes = (e) => Array.isArray(e && e.errores) && e.errores.length > 0 && e.errores.every((x) => x.archivo === 'el arnés');
  const primera = (e) => (sinArnes(e) ? 'no encuentro el arnés' : String((e && e.message) || e).split('\n')[0]);
  const noMedido = (file) => ({ id: 'no-medido', strength: 'strong', repo: marker.repoPath, file });
  // los hermanos que no se pudieron leer no se miden: cuenta como no medido, y vuelven los revisores
  const faltas = [];
  let hermanos = [];
  try { hermanos = require('./companion-repos.js').companionRoots(marker.repoPath, marker.storyPath || null) || []; } catch (e) {
    hermanos = [];
    faltas.push(noMedido(`(no pude leer los repos hermanos: ${primera(e)})`));
  }
  let propias;
  try { propias = SS.cargar({ repo: marker.repoPath }).senales; } catch (e) {
    return addCore(marker, [...faltas, noMedido(`(las señales no se pudieron cargar: ${primera(e)})`)], { log, step });
  }
  // cada repo con sus señales, como el camino corto: las del arnés cubren `**/*.js` y, en un hermano de producto, taparían
  // su `sin-detector`. Las de un hermano que no se cargan dejan su repo sin medir (la falla de `buscarEnRepo`)
  const delRepo = real(marker.repoPath);
  const senales = (r) => (real(r) === delRepo ? propias : SS.cargar({ repo: r }).senales);
  const r = buscarEnCorrida({ repo: marker.repoPath, base: marker.baseSha || null, hermanos }, senales);
  return addCore(marker, [...r.hallazgos, ...faltas, ...(r.fallas || []).map(noMedido)], { log, step });
}

// --- la constancia del modo --------------------------------------------------------------------------------------------

/** La raíz git de `dir` sin lanzar git: la primera carpeta hacia arriba con `.git`. */
function rootOf(dir) {
  let d = real(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

function stampPath({ storyPath, tanda = null } = {}) {
  if (!storyPath) return null;
  const abs = real(storyPath);
  const repo = rootOf(path.dirname(abs));
  if (!repo) return null;
  const rel = path.relative(repo, abs).split(path.sep).join('/');
  const file = path.join(repo, STAMP_DIR, `${sha(`${rel}\n${tanda == null ? '' : String(tanda)}`).slice(0, 16)}.json`);
  return { repo, rel, file };
}

function stampOf(lugar, reg, { nucleo, base } = {}) {
  return { version: STAMP_VERSION, historia: lugar.rel, tanda: reg.tanda == null ? null : String(reg.tanda), cambio: reg.cambio,
    modo: reg.modo, nombre: reg.nombre, huella_modo: reg.huella_modo, pasos: stepsFor(WMC().withFullCopy(reg).copia), registro: reg, en: reg.en,
    ...(Array.isArray(nucleo) && nucleo.length ? { sumados: ordered(nucleo) } : {}), ...(base ? { base } : {}) };
}

function writeStamp(marker, reg, { log = gatesLog } = {}) {
  const lugar = stampPath({ storyPath: marker.storyPath, tanda: marker.batch == null ? null : marker.batch });
  if (!lugar) return;
  try {
    if (!reg) {
      if (fs.existsSync(lugar.file)) fs.rmSync(lugar.file, { force: true });
      return;
    }
    // la historia puede estar en un repo que se publica y el registro venir de uno que no
    const copia = WMC().publishableRecord(reg, { published: WMC().isPublishedRepo(lugar.repo) });
    const texto = `${JSON.stringify(stampOf(lugar, copia, marker.workMode))}\n`;
    let actual = null;
    try { actual = fs.readFileSync(lugar.file, 'utf8'); } catch (_) { actual = null; }
    if (actual === texto) return;
    fs.mkdirSync(path.dirname(lugar.file), { recursive: true });
    fs.writeFileSync(lugar.file, texto);
  } catch (e) {
    log({ name: 'mode-stamp-failed', status: 'warning', archivo: lugar.file, error: String((e && e.code) || (e && e.message) || e) });
  }
}

/**
 * Los pasos que la constancia de esta corrida dice que se sumaron. «Preparar» los anota ahí aunque frene, y entonces el
 * marcador no se guarda: sin volver a tomarlos, la vuelta que sigue sellaría una constancia sin ellos y no cerraría nunca.
 */
function stampedAdds(marker) {
  const lugar = stampPath({ storyPath: marker.storyPath, tanda: marker.batch == null ? null : marker.batch });
  try {
    const { sumados } = JSON.parse(fs.readFileSync(lugar.file, 'utf8'));
    const ids = Array.isArray(sumados) ? sumados.filter((id) => IDS.includes(id)) : [];
    // los revisores van siempre con «Hallazgos»: con uno solo, el núcleo ya no sumaría el otro
    return ids.includes('reviewers') ? [...ids, 'findings'] : ids;
  } catch (_) { return []; } // sin constancia legible, «Preparar» los vuelve a medir y a sumar
}

/** El marcador, con su constancia puesta al día con lo que se le acaba de sumar: si «Preparar» frena, el marcador no se guarda. */
function stampAdded(marker, { log = gatesLog } = {}) {
  const lugar = stampPath({ storyPath: marker.storyPath, tanda: marker.batch == null ? null : marker.batch });
  let c = null;
  try { c = JSON.parse(fs.readFileSync(lugar.file, 'utf8')); } catch (_) { c = null; }
  if (c && c.registro) writeStamp(marker, c.registro, { log });
  return marker;
}

/** La constancia que otra corrida de la historia dejó en esta misma rama, o null: la de otra rama no juzga a ésta. */
function previousStamp({ repo, storyPath, tanda = null, say = () => {} }) {
  const lugar = stampPath({ storyPath, tanda });
  try {
    const c = JSON.parse(fs.readFileSync(lugar.file, 'utf8'));
    return c && c.cambio && c.cambio === branchOf(repo) ? c : null;
  } catch (e) { // sin constancia legible, la corrida empieza como la primera
    if (!e || e.code !== 'ENOENT') say(`BASE: no pude leer la constancia de la corrida anterior: ${WMC().una((e && e.message) || e, 200)}. No sé qué base ni qué pasos sumados traía`);
    return null;
  }
}

/** ¿`a` es un commit de este repo, `b` o uno anterior? */
const isBefore = (repo, a, b) => [a, b].every((x) => /^[0-9a-f]{40,64}$/.test(String(x))) && git(repo, ['merge-base', '--is-ancestor', a, b]) !== null;

const QUERY_MS = 3000;
/**
 * Desde dónde mide una corrida nueva con modo de trabajo. Lo que está guardado en la rama y nadie revisó también es del
 * cambio: con la base en HEAD, ni las reglas lo ven ni los revisores lo reciben. Es el más viejo de dos commits:
 *   · la base de la primera corrida de la historia en esta rama, que guarda su constancia, sin lo que trajo main después;
 *   · desde donde mide el camino corto (adhoc-base.js): la rama de integración más cercana, o lo ya revisado en esta máquina.
 * En `dev`, lo de otros ya empujado cuenta sólo si entró después de la primera corrida. Lo que no se puede medir se dice y
 * no frena: queda `head`, la base de siempre. `say` recibe los renglones para la persona. `consultar` pregunta a la
 * plataforma si otra rama tiene pedido abierto: una sola vez y con tope, para no demorar el arranque.
 */
function runBase({ repo, storyPath, tanda = null, head, say = () => {}, medir = null, consultar = null }) {
  const previa = previousStamp({ repo, storyPath, tanda, say });
  const bases = [head];
  // de una lista de git, lo que es del cambio: sin la historia, los papeles ni los renglones que agrega el arranque
  const delCambio = (nombres, desde) => {
    const propia = path.relative(rootOf(storyPath) || repo, real(storyPath)).split(path.sep).join('/');
    return nombres.split('\0').filter((f) => f && f !== propia && !f.startsWith('.tycon/work-mode-choices/') && !require('./adhoc-list.js').esPapeleo(f)
      && !(path.basename(f) === '.gitignore' && WMC().onlyFromStart(repo, desde, f, true)));
  };
  if (previa && previa.base) {
    if (isBefore(repo, previa.base, head)) {
      let sinMain = null;
      try { sinMain = require('./stale-base.js').reanclar(repo, previa.base).base; } catch (_) { sinMain = null; } // sin re-anclar mide de más
      bases.push(sinMain || previa.base);
    }
    else say('BASE: la que anotó la primera corrida de la historia no sirve en esta rama: no la uso');
  }
  try {
    let preguntas = 0;
    const pedidoAbierto = (q) => {
      preguntas += 1;
      // una consulta por rama: con varias en el mismo commit, se pregunta por la primera
      return preguntas > 1 ? null : (consultar || require(path.join(ROOT, 'scripts', 'lib', 'pr-open-tip.js')).puntaDePedidoAbierto)({ ...q, ramas: q.ramas.slice(0, 1), timeoutMs: QUERY_MS });
    };
    const medida = (o) => {
      const m = (medir || require('./adhoc-base.js').medirLoPropio)({}, { repos: [rootOf(repo) || repo], pedidoAbierto, ...o });
      const [x] = Object.values(m.porRepo);
      if (x && x.base.de === 'sin-base') throw new Error('falta la rama principal del remoto');
      if (!x) throw new Error(m.fallas[0] || 'el repo no se midió');
      return x.base.sha;
    };
    // contra la punta de ahora, que con la corrida empezada ya no es `head`
    const punta = (git(repo, ['rev-parse', 'HEAD']) || head).trim();
    let desde = medida();
    if (!isBefore(repo, desde, punta)) {
      desde = medida({ estado: path.join(__dirname, 'sin-lo-revisado') }); // una carpeta que no existe: mide sin contar lo ya revisado
      if (!isBefore(repo, desde, punta)) throw new Error('lo ya revisado se juntó con main en un commit que no es de la rama');
      say('BASE: lo ya revisado quedó junto con lo que se trajo de la rama principal y no se puede separar: se revisa otra vez');
    }
    // sin nada propio del otro lado de `desde`, la de la primera corrida no agrega más que lo que se trajo de otros
    const propios = (...no) => git(repo, ['rev-list', '--count', '--first-parent', punta, ...no.map((x) => `^${x}`)]);
    // lo propio que entró a la rama de integración por otro commit (aplastado o copiado) no se ve contra `desde`, y nadie lo
    // revisó: es lo que tocan los commits que `desde` no tiene, también los de una rama secundaria unida a ésta. Si git no
    // contesta, cuenta como que falta: se revisa de más
    const falta = (primera) => {
      const [desdeLaPrimera, deAhora, suyos] = [['diff', primera, punta], ['diff', desde, punta], ['log', '--no-merges', '--no-show-signature', '--format=', `${primera}..${punta}`, `^${desde}`]]
        .map(([cmd, ...resto]) => git(repo, [cmd, '--name-only', '--no-renames', '-z', ...resto]));
      if ([desdeLaPrimera, deAhora, suyos].includes(null)) return true;
      const [cambio, sigue] = [desdeLaPrimera, deAhora].map((x) => new Set(x.split('\0')));
      return delCambio(suyos, primera).some((f) => cambio.has(f) && !sigue.has(f));
    };
    if (bases.length > 1 && propios(bases[1]) !== null && propios(bases[1]) === propios(bases[1], desde) && !falta(bases[1])) bases.pop();
    bases.push(desde);
  } catch (e) {
    const motivo = WMC().una(String((e && e.message) || e).split('\n')[0].replace(/^camino corto: /, ''), 300);
    say(`BASE: no pude medir lo que la rama ya traía (${motivo}): la corrida mide desde ${bases.length > 1 ? 'su primera corrida' : 'donde arranca'}`);
  }
  // el punto en común de dos commits de la misma línea es el más viejo de los dos
  const base = bases.reduce((a, b) => {
    const comun = git(repo, ['merge-base', a, b]);
    if (comun === null) say(`BASE: git no pudo comparar ${a.slice(0, 9)} con ${b.slice(0, 9)}: mide desde el segundo, que puede no ser el más viejo`);
    return (comun || b).trim();
  });
  if (base === head) return head;
  const cambio = git(repo, ['diff', '--name-only', '--no-renames', '-z', base, head]);
  const comoSeRevisan = 'también se revisan: al lanzar los revisores se suman solos, sin nombrarlos en `--files`';
  const lista = `git diff --name-only ${base} ${head}`;
  if (cambio === null) {
    say(`BASE: la rama ya traía archivos de antes de esta corrida, y no pude listarlos (\`${lista}\`): ${comoSeRevisan}`);
    return base;
  }
  const traia = delCambio(cambio, base);
  if (!traia.length) return head;
  // lo que se va a sumar solo lo dice la misma regla que lo suma: un borrado no, ni lo que llegó de otros
  let suman = traia;
  let aparte = [];
  let noSepara = null;
  try {
    const root = rootOf(repo) || repo;
    const { files } = require('./branch-files.js').branchFiles({ root, base, story: storyPath });
    suman = traia.filter((f) => files.includes(f) && fs.existsSync(path.join(root, f)));
    aparte = traia.filter((f) => !suman.includes(f));
  } catch (e) { noSepara = WMC().una(String((e && e.message) || e).split('\n')[0], 200); }
  const muestra = (l) => `${l.slice(0, 5).map((f) => WMC().una(f, 120)).join(', ')}${l.length > 5 ? '…' : ''}`;
  if (noSepara) {
    say(`BASE: la rama ya traía ${traia.length} archivo(s) de antes de esta corrida (${muestra(traia)}), y no pude saber cuáles se suman solos (${noSepara}): al lanzar los revisores, mirá cuáles suma y nombrá el resto en \`--files\``);
    return base;
  }
  if (aparte.length) say(`BASE: ${aparte.length} archivo(s) de antes de esta corrida no se suman solos, por borrados o por llegar de otra rama (${muestra(aparte)}): si son de la historia, nombralos en \`--files\``);
  if (!suman.length) return base;
  say(`BASE: la rama ya traía ${suman.length} archivo(s) de antes de esta corrida (${muestra(suman)}${suman.length > 5 ? ` la lista entera: \`${lista}\`` : ''}): ${comoSeRevisan}. Si suman un paso, se hace como cualquier otro, sin otra firma`);
  return base;
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function stampedSteps({ storyPath, tanda = null } = {}) {
  const lugar = stampPath({ storyPath, tanda });
  if (!lugar) return { ok: false, falta: true, motivo: 'la historia no está en un repo git' };
  let c;
  try { c = JSON.parse(fs.readFileSync(lugar.file, 'utf8')); } catch (e) {
    return e && e.code === 'ENOENT' ? { ok: false, falta: true, motivo: 'sin constancia del modo' } : { ok: false, motivo: 'la constancia no se puede leer' };
  }
  const no = (motivo) => ({ ok: false, motivo, archivo: lugar.file });
  if (!c || typeof c !== 'object' || Array.isArray(c)) return no('la constancia no es un objeto');
  const claves = Object.keys(c).filter((k) => k !== 'sumados' && k !== 'base');
  if (claves.length !== STAMP_KEYS.length || !STAMP_KEYS.every((k) => claves.includes(k))) return no('las claves no son las de la constancia');
  if (c.version !== STAMP_VERSION) return no('la versión no es la de la constancia');
  if (c.historia !== lugar.rel) return no('la constancia es de otra historia');
  const t = tanda == null ? null : String(tanda);
  if (c.tanda !== t) return no('la constancia es de otra tanda');
  const reg = c.registro;
  const forma = WMC().formaDelRegistro(reg);
  if (forma) return no(`la copia del registro no es un registro: ${forma}`);
  if (reg.cambio !== c.cambio) return no('el registro es de otra rama');
  if ((reg.tanda == null ? null : String(reg.tanda)) !== c.tanda) return no('el registro es de otra tanda');
  if (reg.huella_modo !== c.huella_modo || reg.modo !== c.modo || reg.nombre !== c.nombre) return no('el modo de la constancia no es el del registro');
  // la constancia la pudo dejar otra versión: un paso que ésta no conoce no cuenta, y vale con los pasos de la copia
  // completa o con los de la copia escrita, la de una corrida de antes de que existiera el paso. Las casillas salen de la
  // copia completa, sin las de un paso que esa corrida no tuvo
  const pasos = Array.isArray(c.pasos) ? c.pasos.filter((id) => IDS.includes(id)) : null;
  const completa = WMC().withFullCopy(reg).copia;
  if (![completa, reg.copia].some((x) => sameJson(stepsFor(x), pasos))) return no('los pasos de la constancia no son los del modo');
  const checks = checksOfCopia(completa);
  for (const k of WM().MODE_CHECKS) if (IDS.includes(k.step) && !pasos.includes(k.step)) checks[k.id] = false;
  return { ok: true, pasos, modo: c.modo, nombre: c.nombre, checks };
}

/** Lo que el cierre de `prepare-commit` pide de la constancia: null si está bien, o el motivo. */
function checkStamp(marker) {
  if (!marker || !marker.storyPath) return null;
  const tanda = marker.batch == null ? null : String(marker.batch);
  const lugar = stampPath({ storyPath: marker.storyPath, tanda });
  if (!lugar) return null;
  const existe = fs.existsSync(lugar.file);
  if (!marker.workMode) {
    return existe ? 'hay una constancia del modo de otra corrida y esta corrida no tiene modo: `pipeline.js next` la borra' : null;
  }
  const s = stampedSteps({ storyPath: marker.storyPath, tanda });
  if (!s.ok) return `la constancia del modo ${s.falta ? 'falta' : `no vale (${s.motivo})`}: \`pipeline.js next\` la deja al día`;
  let c = null;
  try { c = JSON.parse(fs.readFileSync(lugar.file, 'utf8')); } catch (_) { c = null; }
  if (!c || c.huella_modo !== marker.workMode.huella_modo) return 'la constancia del modo no es la del modo de esta corrida: `pipeline.js next` la deja al día';
  return null;
}

/**
 * Las tandas de la historia (las dos formas del bloque `pipelines:`): `{ ok: true, tandas }` (`[]` si no tiene), o
 * `{ ok: false, motivo }` si la historia no se pudo leer. «Sin tandas» y «no pude leer» no son lo mismo.
 */
function leerTandasDe(storyPath) {
  let texto;
  try { texto = fs.readFileSync(storyPath, 'utf8'); } catch (e) {
    return { ok: false, motivo: `la historia no se pudo leer: ${String((e && e.code) || (e && e.message) || e)}` };
  }
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  if (!m) return { ok: true, tandas: [] };
  // con CRLF el `\r` quedaría pegado y `pipelines: # …\r` no se reconocería: como sin tandas, sin serlo
  const lines = m[1].split(/\r?\n/);
  const start = lines.findIndex((l) => /^pipelines\s*:\s*(#.*)?$/.test(l));
  if (start < 0) return { ok: true, tandas: [] };
  try {
    const pb = require(path.join(ROOT, 'scripts', 'lib', 'pipelines-block.js'));
    return { ok: true, tandas: pb.leerTandas(lines, start).filter((t) => t.name).map((t) => String(t.name)) };
  } catch (e) {
    return { ok: false, motivo: `el bloque pipelines no se pudo leer: ${String((e && e.message) || e).split('\n')[0]}` };
  }
}

/** Las tandas de la historia, o `[]` si no tiene o no se pudo leer (para quien sólo junta rutas). */
function tandasDe(storyPath) {
  const r = leerTandasDe(storyPath);
  return r.ok ? r.tandas : [];
}

/**
 * ¿La historia pasa a `done` sin «Probar en vivo»? Cada tanda (o la historia sola) tiene que estar sin `live-check`: la
 * de la corrida viva de esa historia, por su `workMode`; las demás, por su constancia válida. Lo que no se puede leer
 * cuenta como con «Probar en vivo».
 */
function liveCheckOff({ storyPath, marker = null, log = gatesLog } = {}) {
  if (!storyPath) return false;
  const vivo = Boolean(marker && marker.workMode && marker.storyPath && real(marker.storyPath) === real(storyPath));
  if (vivo && (!Array.isArray(marker.workMode.pasos) || marker.workMode.pasos.includes('live-check'))) return false;
  const leidas = leerTandasDe(storyPath);
  if (!leidas.ok) {
    log({ name: 'mode-stamp-rejected', status: 'warning', storyPath: real(storyPath), tanda: null, motivo: leidas.motivo });
    return false;
  }
  const tandaViva = vivo ? (marker.batch == null ? null : String(marker.batch)) : undefined;
  for (const t of leidas.tandas.length ? leidas.tandas : [null]) {
    if (vivo && t === tandaViva) continue;
    const s = stampedSteps({ storyPath, tanda: t });
    if (!s.ok) {
      if (!s.falta) log({ name: 'mode-stamp-rejected', status: 'warning', storyPath: real(storyPath), tanda: t, motivo: s.motivo });
      return false;
    }
    if (s.pasos.includes('live-check')) return false;
  }
  return true;
}

/**
 * El modo por el que el portón de la CI (scripts/lib/work-mode-gate.js `juzgar`) le pide `regla` a la historia de la corrida
 * abierta aunque el suyo no tenga ese paso, o null si no la pide. El portón la perdona sólo si la perdonan todos: el vigente
 * de cada parte y el de cada constancia de la historia. Con varios, primero el que tiene el paso y después el que no es de
 * esta corrida: con ésos, elegir el suyo no alcanza. Devuelve `{ nombre, tanda, sumados, ilegible }` del modo, y `propio`,
 * `otraHistoria` (su número, o null), `faltaLaPersona` (tampoco tiene el paso, pero no lo eligió nadie) y `hayQueElegir`.
 */
function modoQuePide({ marker, storyPath, regla }) {
  const C = WMC();
  const G = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js'));
  const { runGit } = require('./path-resolver.js');
  const leer = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
  const parteDe = (t) => (t == null ? null : String(t));
  const puntos = (id) => String(id).replace(/[^a-z0-9]+/gi, '.');
  const otraHistoria = (m) => (m.historia && puntos(m.historia) !== puntos(marker.storyId) ? String(m.historia) : null);
  // el que lleva la corrida es el suyo, aunque se haya puesto para otra historia de la rama
  const loLleva = (m) => m.en === marker.workMode.en && m.huella_modo === marker.workMode.huella_modo;
  const propio = (m) => !m.ilegible && parteDe(m.tanda) === parteDe(marker.batch) && (!otraHistoria(m) || loLleva(m));
  // lo pide el portón del repo de la historia: a él van además los registros del repo del código
  const { repo: suRepo, rel } = stampPath({ storyPath });
  const registros = [...new Set([real(marker.repoPath), suRepo])].flatMap((repo) => {
    const { aceptados, rechazados } = C.read({ repo, base: G.baseDelCommit(repo) });
    // el que se eligió en otra máquina no tiene acá su click, y el portón lo cuenta igual
    const deOtraMaquina = rechazados.filter((x) => !x.ilegible).map((x) => G.verificarRegistro({ texto: leer(x.archivo) })).filter((v) => v.ok);
    return [...aceptados.map((r) => C.withFullCopy(r)), ...deOtraMaquina.map((v) => v.registro)];
  });
  // y los elegidos para esta historia, aunque un click posterior para otra los haya reemplazado
  const vigentes = [registros, registros.filter((r) => r.historia && !otraHistoria(r))].flatMap((rs) => C.vigentesDe(rs));
  // las constancias, como en work-mode-gate.js `modosDeLaHistoria`: las de esta historia y las que no se leen. Si el pedido
  // trae alguna, no cuentan las que están igual en la base (sin mirar los fines de línea, que en Windows cambian)
  const base = G.baseDelCommit(suRepo);
  const carpeta = path.join(suRepo, STAMP_DIR);
  const deLaHistoria = (fs.existsSync(carpeta) ? fs.readdirSync(carpeta) : []).filter((f) => f.endsWith('.json')).map((f) => {
    const texto = leer(path.join(carpeta, f)).replace(/\r/g, '');
    let c = null;
    try { c = JSON.parse(texto); } catch (_) { /* queda como una que no se lee */ }
    return { f, texto, c: c && typeof c === 'object' && !Array.isArray(c) ? c : null };
  }).filter(({ c }) => !c || c.historia === rel);
  const delPedido = deLaHistoria.filter(({ f, texto }) => !texto || runGit(carpeta, ['show', `${base}:./${f}`]).raw.replace(/\r/g, '') !== texto);
  const constancias = (delPedido.some((x) => x.c) ? delPedido : deLaHistoria).map(({ f, c }) => {
    try { return { ...C.withFullCopy(c.registro), sumados: c.sumados }; } catch (_) { return { ilegible: f }; }
  });
  const piden = [...vigentes, ...constancias].filter((m) => !G.perdona(regla, [m]));
  if (!piden.length) return null;
  const faltaLaPersona = (m) => G.perdona(regla, [{ ...m, como: 'click' }]);
  const m = piden.find((x) => !faltaLaPersona(x)) || piden.find((x) => !propio(x)) || piden[0];
  return { ...m, tanda: parteDe(m.tanda), propio: propio(m), otraHistoria: otraHistoria(m), faltaLaPersona: faltaLaPersona(m), hayQueElegir: C.modosActivos().length > 1 };
}

module.exports = {
  CORE, STAMP_DIR, STAMP_KEYS, stepsFor, requiresFor, requiresIn, topesOf, workModeOf, capOf, has, modeOf, sync, modoAlArrancar, pideModo,
  checkOn, asksMockup, checkOnStamp, checksOf, flagCheck, qaGuideModeFor, branchOf,
  buscarEnCorrida, addCore, nucleo, runBase, stampPath, stampAdded, stampedSteps, checkStamp, leerTandasDe, tandasDe, liveCheckOff, gatesLog, bypassLog,
  stepName, paraLaHistoria,
  modoQuePide,
};
