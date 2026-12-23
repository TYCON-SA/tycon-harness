#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard({ hook: true }); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque
/**
 * coordination-fill-gate.js — freno `Stop`: la coordinadora no deja la máquina vacía.
 *
 * POR QUÉ EXISTE. El aviso de cada turno le dice a la coordinadora qué reabrir, y se puede ignorar: cuatro veces en dos
 * días paró sesiones «para ahorrar memoria» y no abrió nada, con lugar, memoria libre y seis historias firmadas
 * esperando. Este freno no deja cerrar el turno en esa situación hasta que abra una sesión o deje escrito por qué no.
 *
 * QUÉ MIRA. Sólo en la sesión designada coordinadora, al cerrar cada turno: `fillCheck` de scripts/tools/coordination.js,
 * que cuenta el lugar como `open` (las que trabajan, sin la coordinadora, por debajo del tope), lee las historias
 * listas sin sesión del proyecto de la coordinadora (la lectura de proyectos de la oficina, que el freno manda a refrescar
 * de fondo si está vencida) y mide la memoria libre al final (40 % o más). Un motivo vigente (`coordination.js keep-free`,
 * scripts/lib/free-slots.js) que cubra ese trabajo lo calla. Las corridas detenidas no entran: las sigue nombrando el aviso
 * de la fila larga del portón.
 *
 * QUÉ HACE. Con lugar, memoria y trabajo listo escribe `{"decision":"block","reason":…}`: qué hay (hasta cinco historias,
 * por número, título y prioridad) y cómo anotar el motivo. No da comandos para abrir: eso lo dice guides/coordination.md.
 * Tres bloqueos seguidos de la misma coordinadora y al cuarto cierre deja pasar, y lo anota como «cerró sin abrir ni
 * motivo», que vale y se ve como un motivo (/wip y la oficina). Un cierre que no frena borra el contador: cuentan sólo los
 * bloqueos seguidos. `stop_hook_active` no lo salta: el tope es lo que evita el bucle.
 *
 * NADIE QUIETO. Si la primera condición no frena, mira la segunda (`idleCheck` de coordination.js): una sesión quieta o
 * esperando algo de afuera hace 10 minutos o más, trabajo liviano en la fila (el tablero y la lista de
 * `coordination.light_list`) y ningún mensaje de la coordinadora a esa sesión en este turno (lo lee de su conversación).
 * La salida es darle trabajo o anotar por qué no (`coordination.js keep-idle --reason`, vale 30 min). También frena con una
 * sesión que abrió la coordinación, cerró Claude Code y nadie decidió: relanzarla, cerrarla (`close --id`) o anotar por qué
 * espera y hasta qué hora (`keep-idle --until`, hasta 4 h). Esa no frena un turno que empezó la persona: su respuesta es
 * lo último que ve. Con su propio contador y el mismo tope de bloqueos seguidos, que al cuarto cierre deja el motivo
 * vigente; sin poder leer la conversación, no frena y lo dice.
 *
 * QUÉ NO HACE. No abre ni reabre sesiones. No tiene interruptor: la salida es el motivo, que queda escrito. Un error propio,
 * un evento ilegible, un estado que no se puede leer o un contador que no se puede anotar nunca cortan el cierre: sale 0 con
 * el motivo en la salida de errores; lo que no pudo leer sin frenar también lo dice ahí. En Windows la memoria no se mide,
 * así que ahí no frena.
 *
 * `--memory-pct <n>` toma ese valor como la memoria medida: lo usan las pruebas y el banco, que corren el gancho en una
 * casa de juguete. El registro del gancho (scripts/setup/hooks-list.json) lo corre sin argumentos.
 * Salida: siempre 0; la decisión va por la salida normal.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const C = require('../tools/coordination.js');
const FS = require('../lib/free-slots.js');
const { stateDir } = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js');
// La regla de rutas del pipeline, si está: este hook viaja suelto, y sin ella el evento queda como viene, como antes de
// usarla. Sólo la pieza que falta lleva a eso: un módulo que falta adentro de ella, u otra falla, sigue saliendo.
// Se carga al cargar el gancho, fuera de todo try: una regla presente pero rota se cae acá y lo dice la red de arranque,
// en vez de pasar por «no pude leer el evento del cierre».
const formasDeRuta = (() => {
  try { return require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
    return null;
  }
})();
const nativeEvent = (evento) => (formasDeRuta ? formasDeRuta.nativeEvent(evento) : evento);

const MAX_BLOCKS = 3;
const TAG = 'coordination-fill-gate';
const safeSid = (sid) => String(sid).replace(/[^\w.-]/g, '_');
const countFile = (home, sid) => path.join(C.coordinationDir(home), `fill-gate-${safeSid(sid)}.count`);
const hhmm = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '?' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const firstLine = (e) => String((e && (e.code || e.message)) || e).split('\n')[0].slice(0, 200);
// lo que no se pudo leer, en una línea y con tope: un mensaje de error puede traer un trozo del archivo roto
const cut = (list) => list.map((p) => String(p).replace(/\s+/g, ' ').trim().slice(0, 160)).join(' · ').slice(0, 600);

/**
 * El gancho, sin leer la entrada ni escribir: `{ code, stdout, stderr }`. `event` es el evento de `Stop`; `now`, `readMemory`,
 * `refreshLauncher` y `arnes` son para las pruebas.
 */
function run({ event, home = os.homedir(), env = process.env, arnes, now = Date.now(), readMemory, refreshLauncher } = {}) {
  const out = { code: 0, stdout: '', stderr: '' };
  const say = (m) => { out.stderr += `${TAG}: ${m}\n`; };
  try {
    if (!event || typeof event !== 'object' || Array.isArray(event)) { say('no pude leer el evento del cierre: no freno'); return out; }
    const sid = event.session_id || event.sessionId || null;
    if (!sid) return out;
    const r = C.fillCheck({ home, env, arnes, now, sessionId: sid, cwd: event.cwd || process.cwd(), readMemory, refreshLauncher });
    const file = countFile(home, sid);
    const clean = () => { try { fs.unlinkSync(file); } catch { /* no existía */ } };
    if (!r.block) {
      if (r.why === 'estado-ilegible') say(`no pude leer el estado de la máquina (${cut(r.problems)}): no freno`);
      else if (r.problems.length) say(`no freno (${r.why}); no pude leer: ${cut(r.problems)}`);
      if (r.why !== 'no-coordinadora') clean();
      if (r.why === 'no-coordinadora') return out;
    }
    const person = personTurn(event, home, sid, now);
    const res = !r.block ? idleGate({ event, home, env, arnes, now, sid, out, say, person }) : capped({ file, reason: r.reason, out, say, prefix: '', atCap: () => {
      const rec = FS.record({ kind: 'closed-without-reason', at: now, sid, session: r.session, reason: 'cerró sin abrir ni motivo', working: r.working, cap: r.cap, memoryPct: r.memoryPct, work: r.keys });
      try { FS.write(stateDir(home), rec); } catch (e) { say(`no pude anotar el cierre sin motivo (${firstLine(e)}): dejo cerrar igual`); return; }
      say(`${MAX_BLOCKS} bloqueos seguidos: dejo cerrar y anoto «cerró sin abrir ni motivo» hasta las ${hhmm(rec.expiresAt)}; /wip y la oficina lo muestran`);
    } });
    noteChain(home, sid, res, person, now);
    return res;
  } catch (e) {
    return { code: 0, stdout: '', stderr: `${out.stderr}${TAG}: ${firstLine(e)}: no freno\n` };
  }
}

const idleCountFile = (home, sid) => path.join(C.coordinationDir(home), `idle-gate-${safeSid(sid)}.count`);
// ¿El turno que se cierra lo empezó la persona? Lo dice su conversación desde el último cierre que se dejó, o lo que este
// freno anotó al frenar un cierre anterior del mismo turno (vale 30 min): ese cierre no queda marcado como frenado en la
// conversación, y sin la nota el turno de la persona pasaría a frenar por una caída (T-2191)
const chainFile = (home, sid) => path.join(C.coordinationDir(home), `stop-chain-${safeSid(sid)}.json`);
function personTurn(event, home, sid, now) {
  let chain = null;
  // sin nota, o con una rota, el turno se lee de la conversación
  try { chain = JSON.parse(fs.readFileSync(chainFile(home, sid), 'utf8')); } catch { chain = null; }
  if (chain && chain.person === true && now - Number(chain.at) < 30 * 60000) return true;
  return event.transcript_path ? C.messagedThisTurn(event.transcript_path).fromPerson === true : false;
}
function noteChain(home, sid, res, person, now) {
  try {
    if (res.stdout) fs.writeFileSync(chainFile(home, sid), JSON.stringify({ at: now, person }));
    else fs.unlinkSync(chainFile(home, sid));
  } catch { /* sin la nota, el cierre siguiente se lee de la conversación */ }
}

/**
 * El tope de bloqueos seguidos, el mismo para las dos condiciones: frena con `reason` y sube el contador, o al llegar al
 * tope corre `atCap`, borra el contador y deja cerrar. El contador sube antes de escribir la decisión: sin contador no hay
 * tope, y el tope es lo que evita el bucle, así que un bloqueo que no se puede anotar no frena.
 */
function capped({ file, reason, out, say, prefix, atCap }) {
  let blocks = 0;
  try { blocks = Number(fs.readFileSync(file, 'utf8')) || 0; } catch { blocks = 0; }
  if (blocks >= MAX_BLOCKS) {
    atCap();
    try { fs.unlinkSync(file); } catch { /* no existía */ }
    return out;
  }
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, String(blocks + 1)); } catch (e) { say(`${prefix}no pude anotar el bloqueo (${firstLine(e)}): no freno`); return out; }
  out.stdout = `${JSON.stringify({ decision: 'block', reason: `${reason}\nBloqueo ${blocks + 1}/${MAX_BLOCKS}.` })}\n`;
  return out;
}

/**
 * La segunda condición del cierre: nadie quieto. Con una sesión quieta o esperando algo de afuera hace 10 min o más,
 * trabajo liviano en la fila y ningún mensaje de la coordinadora a esa sesión en este turno, o con una que abrió y cerró
 * Claude Code sin que nadie decida qué hacer con ella (T-2191), frena hasta que la atienda o anote por qué no
 * (`coordination.js keep-idle`). Con su propio tope de bloqueos seguidos: nunca la traba. Al llegar al tope deja un motivo
 * vigente por 30 min, así el turno siguiente no frena tres veces más; owner-wait vuelve a decir las caídas al vencer.
 */
function idleGate({ event, home, env, arnes, now, sid, out, say, person }) {
  const r = C.idleCheck({ home, env, arnes, now, sessionId: sid, transcriptPath: event.transcript_path || null, personTurn: person });
  const file = idleCountFile(home, sid);
  if (!r.block) {
    if (r.problems.length) say(`nadie quieto: no freno (${r.why}); no pude leer: ${cut(r.problems)}`);
    try { fs.unlinkSync(file); } catch { /* no existía */ }
    return out;
  }
  if (r.problems.length) say(`nadie quieto: frené, y no pude leer: ${cut(r.problems)}`);
  const todas = [...r.idle, ...(r.fallen || [])];
  return capped({ file, reason: r.reason, out, say, prefix: 'nadie quieto: ', atCap: () => {
    say(`nadie quieto: ${MAX_BLOCKS} bloqueos seguidos, dejo cerrar; quedaron quietas ${todas.map((x) => x.session).join(', ')}`);
    try { C.noteIdleReason(home, { at: now, expiresAt: now + C.IDLE_REASON_TTL_MS, sid, reason: 'cerró sin darles trabajo ni motivo', sids: todas.map((x) => String(x.sid)) }); } catch (e) { say(`nadie quieto: no pude anotar el motivo del cuarto cierre (${firstLine(e)}): el turno siguiente puede frenar otra vez`); }
  } });
}
function main() {
  // se lee la entrada antes de decidir nada: salir sin drenarla rompe la tubería de quien escribe
  let payload = '';
  try { payload = fs.readFileSync(0, 'utf8'); } catch { payload = ''; }
  let event = null;
  try { event = payload.trim() ? nativeEvent(JSON.parse(payload)) : {}; } catch { event = null; }
  const i = process.argv.indexOf('--memory-pct');
  const forced = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  const readMemory = Number.isFinite(forced) ? () => ({ pct: forced, why: null }) : undefined;
  const r = run({ event, readMemory });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.stdout) process.stdout.write(r.stdout);
  process.exitCode = r.code;
}

if (require.main === module) main();

module.exports = { run, countFile, MAX_BLOCKS };
