#!/usr/bin/env node
'use strict';
/**
 * background-question-guard.js — con una coordinadora confirmada y viva, una sesión de fondo que abrió ella no le
 * pregunta a la persona: la pregunta va a la coordinadora, que es quien se la muestra.
 *
 *   Claude: PreToolUse de AskUserQuestion, del dictado (mcp__spokenly__ask_user_dictation) y del cierre de turno de la app
 *           de escritorio cuando pregunta (`ask` o `steps`: el recuadro con botones, wrapUpAsks). Niega si hay una
 *           coordinadora confirmada por el dueño y viva que no es esta sesión, y esta sesión es de fondo y la abrió la
 *           coordinadora (T-463), o el dueño marcó que no está. La que abrió el dueño, de fondo o no, pregunta en su
 *           pestaña (T-807). El texto dice qué mandarle y a quién. La pregunta queda anotada (coordination.js
 *           questionRelay) y sale en el aviso de cada turno de la coordinadora mientras no la resuelve; no vuelve a la
 *           pestaña de la sesión.
 *
 * Claude: PreToolUse de Bash. En una sesión de fondo (su archivo de Claude Code dice `kind: bg`), niega el comando que
 *           haría que Claude Code le pida permiso a una persona aun sin permisos (lib/bg-permission-shapes.js: un `rm`
 *           cuyo destino no puede revisar) y dice cómo reescribirlo. Nadie contesta ese pedido de fondo, y mientras
 *           espera la sesión no lee mensajes: la negación llega como respuesta y la sesión reintenta sola. Lo que hoy
 *           pasa sin pedir, pasa; en una sesión que no es de fondo, nada cambia.
 *
 * Claude: PreToolUse de Edit, Write, MultiEdit y NotebookEdit. En una sesión de fondo, niega la edición que una regla
 *           «ask» de la configuración administrada haría pedirle a una persona (la del freno de producción cubre el
 *           catálogo y sus estados, también en una carpeta temporal) y dice cómo seguir. Las reglas se leen de esa
 *           configuración, así que vale también para las que sume la organización. En una sesión que no es de fondo, la
 *           regla pregunta como siempre.
 *
 * Claude: PreToolUse de SendMessage: a una sesión de fondo que abrió `open` sólo le escribe la coordinadora. Un
 *           mensaje de otra sesión le llega retenido (otro modo de permisos) y la deja esperando un click en una pestaña
 *           que nadie mira; se niega y se manda a la coordinadora, que se lo pasa. Acá se mira el DESTINO (`tool_input.to`), no la
 *           sesión que llama, con las formas que Claude Code entrega: el nombre entero de los archivos de sesión (el
 *           recorte de la oficina confunde nombres largos) comparado como lo compara Claude Code, el id de la sesión, la
 *           dirección `uds:` o la ruta del socket, `bridge:`, y `*`, que es toda sesión viva. Con la coordinadora viva,
 *           una falla niega. A una sesión con persona delante se le escribe como siempre. Corre en la máquina de quien
 *           manda: un mensaje desde otra máquina no lo ve.
 *
 * Claude: PreToolUse de AskUserQuestion, en cualquier sesión: niega el cuadro con la opción «Sí, aprobar» (la de los
 *           cuadros de firma) cuya pregunta no trae el código que imprimió el guion. Ese click no aprueba nada
 *           (owner-approvals.js lo compara con la pregunta del guion) y la persona lo pierde; el texto dice que la muestre
 *           tal cual, o que use otra etiqueta. Con el código, niega también la opción de aprobar con algo agregado
 *           («(Recommended)»): la firma compara las opciones letra por letra. Un agregado sin palabras fuera de paréntesis
 *           no la hace otra etiqueta; otras etiquetas, aunque aprueben («Aprobado», «Sí, aprobar el plan»), pasan.
 *           El sello de una decisión del dueño (`(decisión … · sesión …)` al final, owner-decisions.js) cuenta como el
 *           código: lo lee la misma pieza que lo arma, y si no carga, el cuadro se niega como antes (T-2170).
 *
 * Toda pregunta, no sólo la de firma: una pregunta libre de la sesión también le llegaba a la persona por una pestaña que
 * no mira. ExitPlanMode no: es la salida del modo plan, y negarla dejaría a la sesión encerrada ahí.
 *
 * Lo que no se puede leer queda en `<estado>/hook-errors.log`. Si la sesión es de fondo y no se pudo leer el registro de
 * las lanzadas, ante la duda niega; si ni siquiera se sabe si es de fondo, deja pasar: negar por un error frenaría a las
 * sesiones que abre la persona. Codex no abre sesiones de fondo: no hay gancho del lado Codex. Off: TYCON_BG_QUESTION_GUARD=0.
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
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

// El reloj (skills/tycon-pipeline/scripts/lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a decidir en
// su tope (50 s, TYCON_BACKGROUND_QUESTION_TIMEOUT_S, de 1 a 50), la pregunta no sale. Sin el reloj, la herramienta lo
// cortaría a los 600 s y la pregunta de la sesión de fondo saldría en su pestaña, donde no la ve nadie. Si la biblioteca
// del reloj no carga, decide como antes, sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('../../skills/tycon-pipeline/scripts/lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_BACKGROUND_QUESTION_TIMEOUT_S, 50),
      nombre: 'background-question-guard', que: 'el freno de las preguntas de fondo', siCae: 'pasa' });
    return;
  }
}
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// Las herramientas de la app de escritorio que mira este freno, en un solo lugar: la que abre otra sesión y la que cierra
// el turno con un recuadro (con `ask` o `steps`, le muestra a la persona una pregunta con botones en la pestaña)
const APP_START_TOOL = 'mcp__ccd_session__start_session';
const APP_WRAP_UP_TOOL = 'mcp__ccd_turn__wrap_up';
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'mcp__spokenly__ask_user_dictation', APP_WRAP_UP_TOOL]);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MESSAGE_TOOL = 'SendMessage';
// un destino que no es otra sesión: la conversación principal o un ayudante de la propia sesión (su id)
const NOT_A_SESSION = /^(main|a[0-9a-f]{16})$/;
const SELLO = /\bfirma ([\w:.-]+) · sesi[oó]n ([\w-]+) · c[oó]digo [\w-]+/;
// el código de un cuadro que aprueba: el de una firma o el de un pedido de permiso (signature-list.js cuadroDePermiso)
const CODIGO_DEL_GUION = /\b(?:firma|permiso) [\w:.-]+ · sesi[oó]n [\w-]+ · c[oó]digo [\w-]+/;
const NOMBRE = 'background-question-guard';
// ¿La pregunta termina en el sello de una decisión del dueño? Con la pieza de las decisiones; sin ella, no
function conSelloDeDecision(pregunta) {
  try { return Boolean(require('../lib/owner-decisions.js').selloDeLaPregunta(pregunta)); } catch { return false; }
}

// La regla de rutas del pipeline, al usarla y si está: este hook viaja suelto, y sin ella el evento queda como viene y
// las rutas se escriben con «/» a mano, como antes de usarla. Sólo la pieza que falta lleva a eso: un módulo que falta
// adentro de ella, u otra falla, sigue saliendo (y lo dice la red de arranque).
function formas() {
  try { return require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
    return null;
  }
}
const nativeEvent = (evento) => (formas() ? formas().nativeEvent(evento) : evento);
const slashPath = (p) => (formas() ? formas().slashPath(p) : String(p || '').split('\\').join('/'));
const stateDirOf = (home) => require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home);

function logError(home, message) {
  try { fs.appendFileSync(path.join(stateDirOf(home), 'hook-errors.log'), `[${new Date().toISOString()}] ${NOMBRE}: ${message}\n\n`, 'utf8'); } catch { /* sin registro tampoco */ }
}

// los nombres con que el cierre de turno de la app lleva su pregunta: `ask`, y los de antes que la app todavía lee
const WRAP_UP_ASK_FIELDS = ['ask', 'next_ask', 'next_brief'];
const wrapUpAskText = (i) => WRAP_UP_ASK_FIELDS.map((k) => i[k]).find((x) => typeof x === 'string' && x.trim()) || '';

/**
 * ¿El cierre de turno de la app le muestra a la persona una pregunta con botones? Con la pregunta (`ask`, o un nombre de
 * antes), o con `steps`: la app dibuja los pasos de un plan con dos botones aunque no traiga pregunta. `actions` sin
 * pregunta no dibuja ningún botón, y el resumen (`recap`) solo tampoco: pasan. Leído en la app de escritorio (26/12).
 */
function wrapUpAsks(input) {
  const i = input && typeof input === 'object' ? input : {};
  return Boolean(wrapUpAskText(i)) || (Array.isArray(i.steps) && i.steps.length > 0);
}

/** Lo que pregunta la herramienta, para reconocer el sello de una firma y anotarla para la coordinadora. */
function textoDe(input) {
  const i = input && typeof input === 'object' ? input : {};
  if (Array.isArray(i.questions)) return i.questions.map((q) => (q && q.question) || '').join(' ');
  if (wrapUpAsks(i)) {
    // la pregunta del recuadro y sus botones (o los pasos que ofrece seguir), para que la coordinadora la vea entera
    // un paso o un botón puede venir como texto suelto o como objeto; los botones, también con el nombre de antes
    // (se leen por nombre y no como `.actions`: la prueba de los modos de trabajo vigila quién lee las acciones de un modo)
    const { actions: deHoy, next_actions: deAntes } = i;
    const botones = Array.isArray(deHoy) ? deHoy : (Array.isArray(deAntes) ? deAntes : []);
    const opciones = (Array.isArray(i.steps) && i.steps.length ? i.steps.map((x) => (typeof x === 'string' ? x : x && x.text)) : botones.map((x) => (typeof x === 'string' ? x : x && (x.label || x.action))))
      .filter((x) => typeof x === 'string' && x.trim());
    return [wrapUpAskText(i) || '¿Sigo con estos pasos del plan?', opciones.length ? `(${opciones.join(' · ')})` : ''].filter(Boolean).join(' ');
  }
  return String(i.question || i.prompt || i.message || i.text || '');
}

// lo que se le dice a la sesión que arma un cuadro de aprobación sin el código del guion. No trae un sello ni nombra una
// firma: el aviso no tiene que parecerse al cuadro que pide
const SIN_CODIGO = 'Este cuadro trae la opción «Sí, aprobar», pero su pregunta no trae el código que imprimió el comando del arnés '
  + '(«… · código …»). Un click ahí no aprueba nada y la persona lo pierde. Mostrá la pregunta exactamente como la imprimió el '
  + 'comando, sin cambiarle una letra; si no es una aprobación del arnés, usá otra etiqueta para esa opción.'
  + '\nCómo seguir: copiá la pregunta tal cual la imprimió el comando y volvé a mostrar el cuadro.';

// lo que se le dice a la sesión que muestra el cuadro del guion con la opción de aprobar cambiada (la marca de la opción
// recomendada, un símbolo): la firma compara las opciones letra por letra y ese click no aprueba nada
const CON_AGREGADO = 'Este cuadro trae la opción de aprobar con algo agregado (como «(Recommended)»). Un click ahí no aprueba nada '
  + 'y la persona lo pierde: las opciones van exactamente como las imprimió el comando, «Sí, aprobar» sin agregados y sin '
  + 'marcar ninguna como recomendada.';

/**
 * Un cuadro con la opción de aprobar del arnés («Sí, aprobar», la que ponen sus cuadros de firma) y una pregunta sin el
 * código del guion, o con el código pero la opción cambiada: `{ decision: 'deny', reason }` o null. Ese click no aprueba
 * nada, porque owner-approvals.js lo compara con la pregunta y las opciones del guion, letra por letra, y la persona lo
 * pierde: se avisa antes de mostrarlo. Es esa etiqueta y no cualquiera que apruebe: una pregunta de decisión («Sí, que
 * entre», «Aprobado», «Sí, aprobar el plan») sigue pasando. Un agregado al final o al principio sin palabras fuera de
 * paréntesis o corchetes («(Recommended)», la marca que AskUserQuestion pone a la opción recomendada, o un «✅») no la
 * hace otra etiqueta. El código es el de una firma o el de un pedido de permiso, y puede ir en el medio (el de permiso va
 * antes del pedido). Sin poder leer la etiqueta, pasa.
 */
function decidirAprobacionSinCodigo(input, home) {
  const qs = input && typeof input === 'object' && Array.isArray(input.questions) ? input.questions : [];
  let aprueba;
  try { aprueba = require('../lib/owner-approvals.js').APRUEBA; } catch (e) {
    logError(home, `no pude leer la opción de aprobar (${(e && e.message) || e}): el cuadro pasó sin mirar si trae el código`);
    return null;
  }
  // una etiqueta que se ve igual también cuenta: espacio duro, coma ancha, un relleno en blanco o un carácter invisible no
  // la hacen otra. Las letras de otro alfabeto que se parecen no se persiguen: lo que se ataja es el cuadro escrito a mano
  const visible = (s) => String(s).normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '')
    .replace(/[ᅟᅠ⠀ㅤﾠ]/g, ' ').replace(/\s+/g, ' ').trim();
  // sin lo agregado: las notas entre paréntesis o corchetes (NFKD ya volvió comunes los anchos) y lo que no es letra ni
  // número en las puntas. Lo que queda con otras palabras («Sí, aprobar el plan») es otra etiqueta
  const nucleo = (s) => visible(s).replace(/[([][^)\]]*[)\]]/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/\s+/g, ' ');
  const esLaDeAprobar = (label) => typeof label === 'string' && nucleo(label) === nucleo(aprueba);
  const deAprobar = (q) => (q && Array.isArray(q.options) ? q.options.filter((o) => o && esLaDeAprobar(o.label)) : []);
  if (qs.some((q) => deAprobar(q).length && !(CODIGO_DEL_GUION.test(String(q.question || '')) || conSelloDeDecision(String(q.question || ''))))) return { decision: 'deny', reason: SIN_CODIGO };
  if (qs.some((q) => deAprobar(q).some((o) => o.label !== aprueba))) return { decision: 'deny', reason: CON_AGREGADO };
  return null;
}

/** ¿La firma sólo la aprueba un click en la pestaña que trabaja? Sin la lista de firmas, no, y queda anotado. */
function esSoloClick(home, firma) {
  try { return !!((require('../lib/signatures.js').SIGNATURES.find((s) => s.id === firma) || {}).soloClick); } catch (e) {
    logError(home, `no pude leer la lista de firmas (${(e && e.message) || e}): «${firma}» se trató como una firma más`);
    return false;
  }
}

/**
 * ¿La firma `firma` de la sesión `sid` tiene su renglón abierto en la lista de firmas del dueño? Sin poder leer la lista,
 * no (queda anotado): el cuadro se muestra en la pestaña, que no firma nada por sí solo, en lugar de quedar sin camino.
 */
function anotadaEnLaLista({ home, sid, firma, env, arnes }) {
  try {
    const sl = require('../lib/signature-list.js');
    const { filas } = sl.abiertos(home, { arnes, env });
    return filas.some((f) => sl.tipoDe(f) === 'firma' && f.destino === sid && f.firma === firma);
  } catch (e) {
    logError(home, `no pude leer la lista de firmas (${(e && e.message) || e}): el cuadro de «${firma}» se mostró en su pestaña`);
    return false;
  }
}

/**
 * La negativa: a quién mandarle la pregunta y qué. `firma`: el id del sello, si la pregunta trae uno; `soloClick`, si esa
 * firma sólo la aprueba un click en la pestaña que trabaja; `duda`: no se pudo leer el registro de las lanzadas.
 */
function textoDeLaNegativa({ nombre, sid, firma = null, soloClick = false, duda = false, ausente = false }) {
  const partes = [
    duda
      ? `No pude leer qué sesiones abrió la coordinadora, y ésta es de fondo: ante la duda, no le preguntes a la persona. Mandale a «${nombre}» (${sid}) por SendMessage la pregunta tal cual,`
      : ausente
        ? `El dueño marcó que no está: no le preguntes en esta pestaña. Mandale a «${nombre}» (${sid}) por SendMessage la pregunta tal cual,`
        : `Esta sesión la abrió la coordinadora: no le preguntes a la persona. Mandale a «${nombre}» (${sid}) por SendMessage la pregunta tal cual,`,
    'lo que se decide en tres renglones (el plan, si es un plan) y la ruta del archivo. Esperá su aviso.',
  ];
  if (firma && soloClick) partes.push('Es una firma que sólo aprueba un click en la pestaña que trabaja, y su sello nombra otra sesión: se muestra en la pestaña de esa sesión, y el dueño lo contesta ahí o por control remoto.');
  // un cambio de control lo completa la coordinadora en su pestaña (T-2482); las demás las repite esta sesión
  else if (firma) partes.push(`Es una pregunta de firma: va tal cual, sin cambiarle una letra; la coordinadora la muestra en su pestaña, y con el click ${/^(control-change|refresh-after-main)$/.test(firma) ? 'la completa ella ahí: no repitas el comando acá.' : 'repetís el comando acá.'}`);
  return partes.join(' ');
}

/**
 * A quién va una pregunta de la sesión `sid`: `{ name, sid, duda }` de la coordinadora si la pregunta no le llega a la
 * persona, o null si pregunta como siempre. No le llega si la sesión la abrió `open`, o si es de fondo y no se pudo leer
 * el registro de las lanzadas (`duda`), con una coordinadora confirmada y viva que no es ella. Lo que no se pudo leer
 * queda en hook-errors.log; sin poder saber si es de fondo, pregunta. La usan este freno y el de firmas (owner-window.js).
 */
function coordinadoraDeLaLanzada({ home = os.homedir(), sid, env, arnes }) {
  try {
    const sl = require('../lib/signature-list.js');
    const s = sl.sesiones(home);
    // la misma confirmación que la lista de firmas, con el perfil del árbol `arnes` (en las pruebas, uno de juguete)
    const confirmada = require('../lib/owner-approvals.js').coordinadoraConfirmada(home, { env, arnes });
    const coord = confirmada && sl.vive(s, confirmada) === true ? confirmada : null;
    if (!coord || coord === sid) return null;
    const lanzada = require('../tools/coordination.js').launchedBy({ home, sid });
    if (lanzada.problem) {
      logError(home, `no pude saber si ${sid} la abrió la coordinadora (${lanzada.problem}): ${lanzada.background ? 'es de fondo, la frené' : 'la dejé preguntar'}`);
      if (!lanzada.background) return null;
    } else if (!lanzada.launched) return null;
    const c = s.mapa.get(coord);
    return { name: (c && c.name) || 'la coordinadora', sid: coord, duda: !!lanzada.problem };
  } catch (e) {
    logError(home, `${(e && e.message) || e}: dejé preguntar a ${sid}`);
    return null;
  }
}

/**
 * A quién va una pregunta de la sesión `sid`: `{ name, sid, duda }` de la coordinadora confirmada y viva, o null si la
 * sesión pregunta y firma en su propia pestaña. Criterio del dueño (T-807): la sesión que abrió él (VS Code, la terminal o
 * un trabajo de fondo suyo) pregunta en su pestaña; va a la coordinadora sólo con la marca de ausente puesta, y ella le
 * avisa. Las de fondo que abrió o relanzó la coordinadora (su renglón en el registro de las lanzadas) van a ella: nadie
 * mira su pestaña (T-463). Lo mismo las de la app de escritorio que abrió ella por pedido del dueño, sin tarjeta
 * (`launchedFromApp`, abajo). Sin coordinadora, o si `sid` es ella, null. Lo que no se pudo leer queda en hook-errors.log: la
 * marca ilegible cuenta como que no está; sin el archivo de la sesión ni `CLAUDE_JOB_DIR`, pregunta en su pestaña; de
 * fondo y sin poder leer el registro, va a la coordinadora con `duda: true`. Con la marca, `ausente: true`. La usan este
 * freno y el de firmas (owner-window.js): una sola vía por pregunta y por firma (T-864).
 */
function coordinadoraDeLaSesion({ home = os.homedir(), sid, env, arnes, ahora = Date.now() }) {
  try {
    const sl = require('../lib/signature-list.js');
    const s = sl.sesiones(home);
    // sin claves vacías: una `arnes` indefinida pisaría el perfil que el que llama da por omisión
    const confirmada = require('../lib/owner-approvals.js').coordinadoraConfirmada(home, { ...(env ? { env } : {}), ...(arnes ? { arnes } : {}) });
    const coord = confirmada && sl.vive(s, confirmada) === true ? confirmada : null;
    if (!coord || coord === sid) return null;
    let fondo = esDeFondo({ home, sid, env: env || process.env, conDuda: true });
    if (fondo === null) {
      // sin el archivo de la sesión ni la variable no hay otra señal (el registro de las lanzadas también reconoce la
      // sesión por ese archivo): pregunta en su pestaña, y queda anotado
      logError(home, `no sé si ${sid} es de fondo (no encontré su archivo de sesión ni CLAUDE_JOB_DIR): pregunta en su pestaña`);
      fondo = false;
    }
    // de fondo: va a la coordinadora sólo si la abrió ella; una que abrió el dueño es como su pestaña (T-807). Sin poder
    // leer el registro, ante la duda va a ella: nadie mira la pestaña de una de fondo (T-463)
    let duda = false;
    if (fondo) {
      let lanzada;
      try { lanzada = require('../tools/coordination.js').launchedBy({ home, sid }); } catch (e) { lanzada = { problem: unRenglon((e && e.message) || e) }; }
      if (lanzada.problem || lanzada.missing) {
        logError(home, `no pude saber si ${sid} la abrió la coordinadora (${lanzada.problem ? unRenglon(lanzada.problem) : 'sin su archivo de sesión'}): es de fondo, la pregunta va a ella`);
        duda = true;
      } else if (!lanzada.launched) fondo = false;
    }
    // una sesión de la app de escritorio que abrió la coordinadora, por pedido del dueño y sin tarjeta, va a ella como una
    // de fondo suya: su pregunta y su firma. Sin poder leerlo, queda anotado y pregunta en su pestaña
    if (!fondo) {
      let app;
      try { app = launchedFromApp({ home, sid, coord }); } catch (e) { app = { launched: false, problem: unRenglon((e && e.message) || e) }; }
      if (app.problem) logError(home, `no pude saber si la coordinadora abrió ${sid} desde la app de escritorio (${unRenglon(app.problem)}): pregunta en su pestaña`);
      else if (app.launched) fondo = true;
    }
    // la que abrió el dueño pregunta en su pestaña, salvo con la marca de ausente
    const ausente = !fondo && marcaDeAusente(home, ahora);
    if (!fondo && !ausente) return null;
    const c = s.mapa.get(coord);
    return { name: (c && c.name) || 'la coordinadora', sid: coord, duda, ...(ausente ? { ausente: true } : {}) };
  } catch (e) {
    logError(home, `${(e && e.message) || e}: dejé preguntar a ${sid}`);
    return null;
  }
}

/** ¿Está puesta la marca de dueño ausente? Ilegible cuenta como que no: se anota y la sesión pregunta en su pestaña. */
function marcaDeAusente(home, ahora) {
  try {
    const g = require('../lib/owner-away.js').get({ estado: stateDirOf(home), ahora });
    if (g.problem) logError(home, `no pude leer la marca de ausente (${g.problem}): la sesión del dueño pregunta en su pestaña`);
    return !!g.mark;
  } catch (e) {
    logError(home, `no pude leer la marca de ausente (${(e && e.message) || e}): la sesión del dueño pregunta en su pestaña`);
    return false;
  }
}

/** La negativa de un mensaje: a quién mandárselo. `duda`: no se pudo leer el registro de las lanzadas. */
function textoDeLaNegativaDelMensaje({ nombre, sid, duda = false }) {
  return [
    duda ? 'No pude leer qué sesiones abrió la coordinadora, y el destino es de fondo: ante la duda, no le escribas directo.' : null,
    'Esa sesión trabaja de fondo: mandáselo a la coordinadora, que se lo pasa.',
    `Mandale a «${nombre}» (${sid}) por SendMessage a quién va y lo que querés que le diga.`,
  ].filter(Boolean).join(' ');
}

/** Un texto ajeno en un renglón del registro: sin saltos ni caracteres de control, y corto. */
const unRenglon = (x) => String(x).replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 200);

/** El nombre como lo compara Claude Code al entregar un mensaje: NFKC, sin control, sin espacios al borde, en minúsculas y con `-` por espacio. */
const nombreNormal = (x) => String(x).normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().toLowerCase().replace(/\s+/g, '-');

/** Una dirección de Claude Code (`uds:`, `bridge:`) viene codificada; si no se puede decodificar, se compara tal cual. */
function decodificada(x) {
  try { return decodeURIComponent(x); } catch { return x; }
}

/** Las sesiones de la máquina como las escribe Claude Code: `{ sid, name, socket, bridge, kind }` de las vivas, con el nombre entero. */
function sesionesVivas(home, problemas) {
  const dir = path.join(require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).claudeDir(home), 'sessions');
  let archivos;
  try { archivos = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch (e) {
    if (e.code !== 'ENOENT') problemas.push(`${dir}: ${e.message}`);
    return [];
  }
  const out = [];
  for (const n of archivos) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (e) { problemas.push(`${n}: ${e.message}`); continue; }
    if (!s || typeof s !== 'object' || typeof s.sessionId !== 'string') continue;
    const pid = Number(s.pid);
    let viva = false;
    try { process.kill(pid, 0); viva = true; } catch (e) { viva = e.code === 'EPERM'; }
    if (!Number.isInteger(pid) || pid <= 0 || !viva) continue;
    const texto = (v) => (typeof v === 'string' ? v : null);
    out.push({ sid: s.sessionId, name: typeof s.name === 'string' ? s.name.trim() : '', socket: texto(s.messagingSocketPath), bridge: texto(s.bridgeSessionId), kind: String(s.kind || '') });
  }
  return out;
}

/**
 * Las sesiones a las que va un mensaje, con las formas que Claude Code entrega: `*` es toda viva; `uds:<ruta>` (o la ruta
 * del socket suelta) la de ese socket; `bridge:<id>` la de ese puente; el id de la sesión, ésa; si no, el nombre sin su
 * ` [ref]`, comparado como lo compara Claude Code (mayúsculas, espacios y el espacio antes de la referencia no cuentan).
 */
function destinosDe(to, vivas) {
  if (to === '*') return vivas.map((s) => s.sid);
  const uds = /^uds:(.+)$/i.exec(to);
  if (uds || to.startsWith('/') || to.startsWith('\\\\.\\pipe\\')) {
    const ruta = uds ? decodificada(uds[1]) : to;
    return vivas.filter((s) => s.socket && (s.socket === ruta || s.socket === to)).map((s) => s.sid);
  }
  const puente = /^bridge:(.+)$/i.exec(to);
  if (puente) return vivas.filter((s) => s.bridge && s.bridge === decodificada(puente[1])).map((s) => s.sid);
  const porId = vivas.filter((s) => s.sid === to);
  if (porId.length) return porId.map((s) => s.sid);
  const ref = /^(.*\S)\s*\[([0-9a-f]{6,12})\]$/i.exec(to.trim());
  const nombre = nombreNormal(ref ? ref[1] : to);
  return nombre ? vivas.filter((s) => nombreNormal(s.name) === nombre).map((s) => s.sid) : [];
}

/**
 * Un mensaje de `sid` a `to`: niega si algún destino es una sesión de fondo que abrió `open`, con una coordinadora
 * confirmada y viva que no es quien manda. Un destino que no es ninguna sesión pasa y queda anotado. Una falla con la
 * coordinadora ya confirmada niega (ante la duda): un freno que deja pasar al fallar es un agujero. Una falla sobre un
 * destino que no es de fondo deja pasar ese destino, y queda anotada.
 */
function decidirMensaje({ home, sid, to, env, arnes }) {
  let coord = null;
  let nombreCoord = 'la coordinadora';
  const negar = (duda) => ({ decision: 'deny', reason: textoDeLaNegativaDelMensaje({ nombre: nombreCoord, sid: coord, duda }) });
  try {
    const sl = require('../lib/signature-list.js');
    const s = sl.sesiones(home);
    const confirmada = require('../lib/owner-approvals.js').coordinadoraConfirmada(home, { env, arnes });
    coord = confirmada && sl.vive(s, confirmada) === true ? confirmada : null;
    if (!coord || coord === sid) return null;
    const c = s.mapa.get(coord);
    if (c && c.name) nombreCoord = c.name;
    const problemas = [];
    const vivas = sesionesVivas(home, problemas);
    // el nombre entero de la coordinadora, del archivo de su sesión: el de la lista de sesiones viene recortado
    const deCoord = vivas.find((v) => v.sid === coord);
    if (deCoord && deCoord.name) nombreCoord = deCoord.name;
    const todos = destinosDe(to, vivas);
    if (!todos.length) {
      if (NOT_A_SESSION.test(to) || to === '*') return null;
      // con un archivo de sesión ilegible, el destino que no resuelve puede ser justo esa sesión: ante la duda, niega
      if (problemas.length) {
        logError(home, `el mensaje de ${sid} a «${unRenglon(to)}» no va a ninguna sesión que pude leer (${unRenglon(problemas[0])}): lo frené ante la duda`);
        return negar(true);
      }
      logError(home, `el mensaje de ${sid} a «${unRenglon(to)}» no va a ninguna sesión viva: lo dejé pasar`);
      return null;
    }
    if (problemas.length) logError(home, `no pude leer archivos de sesión al mirar el mensaje de ${sid} (${unRenglon(problemas.join('; '))})`);
    let duda = false;
    let frena = false;
    // ni la coordinadora ni quien manda (una lanzada que difunde) son el destino que se frena
    for (const destino of todos.filter((d) => d !== coord && d !== sid)) {
      let lanzada;
      try { lanzada = require('../tools/coordination.js').launchedBy({ home, sid: destino }); } catch (e) {
        const deFondo = /^(bg|background)$/.test((vivas.find((v) => v.sid === destino) || {}).kind || '');
        logError(home, `no pude saber si ${destino} la abrió la coordinadora (${unRenglon((e && e.message) || e)}): ${deFondo ? 'es de fondo, frené el mensaje' : 'dejé pasar el mensaje'}`);
        if (deFondo) { frena = true; duda = true; }
        continue;
      }
      if (lanzada.problem) {
        logError(home, `no pude saber si ${destino} la abrió la coordinadora (${unRenglon(lanzada.problem)}): ${lanzada.background ? 'es de fondo, frené el mensaje' : 'dejé pasar el mensaje'}`);
        if (lanzada.background) { frena = true; duda = true; }
      } else if (lanzada.launched) frena = true;
    }
    return frena ? negar(duda) : null;
  } catch (e) {
    if (coord && coord !== sid) {
      logError(home, `${unRenglon((e && e.message) || e)}: con la coordinadora viva, frené el mensaje de ${sid} ante la duda`);
      return negar(true);
    }
    logError(home, `${unRenglon((e && e.message) || e)}: dejé pasar el mensaje de ${sid}`);
    return null;
  }
}

/**
 * ¿La sesión `sid` es de fondo? Lo dice su archivo de Claude Code (`sessions/<pid>.json` en su carpeta, `kind`). Sin
 * archivo legible que la nombre, la variable que Claude Code deja en sus sesiones de fondo (`CLAUDE_JOB_DIR`). Sin
 * ninguna de las dos: false, o null con `conDuda` (lo decide quien llama). Sin `conDuda`, si no la encontró porque algo no
 * se pudo leer, lo anota en hook-errors.log.
 */
function esDeFondo({ home, sid, env, conDuda = false }) {
  const dir = path.join(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).claudeDir(home), 'sessions');
  let nombres = [];
  let sinLeer = null;
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) {
    nombres = [];
    if (!e || e.code !== 'ENOENT') sinLeer = `la carpeta de las sesiones (${(e && e.code) || (e && e.message) || e})`;
  }
  for (const f of nombres) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { sinLeer = sinLeer || `${f} (${(e && e.code) || 'no es JSON'})`; continue; }
    if (s && s.sessionId === sid) return /^(bg|background)$/.test(String(s.kind || ''));
  }
  const deFondo = !!(env && env.CLAUDE_JOB_DIR);
  if (conDuda && !deFondo) {
    if (sinLeer) logError(home, `buscando el archivo de la sesión ${sid}, no pude leer ${unRenglon(sinLeer)}`);
    return null;
  }
  if (sinLeer) logError(home, `no encontré el archivo de la sesión ${sid} y no pude leer ${unRenglon(sinLeer)}: ${deFondo ? 'la doy por de fondo (CLAUDE_JOB_DIR)' : 'pregunta en su pestaña'}`);
  return deFondo;
}

/** Un comando de fondo que pediría permiso: `{ decision: 'deny', reason, forma }` o null. */
function decidirBash(d, { home, env }) {
  const cmd = d.tool_input && typeof d.tool_input.command === 'string' ? d.tool_input.command : '';
  // primero lo barato: sin un `rm` no hay nada que mirar, y en una sesión que no es de fondo tampoco
  if (!/\brm\b/.test(cmd)) return null;
  const sid = d.session_id;
  if (!sid || !/^[\w-]+$/.test(String(sid)) || !esDeFondo({ home, sid, env })) return null;
  let forma = null;
  try { forma = require('../lib/bg-permission-shapes.js').formaQuePidePermiso(cmd); } catch (e) {
    logError(home, `no pude mirar el comando con lib/bg-permission-shapes.js (${(e && e.message) || e}): pasó sin mirarlo`);
    return null;
  }
  if (!forma) return null;
  return { decision: 'deny', forma: forma.forma, reason: require('../lib/bg-permission-shapes.js').textoDeLaNegativa(forma) };
}

/** La carpeta de la configuración administrada de Claude Code (la misma que usa owner-approvals.js). */
function carpetaAdministrada(plataforma = process.platform) {
  if (plataforma === 'darwin') return '/Library/Application Support/ClaudeCode';
  return plataforma === 'win32' ? 'C:\\Program Files\\ClaudeCode' : '/etc/claude-code';
}

/**
 * Los patrones de las reglas «ask» de edición (`Edit(…)`, `Write(…)`) de la configuración administrada: su archivo y los
 * `.json` de su carpeta `managed-settings.d/` (las copias con otro final no se cargan). Un archivo que no se lee no suma.
 */
function reglasQuePreguntan(administrada) {
  const d = path.join(administrada, 'managed-settings.d');
  const archivos = [path.join(administrada, 'managed-settings.json')];
  try { archivos.push(...fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(d, f))); } catch (_) { /* sin carpeta */ }
  const out = [];
  for (const a of archivos) {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(a, 'utf8')); } catch (_) { continue; }
    const ask = j && j.permissions && Array.isArray(j.permissions.ask) ? j.permissions.ask : [];
    for (const r of ask) { const m = /^(?:Edit|Write)\((.+)\)$/.exec(String(r)); if (m) out.push(m[1]); }
  }
  return out;
}

/**
 * ¿La ruta absoluta `abs` cae en el patrón de la regla? Sólo los patrones absolutos (`//ruta`) y los de la casa (`~/ruta`),
 * con `**` (cualquier tramo) y `*`; uno relativo al proyecto o a la configuración no se juzga acá.
 */
function caeEnLaRegla(abs, patron, home) {
  let p;
  if (patron.startsWith('//')) p = slashPath(patron.slice(1));
  else if (patron.startsWith('~/')) p = `${slashPath(home).replace(/\/$/, '')}/${patron.slice(2)}`;
  else return false;
  let re = '';
  for (let i = 0; i < p.length; i++) {
    if (p.startsWith('**/', i)) { re += '(?:.*/)?'; i += 2; continue; }
    if (p.startsWith('**', i)) { re += '.*'; i += 1; continue; }
    if (p[i] === '*') { re += '[^/]*'; continue; }
    re += p[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  const regla = new RegExp(`^${re}$`);
  if (regla.test(abs)) return true;
  // En Windows, Claude Code compara la regla con la ruta escrita como `/c/…` (`C:/x` es `/c/x`): `//**/x` cae en
  // cualquier unidad. Una regla con su unidad (`//c/…`) o la de la casa (`~/…`) ya quedó en la forma `C:/…` y se miró arriba.
  const unidad = /^([A-Za-z]):\//.exec(abs);
  return Boolean(unidad) && !/^[A-Za-z]:/.test(p) && regla.test(`/${unidad[1].toLowerCase()}${abs.slice(2)}`);
}

/**
 * Una edición de fondo que pediría permiso por una regla «ask» de la configuración administrada (la del freno de
 * producción cubre el catálogo y sus estados): `{ decision: 'deny', reason }` o null. Nadie contesta ese cuadro de fondo,
 * y la sesión quedaba trabada sin leer mensajes; se niega con el motivo y cómo seguir.
 */
function decidirEdicion(d, { home, env, administrada }) {
  const ti = d.tool_input || {};
  const ruta = typeof ti.file_path === 'string' ? ti.file_path : (typeof ti.notebook_path === 'string' ? ti.notebook_path : '');
  if (!ruta) return null;
  const abs = slashPath(path.resolve(typeof d.cwd === 'string' ? d.cwd : process.cwd(), ruta));
  const regla = reglasQuePreguntan(administrada).find((p) => caeEnLaRegla(abs, p, home));
  if (!regla) return null;
  const sid = d.session_id;
  if (!sid || !/^[\w-]+$/.test(String(sid)) || !esDeFondo({ home, sid, env })) return null;
  return {
    decision: 'deny',
    reason: `Esa escritura pide permiso a una persona: la configuración administrada de la máquina tiene una regla «preguntar» para ${abs} (${regla}). `
      + 'Esta sesión corre de fondo: nadie contesta ese cuadro, y la sesión quedaría trabada sin leer mensajes. '
      + 'Si es un laboratorio del freno de producción, no hace falta escribir ese archivo: el freno juzga los nombres y no lee el catálogo. Correlo con HOME y TYCON_REPOS_ROOT temporales. '
      + 'Si de verdad hay que cambiarlo, es de una persona: dejalo escrito para la coordinadora.',
  };
}

/**
 * Lo que decide el freno: null (pasa) o `{ decision: 'deny', reason }`. `home`, `env`, `arnes` (el árbol con el perfil del
 * equipo) y `administrada` (la carpeta de la configuración administrada) se pasan en las pruebas.
 */
function decidir(evento, { home = os.homedir(), env = process.env, arnes, ahora = Date.now(), administrada = carpetaAdministrada() } = {}) {
  const d = evento && typeof evento === 'object' ? evento : {};
  if (env.TYCON_BG_QUESTION_GUARD === '0') return null;
  if (d.hook_event_name && d.hook_event_name !== 'PreToolUse') return null;
  if (d.tool_name === 'Bash') return decidirBash(d, { home, env });
  if (EDIT_TOOLS.has(d.tool_name)) return decidirEdicion(d, { home, env, administrada });
  if (d.tool_name === MESSAGE_TOOL) {
    const sid = d.session_id;
    const to = String((d.tool_input && d.tool_input.to) || '').trim();
    if (!sid || !/^[\w-]+$/.test(String(sid)) || !to) return null;
    return decidirMensaje({ home, sid, to, env, arnes });
  }
  if (!QUESTION_TOOLS.has(d.tool_name)) return null;
  // el cierre de turno de la app sin pregunta ni pasos es sólo el resumen: no le pregunta nada a la persona
  const cierre = d.tool_name === APP_WRAP_UP_TOOL;
  if (cierre && !wrapUpAsks(d.tool_input)) return null;
  // en cualquier sesión: un cuadro de aprobación sin el código del guion no aprueba nada
  if (d.tool_name === 'AskUserQuestion') {
    const sinCodigo = decidirAprobacionSinCodigo(d.tool_input, home);
    if (sinCodigo) return sinCodigo;
  }
  const sid = d.session_id;
  if (!sid || !/^[\w-]+$/.test(String(sid))) return null;
  const c = coordinadoraDeLaSesion({ home, sid, env, arnes, ahora });
  if (!c) return null;
  const m = SELLO.exec(textoDe(d.tool_input));
  const firma = m ? m[1] : null;
  const soloClick = firma ? esSoloClick(home, firma) : false;
  // la firma de sólo click de esta misma sesión (nombrar o retirar la coordinadora) vale sólo en esta pestaña: el cuadro
  // se muestra acá, y el dueño lo contesta en ella o por control remoto; mandarlo a la coordinadora dejaba sólo la terminal.
  // Sólo con una pregunta y un sello: otra pregunta en el mismo cuadro seguiría yendo a la coordinadora. Va antes del
  // registro de preguntas: ese cuadro no es una pregunta para la coordinadora
  const preguntas = d.tool_input && Array.isArray(d.tool_input.questions) ? d.tool_input.questions.length : 1;
  const sellos = textoDe(d.tool_input).match(new RegExp(SELLO.source, 'g')) || [];
  const propio = !!m && m[2] === String(sid) && preguntas === 1 && sellos.length === 1;
  if (soloClick && propio) return null;
  // una firma de esta sesión que no quedó en la lista del dueño (la lista apagada, o el pedido no se anotó) tampoco tiene
  // cómo llegarle a la coordinadora: copiada no vale. Se muestra acá, como la de sólo click; antes, la salida era la
  // terminal del dueño (T-453). Con su renglón en la lista, la pasa la coordinadora con owner-next
  if (propio && !anotadaEnLaLista({ home, sid, firma, env, arnes })) return null;
  // la pregunta queda anotada para el aviso de cada turno de la coordinadora, que la ve mientras no la resuelve. No vuelve a
  // la pestaña de la sesión por más que tarde (T-463): sin poder anotarla, se niega igual, y queda en el registro de errores
  let anotada = false;
  try {
    require('../tools/coordination.js').questionRelay({ home, sesion: sid, a: c.sid, pregunta: textoDe(d.tool_input), ahora });
    anotada = true;
  } catch (e) { logError(home, `no pude llevar el registro de las preguntas a la coordinadora (${(e && e.message) || e}): negué sin plazo`); }
  const base = textoDeLaNegativa({ nombre: c.name, sid: c.sid, firma, soloClick, duda: c.duda, ausente: !!c.ausente });
  const aviso = anotada ? ' La coordinadora la ve en su aviso de cada turno mientras no la resuelve. Si tarda, seguí con lo que no depende de la respuesta: la pregunta no se le muestra a la persona en esta pestaña.' : '';
  const otraVez = cierre ? ` Repetí el cierre del turno (${APP_WRAP_UP_TOOL}) sin ask, actions ni steps, con el resumen solo, y seguí con lo que no depende de la respuesta.` : '';
  return { decision: 'deny', reason: `${base}${aviso}${otraVez}` };
}

// La respuesta de la herramienta de la app que abre otra sesión (APP_START_TOOL), cuando la abrió (medido en la app,
// Claude Code 2.1.355): «Started session "<título>" (session_id: local_<id>, name: …)»
const APP_STARTED = /^Started session [\s\S]*?\(session_id: (local_[0-9a-f-]{36})[,)]/;
const APP_HOST_ID = /^local_[0-9a-f-]{36}$/;
// lo que se lee del principio de la conversación de la sesión; la de la coordinadora se lee entera, por tramos
const APP_HEAD_BYTES = 256 * 1024;
const APP_CHUNK = 16 * 1024 * 1024;
const APP_LINE_MAX = 8 * 1024 * 1024;
// las sesiones de la app que ya se confirmaron como abiertas por la coordinadora (`{ <sesión>: <coordinadora> }`): quién
// abrió una sesión no cambia, y la conversación de la coordinadora puede pesar cientos de MB
const APP_LAUNCHED_FILE = 'app-launched.json';
const APP_LAUNCHED_MAX = 200;

// las posiciones de `aguja` en los primeros `largo` bytes del archivo abierto `fd`, leído por tramos
function* appPositions(fd, largo, aguja) {
  const buf = Buffer.alloc(APP_CHUNK + aguja.length);
  for (let desde = 0; desde < largo; desde += APP_CHUNK) {
    const tramo = buf.subarray(0, fs.readSync(fd, buf, 0, Math.min(buf.length, largo - desde), desde));
    // lo que empieza en la parte que se pisa con el tramo siguiente lo encuentra ese tramo
    for (let i = tramo.indexOf(aguja); i >= 0 && i < APP_CHUNK; i = tramo.indexOf(aguja, i + 1)) yield desde + i;
  }
}
// el renglón JSON del archivo que contiene la posición `pos`. Un renglón que no se puede leer entero (más largo que
// `APP_LINE_MAX`, o que no es JSON) es un error: quien llama lo informa como problema, no como un «no»
function appLineAt(fd, largo, pos) {
  for (let radio = 64 * 1024; ; radio = Math.min(radio * 4, APP_LINE_MAX)) {
    const desde = Math.max(0, pos - radio);
    const hasta = Math.min(largo, pos + radio);
    const b = Buffer.alloc(hasta - desde);
    fs.readSync(fd, b, 0, b.length, desde);
    const a = b.lastIndexOf(10, pos - desde);
    const z = b.indexOf(10, pos - desde);
    if ((a < 0 && desde > 0) || (z < 0 && hasta < largo)) {
      if (radio >= APP_LINE_MAX) throw new Error(`un renglón de la conversación de la coordinadora pasa de ${APP_LINE_MAX / 1048576} MB`);
      continue;
    }
    try { return JSON.parse(b.toString('utf8', a + 1, z < 0 ? b.length : z)); } catch {
      throw new Error('un renglón de la conversación de la coordinadora no se puede leer');
    }
  }
}
function appLaunchedRead(home) {
  try { const j = JSON.parse(fs.readFileSync(path.join(path.join(stateDirOf(home), 'coordination'), APP_LAUNCHED_FILE), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
}
function appLaunchedNote(home, sid, coord) {
  try {
    const dir = path.join(stateDirOf(home), 'coordination');
    const nuevo = Object.fromEntries([...Object.entries(appLaunchedRead(home)).filter(([k]) => k !== sid), [sid, coord]].slice(-APP_LAUNCHED_MAX));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `${APP_LAUNCHED_FILE}.tmp-${process.pid}`);
    fs.writeFileSync(tmp, `${JSON.stringify(nuevo)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, APP_LAUNCHED_FILE));
  } catch { /* sin anotar: la próxima pregunta vuelve a leer las conversaciones */ }
}

/**
 * ¿La sesión `sid` de la app de escritorio la abrió la coordinadora `coord`? `{ launched: true|false }`, o con `problem`
 * si es de la app y algo no se pudo leer. Cuenta sólo con las dos puntas: la conversación de la sesión dice que la abrió
 * `coord` (el renglón `derived-from` con `via: launch` que escribe Claude Code), y la de la coordinadora tiene la llamada
 * con que la abrió: la herramienta de abrir sesiones, pedida por el dueño en palabras (`initiation: user_asked`, sin
 * `proposal_id`), con la respuesta que nombra a esta sesión (su `hostSessionId`). Una sesión que el dueño abre desde una
 * tarjeta (lleva `proposal_id`), o él mismo en la app, no cuenta: pregunta en su pestaña. Lo usa `coordinadoraDeLaSesion`, para
 * preguntas y firmas; el freno de mensajes entre sesiones sigue con coordination.js `launchedBy`.
 */
function launchedFromApp({ home, sid, coord }) {
  if (!sid || !coord || sid === coord) return { launched: false };
  const dir = path.join(require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).claudeDir(home), 'sessions');
  let s = null;
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) { return e.code === 'ENOENT' ? { launched: false } : { launched: false, problem: `no pude leer las sesiones (${e.code || e.message})` }; }
  let ilegibles = 0;
  for (const f of names) {
    let x;
    try { x = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { ilegibles += 1; continue; }
    if (x && x.sessionId === sid) { s = x; break; }
  }
  // sin la sesión y con archivos que no se pudieron leer (uno a medio escribir puede ser el suyo): no se sabe, y se dice
  if (!s && ilegibles) return { launched: false, problem: `no pude leer ${ilegibles === 1 ? 'una sesión' : `${ilegibles} sesiones`} de ${dir}` };
  if (!s || s.entrypoint !== 'claude-desktop' || /^(bg|background)$/.test(String(s.kind)) || !APP_HOST_ID.test(String(s.hostSessionId || ''))) return { launched: false };
  // ya confirmada con esta misma coordinadora: no se vuelven a leer las conversaciones
  if (appLaunchedRead(home)[sid] === coord) return { launched: true };
  const oa =require(path.join(__dirname, '..', 'lib', 'owner-approvals.js'));
  const propia = oa.transcripcionDe(home, sid);
  const deCoord = oa.transcripcionDe(home, coord);
  if (!propia || !deCoord) return { launched: false, problem: `sin la conversación de ${propia ? 'la coordinadora' : 'la sesión'}` };
  // la sesión: su renglón `derived-from` dice que la abrió `coord`
  let cabeza;
  try {
    const fd = fs.openSync(propia, 'r');
    try { const b = Buffer.alloc(APP_HEAD_BYTES); cabeza = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)); } finally { fs.closeSync(fd); }
  } catch (e) { return { launched: false, problem: `no pude leer la conversación de la sesión (${e.code || e.message})` }; }
  const derivada = cabeza.split('\n').some((l) => {
    if (!l.includes('"derived-from"')) return false;
    let r;
    try { r = JSON.parse(l); } catch { return false; }
    return r && r.type === 'derived-from' && Array.isArray(r.sessions)
      && r.sessions.some((x) => x && x.via === 'launch' && x.id === coord && x.started === sid);
  });
  if (!derivada) return { launched: false };
  // la coordinadora: la respuesta de la herramienta que nombra a la sesión, y la llamada que la pidió
  const bloques = (r) => (r && r.isSidechain !== true && r.message && Array.isArray(r.message.content) ? r.message.content : []);
  const textoDe = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : '');
  const sinTarjeta = (input) => input.initiation === 'user_asked' && (input.proposal_id === undefined || input.proposal_id === null || input.proposal_id === '');
  let fd;
  try { fd = fs.openSync(deCoord, 'r'); } catch (e) { return { launched: false, problem: `no pude leer la conversación de la coordinadora (${e.code || e.message})` }; }
  try {
    const largo = fs.fstatSync(fd).size;
    for (const i of appPositions(fd, largo, Buffer.from(`(session_id: ${s.hostSessionId}`))) {
      const r = appLineAt(fd, largo, i);
      if (!r || r.type !== 'user') continue;
      for (const b of bloques(r)) {
        if (!b || b.type !== 'tool_result' || b.is_error === true || typeof b.tool_use_id !== 'string' || !b.tool_use_id) continue;
        const m = APP_STARTED.exec(textoDe(b.content).trim());
        if (!m || m[1] !== s.hostSessionId) continue;
        for (const k of appPositions(fd, i, Buffer.from(b.tool_use_id))) {
          const u = appLineAt(fd, largo, k);
          if (!u || u.type !== 'assistant') continue;
          const llamada = bloques(u).find((x) => x && x.type === 'tool_use' && x.id === b.tool_use_id);
          if (!llamada || llamada.name !== APP_START_TOOL || !sinTarjeta(llamada.input && typeof llamada.input === 'object' ? llamada.input : {})) continue;
          appLaunchedNote(home, sid, coord);
          return { launched: true };
        }
      }
    }
  } catch (e) {
    return { launched: false, problem: `no pude leer la conversación de la coordinadora (${e.code || e.message})` };
  } finally { try { fs.closeSync(fd); } catch { /* ya cerrado */ } }
  return { launched: false };
}

module.exports = { QUESTION_TOOLS, MESSAGE_TOOL, APP_WRAP_UP_TOOL, wrapUpAsks, wrapUpQuestionText: textoDe, decidir, textoDeLaNegativa, textoDeLaNegativaDelMensaje, coordinadoraDeLaLanzada, coordinadoraDeLaSesion, esDeFondo, launchedFromApp };

if (require.main === module) {
  if (process.env.TYCON_BG_QUESTION_GUARD === '0') process.exit(0);
  let d = null;
  try { d = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch (e) {
    logError(os.homedir(), `la entrada del gancho no es JSON (${e.message})`);
    process.exit(0);
  }
  d = nativeEvent(d);
  const r = decidir(d);
  if (r) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.reason } }));
  process.exit(0);
}
