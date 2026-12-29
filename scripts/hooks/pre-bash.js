#!/usr/bin/env node
'use strict';
/**
 * pre-bash.js — la entrada única de los frenos de consola de Claude Code (historia 10.27). Antes de cada comando por
 * Bash, PowerShell o Monitor corre, en un solo proceso, los frenos que el instalador escribió en su línea:
 *
 *   node pre-bash.js --member "<freno>" "<matcher>" [--member …]
 *
 * Cada freno en JS corre en su hilo, sin tocar su archivo; los dos en bash, como procesos hijos (scripts/lib/
 * pre-bash-group.js). Corren todos, aunque uno frene, y recién después se junta la respuesta (`combine`):
 *   · alguno salió con 2 → sale 2 con el texto de cada uno que frenó, en el orden de la línea, y los avisos de los
 *     demás debajo (en Windows, la misma negativa en JSON con 0, como run-sh-hook.js --gate: PowerShell cambia el 2
 *     por 1);
 *   · si no, alguno contestó una decisión en JSON → un solo JSON con la más fuerte (deny > defer > ask > allow) y los
 *     motivos de todos los que la dieron;
 *   · si no, 0 con los avisos de todos en un JSON (el texto de un freno que sale con 1 va como aviso a la persona); si
 *     nadie dijo nada, nada.
 *
 * Si el grupo no carga o se cae, este lanzador corre aparte, a la vez, cada freno que no dejó su resultado, y junta con
 * las mismas reglas: un grupo roto nunca deja pasar lo que hoy frena un freno. Lo anota en hook-errors.log.
 * Red: scripts/tests/pre-bash-group.test.js y scripts/tests/pre-bash-parity.test.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// Todo git de los frenos, en sus hilos y en sus procesos hijos, lee los objetos de verdad: sin reemplazos (`git replace`)
// ni injertos, que muestran otro commit que el que se guarda o sale (T-1889). Va antes de correr ningún freno. Sin la
// biblioteca común, al menos sin los reemplazos.
try { require(path.join(__dirname, '..', 'lib', 'clean-git-env.js')).useRealObjects(); } catch { process.env.GIT_NO_REPLACE_OBJECTS = '1'; }

const ORDEN = { deny: 4, defer: 3, ask: 2, allow: 1 };

function parseArgs(argv) {
  const members = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--member' && i + 2 < argv.length + 1 && typeof argv[i + 1] === 'string') {
      members.push({ file: argv[i + 1], matcher: typeof argv[i + 2] === 'string' ? argv[i + 2] : '' });
      i += 2;
    }
  }
  return members;
}

function stateDirOf(home = os.homedir()) {
  // sin el lector de la carpeta del estado, los frenos corren igual: su carpeta de trabajo y el registro van a la
  // carpeta temporal (un freno que no arranca por eso dejaría pasar el comando)
  try { return require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home); } catch { return path.join(os.tmpdir(), 'tycon-pre-bash'); }
}

// con la marca que lee el aviso de fallas del arranque (scripts/hooks/hook-failures-notice.js): FAILED OPEN cuando los
// frenos corren igual aparte, FRENÓ POR FALLA cuando el comando no corrió
function anotar(stateDir, motivo, frena = false) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'hook-errors.log'), `[${new Date().toISOString()}] pre-bash ${frena ? 'FRENÓ POR FALLA' : 'FAILED OPEN'}: ${motivo}\n\n`, 'utf8');
  } catch { /* sin dónde anotarlo, el respaldo corre igual */ }
}

/** El JSON de un freno que contestó en JSON, o null. */
function jsonOf(text) {
  const t = String(text || '').trim();
  if (!t.startsWith('{')) return null;
  try { const j = JSON.parse(t); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; }
}

const join = (parts) => parts.map((s) => String(s).trim()).filter(Boolean).join('\n');

/**
 * La respuesta del grupo a partir de los resultados, en el orden de la línea: `{ code, stdout, stderr }`.
 * Un freno vencido cuya política frena al vencer (`frenaAlVencer`) cuenta como uno que frenó, y el cartel dice que fue por
 * tiempo y le pide al agente que repita el comando una vez; si ese comando ya había vencido (`again`, lo dice `lateAgain`),
 * que no lo repita. Uno que murió sin código (no arrancó o lo mató una señal) va por `frenaAlMorir` (sin ese dato, por la
 * de vencer); si no frena, pasa como hoy un gancho suelto que no corre, pero con su aviso: de afuera no se confunde con uno
 * que dejó pasar.
 */
function combine(results, { platform = process.platform, again = false } = {}) {
  const avisosDe = (r) => {
    const j = jsonOf(r.stdout);
    const out = [];
    if (j) {
      const h = j.hookSpecificOutput || {};
      if (typeof h.additionalContext === 'string') out.push(h.additionalContext);
      if (typeof j.systemMessage === 'string') out.push(j.systemMessage);
      if (j.continue === false && typeof j.stopReason === 'string') out.push(j.stopReason);
    } else if (String(r.stdout || '').trim()) out.push(r.stdout);
    if (r.code !== 2 && r.code !== 0 && String(r.stderr || '').trim()) out.push(r.stderr);
    return out;
  };
  // el motivo de un freno que negó en JSON (salida 0, como background-question-guard.js): también frenó, y su texto va
  // con el de los que salieron 2
  const negoEnJson = (r) => {
    const h = (jsonOf(r.stdout) || {}).hookSpecificOutput || {};
    return h.permissionDecision === 'deny' && typeof h.permissionDecisionReason === 'string' ? h.permissionDecisionReason : null;
  };
  const murio = (r) => r.code === null && !r.timedOut;
  const frena = (r) => r.code === 2 || (r.timedOut && r.frenaAlVencer) || (murio(r) && (r.frenaAlMorir === undefined ? r.frenaAlVencer : r.frenaAlMorir));
  const vencido = (r) => `⛔ tycon: ${again ? 'otra vez ' : ''}tardé de más, el freno ${path.basename(r.file)} no decidió a tiempo: el comando no corrió. ${again
    ? 'La máquina está muy cargada: no lo repitas ahora. Seguí con algo que no use la consola, o esperá a que terminen las pruebas y las otras sesiones. Si lo necesitás ya, decíselo a la persona.'
    : 'Fue por tiempo, no por lo que hace el comando. Repetí el comando vos, tal cual y una sola vez.'}`;
  const frenaron = results.filter(frena);
  if (frenaron.length) {
    const texto = join([
      ...frenaron.map((r) => (r.timedOut && r.code !== 2 ? vencido(r) : murio(r) ? `⛔ tycon: el freno ${path.basename(r.file)} no pudo correr y su regla es frenar: el comando no corre.` : (String(r.stderr || '').trim() || `⛔ tycon: el freno ${path.basename(r.file)} frenó este comando, sin decir el motivo.`))),
      ...results.filter((r) => !frena(r)).map(negoEnJson).filter(Boolean),
      ...results.filter((r) => !frena(r)).flatMap(avisosDe),
    ]);
    if (platform === 'win32') {
      return { code: 0, stdout: `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: texto } })}\n`, stderr: '' };
    }
    return { code: 2, stdout: '', stderr: `${texto}\n` };
  }
  let decision = null;
  const motivos = [];
  const contexto = [];
  const mensajes = [];
  let cont = null;
  for (const r of results) {
    const j = jsonOf(r.stdout);
    if (j) {
      const h = j.hookSpecificOutput || {};
      const d = typeof h.permissionDecision === 'string' && ORDEN[h.permissionDecision] ? h.permissionDecision : null;
      if (d && (!decision || ORDEN[d] > ORDEN[decision])) { decision = d; motivos.length = 0; }
      if (d && d === decision && typeof h.permissionDecisionReason === 'string') motivos.push(h.permissionDecisionReason);
      if (typeof h.additionalContext === 'string') contexto.push(h.additionalContext);
      if (typeof j.systemMessage === 'string') mensajes.push(j.systemMessage);
      if (j.continue === false) cont = { continue: false, stopReason: typeof j.stopReason === 'string' ? j.stopReason : undefined };
    } else if (String(r.stdout || '').trim()) mensajes.push(r.stdout);
    if (r.code !== 0 && r.code !== 2 && String(r.stderr || '').trim()) mensajes.push(r.stderr);
    if (r.code === null && r.timedOut && !r.frenaAlVencer) mensajes.push(`⚠️ tycon: el freno ${path.basename(r.file)} no decidió a tiempo y pasa, como un gancho vencido.`);
    if (murio(r)) mensajes.push(`⚠️ tycon: el freno ${path.basename(r.file)} no pudo correr${r.error ? ` (${String(r.error).split('\n')[0].slice(0, 120)})` : ''} y pasa, como un gancho suelto que no corre; queda anotado en hook-errors.log.`);
  }
  if (!decision && !contexto.length && !mensajes.length && !cont) return { code: 0, stdout: '', stderr: '' };
  const out = {};
  if (decision || contexto.length) {
    out.hookSpecificOutput = { hookEventName: 'PreToolUse' };
    if (decision) { out.hookSpecificOutput.permissionDecision = decision; out.hookSpecificOutput.permissionDecisionReason = join(motivos); }
    if (contexto.length) out.hookSpecificOutput.additionalContext = join(contexto);
  }
  if (mensajes.length) out.systemMessage = join(mensajes);
  if (cont) Object.assign(out, cont);
  return { code: 0, stdout: `${JSON.stringify(out)}\n`, stderr: '' };
}

// cuánto se recuerda que un comando venció: pasado ese tiempo, el cartel vuelve a pedir que se repita
const LATE_MS = 30 * 60 * 1000;
// uno repetido tarda en vencer lo mismo que el primero: el que vence antes es otro agente de la sesión corriendo a la vez
const LATE_AGAIN_FROM_MS = 20 * 1000;
/**
 * ¿Este mismo comando ya había vencido en esta sesión? Anota esta vez, con un archivo por comando (sin el comando) en la
 * carpeta del estado, y saca los viejos. Sin poder leer el evento o la marca cuenta como la primera: ese cartel pide
 * repetir una sola vez.
 */
function lateAgain(results, { input, stateDir, now = Date.now() }) {
  if (!results.some((r) => r && r.timedOut && r.code !== 2 && r.frenaAlVencer)) return false;
  const dir = path.join(stateDir, 'pre-bash-late');
  const age = (f) => { try { return now - fs.statSync(path.join(dir, f)).mtimeMs; } catch { return NaN; } };
  try {
    const e = JSON.parse(input);
    const name = require('crypto').createHash('sha256').update(JSON.stringify([e.session_id, e.tool_input.command])).digest('hex').slice(0, 32);
    const last = age(name);
    // la marca guarda qué se contestó: a la misma vez, contestada de nuevo, le toca lo mismo
    const again = last < LATE_AGAIN_FROM_MS ? fs.readFileSync(path.join(dir, name), 'utf8') === 'again' : last < LATE_MS;
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (age(f) >= LATE_MS) fs.rmSync(path.join(dir, f), { force: true });
    fs.writeFileSync(path.join(dir, name), again ? 'again' : '');
    fs.utimesSync(path.join(dir, name), new Date(now), new Date(now));
    return again;
  } catch (e) {
    anotar(stateDir, `no pude anotar que este comando venció (${String(e && e.message).split('\n')[0].slice(0, 200)}): si vuelve a vencer, el cartel pide repetirlo otra vez`, true);
    return false;
  }
}

/** Los resultados que el grupo dejó en la carpeta del evento, por posición en la línea. */
function leftBehind(dir) {
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const m = /^(\d+)\.json$/.exec(n);
    if (!m) continue;
    try { out.set(Number(m[1]), JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))); } catch { /* a medio escribir: corre aparte */ }
  }
  return out;
}

/** El camino de respaldo: cada freno que no dejó su resultado, aparte y a la vez, con las reglas de siempre. */
async function fallback({ input, members, dir, env, cwd, platform, apart }) {
  const done = leftBehind(dir);
  const tool = (() => { try { const e = JSON.parse(input); return e && typeof e.tool_name === 'string' && e.tool_name ? e.tool_name : null; } catch { return null; } })();
  const chosen = members.filter((m) => {
    if (!tool) return true;
    try { return new RegExp(`^(?:${m.matcher || '.*'})$`).test(tool); } catch { return true; }
  });
  const results = await Promise.all(chosen.map(async (m) => {
    const idx = members.indexOf(m);
    if (done.has(idx)) return done.get(idx);
    const r = await apart(m, input, { env, cwd, platform });
    return Object.assign({ file: m.file, how: 'aparte' }, r);
  }));
  return results;
}

/** Un freno aparte sin el grupo: node o bash, con el evento por la entrada (respaldo propio, sin cargar el grupo). */
function apartSinGrupo(member, input, { env, cwd, platform }) {
  const { spawnSync } = require('child_process');
  let program = process.execPath;
  if (/\.sh$/i.test(member.file)) {
    program = 'bash';
    if (platform === 'win32') {
      try { const b = require(path.join(__dirname, '..', 'lib', 'git-bash.js')).findGitBash({ env }); program = b && b.path; } catch { program = null; }
      if (!program) return Promise.resolve({ code: 2, stdout: '', stderr: `🛑 tycon: el freno ${path.basename(member.file)} no pudo correr: no encontré Git Bash. Por seguridad, el comando no sigue.` });
    }
  }
  return new Promise((resolve) => {
    const { spawn } = require('child_process');
    let child;
    try { child = spawn(program, [member.file], { env, cwd, windowsHide: true }); } catch (e) { resolve({ code: null, stdout: '', stderr: '', error: e.message }); return; }
    // como bytes, leídos al final: una letra partida entre dos pedazos no se rompe
    const o = []; const e2 = [];
    const text = (a) => Buffer.concat(a).toString('utf8');
    child.stdout.on('data', (d) => { o.push(d); });
    child.stderr.on('data', (d) => { e2.push(d); });
    child.on('error', (e) => resolve({ code: null, stdout: text(o), stderr: text(e2), error: e.message }));
    child.on('close', (code, signal) => resolve({ code, stdout: text(o), stderr: text(e2), error: code === null ? `señal ${signal}` : null }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    void spawnSync;
  });
}

// lo que pueden haber tardado los frenos para que valga la pena cambiar la negativa: en una máquina normal tardan mucho menos
const ASK_AGAIN_WITHIN_MS = 15000;
/**
 * En Windows, en lugar de la negativa en rojo con el cuadro de una firma, el pedido de ese cuadro: el comando cambia por
 * su `owner-decisions.js show -- <…>`, que corre sin ejecutar la firma ni dejar un permiso (owner-decisions.js
 * `enVezDeNegar` decide si se puede). Sólo con una única negativa, la del freno de seguridad, con todos los frenos
 * corridos y ninguno que pida otra decisión; los avisos de los demás van igual. Null ante cualquier duda: la negativa
 * de siempre. También si los frenos ya tardaron (`elapsedMs`): cambiarla hace la misma consulta dos veces más, una acá y
 * otra en el pedido (con la máquina cargada, 120 s hasta ver el cuadro), y la negativa ya lo trae.
 */
function cuadroEnVezDeNegar(results, { input, env, platform, home, cambiar, elapsedMs = 0 }) {
  if (platform !== 'win32' || elapsedMs > ASK_AGAIN_WITHIN_MS || results.some((r) => !r || r.code === null || r.timedOut)) return null;
  const negoJson = (r) => ((jsonOf(r.stdout) || {}).hookSpecificOutput || {}).permissionDecision === 'deny';
  const negaron = results.filter((r) => r.code === 2 || negoJson(r));
  if (negaron.length !== 1 || path.basename(negaron[0].file) !== 'safety-guard-pre.sh') return null;
  const n = negaron[0];
  const texto = n.code === 2 ? String(n.stderr || '') : String(jsonOf(n.stdout).hookSpecificOutput.permissionDecisionReason || '');
  const resto = jsonOf(combine(results.filter((r) => r !== n), { platform }).stdout) || {};
  if (resto.continue === false || (resto.hookSpecificOutput && resto.hookSpecificOutput.permissionDecision)) return null;
  let evento;
  try { evento = JSON.parse(input); } catch { return null; }
  const r = (cambiar || require(path.join(__dirname, '..', 'lib', 'owner-decisions.js')).enVezDeNegar)({ evento, texto, casa: home, env, plataforma: platform });
  if (!r || typeof r.comando !== 'string' || !r.comando) return null;
  const out = { hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'allow',
    permissionDecisionReason: 'Este comando pide la firma de la persona: en su lugar corre el pedido de su cuadro, que no ejecuta la firma ni deja un permiso.',
    updatedInput: { ...evento.tool_input, command: r.comando },
  } };
  if (resto.hookSpecificOutput && resto.hookSpecificOutput.additionalContext) out.hookSpecificOutput.additionalContext = resto.hookSpecificOutput.additionalContext;
  if (resto.systemMessage) out.systemMessage = resto.systemMessage;
  return { code: 0, stdout: `${JSON.stringify(out)}\n`, stderr: '' };
}

/** La respuesta juntada, o en Windows el pedido del cuadro en lugar de su negativa; un error acá deja la negativa. */
function responder(results, o) {
  const r = combine(results, { platform: o.platform, again: lateAgain(results, { input: o.input, stateDir: stateDirOf(o.home), now: o.now }) });
  try {
    if (r.code === 0 && !/"permissionDecision":"deny"/.test(r.stdout)) return r;
    return cuadroEnVezDeNegar(results, o) || r;
  } catch (e) {
    anotar(stateDirOf(o.home), `el pedido del cuadro en lugar de la negativa se cayó (${String(e && e.message).split('\n')[0].slice(0, 200)}): queda la negativa`, true);
    return r;
  }
}

const GROUP_PATH = path.join(__dirname, '..', 'lib', 'pre-bash-group.js');
// La carpeta del evento que el padre le da al hijo en Windows (`asChild`): si el hijo se cae, el padre lee ahí lo que
// cada freno ya decidió
const DIR_FLAG = '--pre-bash-dir';
function dirOf(argv) {
  const i = argv.indexOf(DIR_FLAG);
  return i >= 0 && typeof argv[i + 1] === 'string' && argv[i + 1] ? argv[i + 1] : null;
}
function newEventDir(stateDir) { return path.join(stateDir, 'pre-bash', `${process.pid}-${Date.now().toString(36)}`); }

/** El respaldo: los frenos que no dejaron su resultado en `dir`, aparte, y la respuesta juntada. Anota los que no corren. */
async function runApartAndCombine({ input, members, dir, stateDir, env, cwd, platform, groupPath = GROUP_PATH }) {
  // si el grupo no carga, un freno que muere aparte frena: no se sabe si su regla es pasar
  let apart = async (m, i, o) => Object.assign(await apartSinGrupo(m, i, o), { frenaAlVencer: true });
  try {
    const g = require(groupPath);
    if (typeof g.runApart === 'function') {
      const tabla = typeof g.plazos === 'function' ? g.plazos() : null;
      apart = async (m, i, o) => {
        // sin la tabla, lo mismo que hace el grupo: el plazo de los relojes, frena al vencer y no al morir
        const p = tabla ? tabla.get(path.basename(m.file)) : g.SIN_TABLA;
        // con el mismo plazo que en el grupo, y el tope de los relojes para el que tiene reloj propio (aparte lo arranca)
        const ms = p ? (p.reloj ? Math.max(p.ms, 60 * 1000) : p.ms) : undefined;
        const r = await g.runApart(m, i, Object.assign({ env }, o, ms ? { ms } : {}));
        if (!p && !tabla) return Object.assign({}, r, { frenaAlVencer: true });
        // la misma regla que en el grupo
        const alVencer = Boolean(p) && (r.timedOut && typeof g.frenaVencido === 'function' ? g.frenaVencido(p, m, i) : Boolean(p.frenaAlVencer));
        return Object.assign({}, r, { frenaAlVencer: alVencer, frenaAlMorir: p && p.frenaAlMorir });
      };
    }
  } catch { /* el grupo no carga: el respaldo propio */ }
  const results = await fallback({ input, members, dir, env, cwd, platform, apart });
  for (const r of results) if (r && r.code === null) anotar(stateDir, r.timedOut ? `el freno ${path.basename(r.file)} no decidió a tiempo aparte ${r.frenaAlVencer ? 'y frena' : 'y pasa'}` : `el freno ${path.basename(r.file)} no pudo correr aparte (${String(r.error || 'sin código de salida').split('\n')[0].slice(0, 200)})`, Boolean(r.timedOut && r.frenaAlVencer));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* queda en la carpeta del estado */ }
  return combine(results, { platform, again: lateAgain(results, { input, stateDir }) });
}

async function main({ argv = process.argv.slice(2), env = process.env, cwd = process.cwd(), platform = process.platform, home = os.homedir(), groupPath = GROUP_PATH, readInput = () => fs.readFileSync(0, 'utf8'), now = Date.now } = {}) {
  const started = now();
  let input = '';
  try { input = readInput(); } catch { input = ''; }
  const members = parseArgs(argv);
  const stateDir = stateDirOf(home);
  const dir = dirOf(argv) || newEventDir(stateDir);
  let results;
  try {
    const group = require(groupPath);
    results = await group.run({ input, members, dir, stateDir, env, cwd, platform });
  } catch (e) {
    anotar(stateDir, `el grupo no cargó o se cayó (${String(e && e.message).split('\n')[0].slice(0, 200)}): corro aparte los frenos que no dejaron su resultado`);
    return runApartAndCombine({ input, members, dir, stateDir, env, cwd, platform, groupPath });
  }
  // la carpeta que eligió el padre (Windows) la borra él: si este hijo se cae al salir, ahí lee lo que ya se decidió
  if (!dirOf(argv)) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* queda en la carpeta del estado */ } }
  // un grupo caído no llega acá: por el respaldo, la negativa queda como siempre
  return responder(results, { input, env, platform, home, elapsedMs: now() - started });
}

// El argumento con que el padre lanza al grupo en Windows (`asChild`): con él, este proceso ya es el hijo.
const CHILD_MARK = '--pre-bash-child';
const CHILD_MARGIN_S = 20;

/**
 * En Windows el grupo corre como hijo de este proceso, que sólo lo lanza y mira cómo salió (como `comoHijo` de
 * gate-clock.js con el freno de escrituras, T-1108): una falla de Node mismo (una violación de acceso, salida
 * 3221225477) termina el proceso con todos sus hilos, ningún `try` la ve, y la herramienta toma esa salida como una falla
 * que no frena. Con el padre, 0 y 2 son la respuesta del grupo, que el padre pasa tal cual. Si el hijo se cae o no
 * arranca, el padre corre aparte cada freno que no dejó su resultado en la carpeta del evento (la elige el padre y se la
 * pasa al hijo) y junta con las mismas reglas: la respuesta es la de los frenos, no un «no» del lanzador que tapa el
 * motivo de cada uno (y frenaría también lo que ellos dejan pasar). Si tampoco el respaldo corre, o el hijo no contesta a
 * tiempo, frena. Todo queda en hook-errors.log. Fuera de Windows no se vio: corre en el mismo proceso. Promesa de `null`
 * si el grupo sigue en este proceso; si no, de `{ code, stdout, stderr }` para salir. La entrada la lee el padre y se la
 * da al hijo.
 */
async function asChild({ argv = process.argv, platform = process.platform, home = os.homedir(), env = process.env, cwd = process.cwd(), spawn = require('child_process').spawnSync, segundos = 600, readInput = () => fs.readFileSync(0, 'utf8'), groupPath = GROUP_PATH } = {}) {
  if (platform !== 'win32' || argv.includes(CHILD_MARK)) return null;
  const stateDir = stateDirOf(home);
  const frenar = (motivo) => {
    anotar(stateDir, `el grupo ${motivo}: el comando no corrió`, true);
    const texto = `⛔ tycon: los frenos de consola ${motivo}: el comando no corrió. Reintentalo; si se repite, decíselo a la persona.`;
    return { code: 0, stdout: `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: texto } })}\n`, stderr: '' };
  };
  let input = '';
  try { input = readInput(); } catch { input = ''; }
  const dir = newEventDir(stateDir);
  // la carpeta antes de los frenos: un último `--member` sin matcher no la toma como su matcher
  const r = spawn(process.execPath, [...process.execArgv, __filename, DIR_FLAG, dir, ...argv.slice(2), CHILD_MARK], { input, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: (segundos + CHILD_MARGIN_S) * 1000, maxBuffer: 64 * 1024 * 1024 });
  const borrar = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* queda en la carpeta del estado */ } };
  if (r.status === 0 || r.status === 2) { borrar(); return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }; }
  if (r.error && r.error.code === 'ETIMEDOUT') { borrar(); return frenar(`no contestaron en ${segundos + CHILD_MARGIN_S} s`); }
  const motivo = r.error && r.status === null && !r.signal ? `no pudieron arrancar (${r.error.code || r.error.message})` : `se cayeron (${r.status === null ? `señal ${r.signal || '?'}` : `salida ${r.status}`})`;
  anotar(stateDir, `el grupo ${motivo}: corro aparte los frenos que no dejaron su resultado`);
  try {
    return await runApartAndCombine({ input, members: parseArgs(argv.slice(2)), dir, stateDir, env, cwd, platform, groupPath });
  } catch (e) {
    return frenar(`${motivo} y no pude correrlos aparte (${String(e && e.message).split('\n')[0].slice(0, 120)})`);
  }
}

// cuánto se espera a los hilos vencidos antes de salir igual: lo que lanzaron se corta apenas vence su plazo
const LEAVE_MS = 5000;
/**
 * Sale con `code`, con la respuesta ya escrita. `process.exit` espera a todos los hilos: con uno trabado en una llamada que
 * no vuelve no sale, la herramienta corta el gancho a los 600 s y el comando corre sin mirar. A ése no se lo espera: en
 * Unix otro programa toma el lugar de este proceso y sale con el código, y en Windows el proceso se corta a sí mismo y el
 * padre (`asChild`) lee en la carpeta del evento lo que ya se decidió.
 */
async function leave(code, { groupPath = GROUP_PATH, platform = process.platform, proc = process, home = os.homedir() } = {}) {
  let ended = true;
  try { ended = await require(groupPath).lateThreadsEnded(LEAVE_MS); } catch { /* sin el grupo no hay hilos que esperar */ }
  if (!ended) {
    anotar(stateDirOf(home), `un freno vencido sigue trabado en una llamada que no vuelve: el gancho sale sin esperarlo (salida ${code})`, code !== 0);
    try {
      if (platform === 'win32') proc.kill(proc.pid, 'SIGKILL');
      else if (typeof proc.execve === 'function') proc.execve('/bin/sh', ['sh', '-c', `exit ${code}`], {});
    } catch { /* queda la salida común */ }
  }
  proc.exit(code);
}

module.exports = { parseArgs, combine, lateAgain, cuadroEnVezDeNegar, responder, fallback, leftBehind, main, asChild, leave, CHILD_MARK, DIR_FLAG };

if (require.main === module) {
  asChild().then((padre) => {
    if (!padre) return main({ argv: process.argv.slice(2).filter((a) => a !== CHILD_MARK) });
    return padre;
  }).then((r) => {
    // la respuesta se escribe entera y recién después se sale
    const escribir = (fd, s) => {
      if (!s) return;
      const b = Buffer.from(s);
      // una tubería sin bloqueo contesta EAGAIN cuando está llena: se reintenta hasta que entre
      for (let i = 0; i < b.length;) { try { i += fs.writeSync(fd, b, i); } catch (e) { if (e.code !== 'EAGAIN') throw e; } }
    };
    try { escribir(1, r.stdout); escribir(2, r.stderr); } catch { /* sin a quién escribir */ }
    return leave(r.code);
  }).catch((e) => {
    process.stderr.write(`⛔ tycon: los frenos de consola no pudieron correr (${e && e.message}): por seguridad, el comando no sigue.\n`);
    process.exitCode = 2;
  });
}
