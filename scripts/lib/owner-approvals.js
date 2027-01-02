'use strict';
/**
 * owner-approvals.js — la aprobación explícita de la persona, sin terminal: un click en el cuadro de opciones o un
 * mensaje suyo que sea un «aprobado» («aprobado», «apruebo», «sí, aprobado»). La anota un gancho
 * (scripts/hooks/owner-approval-record.js); la consume una firma (owner-window.js `decidir`) donde la ventana de permiso
 * no llega (una pestaña sin permisos, una sesión de fondo), en lugar de mandar a la terminal.
 *
 * Cada aprobación sirve para UNA firma y UN comando. La pregunta del cuadro la arma el guion (`cuadroDe`: qué se aprueba,
 * qué pasa si sale mal y el sello «firma <id> · sesión <id> · código <huella del comando>»), el agente la muestra tal cual
 * y se compara entera; el último mensaje del agente antes de un «aprobado» tiene que traer el sello. No vence.
 * Vale en la sesión donde se dio o en la coordinadora designada y confirmada, si su proceso sigue vivo. Gana a la
 * delegación: lo que la coordinadora no puede firmar por su cuenta (un plan delicado, un guardado que toca algo sensible)
 * pasa con la aprobación de la persona. Lo irreversible (owner-window.js `TERMINAL_SIEMPRE`) no la acepta.
 *
 * Por qué el agente no la puede fingir:
 * - El modelo no puede llenar la respuesta del cuadro: la herramienta la descarta antes de mostrarlo.
 * - El gancho anota sólo si lo lanzó la herramienta, sin otra herramienta ni la consola de un agente en el medio: un
 *   agente que lo corre a mano, o que abre otra sesión en una pseudo-terminal y le escribe «aprobado», no anota nada.
 * - Al consumir se relee la transcripción de la sesión (la ruta sale del id de la sesión, no del registro): tiene que
 *   estar el mensaje tipeado por la persona (`origin.kind: human`, `promptSource: typed`, `entrypoint: cli`) a la hora
 *   del registro, o el cuadro con esa pregunta, contestado con esa opción a esa hora y no por un gancho
 *   (`permissionDecision.source: hook`).
 * - Para el click se revisan además las capas de configuración (también `managed-settings.d/` y `--settings`), los plugins
 *   instalados (`hooks.json`, los ganchos de su `plugin.json`, `--plugin-dir`) y el encabezado de skills y agentes: un
 *   gancho que no es del arnés sobre el cuadro (PreToolUse o PermissionRequest), o algo que no se puede leer, y el click no
 *   vale.
 * - El registro no se escribe, mueve ni borra por Edit, Write ni la consola (story-gate.js, on-bash-write-gate.js).
 * Lo que no cubre: un agente que rompa un freno a propósito (un guion que escribe a mano el registro y la transcripción),
 * y las banderas de una sesión de fondo, porque su proceso no las muestra.
 *
 * La parte de acá no depende de la herramienta salvo las funciones de Claude Code (la transcripción, las capas, el
 * árbol de procesos). En Codex no vale el click ni un mensaje: su conversación no distingue lo que tipeó la persona de
 * lo que mete un programa (guides/owner-signatures.md §«En Codex»). Ahí la constancia es la firma en la terminal
 * (harness-sign.js `acknowledge`): un renglón `plataforma: 'codex'`, `via: 'terminal'`, y una marca aparte que tiene que
 * coincidir. La acepta sólo quien la pide con `plataformas` que incluye `'codex'`; las firmas de hoy no.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const stateDir = (casa) => require(path.join(LIB, 'state-dir.js')).stateDir(casa);
// la carpeta de Claude Code de la cuenta, por el ayudante: el nombre no se escribe acá
const carpetaClaude = (casa) => require(path.join(LIB, 'state-dir.js')).claudeDir(casa);
// el lector de transcripciones por renglones: uno solo, el mismo que lee la conversación
const lector = () => require(path.join(LIB, 'jsonl-lines.js'));
const VENCE_MIN = 30;
// la distancia entre la hora del registro y la del renglón de la transcripción
const MARGEN_MS = 2 * 60 * 1000;
const SESION = /^[\w-]+$/;
// las firmas cuyo click sin usar pasa una vez a la sesión que retoma a la que lo recibió (`relaunch`): las del camino
// corto y las de una ejecución del pipeline. Ninguna otra: ni producción, ni la confianza de carpetas, ni los cambios de
// controles, ni el pull request, ni los permisos que pasa la coordinadora, ni los escapes
const FIRMAS_HEREDABLES = Object.freeze(['adhoc-lane', 'adhoc-lane:sobre-cupo', 'adhoc-lane:ci-rojo', 'adhoc-lane:datos', 'adhoc-lane:guardado-ajeno',
  'plan-approval', 'extra-round', 'critical-waiver', 'runtime-waiver', 'compare-waiver', 'manual-test', 'lost-run', 'lost-run:particion',
  'adversarial-skip', 'atdd-skip', 'review-skip']);
const CUADRO = 'AskUserQuestion';
const APRUEBA = 'Sí, aprobar';
const NIEGA = 'No';
// el motivo de una aprobación sobre otra pregunta con el mismo sello: el texto cambió y el código no (el formato nuevo del
// cuadro después de actualizar el arnés, o un texto alterado). No se reconoce el formato viejo: hace falta otro click. La
// persona cree que su click firmó: la sesión se lo dice antes del cuadro nuevo, como con LO_MOSTRADO_CAMBIO (T-1531)
const PREGUNTA_CAMBIADA = 'la pregunta cambió con el mismo código (puede ser el formato nuevo del arnés, después de actualizar): hace falta un click nuevo; antes del cuadro nuevo, decile a la persona en una línea que su click fue sobre una pregunta que cambió y no firmó nada';
// las opciones se comparan letra por letra: «Sí, aprobar» con la marca de la opción recomendada («(Recommended)») ya es otra
// el click a esta firma y sesión con otro código: lo que se pide cambió después de que la persona lo vio. Ese click no
// firma nada y la persona cree que sí: la sesión se lo dice antes del cuadro nuevo (T-1317)
const LO_MOSTRADO_CAMBIO = 'lo que se mostró cambió: pedí el cuadro de nuevo, y antes decile a la persona en una línea que su click a esta firma fue sobre una pregunta que cambió y no firmó nada: hace falta uno nuevo';
const OPCIONES_CAMBIADAS = 'las opciones del cuadro no son las que armó el guion: mostralas tal cual, «Sí, aprobar» sin agregados como «(Recommended)»';
// lo que llega como prompt sin que lo haya escrito la persona: mensajes de otra sesión, de un canal, el informe de un
// ayudante (`agent-message`, que llega después de un renglón «Another Claude session sent a message:»), avisos de tareas.
// La etiqueta cuenta en cualquier lugar del texto, no sólo al principio
const ENVUELTO = /<(?:cross-session-message|channel|task-notification|teammate-message|agent-message|system-reminder|local-command|command-name)\b/i;
// El aviso que la app de escritorio pone adelante de lo que escribe la persona («The session … finished a turn»): un
// bloque de texto entero, con la etiqueta sin atributos, sin otra etiqueta adentro (medido en la app, Claude Code 2.1.355)
const ABRE_AVISO = '<system-reminder>\n';
const CIERRA_AVISO = '\n</system-reminder>';
function esAvisoDeLaApp(texto) {
  const t = typeof texto === 'string' ? texto.replace(/\s+$/u, '') : '';
  if (!t.startsWith(ABRE_AVISO) || !t.endsWith(CIERRA_AVISO)) return false;
  const adentro = t.slice(ABRE_AVISO.length, t.length - CIERRA_AVISO.length);
  return !/<\/?system-reminder\b/i.test(adentro) && !ENVUELTO.test(adentro);
}
/**
 * Los bloques de un mensaje de la persona en la app de escritorio sin el aviso que la app pone adelante: `{ contenido,
 * autores }` (los `textAuthors`, corridos un bloque), o los mismos si no corresponde. Sólo para la presencia y la marca de
 * ausente, nunca para el «aprobado» escrito ni para la entrega de respuestas, que siguen descartando el mensaje entero.
 * Corresponde si el renglón es de la app (`claude-desktop`), de origen y turno humanos (tipeado con `sdk` y `turnOrigin:
 * human`, o en cola con `humanTurn`), sin despertador ni subagente; el aviso es el primer bloque, entero, y queda al menos
 * otro bloque con texto. Lo que queda se mira igual que siempre: otra etiqueta en él lo descarta.
 */
function sinAvisoDeLaApp(r, contenido, autores) {
  const igual = { contenido, autores };
  if (!r || typeof r !== 'object' || r.entrypoint !== 'claude-desktop' || r.isSidechain === true || r.wakeupSource) return igual;
  if (!Array.isArray(contenido) || contenido.length < 2 || (autores !== undefined && !Array.isArray(autores))) return igual;
  const a = r.type === 'attachment' ? r.attachment : null;
  const humano = a
    ? a.type === 'queued_command' && a.humanTurn === true && a.isMeta !== true && Boolean(a.origin) && a.origin.kind === 'human'
    : r.type === 'user' && r.isMeta !== true && r.promptSource === 'sdk' && r.turnOrigin === 'human' && Boolean(r.origin) && r.origin.kind === 'human';
  if (!humano) return igual;
  const [primero, ...resto] = contenido;
  if (!primero || primero.type !== 'text' || !esAvisoDeLaApp(primero.text)) return igual;
  if (!resto.some((b) => b && b.type === 'text' && typeof b.text === 'string' && b.text.trim())) return igual;
  if ((autores || []).some((x) => !x || !Number.isInteger(x.block))) return igual;
  return { contenido: resto, autores: autores === undefined ? undefined : autores.filter((x) => x.block > 0).map((x) => ({ ...x, block: x.block - 1 })) };
}
/**
 * Lo escrito después del aviso de la app de escritorio, si el prompt empieza con él; null si no. Lo usan los ganchos de
 * cada mensaje, que ven los bloques juntos, para anotar la presencia como pendiente: cuenta recién cuando la conversación
 * confirma el renglón (`sinAvisoDeLaApp`). Lo escrito no puede traer otra etiqueta.
 */
function textoTrasElAvisoDeLaApp(prompt) {
  const t = String(prompt == null ? '' : prompt).replace(/^\s+/u, '');
  const fin = t.indexOf(CIERRA_AVISO);
  if (!t.startsWith(ABRE_AVISO) || fin < 0 || !esAvisoDeLaApp(t.slice(0, fin + CIERRA_AVISO.length))) return null;
  const resto = t.slice(fin + CIERRA_AVISO.length).trim();
  return resto && !ENVUELTO.test(resto) ? resto : null;
}
// los ganchos del arnés que pueden escuchar el cuadro: el aviso de espera, el que anota el click, el estado de la sesión y
// el freno que no deja preguntar a una sesión abierta por la coordinadora
const PERMITIDOS = ['wait-notice.js', 'owner-approval-record.js', 'session-state.js', 'background-question-guard.js'];
// Cómo anota la herramienta un mensaje tipeado, medido en transcripciones reales: en la consola `cli · typed`, en la extensión
// del editor `claude-vscode · sdk`, en la app de escritorio `claude-desktop · sdk` (2.1.353). Otra sesión llega con
// `system`, y un programa (`claude -p`) con `sdk-cli`.
// `queued`: lo que la persona escribe mientras el agente trabaja, también por el control remoto desde el celular; llega
// encolado y con origen humano (coordination.js `typedBy` ya lo cuenta así). Un mensaje de otra sesión llega con origen
// `peer` y no pasa el chequeo del origen (@story-8.319)
const TIPEADO = { cli: ['typed', 'queued'], 'claude-vscode': ['sdk'], 'claude-desktop': ['sdk'] };
// Las entradas donde el turno tiene que decir que es humano (`turnOrigin: human`): la app de escritorio se midió con una
// sola forma, la de un mensaje tipeado; sin esa marca, su renglón no cuenta como de la persona
const TURNO_ESCRITO = ['claude-desktop'];

/**
 * ¿El turno del renglón `r` es de la persona? No, si la conversación lo anota como no humano (programado, de otra sesión,
 * de un aviso) o lo trae el despertador o un cron (`wakeupSource`). En `TURNO_ESCRITO`, además, sólo con `turnOrigin`
 * humano escrito, salvo el adjunto en cola: lo que la persona escribe con la sesión trabajando llega sin `turnOrigin`, y
 * su marca de turno humano es `humanTurn` (medido en la app de escritorio 2.1.355, T-1677). Es una condición más: el
 * origen, la entrada y el texto se miran aparte.
 */
function turnoDeLaPersona(r) {
  if (!r || typeof r !== 'object' || r.wakeupSource) return false;
  if (r.turnOrigin === undefined) return !TURNO_ESCRITO.includes(String(r.entrypoint))
    || (r.type === 'attachment' && Boolean(r.attachment) && r.attachment.type === 'queued_command' && r.attachment.humanTurn === true);
  return r.turnOrigin === 'human';
}
const CLAUDE_P = 'sdk-cli';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const una = (s, n = 200) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const ow = () => require('./owner-window.js');
// la regla común de rutas del pipeline (nativePath, samePath, slashPath): se pide al usarla
const rutas = () => require(path.join(LIB, 'path-resolver.js'));

function carpeta(casa) { return path.join(stateDir(casa), 'owner-approvals'); }

// --- qué es una aprobación ------------------------------------------------------------------------------------------

// el mensaje entero es una aprobación: «aprobado», «apruebo», «aprobalo», «sí, aprobar»…, con un «ok», «sí» o «dale»
// adelante si se quiere, y a lo sumo unas palabras después que no la condicionen
const FORMA = /^(?:(?:ok|okay|sí|si|dale|listo|bien)[\s,.!:]+)*(?:aprobad[oa]s?|apruebo|aprobalo|aprobala|aprobá|sí,?\s*aprobar)(?=[\s,.!]|$)/u;
// lo que la condiciona o la deja para después, aunque empiece bien
const CONDICIONA = /(^|[^\p{L}])(?:no|nunca|tampoco|ni|jamás|jamas|salvo|excepto|menos|pero|después|despues|luego|mañana|manana|tarde|cuando|si|antes|todavía|todavia|aún|aun|esperá|espera)(?=[^\p{L}]|$)/u;

/**
 * ¿El texto aprueba, sin duda? El mensaje entero (hasta 60 letras) es un «aprobado», sin preguntas ni nada que lo niegue,
 * lo condicione o lo deje para después. Ante la duda, no aprueba.
 */
function esAprobacion(texto) {
  const t = String(texto || '').toLowerCase().normalize('NFC').trim().replace(/[.!\s]+$/u, '');
  if (!t || t.length > 60 || /[?¿]/.test(t)) return false;
  const m = FORMA.exec(t);
  if (!m) return false;
  return !CONDICIONA.test(t.slice(m[0].length));
}

/** El prompt, si lo escribió la persona y es un «aprobado»; null si no. */
function mensajeDeLaPersona(prompt) {
  const t = String(prompt == null ? '' : prompt).trim();
  if (!t || ENVUELTO.test(t)) return null;
  return esAprobacion(t) ? t : null;
}

/**
 * Las respuestas del cuadro, tal como las devolvió la herramienta (`tool_response`, nunca `tool_input`): `{ ok,
 * respuestas: [[pregunta, respuesta]…] }` o `{ ok: false, motivo }`. Lo que vale para el cuadro entero se mira acá: sin
 * resolución por ausencia (`afkTimeoutMs`) ni preguntas sin contestar (`annotations.*.unanswered`), ninguna cuenta.
 */
function respuestasDelCuadro(salida) {
  const r = salida && typeof salida === 'object' ? salida : null;
  if (!r) return { ok: false, motivo: 'la herramienta no devolvió respuesta' };
  if (r.afkTimeoutMs !== undefined && r.afkTimeoutMs !== null) return { ok: false, motivo: 'el cuadro se resolvió solo, por ausencia' };
  const notas = r.annotations && typeof r.annotations === 'object' ? Object.values(r.annotations) : [];
  if (notas.some((n) => n && typeof n === 'object' && n.unanswered)) return { ok: false, motivo: 'una pregunta quedó sin contestar' };
  const respuestas = r.answers && typeof r.answers === 'object' ? Object.entries(r.answers) : [];
  return respuestas.length ? { ok: true, respuestas } : { ok: false, motivo: 'nadie contestó el cuadro' };
}

/** `{ ok, pregunta, respuesta }` si la respuesta a esa pregunta aprueba, o `{ ok: false, motivo }`. */
function unaRespuesta([pregunta, respuesta]) {
  if (typeof respuesta !== 'string' || !esAprobacion(respuesta)) return { ok: false, motivo: 'la opción elegida no aprueba' };
  return { ok: true, pregunta: String(pregunta), respuesta };
}

/**
 * La respuesta del cuadro a una pregunta: `{ ok, pregunta, respuesta }` si la persona eligió una opción que aprueba, o
 * `{ ok: false, motivo }`. Sin `pregunta`, el cuadro tiene que traer una sola. Con `pregunta`, se mira sólo la respuesta
 * a ésa, como si fuera un cuadro de una sola pregunta: en un cuadro con varias firmas, cada una tiene la suya.
 */
function respuestaDelCuadro(salida, { pregunta } = {}) {
  const todas = respuestasDelCuadro(salida);
  if (!todas.ok) return todas;
  if (pregunta === undefined) return todas.respuestas.length === 1 ? unaRespuesta(todas.respuestas[0]) : { ok: false, motivo: 'el cuadro tenía más de una pregunta' };
  const esa = todas.respuestas.find(([p]) => p === pregunta);
  return esa ? unaRespuesta(esa) : { ok: false, motivo: 'el cuadro no trae esa pregunta' };
}

/** Las preguntas del cuadro cuya respuesta aprueba, cada una como `{ pregunta, respuesta }`; ninguna si el cuadro no vale entero. */
function aprobadasDelCuadro(salida) {
  const todas = respuestasDelCuadro(salida);
  return todas.ok ? todas.respuestas.map(unaRespuesta).filter((r) => r.ok && !selloDeModo(r.pregunta)).map(({ pregunta, respuesta }) => ({ pregunta, respuesta })) : [];
}

// El sello con que termina la pregunta de un cuadro de modo de trabajo (scripts/lib/work-mode-choice.js): «(modo de trabajo
// · sesión <id> · código <huella>)», o con la tarea de la coordinadora adelante de la sesión
const SELLO_MODO = /\((modo de trabajo · (?:tarea ([0-9a-f]{12}) · )?sesión ([\w-]+) · código ([0-9a-f]{12}))\)\s*$/;
/** `{ sello, tarea, sesion, codigo }` si la pregunta termina en el sello de un cuadro de modo, o null. */
function selloDeModo(pregunta) {
  const m = SELLO_MODO.exec(String(pregunta || ''));
  return m ? { sello: m[1], tarea: m[2] || null, sesion: m[3], codigo: m[4] } : null;
}

/**
 * Las respuestas a las preguntas de un cuadro de modo de trabajo de `sesion` (su sello nombra esa sesión), cada una como
 * `{ pregunta, respuesta }`, con la opción que sea: elegir el modo no aprueba ninguna firma. Ninguna si el cuadro no vale
 * entero (por ausencia, sin contestar).
 */
function modosDelCuadro(salida, { sesion } = {}) {
  const todas = respuestasDelCuadro(salida);
  if (!todas.ok) return [];
  return todas.respuestas.filter(([p, r]) => typeof r === 'string' && r.trim() && (selloDeModo(p) || {}).sesion === String(sesion))
    .map(([pregunta, respuesta]) => ({ pregunta: String(pregunta), respuesta }));
}

// lo que puede seguir a «sesión» en una frase sin nombrar ninguna; cualquier otra palabra cuenta como un id, y ante la duda
// la aprobación no vale y se pide de nuevo
const NO_ES_ID = new Set(['que', 'y', 'o', 'en', 'con', 'para', 'por', 'sin', 'a', 'al', 'su', 'sus', 'esta', 'este', 'es', 'se',
  'anterior', 'actual', 'nueva', 'nuevo', 'misma', 'mismo', 'propia', 'destino', 'coordinadora', 'principal', 'otra', 'otro']);

/** Lo que un texto nombra como sesión, en minúsculas: la palabra que sigue a «sesión» o a «sesión de», con o sin puntuación. */
function sesionesNombradas(texto) {
  return [...String(texto).matchAll(/(?:^|[^\p{L}\p{N}_-])sesi[oó]n[\s:=«"'`([]+(?:(?:de|del|la|el)\s+)*([\p{L}\p{N}_-]+)/giu)].map((m) => m[1].toLowerCase()).filter((s) => !NO_ES_ID.has(s));
}

// Los topes de la pregunta, medidos para un teléfono: lo que no entra va al detalle (`detalle`, aparte de la pregunta), y
// el corte siempre se ve («(sigue en el detalle)», «y N más en el detalle»), nunca a mitad de palabra ni con «…»
const LINEAS_QUE_HACE = 2;
const LARGO_DE_LINEA = 140;
const LARGO_DE_FRASE = 200;
const LARGO_DEL_TITULO = 80;
// el riesgo de una vuelta anterior que el renglón de «Riesgo» dice al lado del final: corto, y entero en el detalle
const LARGO_DE_RIESGO_ANTES = 90;
const MINIMO_QUE_HACE = 60;
// La pregunta entera, con su sello, que se ve sin desplazar en un teléfono encima de las dos opciones. Provisorio: la
// historia 8.275 lo fija en 600 hasta medirlo en la captura del teléfono del dueño (letras por renglón × renglones)
const LARGO_EN_TELEFONO = 600;
const SIGUE = '(sigue en el detalle)';
const sinPunto = (s) => String(s).replace(/[.\s]+$/, '');
const enUnRenglon = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/**
 * `texto` en un renglón de hasta `n` letras: si no entra, hasta la última oración que entra («. », «; » o «: ») o, sin
 * ninguna, hasta la última palabra entera, y « (sigue en el detalle)». Nunca deja menos de 20 letras: corta en la palabra.
 */
function recortar(texto, n, { alMaximo = false } = {}) {
  const t = enUnRenglon(texto);
  if (t.length <= n) return t;
  const cabeza = t.slice(0, Math.max(1, n - SIGUE.length - 1));
  const enOracion = Math.max(...['. ', '; ', ': '].map((s) => cabeza.lastIndexOf(s)));
  const enPalabra = cabeza.lastIndexOf(' ');
  // `alMaximo`: el renglón es lo que se aprueba y se muestra todo lo que entra: corta en la oración sólo si casi no pierde
  // lugar (una oración que termina temprano dejaría afuera el destino con el cuadro medio vacío)
  const piso = alMaximo ? Math.max(20, Math.floor(cabeza.length * 0.75)) : 20;
  const corte = enOracion >= piso ? enOracion : enPalabra > 0 ? enPalabra : cabeza.length;
  return `${sinPunto(cabeza.slice(0, corte)).replace(/[,;:]$/, '')} ${SIGUE}`;
}

/**
 * `texto` en un renglón de hasta `n` letras, cortado en la última palabra entera que entra, con «…». No corta en la
 * oración como `recortar`: de un riesgo, la primera oración puede ser la suave y la que sigue, la grave.
 */
function hastaLaPalabra(texto, n) {
  const t = enUnRenglon(texto);
  if (t.length <= n) return t;
  const cabeza = t.slice(0, Math.max(1, n - 1));
  const enPalabra = cabeza.lastIndexOf(' ');
  return `${sinPunto(cabeza.slice(0, enPalabra >= 20 ? enPalabra : cabeza.length)).replace(/[,;:]$/, '')}…`;
}

// una ruta absoluta (`/…`, `~/…`, `C:\…`, `\\red\…`) donde no la precede una letra, un número, un punto, un guion ni «:»
// (así una URL o «host:/ruta» quedan como están). Un espacio sigue en la ruta sólo dentro de una carpeta, con dos tramos
// antes y otra barra después («/x/Mis Documentos/…»); después de un archivo («/x/a.js src/b.js») la ruta termina
const RUTA = /(?<![\p{L}\p{N}._\-~:\\/])((?:\\\\|\/|~\/|[A-Za-z]:[\\/])(?:[^\s»)\]"'`”’>|;&]|(?<=[\\/][^\\/]+[\\/][^\s\\/.»)\]"'`]+)\s(?=[^\s»)\]"'`\\/]+[\\/]))*)/gu;
/**
 * El texto con cada ruta absoluta por el nombre de su archivo: lo que se ve en el teléfono; la ruta, en el detalle. Un
 * comando de barra («/tycon-merge-to-main»: una palabra sola, sin punto) no es una ruta y queda como está.
 */
function sinRutas(texto) {
  return String(texto == null ? '' : texto).replace(RUTA, (todo, cruda) => {
    const [, ruta, cierre] = /^(.*?)([.,;:]*)$/.exec(cruda);
    if (/^\/[^/.]+$/.test(ruta)) return todo;
    const nombre = ruta.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    return nombre ? `${nombre}${cierre}` : todo;
  });
}

// un nombre de archivo («run-base-controls.sh», «scripts/lib/a.js»: con su extensión) y un código de regla («GIT-C7»,
// «PIPE-C8», «TEST-W2»): el dueño lee castellano llano; lo técnico va al detalle. Lo que es parte de una dirección no es
// un archivo y queda como está: después de «:» o «@» («git@servidor:org/three.js.git»), o seguido de «/», «@», «:» o de
// otro tramo con punto («servidor.sh/org», «three.js.git»)
const NOMBRE_DE_ARCHIVO = /(?<![\p{L}\p{N}_@/.:-])(?!(?:Node|Next|Nuxt|Vue|Deno|Express)\.js(?![\p{L}\p{N}_]))(?:[\p{L}\p{N}_.-]+\/)*\.?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.(?:js|mjs|cjs|ts|tsx|sh|ps1|json|jsonl|md|yml|yaml|py|cs|toml|txt|patch)(?::\d+(?::\d+)?)?(?![\p{L}\p{N}_/@]|:\S|\.[\p{L}\p{N}])/gu;
const CODIGO_DE_REGLA = /(?<![\p{L}\p{N}_-])[A-Z]{2,8}(?:-[A-Z]{1,8})?-[A-Z]\d{1,3}[a-z]?(?![\p{L}\p{N}_])/gu;
/**
 * El texto sin nombres de archivo ni códigos de regla: un archivo pasa a «un archivo»; un código sale entero si va entre
 * paréntesis o después de lo que nombra («el freno GIT-C7» → «el freno»), y si no pasa a «una regla».
 */
function sinNombresTecnicos(texto) {
  return enUnRenglon(String(texto == null ? '' : texto)
    .replace(/`/g, '')
    .replace(new RegExp(`\\s*\\(\\s*${CODIGO_DE_REGLA.source}\\s*\\)`, 'gu'), '')
    .replace(new RegExp(`((?:freno|regla|control|revisor|hallazgo)s?)\\s+${CODIGO_DE_REGLA.source}`, 'giu'), '$1')
    .replace(CODIGO_DE_REGLA, 'una regla')
    // «el archivo evidencia.md» queda «el archivo»: la palabra ya está
    .replace(new RegExp(`((?:el|del|al|un|los|cada)\\s+archivos?)\\s+${NOMBRE_DE_ARCHIVO.source}`, 'giu'), '$1')
    .replace(NOMBRE_DE_ARCHIVO, 'un archivo'))
    .replace(/\s+([,;.:])(?=\s|$)/g, '$1');
}

/**
 * ¿El riesgo dice ALTO? Con palabra entera: «ALTO», «ALTA» o «CRÍTICO» en mayúsculas en cualquier lugar, o al principio
 * «alto», «alta», «muy alto» o «crítico» («falta» o «salto» no cuentan). La misma regla que lee la explicación.
 */
function esAlto(riesgo) {
  return /^\s*(?:muy\s+)?(?:alt[oa]|cr[ií]tic[oa])(?![\p{L}\p{N}])/iu.test(riesgo) || /(?<![\p{L}\p{N}])(?:ALT[OA]|CR[IÍ]TIC[OA])(?![\p{L}\p{N}])/u.test(riesgo);
}

/** Los números de los criterios: todos, o en tramos («AC 3 a 9 y 12») si hace falta achicar. */
function criteriosEnPalabras(nums, enTramos) {
  if (!enTramos) return nums.length > 1 ? `${nums.slice(0, -1).join(', ')} y ${nums[nums.length - 1]}` : String(nums[0]);
  const tramos = [];
  for (const n of nums) {
    const ultimo = tramos[tramos.length - 1];
    if (ultimo && n === ultimo[1] + 1) ultimo[1] = n; else tramos.push([n, n]);
  }
  const dichos = tramos.flatMap(([a, b]) => (b - a >= 2 ? [`${a} a ${b}`] : a === b ? [String(a)] : [String(a), String(b)]));
  return dichos.length > 1 ? `${dichos.slice(0, -1).join(', ')} y ${dichos[dichos.length - 1]}` : dichos[0];
}

/** La primera oración del texto, sin su punto final. */
const primeraOracion = (s) => { const t = enUnRenglon(s); const m = /^(.+?[.!?])(\s|$)/.exec(t); return m ? sinPunto(m[1]) : t; };

/**
 * El cuadro de una firma: lo arma el guion, y el agente lo muestra tal cual. La pregunta dice, en este orden, lo que se
 * aprueba (`que`, con su verbo: no lleva «¿Aprobás» delante), la historia (`historia`: { id, titulo }; el título si
 * tiene hasta 80 letras) y la sesión por sus 8 primeras letras, los criterios, qué hace (`queHace`, hasta 2 renglones de
 * 140), cuántos archivos toca y de qué zonas (`archivos`, file-zones.js: las rutas no se muestran), dónde está lo
 * completo (`completoEnPalabras`; la ruta `completo`, en el detalle), qué pasa si sale mal, y al final la cita de la
 * sesión, que no reemplaza nada de lo anterior. `criterios`: los números de los criterios que se eximen o se marcan; van
 * todos, antes de «Qué hace», porque un número que no se ve no se aprobó. `nota`: por qué no se pudo leer la fuente; va
 * al final de «Qué hace». Ninguna ruta absoluta se ve: se dice por el nombre de su archivo, y entera en el detalle.
 *
 * El tope: la pregunta con su sello entra en `LARGO_EN_TELEFONO`, achicando en orden (el título al detalle, la cita a su
 * primera oración, «Qué hace» a un renglón, la revisión sin notas, los criterios en tramos, «Completo en» al detalle, la
 * cita al detalle con «Completo en» de vuelta, los dos al detalle, «Qué hace» al lugar que queda). «Completo en» se va
 * antes que la cita: su ruta ya está siempre en el detalle, y la cita es lo único que dice la sesión con sus palabras;
 * pero si la cita no entra igual, «Completo en» vuelve, para que la pregunta no pierda las dos piezas cuando hay lugar
 * para una. El sello lleva el id entero de la sesión (el que da Claude Code, de 36 letras; otros guiones lo comparan con
 * el de la sesión), así que con un id real la pregunta llega más larga que con uno corto. Si con todo eso no entra, salen
 * al detalle los archivos (nivel 9) y la revisión (nivel 10), «si sale mal» se acorta a lo mínimo (11), y en un cuadro
 * con opciones se acortan las opciones (12) y recién al final sale «Qué hace» (13). Lo que sale entero, la pregunta lo
 * nombra («En el detalle: los archivos, la revisión automática»). Lo que se aprueba, la sesión, los criterios, «si sale
 * mal» y el sello no se sacan; si igual no entra, `pasaElTope` lo dice y la pregunta se da entera (`renglonDelTope`).
 * El guardado ajeno y los cuadros del click del dueño se achican igual; lo que guarda el guardado ajeno, entero y tal
 * cual, lo escribe su fuente a un archivo.
 *
 * En castellano llano: lo que se ve no trae nombres de archivo, rutas ni códigos de regla (`sinNombresTecnicos`), ni el
 * comando de un renglón («el comando, en el detalle»). Dos cosas no pasan por ese filtro, porque son lo que se firma: lo
 * que se aprueba (`que`) y, con `todoQueHace`, «Qué hace»: la fuente lo da ya en palabras (a dónde empuja un guardado,
 * sobre qué actúa un comando), se ve tal cual y es lo último que se acorta (antes cede «si sale mal», que pasa entero al
 * detalle y lo dice). La única excepción al tope es la sentencia
 * contra producción (`FIRMAS_QUE_SE_VEN_ENTERAS`, con `todoQueHace`): se ve entera.
 *
 * `sello`: lo que ata la aprobación a esa firma, esa sesión y lo que se mostró (`huella`); `texto`: la pregunta sin el
 * sello, la que muestra la ventana de permiso; `detalle`: los renglones enteros de lo que no entró, que no son parte de
 * la pregunta ni del cuadro de opciones (`comando`, el pedido sin los valores que nombran archivos, va ahí). Con
 * `soloClick`, sólo lo aprueba un click en la sesión que trabaja, y el cuadro se muestra con sus `descripciones`. Con
 * `clickDelDueno`, lo aprueba sólo un click, también en la pestaña de la coordinadora, y lo que hace cada opción va en la
 * pregunta.
 */
function cuadroDe(datos) {
  // con `explica` (lo que la sesión que hizo el cambio declara: qué cambia, por qué y su riesgo, o null si no declaró nada)
  // el cuadro dice eso primero, y la sesión, los conteos, «Completo en» y el «si sale mal» de siempre van al detalle
  if (datos.explica !== undefined) return cuadroQueExplica(datos);
  return cuadroDeSiempre(datos);
}

/**
 * El cuadro de un cambio que su sesión explica (hoy, el cambio de control): «¿Lo que se aprueba?», «Qué cambia», «Por
 * qué» y «Riesgo», en castellano llano: el estado final que escribió la sesión, un renglón corto cada uno, sin nombres de
 * archivo ni códigos de regla (lo entero va al detalle, y las vueltas de antes, a su historial); sin explicación, lo dice en vez de rellenar. Al
 * final el sello, igual que en todos los cuadros: ata el click a la firma, la sesión y lo que se mostró (`huella`, que
 * lleva también el texto de la explicación). El resto (la sesión, lo que la fuente cuenta, dónde está lo completo, el
 * «si sale mal» genérico) va al detalle.
 */
function cuadroQueExplica({ firma, destino, que, explica, queHace = [], archivos = [], completo = null, siSaleMal, cita = null, huella, soloClick = false, clickDelDueno = false, descripciones = null, comando = null }) {
  const sello = `firma ${firma} · sesión ${destino} · código ${huella}`;
  const vista = (s) => sinRutas(enUnRenglon(s));
  const dichos = explica ? [['Qué cambia', explica.cambia], ['Por qué', explica.porque], ['Riesgo', explica.riesgo]] : [];
  // un renglón de la explicación en `n` letras, en castellano llano: sin nombres de archivo ni códigos de regla
  const corto = (valor, n) => (valor ? sinPunto(recortar(sinNombresTecnicos(vista(valor)), n)) : 'el cambio no lo dice');
  // la pregunta con lo que se aprueba en `q` letras y cada renglón en `n`; con `n` en 0, los tres van al detalle
  const armar = (q, n) => {
    const partes = [`¿${recortar(vista(que), q).replace(/^./, (c) => c.toUpperCase())}?`];
    if (explica) {
      // el estado final, en tres renglones cortos. Lo entero va al detalle, y las vueltas de antes, a su archivo (el
      // historial). Un riesgo ALTO no se esconde nunca, tampoco el de una vuelta de antes
      const alto = explica.altoAntes ? '; una vuelta anterior lo declaró ALTO' : '';
      // un riesgo de antes que no es bajo tampoco se esconde, aunque no diga «ALTO»: se dice cuál, corto (entero, en el
      // detalle) y cuántos más hay (ésos, en el historial). Va después del ALTO del riesgo final que el corte dejó afuera: uno no tapa al otro. Con
      // los tres renglones en el detalle queda el aviso, sin la cita
      const otros = explica.otrosRiesgosAntes > 1 ? explica.otrosRiesgosAntes : 1;
      const otro = (largo) => (!explica.otroRiesgoAntes ? '' : largo > 0
        ? `; una vuelta anterior declaró otro riesgo: «${sinPunto(hastaLaPalabra(sinNombresTecnicos(vista(explica.otroRiesgoAntes)), Math.min(LARGO_DE_RIESGO_ANTES, largo)))}»${otros > 1 ? `, y ${otros - 1} más en el historial` : ''}`
        : (otros > 1 ? `; ${otros} riesgos de vueltas anteriores, en el historial` : '; una vuelta anterior declaró otro riesgo, en el detalle'));
      if (n > 0) {
        for (const [rotulo, valor] of dichos) {
          const c = corto(valor, n);
          const altoAca = rotulo !== 'Riesgo' ? '' : alto || `${explica.alto && !esAlto(c) ? '; lo declara ALTO' : ''}${otro(n)}`;
          partes.push(`${rotulo}: ${c}${altoAca}.`);
        }
      } else partes.push(`Qué cambia, por qué y su riesgo: en el detalle${alto || `${explica.alto ? '; el riesgo es ALTO' : ''}${otro(0)}`}.`);
      // las explicaciones de las vueltas anteriores no se ven: la pregunta dice cuántas son (el archivo, en el detalle), y
      // cuántas son de commits con cambios, que explican otro cambio y no una redacción vieja
      if (explica.reemplazadas > 0) {
        partes.push(explica.conCambios > 0
          ? `Hay ${explica.reemplazadas} explicación(es) anterior(es) en el detalle (${explica.conCambios} de commits con cambios).`
          : `Hay ${explica.reemplazadas} explicación(es) anterior(es) en el detalle.`);
      }
    } else partes.push('El cambio no explica qué hace, por qué ni su riesgo: pedile a la sesión que lo escriba en sus commits (Cambia-control:, Por-que:, Riesgo:) antes de firmar.');
    if (clickDelDueno && !soloClick && Array.isArray(descripciones)) partes.push(`«${APRUEBA}»: ${sinPunto(vista(descripciones[0]))}. «${NIEGA}»: ${sinPunto(vista(descripciones[1]))}. Sólo vale tu click.`);
    return `${partes.join(' ')} (${sello})`;
  };
  // El tope es duro: una pregunta más larga puede cortarse antes de llegar a quien firma, y el click tiene que contestarla
  // letra por letra. Se achica en orden: cada renglón, de a 10 letras, hasta 60 (con menos no dice nada); lo que se
  // aprueba, hasta 80; y, si igual no entra, los tres renglones van al detalle y lo que se aprueba recupera el lugar que
  // queda. Lo que no se saca nunca: lo que se aprueba, un riesgo ALTO, que una vuelta anterior declaró otro riesgo,
  // cuántas vueltas anteriores hay, lo que hace cada
  // opción y el sello. Cada renglón acortado dice «(sigue en el detalle)», y el detalle lo trae entero. Sólo una firma
  // con el click del dueño cuyas opciones, solas, no entren podría pasar el tope (`pasaElTope`); hoy ninguna lo lleva
  let n = LARGO_DE_LINEA;
  let q = LARGO_DE_FRASE;
  while (explica && n > 60 && armar(q, n).length > LARGO_EN_TELEFONO) n -= 10;
  while (q > 80 && armar(q, n).length > LARGO_EN_TELEFONO) q -= 10;
  if (explica && armar(q, n).length > LARGO_EN_TELEFONO) {
    n = 0;
    while (q < LARGO_DE_FRASE && armar(q + 10, n).length <= LARGO_EN_TELEFONO) q += 10;
  }
  const pregunta = armar(q, n);
  const texto = pregunta.slice(0, pregunta.length - sello.length - 3);
  const detalle = [];
  // lo declarado se ve entero: si el cuadro lo acortó, le sacó un nombre o lo mandó al detalle, va también tal cual
  for (const [rotulo, valor] of dichos) if (valor && (n === 0 || corto(valor, n) !== sinPunto(enUnRenglon(valor)))) detalle.push(`${rotulo}: ${enUnRenglon(valor)}`);
  if (explica && explica.otroRiesgoAntes) detalle.push(`Riesgo de una vuelta anterior: ${enUnRenglon(explica.otroRiesgoAntes)}`);
  if (vista(que).length > q) detalle.push(`Lo que se aprueba: ${enUnRenglon(que)}`);
  // las explicaciones de las vueltas de antes: su archivo, o cuántas son si no se pudo escribir
  if (explica && explica.reemplazadas > 0) {
    detalle.push(explica.historial
      ? `Historial: ${explica.reemplazadas} explicación(es) de vueltas anteriores, en ${explica.historial}`
      : `Historial: ${explica.reemplazadas} explicación(es) de vueltas anteriores no se muestran (no pude escribir su archivo)`);
  }
  if (destino) detalle.push(`Sesión: ${destino}`);
  (queHace || []).map((l) => enUnRenglon(l)).filter(Boolean).forEach((l) => detalle.push(`Qué hace: ${l}`));
  const zonas = require('./file-zones.js').zonasDe(archivos);
  if (zonas) detalle.push(`Archivos: ${zonas}`);
  if (completo) detalle.push(`Completo en: ${enUnRenglon(completo)}`);
  if (siSaleMal) detalle.push(`Si sale mal: ${enUnRenglon(siSaleMal)}`);
  if (cita) detalle.push(`Cita: ${enUnRenglon(cita)}`);
  if (comando) detalle.push(`El comando: ${enUnRenglon(comando)}`);
  return { sello, texto, pregunta, opciones: [APRUEBA, NIEGA], detalle, largo: pregunta.length, tope: LARGO_EN_TELEFONO, pasaElTope: pregunta.length > LARGO_EN_TELEFONO,
    ...(soloClick ? { soloClick: true, descripciones } : {}), ...(clickDelDueno && !soloClick ? { clickDelDueno: true } : {}) };
}

/**
 * Las firmas cuyo «Qué hace» se ve entero y tal cual, aunque el cuadro pase el tope (con el aviso del tope): la única es la
 * sentencia contra producción, porque la sentencia entera es lo que se aprueba y corre en producción. Las demás se resumen.
 * Vale sólo si la fuente lo pide (`todoQueHace`).
 */
const FIRMAS_QUE_SE_VEN_ENTERAS = new Map([
  ['production-query', 'la sentencia entera es lo que se aprueba y corre en producción: el dueño la ve tal cual'],
]);

function cuadroDeSiempre({ firma, destino, que, historia = null, criterios = [], queHace = [], todoQueHace = false, nota = null, archivos = [], completo = null, completoEnPalabras = null, revision = null, siSaleMal, cita = null, huella, soloClick = false, clickDelDueno = false, descripciones = null, comando = null }) {
  const sello = `firma ${firma} · sesión ${destino} · código ${huella}`;
  // `todoQueHace`: la fuente da «Qué hace» ya en palabras, y es lo que se aprueba (a dónde empuja un guardado, sobre qué
  // actúa un comando): se ve tal cual, sin el filtro de nombres ni el de rutas (en un comando o en una carpeta, la ruta
  // es sobre qué actúa: acortarla mostraría otro comando), y es lo último que se acorta. La sentencia contra
  // producción, además, no se acorta nunca (FIRMAS_QUE_SE_VEN_ENTERAS)
  const talCual = Boolean(todoQueHace);
  const todoEntero = talCual && FIRMAS_QUE_SE_VEN_ENTERAS.has(firma);
  // en castellano llano: sin rutas, nombres de archivo ni códigos de regla
  const llano = (s) => sinNombresTecnicos(sinRutas(enUnRenglon(s)));
  const vista = (s) => (todoEntero ? String(s == null ? '' : s) : llano(s));
  const detalle = [];
  const alDetalle = (rotulo, entero, visto) => { if (entero && entero !== visto) detalle.push(`${rotulo}: ${entero}`); };
  const lineas = (queHace || []).map((l) => (todoEntero ? String(l == null ? '' : l) : enUnRenglon(l))).filter(Boolean);
  // un renglón de «Qué hace», como lo ve el dueño: tal cual si la fuente lo pide; si no, llano y sin el comando que
  // corre después de lo que cuenta, que va al detalle con el renglón entero (y el cuadro lo dice)
  const EL_COMANDO = /(?:^|[;,]\s*)el comando: .*$/iu;
  const renglon = (l) => {
    if (talCual) return enUnRenglon(l);
    const v = llano(l);
    if (!EL_COMANDO.test(v)) return v;
    const sin = enUnRenglon(v.replace(EL_COMANDO, ''));
    // un renglón que es sólo el comando se ve como está, sin filtros: taparlo dejaría la firma a ciegas, y acortarle
    // una ruta mostraría otro comando
    return sin ? `${sin} (el comando, en el detalle)` : enUnRenglon(l);
  };
  const seVeEntero = (l) => talCual || llano(l) === enUnRenglon(l);
  const nums = [...new Set((criterios || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  const notas = revision && revision.linea ? (revision.detalle || []).map((l) => enUnRenglon(String(l).replace(/^-\s*/, ''))).filter(Boolean) : [];
  const ses = String(destino == null ? '' : destino).slice(0, 8);
  // lo que se aprueba no pasa por el filtro de nombres: si nombra una dirección o un archivo, es eso lo que se firma
  const lo = recortar(todoEntero ? String(que == null ? '' : que) : sinRutas(enUnRenglon(que)), LARGO_DE_FRASE);
  const todo = enUnRenglon(completo);
  const zonas = require('./file-zones.js').zonasDe(archivos);
  // la zona del código nombra sus archivos entre paréntesis: en el cuadro, sólo la zona
  const zonasSinNombres = zonas ? zonas.replace(/\s*\([^)]*\)/g, '') : null;

  let siSaleMalAlDetalle = false;
  // una frase del cuadro, más corta en los niveles altos: entera hasta el 3, un renglón hasta el 9, lo mínimo en el último
  const corta = (nivel) => (nivel < 4 ? LARGO_DE_FRASE : nivel < 10 ? LARGO_DE_LINEA : MINIMO_QUE_HACE);
  const armar = (nivel, largoQueHace = LARGO_DE_LINEA) => {
    const partes = [`¿${lo.charAt(0).toUpperCase()}${lo.slice(1)}?`];
    // la sesión sobre la que se firma, siempre: la coordinadora puede pedir la firma para otra
    if (historia && historia.id) {
      const id = String(historia.id).slice(0, 40);
      const titulo = historia.titulo && nivel < 1 && enUnRenglon(historia.titulo).length <= LARGO_DEL_TITULO ? vista(historia.titulo) : null;
      partes.push(!historia.titulo ? `Historia ${id} (sin título en su archivo), sesión ${ses}.` : titulo ? `Historia ${id}, «${titulo}», sesión ${ses}.` : `Historia ${id}, sesión ${ses}.`);
    } else if (destino) partes.push(`Sesión ${ses}.`);
    // los criterios no dejan el cuadro (en una exención son lo que se aprueba): en tramos desde el nivel 5. Lo secundario
    // (los archivos, la revisión automática) deja el cuadro en los últimos niveles: va al detalle
    if (nums.length) partes.push(`Criterios: AC ${criteriosEnPalabras(nums, nivel >= 5)}.`);
    // lo que deja el cuadro entero en los últimos niveles: la pregunta lo nombra, y está en el detalle
    const afuera = [];
    // en un cuadro con opciones, «Qué hace» deja el cuadro en el último nivel, después de acortar las opciones; nunca si
    // la fuente lo da tal cual (es lo que se aprueba)
    const sinQueHace = clickDelDueno && !soloClick && nivel >= 13 && !talCual;
    if (lineas.length && sinQueHace) afuera.push('qué hace');
    if (lineas.length && !sinQueHace) {
      const cuantas = todoEntero ? lineas.length : nivel >= 3 ? 1 : LINEAS_QUE_HACE;
      const vistas = todoEntero ? lineas : lineas.slice(0, cuantas).map((l) => sinPunto(recortar(renglon(l), largoQueHace, { alMaximo: talCual })));
      const resto = lineas.length - vistas.length;
      const mas = resto ? ` · y ${resto} más en el detalle` : '';
      partes.push(`Qué hace: ${vistas.join(' · ')}${mas}${nota && nivel < 5 ? ` ${sinPunto(recortar(vista(nota), LARGO_DE_LINEA))}` : ''}.`);
    }
    if (nota && lineas.length && nivel >= 5) afuera.push('una nota');
    // cuántos archivos y de qué zonas, sin sus nombres (van al detalle)
    if (zonas && nivel < 9) partes.push(`Archivos: ${zonasSinNombres}.`); else if (zonas) afuera.push('los archivos');
    // dónde está lo completo, dicho en palabras (la ruta, en el detalle). Deja su lugar a la cita en el nivel 6; si la cita
    // tampoco entra (nivel 7), vuelve
    if (todo && completoEnPalabras && (nivel < 6 || nivel === 7)) partes.push(`Completo en: ${sinPunto(recortar(vista(completoEnPalabras), LARGO_DE_FRASE))}.`);
    // el resultado de la revisión automática del plan, con sus notas debajo
    if (revision && revision.linea && nivel < 10) {
      const debajo = nivel >= 4 ? [] : notas.slice(0, LINEAS_QUE_HACE).map((l) => sinPunto(recortar(vista(l), LARGO_DE_LINEA)));
      const masNotas = notas.length > debajo.length && debajo.length ? ` · y ${notas.length - debajo.length} más en el detalle` : '';
      partes.push(`Revisión automática: ${sinPunto(recortar(vista(revision.linea), corta(nivel)))}${debajo.length ? `: ${debajo.join(' · ')}${masNotas}` : ''}.`);
    } else if (revision && revision.linea) afuera.push('la revisión automática');
    if (afuera.length) partes.push(`En el detalle: ${afuera.join(', ')}.`);
    // «si sale mal» es de lo que el dueño tiene que leer: entero hasta el último nivel. Sólo cede entero (al detalle, y lo
    // dice) ante lo que se aprueba, cuando la fuente lo da tal cual y no entra: el destino de un guardado va antes que la
    // consecuencia de siempre de esa firma
    partes.push(siSaleMalAlDetalle ? 'Si sale mal: en el detalle.' : `Si sale mal: ${sinPunto(recortar(vista(siSaleMal), nivel < 10 ? LARGO_DE_FRASE : nivel < 11 ? LARGO_DE_LINEA : MINIMO_QUE_HACE))}.`);
    if (cita && nivel < 7) partes.push(`Cita de la sesión: «${recortar(nivel >= 2 ? primeraOracion(vista(cita)) : vista(cita), LARGO_DE_FRASE)}».`);
    // el click del dueño: lo que hace cada opción va en la pregunta, que la coordinadora muestra tal cual desde su lista
    if (clickDelDueno && !soloClick && Array.isArray(descripciones)) { const n = nivel >= 12 ? MINIMO_QUE_HACE : LARGO_DE_LINEA; partes.push(`«${APRUEBA}»: ${sinPunto(recortar(vista(descripciones[0]), n))}. «${NIEGA}»: ${sinPunto(recortar(vista(descripciones[1]), n))}. Sólo vale tu click.`); }
    return `${partes.join(' ')} (${sello})`;
  };

  // todos los cuadros se achican hasta el tope del teléfono; si igual no entra, `pasaElTope` lo dice
  let nivel = 0;
  // un renglón de «Qué hace»: hasta 140 letras; si la fuente lo da tal cual (es lo que se aprueba), todo lo que el tope
  // del cuadro deje
  const largoDeSiempre = talCual ? LARGO_EN_TELEFONO : LARGO_DE_LINEA;
  let largoQueHace = largoDeSiempre;
  const pasa = () => armar(nivel, largoQueHace).length > LARGO_EN_TELEFONO;
  // «Qué hace» toma el lugar que queda, sin bajar de 60 letras
  const acortarQueHace = () => { while (largoQueHace > MINIMO_QUE_HACE && pasa()) largoQueHace -= 5; };
  if (!todoEntero) {
    while (nivel < 8 && pasa()) nivel += 1;
    // con todo lo demás achicado, se acorta «Qué hace»; si la fuente lo da tal cual, recién después de los niveles 9 a 11
    if (nivel === 8 && !talCual) acortarQueHace();
    // si igual no entra, lo secundario deja el cuadro (niveles 9 y 10: va al detalle, y la pregunta lo nombra), «si sale
    // mal» se acorta a lo mínimo (11), y en un cuadro con opciones se acortan las opciones (12) y recién al final sale
    // «Qué hace» (13)
    while (nivel >= 8 && nivel < 11 && pasa()) nivel += 1;
    // lo que la fuente da tal cual es lo que se aprueba: antes de acortarlo, «si sale mal» va entero al detalle
    if (talCual && nivel === 11 && pasa()) siSaleMalAlDetalle = true;
    if (talCual) acortarQueHace();
    while (nivel >= 11 && nivel < 13 && pasa()) nivel += 1;
    // con el nivel elegido, «Qué hace» recupera el lugar que sobró (hasta su largo de siempre)
    const recuperar = () => { while (nivel > 8 && largoQueHace < largoDeSiempre && armar(nivel, largoQueHace + 5).length <= LARGO_EN_TELEFONO) largoQueHace += 5; };
    recuperar();
    // en un cuadro con opciones, si el primer renglón de «Qué hace» quedó cortado y acortando las opciones se ve entero,
    // se acortan: lo que se aprueba (el cupo de un arreglo, qué frenó) va antes que la explicación de cada opción, que
    // queda entera en el detalle. No con un renglón tal cual: ése ya tomó el lugar de «si sale mal», y lo que le falta es
    // su cola (el commit de un guardado), que pesa menos que las opciones
    const cortado = () => lineas.length > 0 && recortar(renglon(lineas[0]), largoQueHace, { alMaximo: talCual }) !== renglon(lineas[0]);
    if (nivel === 11 && !talCual && clickDelDueno && !soloClick && cortado()) {
      const antes = largoQueHace;
      nivel = 12;
      recuperar();
      if (cortado()) { nivel = 11; largoQueHace = antes; }
    }
  }
  const pregunta = armar(nivel, largoQueHace);
  const texto = pregunta.slice(0, pregunta.length - sello.length - 3);

  // el detalle: lo entero de lo que no se vio entero, sin la lista de archivos (se cuentan; la huella la ata a la firma)
  // `entero`: el texto se ve tal cual (ni cortado ni con una ruta cambiada por su nombre)
  const entero = (s) => enUnRenglon(vista(s)) === enUnRenglon(s) && texto.includes(sinPunto(enUnRenglon(s)));
  const vistasQueHace = lineas.slice(0, nivel >= 3 ? 1 : LINEAS_QUE_HACE);
  // el renglón se vio entero si no se cortó y el filtro no le cambió nada
  const enteroQueHace = (l) => seVeEntero(l) && texto.includes(sinPunto(enUnRenglon(l)));
  if (!todoEntero && (lineas.length > vistasQueHace.length || !lineas.every(enteroQueHace))) lineas.forEach((l) => detalle.push(`Qué hace: ${l}`));
  if (nota && !entero(nota)) detalle.push(`Nota: ${enUnRenglon(nota)}`);
  if (zonas && (zonas !== zonasSinNombres || nivel >= 9)) detalle.push(`Archivos: ${zonas}`);
  if (historia && historia.titulo && !texto.includes(`«${enUnRenglon(historia.titulo)}»`)) detalle.push(`Título: ${enUnRenglon(historia.titulo)}`);
  // sin la palabra «sesión»: el detalle va al lado de la pregunta, y un «aprobado» no puede leerlo como otra sesión
  if (cita && !entero(cita)) detalle.push(`Cita: ${enUnRenglon(cita)}`);
  if (revision && revision.linea && !entero(revision.linea)) detalle.push(`Revisión automática: ${enUnRenglon(revision.linea)}`);
  notas.forEach((l) => { if (!entero(l)) detalle.push(`Revisión: ${l}`); });
  if (!entero(siSaleMal)) detalle.push(`Si sale mal: ${enUnRenglon(siSaleMal)}`);
  if (clickDelDueno && !soloClick && Array.isArray(descripciones)) {
    [APRUEBA, NIEGA].forEach((op, k) => { if (!entero(descripciones[k])) detalle.push(`«${op}»: ${enUnRenglon(descripciones[k])}`); });
  }
  alDetalle('Lo que se aprueba', enUnRenglon(que), lo);
  if (todo) detalle.push(`Completo en: ${todo}`);
  // un comando de varios renglones, con cada salto a la vista (en un solo renglón se leería otro comando), y cada
  // carácter que no se ve (un blanco que no es un espacio, uno de control o de formato), por su código
  const aLaVista = (l) => l.replace(/[^\S ]|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`).replace(/ +/g, ' ').trim();
  if (comando) detalle.push(`El comando: ${String(comando).trim().split(/\r?\n/).map(aLaVista).filter(Boolean).join(' [renglón nuevo] ')}`);
  return { sello, texto, pregunta, opciones: [APRUEBA, NIEGA], detalle, largo: pregunta.length, tope: LARGO_EN_TELEFONO, pasaElTope: pregunta.length > LARGO_EN_TELEFONO,
    ...(soloClick ? { soloClick: true, descripciones } : {}), ...(clickDelDueno && !soloClick ? { clickDelDueno: true } : {}) };
}

/** El renglón aparte de un cuadro que no entra en el teléfono, o null si entra. No frena nada. */
function renglonDelTope(cuadro) {
  return cuadro && cuadro.pasaElTope ? `Este cuadro pasa el tope del teléfono (${cuadro.largo} de ${cuadro.tope} letras): leelo en la máquina si no se ve entero.` : null;
}

/** Lo que acompaña al cuadro para quien lo muestra: el detalle (aparte de la pregunta) y el renglón del tope. */
function notasDelCuadro(cuadro) {
  const lineas = [];
  if (cuadro && Array.isArray(cuadro.detalle) && cuadro.detalle.length) lineas.push(`${DETALLE_TITULO}`, ...cuadro.detalle.map((l) => `- ${l}`));
  const tope = renglonDelTope(cuadro);
  if (tope) lineas.push(tope);
  return lineas;
}
const DETALLE_TITULO = 'Detalle (no va en el cuadro; mostralo si la persona lo pide):';

/** El sello con que termina una pregunta de `cuadroDe` (« (firma … · código …)», sin contar espacios al final), o null. */
function selloAlFinal(pregunta) {
  const p = String(pregunta || '').trimEnd();
  const i = p.lastIndexOf(' (firma ');
  return i >= 0 && p.endsWith(')') ? p.slice(i + 2, -1) : null;
}

/**
 * ¿El mensaje del agente trae la pregunta que armó el guion (`pregunta`; sin ella, el sello) y no nombra otra sesión que la
 * destino? Para el «aprobado» escrito. El sello solo, pegado a otra pregunta, haría aprobar una cosa y firmar otra. Lo que
 * dice la pregunta no cuenta como sesión nombrada: su detalle copia el motivo del comando.
 */
function traeElSello(texto, { sello, destino, pregunta }) {
  const t = String(texto || '');
  const resto = pregunta ? t.split(pregunta).join(' ') : t;
  return !!sello && t.includes(pregunta || sello) && sesionesNombradas(resto).every((s) => s === String(destino).toLowerCase());
}

// --- quién lanzó el gancho ------------------------------------------------------------------------------------------

/**
 * ¿Al gancho lo lanzó la herramienta, sin la consola de un agente ni otra herramienta en el medio? `{ ok, herramienta }`
 * o `{ ok: false, motivo }`. Un agente que corre el gancho a mano lo lanza desde su consola; uno que abre otra sesión en
 * una pseudo-terminal tiene esa consola arriba de la herramienta nueva. Sin árbol, no anota. En Windows, entre el gancho
 * y la herramienta sólo puede haber el Node que relanza el mismo guion, o un Bash o un `cmd` que corre exactamente el
 * comando del gancho, `<node> "<guion>"` (`lanzaElGuion`): se reconoce por lo que corre y no por la ruta del Bash, que
 * cambia con la versión de la herramienta (una versión de la extensión lanzaba `Git\bin\bash.exe`; la siguiente,
 * `Git\usr\bin\bash.exe` directo). Lo que corre un agente cuelga de su consola, cuya línea es la envoltura de la
 * herramienta y no esa forma. Lo que este control no ve: un gancho que el mismo agente declara (en una skill, un
 * subagente o los ajustes), que la herramienta lanza con esa forma; eso lo cuida quien frena escribir esas declaraciones.
 * Cada resultado trae `cadena`: los nombres de los procesos, sin rutas ni argumentos, para decir qué no se reconoció.
 */
function lanzadoPorLaHerramienta({ arbol, pid = process.pid, casa, plataforma = process.platform, leerAncestros } = {}) {
  const w = ow();
  const enWindows = plataforma === 'win32';
  // en Windows alcanza con los padres del gancho: la lista entera tarda segundos, y varias a la vez vencían su plazo
  const a = arbol !== undefined || !enWindows ? w.arbolDeLaPlataforma(arbol, plataforma)
    : w.ancestrosDeLaPlataforma(pid, plataforma, leerAncestros ? { leer: leerAncestros } : {});
  if (!a) return { ok: false, motivo: 'no pude leer los procesos de la máquina', noLeida: true };
  const m = new Map(a.map((p) => [p.pid, p]));
  const consola = (p) => (enWindows ? w.esConsolaDeWindows(p) : w.desenvolver(p.comando, casa) !== null);
  const yo = m.get(pid);
  const guion = enWindows ? guionDe(yo) : null;
  // el Node que relanza el mismo guion: con la línea del gancho ilegible no hay guion con qué comparar, y no pasa ninguno
  const permitidoEnWindows = (p, debajo) => (guion !== null && esNode(p) && guionDe(p) === guion) || lanzaElGuion(p, guion, debajo);
  const cadena = cadenaDeNombres(m, pid);
  const no = (motivo, extra = {}) => ({ ok: false, motivo, cadena, ...extra });
  const aMano = (motivo) => no(motivo, { aMano: true });
  // antes de decir «no lo lanzó la herramienta», mira si más arriba, antes de la herramienta, hay una consola de agente:
  // un hijo de la consola (el que Git Bash arma para una redirección) no lleva su envoltura y cortaba la subida antes
  const conConsolaArriba = (desde) => {
    const vistas = new Set();
    for (let q = desde; q && !vistas.has(q.pid) && !w.esHerramienta(q); q = m.get(q.ppid)) {
      vistas.add(q.pid);
      if (consola(q)) return aMano('al gancho lo lanzó la consola de un agente');
    }
    return no('al gancho no lo lanzó la herramienta');
  };
  let p = yo;
  let debajo = yo;
  const vistos = new Set();
  while (p && !vistos.has(p.pid)) {
    vistos.add(p.pid);
    if (p.pid !== pid && w.esHerramienta(p)) break;
    if (p.pid !== pid && consola(p)) return aMano('al gancho lo lanzó la consola de un agente');
    if (p.pid !== pid && enWindows && !permitidoEnWindows(p, debajo)) return conConsolaArriba(p);
    // el Node más cercano por debajo: el que lanzó el shell (con dos niveles de Bash, el de arriba lo lanzó a través del otro)
    if (esNode(p)) debajo = p;
    p = m.get(p.ppid);
  }
  if (!p || !w.esHerramienta(p)) return conConsolaArriba(p);
  const tool = p;
  for (let q = m.get(tool.ppid); q && !vistos.has(q.pid); q = m.get(q.ppid)) {
    vistos.add(q.pid);
    // la sesión la abrió y la maneja otra herramienta o la consola de un agente: también es un intento
    if (consola(q) || (w.esHerramienta(q) && !w.esAnfitrionDeFondoDe(tool, q, m.get(tool.ppid)))) return no('la herramienta la lanzó otra herramienta o la consola de un agente', { aMano: true, otraHerramienta: true });
  }
  return { ok: true, herramienta: { pid: tool.pid, inicio: tool.inicio }, cadena };
}

/**
 * ¿Al gancho lo lanzó la herramienta? Por las marcas que Claude Code deja en el ambiente de sus ganchos, sin leer la
 * cadena de procesos: esa lectura tarda segundos en Windows, y una versión que cambia cómo se lanzan los ganchos deja
 * de reconocerla y el click de la persona se pierde. Al gancho le llegan `CLAUDECODE=1`, `CLAUDE_PID` (el proceso de la
 * herramienta) y `CLAUDE_PROJECT_DIR`; al comando de un agente, las dos primeras y no la tercera; fuera de la
 * herramienta, ninguna. Con las tres, no se leen los procesos.
 * Si falta alguna, se leen los procesos (`leerProcesos`) y `sinMarca` dice cuál faltó: así el comando de un agente
 * y una terminal común se reconocen como siempre, y una versión de Claude Code que deje de pasar una marca no hace
 * perder el click (quien llama lo anota). El resultado tiene la forma de `lanzadoPorLaHerramienta`; con las marcas,
 * `herramienta` no trae la hora de inicio (`owner-window.js` `mismaHerramienta`). Es un control contra errores, no contra
 * quien arma las marcas a propósito: un agente que exporta `CLAUDE_PROJECT_DIR` y corre el gancho con un evento
 * inventado no se ve, y una sesión que abre un agente (con `claude -p` o en una pseudo-terminal) se reconoce como la
 * herramienta. En `claude -p` no hay cuadro de opciones: ahí no se puede anotar un click.
 */
function lanzadoPorLaMarca({ env = process.env, casa, leerProcesos = lanzadoPorLaHerramienta } = {}) {
  const e = env || {};
  const pid = /^[1-9]\d*$/.test(String(e.CLAUDE_PID || '')) && Number.isSafeInteger(Number(e.CLAUDE_PID)) ? Number(e.CLAUDE_PID) : null;
  const falta = e.CLAUDECODE !== '1' ? 'CLAUDECODE' : !String(e.CLAUDE_PROJECT_DIR || '').trim() ? 'CLAUDE_PROJECT_DIR' : pid === null ? 'CLAUDE_PID' : null;
  if (!falta) return { ok: true, herramienta: { pid } };
  return { ...leerProcesos({ casa }), sinMarca: falta };
}

/** Los nombres de los procesos desde `pid` hacia arriba (hasta 6), sin rutas ni argumentos: `node.exe → bash.exe → claude.exe`. */
function cadenaDeNombres(m, pid) {
  const nombres = [];
  const vistos = new Set();
  for (let p = m.get(pid); p && !vistos.has(p.pid) && nombres.length < 6; p = m.get(p.ppid)) { vistos.add(p.pid); nombres.push(ow().nombreDelProceso(p)); }
  return nombres.join(' → ');
}

const programaDe = (p) => String((p && p.ejecutable) || '').split(/[\\/]/).pop().toLowerCase();
const esNode = (p) => programaDe(p) === 'node.exe';

/**
 * Una ruta de Windows para comparar: la clave de la regla común (`pathKey`: forma nativa, con «\\» y minúsculas). null si
 * no es absoluta, con su unidad o de red (una relativa no dice qué archivo es). La unidad de Git Bash (`/c/x` como
 * `c:\x`) sólo con `msys`: la entiende Bash, no `cmd` ni un programa de Windows, para quienes `/c/x` es otra carpeta.
 */
function rutaComparable(r, { msys = false } = {}) {
  const crudo = String(r || '');
  // `/c/x` (o `\c\x`) es la unidad sólo para Bash: sin `msys` no es una ruta absoluta de Windows, es `\c\x` de la
  // unidad actual
  if (!msys && /^[\\/](?![\\/])/.test(crudo)) return null;
  // el recurso administrativo de un equipo (`\\equipo\c$\…`, en cualquier escritura) no se compara: la forma nativa lo
  // leería como la unidad de esta máquina, y puede ser otro equipo. Una carpeta de red común (`\\servidor\casas\…`) sí
  if (rutas().remoteAsLocal(crudo)) return null;
  const t = rutas().pathKey(crudo, 'win32');
  return /^(?:[a-z]:\\|\\\\[^\\]+\\)/.test(t) ? t : null;
}

/** ¿Las dos rutas son el mismo archivo? Por el texto y, si no coincide, por el real (una puede pasar por un enlace). */
function mismaRuta(a, b) {
  if (rutaComparable(a) === null) return false;
  if (rutaComparable(b) !== null && rutas().samePath(a, b, 'win32')) return true;
  const real = (r) => { try { return rutaComparable(fs.realpathSync.native(String(r))); } catch (_) { return null; } };
  const ra = real(a);
  return ra !== null && ra === real(b);
}

/**
 * ¿El piso de Node y el guion son del mismo árbol del arnés? `<árbol>/scripts/lib/node-floor.js` y
 * `<árbol>/scripts/hooks/<guion>`. Por el texto y, si no coincide, por la carpeta real: al relanzar, el piso se nombra
 * con su ruta real y el guion con la escrita, que puede pasar por un enlace (`~/.tycon/harness`).
 */
function mismoArbol(pisoEscrito, guionEscrito, msys = false) {
  const piso = rutaComparable(pisoEscrito, { msys });
  const guion = rutaComparable(guionEscrito, { msys });
  if (!piso || !guion || !/\\scripts\\lib\\node-floor\.js$/.test(piso) || !/\\scripts\\hooks\\[^\\]+$/.test(guion)) return false;
  const raiz = (r) => r.replace(/\\scripts\\(?:lib|hooks)\\[^\\]+$/, '');
  if (raiz(piso) === raiz(guion)) return true;
  const real = (r) => { try { return rutaComparable(fs.realpathSync.native(String(r).replace(/[\\/]scripts[\\/](?:lib|hooks)[\\/][^\\/]+$/, ''))); } catch (_) { return null; } };
  const a = real(pisoEscrito);
  return a !== null && a === real(guionEscrito);
}

/**
 * El guion que corre la línea de un Node, ya partida en palabras (`[node, …]`), como ruta comparable; null si no tiene
 * una de las dos formas que escribe el instalador: `node "<guion>"`, o, sin el Node del arnés, con el piso de Node
 * delante, `node "<árbol>/scripts/lib/node-floor.js" [--gate] "<guion>"` (el piso, del mismo árbol que el guion). Nada
 * más: ni banderas de Node ni argumentos.
 */
function guionDeLaLinea(palabras, { msys = false } = {}) {
  if (!palabras || palabras.length < 2 || !/^node(\.exe)?$/i.test(String(palabras[0]).split(/[\\/]/).pop())) return null;
  let resto = palabras.slice(1);
  let piso = null;
  if (resto.length >= 2 && String(resto[0]).split(/[\\/]/).pop().toLowerCase() === 'node-floor.js') {
    piso = resto[0];
    resto = resto.slice(resto[1] === '--gate' ? 2 : 1);
  }
  if (resto.length !== 1 || !/\.(m?js|cjs)$/i.test(resto[0])) return null;
  const guion = rutaComparable(resto[0], { msys });
  if (!guion) return null;
  if (piso !== null && !mismoArbol(piso, resto[0], msys)) return null;
  return guion;
}

/** El guion que corre un proceso de Node (`guionDeLaLinea` sobre su línea); null si no se lee. */
const guionDe = (p) => (p ? guionDeLaLinea(ow().palabrasDeWindows(p.comando)) : null);

// las palabras del comando de un gancho dentro del texto de un shell, como las parte bash: cada una entre comillas o sin
// espacios ni comillas, separadas por espacios o tabuladores (ni saltos de línea ni otros espacios, ni comillas pegadas)
const PALABRA_DEL_COMANDO = /"[^"]*"|[^ \t"]+/g;
const FORMA_DEL_COMANDO = /^[ \t]*(?:"[^"]*"|[^ \t"]+)(?:[ \t]+(?:"[^"]*"|[^ \t"]+))*[ \t]*$/;
// lo que puede llevar una palabra sin comillas: letras (con tilde, ñ o marcas combinantes), números y los de una ruta.
// En Bash, sin `\`: Bash la saca de una palabra sin comillas (`C:\x` corre `C:x`, otro archivo)
const SIN_COMILLAS = { bash: /^[\p{L}\p{M}\p{N}_./:@+~-]+$/u, cmd: /^[\p{L}\p{M}\p{N}_./:\\@+~-]+$/u };
// lo que cada shell interpreta adentro de comillas dobles: Bash, `$`, `` ` `` y `"`; `cmd`, además, `%` y `!`. Lo demás
// (un apóstrofo, `&`, `#`, una coma) va literal: una casa `O'Brien` es una ruta como cualquiera
const ENTRE_COMILLAS_NO = { bash: /[$`"\r\n]/, cmd: /[$`"%!\r\n]/ };
// la línea de un `cmd` como la arma Node: `cmd.exe /d /s /c "<comando>"`, con las comillas del comando adentro sin
// escapar (`/s` saca sólo las de afuera)
const LINEA_DE_CMD = /^\s*(?:"[^"]*[\\/]cmd(?:\.exe)?"|(?:[^\s"]*[\\/])?cmd(?:\.exe)?)\s+\/d\s+\/s\s+\/c\s+"(.*)"\s*$/i;

/** El texto que corre un Bash con `-c` o un `cmd` con `/d /s /c`; null si `p` no es uno de esos con esa forma. */
function textoDelLanzador(p) {
  const programa = programaDe(p);
  if (programa === 'cmd.exe') {
    const m = LINEA_DE_CMD.exec(String(p.comando || ''));
    return m ? m[1] : null;
  }
  if (programa !== 'bash.exe') return null;
  const palabras = ow().palabrasDeWindows(p.comando);
  if (!palabras || palabras.length !== 3 || palabras[1] !== '-c') return null;
  return palabras[2];
}

/**
 * ¿`p` corre exactamente el comando del gancho? Es un Bash (`bash.exe`, de la carpeta que sea) con `-c`, o un `cmd` con
 * `/d /s /c`, y su único texto es el comando que escribe el instalador (`guionDeLaLinea`) para el mismo guion que corre el
 * gancho (`guion`), sin nada que un shell interprete (`SIN_COMILLAS`, `ENTRE_COMILLAS_NO`). Si el Node del texto va con su
 * ruta, es el programa del proceso que el shell lanzó (`debajo`). Ni otro programa (una PowerShell no dice qué corre), ni
 * otra forma (una variable delante, otro argumento) pasan. Lo que no alcanza a ver: un programa propio llamado `node.exe`
 * en un gancho que el agente declara; eso lo cuida quien frena escribir esas declaraciones.
 */
function lanzaElGuion(p, guion, debajo = null) {
  if (!guion || !p || ow().esConsolaVivaDeWindows(p)) return false;
  const texto = textoDelLanzador(p);
  if (texto === null || !FORMA_DEL_COMANDO.test(texto)) return false;
  const shell = programaDe(p) === 'cmd.exe' ? 'cmd' : 'bash';
  const crudas = texto.match(PALABRA_DEL_COMANDO) || [];
  const legibles = crudas.every((w) => (w.startsWith('"') ? !ENTRE_COMILLAS_NO[shell].test(w.slice(1, -1)) : SIN_COMILLAS[shell].test(w)));
  if (!legibles) return false;
  const delTexto = crudas.map((w) => w.replace(/^"([^"]*)"$/, '$1'));
  if (guionDeLaLinea(delTexto, { msys: shell === 'bash' }) !== guion) return false;
  const node = delTexto[0];
  // `cmd` busca un programa sin ruta primero en la carpeta de la sesión, donde cualquiera puede dejar un `node.cmd`: ahí
  // el Node va con su ruta. Bash lo busca sólo en el PATH
  if (!/[\\/]/.test(node)) return shell === 'bash';
  const lanzado = debajo && debajo.ejecutable;
  return Boolean(lanzado) && mismaRuta(/\.exe$/i.test(node) ? node : `${node}.exe`, lanzado);
}

// --- el registro ----------------------------------------------------------------------------------------------------

/** Anota una aprobación de `registro.sesion`. Tira si no puede escribir. */
function anotar(casa, registro) {
  if (!registro || !SESION.test(String(registro.sesion || ''))) throw new Error('la aprobación no dice de qué sesión es');
  const dir = carpeta(casa);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${registro.sesion}.jsonl`), `${JSON.stringify(registro)}\n`);
}

function leerSesion(casa, sesion) {
  let texto;
  try { texto = fs.readFileSync(path.join(carpeta(casa), `${sesion}.jsonl`), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new Error(`no pude leer las aprobaciones de la sesión ${sesion} (${e.code || e.message})`);
  }
  const fuera = [];
  for (const l of texto.split('\n')) {
    if (!l.trim()) continue;
    try { const r = JSON.parse(l); if (r && typeof r === 'object') fuera.push({ ...r, id: sha(l) }); } catch (_) { /* renglón a medias */ }
  }
  return fuera;
}

const usada = (casa, id) => fs.existsSync(path.join(carpeta(casa), 'usadas', id));

/**
 * Marca la aprobación como usada; `{ ok }` o `{ ok: false, motivo }` si ya la usó otra firma. La heredada de una sesión
 * anterior (`heredadaDe`, la que devuelve `buscar`) anota también de quién era (`de`).
 */
function consumir(casa, aprobacion, { ahora = Date.now(), firma, sesion } = {}) {
  const dir = path.join(carpeta(casa), 'usadas');
  const de = aprobacion && aprobacion.heredadaDe ? { de: aprobacion.heredadaDe } : {};
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, aprobacion.id), `${JSON.stringify({ ts: new Date(ahora).toISOString(), firma, sesion, ...de })}\n`, { flag: 'wx' });
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: e.code === 'EEXIST' ? 'esa aprobación ya la usó otra firma' : `no pude marcar la aprobación como usada (${e.code || e.message})` };
  }
}

/** Devuelve una aprobación recién marcada como usada, porque su pedido no se pudo escribir. Si tampoco se puede, queda usada y se pide de nuevo. */
function devolver(casa, aprobacion) {
  try { fs.unlinkSync(path.join(carpeta(casa), 'usadas', aprobacion.id)); } catch (_) { /* falla cerrado: una aprobación de menos */ }
}

// --- lo de Claude Code: la transcripción y los ganchos que escuchan el cuadro ------------------------------------------

/** La transcripción de la sesión: `~/.claude/projects/<carpeta>/<sesión>.jsonl`, de la casa de la cuenta. */
function transcripcionDe(casa, sesion) {
  if (!SESION.test(String(sesion || ''))) return null;
  const raiz = path.join(casa, '.claude', 'projects');
  let dirs;
  try { dirs = fs.readdirSync(raiz, { withFileTypes: true }); } catch (_) { return null; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const r = path.join(raiz, d.name, `${sesion}.jsonl`);
    if (fs.existsSync(r)) return r;
  }
  return null;
}

/**
 * Por qué no está la transcripción de `sesion` en la casa de la cuenta, cuando está en otra: la casa que ve este proceso
 * (HOME, o USERPROFILE en Windows; una casa de prueba) o la carpeta de `CLAUDE_CONFIG_DIR`. El click se comprueba sólo
 * en la casa de la cuenta, a propósito: una carpeta que pone el ambiente no confirma nada. Sólo explica la negativa: mira
 * si el archivo existe y nunca lo lee. La causa va primero, porque la nota que llega al sitio se corta a 200 caracteres.
 * null si no está en ninguna de las otras.
 */
function transcripcionEnOtraCasa(casa, sesion, { env = process.env, casaDelAmbiente = os.homedir() } = {}) {
  // la misma carpeta que lee `transcripcionDe`
  const propias = path.resolve(path.join(casa, '.claude', 'projects'));
  const donde = (dir) => `La conversación de la sesión ${sesion} está en ${dir}, no en ${casa}`;
  const otras = [];
  if (casaDelAmbiente) {
    otras.push({ raiz: path.join(carpetaClaude(casaDelAmbiente), 'projects'),
      motivo: `la sesión corre con otra casa (HOME o USERPROFILE cambiados) y el click sólo se comprueba en la de la cuenta: abrí la sesión con la casa de la cuenta. ${donde(casaDelAmbiente)}` });
  }
  const config = env.CLAUDE_CONFIG_DIR === undefined ? '' : String(env.CLAUDE_CONFIG_DIR);
  // una relativa no se resuelve contra ninguna carpeta: no se adivina
  if (config && path.isAbsolute(config)) {
    otras.push({ raiz: path.join(config, 'projects'),
      motivo: `la sesión guarda su conversación en CLAUDE_CONFIG_DIR y el click sólo se comprueba en la casa de la cuenta: para firmar con un click, abrí la sesión sin esa variable. ${donde(config)}` });
  }
  for (const o of otras) {
    if (path.resolve(o.raiz) === propias) continue;
    if (enRaiz(o.raiz, sesion)) return o.motivo;
  }
  return null;
}

/** ¿Está `<raiz>/<carpeta>/<sesión>.jsonl`? */
function enRaiz(raiz, sesion) {
  if (!SESION.test(String(sesion || ''))) return false;
  let dirs;
  try { dirs = fs.readdirSync(raiz, { withFileTypes: true }); } catch (_) { return false; }
  return dirs.some((d) => d.isDirectory() && fs.existsSync(path.join(raiz, d.name, `${sesion}.jsonl`)));
}

/**
 * Los renglones de la transcripción, de a trozos (una de más de 512 MB no entra en un texto). Con `filtro`, sólo los que
 * lo traen; con `tope`, una que pasa del tope no se lee (`code: 'ETOPE'`).
 */
const renglones = (ruta, opciones) => lector().leerRenglones(ruta, opciones);
/**
 * Desde el final: lo que confirma una aprobación suele estar cerca del final de la conversación. `leidas` es de una
 * búsqueda: la segunda vez que pide la misma conversación, se lee entera y queda guardada. Los «aprobado» sin usar no
 * vencen, y uno por uno volvían a leer cientos de MB. Cada uno mira lo mismo que vería leyendo el archivo.
 */
function desdeElFinal(ruta, { leidas = null, ...opciones }) {
  if (!leidas || !leidas.has(ruta)) {
    if (leidas) leidas.set(ruta, null);
    return lector().leerDesdeElFinal(ruta, opciones);
  }
  if (!leidas.get(ruta)) leidas.set(ruta, renglones(ruta, { tope: opciones.tope }).reverse());
  const juntados = [];
  for (const r of leidas.get(ruta)) {
    juntados.push(r);
    if (opciones.hasta(juntados, r && typeof r.timestamp === 'string' ? Date.parse(r.timestamp) : NaN)) break;
  }
  return juntados.reverse();
}

const bloques = (r) => (r && r.message && Array.isArray(r.message.content) ? r.message.content : []);
const textoDe = (r) => {
  const c = r && r.message && r.message.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c) || c.some((b) => b && b.type === 'tool_result')) return null;
  return c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
};
const cerca = (r, ts) => { const t = Date.parse(r && r.timestamp); const u = Date.parse(ts); return Number.isFinite(t) && Number.isFinite(u) && Math.abs(t - u) <= MARGEN_MS; };

// el renglón que un proceso de terminal escribe en la transcripción al encender el control remoto
const CONTROL_REMOTO = 'bridge_status';

/**
 * ¿El proceso `pid` de la sesión `sesion` tiene ahora el control remoto encendido? Claude Code lo anota en el registro de
 * sesión del proceso (`sessions/<pid>.json`, `bridgeSessionId`), en la terminal y en la extensión; la
 * transcripción no sirve para esto: la extensión no escribe `bridge_status`, y el de un proceso anterior no dice nada del
 * actual. Sin el campo es `false`, salvo que haya un `bridge_status` posterior a su arranque: se apagó, el campo cambió
 * de nombre o lo escribió otra copia de la sesión, y la transcripción no dice cuál (`null`: se avisa de más, nunca de
 * menos). También es `null` un registro ilegible o una transcripción que no se lee. `undefined`: no hay dato, porque el proceso no tiene registro o es de otra sesión (otra herramienta, un pid
 * reusado). Dice que el control remoto estaba encendido, no desde qué aparato se contestó.
 */
function controlRemotoDelProceso(casa, pid, sesion) {
  if (!Number.isInteger(pid)) return undefined;
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(carpetaClaude(casa), 'sessions', `${pid}.json`), 'utf8')); } catch (e) {
    return e.code === 'ENOENT' ? undefined : null;
  }
  if (!s || s.sessionId !== sesion) return undefined;
  if (typeof s.bridgeSessionId === 'string' && s.bridgeSessionId) return true;
  const ruta = transcripcionDe(casa, sesion);
  if (!ruta) return false;
  try {
    return renglones(ruta, { filtro: CONTROL_REMOTO }).some((r) => r && r.type === 'system' && r.subtype === CONTROL_REMOTO && Date.parse(r.timestamp) >= s.startedAt) ? null : false;
  } catch (_) { return null; }
}

/**
 * El mensaje en la transcripción, tipeado por la persona a la hora del registro, después de un mensaje del agente que
 * trae el sello de la firma: `{ ok }` o `{ ok: false, motivo }`.
 */
function mensajeEnLaTranscripcion(ruta, a, { sello, destino, pregunta, leidas } = {}) {
  let rs;
  const t = String(a.texto || '').trim();
  // el «aprobado» necesita los renglones en orden: no se filtra, y una transcripción que pasa del tope no se lee. Desde
  // el final, hasta pasar la hora del registro con el «aprobado» ya juntado (un renglón de hora vieja antes de llegar a
  // él no corta: sin «aprobado», se lee todo) y, de ahí para atrás, hasta el primer texto del agente o el
  // mensaje anterior de la persona: es donde termina lo que se mira antes del «aprobado»
  const limite = Date.parse(a.ts) - MARGEN_MS;
  const esElAprobado = (x) => x && x.type === 'user' && String(textoDe(x) || '').trim() === t && cerca(x, a.ts);
  // `visto` se lleva de a un renglón: mirar de nuevo todos los juntados en cada uno crece al cuadrado cuando no está
  let visto = false;
  let pasado = false;
  const hasta = (juntados, hora) => {
    const x = juntados[juntados.length - 1];
    if (!pasado) {
      visto = visto || esElAprobado(x);
      if (!(hora < limite) || !visto) return false;
      pasado = true;
    }
    return Boolean(x && ((x.type === 'user' && x.origin && x.origin.kind === 'human' && textoDe(x) !== null) || (x.type === 'assistant' && textoDe(x))));
  };
  try { rs = desdeElFinal(ruta, { tope: true, hasta, leidas }); } catch (e) {
    if (e.code === 'ETOPE') return { ok: false, motivo: `la transcripción de esta pestaña pasa de ${lector().tamanoDelTope()}: un «aprobado» escrito no se puede confirmar; aprobá con el click del cuadro`, noLeida: true };
    return { ok: false, motivo: `no pude leer la transcripción (${e.code || e.message})`, noLeida: true };
  }
  // el renglón más cercano a la hora del registro: dos «aprobado» seguidos no se validan contra el mismo
  let i = -1;
  let distancia = Infinity;
  rs.forEach((x, k) => {
    if (!x || x.type !== 'user' || String(textoDe(x) || '').trim() !== t || !cerca(x, a.ts)) return;
    const d = Math.abs(Date.parse(x.timestamp) - Date.parse(a.ts));
    if (d < distancia) { distancia = d; i = k; }
  });
  if (i < 0) return { ok: false, motivo: 'el mensaje no está en la transcripción de la sesión a esa hora' };
  const r = rs[i];
  if (r.isMeta === true || !r.origin || r.origin.kind !== 'human' || !turnoDeLaPersona(r)) return { ok: false, motivo: 'el mensaje no lo escribió una persona (lo mandó otra sesión o un programa)' };
  if (!(TIPEADO[r.entrypoint] || []).includes(r.promptSource)) {
    // bajo claude -p no hay quien apruebe escribiendo: el motivo dice dónde se aprueba
    const donde = r.entrypoint === CLAUDE_P ? ': bajo claude -p un mensaje escrito no vale como aprobación: aprobá en una sesión con ventana (la terminal o la extensión) o con el cuadro de la coordinadora' : '';
    return { ok: false, motivo: `el mensaje no lo tipeó una persona: llegó por ${una(r.entrypoint, 40)} · ${una(r.promptSource, 40)}${donde}` };
  }
  // lo que el agente dijo después del mensaje anterior de la persona: una pregunta se contesta una sola vez
  let antes = null;
  for (let k = i - 1; k >= 0 && antes === null; k--) {
    if (rs[k] && rs[k].type === 'user' && rs[k].origin && rs[k].origin.kind === 'human' && textoDe(rs[k]) !== null) break;
    if (rs[k] && rs[k].type === 'assistant' && textoDe(rs[k])) antes = textoDe(rs[k]);
  }
  if (!traeElSello(antes, { sello, destino, pregunta })) {
    // con el sello y sin la pregunta entera, la persona no vio qué aprueba: se dice eso, no que falta el sello
    if (pregunta && sello && String(antes || '').includes(sello) && !String(antes).includes(pregunta)) {
      return { ok: false, motivo: `lo último que dijo el agente antes del «aprobado» no trae la pregunta entera, sólo su sello: mostrale la pregunta tal cual la armó el freno; ${PREGUNTA_CAMBIADA}` };
    }
    return { ok: false, motivo: `lo último que dijo el agente antes del «aprobado» no trae «${sello}», o nombra otra sesión` };
  }
  return { ok: true };
}

/**
 * El texto de los bloques que escribió la persona, o null: sin los que la herramienta marca con otro autor
 * (`textAuthors`: `app` lo que agrega la extensión, `other` los bloques del editor, `pressed` lo que puso un botón; el
 * `block` cuenta todos los bloques del contenido). Un bloque marcado sale entero. Con un resultado de herramienta, o con
 * `textAuthors` que no se entiende, es null: ante la duda, no es de la persona.
 */
function textoPropio(contenido, autores) {
  const bloques = typeof contenido === 'string' ? [{ type: 'text', text: contenido }] : Array.isArray(contenido) ? contenido : null;
  if (!bloques || bloques.some((b) => b && b.type === 'tool_result')) return null;
  if (autores !== undefined && !Array.isArray(autores)) return null;
  const ajenos = new Set();
  for (const x of autores || []) {
    if (!x || !Number.isInteger(x.block)) return null;
    ajenos.add(x.block);
  }
  return bloques.filter((b, i) => b && b.type === 'text' && typeof b.text === 'string' && !ajenos.has(i)).map((b) => b.text).join('\n');
}

/**
 * Lo que escribió la persona en un renglón de la transcripción, o null. Dos formas: el renglón `user` tipeado (origen
 * humano, `TIPEADO`), y lo que escribe mientras la sesión trabaja, que la extensión no anota como renglón `user` sino como
 * un adjunto `queued_command` con origen humano, `humanTurn` y `commandMode: prompt` (medido en Claude Code 2.1.352,
 * T-1835). Nunca cuenta: un mensaje de otra sesión (origen `peer`), un aviso
 * (`task-notification`), uno envuelto (un canal, un aviso del sistema), un resultado de herramienta, uno de un subagente,
 * uno de `claude -p` (`sdk-cli`), ni un bloque que la herramienta marca con otro autor. Con `avisoDeLaApp` (sólo la
 * marca de ausente), el aviso que la app de escritorio pone adelante del mensaje sale y se mira lo demás (`sinAvisoDeLaApp`).
 */
function dichoPorLaPersona(r, { avisoDeLaApp = false } = {}) {
  if (!r || typeof r !== 'object' || r.isSidechain === true || r.isMeta === true || !Object.hasOwn(TIPEADO, String(r.entrypoint))) return null;
  // un turno que la conversación anota como no humano (programado, de otra sesión, del despertador) no es de la persona
  // aunque traiga el origen humano
  if (!turnoDeLaPersona(r)) return null;
  let texto = null;
  if (r.type === 'user') {
    if (!r.origin || r.origin.kind !== 'human' || !TIPEADO[r.entrypoint].includes(r.promptSource)) return null;
    const b = avisoDeLaApp ? sinAvisoDeLaApp(r, r.message && r.message.content, r.textAuthors) : { contenido: r.message && r.message.content, autores: r.textAuthors };
    texto = textoPropio(b.contenido, b.autores);
  } else if (r.type === 'attachment') {
    const a = r.attachment;
    if (!a || a.type !== 'queued_command' || a.commandMode !== 'prompt' || a.humanTurn !== true || a.isMeta === true || !a.origin || a.origin.kind !== 'human') return null;
    const b = avisoDeLaApp ? sinAvisoDeLaApp(r, a.prompt, a.textAuthors) : { contenido: a.prompt, autores: a.textAuthors };
    texto = textoPropio(b.contenido, b.autores);
  }
  return texto === null || ENVUELTO.test(texto) ? null : texto;
}

/**
 * La respuesta que la persona escribió en otra pestaña con la sesión trabajando, para la entrega de respuestas de
 * coordination.js: `{ sha, typed, said }` de un adjunto `queued_command` con texto, o null. `typed` sólo si
 * `dichoPorLaPersona` lo da por suyo entero: otra sesión, un aviso o un bloque de otro autor no se entregan.
 */
function respuestaEncolada(r) {
  const a = r && r.type === 'attachment' && r.isSidechain !== true && r.attachment && r.attachment.type === 'queued_command' ? r.attachment : null;
  const p = a ? a.prompt : null;
  const said = (typeof p === 'string' ? p : Array.isArray(p) ? p.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : '').trim();
  return said ? { sha: sha(said), typed: String(dichoPorLaPersona(r) || '').trim() === said, said } : null;
}

// lo que dice la marca de ausente cuando no hay mensajes de la persona que leer (Codex, `claude -p`, una transcripción
// rota): se pierde el atajo de la marca, no la autonomía
const SIN_MENSAJES_DE_LA_PERSONA = 'no pude leer los mensajes de la persona: el dueño cuenta como ausente por los minutos sin respuesta';
const FRASE_RECIENTE_MS = 30 * 60 * 1000;

/**
 * ¿`frase` está en un mensaje tipeado por la persona en la transcripción de `sesion`, en los últimos 30 minutos antes de
 * `ahora`? El mismo criterio que el «aprobado» escrito: origen humano y tipeado (`TIPEADO`), nunca un mensaje envuelto
 * (otra sesión, un canal, un aviso) ni uno de un programa; en la app de escritorio, sin el aviso que la app pone
 * adelante (`sinAvisoDeLaApp`), que no es de la persona. La frase son al menos dos palabras seguidas del mensaje,
 * enteras, sin distinguir mayúsculas, espacios ni la forma de las tildes: una letra o una palabra suelta de cualquier
 * mensaje no pone la marca. `{ ok }`, o `{ ok: false, motivo, sinTranscripcion? }`.
 */
function fraseTipeadaReciente({ casa = os.homedir(), sesion, frase, ahora = Date.now() } = {}) {
  const palabras = (s) => String(s || '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const buscada = palabras(frase);
  if (buscada.length < 2) return { ok: false, motivo: `la frase tiene que citar al menos dos palabras seguidas del mensaje del dueño (vino «${String(frase || '').slice(0, 80)}»)` };
  const ruta = transcripcionDe(casa, sesion);
  if (!ruta) return { ok: false, motivo: SIN_MENSAJES_DE_LA_PERSONA, sinTranscripcion: true };
  let rs;
  try { rs = renglones(ruta, { tope: true }); } catch (_) { return { ok: false, motivo: SIN_MENSAJES_DE_LA_PERSONA, sinTranscripcion: true }; }
  // el lector salta los renglones que no son JSON (uno a medio escribir no tapa a los demás): un archivo sin ningún
  // registro de la transcripción es uno roto, no una conversación vacía
  if (!rs.some((r) => r && typeof r === 'object' && typeof r.type === 'string')) return { ok: false, motivo: SIN_MENSAJES_DE_LA_PERSONA, sinTranscripcion: true };
  // la frase, palabra por palabra, dentro de las palabras del mensaje: «me voy» está en «me voy, seguí», «e» no
  const contiene = (texto) => {
    const p = palabras(texto);
    for (let i = 0; i + buscada.length <= p.length; i++) if (buscada.every((w, k) => p[i + k] === w)) return true;
    return false;
  };
  // el encargo de una sesión de fondo queda anotado como un mensaje tipeado, aunque lo haya escrito quien la abrió: no es
  // una frase de la persona (la misma regla que signature-list.js `esDeLaPersona`)
  // una sesión de fondo; el encargo es su primer renglón de origen humano, aunque su texto no se pueda leer como de la persona
  const primero = rs.find((r) => r && r.type === 'user' && r.isMeta !== true && r.isSidechain !== true && r.origin && r.origin.kind === 'human');
  const deFondo = Boolean(primero) && (primero.sessionKind === 'bg' || primero.sessionKind === 'background');
  const encargo = deFondo ? textoDe(primero) : null;
  // en la app de escritorio, el aviso que la app pone adelante no es de la persona: la frase se busca en lo que sigue
  const tipeada = rs.some((r) => {
    const texto = dichoPorLaPersona(r, { avisoDeLaApp: true });
    if (texto === null || (deFondo && (r === primero || (encargo !== null && texto.trim() === String(encargo).trim())))) return false;
    const t = Date.parse(r.timestamp);
    return Number.isFinite(t) && t <= ahora + MARGEN_MS && ahora - t <= FRASE_RECIENTE_MS && contiene(texto);
  });
  return tipeada ? { ok: true }
    : { ok: false, motivo: `«${String(frase).slice(0, 80)}» no está en un mensaje tipeado por la persona en esta sesión en los últimos 30 minutos (un mensaje de otra sesión, de un canal o de un programa no cuenta)` };
}

function pistaDeVersion(renglon) {
  // el click ya se negó: esto sólo agrega qué actualizar, y si no se puede cargar la negativa queda igual
  try { return require('./claude-versions.js').clickHint(renglon); } catch (_) { return ''; }
}

/**
 * Dónde difiere la pregunta que armó el guion de la que contestó la persona: un renglón en `hook-errors.log` con el sello
 * (la firma y la sesión destino), la sesión del click, la huella y el largo de cada una, y desde el primer carácter
 * distinto hasta 40 de cada una. Sin la casa, o si no se puede escribir, no anota: la negativa es la misma.
 */
function anotarPreguntaDistinta({ casa, sello, sesion, esperada, recibida }) {
  if (!casa) return;
  try {
    const e = String(esperada || '');
    const r = String(recibida || '');
    let i = 0;
    while (i < e.length && i < r.length && e[i] === r[i]) i++;
    const huella = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
    fs.mkdirSync(stateDir(casa), { recursive: true });
    fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date().toISOString()}] owner-approvals: la pregunta del cuadro no es la del guion · ${una(sello, 200)} · click de ${una(sesion, 80)} · huellas ${huella(e)}/${huella(r)} (guion/cuadro) · largos ${e.length}/${r.length} · primer carácter distinto: ${i} · guion ${JSON.stringify(e.slice(i, i + 40))} · cuadro ${JSON.stringify(r.slice(i, i + 40))}\n\n`);
  } catch (_) { /* sin registro: la negativa es la misma */ }
}

/**
 * ¿El sello propio de la pregunta clickeada es de la firma y la sesión de `sello` (con cualquier código)? El propio es el
 * último que trae: otro cuadro puede citar este sello en el medio (la cita de un criterio, un pedido) y termina con el
 * suyo. Un pedido de permiso lleva su sello antes del pedido: ése nunca es de esta firma. Se compara sin tildes, sin
 * mayúsculas y con los espacios juntados: un cuadro de esta firma retocado a mano (un punto al final, comillas, «Sesion»,
 * un salto de renglón) la sigue nombrando. Sin sello, no.
 */
function nombraLaMismaFirmaYSesion(pregunta, sello) {
  const plano = (s) => String(s || '').normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ').toLowerCase();
  const SELLOS = /\b(firma|permiso) ([\w:.-]+) · sesion ([\w-]+) · codigo /g;
  const suyos = [...plano(pregunta).matchAll(SELLOS)];
  const esta = [...plano(sello).matchAll(SELLOS)][0];
  if (!esta || !suyos.length || suyos.some((m) => m[1] === 'permiso')) return false;
  const propio = suyos[suyos.length - 1];
  return propio[1] === esta[1] && propio[2] === esta[2] && propio[3] === esta[3];
}

/**
 * La negativa de un click que contestó otra pregunta, o null si contestó `pregunta`. Lo dice el registro, sin abrir la
 * conversación: un click sin usar no vence, y cada firma mira todos los de la pestaña.
 */
function deOtraPregunta(a, { pregunta, sello, casa }) {
  if (pregunta && a.pregunta === pregunta) return null;
  // el renglón, sólo para un click a esta misma firma y sesión: uno a otra firma, o sin sello, no dice nada de ésta
  if (nombraLaMismaFirmaYSesion(a.pregunta, sello)) anotarPreguntaDistinta({ casa, sello, sesion: a.sesion, esperada: pregunta, recibida: a.pregunta });
  // con el mismo sello, la firma y lo que se firma son los mismos: lo que cambió es el texto
  const mismoSello = !!pregunta && !!selloAlFinal(pregunta) && selloAlFinal(a.pregunta) === selloAlFinal(pregunta);
  return { ok: false, motivo: mismoSello ? PREGUNTA_CAMBIADA : 'la pregunta del cuadro no es la que armó el guion para esta firma: el click fue a otra pregunta' };
}

/**
 * El cuadro en la transcripción: la pregunta es la que armó el guion, la respuesta es la del registro, a esa hora, y no la
 * dio un gancho. `{ ok }` o `{ ok: false, motivo }`.
 */
function clickEnLaTranscripcion(ruta, a, { pregunta, opciones, descripciones, sello, casa } = {}) {
  if (!a.tool_use_id) return { ok: false, motivo: 'el click no dice qué cuadro contestó' };
  let rs;
  // sólo los renglones que nombran ese cuadro, desde el final: se corta en el cuadro, que va antes que su respuesta, una
  // vez juntada la respuesta (un cuadro repetido después no corta antes); el resto no se convierte en objetos
  const esElCuadro = (r) => r && r.type === 'assistant' && bloques(r).some((b) => b && b.type === 'tool_use' && b.id === a.tool_use_id && b.name === CUADRO);
  // la respuesta es el renglón de la persona, con su hora: algunas versiones de Claude Code escriben antes una copia sin
  // hora del pedido al modelo que repite el tool_result, y ésa no dice cuándo se contestó
  const esLaRespuesta = (r) => r && r.type === 'user' && r.timestamp && bloques(r).some((b) => b && b.type === 'tool_result' && b.tool_use_id === a.tool_use_id);
  try { rs = desdeElFinal(ruta, { filtro: a.tool_use_id, hasta: (juntados) => esElCuadro(juntados[juntados.length - 1]) && juntados.some(esLaRespuesta) }); } catch (e) {
    return { ok: false, motivo: `no pude leer la transcripción (${e.code || e.message})`, noLeida: true };
  }
  const llamado = rs.some(esElCuadro);
  if (!llamado) return { ok: false, motivo: 'el cuadro no está en la transcripción de la sesión' };
  const r = rs.find(esLaRespuesta);
  if (!r) return { ok: false, motivo: 'la respuesta del cuadro no está en la transcripción' };
  if (!cerca(r, a.ts)) return { ok: false, motivo: 'la respuesta del cuadro no es de la hora del registro' };
  const d = r.permissionDecision || (r.toolUseResult && r.toolUseResult.permissionDecision);
  // sin ese dato no se sabe si lo contestó un gancho, y uno ajeno se puede sacar antes de que se mire la configuración
  if (!d) return { ok: false, motivo: `la transcripción no dice quién contestó el cuadro${pistaDeVersion(r)}` };
  if (d.source === 'hook' || d.reasonType === 'hook') return { ok: false, motivo: 'el cuadro lo contestó un gancho, no la persona' };
  if (d.decision && d.decision !== 'accept') return { ok: false, motivo: 'el cuadro no se aceptó' };
  // sólo la respuesta a la pregunta del registro: en un cuadro con varias firmas, las otras son de otras firmas
  const dijo = respuestaDelCuadro(r.toolUseResult, { pregunta: a.pregunta });
  if (!dijo.ok) return { ok: false, motivo: `en la transcripción, ${dijo.motivo}` };
  if (dijo.pregunta !== a.pregunta || dijo.respuesta !== a.respuesta) return { ok: false, motivo: 'la respuesta del cuadro en la transcripción no es la del registro' };
  // la del registro ya es la de la conversación: falta que sea la de esta firma
  const negada = deOtraPregunta(a, { pregunta, sello, casa });
  if (negada) return negada;
  // con dos opciones que aprueban, la persona no tendría cómo decir que no
  const mostrada = ((r.toolUseResult && r.toolUseResult.questions) || []).find((q) => q && q.question === pregunta);
  const etiquetas = mostrada && Array.isArray(mostrada.options) ? mostrada.options.map((o) => o && o.label) : null;
  if (!opciones || JSON.stringify(etiquetas) !== JSON.stringify(opciones)) return { ok: false, motivo: OPCIONES_CAMBIADAS };
  if (descripciones && JSON.stringify(mostrada.options.map((o) => o && o.description)) !== JSON.stringify(descripciones)) return { ok: false, motivo: 'las descripciones del cuadro no son las que armó el guion: mostralas tal cual' };
  return { ok: true };
}

/** La carpeta de la configuración administrada de Claude Code. */
function carpetaAdministrada(plataforma = process.platform) {
  if (plataforma === 'darwin') return '/Library/Application Support/ClaudeCode';
  return plataforma === 'win32' ? 'C:\\Program Files\\ClaudeCode' : '/etc/claude-code';
}

/**
 * Las capas de configuración de Claude Code que pueden traer ganchos, para la carpeta `cwd`: las de la cuenta y del
 * proyecto, la administrada y su carpeta `managed-settings.d/` (sus `.json`; las copias con otro final no se cargan).
 */
function capas({ casa = os.homedir(), cwd, plataforma = process.platform, administrada = carpetaAdministrada(plataforma) } = {}) {
  const fuera = [path.join(casa, '.claude', 'settings.json'), path.join(casa, '.claude', 'settings.local.json')];
  if (cwd) fuera.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  fuera.push(path.join(administrada, 'managed-settings.json'));
  const d = path.join(administrada, 'managed-settings.d');
  try { for (const f of fs.readdirSync(d)) if (f.endsWith('.json')) fuera.push(path.join(d, f)); } catch (e) { if (e.code !== 'ENOENT') fuera.push(d); }
  return fuera;
}

/** Las carpetas que hay adentro de una raíz, siguiendo los enlaces (una skill instalada suele ser un enlace). */
function subcarpetas(d) {
  let es;
  try { es = fs.readdirSync(d); } catch (e) { return e.code === 'ENOENT' ? [] : [{ ilegible: d }]; }
  return es.map((n) => path.join(d, n)).filter((p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } });
}

/**
 * Los archivos de ganchos de los plugins de `raices` (por defecto, los instalados en `~/.claude/plugins/cache`; todos,
 * porque uno sin habilitar puede habilitarse sin pasar por acá): su `hooks/hooks.json` y lo que nombre su `plugin.json`,
 * sea otro archivo o los ganchos mismos (`{ objeto, archivo }`). Los catálogos de `marketplaces/` no corren: no cuentan.
 */
function hooksDePlugins(casa = os.homedir(), raices = [path.join(carpetaClaude(casa), 'plugins', 'cache')]) {
  const fuera = [];
  const delManifiesto = (p) => {
    let j;
    try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { fuera.push({ ilegible: p }); return; }
    // el manifiesto puede vivir en la carpeta `[.]claude-plugin/` del plugin (un nombre de Claude Code, no la carpeta de la cuenta)
    const raiz = /^[.]claude-plugin$/.test(path.basename(path.dirname(p))) ? path.dirname(path.dirname(p)) : path.dirname(p);
    for (const h of [].concat(j && j.hooks !== undefined ? j.hooks : [])) {
      if (typeof h === 'string') fuera.push(path.resolve(raiz, h));
      else if (h && typeof h === 'object') fuera.push({ objeto: h, archivo: p });
      else fuera.push({ ilegible: p });
    }
  };
  const recorrer = (d, n) => {
    if (n > 7) return;
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') fuera.push({ ilegible: d }); return; }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') recorrer(p, n + 1);
      else if (e.isFile() && e.name === 'hooks.json' && path.basename(d) === 'hooks') fuera.push(p);
      else if (e.isFile() && e.name === 'plugin.json') delManifiesto(p);
    }
  };
  for (const r of raices) recorrer(r, 0);
  return fuera;
}

/** El encabezado YAML de un `.md`, o null. Lee sólo el principio: un encabezado no ocupa más. */
function encabezadoDe(ruta) {
  const fd = fs.openSync(ruta, 'r');
  try {
    const b = Buffer.alloc(16384);
    const t = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0));
    const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(t);
    return m ? m[1] : t.startsWith('---') ? t : null;
  } finally { fs.closeSync(fd); }
}

/**
 * Los ganchos sobre el cuadro de un encabezado de skill o de agente (`hooks:`), como `{ evento, comando }`. Lee los
 * renglones sin intérprete de YAML: un evento sin `matcher`, o con uno que alcanza al cuadro, cuenta entero; ante la duda,
 * cuenta.
 */
function ganchosDelEncabezado(texto) {
  const fuera = [];
  const rs = String(texto || '').split(/\r?\n/);
  const inicio = rs.findIndex((l) => /^hooks\s*:/.test(l));
  if (inicio < 0) return fuera;
  // un comentario pegado al margen no cierra el bloque
  const fin = rs.findIndex((l, i) => i > inicio && /^[^\s#]/.test(l));
  const bloque = rs.slice(inicio, fin < 0 ? rs.length : fin);
  let evento = null;
  let tramo = [];
  const cerrar = () => {
    if (!['PreToolUse', 'PermissionRequest'].includes(evento)) return;
    const matchers = tramo.map((l) => /\bmatcher\s*:\s*["']?([^"'#]*?)["']?\s*$/.exec(l)).filter(Boolean).map((m) => m[1]);
    if (matchers.length && !matchers.some(alcanzaAlCuadro)) return;
    const comandos = tramo.map((l) => /\bcommand\s*:\s*(.+?)\s*$/.exec(l)).filter(Boolean).map((m) => m[1].replace(/^["']|["']$/g, ''));
    for (const comando of comandos.length ? comandos : ['(sin comando a la vista)']) if (!esPermitido(comando)) fuera.push({ evento, comando });
  };
  for (const l of bloque.slice(1)) {
    const m = /^\s*["']?([A-Za-z]+)["']?\s*:\s*(?:\[\s*)?$/.exec(l);
    if (m && /^[A-Z]/.test(m[1])) { cerrar(); evento = m[1]; tramo = []; continue; }
    // el evento y sus ganchos en una sola línea: no se lee el matcher, y ante la duda cuenta
    const enLinea = /^\s*["']?(PreToolUse|PermissionRequest)["']?\s*:\s*\S/.exec(l);
    if (enLinea) fuera.push({ evento: enLinea[1], comando: una(l.trim(), 160) });
    tramo.push(l);
  }
  cerrar();
  // una forma en una sola línea (`hooks: { PreToolUse: … }`), o un evento que no se pudo leer, cuenta
  if (/\b(?:PreToolUse|PermissionRequest)\b/.test(rs[inicio])) fuera.push({ evento: 'PreToolUse', comando: una(rs[inicio], 160) });
  return fuera;
}

/**
 * Los `.md` con encabezado que pueden traer ganchos: skills y agentes (también comandos) de la cuenta, del proyecto y de
 * los plugins instalados. Las carpetas `skills/` y `agents/` de un plugin se buscan en todos los niveles que recorre
 * `hooksDePlugins`.
 */
function encabezadosPosibles({ casa = os.homedir(), cwd, pluginDirs = [] } = {}) {
  const fuera = [];
  const deRaiz = (raiz) => {
    for (const d of subcarpetas(path.join(raiz, 'skills'))) { if (typeof d === 'object') fuera.push(d); else fuera.push(path.join(d, 'SKILL.md')); }
    for (const nombre of ['agents', 'commands']) {
      let es;
      try { es = fs.readdirSync(path.join(raiz, nombre)); } catch (e) { if (e.code !== 'ENOENT') fuera.push({ ilegible: path.join(raiz, nombre) }); continue; }
      for (const f of es) if (f.endsWith('.md')) fuera.push(path.join(raiz, nombre, f));
    }
  };
  // la carpeta de la cuenta y la del proyecto, que se llama igual
  deRaiz(carpetaClaude(casa));
  if (cwd) deRaiz(path.join(cwd, path.basename(carpetaClaude(casa))));
  const recorrer = (d, n) => {
    if (n > 7) return;
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') fuera.push({ ilegible: d }); return; }
    if (es.some((e) => e.isDirectory() && ['skills', 'agents', 'commands'].includes(e.name))) deRaiz(d);
    for (const e of es) if (e.isDirectory() && !['node_modules', '.git', 'skills', 'agents', 'commands'].includes(e.name)) recorrer(path.join(d, e.name), n + 1);
  };
  for (const r of [path.join(carpetaClaude(casa), 'plugins', 'cache'), ...pluginDirs]) recorrer(r, 0);
  return fuera;
}

/**
 * Lo que la línea del proceso de la herramienta suma a sus capas: `--settings <archivo>` y `--plugin-dir <carpeta>`. Con
 * la línea partida por espacios: un valor que no se puede leer (una ruta con espacios, JSON en línea) queda como archivo y
 * no se puede abrir, y entonces el click no vale.
 */
function banderasDe(linea) {
  return banderasDeLista(String(linea || '').trim().split(/\s+/));
}

/**
 * Lo mismo, de una lista de opciones ya separadas (las `respawnFlags` de una ficha de fondo): cada valor entero, así una
 * ruta con espacios se lee.
 */
function banderasDeLista(lista) {
  const w = Array.isArray(lista) ? lista.map(String) : [];
  const settings = [];
  const pluginDirs = [];
  w.forEach((x, i) => {
    const m = /^--(settings|plugin-dir)(?:=(.*))?$/.exec(x);
    if (!m) return;
    const v = m[2] !== undefined ? m[2] : w[i + 1];
    (m[1] === 'settings' ? settings : pluginDirs).push(v || '');
  });
  return { settings, pluginDirs };
}

/** ¿El matcher de un gancho alcanza al cuadro? Vacío o `*` alcanza a todo; una expresión, si la acepta. */
function alcanzaAlCuadro(matcher) {
  const m = matcher == null ? '' : String(matcher).trim();
  if (m === '' || m === '*') return true;
  try { return new RegExp(`^(?:${m})$`).test(CUADRO); } catch (_) { return m.includes(CUADRO); }
}

/**
 * ¿El comando es un gancho del arnés que puede escuchar el cuadro? Por su ruta dentro de este arnés o la instalada, y
 * nada más en la línea (ni `;`, `&`, `|`, ni sustituciones).
 */
function esPermitido(comando, raiz = ROOT) {
  const c = String(comando || '').trim();
  if (!c || /[;&|`\n]|\$\(/.test(c)) return false;
  return PERMITIDOS.some((n) => {
    const ruta = path.join(raiz, 'scripts', 'hooks', n);
    // en Windows la configuración escribe la ruta con barras normales
    return c.includes(ruta) || c.includes(rutas().slashPath(ruta)) || c === `@tcg:${n}` || new RegExp(`(^|[\\s"'])[^\\s"']*/\\.tycon/harness/scripts/hooks/${n.replace('.', '\\.')}(["']?)$`).test(c);
  });
}

/**
 * ¿Es un gancho del arnés instalado cuyo archivo ya no está? Lo deja una versión que volvió atrás: `node <ruta>`, sola en
 * la línea, con la ruta en la carpeta de ganchos del arnés de `casa` o de esta copia, y sin el archivo. No corre nada, así
 * que no anula el click. Con el archivo presente, o en otra carpeta, sigue siendo ajeno.
 */
function ganchoDelArnesSinArchivo(comando, casa) {
  const c = String(comando || '').trim();
  if (!c || /[;&|`\n<>]|\$\(/.test(c)) return false;
  // lo que el shell expande no es la ruta escrita: una variable o un comodín pueden llevar a otro programa. La tilde, sólo
  // al principio de una palabra (una ruta corta de Windows la trae en el medio: PROGRA~1)
  if (/[$*?[\]{}]/.test(c) || /(?:^|[\s"])~/.test(c)) return false;
  // la barra invertida es separador sólo en Windows: en otro sistema el shell la come y corre otra ruta
  if (process.platform !== 'win32' && c.includes('\\')) return false;
  const m = /^(?:"([^"]+)"|(\S+))\s+(?:"([^"]+)"|(\S+))$/.exec(c);
  if (!m) return false;
  const R = rutas();
  const igual = (a, b) => R.samePath(a, b);
  // el intérprete: `node` del PATH, el Node del arnés de `casa` o el que corre esto; un `node` en otra carpeta puede ser
  // cualquier programa, y ése sí contestaría el cuadro
  const bin = R.slashPath(m[1] || m[2]);
  const nodoDelArnes = R.slashPath(path.join(casa || os.homedir(), '.tycon', 'node'));
  const esNode = /^node(?:\.exe)?$/i.test(bin) || igual(bin, R.slashPath(process.execPath))
    || (/\/node(?:\.exe)?$/i.test(bin) && !bin.split('/').includes('..') && !!R.relativeInside(nodoDelArnes, bin));
  if (!esNode) return false;
  const ruta = R.slashPath(m[3] || m[4]);
  if (!path.isAbsolute(ruta) && !/^[A-Za-z]:\//.test(ruta)) return false;
  const carpetas = [path.join(casa || os.homedir(), '.tycon', 'harness', 'scripts', 'hooks'), path.join(ROOT, 'scripts', 'hooks')].map((d) => R.slashPath(d));
  const dir = ruta.slice(0, ruta.lastIndexOf('/'));
  if (!/^[A-Za-z0-9._-]+\.js$/.test(ruta.slice(ruta.lastIndexOf('/') + 1)) || !carpetas.some((d) => igual(d, dir))) return false;
  try { fs.statSync(ruta); return false; } catch (e) { return e.code === 'ENOENT'; }
}

/**
 * Los ganchos ajenos que escuchan el cuadro: `{ ajenos: [{ archivo, evento, comando }], ilegibles: [archivo] }`. Mira
 * PreToolUse y PermissionRequest en las capas de configuración, en lo que suman las banderas del proceso (`linea`, la de
 * la herramienta), en las que se pasan ya leídas (`banderas`: `{ settings, pluginDirs }`, las de una ficha de fondo), en
 * los plugins instalados y en el encabezado de skills y agentes.
 */
function escuchasDelCuadro({ casa = os.homedir(), cwd, plataforma, administrada, linea, banderas = null } = {}) {
  const ajenos = [];
  const ilegibles = [];
  const deLaLinea = banderasDe(linea);
  const settings = [...new Set([...deLaLinea.settings, ...((banderas && banderas.settings) || [])])];
  const pluginDirs = [...new Set([...deLaLinea.pluginDirs, ...((banderas && banderas.pluginDirs) || [])])];
  const archivos = [...capas({ casa, cwd, plataforma, ...(administrada ? { administrada } : {}) }).map((a) => ({ a, plugin: false })),
    ...hooksDePlugins(casa, [path.join(carpetaClaude(casa), 'plugins', 'cache'), ...pluginDirs]).map((a) => ({ a, plugin: true }))];
  const delObjeto = (hooks, a) => {
    for (const evento of ['PreToolUse', 'PermissionRequest']) {
      for (const g of Array.isArray(hooks[evento]) ? hooks[evento] : []) {
        if (!g || !alcanzaAlCuadro(g.matcher)) continue;
        for (const h of Array.isArray(g.hooks) ? g.hooks : []) {
          const comando = h && (h.command || h.url || h.prompt || h.type);
          if (!esPermitido(h && h.command) && !ganchoDelArnesSinArchivo(h && h.command, casa)) ajenos.push({ archivo: a, evento, comando: una(comando, 160) });
        }
      }
    }
  };
  for (const { a, plugin } of archivos) {
    if (a && typeof a === 'object' && a.ilegible) { ilegibles.push(a.ilegible); continue; }
    if (a && typeof a === 'object') { delObjeto(a.objeto.hooks || a.objeto, a.archivo); continue; }
    let j;
    try { j = JSON.parse(fs.readFileSync(a, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') ilegibles.push(a); continue; }
    delObjeto((j && (plugin && !j.hooks ? j : j.hooks)) || {}, a);
  }
  // pedida en la línea del proceso: si no se puede leer, no se sabe qué trae. `--settings` acepta también el objeto
  // escrito ahí mismo; uno que el corte por blancos dejó a medias no se lee y frena igual
  for (const a of settings) {
    const enLinea = /^\s*\{/.test(a);
    let j;
    try { j = JSON.parse(enLinea ? a : fs.readFileSync(a, 'utf8')); } catch (_) { ilegibles.push(enLinea ? '--settings con su JSON en la línea' : (a || '--settings')); continue; }
    delObjeto((j && j.hooks) || {}, enLinea ? '--settings (en la línea)' : a);
  }
  for (const a of encabezadosPosibles({ casa, cwd, pluginDirs })) {
    if (typeof a === 'object') { ilegibles.push(a.ilegible); continue; }
    let t;
    try { t = encabezadoDe(a); } catch (e) { if (e.code !== 'ENOENT') ilegibles.push(a); continue; }
    for (const g of ganchosDelEncabezado(t)) ajenos.push({ archivo: a, evento: g.evento, comando: una(g.comando, 160) });
  }
  return { ajenos, ilegibles };
}

// --- quién anotó una aprobación dada en otra sesión -----------------------------------------------------------------

/**
 * La aprobación dada en otra sesión (la coordinadora) la anotó el proceso de esa sesión, que sigue vivo: el proceso que
 * dice el registro está en el árbol, con su misma hora de inicio si el registro la trae, es la herramienta, y Claude
 * Code lo tiene como esa sesión (`sessions/<pid>.json` en la carpeta de Claude Code de la cuenta). `{ ok, linea, cwd }`
 * o `{ ok: false, motivo }`.
 */
function procesoQueLaAnoto({ a, arbol, casa }) {
  const w = ow();
  const h = a.herramienta;
  if (!h || !Number.isInteger(h.pid)) return { ok: false, motivo: 'el registro no dice qué proceso la anotó' };
  if (!arbol) return { ok: false, motivo: 'no pude leer los procesos de la máquina', noLeida: true };
  const p = arbol.find((x) => x.pid === h.pid);
  // sin la hora de inicio (lo anotó el gancho por la marca de la herramienta) alcanza el número: el archivo de la sesión
  // de abajo dice que ese proceso es de la coordinadora
  if (!p || (h.inicio && p.inicio !== h.inicio) || !w.esHerramienta(p)) return { ok: false, motivo: `el proceso de la sesión ${a.sesion} que la anotó ya no está` };
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(carpetaClaude(casa), 'sessions', `${h.pid}.json`), 'utf8')); } catch (e) {
    return e.code === 'ENOENT' ? { ok: false, motivo: `no sé de qué sesión es el proceso ${h.pid}` } : { ok: false, motivo: `no pude leer de qué sesión es el proceso ${h.pid} (${e.code || e.message})`, noLeida: true };
  }
  if (!s || s.sessionId !== a.sesion) return { ok: false, motivo: `el proceso ${h.pid} no es de la sesión ${a.sesion}` };
  // otra copia viva de la sesión (abierta con `--resume` por un agente, desprendida de su consola) también se anota como ella
  const otros = arbol.filter((x) => x.pid !== h.pid && w.esHerramienta(x)).filter((x) => {
    try { return JSON.parse(fs.readFileSync(path.join(carpetaClaude(casa), 'sessions', `${x.pid}.json`), 'utf8')).sessionId === a.sesion; } catch (e) { return e.code !== 'ENOENT'; }
  });
  if (otros.length) return { ok: false, motivo: `hay más de un proceso vivo de la sesión ${a.sesion}: no sé cuál anotó la aprobación` };
  return { ok: true, linea: p.comando, cwd: s.cwd ? String(s.cwd) : null };
}

// --- la coordinadora ------------------------------------------------------------------------------------------------

/**
 * La sesión coordinadora designada y confirmada por el dueño (la misma que lee la delegación, delegated-signing.js), o
 * null. Sin confirmar, un «aprobado» escrito en su pestaña no vale para otras sesiones; sin `approvals.relay_session` en
 * el perfil del equipo, tampoco: la coordinadora ordena y no firma. `env` y `arnes`, para las pruebas.
 */
function coordinadoraConfirmada(casa, { env, arnes } = {}) {
  try {
    const ds = require('./who-signs.js').delegacion;
    if (!ds.firmaPorElDueno({ env, home: casa, arnes }).ok) return null;
    const p = ds.accountPaths(casa);
    const W = require(path.join(LIB, 'critical-waivers.js'));
    const d = W.designacionVigente({ dir: p.state });
    if (!d || d.error || !SESION.test(String(d.sesion || ''))) return null;
    // la confirmada de la regla es la que tiene su renglón de confirmación (confirmaLaDesignacion): se lee del mismo
    // estado, sin recorrer el registro entero otra vez (owner-wait pregunta cada 2 s)
    const c = W.designacionConfirmada({ dir: p.state });
    return c && !c.error && c.sesion === d.sesion && c.ts === d.ts ? d.sesion : null;
  } catch (_) { return null; }
}

// --- buscar la aprobación para una firma ----------------------------------------------------------------------------

/** En qué herramienta se dio la aprobación: su campo `plataforma`, o `'claude'` (las anotadas antes del campo). */
function plataformaDe(a) { return a && a.plataforma ? String(a.plataforma) : 'claude'; }

/**
 * La constancia de Codex: se dio en la terminal (`via: 'terminal'`), contesta el sello del cuadro con su pregunta como
 * texto, y la marca que dejó
 * harness-sign.js `acknowledge` coincide con el renglón (sesión, sello, texto, hora y la huella del renglón, que es su
 * `id`). `{ ok }` o `{ ok: false, motivo }`.
 */
function constanciaDeLaTerminal(a, { casa, cuadro }) {
  if (a.via !== 'terminal' || a.tipo !== 'terminal') return { ok: false, motivo: 'en Codex la constancia se da en la terminal (harness.js sign acknowledge)' };
  if (a.sello !== cuadro.sello) return { ok: false, motivo: 'la constancia de la terminal es de otro sello: lo que se mostró cambió, o es de otra pregunta' };
  // el sello es una huella que la persona no lee: lo que firmó es el texto, y tiene que ser la pregunta del cuadro
  if (cuadro.pregunta && a.texto !== cuadro.pregunta) return { ok: false, motivo: PREGUNTA_CAMBIADA };
  let m;
  try { m = require('./harness-sign.js').marcaDeConstancia({ casa, sesion: a.sesion, ts: a.ts }); } catch (e) {
    return { ok: false, motivo: `no pude leer la marca de la terminal (${e.code || e.message})`, noLeida: true };
  }
  if (!m) return { ok: false, motivo: 'falta la marca de la terminal de esa constancia (la deja harness.js sign acknowledge)' };
  if (m.sesion !== a.sesion || m.sello !== a.sello || m.texto !== a.texto || m.ts !== a.ts) return { ok: false, motivo: 'la marca de la terminal no coincide con la constancia del registro' };
  if (m.renglon !== a.id) return { ok: false, motivo: 'la marca de la terminal es de otro renglón del registro' };
  return { ok: true };
}

// el motivo de un «aprobado» escrito en una pestaña cuya firma ya espera en la lista de la coordinadora (T-864)
const VA_POR_LA_COORDINADORA = 'esta firma ya está en la lista de la coordinadora y va por su cuadro: un «aprobado» escrito en esta pestaña no la firma';

/**
 * ¿La firma del cuadro espera en la lista de firmas, con la coordinadora confirmada y viva para pasársela al dueño? La
 * firma y su sesión salen del sello (`firma <id> · sesión <destino> · …`). Cuenta un renglón abierto de esa firma y esa
 * sesión, no uno desviado por delegación (ahí manda la aprobación de la persona, como siempre), y no en la pestaña del
 * dueño presente (`coordinadoraDeLaSesion` da null: pregunta en la suya). La usan el freno y
 * owner-next por `buscar`: los dos dicen lo mismo de un «aprobado» escrito (T-864). Lo que no se puede leer cuenta como
 * que no, y queda en hook-errors.log.
 */
function firmaEnLaLista({ casa, cuadro, ahora = Date.now() }) {
  const m = /^firma (\S+) · sesión (\S+) · /.exec(String((cuadro && cuadro.sello) || ''));
  if (!m) return false;
  const [, firma, destino] = m;
  const anotarFalla = (porQue) => {
    try { fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date().toISOString()}] owner-approvals: no pude ver si la firma ${una(firma, 80)} de ${una(destino, 80)} está en la lista de la coordinadora (${una(porQue, 200)}): el «aprobado» escrito se juzga como siempre\n\n`); } catch (_) { /* sin registro tampoco */ }
  };
  try {
    const L = require('./signature-list.js');
    const c = L.coordinadoraViva(casa);
    if (!c || c === destino) return false;
    // la pestaña del dueño presente pregunta y firma en la suya (T-807): un renglón de esa firma (el del plan, uno viejo)
    // no le cambia la vía. El mismo criterio que el freno, así owner-next juzga igual. Sin el ambiente de quien pregunta:
    // la sesión es otra
    let rumbo;
    try { rumbo = require('../hooks/background-question-guard.js').coordinadoraDeLaSesion({ home: casa, sid: destino, env: {}, ahora }); } catch (e) {
      anotarFalla((e && e.message) || String(e));
      rumbo = c;
    }
    if (!rumbo) return false;
    const a = L.abiertos(casa, { ahora });
    if (a.problemas && a.problemas.length) anotarFalla(a.problemas[0]);
    return (a.filas || []).some((f) => f && f.tipo === 'firma' && !f.delegable && f.firma === firma && f.destino === destino);
  } catch (e) { anotarFalla((e && e.message) || String(e)); return false; }
}

/**
 * La aprobación vigente para la firma `firma` pedida desde `sesion` sobre `destino` (por defecto, la misma): sin usar
 * (no vence por tiempo), dada en `sesion` o en la coordinadora (`coordinadora`: su id, o null), contestando el cuadro
 * que armó el guion para ese comando (`cuadro`: `{ pregunta, sello }`, de `cuadroDe`). La de la propia sesión tiene que
 * venir del mismo proceso de la herramienta que firma (`herramienta`: su `pid` y, si la trae, su hora de inicio); la de
 * la coordinadora, de su proceso vivo (`arbol`, se lee si falta). `validar(aprobacion, contexto)` la confirma contra la
 * transcripción y los ganchos; se pasa en las pruebas. `cwd` y `casa` son los de la firma, nunca los del registro.
 * `plataformas`: en qué herramientas se acepta la aprobación (de fábrica, sólo `'claude'`); con `'codex'`, vale la
 * constancia de la terminal de esa misma sesión (`constanciaDeLaTerminal`), también para un cuadro de sólo click.
 * `enLaLista`: si la firma espera en la lista de la coordinadora; sin darlo, lo mira `firmaEnLaLista`. Con la firma ahí,
 * un «aprobado» escrito en la propia pestaña no la firma, valide o no, y el motivo lo dice con `VA_POR_LA_COORDINADORA`.
 * `{ ok, aprobacion, via, plataforma }` o `{ ok: false, motivo }`, con `noLeida: true` si no se pudo leer el registro,
 * o una aprobación que puede ser de esta firma no se pudo confirmar porque falló una lectura: no se sabe si está
 * aprobada.
 */
function buscar(opciones = {}) {
  const propia = buscarEnLaSesion(opciones);
  if (propia.ok) return propia;
  const h = buscarHeredada(opciones);
  if (!h) return propia;
  if (h.ok) return h;
  // lo que no se pudo leer en la herencia no la vuelve un error: no hereda, y la sesión pide el cuadro otra vez
  return { ...propia, motivo: `${propia.motivo}; el click de la sesión que retomó (${h.de}) no vale: ${h.motivo}` };
}

/**
 * El cuadro que vio la sesión vieja `de`: el de `a` con el número de `de`. En el sello, el id entero; en la pregunta,
 * primero el entero y después el corto (los primeros 8, que van también dentro del entero), cada uno una sola vez. Con
 * otra cuenta no se arma. `{ cuadro }` o `{ motivo }`.
 */
function cuadroDeLaVieja(cuadro, { de, a }) {
  const enSello = ` · sesión ${a} · `;
  const veces = (t, s) => String(t).split(s).length - 1;
  if (veces(cuadro.sello, enSello) !== 1) return { motivo: 'el cuadro no nombra a esta sesión en su sello' };
  if (veces(cuadro.pregunta, a) !== 1) return { motivo: 'la pregunta del cuadro no nombra una sola vez a esta sesión' };
  const pregunta = String(cuadro.pregunta).replace(a, de);
  if (veces(pregunta, a.slice(0, 8)) !== 1) return { motivo: 'la pregunta del cuadro no nombra una sola vez a esta sesión' };
  return { cuadro: { ...cuadro, sello: cuadro.sello.replace(enSello, ` · sesión ${de} · `), pregunta: pregunta.replace(a.slice(0, 8), de.slice(0, 8)) } };
}

/**
 * Las opciones con que corre la sesión `sesion` en el proceso `herramienta`: las de la línea del proceso y, si es de
 * fondo, las de su ficha (`respawnFlags`), porque una sesión de fondo puede correr en un proceso de reserva que no trae
 * ninguna en la línea. El registro de Claude Code de ese proceso tiene que nombrar a `sesion`. `{ linea, banderas }` o
 * `{ motivo }`.
 */
function opcionesDeLaSesion({ casa, herramienta, arbol, sesion }) {
  if (!herramienta || !Number.isInteger(herramienta.pid)) return { motivo: 'no sé qué proceso pide la firma' };
  if (!arbol) return { motivo: 'no pude leer los procesos de la máquina' };
  const p = arbol.find((x) => x.pid === herramienta.pid);
  if (!p) return { motivo: 'no encontré el proceso de la herramienta entre los procesos de la máquina' };
  const leer = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  let s;
  try { s = leer(path.join(carpetaClaude(casa), 'sessions', `${p.pid}.json`)); } catch (e) { return { motivo: `no pude leer de qué sesión es el proceso ${p.pid} (${e.code || 'no se entiende'})` }; }
  if (!s || s.sessionId !== sesion) return { motivo: `el proceso ${p.pid} no es de la sesión ${sesion}` };
  const banderas = banderasDe(p.comando);
  if (s.kind === 'bg' || /^(?:\S*[\\/])?claude(\.exe)?\s+bg-spare(\s|$)/.test(String(p.comando || ''))) {
    if (!SESION.test(String(s.jobId || ''))) return { motivo: `la sesión de fondo ${sesion} no dice cuál es su ficha` };
    let j;
    try { j = leer(path.join(carpetaClaude(casa), 'jobs', String(s.jobId), 'state.json')); } catch (e) { return { motivo: `no pude leer la ficha de fondo de la sesión ${sesion} (${e.code || 'no se entiende'})` }; }
    if (!j || j.sessionId !== sesion || !Array.isArray(j.respawnFlags)) return { motivo: `la ficha de fondo ${s.jobId} no es de la sesión ${sesion} o no dice con qué opciones corre` };
    const deLaFicha = banderasDeLista(j.respawnFlags);
    banderas.settings.push(...deLaFicha.settings);
    banderas.pluginDirs.push(...deLaFicha.pluginDirs);
  }
  return { linea: p.comando, banderas };
}

/**
 * Las opciones con que corría la sesión vieja `vieja`: las de sus fichas de fondo, que siguen en `jobs/` después de la
 * retomada (la de la nueva es otra). `relaunch` retoma sesiones de fondo: sin ficha no se saben. Se suman las de todas
 * las fichas de esa sesión, y una ilegible niega porque puede ser una de ellas. `{ banderas }` o `{ motivo }`.
 */
function opcionesDeLaVieja(casa, vieja) {
  const dir = path.join(carpetaClaude(casa), 'jobs');
  let nombres;
  try { nombres = fs.readdirSync(dir).sort(); } catch (e) { return { motivo: `no pude leer las fichas de fondo (${e.code || e.message}), y sin la de la sesión ${vieja} no sé con qué opciones corría` }; }
  const banderas = { settings: [], pluginDirs: [] };
  let halladas = 0;
  for (const n of nombres) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, n, 'state.json'), 'utf8')); } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue;
      return { motivo: `no pude leer la ficha de fondo ${n}, que puede ser la de la sesión ${vieja}` };
    }
    if (!j || j.sessionId !== vieja) continue;
    if (!Array.isArray(j.respawnFlags)) return { motivo: `la ficha de fondo ${n} de la sesión ${vieja} no dice con qué opciones corría` };
    const b = banderasDeLista(j.respawnFlags);
    banderas.settings.push(...b.settings);
    banderas.pluginDirs.push(...b.pluginDirs);
    halladas++;
  }
  return halladas ? { banderas } : { motivo: `no encontré la ficha de fondo de la sesión ${vieja}, y sin ella no sé con qué opciones corría` };
}

/** Todas las conversaciones de `sesion`, una por carpeta de proyecto (la misma sesión puede estar en dos). */
function transcripcionesDe(casa, sesion) {
  if (!SESION.test(String(sesion || ''))) return [];
  const raiz = path.join(casa, '.claude', 'projects');
  let dirs;
  try { dirs = fs.readdirSync(raiz, { withFileTypes: true }); } catch (_) { return []; }
  return dirs.filter((d) => d.isDirectory()).map((d) => path.join(raiz, d.name, `${sesion}.jsonl`)).filter((r) => fs.existsSync(r));
}

/**
 * ¿El cuadro con el sello `sello` volvió a aparecer en la conversación de `sesion` después de `desde`? Lo que el dueño
 * hizo con él después del click le gana: un «Sí» ya lo encontró la búsqueda propia, y un «No» o cerrarlo sin elegir no
 * se anotan. Cuenta el cuadro mostrado (con el sello en cualquier lugar de la pregunta) y la respuesta; un renglón sin
 * hora cuenta como posterior. El sello se compara como en `nombraLaMismaFirmaYSesion`: sin tildes, sin mayúsculas, sin
 * caracteres invisibles y con los espacios juntados, porque la pregunta la escribe el agente y un sello que se ve igual
 * es el mismo cuadro para el dueño. El cuadro del click mismo (`excluir`, su tool_use_id) no cuenta, ni sus copias.
 * `{ volvio }` o `{ motivo }` si la conversación no se pudo leer.
 */
function cuadroDespues(casa, sesion, sello, desde, excluir) {
  const rutas = transcripcionesDe(casa, sesion);
  if (!rutas.length) return { motivo: `no encontré la conversación de la sesión ${sesion}, y sin ella no sé si el dueño ya vio este cuadro ahí` };
  const t0 = Date.parse(desde);
  const plano = (x) => String(x).normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ').toLowerCase();
  const buscado = plano(sello);
  const tieneSello = (p) => typeof p === 'string' && plano(p).includes(buscado);
  // el prefiltro es la forma del cuadro, no su texto: la huella retocada (un carácter invisible en el medio) no lo saltea.
  // El cuadro mostrado y su respuesta traen `questions` en el renglón; uno cerrado sin elegir cuenta por el mostrado
  const PREFILTRO = '"questions"';
  const vuelve = (r) => {
    if (!r || Date.parse(r.timestamp) <= t0) return false;
    const bs = bloques(r);
    if (bs.some((b) => b && ((b.type === 'tool_use' && b.id === excluir) || (b.type === 'tool_result' && b.tool_use_id === excluir)))) return false;
    if (r.type === 'assistant' && bs.some((b) => b && b.type === 'tool_use' && b.input && Array.isArray(b.input.questions)
      && b.input.questions.some((q) => q && tieneSello(q.question)))) return true;
    const ans = r.type === 'user' && r.toolUseResult && r.toolUseResult.answers;
    return !!(ans && typeof ans === 'object' && Object.keys(ans).some(tieneSello));
  };
  for (const ruta of rutas) {
    let rs;
    // se lee entera: un renglón fuera de orden de hora no corta la búsqueda antes del cuadro que volvió
    try { rs = renglones(ruta, { filtro: PREFILTRO }); } catch (e) { return { motivo: `no pude leer la conversación de la sesión ${sesion} (${e.code || e.message})` }; }
    if (rs.some(vuelve)) return { volvio: true };
  }
  return { volvio: false };
}

/** ¿Alguna conversación de `sesion` trae el cuadro o la respuesta con el id `id`? `{ trae }` o `{ motivo }`. */
function llevaElClick(casa, sesion, id) {
  const rutas = transcripcionesDe(casa, sesion);
  if (!rutas.length) return { motivo: `no encontré la conversación de la sesión ${sesion}` };
  if (typeof id !== 'string' || !id) return { motivo: 'el registro no dice qué cuadro es el click' };
  const nombra = (r) => bloques(r).some((b) => b && ((b.type === 'tool_use' && b.id === id) || (b.type === 'tool_result' && b.tool_use_id === id)));
  for (const ruta of rutas) {
    let rs;
    try { rs = renglones(ruta, { filtro: id }); } catch (e) { return { motivo: `no pude leer la conversación de la sesión ${sesion} (${e.code || e.message})` }; }
    if (rs.some(nombra)) return { trae: true };
  }
  return { trae: false };
}

/** La carpeta donde se contestó el cuadro del click `a`: la del renglón de la respuesta en la transcripción. */
function carpetaDelClick(ruta, a) {
  const esLaRespuesta = (r) => r && r.type === 'user' && r.timestamp && bloques(r).some((b) => b && b.type === 'tool_result' && b.tool_use_id === a.tool_use_id);
  let rs;
  try { rs = desdeElFinal(ruta, { filtro: a.tool_use_id, hasta: (juntados) => juntados.some(esLaRespuesta) }); } catch (e) { return { motivo: `no pude leer la conversación de la sesión ${a.sesion} (${e.code || e.message})` }; }
  const r = rs.find(esLaRespuesta);
  return r && typeof r.cwd === 'string' && r.cwd ? { cwd: r.cwd } : { motivo: `la conversación de la sesión ${a.sesion} no dice en qué carpeta se contestó el cuadro` };
}

/**
 * El click sin usar de una sesión anterior de `sesion` (las que el registro de retomadas da como retomadas por ella), para
 * una firma de `FIRMAS_HEREDABLES`: null si no hay ninguno de esta firma, `{ ok: true, aprobacion, via, plataforma,
 * heredadaDe }` si vale, o `{ ok: false, motivo, de }`. El registro de aprobaciones sólo dice qué click es y el número
 * del proceso que lo anotó, que sólo sirve para negar: la carpeta sale de la conversación de la sesión vieja, las
 * opciones del proceso y de la ficha de la nueva, y quién firma, del registro de Claude Code. Lo que no se lee no hereda.
 */
function buscarHeredada({ casa, sesion, destino = sesion, cuadro, coordinadora = null, ahora = Date.now(), cwd, herramienta = null, arbol, vivaLaSesion = null } = {}) {
  if (!cuadro || !cuadro.sello || cuadro.soloClick || destino !== sesion || !SESION.test(String(sesion || ''))) return null;
  const m = /^firma (\S+) · sesión /.exec(cuadro.sello);
  if (!m || !FIRMAS_HEREDABLES.includes(m[1])) return null;
  const rs = require('./resumed-sessions.js');
  const estado = stateDir(casa);
  const filas = rs.leer(estado, { entero: true });
  if (filas.problema) return { ok: false, motivo: filas.problema, de: 'sin leer' };
  const viva = vivaLaSesion || ((sid) => require(path.join(LIB, 'session-liveness.js')).liveness(sid, { home: casa }));
  let leido = arbol;
  let motivo = null;
  let de = null;
  const cadena = rs.anteriores(estado, sesion, filas);
  for (const vieja of cadena) {
    // el número sale de un registro que se escribe a mano: si no es un id de sesión, no se usa como nombre de archivo
    if (!SESION.test(String(vieja))) { motivo = motivo || `el registro de retomadas nombra «${String(vieja).slice(0, 60)}», que no es un id de sesión`; de = de || String(vieja); continue; }
    let suyas;
    try { suyas = leerSesion(casa, vieja); } catch (e) { motivo = motivo || e.message; de = de || vieja; continue; }
    const armado = cuadroDeLaVieja(cuadro, { de: vieja, a: sesion });
    for (const a of suyas) {
      if (a.sesion !== vieja || a.tipo !== 'click' || plataformaDe(a) !== 'claude' || !(ahora - Date.parse(a.ts) >= 0) || usada(casa, a.id)) continue;
      if (!armado.cuadro || selloAlFinal(a.pregunta) !== armado.cuadro.sello) {
        if (armado.motivo && String(selloAlFinal(a.pregunta) || '').startsWith(`firma ${m[1]} · `)) { motivo = motivo || armado.motivo; de = de || vieja; }
        continue;
      }
      const no = (dicho) => { motivo = motivo || dicho; de = de || vieja; };
      const v = rs.vigenteDe(estado, vieja, filas);
      if (!v.vigente) { no(v.ambigua || v.ciclo); continue; }
      if (v.vigente !== sesion) { no(`la última retomada de ${vieja} es ${v.vigente}, no esta sesión`); continue; }
      const salida = filas.filter((f) => f.de === vieja).pop();
      if (!salida || !(Date.parse(salida.ts) > Date.parse(a.ts))) { no('el click es de después de la retomada'); continue; }
      const vida = viva(vieja);
      if (!vida || typeof vida !== 'object') { no(`no sé si la sesión ${vieja} sigue corriendo`); continue; }
      if (vida.unknown) { no(`no sé si la sesión ${vieja} sigue corriendo (${vida.unknown})`); continue; }
      if (vida.alive) { no(`la sesión ${vieja} sigue corriendo`); continue; }
      if (!a.herramienta || !Number.isInteger(a.herramienta.pid)) { no('el registro no dice qué proceso anotó el click'); continue; }
      if (leido === undefined) leido = ow().arbolDeLaPlataforma(undefined, process.platform, { pid: process.pid, herramientas: true });
      if (!leido) { no('no pude leer los procesos de la máquina'); continue; }
      // con el mismo número es el mismo proceso, salvo que las dos horas de inicio se sepan y sean distintas
      if (leido.some((p) => p.pid === a.herramienta.pid && (!a.herramienta.inicio || !p.inicio || p.inicio === a.herramienta.inicio))) { no('el proceso que anotó el click sigue vivo'); continue; }
      const op = opcionesDeLaSesion({ casa, herramienta, arbol: leido, sesion });
      if (op.motivo) { no(op.motivo); continue; }
      const deLaVieja = opcionesDeLaVieja(casa, vieja);
      if (deLaVieja.motivo) { no(deLaVieja.motivo); continue; }
      op.banderas.settings.push(...deLaVieja.banderas.settings);
      op.banderas.pluginDirs.push(...deLaVieja.banderas.pluginDirs);
      // la retomada copia la conversación: la de esta sesión trae el click de la vieja. Un renglón falso en el registro de
      // retomadas no alcanza para heredar
      const lleva = llevaElClick(casa, sesion, a.tool_use_id);
      if (lleva.motivo || !lleva.trae) { no(lleva.motivo || `la conversación de esta sesión no trae el click de la sesión ${vieja}, y una retomada la copia`); continue; }
      // de la vieja a la que pide: si el cuadro volvió a aparecer después del click, lo que el dueño hizo ahí gana
      const despues = [sesion, ...cadena.slice(0, cadena.indexOf(vieja) + 1)];
      const selloDe = (s) => cuadro.sello.replace(` · sesión ${sesion} · `, ` · sesión ${s} · `);
      const volvio = despues.map((s) => ({ s, c: cuadroDespues(casa, s, selloDe(s), a.ts, a.tool_use_id) })).find((x) => x.c.motivo || x.c.volvio);
      if (volvio) { no(volvio.c.motivo || `el dueño ya vio este cuadro otra vez en la sesión ${volvio.s} después del click`); continue; }
      // la pestaña de la coordinadora muestra los cuadros de una sesión de fondo con el sello de esa sesión; una que no se
      // puede leer niega, no se saltea
      if (coordinadora && !SESION.test(String(coordinadora))) { no(`la coordinadora «${String(coordinadora).slice(0, 40)}» no es un id de sesión, y sin leer su pestaña no sé si el dueño ya vio el cuadro`); continue; }
      const enLaCoordinadora = coordinadora && coordinadora !== sesion
        ? despues.map((s) => cuadroDespues(casa, coordinadora, selloDe(s), a.ts, a.tool_use_id)).find((c) => c.motivo || c.volvio) : null;
      if (enLaCoordinadora) { no(enLaCoordinadora.motivo || `el dueño ya vio este cuadro otra vez en la sesión ${coordinadora} después del click`); continue; }
      // la vieja puede estar en dos carpetas de proyecto: vale la conversación que trae la respuesta del click
      const rutas = transcripcionesDe(casa, vieja).sort();
      if (!rutas.length) { no(`no encontré la conversación de la sesión ${vieja}`); continue; }
      const conRespuesta = rutas.map((r) => ({ ruta: r, donde: carpetaDelClick(r, a) }));
      const elegida = conRespuesta.find((x) => !x.donde.motivo) || conRespuesta[0];
      if (elegida.donde.motivo) { no(elegida.donde.motivo); continue; }
      const val = validarEnClaude(a, { casa, cwd, cuadro: armado.cuadro, destino: vieja, linea: op.linea, banderas: op.banderas, cwdAprobacion: elegida.donde.cwd, ruta: elegida.ruta });
      if (val && val.ok) return { ok: true, aprobacion: { ...a, heredadaDe: vieja }, via: 'click', plataforma: 'claude', heredadaDe: vieja };
      no((val && val.motivo) || 'no se pudo confirmar');
    }
  }
  return motivo ? { ok: false, motivo, de } : null;
}

/**
 * La hora del último «No» de la persona a una firma de control de la sesión `destino`; 0 sin ninguno. `owner-reject` lo anota
 * en el registro de esa sesión, lo corra quien lo corra (signature-list.js `rechazar`): así vale también si después cambia la
 * coordinadora. Tira si el registro o la hora de un «No» no se leen: no se sabe qué «Sí» anuló.
 */
function lastControlNo(casa, destino) {
  if (!SESION.test(String(destino))) throw new Error('la firma no dice para qué sesión es');
  const hours = leerSesion(casa, destino).filter((r) => r.tipo === 'no').map((r) => Date.parse(r.ts));
  if (!hours.every(Number.isFinite)) throw new Error(`no pude leer la hora de un «No» del dueño en las aprobaciones de la sesión ${destino}`);
  return Math.max(0, ...hours);
}

function buscarEnLaSesion({ casa, sesion, destino = sesion, cuadro, coordinadora = null, ahora = Date.now(), cwd, herramienta = null, validar, arbol, plataformas = ['claude'], enLaLista: dicho } = {}) {
  if (!SESION.test(String(sesion || ''))) return { ok: false, motivo: 'la firma no dice de qué sesión es' };
  if (!cuadro || !cuadro.pregunta || !cuadro.sello) return { ok: false, motivo: 'no pude armar el cuadro de esta firma' };
  const enLaLista = dicho === undefined ? firmaEnLaLista({ casa, cuadro, ahora }) : !!dicho;
  // un cuadro de sólo click vale en la pestaña que hace el trabajo: ni la coordinadora ni un mensaje escrito lo contestan
  const soloClick = !!cuadro.soloClick;
  // un cuadro de «click del dueño» lo contesta su click, también en la pestaña de la coordinadora confirmada: no un mensaje
  const sinMensaje = soloClick || !!cuadro.clickDelDueno;
  // un cambio de control se completa en la pestaña donde la persona hizo el click (T-2482): el dado en la coordinadora no le
  // sirve a la sesión que lo pidió, tampoco si Claude Code se lo negó a la coordinadora. Un «No» posterior lo anula
  const whereClicked = !!cuadro.whereClicked;
  const sesiones = [sesion, ...(!soloClick && !whereClicked && coordinadora && coordinadora !== sesion && SESION.test(coordinadora) ? [coordinadora] : [])];
  let candidatas = [];
  let lastNo = 0;
  try {
    for (const s of sesiones) candidatas.push(...leerSesion(casa, s).filter((r) => r.sesion === s));
    if (whereClicked) lastNo = lastControlNo(casa, destino);
  } catch (e) { return { ok: false, motivo: e.message, noLeida: true }; }
  const pide = new Set(Array.isArray(plataformas) ? plataformas : ['claude']);
  candidatas = candidatas.filter((r) => {
    const edad = ahora - Date.parse(r.ts);
    // un click o un «aprobado» no vence: vale una sola vez, para el cuadro que contesta. La constancia de la terminal de
    // Codex sí vence a los VENCE_MIN minutos, como dice quien la escribe
    const plataforma = plataformaDe(r);
    if (!(edad >= 0) || (plataforma === 'codex' && edad > VENCE_MIN * 60000) || usada(casa, r.id) || Date.parse(r.ts) <= lastNo) return false;
    if (!pide.has(plataforma)) return false;
    // la de Codex se confirma abajo, con su marca; vale sólo en la sesión que la nombra, no por la coordinadora
    if (plataforma === 'codex') return r.sesion === sesion;
    if (!(r.tipo === 'click' || (r.tipo === 'mensaje' && !sinMensaje))) return false;
    // la de la propia sesión la anotó el mismo proceso de la herramienta que firma: otra copia de la sesión (abierta con
    // `--resume` por un agente) no aprueba por ella
    return !herramienta || r.sesion !== sesion || ow().mismaHerramienta(r.herramienta, herramienta);
  }).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  // con la firma en la lista de la coordinadora, su vía es el cuadro de ella: un «aprobado» escrito en la propia pestaña no
  // la firma, valide o no (una sola vía, T-864)
  // la propia coordinadora, cuando pide ella la firma de otra sesión, firma también con su «aprobado»
  const escritoAca = (r) => r.tipo === 'mensaje' && r.sesion === sesion && r.sesion !== coordinadora;
  const descartados = enLaLista ? candidatas.filter(escritoAca).length : 0;
  if (descartados) candidatas = candidatas.filter((r) => !escritoAca(r));
  if (!candidatas.length && descartados) return { ok: false, motivo: VA_POR_LA_COORDINADORA };
  if (!candidatas.length) return { ok: false, motivo: soloClick ? 'no hay un click en el cuadro de esta pestaña sin usar'
    : sinMensaje ? 'no hay un click del dueño en el cuadro, en esta pestaña o en la de la coordinadora, sin usar'
      : whereClicked ? `no hay un click del dueño sin usar en el cuadro de esta pestaña${lastNo ? ', posterior a su último «No» a un cambio de control de la sesión' : ''}`
      : enLaLista ? 'no hay un click del dueño en el cuadro de la coordinadora sin usar'
        : 'no hay un click en el cuadro ni un «aprobado» tuyo sin usar' };
  // un «Sí» a esta misma firma y sesión con otro código: la fuente (el plan, el diff, el hallazgo) cambió después del cuadro
  const mismaFirma = cuadro.sello.slice(0, cuadro.sello.lastIndexOf('código '));
  // de qué firma es cada candidato: el click lo dice el sello con que termina su pregunta (el que pone `cuadroDe`; la
  // pregunta de otra firma puede citar este sello más adentro); la constancia de Codex, su sello; un «aprobado» escrito
  // no lo dice hasta validarlo
  const conPregunta = (a) => plataformaDe(a) !== 'codex' && a.tipo === 'click' && typeof a.pregunta === 'string';
  const conSello = (a) => plataformaDe(a) === 'codex' && typeof a.sello === 'string';
  const selloDe = (a) => (conSello(a) ? a.sello : conPregunta(a) ? selloAlFinal(a.pregunta) : null);
  // la constancia de Codex a esta firma y sesión es de esta firma con cualquier código: su motivo ya dice si cambió
  const deEstaFirma = (a) => (conSello(a) ? a.sello.startsWith(`${mismaFirma}código `) : selloDe(a) === cuadro.sello);
  const deOtroCodigo = (a) => !deEstaFirma(a) && String(selloDe(a) || '').startsWith(`${mismaFirma}código `);
  const cambio = candidatas.some((a) => a.tipo === 'click' && a.respuesta === APRUEBA && typeof a.pregunta === 'string'
    && String(selloAlFinal(a.pregunta) || '').startsWith(`${mismaFirma}código `) && selloAlFinal(a.pregunta) !== cuadro.sello);
  // no, si hay uno con el sello de esta firma: se valida, y su motivo dice por qué no vale
  if (cambio && !candidatas.some((a) => a.pregunta === cuadro.pregunta || deEstaFirma(a))) return { ok: false, motivo: LO_MOSTRADO_CAMBIO };
  const check = validar || ((a, ctx) => (a.tipo === 'click' && deOtraPregunta(a, { ...cuadro, casa })) || validarEnClaude(a, ctx));
  let leido = arbol;
  // el motivo que se muestra es el de esta firma: el de un click a otra firma confunde al buscar la causa
  let propio = null;
  let sinPregunta = null;
  let ajeno = null;
  // una lectura que falló (la transcripción, la configuración, los procesos) no es una negativa: no se sabe. Cuenta si el
  // candidato es de esta firma o no se sabe de cuál es (un «aprobado» escrito); uno de otra firma no dice nada de ésta
  let noLeida = false;
  // lo ya leído en esta búsqueda: dónde está la conversación de cada sesión, y sus renglones (`desdeElFinal`)
  const leidas = new Map();
  const falla = (a, dicho, sinLeer = false) => {
    if (sinLeer && (deEstaFirma(a) || !selloDe(a))) noLeida = true;
    // sin motivo, igual cuenta: si no, un click de esta firma que falla callado deja «son de otras firmas»
    const m = dicho || 'no se pudo confirmar';
    if (deEstaFirma(a)) propio = propio || m;
    // sin un sello legible (un «aprobado», un click cuya pregunta no termina en uno) no se sabe de qué firma es
    else if (!selloDe(a)) sinPregunta = sinPregunta || m;
    else ajeno = ajeno || m;
  };
  for (const a of candidatas) {
    if (plataformaDe(a) === 'codex') {
      const t = constanciaDeLaTerminal(a, { casa, cuadro });
      if (t.ok) return { ok: true, aprobacion: a, via: 'terminal', plataforma: 'codex' };
      falla(a, t.motivo, t.noLeida);
      continue;
    }
    const v = confirmarClick(a, { casa, sesion, cwd, cuadro, destino, herramienta, check, leidas,
      arbol: () => (leido === undefined ? (leido = ow().arbolDeLaPlataforma(undefined, process.platform, { pid: process.pid, herramientas: true })) : leido) });
    if (v && v.ok) return { ok: true, aprobacion: a, via: a.tipo, plataforma: plataformaDe(a) };
    falla(a, v && v.motivo, Boolean(v && v.noLeida));
  }
  // sin motivo del click de esta firma: uno a esta misma firma y sesión con otro código dice que lo mostrado cambió
  const clicks = candidatas.filter((a) => a.tipo === 'click').length;
  const deOtras = clicks === 1 ? 'no hay un click para esta firma: el click reciente es de otra firma'
    : `no hay un click para esta firma: los ${clicks} clicks recientes son de otras firmas`;
  // sin clicks, sólo constancias de Codex de otras firmas: su motivo, como hasta ahora
  const motivo = propio || (candidatas.some(deOtroCodigo) ? LO_MOSTRADO_CAMBIO : null) || sinPregunta
    || (clicks ? deOtras : ajeno);
  // el motivo propio de esta firma (un click suyo que no valió) va primero: el de la lista no lo tapa
  return { ok: false, motivo: `la aprobación no vale: ${(descartados && !propio ? VA_POR_LA_COORDINADORA : motivo) || 'no se pudo confirmar'}`, ...(noLeida ? { noLeida: true } : {}) };
}

/**
 * Un click o un «aprobado» de Claude Code, confirmado como el de una firma: el proceso que lo anotó (el de otra sesión,
 * por su archivo de sesión; el de esta sesión, entre los procesos vivos) y lo que dice la conversación (`validarEnClaude`:
 * que lo contestó la persona, que ningún gancho ajeno escucha el cuadro y que la pregunta es la mostrada). Lo usan el
 * freno (`buscarEnLaSesion`) y el pase de una decisión (owner-decisions.js `paseDelGuion`). `sesion`: la que pide;
 * `herramienta`: su proceso; `arbol`: una función que da los procesos de la máquina, leídos una sola vez. Devuelve lo que
 * dice `check`, o `{ ok: false, motivo, noLeida? }`.
 */
function confirmarClick(a, { casa, sesion, cwd, cuadro, destino, herramienta, arbol, leidas, check = (x, ctx) => validarEnClaude(x, ctx) } = {}) {
  let proceso = null;
  if (a.sesion !== sesion) {
    proceso = procesoQueLaAnoto({ a, arbol: arbol(), casa });
    if (!proceso.ok) return proceso;
  } else if (herramienta) {
    const leido = arbol();
    const p = (leido || []).find((x) => x.pid === herramienta.pid);
    // sin la línea del proceso no se miran los ganchos que suman sus banderas: la aprobación no se puede confirmar
    if (!p) return leido ? { ok: false, motivo: 'no encontré el proceso de la herramienta entre los procesos de la máquina' } : { ok: false, motivo: 'no pude leer los procesos de la máquina', noLeida: true };
    proceso = { linea: p.comando };
  }
  return check(a, { casa, cwd, cuadro, destino, linea: proceso && proceso.linea, cwdAprobacion: proceso && proceso.cwd, leidas });
}

/**
 * El click de la persona para el renglón `permiso` cuyo cuadro es `cuadro` (signature-list.js `cuadroDePermiso`): sólo un
 * click (nunca un «aprobado» escrito ni una delegación), anotado por la herramienta en la pestaña de la coordinadora
 * confirmada `coordinadora`, con su proceso vivo, sin usar, después de `desde` (la hora del renglón), contestando esa pregunta entera con «Sí, aprobar». Se confirma como cualquier click (`validarEnClaude`: la
 * transcripción y los ganchos que escuchan el cuadro), en la carpeta de la pestaña donde se contestó (sin ella, `carpeta`,
 * la del pedido). `{ ok, aprobacion }`
 * o `{ ok: false, motivo }`, con `noLeida` si una lectura falló. `validar` y `arbol`, para las pruebas. No la gasta: eso
 * lo hace quien decide (`consumir`), una sola vez.
 */
function buscarPermiso({ casa, cuadro, coordinadora, carpeta = null, desde = 0, ahora = Date.now(), arbol, validar } = {}) {
  if (!SESION.test(String(coordinadora || ''))) return { ok: false, motivo: 'no hay coordinadora confirmada' };
  if (!cuadro || !cuadro.pregunta || !cuadro.sello) return { ok: false, motivo: 'no pude armar el cuadro de este permiso' };
  let candidatas;
  try { candidatas = leerSesion(casa, coordinadora); } catch (e) { return { ok: false, motivo: e.message, noLeida: true }; }
  candidatas = candidatas.filter((r) => {
    const t = Date.parse(r.ts);
    return r.sesion === coordinadora && plataformaDe(r) === 'claude' && r.tipo === 'click' && r.respuesta === APRUEBA && r.pregunta === cuadro.pregunta
      && t >= desde && ahora - t >= 0 && !usada(casa, r.id);
  }).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  if (!candidatas.length) return { ok: false, motivo: 'no hay un click de la persona en el cuadro de este permiso' };
  const check = validar || ((a, ctx) => validarEnClaude(a, ctx));
  const leido = arbol === undefined ? ow().arbolDeLaPlataforma(undefined, process.platform, { pid: process.pid, herramientas: true }) : arbol;
  let motivo = null;
  let noLeida = false;
  for (const a of candidatas) {
    const p = procesoQueLaAnoto({ a, arbol: leido, casa });
    if (!p.ok) { motivo = motivo || p.motivo; noLeida = noLeida || Boolean(p.noLeida); continue; }
    // sin la carpeta de la pestaña, la del pedido: siempre se miran los ganchos de alguna carpeta, nunca ninguna
    const donde = p.cwd || carpeta || casa;
    const v = check(a, { casa, cwd: donde, cuadro: { ...cuadro, clickDelDueno: true }, destino: coordinadora, linea: p.linea, cwdAprobacion: donde });
    if (v && v.ok) return { ok: true, aprobacion: a };
    motivo = motivo || (v && v.motivo) || 'no se pudo confirmar';
    noLeida = noLeida || Boolean(v && v.noLeida);
  }
  return { ok: false, motivo: `el click no vale: ${motivo}`, ...(noLeida ? { noLeida: true } : {}) };
}

/**
 * Anota en qué está el freno de seguridad (en el archivo que nombra `TYCON_SAFETY_STAGE_FILE`, que pone el freno): si su
 * reloj lo corta, lo dice. Sin dónde anotarlo, no pasa nada.
 */
function anotarEtapa(texto, env = process.env) {
  const archivo = env.TYCON_SAFETY_STAGE_FILE;
  // sólo el archivo que nombra el freno (tycon-sg-etapa-<su número>), común y con un solo nombre, sin seguir un enlace y
  // sin esperar: la variable la puede traer cualquier comando, y el freno no pisa un archivo ajeno con su texto ni se
  // queda esperando una tubería
  if (!archivo || !/^tycon-sg-etapa-\d+$/.test(path.basename(String(archivo)))) return;
  let fd = null;
  try {
    fd = fs.openSync(archivo, fs.constants.O_WRONLY | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0), 0o600);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) return;
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, String(texto).slice(0, 200), 0);
  } catch (_) { /* el corte dice lo de siempre */ } finally { if (fd !== null) try { fs.closeSync(fd); } catch (_) { /* nada que cerrar */ } }
}

/**
 * La confirmación con lo que deja Claude Code: la transcripción de la sesión donde se aprobó y, para el click, los
 * ganchos que escuchan el cuadro, en la carpeta de la firma y en la de la pestaña donde se contestó (`cwdAprobacion`).
 * `linea`: la del proceso de la herramienta que lo mostró. El «aprobado» sólo tiene que traer el sello: el texto lo
 * escribió el agente, y lo que lo ata a esta firma es el sello.
 */
function validarEnClaude(a, { casa = os.homedir(), cwd, cuadro, destino, linea, banderas = null, cwdAprobacion, env, casaDelAmbiente, ruta: dada = null, leidas } = {}) {
  // `ruta`: la conversación ya elegida (la que trae la respuesta, cuando la sesión está en dos carpetas)
  const ruta = dada || (leidas && leidas.get(a.sesion)) || transcripcionDe(casa, a.sesion);
  if (leidas) leidas.set(a.sesion, ruta);
  if (!ruta) {
    const otra = transcripcionEnOtraCasa(casa, a.sesion, { ...(env ? { env } : {}), ...(casaDelAmbiente !== undefined ? { casaDelAmbiente } : {}) });
    return { ok: false, motivo: otra || `no encontré la transcripción de la sesión ${a.sesion}`, noLeida: true };
  }
  let mb = null;
  try { mb = fs.statSync(ruta).size / (1024 * 1024); } catch (_) { mb = null; }
  const tamano = mb === null ? '' : mb < 1 ? ', de menos de 1 MB' : `, de ${Math.round(mb)} MB`;
  anotarEtapa(`confirmando ${a.tipo === 'mensaje' ? 'el «aprobado»' : 'el click'} en la conversación de la sesión${tamano}`);
  if (a.tipo === 'mensaje') return mensajeEnLaTranscripcion(ruta, a, { sello: cuadro.sello, destino, pregunta: cuadro.pregunta, leidas });
  for (const c of [...new Set([cwd, cwdAprobacion].filter(Boolean))]) {
    const e = escuchasDelCuadro({ casa, cwd: c, linea, banderas });
    if (e.ilegibles.length) return { ok: false, motivo: `no pude leer ${e.ilegibles[0]}, y sin leerla no sé si un gancho contestó el cuadro`, noLeida: true };
    if (e.ajenos.length) return { ok: false, motivo: `un gancho que no es del arnés escucha el cuadro (${e.ajenos[0].evento} en ${e.ajenos[0].archivo}): mientras esté, el click no vale; ${cuadro && (cuadro.soloClick || cuadro.clickDelDueno) ? 'sacá ese gancho; mientras tanto, como último recurso, queda la terminal' : 'escribí «aprobado»'}` };
  }
  return clickEnLaTranscripcion(ruta, a, { pregunta: cuadro.pregunta, opciones: cuadro.opciones, descripciones: cuadro.descripciones, sello: cuadro.sello, casa });
}

module.exports = { rutaComparable, ganchoDelArnesSinArchivo, esAlto, FIRMAS_QUE_SE_VEN_ENTERAS, VENCE_MIN, anotarEtapa, ENVUELTO, esAvisoDeLaApp, sinAvisoDeLaApp, textoTrasElAvisoDeLaApp, PERMITIDOS, TIPEADO, turnoDeLaPersona, APRUEBA, NIEGA, PREGUNTA_CAMBIADA, OPCIONES_CAMBIADAS, LO_MOSTRADO_CAMBIO, LARGO_EN_TELEFONO, DETALLE_TITULO, carpeta, esAprobacion, mensajeDeLaPersona, respuestaDelCuadro, respuestasDelCuadro, aprobadasDelCuadro, selloDeModo, modosDelCuadro, cuadroDe, recortar, sinRutas, sinNombresTecnicos, renglonDelTope, notasDelCuadro, traeElSello, lanzadoPorLaHerramienta, lanzadoPorLaMarca,
  anotar, leerSesion, usada, consumir, devolver, transcripcionDe, transcripcionEnOtraCasa, fraseTipeadaReciente, dichoPorLaPersona, respuestaEncolada, SIN_MENSAJES_DE_LA_PERSONA, controlRemotoDelProceso, mensajeEnLaTranscripcion, clickEnLaTranscripcion, capas, hooksDePlugins, ganchosDelEncabezado, banderasDe, alcanzaAlCuadro, esPermitido,
  escuchasDelCuadro, procesoQueLaAnoto, coordinadoraConfirmada, buscar, FIRMAS_HEREDABLES, VA_POR_LA_COORDINADORA, buscarPermiso, validarEnClaude, confirmarClick, plataformaDe, constanciaDeLaTerminal };
