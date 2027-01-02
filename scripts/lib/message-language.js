'use strict';
/**
 * message-language.js — en qué idioma está escrito un mensaje: castellano, inglés, o «no sé».
 *
 * Lo usa el medidor de estilo (scripts/hooks/turn-meter.js) para avisar cuando el mensaje final del turno sale
 * en otro idioma que el configurado (`response.language`), o que el de la persona con `auto`.
 *
 * Cómo decide: saca lo que no es prosa del mensaje (bloques de código, código en línea, tablas, enlaces, rutas, nombres
 * de archivo, lo citado entre «») y cuenta las palabras de función de cada idioma (de, que, los · the, of, and): son las
 * que un texto técnico no puede evitar y que los nombres en inglés no traen. Decide sólo con un mínimo de esas palabras
 * y con el 70 % de un lado; si no, «no sé». Ante la duda no avisa: un mensaje en castellano lleno de comandos, tablas y
 * nombres en inglés sigue siendo castellano.
 *
 * Medido sobre 50.413 mensajes reales del asistente de más de 200 caracteres: 46.657 en castellano, 3.423 en inglés,
 * 333 sin decidir; las muestras en inglés lo eran de verdad. Con `auto`, 117 avisos dudosos (0,2 %), casi todos por texto pegado.
 */

const fs = require('fs');

// Las palabras de función: frecuentes, cortas y propias de cada idioma. No están las que comparten los dos («no», «a»,
// «me»…), y «en» va del lado del castellano porque en inglés no es palabra.
const ES = new Set(('de la que el en y los se del las un por con una su para es al lo como más pero sus le ya este sí '
  + 'porque esta entre cuando muy sin sobre también hasta hay donde quien desde todo nos durante todos uno les ni '
  + 'contra otros ese eso ante ellos esto antes algunos qué unos otro otras otra él tanto esa estos mucho nada muchos '
  + 'cual poco ella estar estas algo está están fue son ser tiene va queda sigue después ahora así cada mismo hace dice '
  + 'falta').split(' '));
const EN = new Set(('the of and to in is that it for on with as was be this by are from at an not have but which will '
  + 'can if they has its we you there been were would all so do what when into than then them these those also only '
  + 'after before our your their now still here just about because should could did does done being had while where '
  + 'who why how more most other some such').split(' '));

const MINIMO_MENSAJE = 8;
const MINIMO_PERSONA = 4;
const MAYORIA = 0.7;

// Lo que se lee de un texto: alcanza para decidir el idioma, y uno enorme con comillas o etiquetas sin cerrar no hace
// lento el cierre del turno.
const TEXT_MAX = 20000;

/** El texto sin lo que no es prosa: lo que queda es lo que se lee como frase. */
function soloProsa(texto) {
  return String(texto).slice(0, TEXT_MAX)
    // una cerca sin cerrar llega hasta el final, como la muestra la pantalla
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, ' ')
    // una cita con `>` al principio del renglón: es texto de otro
    .replace(/^[ \t]*>.*$/gm, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?:~|\.{0,2})?\/[\w.\-/]+/g, ' ')
    .replace(/\b[\w.-]+\.(?:js|cjs|mjs|json|md|sh|ps1|ts|tsx|py|cs|txt|yml|yaml)\b/g, ' ')
    .replace(/«[^»]*»/g, ' ')
    .replace(/“[^”\n]*”/g, ' ')
    .replace(/"[^"\n]*"/g, ' ')
    // entre comillas simples sólo lo que abre y cierra como cita (no el apóstrofo de «don't»)
    .replace(/(^|[\s(\[:])'[^'\n]*'(?=[\s.,;:!?)\]]|$)/gm, '$1 ');
}

/**
 * El idioma de un texto: `{ idioma: 'es' | 'en' | null, es, en }`, con `null` cuando no alcanza para decidir.
 * `minimo`: cuántas palabras de función hacen falta (8 para un mensaje del asistente; 4 para lo que escribe la persona).
 */
function idiomaDe(texto, minimo) {
  const piso = Number.isFinite(minimo) ? minimo : MINIMO_MENSAJE;
  const palabras = soloProsa(texto).toLowerCase().match(/[a-záéíóúñü]+/g) || [];
  let es = 0;
  let en = 0;
  for (const p of palabras) {
    if (ES.has(p)) es++;
    else if (EN.has(p)) en++;
  }
  const total = es + en;
  if (total < piso) return { idioma: null, es, en };
  if (es / total >= MAYORIA) return { idioma: 'es', es, en };
  if (en / total >= MAYORIA) return { idioma: 'en', es, en };
  return { idioma: null, es, en };
}

/**
 * Lo que escribió la persona en un mensaje de la transcripción, o null si el renglón no es un mensaje suyo (el
 * resultado de una herramienta, un texto que agrega el sistema). Sin recordatorios del sistema ni envoltorios de
 * comandos; de un mensaje de otra sesión, sólo su contenido.
 */
function textoDePersona(rec) {
  if (!rec || rec.type !== 'user' || rec.isMeta === true || rec.isCompactSummary === true || rec.isSidechain === true) return null;
  // con `origin` (las transcripciones de ahora), sólo lo que escribió una persona; sin él, el mensaje del usuario
  if (rec.origin && rec.origin.kind !== 'human') return null;
  if (rec.toolUseResult) return null;
  const c = rec.message && rec.message.content;
  let t = null;
  if (typeof c === 'string') t = c;
  else if (Array.isArray(c)) {
    if (c.some((x) => x && x.type === 'tool_result')) return null;
    t = c.filter((x) => x && x.type === 'text' && typeof x.text === 'string').map((x) => x.text).join('\n');
  }
  if (!t) return null;
  t = t.slice(0, TEXT_MAX);
  const otra = t.match(/<cross-session-message[^>]*>([\s\S]*?)<\/cross-session-message>/);
  if (otra) t = otra[1];
  // todo bloque entre etiquetas (<system-reminder>, <browser_instruction>, <command-name>…) lo agrega la herramienta,
  // no la persona; y una etiqueta suelta (<artifact-content-authored-by-others/>) tampoco es texto suyo
  t = t.replace(/<([a-z][a-z0-9_-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g, ' ').replace(/<[a-z][a-z0-9_-]*(?:\s[^>]*)?\/>/g, ' ');
  // lo que escribe el programa cuando la persona corta una herramienta no es texto suyo
  t = t.replace(/\[Request interrupted by user[^\]]*\]/g, ' ');
  return t.trim() ? t : null;
}

// Lo que se lee del final de la transcripción para encontrar los últimos mensajes de la persona.
const COLA_BYTES = 4 * 1024 * 1024;
const ULTIMOS = 5;

/** Los últimos renglones de un archivo (hasta `bytes`), sin el primero si quedó cortado. */
function colaDe(archivo, bytes) {
  let fd = null;
  try {
    fd = fs.openSync(archivo, 'r');
    const tam = fs.fstatSync(fd).size;
    const desde = Math.max(0, tam - bytes);
    const buf = Buffer.alloc(tam - desde);
    fs.readSync(fd, buf, 0, buf.length, desde);
    const lineas = buf.toString('utf8').split(/\r?\n/);
    if (desde > 0) lineas.shift();
    return lineas;
  } catch (_) {
    return null;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ya se leyó */ } }
  }
}

/**
 * El idioma en que escribe la persona, según sus últimos cinco mensajes juntos (quien contesta «si» o «?» no dice
 * nada por sí solo). `null` si la transcripción no se puede leer o no alcanza para decidir.
 */
function idiomaDeLaPersona(transcriptPath) {
  if (!transcriptPath) return null;
  const lineas = colaDe(transcriptPath, COLA_BYTES);
  if (!lineas) return null;
  const suyos = [];
  for (let i = lineas.length - 1; i >= 0 && suyos.length < ULTIMOS; i--) {
    if (!lineas[i]) continue;
    let rec;
    try { rec = JSON.parse(lineas[i]); } catch (_) { continue; }
    const t = textoDePersona(rec);
    if (t) suyos.push(t);
  }
  if (!suyos.length) return null;
  // el último primero: si el tope corta, lo que queda afuera es lo más viejo
  return idiomaDe(suyos.join('\n'), MINIMO_PERSONA).idioma;
}

const NOMBRES = Object.freeze({ es: { es: 'castellano', en: 'inglés' }, en: { es: 'Spanish', en: 'English' } });

/**
 * Si el mensaje final salió en otro idioma que el esperado: `{ esperado, salio, origen }`, o null si coincide o no se
 * puede saber. `configurado`: `es`, `en` o `auto` (sigue a la persona).
 */
function idiomaCambiado(mensaje, configurado, transcriptPath) {
  let esperado = null;
  let origen = 'configuración';
  if (configurado === 'es' || configurado === 'en') esperado = configurado;
  else if (configurado === 'auto' || configurado === undefined || configurado === null) {
    esperado = idiomaDeLaPersona(transcriptPath);
    origen = 'persona';
  }
  if (!esperado) return null;
  const salio = idiomaDe(mensaje, MINIMO_MENSAJE).idioma;
  if (!salio || salio === esperado) return null;
  return { esperado, salio, origen };
}

module.exports = { idiomaDe, idiomaDeLaPersona, idiomaCambiado, textoDePersona, NOMBRES };
