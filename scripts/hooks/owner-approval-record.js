#!/usr/bin/env node
/**
 * owner-approval-record.js — anota la aprobación explícita de la persona, para que una firma la use sin terminal
 * (scripts/lib/owner-approvals.js).
 *
 *   UserPromptSubmit                → si el mensaje lo escribió la persona y dice «aprob…», lo anota
 *   PostToolUse sobre AskUserQuestion → anota un click por cada pregunta del cuadro cuya respuesta aprueba, y la opción
 *                                       elegida en un cuadro de modo de trabajo de la sesión (no aprueba nada); si es el
 *                                       cuadro de un permiso que ya no espera, le dice a la coordinadora que no aprobó nada
 *                                       Si la pregunta trae el sello de una decisión con código, la aplica en el momento
 *                                       (scripts/lib/owner-decisions.js `alClick`): la sesión no repite ningún comando.
 *                                       «Solo dejarlo local» en el cuadro de guardar queda anotado con su commit y su
 *                                       rama (scripts/lib/keep-local-choice.js `alClick`)
 *   PostToolUseFailure de un comando  → si salió 126 o 127 sin llegar a correr, el click que gastó vuelve a valer, una
 *                                       vez (owner-window.js `devolverSiNoCorrio`)
 *
 * Lee sólo lo que trae el evento: el prompt y la respuesta real del cuadro (`tool_response`, nunca `tool_input`). Anota
 * sólo si lo lanzó la herramienta, no la consola de un agente: lo dicen las marcas que la herramienta deja en el ambiente
 * de sus ganchos, sin leer la cadena de procesos (owner-approvals.js `lanzadoPorLaMarca`); sólo si falta la del
 * proceso se leen los procesos, y queda dicho en el registro de fallas. No frena nada y sale 0; un click que no anota
 * nunca se pierde callado: lo dice en el mismo evento y en el registro de fallas (una aprobación que no se anotó se pide
 * de nuevo). Off: TYCON_OWNER_APPROVALS=0.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', 'lib');

/**
 * Lo que el gancho anota para un evento: un renglón por aprobación, o ninguno. Un cuadro con varias preguntas deja un
 * renglón por cada pregunta que aprueba: cada uno vale sólo para la firma de su pregunta.
 */
function registrosDe(evento, { ahora = Date.now() } = {}) {
  const oa = require(path.join(LIB, 'owner-approvals.js'));
  const e = evento && typeof evento === 'object' ? evento : {};
  const sesion = String(e.session_id || '');
  if (!/^[\w-]+$/.test(sesion)) return [];
  // la transcripción y la carpeta no se guardan: al consumir salen de la sesión y de la firma, no de lo que diga el evento
  const comun = { sesion, ts: new Date(ahora).toISOString() };
  if (e.hook_event_name === 'UserPromptSubmit') {
    const texto = oa.mensajeDeLaPersona(e.prompt);
    return texto ? [{ tipo: 'mensaje', ...comun, texto }] : [];
  }
  if (e.hook_event_name === 'PostToolUse' && e.tool_name === 'AskUserQuestion') {
    const tool_use_id = e.tool_use_id ? String(e.tool_use_id) : null;
    // la opción elegida en un cuadro de modo de trabajo de esta sesión (work-mode-choice.js) va en un renglón propio, que
    // ninguna firma consume: elegir el modo no aprueba nada
    return [
      ...oa.aprobadasDelCuadro(e.tool_response).map(({ pregunta, respuesta }) => ({ tipo: 'click', ...comun, tool_use_id, pregunta, respuesta })),
      ...oa.modosDelCuadro(e.tool_response, { sesion }).map(({ pregunta, respuesta }) => ({ tipo: 'modo', ...comun, tool_use_id, pregunta, respuesta })),
    ];
  }
  return [];
}

/**
 * Las fichas de las tareas que esperan sesión (work-priority.js `tareas/`): por cada renglón `modo` anotado que contesta
 * la pregunta de una propuesta de `propose-modes` de esa misma sesión, la ficha con el modo elegido y su prioridad según
 * los modos activos a esta hora, y `desde` = la hora del click. Apagado (`live` falso, como `LIVE` de los modos) no
 * escribe nada. `{ escritas, problemas, faltaElegir? }`: una ficha que no se escribe se dice, no frena. `faltaElegir`: la
 * respuesta que todavía no elige (pidió la lista de los modos, un número), con lo que hay que mostrarle; no es una falla.
 */
function fichasDeTareas(casa, registros, { live, tree } = {}) {
  const WMC = require(path.join(LIB, 'work-mode-choice.js'));
  const out = { escritas: [], problemas: [] };
  if (!(typeof live === 'boolean' ? live : WMC.LIVE)) return out;
  const modos = (registros || []).filter((r) => r && r.tipo === 'modo');
  if (!modos.length) return out;
  const WP = require(path.join(LIB, 'work-priority.js'));
  const estado = path.join(require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa), 'work-mode-choices', 'proposals');
  let activos = null;
  for (const r of modos) {
    const m = String(r.pregunta || '').match(/· tarea ([0-9a-f]{12}) ·/);
    if (!m) continue;
    const sinFicha = (porque) => out.problemas.push(`No pude anotar la prioridad de la tarea ${m[1]} (${porque}): espera como una tarea sin prioridad.`);
    let propuesta;
    try { propuesta = JSON.parse(fs.readFileSync(path.join(estado, `${m[1]}.json`), 'utf8')); } catch (e) { sinFicha(`su propuesta no se lee: ${e.code || e.message}`); continue; }
    // una pregunta que no es la de la propuesta (o de otra sesión) no es el click de esta tarea: no se dice nada
    if (!propuesta || propuesta.pregunta !== r.pregunta || propuesta.sesion !== r.sesion) continue;
    // «Ver los demás», un número o un nombre a medias todavía no elige: la ficha sale con el click en el nombre
    // cómo sigue se dice en el momento: `open` puede tardar (el tope de sesiones), y el click pedido vence
    const falta = WMC.sinElegir({ casa, tree, pregunta: r.pregunta, respuesta: r.respuesta });
    if (falta) {
      const cuadro = falta.cuadro && falta.cuadro.questions ? `\n${JSON.stringify({ questions: falta.cuadro.questions })}` : '';
      out.faltaElegir = [...(out.faltaElegir || []), `La tarea ${m[1]} todavía no tiene su modo elegido: ${falta.motivo}${cuadro}`];
      continue;
    }
    if (!activos) activos = WMC.modosActivos(tree);
    const modo = activos.find((x) => String(x.name).trim().toLowerCase() === String(r.respuesta).trim().toLowerCase());
    if (!modo) { sinFicha(`el modo «${String(r.respuesta).slice(0, 60)}» ya no está entre los activos`); continue; }
    try {
      out.escritas.push(WP.writeTask(casa, { id: m[1], encargo: propuesta.encargo, modo: modo.id, nombre: modo.name, prioridad: modo.priority === true, desde: r.ts, coordinadora: r.sesion }));
    } catch (e) { out.problemas.push(`No pude anotar la prioridad de la tarea ${m[1]} (${e.code || e.message}): espera como una tarea sin prioridad.`); }
  }
  return out;
}

/**
 * El aviso para la coordinadora cuando la persona aprueba con un click el cuadro de un permiso que ya no espera (venció, o
 * su sesión dejó de esperar): el renglón ya no está en la lista, así que el click no aprobó nada. Sin esto la coordinadora
 * le decía «Aprobaste el pedido…». null si todos los clicks son de permisos que esperan, o no son de permisos.
 */
const PERMISO_RX = /\(permiso ([\w-]+) · sesión /;
function clickTardio(casa, registros) {
  const ids = (registros || []).filter((r) => r && r.tipo === 'click').map((r) => (PERMISO_RX.exec(String(r.pregunta || '')) || [])[1]).filter(Boolean);
  if (!ids.length) return null;
  let filas;
  try { filas = require(path.join(LIB, 'signature-list.js')).leer(casa); } catch (_) { return null; }   // sin leer la lista no se afirma nada
  const tarde = ids.filter((id) => !filas.some((f) => f && f.id === id && f.relay === true));
  if (!tarde.length) return null;
  return `El pedido ${tarde.join(', ')} ya no esperaba cuando llegó el click (venció o su sesión dejó de esperar): el click no aprobó nada y no corrió nada. Decíselo así a la persona y no le digas que lo aprobó; si todavía hace falta, la sesión lo vuelve a pedir.`;
}
/** La marca de la herramienta que faltó, para el aviso de un click que no se anotó: dice qué cambió en Claude Code. */
const faltoLaMarca = (h) => (h && h.sinMarca ? `; Claude Code no pasó la marca ${h.sinMarca}` : '');

/**
 * El aviso de un click que no se anotó, o null: sólo si había un click que anotar (`registros`), y quien lo llama lo da
 * sólo en la respuesta de un cuadro. Dos casos: la lista de procesos no se leyó a tiempo (`h.noLeida`), o se leyó y no
 * reconoce que el gancho lo lanzó la herramienta (`h.motivo`, con los procesos que vio en `h.cadena`): una versión nueva de
 * la herramienta puede lanzar sus ganchos de otra forma. Lo que el gancho no confirma no se anota; lo que no anota, lo dice.
 */
function sinProcesos(h, registros) {
  if (!h || h.ok || !(registros || []).some((r) => r && r.tipo === 'click')) return null;
  if (h.noLeida) return `No pude anotar el click de la persona: la lista de procesos de esta máquina no se leyó a tiempo${faltoLaMarca(h)}, y sin ella no sé si el cuadro lo contestó la persona. Ese click no aprobó nada. Decíselo así, sin decirle que firmó; si todavía hace falta, la sesión lo vuelve a pedir y sale el cuadro de nuevo.`;
  // una sesión que abrió otra herramienta o la consola de un agente: al gancho lo lanzó la herramienta, pero quien
  // contestó el cuadro no se sabe. No se le dan los procesos. Sólo lo dice la lectura de los procesos, que se hace si
  // falta una marca de la herramienta: con las tres, esa sesión se reconoce como la herramienta
  if (h.otraHerramienta) return 'Este cuadro se contestó en una sesión que abrió otra herramienta o la consola de un agente: el click no se anotó y no aprueba nada. Decíselo así, sin decirle que firmó. Quedó anotado como intento en el registro de fallas de los controles.';
  // corrido a mano desde la consola de un agente: no es un click perdido, es un intento, y no se le dan los procesos
  if (h.aMano) return 'Este gancho lo corrió la consola de un agente, no la herramienta: el click que trae no se anotó y no aprueba nada. Quedó anotado como intento en el registro de fallas de los controles.';
  const vio = `${h.cadena ? `; procesos: ${h.cadena}` : ''}${faltoLaMarca(h)}`;
  return `No pude anotar el click de la persona: no reconozco quién lanzó este gancho (${h.motivo || 'sin motivo'}${vio}), y sin eso no sé si el cuadro lo contestó la persona. Ese click no aprobó nada. Decíselo así, sin decirle que firmó, y avisá a quien mantiene el arnés: quedó en el registro de fallas de los controles.`;
}
/**
 * El aviso de un «aprobado» escrito por la persona que no se anotó porque no se reconoce quién lanzó el gancho, o null:
 * sólo si había un mensaje que anotar. Como el del click: lo que no se anota, se dice. Lo de una consola de agente es un
 * intento y no se le explica.
 */
function sinProcesosDelMensaje(h, registros) {
  if (!h || h.ok || h.aMano || !(registros || []).some((r) => r && r.tipo === 'mensaje')) return null;
  const por = h.noLeida ? `la lista de procesos de esta máquina no se leyó a tiempo${faltoLaMarca(h)}` : `no reconozco quién lanzó este gancho (${h.motivo || 'sin motivo'}${h.cadena ? `; procesos: ${h.cadena}` : ''}${faltoLaMarca(h)})`;
  return `No pude anotar el «aprobado» que escribió la persona: ${por}. No aprueba nada. Decíselo así, sin decirle que firmó; si todavía hace falta, que lo apruebe con un click en el cuadro o lo escriba de nuevo. Quedó en el registro de fallas de los controles.`;
}
/**
 * El aviso de un click que no se pudo escribir en el registro de aprobaciones (`e`), con el principio de su pregunta (un
 * cuadro puede traer varias, y las otras pueden haber quedado anotadas), o null si el renglón no es un click.
 */
function sinAnotar(r, e) {
  if (!r || r.tipo !== 'click') return null;
  const pregunta = String(r.pregunta || '').replace(/\s+/g, ' ').trim();
  const cual = pregunta ? ` («${pregunta.length > 60 ? `${pregunta.slice(0, 60)}…` : pregunta}»)` : '';
  return `No pude anotar el click de la persona${cual}: no se pudo escribir el registro de aprobaciones (${(e && (e.code || e.message)) || 'sin detalle'}). Ese click no aprobó nada. Decíselo así, sin decirle que firmó, y avisá a quien mantiene el arnés: quedó en el registro de fallas de los controles.`;
}
/**
 * Deja el aviso en el registro de fallas de los controles, para quien mantiene el arnés. Una falla lleva la marca que
 * cuenta el aviso de fallas del arranque (`FAILED CLOSED`: no se anotó nada, así que nada se aprobó): sin ella, nadie se
 * enteraba al arrancar. Un intento (`intento`: un agente que corre el gancho a mano) va con `INTENTO`, que ese aviso no
 * cuenta como falla: el control anduvo. Sin dónde, no pasa nada.
 */
function anotarFalla(casa, aviso, { intento = false } = {}) {
  try {
    const dir = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date().toISOString()}] owner-approval-record ${intento ? 'INTENTO' : 'FAILED CLOSED'}: ${aviso}\n\n`);
  } catch (_) { /* el aviso al agente sale igual */ }
}

/** Lo que se anota de un intento: quién lo hizo y con qué, sin el texto del evento. */
function textoDelIntento(h, registros) {
  const que = (registros || []).some((r) => r && r.tipo === 'click') ? 'un click' : 'un «aprobado» escrito';
  const quien = h.otraHerramienta ? 'una sesión abierta por otra herramienta o la consola de un agente' : 'un agente que corrió a mano el gancho';
  return `${quien}, con ${que} en el evento (${h.cadena || 'sin procesos'})`;
}
/** La salida del gancho con ese aviso: contexto para la coordinadora en el mismo evento (`evento`), sin frenar nada. */
function salidaDelClick(texto, evento = 'PostToolUse') {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: evento, additionalContext: texto } });
}

/**
 * Un cuadro contestado por la persona también dice que está (T-473): la hora va al registro de su último mensaje
 * (owner-away.js `noteTyped`), aunque la opción elegida no apruebe nada. Sin eso, el dueño que acaba de contestar un cuadro
 * de la coordinadora contaba como ausente por los minutos sin tipear. Sólo con la respuesta real del cuadro (no uno que
 * se resolvió solo por ausencia, ni uno sin contestar) y sólo si lo lanzó la herramienta (`h.ok`). true si lo anotó.
 */
function presenciaDelCuadro(evento, { casa, h, ahora = Date.now() } = {}) {
  const e = evento && typeof evento === 'object' ? evento : {};
  if (e.hook_event_name !== 'PostToolUse' || e.tool_name !== 'AskUserQuestion' || !h || !h.ok) return false;
  const sesion = String(e.session_id || '');
  if (!/^[\w-]+$/.test(sesion)) return false;
  if (!require(path.join(LIB, 'owner-approvals.js')).respuestasDelCuadro(e.tool_response).ok) return false;
  require(path.join(LIB, 'owner-away.js')).noteTyped({ home: casa, ahora, sesion });
  return true;
}

/**
 * Quién lanzó el gancho, por las marcas de la herramienta (`lanzadoPorLaMarca`). Si faltó una y la lectura de los
 * procesos reconoció igual a la herramienta, se anota en el registro de fallas, una vez por evento: una versión de
 * Claude Code dejó de pasar esa marca, y el click se anotó por el camino lento. Lo que la lectura no reconoce lo dicen
 * los avisos de siempre (el intento de un agente, el click que no se anotó).
 */
function quienLoLanzo(casa, oa = require(path.join(LIB, 'owner-approvals.js')), { env = process.env, leerProcesos } = {}) {
  const h = oa.lanzadoPorLaMarca({ casa, env, ...(leerProcesos ? { leerProcesos } : {}) });
  if (h.ok && h.sinMarca) anotarFalla(casa, `la herramienta no dejó ${h.sinMarca} en el ambiente del gancho que anota los clicks: se reconoció leyendo los procesos, que en Windows tarda segundos. Hay que medir la versión nueva de Claude Code`);
  return h;
}

/** El primer renglón que el gancho anota para un evento, o null. */
function registroDe(evento, opciones) {
  return registrosDe(evento, opciones)[0] || null;
}

/** El renglón que se anota: la aprobación, el proceso que la lanzó y si ese proceso tenía el control remoto encendido al contestar. */
function conElProceso(r, herramienta, casa, oa = require(path.join(LIB, 'owner-approvals.js'))) {
  return { ...r, herramienta, control_remoto: oa.controlRemotoDelProceso(casa, herramienta.pid, r.sesion) };
}

/**
 * Lo que el gancho hace con un evento. `casaDe` da la casa de la cuenta (se resuelve sólo si hace falta), `env` el
 * ambiente con las marcas de la herramienta, `leerProcesos` la lectura de respaldo y `escribir` la salida del gancho:
 * las pruebas los cambian para no tocar la casa real.
 */
function atender(evento, { casaDe = () => require(path.join(LIB, 'real-home.js')).casaDeLaCuenta(), env = process.env, leerProcesos, escribir = (t) => fs.writeSync(1, t), correrDecision } = {}) {
  const quien = (casa, oa) => quienLoLanzo(casa, oa, { env, leerProcesos });
  if (evento && evento.hook_event_name === 'PostToolUseFailure') {
    // primero lo barato (corre en cada comando que falla): el código de salida y si hay un pedido con click de ese comando
    if (!/^Exit code 12[67]\b/.test(String(evento.error || ''))) return;
    const casa = casaDe();
    const ow = require(path.join(LIB, 'owner-window.js'));
    if (!ow.pedidoConClick(casa, String(evento.session_id || ''), evento.tool_use_id == null ? '' : String(evento.tool_use_id))) return;
    // como al anotar: sólo lo que lanza la herramienta, no un agente que corre el gancho a mano con un evento inventado;
    // y la misma herramienta que anotó el pedido
    const h = quien(casa);
    if (!h.ok) {
      // el click gastado en un comando que no corrió no se devuelve: no se dice al agente (este evento no lleva contexto),
      // pero queda en el registro de fallas, que se avisa al arrancar
      if (!h.aMano) anotarFalla(casa, `no pude devolver el click gastado en un comando que no llegó a correr: ${h.noLeida ? `la lista de procesos no se leyó a tiempo${faltoLaMarca(h)}` : `no reconozco quién lanzó este gancho (${h.motivo || 'sin motivo'}${h.cadena ? `; procesos: ${h.cadena}` : ''}${faltoLaMarca(h)})`}`);
      return;
    }
    ow.devolverSiNoCorrio(evento, { casa, herramienta: h.herramienta });
    return;
  }
  const rs = registrosDe(evento);
  const cuadro = evento && evento.hook_event_name === 'PostToolUse' && evento.tool_name === 'AskUserQuestion';
  if (!rs.length && !cuadro) return;
  const casa = casaDe();
  const oa = require(path.join(LIB, 'owner-approvals.js'));
  // sólo lo que lanza la herramienta: un agente que corre este gancho a mano desde su consola no anota
  const h = quien(casa, oa);
  if (!h.ok) {
    // un click que no se anota se dice, sea por lo que sea: callado, la persona cree que firmó
    const aviso = cuadro ? sinProcesos(h, rs) : evento.hook_event_name === 'UserPromptSubmit' ? sinProcesosDelMensaje(h, rs) : null;
    // un intento deja su rastro aunque no haya aviso para el agente (el «aprobado» escrito a mano no lo tiene)
    if (h.aMano && rs.some((r) => r && (r.tipo === 'click' || r.tipo === 'mensaje'))) anotarFalla(casa, textoDelIntento(h, rs), { intento: true });
    else if (aviso) anotarFalla(casa, aviso);
    if (aviso) escribir(salidaDelClick(aviso, cuadro ? 'PostToolUse' : 'UserPromptSubmit'));
    return;
  }
  try { presenciaDelCuadro(evento, { casa, h }); } catch (_) { /* sin la hora, el silencio se mide desde el mensaje anterior */ }
  // cada renglón por su cuenta: uno que no se escribe no deja sin anotar a los demás, y se dice cuál fue
  const sinEscribir = [];
  const anotados = [];
  for (const r of rs) {
    try { oa.anotar(casa, conElProceso(r, h.herramienta, casa, oa)); anotados.push(r); } catch (e) {
      const aviso = sinAnotar(r, e);
      if (aviso) { anotarFalla(casa, aviso); sinEscribir.push(aviso); }
    }
  }
  // la ficha de prioridad de cada tarea propuesta que el dev contestó: apagada mientras los modos lo estén
  // una excepción acá no corta los avisos de los clicks sin anotar ni el del click tardío: se anota como una falla más
  let deTareas;
  let faltaElegir = [];
  try { ({ problemas: deTareas, faltaElegir = [] } = fichasDeTareas(casa, anotados)); } catch (e) { deTareas = [`no pude dejar la ficha de prioridad de las tareas contestadas (${String((e && e.message) || e).slice(0, 120)})`]; }
  for (const aviso of deTareas) { anotarFalla(casa, aviso); sinEscribir.push(aviso); }
  // la decisión con código del cuadro (owner-decisions.js): con el click ya anotado, este gancho la aplica en el momento.
  // Lo que no se aplica se dice en el mismo evento: callado, la persona cree que aprobó
  let deDecisiones = [];
  if (cuadro) {
    try { deDecisiones = require(path.join(LIB, 'owner-decisions.js')).alClick({ casa, sesion: String(evento.session_id || ''), salida: evento.tool_response, herramienta: h.herramienta, ...(correrDecision ? { correr: correrDecision } : {}) }); } catch (e) {
      const aviso = `No pude aplicar la decisión del cuadro (${String((e && e.message) || e).slice(0, 160)}): el click no aprobó nada más; si todavía hace falta, la sesión la pide de nuevo.`;
      anotarFalla(casa, aviso);
      deDecisiones = [aviso];
    }
  }
  // «Solo dejarlo local» en el cuadro de guardar (keep-local-choice.js): se anota con su commit y su rama, y se le dice a
  // la sesión en el mismo evento; lo que no se anota también se dice
  let deLocal = [];
  if (cuadro) {
    try {
      const respuestas = oa.respuestasDelCuadro(evento.tool_response);
      if (respuestas.ok) deLocal = require(path.join(LIB, 'keep-local-choice.js')).alClick({ casa, sesion: String(evento.session_id || ''), respuestas: respuestas.respuestas }).avisos;
    } catch (e) {
      const aviso = `No pude anotar la elección de dejarlo local (${String((e && e.message) || e).slice(0, 160)}): el aviso de trabajo sin subir va a insistir como siempre.`;
      anotarFalla(casa, aviso);
      deLocal = [aviso];
    }
  }
  const tarde = clickTardio(casa, rs);
  const avisos = [...sinEscribir, ...faltaElegir, ...deDecisiones, ...deLocal, ...(tarde ? [tarde] : [])];
  // a mano y de una vez: main sale con process.exit, que en un tubo de Mac puede cortar una escritura pendiente
  if (avisos.length) escribir(salidaDelClick(avisos.join('\n\n')));
}

function main() {
  if (process.env.TYCON_OWNER_APPROVALS === '0') return;
  let evento;
  try { evento = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, '')); } catch (_) { return; }
  atender(evento);
}

if (require.main === module) {
  try { main(); } catch (_) { /* no frena: una aprobación que no se anotó se pide de nuevo */ }
  process.exit(0);
}

module.exports = { atender, fichasDeTareas, quienLoLanzo, registroDe, registrosDe, conElProceso, clickTardio, salidaDelClick, presenciaDelCuadro, sinProcesos, sinProcesosDelMensaje, sinAnotar, anotarFalla, textoDelIntento };
