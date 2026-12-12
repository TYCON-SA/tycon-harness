#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * work-slots.js — los puestos de trabajo fijos de un repo (guides/git-worktrees.md §«Puestos fijos»).
 *
 * POR QUÉ. Claude Code pide aprobar cada carpeta nueva antes de abrir una sesión ahí. Con un worktree nuevo por
 * trabajo, cada sesión de fondo esperaba al dueño. Los puestos son siempre las mismas carpetas: se aprueban una vez y
 * cada trabajo toma uno libre y cambia ahí de rama.
 *
 * QUÉ ES UN PUESTO. Un worktree hermano del checkout principal, `<repo>--slot-<n>`, con n de 1 al tope de sesiones de
 * la organización (`coordination.max_working`, el mismo que usa la coordinadora; 3 sin valor). Está bloqueado con
 * `git worktree lock`, así el barrido de worktrees no lo borra. Está LIBRE si está sin rama (sobre main), sin cambios
 * sin commitear y sin una toma anotada que no se soltó; un puesto con rama, con cambios, o tomado en el registro lo está
 * usando un trabajo (la sesión que `coordination.js relaunch` relanza en su puesto lo vuelve a tomar con `claim`, aunque
 * esté sobre main). `take` además saltea un puesto libre con otra sesión viva adentro (una que trabaja sobre main): la
 * señal es la del freno de git de esa copia (`others` de lib/live-sessions.js, con su ventana), que si no frenaría el
 * commit de quien lo tomó, sin las que ya no tienen proceso (paradas con `claude stop`). La que lo soltó con `release`
 * y sigue viva en otro puesto no cuenta: el registro de puestos dice que se fue, aunque arrancó ahí. Si la rama pedida ya
 * está en un puesto, `take` toma ése.
 *
 *   ensure [--repo <r>]                         crea los puestos que falten hasta el tope; nunca borra uno
 *   list [--repo <r>] [--json]                  los puestos, libres u ocupados, cada uno con su cd
 *   take --branch <b> [--from <ref>] [--repo <r>]
 *                                               toma el primer puesto libre y cambia ahí a la rama (la crea desde
 *                                               origin/main si no existe); imprime su cd
 *   release [<puesto>]                          lo deja sobre main sin rama y libre; la rama queda. Con cambios sin
 *                                               commitear no lo suelta
 *   pending-trust [--repo <r>]                  los puestos sin aprobación a la vista (los que pueden faltar), cada
 *                                               uno con el cd para aprobarlo; sin repo, los de todos los repos con
 *                                               puestos
 *
 * `take` y `release` anotan quién tomó o soltó cada puesto en `<estado>/coordination/slot-log.jsonl`: la sesión del
 * entorno, o el nombre de la que abre `coordination.js open`. El cierre de una sesión lo lee para no cobrarle lo que otra
 * tomó después en el puesto donde arrancó.
 *
 * El repo por defecto es el de la carpeta actual. Los repos con puestos quedan anotados en
 * `<estado>/coordination/slots.json`, para que `pending-trust` los encuentre. Un puesto cuenta como aprobado con su
 * propia entrada en la configuración de Claude Code (`~/.claude.json`, o la de `CLAUDE_CONFIG_DIR`, por la ruta exacta
 * del puesto; de ese archivo no se imprime nada más que rutas), o si una sesión de fondo ya abrió ahí: lo anota
 * `coordination.js open` en `<estado>/coordination/accepted-folders.json`, y lo saca si después Claude Code contesta que
 * la carpeta no está aprobada. La entrada de la carpeta principal no alcanza: con Claude Code 2.1.330 la sesión de fondo
 * pide aprobar cada puesto aparte, y esa aprobación no queda anotada en su configuración. Sin ninguna de las dos no se
 * sabe, y el puesto sale en la lista.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { stateDir, claudeDir } = require(path.join(SKILL_LIB, 'state-dir.js'));
const tyconConfig = require(path.join(__dirname, '..', 'lib', 'tycon-config.js'));

const TAG = '--slot-';
const BASE = 'origin/main';
const LOCK_REASON = 'puesto fijo de trabajo (work-slots.js)';
// Un candado más viejo que esto lo dejó un proceso que murió: se toma igual.
const STALE_LOCK_MS = 2 * 60000;
const DEFAULT_CAP = 3;

const no = (message) => ({ ok: false, message });

/**
 * Las otras sesiones vivas en un puesto. Las de la transcripción, con la misma lectura que el freno de git
 * (session-collision-guard.js): sin subagentes ni marcadores, y su ventana; menos las que ya no tienen proceso (paradas
 * con `claude stop`). Con `quietas`, también las que tienen proceso con su carpeta en el puesto aunque estén quietas más
 * que la ventana (una que espera una firma no escribe), salvo la que lo soltó y tiene otro puesto tomado, como en el
 * freno: lo usa el reuso de un puesto que ya tiene la rama, que es de otra sesión. Un puesto libre no las mira: la que lo
 * soltó y sigue abierta sin trabajar lo trabaría hasta que la cierren. `self` es la sesión que toma: no se cuenta.
 */
function vivasEn(dir, { self, home, quietas: conQuietas = false }) {
  const live = require(path.join(__dirname, '..', 'lib', 'live-sessions.js'));
  const vivas = live.others({ root: dir, selfSessionId: self, home, now: Date.now(), sources: { subagents: false, markers: false } }).sessions;
  const pr = procesos(home);
  if (!pr) return vivas;
  const out = vivas.filter((v) => pr.conProceso.has(v.id));
  const aca = fs.existsSync(dir) ? fs.realpathSync(dir) : path.resolve(dir);
  const quietas = conQuietas ? (pr.enCarpeta.get(aca) || []).filter((id) => id !== self && !out.some((v) => v.id === id)) : [];
  if (quietas.length) {
    const soltaron = live.soltaronElPuesto(aca, home, []);
    for (const id of quietas) if (!soltaron.has(id)) out.push({ id, why: 'tiene su proceso vivo en esta carpeta' });
  }
  return out;
}

/**
 * Las sesiones de Claude Code con proceso, de sus archivos de sesión (`sessions/<pid>.json`, con su `sessionId` y su
 * carpeta): `{ conProceso: Set<id>, enCarpeta: Map<carpeta real, [id]> }`. Una parada con `claude stop` deja su
 * transcripción movida hace poco y el freno la cuenta viva hasta que pasa su ventana, pero sin proceso ya no trabaja en
 * ningún puesto. Sin la carpeta, o con un archivo que no se lee (puede ser el de la viva), null: no se sabe.
 */
function procesos(home) {
  const dir = path.join(claudeDir(home), 'sessions');
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return null; }
  const conProceso = new Set();
  const enCarpeta = new Map();
  for (const f of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; }
    const pid = Number(s && s.pid);
    if (!s || typeof s.sessionId !== 'string' || !Number.isInteger(pid) || pid <= 0) continue;
    try { process.kill(pid, 0); } catch (e) { if (e.code !== 'EPERM') continue; }
    conProceso.add(s.sessionId);
    if (typeof s.cwd === 'string' && s.cwd) {
      const cwd = fs.existsSync(s.cwd) ? fs.realpathSync(s.cwd) : path.resolve(s.cwd);
      enCarpeta.set(cwd, [...(enCarpeta.get(cwd) || []), s.sessionId]);
    }
  }
  return { conProceso, enCarpeta };
}

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', timeout: 60000, windowsHide: true });
  if (r.error || r.status !== 0) {
    const why = String((r.error && r.error.message) || r.stderr || r.stdout || '').trim().split('\n')[0];
    return { problem: `git ${args[0]}: ${why || `salió con código ${r.status}`}` };
  }
  return { out: r.stdout.trim() };
}

/** El checkout principal del repo de `dir` (los puestos son sus hermanos): `{ main, common }` o `{ problem }`. */
function mainCheckout(dir, home) {
  if (!dir || !fs.existsSync(dir)) return { problem: `la carpeta ${dir} no existe` };
  const c = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (c.problem) return { problem: `${dir} no es un repo de git (${c.problem})` };
  const common = c.out;
  if (path.basename(common) !== '.git') return { problem: `${dir} es un repo sin carpeta de trabajo: no lleva puestos` };
  const main = fs.realpathSync(path.dirname(common));
  // el freno de staging del clon de las skills mira su ruta literal: un puesto en otra ruta lo esquivaría
  if (isSkillsClone(main, home)) return { problem: `${main} es el clon de agent-skills: no lleva puestos` };
  return { main, common };
}

// la ruta del clon de las skills la sabe tycon-home.js; se carga al usarla, no al cargar este archivo
function isSkillsClone(main, home) {
  try {
    return fs.realpathSync(require('../setup/harness/tycon-home.js').installedSkillsDir(home || os.homedir())) === main;
  } catch { return false; }
}

const slotPath = (main, n) => path.join(path.dirname(main), `${path.basename(main)}${TAG}${n}`);

function cap(opts) {
  if (opts.count != null) return Number(opts.count);
  try {
    const cfg = tyconConfig.cargar({ home: opts.home, env: opts.env || process.env, ...(opts.arnes ? { arnes: opts.arnes } : {}) });
    const v = tyconConfig.coordinacion(cfg).max_working;
    return v && Number.isInteger(v.value) && v.value > 0 ? v.value : DEFAULT_CAP;
  } catch { return DEFAULT_CAP; }
}

const registryFile = (home) => path.join(stateDir(home || os.homedir()), 'coordination', 'slots.json');
function readRegistry(home) {
  try {
    const d = JSON.parse(fs.readFileSync(registryFile(home), 'utf8'));
    return Array.isArray(d.repos) ? d.repos.filter((r) => typeof r === 'string') : [];
  } catch { return []; }
}
function remember(home, main) {
  const repos = readRegistry(home);
  if (repos.includes(main)) return;
  const file = registryFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ repos: [...repos, main].sort() }, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/**
 * Los puestos que hay del repo, en orden: `{ slots: [{ n, path, branch, dirty, holder, free }], branches, logProblem }`.
 * `holder` es la última toma anotada del puesto si después no se soltó (`{ name, session, branch, at }`), o null: un
 * puesto tomado en el registro está ocupado aunque esté sobre main y sin cambios (T-986: la sesión relanzada lo vuelve a
 * tomar). `branches` dice en qué carpeta está cada rama, de todos los worktrees del repo. `logProblem`, si el registro de
 * puestos no se pudo leer: entonces no se sabe quién tiene cada uno, y ninguno cuenta como libre.
 */
function present(main, home) {
  const out = git(main, ['worktree', 'list', '--porcelain']);
  if (out.problem) return out;
  // en el orden en que se anotó: la hora de cada renglón la pone quien anota, y no siempre es la del reloj
  const { entries, problem: logProblem } = slotLog(home, null, { fileOrder: true });
  const ultima = new Map();
  for (const e of entries) ultima.set(fs.existsSync(e.slot) ? fs.realpathSync(e.slot) : path.resolve(e.slot), e);
  const prefix = `${path.basename(main)}${TAG}`;
  const slots = [];
  const branches = new Map();
  for (const block of out.out.split(/\n\n+/)) {
    const m = block.match(/^worktree (.+)$/m);
    if (!m) continue;
    // la ruta real: git y la carpeta del repo pueden escribir la misma con otro enlace adelante
    const p = fs.existsSync(m[1]) ? fs.realpathSync(m[1]) : path.resolve(m[1]);
    const b = block.match(/^branch refs\/heads\/(.+)$/m);
    if (b) branches.set(b[1], p);
    const name = path.basename(p);
    if (path.dirname(p) !== path.dirname(main) || !name.startsWith(prefix) || !/^\d+$/.test(name.slice(prefix.length))) continue;
    const n = Number(name.slice(prefix.length));
    const st = fs.existsSync(p) ? git(p, ['status', '--porcelain']) : { problem: 'la carpeta no está' };
    const dirty = st.problem ? null : st.out !== '';
    const e = ultima.get(p);
    const holder = e && e.action === 'take' ? { name: e.name, session: e.session, branch: e.branch, at: e.at } : null;
    slots.push({ n, path: p, branch: b ? b[1] : null, dirty, locked: /^locked/m.test(block), holder, free: !b && dirty === false && !holder && !logProblem });
  }
  return { slots: slots.sort((a, c) => a.n - c.n), branches, ...(logProblem ? { logProblem } : {}) };
}

// quién tiene un puesto, como se lee en un mensaje
const holderName = (h) => (h ? (h.name || (h.session ? `la sesión ${h.session}` : 'una sesión sin nombre')) : '');

/** Crea los puestos que falten hasta el tope. Nunca borra uno: si el tope bajó, lo dice. */
function ensure(opts = {}) {
  const home = opts.home || os.homedir();
  const r = mainCheckout(opts.repo || process.cwd(), home);
  if (r.problem) return no(`No hay puestos: ${r.problem}.`);
  const want = cap(opts);
  if (!Number.isInteger(want) || want < 1) return no(`El tope de puestos tiene que ser un entero desde 1 (vino ${opts.count}).`);
  let p = present(r.main, home);
  if (p.problem) return no(`No pude listar los worktrees de ${r.main} (${p.problem}).`);
  const have = new Set(p.slots.map((s) => s.n));
  const missing = [];
  for (let n = 1; n <= want; n += 1) if (!have.has(n)) missing.push(n);
  if (missing.length) {
    // sin red, el puesto nace sobre el origin/main que ya había: lo pone al día el primer trabajo que lo toma
    git(r.main, ['fetch', '-q', 'origin', 'main']);
    const base = git(r.main, ['rev-parse', '--verify', '-q', BASE]).problem ? 'HEAD' : BASE;
    for (const n of missing) {
      const dir = slotPath(r.main, n);
      if (fs.existsSync(dir)) return no(`${dir} ya existe y no es un puesto de ${r.main}: no lo toco. Movelo o borralo y volvé a correr.`);
      const add = git(r.main, ['worktree', 'add', '-q', '--detach', dir, base]);
      if (add.problem) return no(`No pude crear el puesto ${dir} (${add.problem}).`);
      const lock = git(r.main, ['worktree', 'lock', '--reason', LOCK_REASON, dir]);
      if (lock.problem) return no(`Creé ${dir} pero no lo pude bloquear (${lock.problem}): el barrido de worktrees lo podría borrar.`);
    }
  }
  for (const s of p.slots) if (!s.locked) git(r.main, ['worktree', 'lock', '--reason', LOCK_REASON, s.path]);
  try { remember(home, r.main); } catch { /* la lista es para pending-trust; sin ella el puesto igual sirve */ }
  p = present(r.main, home);
  if (p.problem) return no(`No pude listar los worktrees de ${r.main} (${p.problem}).`);
  const parts = [missing.length ? `Creé ${missing.length} puesto(s)` : 'No faltaba ninguno', `${r.main} tiene ${p.slots.length}`];
  if (p.slots.length > want) parts.push(`el tope es ${want}: los de más no los borro`);
  return { ok: true, main: r.main, cap: want, slots: p.slots, message: `${parts.join('; ')}.` };
}

function list(opts = {}) {
  const r = mainCheckout(opts.repo || process.cwd(), opts.home);
  if (r.problem) return no(`No hay puestos: ${r.problem}.`);
  const p = present(r.main, opts.home);
  if (p.problem) return no(`No pude listar los worktrees de ${r.main} (${p.problem}).`);
  return { ok: true, main: r.main, cap: cap(opts), slots: p.slots, ...(p.logProblem ? { logProblem: p.logProblem } : {}) };
}

// Quién tomó y quién soltó cada puesto, un renglón por vez. Una sesión toma un puesto desde la carpeta donde arrancó,
// que puede ser otro puesto: `coordination.js close` lo lee para no cargarle a la que arrancó en un puesto lo que otra
// tomó ahí después. La sesión es la del entorno; `open` anota en cambio el nombre de la que abre, que todavía
// no tiene id. Sin poder anotarlo el puesto se toma igual, y el mensaje lo dice.
const slotLogFile = (home) => path.join(stateDir(home || os.homedir()), 'coordination', 'slot-log.jsonl');
// pasado este tamaño, al anotar quedan sólo los últimos renglones
const SLOT_LOG_MAX_BYTES = 512 * 1024;
const SLOT_LOG_KEEP = 2000;
function noteSlot(opts, action, slot, branch) {
  const owner = opts.owner && typeof opts.owner === 'object' ? opts.owner : {};
  const env = opts.env || process.env;
  // la sesión con la misma lectura que usa `take` para reconocerse (Claude Code, el arnés o Codex)
  const session = owner.name ? null : (owner.session || require(path.join(__dirname, '..', 'lib', 'live-sessions.js')).selfFromEnv(env) || null);
  const entry = { at: opts.now == null ? Date.now() : Number(opts.now), action, slot, branch: branch || null, session, name: owner.name || null };
  const file = slotLogFile(opts.home);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let size = 0;
    try { size = fs.statSync(file).size; } catch { size = 0; }
    if (size > SLOT_LOG_MAX_BYTES) {
      const keep = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-SLOT_LOG_KEEP);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${keep.join('\n')}\n`);
      fs.renameSync(tmp, file);
    }
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    return '';
  } catch (e) {
    return ` No pude anotar quién lo ${action === 'take' ? 'tomó' : 'soltó'} (${e.code || e.message}): al cerrar, lo de este puesto se le puede cargar a otra sesión.`;
  }
}

/**
 * Lo anotado de un puesto, del más viejo al más nuevo: `[{ at, action, slot, branch, session, name }]`. Sin `slot`, lo de
 * todos los puestos. Sin archivo, ninguno. Con `fileOrder`, en el orden en que se anotó en vez del de su hora.
 */
function slotLog(home, slot, { fileOrder = false } = {}) {
  let raw = '';
  try { raw = fs.readFileSync(slotLogFile(home), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { entries: [] };
    return { entries: [], problem: e.code || e.message };
  }
  const entries = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || typeof e.slot !== 'string' || (slot && e.slot !== slot) || !Number.isFinite(e.at) || !['take', 'release'].includes(e.action)) continue;
    entries.push({ at: e.at, action: e.action, slot: e.slot, branch: typeof e.branch === 'string' ? e.branch : null, session: typeof e.session === 'string' ? e.session : null, name: typeof e.name === 'string' ? e.name : null });
  }
  return { entries: fileOrder ? entries : entries.sort((a, b) => a.at - b.at) };
}

// Un candado por repo, para que dos sesiones no tomen el mismo puesto a la vez. Con `waitMs`, espera ese tiempo a que se
// suelte antes de decir que está tomado.
function withLock(common, fn, waitMs = 0) {
  const lock = path.join(common, 'tycon-slots.lock');
  const until = Date.now() + waitMs;
  let stale = false;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') return no(`No pude tomar el candado de los puestos (${e.code}).`);
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { /* se soltó recién */ }
      if (!stale && age > STALE_LOCK_MS) { stale = true; try { fs.rmdirSync(lock); } catch { /* otro lo soltó */ } continue; }
      if (Date.now() >= until) return no('Otra sesión está tomando un puesto de este repo en este momento: probá de nuevo en unos segundos.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch { /* ya no está */ } }
}

/**
 * Toma el primer puesto libre y cambia ahí a la rama. `{ ok, path, n, branch, created, reused }` o `{ ok: false, message }`.
 * Si la rama ya está en un puesto, toma ése (`reused`), salvo con otra sesión viva adentro (T-987: si no, elegía otro y
 * `git switch` fallaba porque la rama ya estaba en otra copia); si está en una carpeta que no es un puesto, no toma
 * ninguno. Con `trusted` (una función que dice si Claude Code ya aceptó una carpeta) sólo toma un puesto que ya está y
 * que ya fue aceptado, sin crear los que falten; si no hay ninguno libre así, `{ ok: false, none: true, message }`.
 */
function take(opts = {}) {
  const branch = String(opts.branch || '');
  if (!branch || branch.startsWith('-') || git(opts.repo || process.cwd(), ['check-ref-format', '--branch', branch]).problem) {
    return no(`«${branch}» no es un nombre de rama válido: no tomé ningún puesto.`);
  }
  let main;
  if (opts.trusted) {
    const m = mainCheckout(opts.repo || process.cwd(), opts.home);
    if (m.problem) return no(`No hay puestos: ${m.problem}.`);
    main = m.main;
  } else {
    const e = ensure(opts);
    if (!e.ok) return e;
    main = e.main;
  }
  const r = mainCheckout(main, opts.home);
  return withLock(r.common, () => {
    const home = opts.home || os.homedir();
    const p = present(r.main, home);
    if (p.problem) return no(`No pude listar los worktrees de ${r.main} (${p.problem}).`);
    const self = opts.sessionId !== undefined ? opts.sessionId : require(path.join(__dirname, '..', 'lib', 'live-sessions.js')).selfFromEnv();
    const ninguno = (message) => (opts.trusted ? { ok: false, none: true, message } : no(message));
    // la rama ya está en una carpeta: si es un puesto se toma ése; si no, no hay puesto que la pueda tener
    const donde = p.branches.get(branch);
    if (donde) {
      const ya = p.slots.find((x) => x.path === donde);
      if (!ya) return ninguno(`La rama ${branch} ya está en ${donde}, que no es un puesto: no tomé ninguno. Abrí la sesión ahí, o sacá la rama de esa carpeta.`);
      if (opts.trusted && !opts.trusted(ya.path)) return ninguno(`La rama ${branch} ya está en el puesto ${ya.n}, que Claude Code no tiene aceptado: no tomé ninguno.`);
      const vivas = vivasEn(ya.path, { self, home, quietas: true });
      if (vivas.length) return no(`La rama ${branch} ya está en el puesto ${ya.n} (${ya.path}), con otra sesión viva adentro (${vivas.map((v) => v.id).join(', ')}): no tomé ninguno.`);
      const sinAnotar = noteSlot(opts, 'take', ya.path, branch);
      const cambios = ya.dirty ? ' Tiene cambios sin commitear de antes.' : '';
      return { ok: true, path: ya.path, n: ya.n, branch, created: false, reused: true, message: `La rama ${branch} ya estaba en el puesto ${ya.n} de ${r.main}: lo tomé ahí.${cambios}${sinAnotar}` };
    }
    if (p.logProblem) return no(`No pude leer el registro de puestos (${p.logProblem}): no sé cuál está tomado, no tomé ninguno.`);
    const conVida = [];
    const s = p.slots.find((x) => {
      if (!x.free || (opts.trusted && !opts.trusted(x.path))) return false;
      const vivas = vivasEn(x.path, { self, home });
      if (vivas.length) conVida.push(`${x.n} (sesión ${vivas.map((v) => v.id).join(', ')})`);
      return !vivas.length;
    });
    const porVida = conVida.length ? ` Libres pero con otra sesión viva adentro: ${conVida.join('; ')}.` : '';
    const anotados = p.slots.filter((x) => !x.branch && x.holder);
    const porRegistro = anotados.length ? ` Sobre main pero tomados en el registro de puestos: ${anotados.map((x) => `${x.n} (${holderName(x.holder)})`).join('; ')}; si ya no lo usa, soltalo con work-slots.js release <puesto>.` : '';
    if (!s && opts.trusted) return { ok: false, none: true, message: `En ${r.main} no hay un puesto libre que Claude Code ya haya aceptado: no tomé ninguno.${porVida}${porRegistro}` };
    if (!s) return no(`En ${r.main} no hay puesto libre (${p.slots.length - p.slots.filter((x) => x.free).length} de ${p.slots.length} ocupados): no tomé ninguno.${porVida}${porRegistro}`);
    const exists = !git(r.main, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]).problem;
    if (!exists) git(r.main, ['fetch', '-q', 'origin', 'main']);
    const from = opts.from || (git(r.main, ['rev-parse', '--verify', '-q', BASE]).problem ? 'HEAD' : BASE);
    const sw = exists ? git(s.path, ['switch', '-q', branch]) : git(s.path, ['switch', '-q', '--no-track', '-c', branch, from]);
    if (sw.problem) return no(`No pude cambiar el puesto ${s.path} a la rama ${branch} (${sw.problem}): sigue libre.`);
    const sinAnotar = noteSlot(opts, 'take', s.path, branch);
    return { ok: true, path: s.path, n: s.n, branch, created: !exists, message: `Tomé el puesto ${s.n} de ${r.main}, en la rama ${branch}.${sinAnotar}` };
  });
}

/**
 * Deja el puesto sobre main, sin rama y libre. La rama queda. Con cambios sin commitear no lo suelta. Va bajo el candado
 * de los puestos: si no, una suelta anotada después de una toma de `claim` dejaría libre el puesto de la relanzada.
 */
function release(opts = {}) {
  const dir = path.resolve(opts.slot || process.cwd());
  const r = mainCheckout(dir, opts.home);
  if (r.problem) return no(`No solté nada: ${r.problem}.`);
  return withLock(r.common, () => releaseLocked(opts, dir, r), RELEASE_LOCK_WAIT_MS);
}
const RELEASE_LOCK_WAIT_MS = 5000;
function releaseLocked(opts, dir, r) {
  const p = present(r.main, opts.home);
  if (p.problem) return no(`No pude listar los worktrees de ${r.main} (${p.problem}).`);
  const real = fs.realpathSync(dir);
  const s = p.slots.find((x) => fs.realpathSync(x.path) === real);
  if (!s) return no(`${dir} no es un puesto de ${r.main}: no lo toco.`);
  if (s.dirty !== false) return no(`El puesto ${s.path} tiene cambios sin commitear: commitealos o descartalos y volvé a soltarlo.`);
  git(s.path, ['fetch', '-q', 'origin', 'main']);
  const base = git(s.path, ['rev-parse', '--verify', '-q', BASE]).problem ? null : BASE;
  if (!base) return no(`El puesto ${s.path} no tiene ${BASE}: no sé dónde dejarlo.`);
  const sw = git(s.path, ['switch', '-q', '--detach', base]);
  if (sw.problem) return no(`No pude dejar el puesto ${s.path} sobre main (${sw.problem}).`);
  const sinAnotar = noteSlot(opts, 'release', s.path, s.branch);
  return { ok: true, path: s.path, branch: s.branch, message: `Solté el puesto ${s.n}: quedó sobre main y libre${s.branch ? `; la rama ${s.branch} queda` : ''}.${sinAnotar}` };
}

/**
 * Vuelve a tomar, a nombre de `owner`, el puesto donde está `folder`, sin tocar git: lo usa `coordination.js relaunch`
 * antes de relanzar una sesión en su carpeta (T-986). Una sesión que soltó su puesto y se relanzó ahí sigue trabajando
 * en esa carpeta; sin volver a tomarlo, queda libre y se lo dan a otra. Va bajo el candado de los puestos, el mismo de
 * `take`: entre las dos, una sola se queda con el puesto. `mine(e)` dice si una toma anotada es de la misma sesión (por
 * defecto, el mismo nombre o la misma sesión que `owner`); `waitMs`, cuánto espera el candado.
 * `{ ok: true, slot: null }` si la carpeta no es un puesto; `{ ok: true, slot, n, claimed }` si lo tomó (`claimed`) o ya
 * era suyo (`already`); `{ ok: false, taken: true, holder, message }` si lo tomó otra sesión; `{ ok: false, message }`
 * si no se pudo saber.
 */
function claim(opts = {}) {
  const home = opts.home || os.homedir();
  const folder = opts.folder ? path.resolve(opts.folder) : null;
  if (!folder || !fs.existsSync(folder)) return { ok: true, slot: null };
  const r = mainCheckout(folder, home);
  if (r.problem) return { ok: true, slot: null };
  const top = git(folder, ['rev-parse', '--show-toplevel']);
  if (top.problem) return { ok: true, slot: null };
  const here = fs.realpathSync(top.out);
  const owner = opts.owner && typeof opts.owner === 'object' ? opts.owner : {};
  const mine = typeof opts.mine === 'function' ? opts.mine : (e) => Boolean((owner.name && e.name === owner.name) || (owner.session && e.session === owner.session));
  return withLock(r.common, () => {
    const p = present(r.main, home);
    if (p.problem) return no(`No pude listar los worktrees de ${r.main} (${p.problem}).`);
    const s = p.slots.find((x) => x.path === here);
    if (!s) return { ok: true, slot: null };
    if (p.logProblem) return no(`No pude leer el registro de puestos (${p.logProblem}): no sé si otra sesión tomó el puesto ${s.n} (${s.path})`);
    if (s.holder && mine(s.holder)) {
      // ya es suyo, pero anotado con otra identidad (su conversación de antes de retomarla, o sin nombre): se anota de
      // nuevo con la de ahora, así el próximo relanzamiento y el cierre la reconocen
      const otraForma = (owner.name && s.holder.name !== owner.name) || (!owner.name && owner.session && s.holder.session !== owner.session);
      if (otraForma) noteSlot({ ...opts, home }, 'take', s.path, s.branch || s.holder.branch);
      return { ok: true, slot: s.path, n: s.n, claimed: false, already: true };
    }
    if (s.holder) {
      const rama = s.branch || s.holder.branch;
      return { ok: false, taken: true, holder: s.holder, slot: s.path, n: s.n, message: `El puesto ${s.n} (${s.path}) lo tomó ${holderName(s.holder)}${rama ? ` para la rama ${rama}` : ''} después de que se soltara` };
    }
    const sinAnotar = noteSlot({ ...opts, home }, 'take', s.path, s.branch);
    if (sinAnotar) return no(`No pude volver a tomar el puesto ${s.n} (${s.path}):${sinAnotar.replace(/:.*$/, '')}`);
    return { ok: true, slot: s.path, n: s.n, claimed: true };
  }, Number.isFinite(opts.waitMs) ? opts.waitMs : 0);
}

/** Deshace una toma de `claim` que no se usó (la sesión no se relanzó): anota que el puesto se soltó, sin tocar git. */
function unclaim(opts = {}) {
  const sinAnotar = noteSlot(opts, 'release', opts.slot, null);
  return sinAnotar ? no(sinAnotar.trim()) : { ok: true };
}

const claudeConfigFile = (home, env) => (env && env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json'));

// Las carpetas donde una sesión de fondo ya abrió: Claude Code las aceptó. Roto o sin archivo, ninguna.
const acceptedFile = (home) => path.join(stateDir(home || os.homedir()), 'coordination', 'accepted-folders.json');
function readAccepted(home) {
  try {
    const d = JSON.parse(fs.readFileSync(acceptedFile(home), 'utf8'));
    return new Set(Array.isArray(d.folders) ? d.folders.filter((f) => typeof f === 'string') : []);
  } catch { return new Set(); }
}

/** Anota una carpeta donde Claude Code abrió una sesión de fondo, o la saca con `accepted: false`. Tira si no puede. */
function noteAccepted({ home, folder, accepted = true }) {
  const real = fs.existsSync(folder) ? fs.realpathSync(folder) : path.resolve(folder);
  const set = readAccepted(home);
  if (accepted === set.has(real)) return;
  if (accepted) set.add(real); else set.delete(real);
  const file = acceptedFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ folders: [...set].sort() }, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/**
 * Qué carpetas aprobó Claude Code, hasta donde se puede ver: su propia entrada en la configuración, o una sesión de fondo
 * que ya abrió ahí. `{ trusted: (ruta real) => bool }` o `{ problem }` si la configuración no se pudo leer.
 */
function trustCheck(opts = {}) {
  const home = opts.home || os.homedir();
  const file = claudeConfigFile(home, opts.env || process.env);
  let projects = {};
  try {
    projects = (JSON.parse(fs.readFileSync(file, 'utf8')) || {}).projects || {};
  } catch (e) {
    if (e.code !== 'ENOENT') return { problem: `No pude leer ${file} (${e.code || 'no es JSON'}): no sé qué puestos están aprobados.` };
  }
  const accepted = readAccepted(home);
  return { trusted: (p) => Boolean((projects[p] && projects[p].hasTrustDialogAccepted === true) || accepted.has(p)) };
}

/**
 * Los puestos sin aprobación a la vista: los que pueden faltar. Nunca da uno por aprobado sin su propia entrada o una
 * sesión de fondo que ya abrió ahí. `{ ok, pending: [rutas], message }` o `{ ok: false, message }`.
 */
function pendingTrust(opts = {}) {
  const home = opts.home || os.homedir();
  const repos = opts.repo ? [opts.repo] : readRegistry(home);
  const tc = trustCheck({ ...opts, home });
  if (tc.problem) return no(tc.problem);
  const pending = [];
  let total = 0;
  for (const repo of repos) {
    const l = list({ ...opts, repo });
    if (!l.ok) return no(l.message);
    total += l.slots.length;
    // la entrada de su carpeta principal valía con 2.1.312 y con 2.1.330 ya no
    for (const s of l.slots) if (!tc.trusted(s.path)) pending.push(s.path);
  }
  let message;
  if (pending.length) {
    message = `${pending.length} puesto(s) sin aprobación a la vista: no sé si Claude Code los tiene aprobados (Claude Code 2.1.330 los aprueba aparte y no lo anota). Si al abrir una sesión ahí dice que la carpeta no está aprobada, abrí claude una vez en esa carpeta (aceptá si pregunta y salí):`;
  } else if (total) {
    message = `Los ${total} puesto(s) están aprobados en Claude Code: cada uno tiene su propia aprobación anotada o ya abrió ahí una sesión de fondo.`;
  } else {
    message = repos.length ? 'Los repos anotados no tienen puestos todavía.' : 'Todavía no hay puestos en ningún repo.';
  }
  return { ok: true, pending, message };
}

// ── La línea de comandos ──

const cdLine = (p) => `cd "${p}"`;

function flags(argv) {
  const out = { rest: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (/^--[a-z-]+$/.test(a)) {
      const v = argv[++i];
      if (v === undefined || v === '') throw new Error(`${a} pide un valor`);
      out[a.slice(2)] = v;
    } else out.rest.push(a);
  }
  return out;
}

function main(argv) {
  const [cmd, ...more] = argv;
  let f;
  try { f = flags(more); } catch (e) { process.stderr.write(`work-slots.js: ${e.message}\n`); return 2; }
  const base = { env: process.env, ...(f.repo ? { repo: path.resolve(f.repo) } : {}) };
  const say = (r, extra = []) => { process.stdout.write(`${[r.message, ...extra].filter(Boolean).join('\n')}\n`); return r.ok ? 0 : 1; };
  if (cmd === 'ensure') {
    const r = ensure(base);
    return say(r, r.ok ? r.slots.map((s) => `  ${s.n}  ${cdLine(s.path)}`) : []);
  }
  if (cmd === 'list') {
    const r = list(base);
    if (r.ok && f.json) { process.stdout.write(`${JSON.stringify(r, null, 2)}\n`); return 0; }
    if (!r.ok) return say(r);
    const rows = r.slots.map((s) => `  ${s.n}  ${s.free ? 'libre  ' : 'ocupado'}  ${s.branch || (s.dirty ? 'sin rama, con cambios' : s.holder ? `sin rama, tomado por ${holderName(s.holder)}` : 'sobre main')}  ${cdLine(s.path)}`);
    return say({ ok: true, message: r.slots.length ? `Puestos de ${r.main} (tope ${r.cap}):` : `${r.main} todavía no tiene puestos: los crea «ensure» o el primer «take».` }, rows);
  }
  if (cmd === 'take') {
    const r = take({ ...base, branch: f.branch, from: f.from });
    return say(r, r.ok ? [cdLine(r.path)] : []);
  }
  if (cmd === 'release') return say(release({ ...base, slot: f.rest[0] }));
  if (cmd === 'pending-trust') {
    const r = pendingTrust(base);
    return say(r, r.ok ? r.pending.map((p) => `  ${cdLine(p)} && claude`) : []);
  }
  process.stderr.write('uso: work-slots.js ensure | list [--json] | take --branch <rama> [--from <ref>] | release [<puesto>] | pending-trust   (todos aceptan --repo <repo>)\n');
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { ensure, list, take, release, claim, unclaim, pendingTrust, slotPath, trustCheck, noteAccepted, acceptedFile, slotLog, slotLogFile };
