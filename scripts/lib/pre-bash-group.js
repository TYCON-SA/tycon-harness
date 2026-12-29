'use strict';
// El grupo de los frenos de consola (historia 10.27): corre en un solo proceso los frenos que la entrada del grupo
// nombra, cada uno en su hilo y sin tocar su archivo (scripts/lib/pre-bash-member.js), y los dos frenos en bash como
// procesos hijos. Lo lanza scripts/hooks/pre-bash.js, que junta las respuestas y, si este archivo no carga o se cae,
// corre aparte cada freno que no dejó su resultado.
//
// Por qué: en Windows con el antivirus, cada proceso que arranca se revisa; once frenos en once procesos hacían esperar
// unos 5 s antes de cada comando. En un proceso, el antivirus revisa Node una vez.
//
// Qué deja: por cada freno, apenas termina, su resultado en `<carpeta del evento>/<n>.json`
// ({ file, code, stdout, stderr, how }): si el grupo se cae a mitad, lo que ya terminó no vuelve a correr.
// Plazo de cada freno: su reloj propio de la política de fallas más un margen, o su plazo del instalador, o el de la
// herramienta (600 s). En su hilo, un freno con reloj propio (lib/gate-clock.js) no lo arranca: el reloj sólo corre en el
// hilo principal. Por eso el grupo le da el tope de los relojes (50 s, el máximo que acepta su variable) más el margen, y
// al vencer hace lo que hace su reloj: frena. No lo corre otra vez: con la máquina cargada la segunda vuelta casi siempre
// vence también, y la persona espera el doble. Dejarlo pasar sería correr el comando sin mirarlo.
// El freno que al vencer deja pasar (la tabla lo dice: `al_vencer`), el que no tiene reloj, y el que no carga en su hilo,
// tira o termina sin código, se lanza aparte y vale lo que decida así; queda su línea FAILED en hook-errors.log.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const MEMBER = path.join(__dirname, 'pre-bash-member.js');
const POLICY = path.join(__dirname, '..', 'setup', 'hook-failure-policy.json');
const PLAZO_DE_LA_HERRAMIENTA_MS = 600 * 1000;
const MARGEN_MS = 10 * 1000;
// el reloj más largo que acepta la variable de un freno (lib/gate-clock.js, segundosDelReloj: de 1 a 50)
const RELOJ_MAXIMO_MS = 50 * 1000;
const SALIDA_MAXIMA = 4 * 1024 * 1024;
// hasta este largo se pregunta por el terreno de un freno vencido. Esa regla crece con el cuadrado del texto y corre en el
// hilo del grupo: con uno de 100 KB tarda más de 10 s, y mientras tanto no se atiende a los demás frenos
const TERRENO_MAXIMO = 32 * 1024;
// el plazo de un freno sin la tabla: el de los relojes. Con el de la herramienta, ella lo cortaría antes y el comando pasaría
const SIN_TABLA = Object.freeze({ ms: RELOJ_MAXIMO_MS + MARGEN_MS, frenaAlVencer: true, frenaAlMorir: false, reloj: true });

/**
 * El plazo de cada freno, por el nombre de su guion: `{ ms, frenaAlVencer, frenaAlMorir, reloj }`. `reloj`: tiene reloj
 * propio. `frenaAlVencer`: lo que hace cortado por tiempo: true, false o 'en-su-terreno' (lo resuelve `frenaVencido`).
 * `frenaAlMorir`: lo que hace si muere sin código (una señal, o no arrancó), que no es vencer.
 * null si la tabla no se puede leer o está vacía: no se sabe qué hace cada uno al vencer, y entonces todos frenan
 * (`SIN_TABLA`).
 */
function plazos(policyFile = POLICY) {
  const out = new Map();
  let p = null;
  try { p = JSON.parse(fs.readFileSync(policyFile, 'utf8')); } catch { return null; }
  if (!p || !Array.isArray(p.frenos) || !p.frenos.length) return null;
  for (const f of p.frenos) {
    if (!f || f.evento !== 'PreToolUse' || typeof f.guion !== 'string' || out.has(f.guion)) continue;
    let ms = PLAZO_DE_LA_HERRAMIENTA_MS;
    const reloj = Number.isInteger(f.reloj_propio_ms) && f.reloj_propio_ms > 0;
    if (reloj) ms = f.reloj_propio_ms + MARGEN_MS;
    else if (Number.isInteger(f.timeout_del_instalador) && f.timeout_del_instalador > 0) ms = f.timeout_del_instalador * 1000;
    const frenaAlMorir = (Array.isArray(f.fail_closed_today) ? f.fail_closed_today : []).some((c) => c && /reloj|vencid/.test(String(c.camino)));
    out.set(f.guion, { ms, frenaAlVencer: f.al_vencer === 'en-su-terreno' ? f.al_vencer : reloj || frenaAlMorir, frenaAlMorir, reloj });
  }
  return out;
}

/**
 * ¿Frena este freno, cortado por tiempo, con este evento? El que frena sólo en su terreno (el de publicación) lo dice con
 * su misma regla (`inTerrain`); si no se la puede leer, o el texto es muy largo para preguntarle, frena.
 */
function frenaVencido(p, member, input) {
  if (p.frenaAlVencer !== 'en-su-terreno') return Boolean(p.frenaAlVencer);
  if (String(input).length > TERRENO_MAXIMO) return true;
  try {
    const g = require(member.file);
    return Boolean(g.inTerrain(g.terrainText(input)));
  } catch { return true; }
}

/** La herramienta del evento, o null si el evento no se lee o no la trae. */
function toolOf(input) {
  try {
    const e = JSON.parse(input);
    return e && typeof e === 'object' && typeof e.tool_name === 'string' && e.tool_name ? e.tool_name : null;
  } catch { return null; }
}

/** Los frenos que corren con esta herramienta: los que su matcher la nombra; sin herramienta, todos (criterio 3). */
function select(members, tool) {
  if (!tool) return members.slice();
  return members.filter((m) => {
    try { return new RegExp(`^(?:${m.matcher || '.*'})$`).test(tool); } catch { return true; }
  });
}

// El renglón con el nombre del freno primero y la marca que lee el aviso de fallas del arranque
// (scripts/hooks/hook-failures-notice.js: el control sale de la primera palabra; sin la marca, se saltea callado)
function anotarFalla(stateDir, nombre, motivo, frena = false) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'hook-errors.log'), `[${new Date().toISOString()}] ${nombre} ${frena ? 'FRENÓ POR FALLA' : 'FAILED OPEN'}: en el grupo de los frenos de consola (pre-bash), ${motivo}\n\n`, 'utf8');
  } catch { /* sin dónde anotarlo, el resultado vale igual */ }
}

function guardar(dir, idx, r) {
  const final = path.join(dir, `${idx}.json`);
  const tmp = `${final}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(r));
  fs.renameSync(tmp, final);
}

/** Un proceso hijo con el evento por la entrada: `{ code, stdout, stderr, timedOut, error }`. */
function runProcess(program, args, input, { env, cwd, ms }) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(program, args, { env, cwd, windowsHide: true }); } catch (error) { resolve({ code: null, stdout: '', stderr: '', error: error.message }); return; }
    // los pedazos se juntan como bytes y se leen al final: una letra de varios bytes partida entre dos pedazos se leía
    // como dos signos rotos
    const out = { o: [], e: [], no: 0, ne: 0 };
    let done = false;
    const keep = (k, d) => { const n = k === 'o' ? 'no' : 'ne'; if (out[n] < SALIDA_MAXIMA) { out[k].push(d); out[n] += d.length; } };
    const text = (k) => Buffer.concat(out[k]).toString('utf8');
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(Object.assign({ stdout: text('o'), stderr: text('e') }, r)); } };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ya terminó */ } finish({ code: null, timedOut: true }); }, ms);
    child.stdout.on('data', (d) => keep('o', d));
    child.stderr.on('data', (d) => keep('e', d));
    child.on('error', (e) => finish({ code: null, error: e.message }));
    child.on('close', (code, signal) => finish({ code: code === null ? null : code, error: code === null ? `señal ${signal}` : null }));
    child.stdin.on('error', () => { /* el freno no leyó la entrada entera */ });
    child.stdin.end(input);
  });
}

/** El intérprete de un freno en bash: `bash`, y en Windows el bash de Git (sin el Node intermedio de run-sh-hook.js). */
function bashFor({ platform, env, findBash }) {
  if (platform !== 'win32') return { path: 'bash' };
  try {
    const b = (findBash || ((o) => require('./git-bash.js').findGitBash(o)))({ env });
    return b && b.path ? { path: b.path } : { path: null, reason: (b && b.reason) || 'no encontré Git Bash' };
  } catch (e) { return { path: null, reason: `no pude buscar Git Bash (${e.message})` }; }
}

/** Un freno lanzado aparte, como hoy (el camino de respaldo, también para pre-bash.js). */
async function runApart(member, input, { env = process.env, cwd = process.cwd(), ms = PLAZO_DE_LA_HERRAMIENTA_MS, platform = process.platform, findBash = null, node = process.execPath } = {}) {
  if (/\.sh$/i.test(member.file)) {
    const bash = bashFor({ platform, env, findBash });
    if (!bash.path) return { code: 2, stdout: '', stderr: `🛑 tycon: el freno ${path.basename(member.file)} no pudo correr: ${bash.reason}. Por seguridad, el comando no sigue. Instalá Git para Windows, o avisale a quien mantiene el arnés.`, how: 'aparte', unrun: true };
    // en Windows un freno en bash se registraba con el lanzador de los .sh en modo freno (run-sh-hook.js --gate), que
    // frena si el archivo no está o si el freno termina con otra cosa que 0, 1 o 2 (o por una señal): en el grupo, igual
    const gate = (motivo) => ({ code: 2, stdout: '', stderr: `🛑 tycon: el freno ${path.basename(member.file)} ${motivo}, y un freno sólo termina con 0, 1 o 2. Por seguridad, el comando no sigue. Si se repite, avisale a quien mantiene el arnés.`, how: 'aparte' });
    if (platform === 'win32' && !fs.existsSync(member.file)) return gate('no está en el disco');
    const r = Object.assign(await runProcess(bash.path, [member.file], input, { env, cwd, ms }), { how: 'aparte' });
    if (platform === 'win32' && !r.timedOut && ![0, 1, 2].includes(r.code)) return Object.assign(gate(r.code === null ? `terminó sin código (${r.error || 'una señal'})` : `terminó con el código ${r.code}`), { stdout: r.stdout });
    return r;
  }
  return Object.assign(await runProcess(node, [member.file], input, { env, cwd, ms }), { how: 'aparte' });
}

// la parada de cada hilo vencido: termina cuando el hilo sale de la llamada en la que esté
const lateThreads = [];
/** ¿Terminaron los hilos vencidos? Los espera hasta `ms`: `process.exit` no sale mientras quede uno (pre-bash.js `leave`). */
const lateThreadsEnded = (ms) => Promise.race([Promise.all(lateThreads).then(() => true), new Promise((ok) => setTimeout(ok, ms, false))]);

// cuánto después del plazo del freno se corta lo que lanzó y espera: el grupo ya contestó por él
const CUT_AFTER_MS = 500;
/**
 * En el hilo de un freno: lo que lanza y espera (spawnSync, execSync, execFileSync) termina apenas después de `deadline`, su
 * plazo en el grupo, o en el tope propio de la llamada si es más corto. Node corta sólo al programa que lanzó esa llamada.
 * Cortado por este tope, el hilo no sigue: un programa cortado se leería como una respuesta vacía.
 */
function capLaunches(deadline) {
  const capped = (original) => function cappedLaunch(...args) {
    const left = Math.max(1, deadline + CUT_AFTER_MS - Date.now());
    while (args.length > 1 && args[args.length - 1] === undefined) args.pop();
    const last = args[args.length - 1];
    const own = args.length > 1 && last !== null && typeof last === 'object' && !Array.isArray(last) ? args.pop() : {};
    const mine = !(own.timeout > 0 && own.timeout <= left);
    args.push(mine ? { ...own, timeout: left, killSignal: 'SIGKILL' } : own);
    const stay = (e) => {
      if (!mine || !e || e.code !== 'ETIMEDOUT') return;
      const cell = new Int32Array(new SharedArrayBuffer(4));
      for (;;) Atomics.wait(cell, 0, 0, 50); // de a ratos, para que el grupo lo pueda parar
    };
    let r;
    try { r = original.apply(this, args); } catch (e) { stay(e); throw e; }
    stay(r && r.error);
    return r;
  };
  const cp = require('child_process');
  cp.spawnSync = capped(cp.spawnSync);
  cp.execSync = capped(cp.execSync);
  cp.execFileSync = capped(cp.execFileSync);
}

/** Un freno en JS en su hilo: `{ code, stdout, stderr, how: 'grupo' }`, o `{ fallo, late }`: no decidió, y si fue por tiempo. */
function runThread(member, input, { dir, idx, ms, env }) {
  return new Promise((resolve) => {
    const outFile = path.join(dir, `${idx}.out.jsonl`);
    let worker;
    try {
      // vacío al empezar: el envoltorio y los hilos que el freno cree le agregan, y nada de otro evento se mezcla
      fs.writeFileSync(outFile, '');
      worker = new (require('worker_threads').Worker)(MEMBER, { workerData: { preBash: { member: member.file, input, outFile, deadline: Date.now() + ms, nested: false } }, argv: [], env: Object.assign({}, env), stdout: true, stderr: true });
    } catch (e) { resolve({ fallo: `no cargó en su hilo (${e.message})` }); return; }
    let thrown = null;
    let settled = false;
    // al vencer se contesta en el acto: un hilo trabado en una llamada que no vuelve (un git colgado) no termina aunque
    // se lo pare, y esperarlo trababa al grupo entero
    const timer = setTimeout(() => {
      settled = true;
      try { lateThreads.push(worker.terminate()); } catch { /* ya terminó */ }
      resolve({ fallo: `no decidió en ${Math.round(ms / 1000)} s`, late: true });
    }, ms);
    worker.on('error', (e) => { thrown = e; });
    worker.on('exit', (code) => {
      clearTimeout(timer);
      if (settled) return;
      let stdout = '';
      let stderr = '';
      try {
        for (const l of fs.readFileSync(outFile, 'utf8').split('\n')) {
          if (!l) continue;
          const [c, t] = JSON.parse(l);
          if (c === 'o') stdout += t; else stderr += t;
        }
      } catch { /* no escribió nada */ }
      if (thrown) resolve({ fallo: `se cayó en su hilo (${String(thrown.message).split('\n')[0].slice(0, 200)})` });
      else if (!Number.isInteger(code)) resolve({ fallo: 'terminó su hilo sin código' });
      else resolve({ code, stdout, stderr, how: 'grupo' });
    });
  });
}

/**
 * Corre los frenos. `members`: `[{ file, matcher }]` en el orden de la lista. Devuelve los resultados en ese orden, sólo
 * de los que corrieron: `[{ file, code, stdout, stderr, how, timedOut?, frenaAlVencer?, frenaAlMorir? }]`. Cada uno queda además en
 * `dir` apenas termina.
 */
async function run({ input, members, dir, stateDir, env = process.env, cwd = process.cwd(), platform = process.platform, findBash = null, policy = null, policyFile = POLICY, plazoMs = null, relojMs = RELOJ_MAXIMO_MS + MARGEN_MS }) {
  fs.mkdirSync(dir, { recursive: true });
  const tabla = policy || plazos(policyFile);
  const chosen = select(members, toolOf(input));
  const runs = chosen.map(async (m) => {
    const idx = members.indexOf(m);
    const nombre = path.basename(m.file);
    const p = !tabla ? SIN_TABLA : tabla.get(nombre) || { ms: PLAZO_DE_LA_HERRAMIENTA_MS, frenaAlVencer: false };
    const ms = plazoMs || p.ms;
    let espero = ms;
    let r;
    if (/\.sh$/i.test(m.file)) r = await runApart(m, input, { env, cwd, ms, platform, findBash });
    else {
      // al que tiene reloj propio le toca el tope de los relojes: su variable lo puede alargar más que la tabla
      if (p.reloj) espero = Math.max(ms, relojMs);
      const t = await runThread(m, input, { dir, idx, ms: espero, env });
      // el que venció y al vencer frena, frena acá; el que dejaría pasar corre aparte antes, por si ahí lo frena
      if (t.late && p.reloj && frenaVencido(p, m, input)) r = { code: null, timedOut: true, how: 'grupo' };
      else if (t.fallo) {
        anotarFalla(stateDir, nombre, `${t.fallo}: lo corro aparte`);
        r = await runApart(m, input, { env, cwd, ms: espero, platform, findBash });
      } else r = t;
    }
    const frenaAlVencer = r.timedOut ? frenaVencido(p, m, input) : Boolean(p.frenaAlVencer);
    const frenaAlMorir = p.frenaAlMorir === undefined ? frenaAlVencer : p.frenaAlMorir;
    if (r.timedOut) anotarFalla(stateDir, nombre, `no decidió en ${Math.round(espero / 1000)} s ${frenaAlVencer ? 'y frena, como al vencer su reloj' : 'y pasa, como un gancho vencido'}${tabla ? '' : ' (no pude leer la tabla de los frenos, hook-failure-policy.json)'}`, frenaAlVencer);
    else if (r.code === null) anotarFalla(stateDir, nombre, `no pudo correr (${String(r.error || 'sin código de salida').split('\n')[0].slice(0, 200)}) ${frenaAlMorir ? 'y su política frena' : 'y pasa, como un gancho suelto que no corre'}`, frenaAlMorir);
    const out = { file: m.file, code: r.code, stdout: r.stdout || '', stderr: r.stderr || '', how: r.how, timedOut: Boolean(r.timedOut), frenaAlVencer, frenaAlMorir: p.frenaAlMorir, error: r.error || null };
    try { guardar(dir, idx, out); } catch { /* sin dónde dejarlo, cuenta igual */ }
    return out;
  });
  return Promise.all(runs);
}

module.exports = { run, runApart, lateThreadsEnded, capLaunches, select, toolOf, plazos, frenaVencido, SIN_TABLA, bashFor, PLAZO_DE_LA_HERRAMIENTA_MS };
