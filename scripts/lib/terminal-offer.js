'use strict';
/**
 * terminal-offer.js — reconoce un comando de firma por terminal en lo que la coordinadora le escribe al dueño, o en lo
 * que una sesión le manda a la coordinadora para el dueño (T-453).
 *
 * Por qué: al dueño le llegaban comandos para correr en su terminal (`resume-autonomy --terminal`, la constancia de
 * controles) cuando la firma tenía su cuadro. Los frenos ya no se los ofrecen a la sesión; esto avisa si igual se escapa
 * uno. Es un aviso: no frena ni firma, y un texto que sólo nombra la palabra «terminal» no cuenta. Lo que sí va por la
 * terminal (la emergencia y la contraseña del Mac) tampoco cuenta.
 *
 * Lo usa el gancho de la coordinadora (scripts/hooks/coordination-notice.js) en cada mensaje que le llega.
 */
const fs = require('fs');

// lo que sí se firma en la terminal: la emergencia y lo que pide la contraseña del Mac
const LEGITIMO = /harness\.js\s+sign\s+emergency\b|install-guard\.command|\bsudo\b/;
// un comando de firma: un guion del arnés con --terminal, la constancia de controles (por su guion de bash o por su
// entrada de node, la forma de Windows) o una firma del catálogo
const FORMAS = [
  /[\w./~-]*\.(?:js|sh)\b[^\n`]*?\s--terminal\b/,
  /run-base-controls(?:\.sh|-window\.js)['"]?\s+approve\b/,
  /harness\.js\s+sign\s+[\w:-]+/,
];
// cuánto del final de la transcripción se lee: el turno anterior entra de sobra
const COLA_BYTES = 1024 * 1024;
const LARGO = 120;
// los canales por los que la coordinadora le escribe al dueño fuera del chat
const CANAL = /telegram|SendUserFile|PushNotification|slack|teams|mail/i;

/** ¿Es una de las firmas que sí van por la terminal (la emergencia, o lo que pide la contraseña del Mac)? */
function vaPorLaTerminal(texto) {
  return LEGITIMO.test(String(texto || ''));
}

// las carpetas delante del guion con que empieza la cita, y la comilla que cerraba su ruta: la cita lo nombra sin ellas,
// así una ruta larga no se come las 120 letras y la cita sigue diciendo qué firma es. Sólo el del principio: una
// dirección o una ruta en un argumento quedan como están
const CARPETAS_DEL_GUION = /^(?:[\w.~-]*[\\/])+(?=[\w.-]+\.(?:js|sh)\b)/;
const COMILLA_DEL_GUION = /^([\w.-]+\.(?:js|sh))['"]/;
// cuánto de la cita se mira antes de recortarla: con un renglón larguísimo (un aviso que va como JSON en un solo
// renglón) el recorte no lee más que esto
const TRAMO = 4096;

/**
 * Los comandos de firma por terminal que trae `texto`, cada uno con el guion del principio nombrado sin carpetas y
 * cortado a 120 letras. Vacío si no trae ninguno.
 */
function ofertas(texto) {
  const vistos = [];
  for (const renglon of String(texto || '').split(/\n|`/)) {
    if (LEGITIMO.test(renglon)) continue;
    for (const f of FORMAS) {
      const m = f.exec(renglon);
      if (m) { vistos.push(m[0].trim().slice(0, TRAMO).replace(CARPETAS_DEL_GUION, '').replace(COMILLA_DEL_GUION, '$1').slice(0, LARGO)); break; }
    }
  }
  return vistos;
}

/** Los renglones de la cola de la transcripción, leídos; los que no son JSON se saltean. [] si no se puede leer. */
function cola(ruta) {
  let fd;
  try {
    fd = fs.openSync(ruta, 'r');
    const tam = fs.fstatSync(fd).size;
    const desde = Math.max(0, tam - COLA_BYTES);
    const buf = Buffer.alloc(tam - desde);
    fs.readSync(fd, buf, 0, buf.length, desde);
    const lineas = buf.toString('utf8').split('\n');
    if (desde > 0) lineas.shift();
    return lineas.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter((r) => r && typeof r === 'object');
  } catch (_) { return []; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) { /* nada */ } }
}

const contenido = (r) => (r && r.message ? r.message.content : null);
// un mensaje de la persona: de tipo user, que no es un resultado de herramienta ni un renglón meta
function esDeLaPersona(r) {
  if (!r || r.type !== 'user' || r.isMeta === true) return false;
  if (r.origin && r.origin.kind && r.origin.kind !== 'human') return false;
  const c = contenido(r);
  if (typeof c === 'string') return true;
  return Array.isArray(c) && c.length > 0 && !c.some((b) => b && b.type === 'tool_result');
}

/** Lo que la coordinadora le dijo al dueño en su turno anterior: el texto, y lo que mandó por un canal de avisos. */
function loQueDijo(registros) {
  let i = registros.length - 1;
  while (i >= 0 && !esDeLaPersona(registros[i])) i--;
  const textos = [];
  for (const r of registros.slice(i + 1)) {
    if (!r || r.type !== 'assistant' || !Array.isArray(contenido(r))) continue;
    for (const b of contenido(r)) {
      if (!b) continue;
      if (b.type === 'text') textos.push(String(b.text || ''));
      else if (b.type === 'tool_use' && CANAL.test(String(b.name || ''))) textos.push(JSON.stringify(b.input || {}));
      else if (b.type === 'tool_use' && b.name === 'Bash' && /notify\.js/.test(String((b.input && b.input.command) || ''))) textos.push(String(b.input.command));
    }
  }
  return textos.join('\n');
}

const MENSAJE = /<cross-session-message\b([^>]*)>([\s\S]*?)<\/cross-session-message>/g;

/**
 * El aviso para la coordinadora, o null. `prompt`: el mensaje que le llega ahora (si es de otra sesión y trae un comando
 * de firma por terminal, se avisa); `transcript`: su conversación, para mirar lo que le dijo al dueño en el turno anterior.
 */
function aviso({ transcript, prompt } = {}) {
  const lineas = [];
  for (const m of String(prompt || '').matchAll(MENSAJE)) {
    const o = ofertas(m[2]);
    if (!o.length) continue;
    const nombre = (/from-name="([^"]*)"/.exec(m[1]) || [])[1] || 'otra sesión';
    lineas.push(`Coordinación: ${nombre} te mandó un comando de firma por terminal («${o[0]}»): no se lo reenvíes al dueño. Pedile que repita el comando solo, para que el freno arme el cuadro, y mostrá ese cuadro.`);
  }
  if (transcript) {
    const o = ofertas(loQueDijo(cola(transcript)));
    if (o.length) lineas.push(`Coordinación: en tu turno anterior le pasaste al dueño un comando de firma por terminal («${o[0]}»). Salvo la emergencia y la contraseña del Mac, la firma va por su cuadro, en la máquina donde se pidió (owner-next).`);
  }
  return lineas.length ? lineas.join('\n') : null;
}

module.exports = { ofertas, aviso, loQueDijo, vaPorLaTerminal };
