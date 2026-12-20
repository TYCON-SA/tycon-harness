#!/usr/bin/env node
'use strict';
/**
 * agile-pass-turn.js — un pase adversarial lanzado sin el pipeline pasa por el turno de tarea pesada.
 *
 *   Claude: PreToolUse de Agent|Task|Workflow.
 *
 * En el pipeline, el pase ocupa el turno por el marcador de la corrida (coordination.js passOccupiesMachine). Una sesión
 * sin corrida (el modo ágil: la que abrió la coordinadora, o una suelta) lo lanza con la herramienta Agent o Workflow, y
 * nada lo cuenta: con varios a la vez, la máquina se queda sin procesos y no arranca ningún comando. Cuenta como pase:
 *   - todo Workflow, sin mirar su nombre: es el abanico de agentes que llena la máquina;
 *   - un Agent cuya descripción o tipo de agente dice «adversarial» (los revisores chicos y las búsquedas no cuentan).
 * Tiene turno la sesión a la que la coordinadora se lo dio: su «arrancá» vigente (`heavy-turn.js grant --to <sesión>`),
 * una reserva para ella (`heavy-turn.js reserve --for "<qué>" --to <sesión>`) o su pase extra, para correr al lado de
 * otro pase (`heavy-turn.js extra-pass --to <sesión>`, T-977); con el extra y menos de 30 % de memoria libre, espera. No se mira nada sin una
 * coordinadora designada y viva, en la coordinadora misma, ni en una sesión con corrida del pipeline (su pase ya pasa por
 * su marcador). La coordinadora se reconoce igual que en `grant` y `reserve` (heavy-turn.js coordinator): si ella no
 * puede dar el turno (TYCON_SUITE_TURN=0, o el perfil sin el rol), no hay a quién mandar la sesión y el gancho calla.
 *
 * Sin turno FRENA el lanzamiento y dice, al modelo y a la persona, con quién está el turno y cómo pedirlo: varios pases
 * a la vez dejan la máquina sin procesos, y un aviso no los separaba. La sesión frenada queda en la fila del turno
 * (`heavy-turn.js noteWait`, @T-580): cuando el turno se libera, owner-wait le reserva el turno a la primera de la fila y
 * la coordinadora le avisa. Con el turno libre del todo y owner-wait vivo, el freno espera hasta RESERVE_WAIT_MS a que
 * owner-wait le ponga esa reserva antes de frenar (T-1247): owner-wait mira cada 2 s, y sin esa espera la reserva llega
 * unos segundos después del freno y el primer cazador del abanico se pierde.
 * Con su reserva, su «arrancá» de sesión (heavy-turn.js grant --session-wide, T-1255) o su «arrancá», el pase espera si
 * corre una ejecución grande de otra sesión (T-1217): la reserva de un pase que todavía no arrancó deja el segundo lugar
 * a otra sesión, y un pase no va al lado de una ejecución grande. La que lanza con turno (su «arrancá», su reserva o su turno propio) sale de la fila. Cada freno o lanzamiento con turno queda en
 * gates.log (`agile-pass-turn`: la herramienta, la sesión y el resultado, sin el pedido).
 * En un repo con el modo suspendido del perfil (scripts/lib/suspension.js, T-1304) el pase no pide turno ni entra a la
 * fila: lanza, salvo con la memoria libre debajo del piso del pase (heavy-turn.js suspendedPass), y lo anota como freno
 * salteado.
 * Codex no tiene estas herramientas (adapters/codex/hooks.json). Off: TYCON_AGILE_PASS_TURN=0 (el freno de mano no
 * deja apagarlo desde el arranque de la consola: scripts/lib/env-switches.json).
 *
 * Un error al leer la máquina (el turno, la designación, las ejecuciones) NO frena: calla y anota `no-medido`, que sale
 * al arrancar con las fallas de los controles. Una pieza del arnés que falta o no carga no es ese error: llega a la red
 * de arranque, que deja pasar, lo anota en hook-errors.log y se lo dice a la persona (hook-boot-net.test.js). Frenar ahí trabaría todo lanzamiento de agentes por un archivo de
 * coordinación ilegible, y lo que este freno cuida (no llenar la máquina de procesos) no justifica eso. Si Node mismo
 * falla (o es más viejo que el piso y la máquina no tiene el Node del arnés), el aplicador lo lanza como freno
 * (`effect: blocks` en scripts/setup/hooks-list.json) y falla cerrado como los demás frenos: ahí frena todo Agent, Task
 * y Workflow hasta arreglar Node. Sin `timeout` en la lista de ganchos: un freno que la herramienta corta deja pasar, y se
 * agotaría justo con la máquina cargada, que es lo que cuida. Corre con el reloj común de los frenos (50 s): si no
 * alcanza a decidir, el lanzamiento no corre.
 * `MODO = 'warn'` vuelve al aviso de antes.
 */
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

// El reloj común (skills/tycon-pipeline/scripts/lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a
// decidir en su tope (50 s, TYCON_AGILE_PASS_TURN_TIMEOUT_S, de 1 a 50), el lanzamiento no corre. Sin el reloj, la
// herramienta lo cortaría a los 600 s y el pase se lanzaría sin turno, justo con la máquina cargada. Si la biblioteca del
// reloj no carga, decide como antes, sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('../../skills/tycon-pipeline/scripts/lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_AGILE_PASS_TURN_TIMEOUT_S, 50),
      nombre: 'agile-pass-turn', que: 'el freno del turno del pase', siCae: 'pasa' });
    return;
  }
}
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const NOMBRE = 'agile-pass-turn';
// 'warn' avisa; 'block' frena (la forma vigente: el aviso no separaba los pases).
const MODO = 'block';
const HERRAMIENTAS_DE_AGENTE = new Set(['Agent', 'Task']);
const DICE_PASE = /adversari/i;
// el revisor único de historias (tycon-create-story lo lanza al cerrar una historia): un solo agente de sólo lectura, no
// un pase pesado. Se exceptúa por su nombre EXACTO: un tipo parecido sigue contando, y con una descripción que dice
// «adversarial» también
const REVISOR_DE_HISTORIAS = 'tycon-story-adversarial-reviewer';
// el «para qué» de un turno tomado para lanzar un pase o un Workflow (heavy-turn.js take --what …)
const PARA_UN_PASE = /\b(pase|adversari\w*|workflow)\b/i;
// cuánto espera el freno, con el turno libre, a que owner-wait le reserve el turno (mira cada 2 s), y cada cuánto relee
const RESERVE_WAIT_MS = 6000;
const RESERVE_POLL_MS = 500;

/**
 * ¿Este lanzamiento es un pase? Todo Workflow; un Agent sólo si su descripción o su tipo de agente dicen «adversarial».
 * El pedido no se mira: nombrar el pase en un pedido («no hagas una revisión adversarial») no lo vuelve uno.
 */
function esPase(toolName, toolInput) {
  if (toolName === 'Workflow') return true;
  if (!HERRAMIENTAS_DE_AGENTE.has(toolName)) return false;
  const i = toolInput && typeof toolInput === 'object' ? toolInput : {};
  if (i.subagent_type === REVISOR_DE_HISTORIAS) return DICE_PASE.test(String(i.description || ''));
  return DICE_PASE.test(`${i.description || ''}\n${i.subagent_type || ''}`);
}

/**
 * La decisión, pura: `{ status, message }`. `status`: `fuera` (no se mira), `con-turno`, `aviso` o `freno`. `d` trae lo
 * que se lee de la máquina: `coordinadora()` (el id de la designada y viva, o null), `tieneCorrida(sid)`, `arranca()`
 * (el «arrancá» vigente, `{ to }`, o null), `reserva()` (`{ what, to, toSession }` vigente, o null), `extras()` (los pases
 * extra vigentes, `[{ to, toSession }]`), `otrosPases(sid)` (si otro pase o reserva de pase ocupa la máquina),
 * `memoria()` (`{ pct }`), `pisoDeEspera()` (el % debajo del cual el extra
 * espera), `corriendo()` (textos
 * de las ejecuciones grandes), `propias(sid)` (las de esa sesión) y `pases()` (textos de los pases en vuelo de otras
 * sesiones).
 */
function decidir({ toolName, toolInput, sid, modo = MODO }, d) {
  if (!esPase(toolName, toolInput)) return { status: 'fuera', message: null };
  const coord = d.coordinadora();
  // en el hueco del relevo (T-1348) no hay quién dé turno ni reserva: el pase arranca y deja su lugar publicado
  // (`relevo`, que responder anota), salvo al lado de una ejecución grande, de otra sesión o de la propia, que el turno
  // sigue contando
  if (!coord && sid && d.relevo && d.relevo() && !d.tieneCorrida(sid)) {
    const runs = d.corriendo ? d.corriendo() : [];
    if (!runs.length) return { status: 'relevo', message: null };
    const que = toolName === 'Workflow' ? 'un Workflow (un abanico de agentes)' : 'un pase adversarial';
    return { status: modo === 'block' ? 'freno' : 'aviso',
      message: `Lanzás ${que}, pero corre ${runs.join(' y ')}, y la coordinadora se cerró (relevo): un pase no va al lado de una ejecución grande. Lanzalo cuando termine.${modo === 'block' ? '' : ' Hoy sólo se avisa.'}` };
  }
  if (!coord || !sid || coord === sid || d.tieneCorrida(sid)) return { status: 'fuera', message: null };
  // el modo suspendido del perfil en el repo de la sesión (T-1304): el pase no pide turno ni reserva, ni entra a la fila;
  // el único límite es el piso de memoria del pase (heavy-turn.js suspendedPass)
  const sp = d.suspension ? d.suspension() : null;
  if (sp) {
    if (sp.ok) return { status: 'suspendido', message: null };
    return { status: modo === 'block' ? 'freno' : 'aviso', message: sp.message + (modo === 'block' ? '' : ' Hoy sólo se avisa.') };
  }
  const g = d.arranca();
  const r = d.reserva();
  const que = toolName === 'Workflow' ? 'un Workflow (un abanico de agentes)' : 'un pase adversarial';
  // de quién son el «arrancá» y la reserva lo dice la regla única del turno (heavy-turn.js reserveRelation)
  const HT = turnModule();
  // el «arrancá» dado como segundo lugar, al lado de la reserva de otra sesión (T-1015), es para una ejecución grande: un
  // pase no tiene proceso que lo ocupe mientras corre, y al lado de la reserva va con el pase extra
  // el turno de sesión (T-1255) es para las tandas de pruebas: el pase va con la reserva, como siempre
  const wide = HT.grantRelation(g, sid) === 'for' && Boolean(g.wide);
  const secondPlace = HT.grantRelation(g, sid) === 'for' && Boolean(g.second) && !wide;
  // una ejecución grande de otra sesión que corre: con el turno en la mano, el pase espera a que termine (T-1217)
  const foreignRunWait = (con) => {
    const foreign = d.foreignRuns ? d.foreignRuns(sid) : [];
    if (!foreign.length) return null;
    const message = `Lanzás ${que} con ${con}, pero corre ${foreign.join(' y ')}, de otra sesión: un pase no va al lado de una ejecución grande. Lanzalo cuando termine (las pruebas de otra sesión tardan hasta media hora).`
      + (modo === 'block' ? '' : ' Hoy sólo se avisa.');
    return { status: modo === 'block' ? 'freno' : 'aviso', message };
  };
  if (HT.grantRelation(g, sid) === 'for' && !secondPlace && !wide) return foreignRunWait('el «arrancá» de la coordinadora') || { status: 'con-turno', message: null };
  // el turno que ya tiene esta sesión, tomado para un pase o un Workflow, es el de lo que lanza (se toma y después se
  // lanza), también con la reserva: se mira antes que ella, que si no frenaría a la sesión por su propio pase
  const propios = d.propios ? d.propios(sid) : [];
  if (propios.some((p) => PARA_UN_PASE.test(String(p.what || '')))) return { status: 'con-turno', message: null };
  if (HT.reserveRelation(r, sid) === 'for') {
    // la reserva es para una cosa por vez: si el portón de esta sesión ya tomó el turno con ella, el pase espera
    const propias = d.propias(sid);
    if (!propias.length) return foreignRunWait('la reserva de la coordinadora') || { status: 'con-turno', message: null, via: 'reserve' };
    const message = `Lanzás ${que} con la reserva de la coordinadora, pero con esa reserva ya corre ${propias.join(' y ')}, de esta sesión: es para una cosa por vez. Lanzalo cuando termine.`
      + (modo === 'block' ? '' : ' Hoy sólo se avisa.');
    return { status: modo === 'block' ? 'freno' : 'aviso', message };
  }
  // el pase extra de la coordinadora para esta sesión (T-977): corre al lado de otro pase. El piso de memoria se miró al
  // darlo; al lanzar espera sólo si bajó del de espera. Sin poder medirla, lanza
  const extras = d.extras ? d.extras() : [];
  if (extras.some((e) => HT.reserveRelation(e, sid) === 'for')) {
    // el extra es para el pase: si el portón de esta sesión ya tomó el turno, el pase espera, como con la reserva
    const suyas = d.propias(sid);
    if (suyas.length) {
      const message = `Lanzás ${que} con el pase extra de la coordinadora, pero ya corre ${suyas.join(' y ')}, de esta sesión: una ejecución grande no va al lado de un pase. Lanzalo cuando termine.`
        + (modo === 'block' ? '' : ' Hoy sólo se avisa.');
      return { status: modo === 'block' ? 'freno' : 'aviso', message };
    }
    // sin otro pase ni reserva de pase en la máquina, el extra no hace falta: lanza como primer pase, sin mirar la memoria
    if (d.otrosPases && !d.otrosPases(sid)) return { status: 'con-turno', message: null, via: 'extra' };
    let mem = null;
    try { mem = d.memoria ? d.memoria() : null; } catch { mem = null; }
    const piso = d.pisoDeEspera ? d.pisoDeEspera() : HT.PASS_WAIT_FREE_PCT;
    if (!(mem && mem.pct != null && mem.pct < piso)) return { status: 'con-turno', message: null, via: 'extra' };
    const message = `Tenés el pase extra de la coordinadora, pero la memoria libre está en ${mem.pct} %: con menos de ${piso} % el pase espera, para no dejar la máquina sin memoria. Lanzalo cuando suba (termina otro pase o se cierra algo), o avisale a la coordinadora.`
      + (modo === 'block' ? '' : ' Hoy sólo se avisa.');
    return { status: modo === 'block' ? 'freno' : 'aviso', message };
  }
  // el turno que ya tiene esta sesión, tomado para otra cosa (su portón): lanzar el pase encima serían dos ejecuciones
  // grandes de una sesión
  if (propios.length) {
    // A491 (3/12): una sesión tomó el turno con take para su pase de revisores y el freno la paró acá; el cartel dice cómo
    // salir, porque un pase va con la reserva de la coordinadora y sin take
    const message = `Lanzás ${que}, pero el turno de esta sesión es para ${propios.map((p) => p.texto).join(' y ')}: es para una cosa por vez. Lanzalo cuando termine.`
      + ` Si lo tomaste con take para este pase, soltalo (heavy-turn.js release --process <el número que usaste en el take>) y lanzalo con la reserva de la coordinadora (reserve --for "<qué>" --to ${sid}), sin take.`
      + (modo === 'block' ? '' : ' Hoy sólo se avisa.');
    return { status: modo === 'block' ? 'freno' : 'aviso', message };
  }
  const quien = [
    ...d.corriendo(),
    ...(d.wideOthers ? d.wideOthers(sid) : []),
    ...d.pases(),
    ...(r ? [`la reserva de la coordinadora para «${r.what}»${r.toSession ? ` de ${r.toSession}` : ''}`] : []),
    ...extras.map((e) => `el pase extra de ${e.toSession || 'otra sesión'}`),
  ];
  // la sesión queda en la fila del turno (@T-580): cuando se libere, owner-wait se lo reserva y la coordinadora le avisa
  const enFila = Boolean(d.anotarEspera && d.anotarEspera(sid, toolName === 'Workflow' ? 'pase adversarial (Workflow)' : 'pase adversarial'));
  // con el turno libre del todo, owner-wait se lo reserva a la primera de la fila en su próxima vuelta: se la espera un
  // momento en vez de frenar (T-1247). Sin owner-wait vivo no hay quién la ponga, y frena como siempre
  // con su turno de sesión vigente, owner-wait no ve el turno libre: no hay qué esperar
  const got = enFila && !quien.length && !secondPlace && !wide && d.awaitTurn ? d.awaitTurn(sid) : false;
  if (got) return { status: 'con-turno', message: null, waited: true, ...(got === 'reserve' ? { via: 'reserve' } : {}) };
  const message = `Lanzás ${que} sin el turno de tarea pesada de esta máquina. ${quien.length ? `Lo tiene: ${quien.join(' · ')}.` : 'Nadie lo tiene, pero la coordinadora no te lo dio.'} `
    + (wide ? 'Tu turno de sesión es para tus tandas de pruebas, no para un pase: el pase va con la reserva. ' : '')
    + (secondPlace ? `Tu «arrancá» es el segundo lugar para una ejecución grande, no para un pase: al lado de la reserva, el pase va con el pase extra (heavy-turn.js extra-pass --to ${sid}). ` : '')
    + (enFila ? 'Quedaste en la fila del turno: cuando se libere, la coordinadora te lo reserva y te avisa; lanzalo entonces, directo, sin take. '
      : `Pedile a la coordinadora la reserva para lanzarlo (heavy-turn.js reserve --for "<qué>" --to ${sid}) y, cuando te la dé, lanzalo directo, sin take. `)
    + 'Varios pases a la vez dejan la máquina sin procesos.'
    + (modo === 'block' ? '' : ' Hoy sólo se avisa.');
  return { status: modo === 'block' ? 'freno' : 'aviso', message };
}

// el módulo del turno, cargado cuando hay un pase que mirar: lo que no es pase sale antes, sin cargarlo
// La regla de rutas del pipeline, si está: sin ella el evento queda como viene, como antes de usarla. Sólo la pieza
// que falta lleva a eso: un módulo que falta adentro de ella, u otra falla, sigue saliendo (y lo dice la red de arranque).
function nativeEvent(evento) {
  let formas = null;
  try { formas = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
  }
  return formas ? formas.nativeEvent(evento) : evento;
}
const turnModule = () => require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));

/**
 * Lo que se lee de la máquina, para `decidir`: el turno sale de una sola lectura (heavy-turn.js turnView), vista desde
 * `sid`: con dos «arrancá» vigentes, el de esta sesión y no el de otra (T-1247). `awaitTurn` relee el turno de nuevo.
 */
function lectores(home, now, cwd, sid = null) {
  const HT = turnModule();
  let vista = null;
  const turno = () => { if (!vista) vista = HT.turnView({ home, now, sid }); return vista; };
  const { designacionVigente } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  return {
    coordinadora: () => {
      if (!HT.coordinator({ home, env: process.env }) || !HT.designatedAlive(home)) return null;
      const v = designacionVigente({ home });
      return v && !v.error && v.sesion ? v.sesion : null;
    },
    // el hueco del relevo (T-1348): la coordinadora designada se cerró y no hay otra
    relevo: () => HT.relayGap({ home, env: process.env }),
    publicarPase: (s, que) => HT.relayPassStarted({ home, sid: s, what: que === 'Workflow' ? 'Workflow (pase)' : 'pase adversarial', now }),
    // un marcador que se lee como marcador: un archivo vacío o ilegible en su lugar no saca a la sesión del turno (T-1039)
    tieneCorrida: (sid) => {
      try {
        const p = path.join(stateDir, 'active', `${String(sid).replace(/[/\\]/g, '_')}.json`);
        // un archivo común: una tubería o un enlace en su lugar no se leen (colgarían el gancho)
        if (!fs.lstatSync(p).isFile()) return false;
        const m = JSON.parse(fs.readFileSync(p, 'utf8'));
        return Boolean(m) && typeof m === 'object' && !Array.isArray(m);
      } catch (_) { return false; }
    },
    suspension: () => HT.suspendedPass({ home, now, ...(cwd ? { cwd } : {}) }),
    arranca: () => turno().grant,
    reserva: () => turno().reserve,
    extras: () => turno().extras,
    memoria: () => HT.freeMemory(),
    otrosPases: (sid) => [...HT.passesInUse({ home, now }).sids].some((k) => k !== sid),
    pisoDeEspera: () => HT.passWaitFloor({ home }),
    corriendo: () => HT.holders({ home, now }).map((h) => HT.describe(h)),
    // las ejecuciones grandes de otras sesiones que corren ahora (T-1217)
    foreignRuns: (s) => HT.holders({ home, now }).filter((h) => h.sid !== s).map((h) => HT.describe(h)),
    // los turnos de sesión de otras, entre tandas (T-1255): ocupan un lugar
    wideOthers: (s) => HT.wideHolders({ home, now, sid: s }).map((h) => HT.describe(h)),
    // espera a que owner-wait le ponga a `s` la reserva (o el «arrancá») del turno libre (T-1247): 'reserve' o 'grant' si
    // llegó, false si no. Sin owner-wait vivo no espera
    awaitTurn: (s) => {
      let alive = null;
      try { alive = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js')).ownerWaitAlive(home); } catch (_) { alive = null; }
      if (!alive) return false;
      const deadline = Date.now() + RESERVE_WAIT_MS;
      while (Date.now() < deadline) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RESERVE_POLL_MS);
        let v;
        try { v = HT.turnView({ home, now: Date.now(), sid: s }); } catch (_) { return false; }
        if (v.reserveIs === 'for') return 'reserve';
        if (v.grantIs === 'for' && v.grant && !v.grant.second && !v.grant.wide) return 'grant';
      }
      return false;
    },
    propias: (sid) => HT.holders({ home, now }).filter((h) => h.sid === sid).map((h) => HT.describe(h)),
    propios: (sid) => HT.holders({ home, now }).filter((h) => h.sid === sid).map((h) => ({ texto: HT.describe(h), what: h.what })),
    // no poder mirar los pases no frena: el error sube y el evento queda como no medido
    pases: () => {
      const t = turno();
      if (t.passFailed) throw t.passFailed;
      return t.passes.filter((p) => !p.stale).map((p) => `el pase de ${p.storyId ? `la ${p.storyId}` : 'una sesión sin story'} (${p.session})`);
    },
    // anotarse en la fila no frena ni deja pasar: si no se puede escribir, el mensaje dice cómo pedir el turno a mano
    salirDeLaFila: (sid) => HT.dropWait(home, sid),
    markLaunched: (s) => HT.markReserveLaunched({ home, sid: s }),
    // el extra lanzado vale mientras viva la sesión del pase, hasta el tope del turno (T-1351)
    markExtraLaunched: (s) => HT.markExtraLaunched({ home, sid: s }),
    anotarEspera: (sid, what) => { try { HT.noteWait(home, sid, what, now); return Boolean(HT.readWait(home, sid, now, { keep: true })); } catch { return false; } },
  };
}

function anotar(home, fila) {
  try {
    const dir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: NOMBRE, ...fila })}\n`, 'utf8');
  } catch { /* el registro nunca frena un lanzamiento */ }
}

/**
 * El evento entero: `{ fila, salida }` (lo que se anota en gates.log y lo que se imprime), o null si no hay nada que
 * decir. `leer()` da los lectores de la máquina: se piden sólo para un pase, con el gancho prendido.
 */
function responder(ev, env, leer, modo = MODO) {
  if (env.TYCON_AGILE_PASS_TURN === '0' || !ev || typeof ev !== 'object') return null;
  const toolName = ev.tool_name;
  if (!esPase(toolName, ev.tool_input)) return null;
  const sid = ev.session_id || env.CLAUDE_CODE_SESSION_ID || null;
  let r;
  let d = null;
  try { d = leer(); r = decidir({ toolName, toolInput: ev.tool_input, sid, modo }, d); } catch (e) {
    // una pieza del arnés que falta o no carga no es un error al leer la máquina: la anota y la dice la red de arranque
    if (e && (e.code === 'MODULE_NOT_FOUND' || e instanceof SyntaxError)) throw e;
    return { fila: { sessionId: sid, tool: toolName, status: 'no-medido', why: String((e && e.code) || (e && e.message) || e).slice(0, 160) }, salida: null };
  }
  if (r.status === 'fuera') return null;
  // con turno, la sesión ya no espera: sale de la fila, o owner-wait le daría el turno otra vez cuando se libere (@T-580).
  // No poder sacarla no cambia la decisión
  if ((r.status === 'con-turno' || r.status === 'suspendido') && d && typeof d.salirDeLaFila === 'function') { try { d.salirDeLaFila(sid); } catch { /* queda en la fila */ } }
  // el pase que sale con la reserva no deja marcador: la reserva queda marcada como lanzada, y ya no da el segundo lugar
  if (r.status === 'con-turno' && r.via === 'extra' && d && typeof d.markExtraLaunched === 'function') { try { d.markExtraLaunched(sid); } catch { /* sin marca, el extra vence como antes */ } }
  if (r.status === 'con-turno' && r.via === 'reserve' && d && typeof d.markLaunched === 'function') { try { d.markLaunched(sid); } catch { /* sin marca, el segundo lugar puede darse */ } }
  // el pase que sale en el hueco del relevo publica su lugar: el take de otra sesión lo ve como un pase en vuelo
  if (r.status === 'relevo' && d && typeof d.publicarPase === 'function') { try { d.publicarPase(sid, toolName); } catch { /* sin lugar, la fila lo dice */ } }
  let salida = null;
  if (r.message && r.status === 'freno') salida = { systemMessage: `⛔ ${r.message}`, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.message } };
  else if (r.message) salida = { systemMessage: `⚠️ ${r.message}`, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.message } };
  return { fila: { sessionId: sid, tool: toolName, status: r.status, ...(r.waited ? { waitedForReserve: true } : {}) }, salida };
}

function main() {
  let ev;
  try { ev = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return; }
  ev = nativeEvent(ev);   // fuera del try: si la biblioteca no carga por otra cosa que faltar, lo dice la red de arranque
  const home = os.homedir();
  const sid = ev.session_id || process.env.CLAUDE_CODE_SESSION_ID || null;
  const r = responder(ev, process.env, () => lectores(home, Date.now(), typeof ev.cwd === 'string' && ev.cwd ? ev.cwd : undefined, sid));
  if (!r) return;
  anotar(home, r.fila);
  if (r.salida) process.stdout.write(`${JSON.stringify(r.salida)}\n`);
}

module.exports = { MODO, NOMBRE, RESERVE_WAIT_MS, esPase, decidir, responder, lectores };

if (require.main === module) {
  // lo que se le escapa a main lo atrapa la red de arranque: deja pasar, lo anota y lo dice
  main();
  process.exit(0);
}
