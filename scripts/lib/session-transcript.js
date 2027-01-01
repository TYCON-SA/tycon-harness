'use strict';
/**
 * session-transcript.js — qué hace una sesión sin pipeline, leído de su conversación: el encargo (su primer mensaje de la
 * persona, su primera oración), lo que está haciendo (la primera oración de su último mensaje, que es su conclusión; una
 * pregunta o un consejo no dicen qué hace) y su última acción (la última herramienta, con el nombre del archivo que tocó y a
 * qué hora). De los mensajes sólo se dicen las oraciones que quedan enteras sin rutas ni código.
 *
 * Se lee sólo el principio (64 KB) y el final (256 KB) del archivo, nunca entero; de ahí sólo esos tres datos, recortados
 * y en llano. Nada se guarda en disco: quien llama los pone en la foto local de la oficina, detrás de su token.
 *
 * Claude guarda un JSON por renglón con `type` (`user`, `assistant`, y muchos que acá no cuentan) y `message.content`, un
 * texto o una lista de `{type: text | tool_use | tool_result}`. No cuentan como encargo los mensajes de otro agente
 * (`isSidechain`), los que no escribió la persona (`isMeta`, los avisos de los ganchos) ni los que empiezan con `<`.
 *
 * Codex (medido con codex-cli 0.162, en `~/.codex/sessions/AAAA/MM/DD/rollout-*-<sesión>.jsonl`) guarda
 * `{timestamp, type, payload}`: `type: response_item` con `payload.type` `message` (`role` user, assistant o developer y
 * `content` una lista de `{type: input_text | output_text, text}`) o `custom_tool_call` y `function_call` (`name`). El
 * primer mensaje de `user` son sus instrucciones («# AGENTS.md instructions»): no es el encargo. Sus primeros renglones
 * pueden pasar los 64 KB: entonces no hay encargo, y lo demás sale igual. Un formato que no se reconoce no da nada.
 *
 * Los mensajes entre sesiones también están en la conversación. Lo que recibe una sesión es un renglón `user` con
 * `origin: { kind: 'peer', name, body, msg_id }`: es la prueba de que llegó, y por eso es la única fuente de los sobres
 * (`peerMessagesSince`, sin el texto). Lo que manda es un `tool_use` de `SendMessage`. Lo que escribe la persona lleva
 * `origin.kind: 'human'`, y un turno termina en un renglón `system` con `subtype: 'stop_hook_summary'`, así que la respuesta a
 * un mensaje es el último texto de su turno. `readConversation` lee esos mensajes hacia atrás y con tope, sólo cuando alguien
 * abre su ventana; el texto no se guarda y las claves se tapan (`coverSecrets`). Codex no se manda mensajes. El mensaje con el
 * que arranca una sesión de fondo se guarda como si lo hubiera escrito una persona: no dice quién la abrió.
 *
 * Los tokens también salen de acá (`countTokens`): cada turno trae su `usage` y puede ocupar varios renglones con el mismo
 * `message.id`, así que se cuenta una vez por mensaje. Los agentes de una sesión están en `<sesión>/subagents/`. Codex trae
 * sus totales y su ventana en cada `token_count`. Se lee por tramos y sólo lo que creció: hay conversaciones de más de 500 MB.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const HEAD_BYTES = 64 * 1024;
const TAIL_BYTES = 256 * 1024;
const ENCARGO_MAX = 140;
const FRASE_MAX = 160;

// Las herramientas en llano. Una que no está acá se dice sin su nombre: los nombres de las herramientas de afuera no dicen nada.
const ACTIONS = {
  Edit: 'Editar', MultiEdit: 'Editar', Write: 'Escribir', NotebookEdit: 'Editar', Read: 'Leer', Grep: 'Buscar', Glob: 'Buscar',
  Bash: 'Ejecutar un comando', exec: 'Ejecutar un comando', exec_command: 'Ejecutar un comando', shell: 'Ejecutar un comando',
  apply_patch: 'Editar', Agent: 'Lanzar un agente', Task: 'Lanzar un agente', WebFetch: 'Mirar una página', WebSearch: 'Buscar en la web',
};

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
const cut = (s, n) => { const c = Array.from(s); return c.length > n ? `${c.slice(0, n - 1).join('')}…` : s; };
// Sólo oraciones enteras: a la que le faltaría una ruta o un código no se la muestra a medias.
// Los textos llanos que leen el dueño y la oficina (scripts/tools/office.js los usa en cada tarjeta). Viven acá, al lado de
// quien lee la conversación, para que esta pieza no cargue la oficina entera.
// Lo que lee el dueño va sin números de historia ni de pedidos: «8.85 · », «8.85-E: », «!6008», «#842» se sacan. El
// título de una historia o de una tanda lo escribió una persona: queda así, entero.
// Una hora al comienzo («10.30: reunión») no es un número de historia, y «#1» no es un pedido: los pedidos tienen
// tres cifras o más.
const HOUR_AT_START = /^\s*(?:[01]?\d|2[0-3])\.[0-5]\d\s*:/;
// Lo que una sesión espera o está haciendo necesita su pedido para decir algo (`keepPrs`): «espera que entre el #907».
const unnumbered = (t, { keepPrs = false } = {}) => {
  const s = typeof t === 'string' ? t : '';
  const noStory = HOUR_AT_START.test(s) ? s : s.replace(/^\s*\d+(?:\.\d+)+[A-Za-z]?(?:-[A-Za-z0-9]+)?\s*[·:]\s*/, '');
  return (keepPrs ? noStory : noStory.replace(/(?:\s+(?:del|de|en|el|al))?\s*[!#]\d{3,}\b/g, '')).trim();
};
// El texto que escribe una sesión, además, va sin nombres de archivos, rutas, ramas ni identificadores; la preposición
// que los presentaba se va con ellos. El castellano queda: «10-12», «teórico-práctico», «y/o», «ad-hoc», «Node.js».
// Tampoco van los números de historia del medio («la 8.154», «historia 2.81-c»: una hora o un decimal sueltos quedan) ni
// lo que no debe verse en una tarjeta: lo que el chat marca como código, una clave, un correo, un teléfono.
const CUT = '\u0000';
const STORY_IN_TEXT = /\b(?:(?:la\s+)?(?:historia|story)|la)\s+\d+(?:\.\d+)+[A-Za-z]?(?:-[A-Za-z0-9]+)?(?=[\s.,;:!?)»]|$)/giu;
// una hora escrita con punto no es un número de historia; una fecha no es un teléfono
const BEFORE_WORDS = (t, keepPrs) => t
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/`[^`]*`/g, ` ${CUT} `)
  .replace(/(?<![\w+=/-])\+?\d[\d() -]{6,}\d(?![\w=/-])/g, (m) => (m.replace(/\D/g, '').length >= 8 && !/^\d{4}-\d\d-\d\d(?:\s\d{1,2})?$/.test(m) ? ` ${CUT} ` : m))
  .replace(STORY_IN_TEXT, (m) => (/^la\s+1\.[0-5]\d$/i.test(m) ? m : 'la historia'))
  .replace(/\b(pedidos?)\s+[!#]?\d{3,}\b/giu, (m, word) => (keepPrs ? m : word));
const SECRET = (w) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(w)
  || /^[\w.-]*(?:token|clave|password|contrase[nñ]a|secret|api[-_]?key|pat)[\w.-]*[=:].+/i.test(w)
  || (/^[A-Za-z0-9_+=/.-]{20,}$/.test(w) && /\d/.test(w) && /[A-Za-z]/.test(w));
const FILE_EXT = /\.(?:c?js|mjs|tsx?|jsx|json|md|ya?ml|sh|ps1|cs|csproj|sql|html?|css|txt|log|py|lock|xml|toml|ini|env)$/i;
// Palabras que parecen técnicas y son comunes: las librerías por su nombre («three.js») y las compuestas con un
// conector en el medio («paso-a-paso», «end-to-end»). Un archivo oculto empieza en minúscula; «.NET» no lo es.
const LIBRARY = /^(?:three|node|vue|next|nuxt|d3|chart|express|react|angular|ember|backbone)\.js$/i;
const JOINED = /^\p{L}+(?:-(?:a|al|de|del|en|y|o|to|by|and|or)-\p{L}+)+$/iu;
// varios números de tarea juntos («T-126/T-127») son las filas que nombra, no una ruta
const TASK_LIST = /^T-[1-9]\d*(?:\/T-[1-9]\d*)+$/i;
// el registro de main roto («main-1») dice cuál espera: no es una ruta ni un código
const MAIN_ID = /^main-[1-9]\d*$/;
const technical = (w) =>
  SECRET(w)
  || w.includes('\\')
  // «/office» es un comando, no una ruta
  || (w.includes('/') && !/^\/[a-z][a-z-]*$/.test(w) && !TASK_LIST.test(w) && !/^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(w) && (/\/.*\//.test(w) || /^[.~/]/.test(w) || /[._-]/.test(w)))
  || /^\.[a-z][\w.-]*$/.test(w)
  || (FILE_EXT.test(w) && /^[\w.-]+$/.test(w) && !/^[A-Z][a-z]+\.js$/.test(w) && !LIBRARY.test(w))
  || (/^[a-z0-9_]+(?:-[a-z0-9_]+)+$/.test(w) && !/^\d+(?:-\d+)+$/.test(w) && !JOINED.test(w) && !MAIN_ID.test(w) && (/\d|_/.test(w) || /-.*-/.test(w)));
const withCuts = (t, opts = {}) => BEFORE_WORDS(unnumbered(t, opts), opts.keepPrs)
  .split(/(\s+)/)
  .map((tok) => {
    // sin la puntuación ni el formato del chat alrededor, y sin el renglón de un archivo («office.js:241»)
    const core = tok.replace(/^[«"'(*_~[]+|[»"'),;:!?*_~\]]+$|\.+$/g, '').replace(/[»"'),;:!?*_~\].]+$/g, '').replace(/(\.[A-Za-z]{1,5}):\d+(?::\d+)?$/, '$1');
    return core && technical(core) ? CUT : tok;
  })
  .join('');
const plain = (t, opts) => withCuts(t, opts)
  .replace(new RegExp(`\\s+(?:en|de|del|a|al|con|desde|para)\\s+${CUT}`, 'g'), CUT)
  .replace(new RegExp(`\\s*(?:${CUT}\\s*[·,:]?\\s*)+`, 'g'), ' ')
  .replace(/\s+/g, ' ')
  // lo cortado no deja un signo suelto: «la memoria .», «( a medias»
  .replace(/\s+([.,;:!?)»])(?=\s|$)/g, '$1')
  .replace(/([(«])\s+/g, '$1')
  .replace(/^[\s·,:]+|[\s·,:]+$/g, '');
// Lo mismo, pero sólo si no hubo que cortarle nada: una oración de chat sin su ruta o su código queda rota («Está en la
// memoria.», «Leé y hacé»), y una oración rota no se muestra.
const plainWhole = (t, opts) => (withCuts(t, opts).includes(CUT) ? null : plain(t, opts));
const textsOf = (content) => {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((c) => c && (c.type === 'text' || c.type === 'input_text' || c.type === 'output_text') && typeof c.text === 'string').map((c) => c.text);
};
// lo que no escribió una persona: avisos de ganchos y etiquetas de la herramienta, y las instrucciones que le carga Codex
const notFromPerson = (t) => /^\s*(<|# AGENTS\.md instructions)/.test(t);
// La hora de la última acción: la foto de la oficina puede quedar abierta, y un «hace 0 min» se queda ahí para siempre.
const atHour = (ms) => { const d = new Date(ms); return `a las ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// un punto de una abreviatura («Sr. García») no corta la oración
const SENTENCES = /(?<!\b(?:Sr|Sra|Dr|Dra|Ing|Lic|Prof|Av|Art|art|núm|pág)\.)(?<=[.!?…])\s+(?=[\p{Lu}¿¡«"])/u;

// Lo que no dice qué hace una sesión: una pregunta, un consejo, un pedido a quien lee o un «listo» suelto.
const NOT_WHAT_IT_DOES = /\?\s*$|^¿|^(?:listo|ok|dale|bien|bueno|perfecto|hecho|entendido|sí)[.!]?$|^(?:te\s+)?(?:conviene|recomiendo|sugiero|propongo)\b|^(?:querés|decime|avisame|confirmame|habría que|deberías|podés)\b/iu;

// La cita con que una sesión abre su respuesta a un mensaje de la oficina: lo que sigue es lo que escribió la persona.
const OFFICE_QUOTE = /Me escribiste desde la oficina/iu;

// La primera oración de un texto que diga qué hace, en llano y recortada: sin el formato del chat. null si ninguna lo dice.
function firstSentence(text) {
  // desde la cita de la oficina, nada cuenta: no se sabe dónde termina (párrafos, «>», bloques de código), y lo que la
  // sesión hace viaja al sitio. Cuenta lo que escribió antes
  const at = String(text).search(OFFICE_QUOTE);
  const own = at < 0 ? String(text) : String(text).slice(0, at);
  // sin los bloques de código ni las filas de una tabla: no son una frase
  const prose = own.replace(/^\s*```[\s\S]*?(?:^\s*```.*$|(?![\s\S]))/gm, '').split('\n').filter((l) => !/^\s*\|/.test(l));
  const lines = prose.map((l) => l.replace(/^[\s>#*`-]+|[*`]+\s*$/g, '').trim()).filter(Boolean);
  if (!lines.length) return null;
  for (const line of lines) {
    for (const part of oneLine(line).split(SENTENCES).filter(Boolean)) {
      const said = plainWhole(part, { keepPrs: true });
      if (said && !NOT_WHAT_IT_DOES.test(said)) return cut(said, FRASE_MAX);
    }
  }
  return null;
}

// «Sos Ortega.»: el nombre que le dan a la sesión, no lo que le piden.
const OWN_NAME = /^Sos\s+(?:la\s+|el\s+)?\S+\.?$/iu;
// cómo trabajar, no qué hacer: «Avisale a la Coordinadora al arrancar», «Antes de pedir firma, medí…»
const METHOD = /^(?:avis[aá]|actualiz[aá] tu fila|antes de|al arrancar|dec[ií]\b|ped[ií]\b|mand[aá]|no\b|se dice)/iu;
// «Hacé el encargo de <archivo>» o «Leé y hacé <archivo>»: el archivo es el encargo. Si sólo lo nombra de paso, no lo es.
// La ruta empieza con `/`, `~` o, en Windows, con la unidad y cualquiera de las dos barras (`C:\…`, `C:/…`). «encargo»
// va en el nombre del archivo: después de él no hay otra carpeta.
const ENCARGO_FILE = /^(?:hac[eé]\s+el\s+encargo\s|le[eé]\s+y\s+hac[eé]\s).*?((?:~|\/|[A-Za-z]:[\\/])[^\s«»"']*encargo[^\s«»"'\\/]*\.md)(?=[\s.,:;]|$)/iu;
const ENCARGO_FILE_MAX = 4096;
const ENCARGO_WORD = /^Encargo:\s*/iu;
// Los dos puntos que cortan una oración. Los de una unidad de Windows (una letra sola y una barra: `C:\…`, `C:/…`) no
// cortan: son parte de la ruta.
const COLON = /:(?![\\/])|(?<!(?:^|[\s«"'(])[A-Za-z]):/u;

// El primer título de un archivo de encargo: sólo un `.md` con «encargo» en el nombre, y sólo su principio.
function titleOfEncargo(ruta) {
  const file = ruta.startsWith('~') ? path.join(os.homedir(), ruta.slice(1)) : ruta;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(ENCARGO_FILE_MAX);
    const n = fs.readSync(fd, buf, 0, ENCARGO_FILE_MAX, 0);
    const title = /^#\s+(.+)$/m.exec(buf.subarray(0, n).toString('utf8'));
    return title ? plainWhole(title[1].replace(ENCARGO_WORD, ''), { keepPrs: true }) : null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Lo que le piden a una sesión en su primer mensaje: sin «Sos X.». Si apunta a un archivo de encargo, su título; si una oración
// no se puede decir entera por una ruta, lo que dice antes de los dos puntos; si no, la siguiente que se pueda decir.
function encargoOf(text) {
  for (const part of oneLine(text).split(SENTENCES).map((s) => s.trim()).filter((s) => s && !OWN_NAME.test(s) && !METHOD.test(s))) {
    const pointer = ENCARGO_FILE.exec(part);
    const title = pointer && titleOfEncargo(pointer[1]);
    if (title) return title;
    const colon = part.search(COLON);
    const said = plainWhole(part, { keepPrs: true }) || (colon >= 0 ? plainWhole(part.slice(0, colon), { keepPrs: true }) : null);
    if (said) return said.replace(ENCARGO_WORD, '') || said;
  }
  return null;
}

// Un renglón de Claude o de Codex como `{ who, texts, tool, file, at }`; null si no cuenta o no se reconoce.
function entryOf(line) {
  let d;
  try { d = JSON.parse(line); } catch { return null; }
  if (!d || typeof d !== 'object') return null;
  const at = Date.parse(d.timestamp);
  if (d.type === 'response_item' && d.payload && typeof d.payload === 'object') {
    const p = d.payload;
    if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) return { who: p.role, texts: textsOf(p.content), tools: [], at };
    if (p.type === 'custom_tool_call' || p.type === 'function_call') return { who: 'assistant', texts: [], tools: [{ name: String(p.name || ''), input: null }], at };
    return null;
  }
  if ((d.type === 'user' || d.type === 'assistant') && !d.isSidechain && d.message && typeof d.message === 'object') {
    const content = d.message.content;
    if (d.type === 'user') return { who: 'user', texts: d.isMeta || d.toolUseResult ? [] : textsOf(content), tools: [], at };
    const tools = Array.isArray(content) ? content.filter((c) => c && c.type === 'tool_use').map((c) => ({ name: String(c.name || ''), input: c.input })) : [];
    return { who: 'assistant', texts: textsOf(content), tools, at };
  }
  return null;
}

// Los renglones enteros de un tramo: el que quedó cortado en un borde se saltea.
function wholeLines(text, cutStart, cutEnd) {
  const lines = text.split('\n');
  if (cutStart) lines.shift();
  if (cutEnd) lines.pop();
  return lines;
}

// Las tareas de fondo de Claude Code. El lanzamiento se lee de los datos del resultado de la herramienta, no de su texto
// (un `grep` o un `Read` que cita «running in background with ID» no lanza nada): `backgroundTaskId` (una orden de consola
// de fondo o pasada al fondo) o `status: 'async_launched'` con su `taskId` (un flujo) o su `agentId` (un agente de fondo).
// El fin llega como un aviso (`<task-notification>` con `<task-id>` y `<status>`): como mensaje, o mientras la sesión
// trabaja, encolado (`queue-operation`, o un `attachment` de tipo `queued_command`); o como el resultado de detenerla.
// Un agente que ya había terminado y vuelve a correr con un mensaje de la sesión (`resumedAgentId`, o `revivedAgentId`)
// también está en curso hasta su nuevo aviso de fin (T-1047).
const NOTICE = /<task-id>([A-Za-z0-9_-]+)<\/task-id>[\s\S]*?<status>(completed|failed|killed|stopped|cancelled)<\/status>/g;
const STOPPED = /Successfully stopped task: ([A-Za-z0-9_-]+)/g;
function launchedId(r) {
  if (!r || typeof r !== 'object') return null;
  if (typeof r.backgroundTaskId === 'string' && r.backgroundTaskId) return r.backgroundTaskId;
  if (r.status === 'async_launched') return r.taskId || r.agentId || null;
  const vuelve = r.success === false ? null : (r.resumedAgentId || r.revivedAgentId);
  return typeof vuelve === 'string' && vuelve ? vuelve : null;
}
/** Cuántas tareas de fondo lanzadas en estos renglones no avisaron que terminaron. */
function backgroundPending(lines) {
  return backgroundPendingIds(lines).size;
}

/** Los ids de las tareas de fondo (agentes o comandos) lanzadas en estos renglones que no avisaron que terminaron. */
function backgroundPendingIds(lines) {
  const running = new Set();
  const textOf = (v) => JSON.stringify(v || '').replace(/\\n/g, '\n');
  for (const line of lines) {
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (!d || d.isSidechain) continue;
    let notices = null;
    if (d.type === 'user' && d.message) {
      if (d.toolUseResult) {
        const id = launchedId(d.toolUseResult);
        if (id) running.add(id);
        for (const m of textOf(d.message.content).matchAll(STOPPED)) running.delete(m[1]);
        continue;
      }
      notices = textOf(d.message.content);
    } else if (d.type === 'queue-operation') notices = textOf(d.content);
    else if (d.type === 'attachment' && d.attachment && d.attachment.type === 'queued_command') notices = textOf(d.attachment);
    if (notices) for (const m of notices.matchAll(NOTICE)) running.delete(m[1]);
  }
  return running;
}

/**
 * Lee una conversación: `{ encargo, haciendoAhora, ultimaAccion, lastWriteMs, fondoPendiente, problem }`. `fondoPendiente`:
 * las tareas de fondo lanzadas en el tramo final que no avisaron que terminaron. Sin el archivo, vacía o con un
 * formato desconocido, los tres datos en null; si no se puede leer, además `problem` con su motivo y nunca su texto.
 * `opts`: `io` (`{ readSync }`, para contar lo que se lee).
 */
function readTranscript(file, { io = fs } = {}) {
  const out = { encargo: null, haciendoAhora: null, ultimaAccion: null, lastWriteMs: null, fondoPendiente: 0, problem: null };
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') out.problem = `no se pudo leer (${e.code || 'error'})`;
    return out;
  }
  try {
    const st = fs.fstatSync(fd);
    out.lastWriteMs = st.mtimeMs;
    const size = st.size;
    const headLen = Math.min(size, HEAD_BYTES);
    const head = Buffer.alloc(headLen);
    if (headLen) io.readSync(fd, head, 0, headLen, 0);
    const tailLen = Math.min(Math.max(0, size - headLen), TAIL_BYTES);
    const tail = Buffer.alloc(tailLen);
    if (tailLen) io.readSync(fd, tail, 0, tailLen, size - tailLen);
    // si los dos tramos cubren el archivo entero, se pegan; si no, el renglón cortado de cada borde se saltea
    const all = headLen + tailLen === size ? wholeLines(Buffer.concat([head, tail]).toString('utf8'), false, false) : null;
    const headLines = all || wholeLines(head.toString('utf8'), false, true);
    const tailLines = all || wholeLines(tail.toString('utf8'), true, false);

    for (const line of headLines) {
      const e = entryOf(line);
      if (!e || e.who !== 'user') continue;
      const t = e.texts.find((x) => x.trim() && !notFromPerson(x));
      if (t) {
        const said = encargoOf(t);
        if (said) { out.encargo = cut(said, ENCARGO_MAX); break; }
      }
    }
    out.fondoPendiente = backgroundPending(tailLines);
    // sólo su último mensaje: uno anterior ya no dice qué hace ahora
    let lastMessageSeen = false;
    for (let i = tailLines.length - 1; i >= 0 && !(lastMessageSeen && out.ultimaAccion); i -= 1) {
      const e = entryOf(tailLines[i]);
      if (!e || e.who !== 'assistant') continue;
      if (!lastMessageSeen) {
        const t = [...e.texts].reverse().find((x) => x.trim());
        if (t) { out.haciendoAhora = firstSentence(t); lastMessageSeen = true; }
      }
      if (!out.ultimaAccion && e.tools.length) {
        const tool = e.tools[e.tools.length - 1];
        const input = tool.input && typeof tool.input === 'object' ? tool.input : {};
        const target = [input.file_path, input.notebook_path, input.path].find((v) => typeof v === 'string' && v);
        const parts = [ACTIONS[tool.name] || 'Usar una herramienta'];
        if (target) parts.push(path.basename(target));
        if (Number.isFinite(e.at)) parts.push(atHour(e.at));
        out.ultimaAccion = parts.join(' · ');
      }
    }
  } catch (e) {
    out.problem = `no se pudo leer (${e.code || 'error'})`;
    out.encargo = null; out.haciendoAhora = null; out.ultimaAccion = null;
  } finally { fs.closeSync(fd); }
  return out;
}

/**
 * Los últimos `n` pasos de una sesión de Claude, leídos del final de su conversación (T-526, `coordination.js peek`):
 * `[{ texto, at, corriendo }]`, del más viejo al más nuevo. `texto` es la acción en llano con lo que la nombra: de un
 * comando o un agente su descripción (nunca el comando, que puede traer una clave), de un archivo su nombre. `corriendo`:
 * el paso todavía no tiene resultado. Sin el archivo o sin pasos, `[]`; nunca escribe.
 */
function recentSteps(file, { n = 5 } = {}) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return []; }
  let lines;
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    if (len) fs.readSync(fd, buf, 0, len, size - len);
    lines = wholeLines(buf.toString('utf8'), size > len, false);
  } catch { return []; } finally { fs.closeSync(fd); }
  const steps = [];
  const done = new Set();
  for (const line of lines) {
    const d = parsed(line);
    const content = d && d.message && Array.isArray(d.message.content) ? d.message.content : [];
    if (d && d.type === 'user') for (const c of content) if (c && c.type === 'tool_result' && c.tool_use_id) done.add(c.tool_use_id);
    if (!d || d.type !== 'assistant') continue;
    for (const c of content) {
      if (!c || c.type !== 'tool_use') continue;
      const input = c.input && typeof c.input === 'object' ? c.input : {};
      // de una herramienta externa (`mcp__<servidor>__<nombre>`) basta su nombre
      const parts = [ACTIONS[c.name] || `Usar ${String(c.name || 'una herramienta').split('__').pop().slice(0, 40)}`];
      const target = [input.file_path, input.notebook_path, input.path].find((v) => typeof v === 'string' && v);
      if (typeof input.description === 'string' && input.description.trim()) parts.push(cut(oneLine(coverSecrets(input.description)), 80));
      else if (target) parts.push(path.basename(target));
      steps.push({ id: c.id, texto: parts.join(' · '), at: atOf(d) });
    }
  }
  return steps.slice(-n).map((s) => ({ texto: s.texto, at: s.at, corriendo: !s.id || !done.has(s.id) }));
}

/**
 * El archivo de conversación de una sesión de Codex, por su id en el nombre, en las carpetas por día de los últimos
 * `days` días; null si no está. Sólo mira nombres: no abre ninguno.
 */
function codexTranscript(codexHome, sid, { now = Date.now(), days = 3 } = {}) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(sid))) return null;
  const pad = (n) => String(n).padStart(2, '0');
  for (let i = 0; i < days; i += 1) {
    const d = new Date(now - i * 86400000);
    const dir = path.join(codexHome, 'sessions', String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; }
    const hit = names.find((n) => n.startsWith('rollout-') && n.endsWith(`-${sid}.jsonl`));
    if (hit) return path.join(dir, hit);
  }
  return null;
}

const COVER = '••••••';
// una palabra larga con letras y números: una clave o un token. Una ruta tiene barras o puntos, y no entra
const LONG_KEY = /(?<![\w+=/.-])(?=[A-Za-z0-9_+=-]*\d)(?=[A-Za-z0-9_+=-]*[A-Za-z])[A-Za-z0-9_+=-]{24,}(?![\w+=/-]|\.\w)/g;
const NAMED_KEY = /\b(contrase[nñ]a|clave|password|passwd|pwd|token|secret|api[-_ ]?key|pat)(\s*(?:es|:|=)\s*)["'«]?[^\s"'»,;]+/giu;
/** El texto con lo que parece una contraseña o una clave tapado. Las rutas, los números de pedido y las horas quedan. */
function coverSecrets(text) {
  return String(text).replace(NAMED_KEY, (_, word, sep) => `${word}${sep}${COVER}`).replace(LONG_KEY, COVER);
}

// Los mensajes de una sesión que no se van a leer enteros en la pantalla.
const MESSAGE_MAX = 2000;
const NO_TEXT = 'Mensaje sin texto';
const shownText = (t) => {
  const clean = String(t).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  return clean ? cut(coverSecrets(clean), MESSAGE_MAX) : NO_TEXT;
};
const atOf = (d) => { const t = Date.parse(d.timestamp); return Number.isFinite(t) ? t : null; };
// `Coordinadora` o `Coordinadora [8e42be]`: el destinatario sin su referencia
const bareName = (to) => String(to || '').replace(/\s*\[[^\]]*\]\s*$/, '').trim();
const parsed = (line) => { try { const d = JSON.parse(line); return d && typeof d === 'object' && !d.isSidechain ? d : null; } catch { return null; } };

/**
 * Los mensajes que recibió una sesión desde `offset`: `{ offset, items: [{ id, de, at }] }`, sin su texto. Sólo lee lo
 * que creció, y a lo sumo el último `maxBytes`; un renglón a medio escribir queda para la próxima. Si el archivo no creció,
 * no lee nada.
 */
function peerMessagesSince(file, offset, { maxBytes = 1024 * 1024 } = {}) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return { offset, items: [] }; }
  try {
    const size = fs.fstatSync(fd).size;
    // más chico que antes: la conversación se reescribió, y se sigue desde el final
    if (size < offset) return { offset: size, items: [] };
    if (size === offset) return { offset, items: [] };
    const start = Math.max(offset, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lastEnd = buf.lastIndexOf(10);
    if (lastEnd < 0) return { offset: start === offset ? offset : start, items: [] };
    const items = [];
    const lines = buf.subarray(0, lastEnd).toString('utf8').split('\n');
    if (start !== offset) lines.shift();
    for (const line of lines) {
      if (!line.includes('"kind":"peer"')) continue;
      const d = parsed(line);
      const got = d ? peerOf(d) : null;
      if (got && got.id) items.push({ id: got.id, de: got.de, at: got.at });
    }
    return { offset: start + lastEnd + 1, items };
  } catch { return { offset, items: [] }; } finally { fs.closeSync(fd); }
}

// Los renglones de un archivo del final hacia el principio, de a `step` bytes y hasta `maxBytes`. Corta por el salto de
// renglón, que en UTF-8 nunca cae en medio de una letra. `visit` devuelve true para terminar antes.
function eachLineBackward(file, { maxBytes, step = 1024 * 1024 }, visit) {
  const fd = fs.openSync(file, 'r');
  try {
    let end = fs.fstatSync(fd).size;
    let read = 0;
    let carry = Buffer.alloc(0);
    while (end > 0 && read < maxBytes) {
      const len = Math.min(step, end);
      const chunk = Buffer.alloc(len);
      fs.readSync(fd, chunk, 0, len, end - len);
      end -= len; read += len;
      const whole = Buffer.concat([chunk, carry]);
      const firstEnd = end > 0 ? whole.indexOf(10) : -1;
      carry = end > 0 ? (firstEnd >= 0 ? whole.subarray(0, firstEnd) : whole) : Buffer.alloc(0);
      const body = end > 0 ? (firstEnd >= 0 ? whole.subarray(firstEnd + 1) : null) : whole;
      if (!body) continue;
      const lines = body.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i -= 1) if (lines[i] && visit(lines[i])) return;
    }
  } finally { fs.closeSync(fd); }
}

const SESSION_CONVERSATION_BYTES = 16 * 1024 * 1024;
const COORDINATOR_CONVERSATION_BYTES = 64 * 1024 * 1024;
const WITH_COORDINATOR = 10;
// los turnos de «Con vos», de la persona y de los que no arrancó ella: alto, para que el tope real sean los bytes leídos
const TURNS_MAX = 500;
const WITH_SESSIONS = 10;
// El destinatario que es un subagente de la propia sesión, no otra sesión: `a` y su identificador
const SUBAGENT_ID = /^a[0-9a-f]{12,}$/;

// Un mensaje que llega con la sesión ocupada se anota como `attachment` (`queued_command`), con el mismo origen que el que
// llega con la sesión quieta como `user`: los dos se leen igual. Devuelve el origen y el texto, o null.
const queuedOf = (d) => (d.type === 'attachment' && d.attachment && d.attachment.type === 'queued_command' && d.attachment.origin && typeof d.attachment.origin === 'object'
  ? { origin: d.attachment.origin, text: typeof d.attachment.prompt === 'string' ? d.attachment.prompt : '' } : null);
const originOf = (d) => (d.type === 'user' ? d.origin : (queuedOf(d) || {}).origin) || null;

// Lo que se saca de un renglón: quién habló y qué dijo. Los textos citados llevan las comillas escapadas, así que estas
// marcas sólo aparecen en el renglón que es de verdad eso; igual se confirma después de leerlo.
const peerOf = (d) => {
  const o = originOf(d);
  return o && o.kind === 'peer' && o.name ? { de: String(o.name), texto: shownText(o.body || ''), at: atOf(d), id: o.msg_id ? String(o.msg_id) : null } : null;
};

// El mensaje que la persona escribió en la oficina, tal como lo entrega el vigilante: el aviso de un gancho que la herramienta
// anota como aviso del sistema (`origin.kind: task-notification`), con `[oficina <id>]` justo después del comando del gancho.
// El mismo texto dentro de un resultado de herramienta, un archivo o un mensaje de la persona no cuenta.
const OFFICE_HOOK = /hook blocking error from command "[^"\n]*": \[oficina ([0-9a-f]{32})\] [^\n]*?Dice: ([\s\S]*?)\n<\/system-reminder>/;
const officeOf = (d) => {
  const o = originOf(d);
  if (!o || o.kind !== 'task-notification' || d.isSidechain) return null;
  const q = queuedOf(d);
  const text = q ? q.text : (d.message ? textsOf(d.message.content).join('\n') : '');
  const m = OFFICE_HOOK.exec(text);
  return m ? { id: m[1], texto: shownText(m[2]), at: atOf(d) } : null;
};
const sentOf = (d) => {
  if (d.type !== 'assistant' || !d.message || !Array.isArray(d.message.content)) return [];
  return d.message.content.filter((c) => c && c.type === 'tool_use' && c.name === 'SendMessage' && c.input && typeof c.input.message === 'string' && c.input.message)
    .map((c) => ({ a: bareName(c.input.to), texto: shownText(c.input.message), at: atOf(d) }));
};
// un turno que no arrancó la persona: un mensaje de otra sesión o el aviso de una tarea de fondo que terminó (no el de
// la oficina, que es de la persona). `{ origen, at }`, o null
const otherStartOf = (d) => {
  if (d.isSidechain) return null;
  const o = originOf(d);
  if (o && o.kind === 'peer' && o.name) return { origen: `a un mensaje de ${String(o.name)}`, at: atOf(d) };
  if (o && o.kind === 'task-notification' && !officeOf(d)) return { origen: 'al terminar una tarea de fondo', at: atOf(d) };
  return null;
};
const personOf = (d) => {
  if (d.type !== 'user' || d.isMeta || d.toolUseResult || !d.origin || d.origin.kind !== 'human' || !d.message) return null;
  const t = textsOf(d.message.content).find((x) => x.trim());
  // una orden del programa (`<local-command…>`) no es un mensaje de la persona
  return t && notFromPerson(t) && !/^\s*<system-reminder>/.test(t) ? null : { texto: t ? shownText(t) : NO_TEXT, at: atOf(d) };
};

// El primer mensaje de la conversación, de lo que se guarda como escrito por una persona; null si no se lee.
function startingMessage(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    for (const line of wholeLines(buf.subarray(0, n).toString('utf8'), false, n === HEAD_BYTES)) {
      const d = parsed(line);
      const said = d ? personOf(d) : null;
      if (said) return said;
    }
    return null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

const { dayTokens, newCount, addTurn, TOKEN_STEP_BYTES } = require('./transcript-tokens.js');

function countLine(line, count, isAgent) {
  const claude = line.includes('"usage"');
  if (!claude && !line.includes('"token_count"') && !line.includes('"turn_context"')) return;
  let d;
  try { d = JSON.parse(line); } catch { return; }
  if (!d || typeof d !== 'object') return;
  if (d.type === 'assistant' && d.message && d.message.usage && typeof d.message.usage === 'object') {
    const m = d.message;
    if (m.model === '<synthetic>' || (d.isSidechain && !isAgent)) return;
    addTurn(count, m.id || d.uuid, m.usage);
    // el esfuerzo de esta respuesta: el del turno, o el de la sesión si el del turno falta. Nunca el de la configuración
    const esfuerzo = typeof d.perTurnEffort === 'string' ? d.perTurnEffort : typeof d.effort === 'string' ? d.effort : null;
    if (!isAgent) count.ultimo = { contexto: (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0) + (m.usage.cache_read_input_tokens || 0), modelo: typeof m.model === 'string' ? m.model : null, esfuerzo };
    return;
  }
  // Codex escribe el modelo y el esfuerzo de cada turno en su `turn_context`; el esfuerzo viene vacío si no se eligió
  if (d.type === 'turn_context' && d.payload && typeof d.payload === 'object') {
    count.codexTurno = { modelo: typeof d.payload.model === 'string' ? d.payload.model : null, esfuerzo: typeof d.payload.effort === 'string' ? d.payload.effort : null };
    return;
  }
  const p = d.type === 'event_msg' && d.payload;
  if (p && p.type === 'token_count' && p.info && p.info.total_token_usage && p.info.last_token_usage) {
    count.codex = { total: p.info.total_token_usage, contexto: p.info.last_token_usage.input_tokens, ventana: p.info.model_context_window };
  }
}

/** Suma a `count` lo que creció el archivo desde la última vez. Un renglón a medio escribir queda para la próxima. */
function countTokens(file, count, { isAgent = false } = {}) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return count; }
  try {
    const size = fs.fstatSync(fd).size;
    // más chico que antes: la conversación se reescribió, y se cuenta de nuevo
    if (size < count.offset) Object.assign(count, newCount());
    let carry = Buffer.alloc(0);
    let at = count.offset;
    while (at < size) {
      const chunk = Buffer.alloc(Math.min(TOKEN_STEP_BYTES, size - at));
      const n = fs.readSync(fd, chunk, 0, chunk.length, at);
      if (!n) break;
      at += n;
      const whole = Buffer.concat([carry, chunk.subarray(0, n)]);
      const lastEnd = whole.lastIndexOf(10);
      if (lastEnd < 0) { carry = whole; continue; }
      for (const line of whole.subarray(0, lastEnd).toString('utf8').split('\n')) if (line) countLine(line, count, isAgent);
      carry = whole.subarray(lastEnd + 1);
    }
    count.offset = at - carry.length;
  } catch { /* lo que no se pudo leer queda sin contar: se reintenta en la próxima foto */ } finally { fs.closeSync(fd); }
  return count;
}

// La ventana publicada de cada modelo (al 6/10/2026). Un modelo que no está acá no tiene porcentaje: no se inventa.
const PUBLISHED_WINDOW = {
  'claude-fable-5-1': 1000000, 'claude-fable-5': 1000000, 'claude-opus-5-5': 1000000, 'claude-opus-5': 1000000, 'claude-opus-4-8': 1000000,
  'claude-opus-4-7': 1000000, 'claude-opus-4-6': 1000000, 'claude-sonnet-5-5': 1000000, 'claude-sonnet-5': 1000000, 'claude-sonnet-4-6': 1000000,
  'claude-haiku-5-5': 1000000, 'claude-haiku-4-5': 200000,
};

/**
 * Contra qué se mide el contexto: el límite donde la sesión se compacta sola, que es lo que dice cuánto le queda; sin él, la
 * ventana del modelo. Si el contexto pasó el límite, éste no vale para esa sesión: se usa la ventana. null si ninguno sirve.
 */
function contextLimit(modelo, contexto, modelSettings) {
  if (!modelo) return null;
  const bare = modelo.replace(/\[[^\]]*\]$/, '');
  const conf = modelSettings && modelSettings[bare];
  const own = conf && Number.isFinite(conf.autoCompactWindow) && conf.autoCompactWindow > 0 ? conf.autoCompactWindow : null;
  const published = PUBLISHED_WINDOW[bare] || null;
  return [own, published].find((v) => v && contexto <= v) || null;
}

/**
 * Los tokens de una sesión: `{ contexto, limite, lectura, escritura, cache, agentes, modelo, esfuerzo }` (el modelo y el
 * esfuerzo de su última respuesta, o null), o `{ noMedido: true }` sin un conteo
 * legible. `counts` recuerda por archivo hasta dónde se leyó, y vive lo que viva quien llama.
 */
function readSessionTokens(file, counts, { modelSettings } = {}) {
  const countOf = (f) => { if (!counts.has(f)) counts.set(f, newCount()); return counts.get(f); };
  const main = countTokens(file, countOf(file));
  if (main.codex) {
    const t = main.codex.total;
    const cached = t.cached_input_tokens || 0;
    const ventana = Number.isFinite(main.codex.ventana) && main.codex.ventana > 0 ? main.codex.ventana : null;
    const turno = main.codexTurno || {};
    return { contexto: main.codex.contexto, limite: ventana, lectura: Math.max(0, (t.input_tokens || 0) - cached), escritura: t.output_tokens || 0, cache: cached, agentes: 0, modelo: turno.modelo || null, esfuerzo: turno.esfuerzo || null };
  }
  if (!main.ultimo) return { noMedido: true, ...(main.codexTurno ? { modelo: main.codexTurno.modelo, esfuerzo: main.codexTurno.esfuerzo } : {}) };
  const dir = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')); } catch { /* sin agentes */ }
  const total = { lectura: main.lectura, escritura: main.escritura, cache: main.cache };
  for (const n of names) {
    const f = path.join(dir, n);
    const a = countTokens(f, countOf(f), { isAgent: true });
    for (const k of Object.keys(total)) total[k] += a[k];
  }
  const { contexto, modelo, esfuerzo } = main.ultimo;
  return { contexto, limite: contextLimit(modelo, contexto, modelSettings), ...total, agentes: names.length, modelo, esfuerzo };
}

/**
 * Los últimos mensajes de una sesión, a pedido. En toda sesión, `conVos`: lo que la persona le escribió (tipeado en su
 * pestaña, o desde la oficina con `oficina: true` e id) y la respuesta de cada turno: `[{ quien: 'vos' | 'sesion', texto, at }]`.
 * También los turnos que no arrancó la persona (un mensaje de otra sesión, una tarea de fondo que terminó): su respuesta,
 * con `sinPersona: true` y `origen`. Todos los turnos que entran en los bytes leídos, hasta TURNS_MAX. En una sesión que no es la coordinadora, además `conCoordinadora: [{ de, texto, at, propio }]`
 * (los últimos 10) y, si es de fondo, el mensaje con que arrancó (`arranque`), que no se cuenta como de la persona. En la
 * coordinadora, `conSesiones: [{ sesion, at, mensajes: [{ de, texto, at }] }]`, con la sesión que habló último primero y a lo
 * sumo los últimos 10 mensajes de cada una; sus respuestas van con `quien: 'coordinadora'`. Se agrupa por el nombre: es lo
 * que trae el mensaje. Lee hacia atrás y termina al juntarlos, o en el tope: con la coordinadora siempre puede aparecer otra
 * sesión, así que llega al tope. Sin coordinadora designada, `conVos` y `sinCoordinadora: true`.
 */
function readConversation(file, { coordinator, isCoordinator = false, background = false, maxBytes } = {}) {
  const coord = Boolean(coordinator) && isCoordinator;
  const arranque = !coord && background ? startingMessage(file) : null;
  const conVos = [];
  const conCoordinadora = [];
  // un Map guarda el orden en que aparecen: leyendo hacia atrás, la que habló último va primero
  const bySession = new Map();
  const addTo = (sesion, m) => {
    if (!bySession.has(sesion)) bySession.set(sesion, { sesion, at: m.at, mensajes: [] });
    const row = bySession.get(sesion);
    if (row.mensajes.length < WITH_SESSIONS) row.mensajes.push(m);
  };
  let answer = null;
  let turns = 0;
  const enough = () => turns >= TURNS_MAX && (!coordinator || conCoordinadora.length >= WITH_COORDINATOR);
  eachLineBackward(file, { maxBytes: maxBytes || (coord ? COORDINATOR_CONVERSATION_BYTES : SESSION_CONVERSATION_BYTES) }, (line) => {
    if (line.includes('"stop_hook_summary"')) {
      // un turno que terminó: lo que se vea de acá para atrás ya es de otro
      answer = null;
      return false;
    }
    const isPerson = line.includes('"kind":"human"');
    const isPeer = line.includes('"kind":"peer"');
    const isSend = line.includes('"SendMessage"');
    const isOffice = line.includes('[oficina ');
    const isText = line.includes('"type":"assistant"') && line.includes('"type":"text"');
    const isTask = line.includes('"kind":"task-notification"');
    if (!isPeer && !isSend && (turns >= TURNS_MAX || (!isPerson && !isText && !isOffice && !isTask))) return false;
    const d = parsed(line);
    if (!d) return false;
    const got = peerOf(d);
    if (coord) {
      if (got) addTo(got.de, { de: got.de, texto: got.texto, at: got.at });
      for (const s of sentOf(d).reverse()) if (s.a !== coordinator && !SUBAGENT_ID.test(s.a)) addTo(s.a, { de: coordinator, texto: s.texto, at: s.at });
    } else if (coordinator && conCoordinadora.length < WITH_COORDINATOR) {
      if (got && got.de === coordinator) conCoordinadora.push({ de: got.de, texto: got.texto, at: got.at, propio: false });
      for (const s of sentOf(d).reverse()) if (s.a === coordinator) conCoordinadora.push({ de: null, texto: s.texto, at: s.at, propio: true });
    }
    if (turns >= TURNS_MAX) return coord ? false : enough();
    if (d.type === 'assistant' && answer === null && d.message) {
      const t = [...textsOf(d.message.content)].reverse().find((x) => x.trim());
      if (t) answer = { quien: coord ? 'coordinadora' : 'sesion', texto: shownText(t), at: atOf(d) };
    }
    const person = personOf(d);
    const office = person ? null : officeOf(d);
    const isStart = Boolean(person && arranque && person.at === arranque.at && person.texto === arranque.texto);
    if ((person && !isStart) || office) {
      if (answer) conVos.push(answer);
      conVos.push(office ? { quien: 'vos', texto: office.texto, at: office.at, oficina: true, id: office.id } : { quien: 'vos', texto: person.texto, at: person.at });
      answer = null;
      turns += 1;
    } else {
      const otro = otherStartOf(d);
      if (otro) {
        if (answer) { conVos.push({ ...answer, sinPersona: true, origen: otro.origen }); turns += 1; }
        answer = null;
      }
    }
    return coord ? false : enough();
  });
  if (coord) return { conVos: conVos.reverse(), conSesiones: [...bySession.values()].map((s) => ({ ...s, mensajes: s.mensajes.reverse() })) };
  const out = { conVos: conVos.reverse() };
  if (coordinator) out.conCoordinadora = conCoordinadora.slice(0, WITH_COORDINATOR).reverse();
  else out.sinCoordinadora = true;
  if (arranque) out.arranque = arranque;
  return out;
}

// ── los frenos de un hilo ─────────────────────────────────────────────────────────────────────────────────────────

const CLAUDE_BRAKE = /^(?:<tool_use_error>)?PreToolUse:\S+ hook error: /;
// la negativa de los permisos de Claude Code: no es un freno del arnés, y sólo la cuenta quien la pide
const CLAUDE_DENIAL = /^(?!Exit code)[^\n]*\b(?:was|has been) denied\b/;
const CLAUDE_WRAP_END = '</tool_use_error>';
const CODEX_BRAKE = /(?:^|\n)Command blocked by PreToolUse hook: ([\s\S]*)$/;
const NEXT_STEPS = 3;

/** Los registros de un hilo. Una línea a medias se saltea; con `strict` tira, para quien cuenta y no puede perder ninguna. */
function readRecords(tp, { strict = false } = {}) {
  const out = [];
  for (const l of fs.readFileSync(tp, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch (e) { if (strict) throw e; }
  }
  return out;
}

const resultText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');

/** Lo que una herramienta iba a correr, en una línea: el comando, o la ruta que iba a escribir. */
function commandOf(input) {
  if (typeof input === 'string') {
    try { return commandOf(JSON.parse(input)); } catch { return input; }
  }
  if (!input || typeof input !== 'object') return '';
  const c = input.command || input.cmd || input.file_path || input.path;
  return Array.isArray(c) ? c.join(' ') : String(c || '');
}

/**
 * Los frenos del hilo, del primero al último: `[{ message, command, at, next }]`, con las llamadas que siguieron a cada uno
 * en `next` (`[{ tool, command }]`, hasta NEXT_STEPS). Sirve para los hilos de Claude Code y de Codex. Con `denials`,
 * también las negativas de los permisos de Claude Code.
 *
 * UN FRENO, UNA VEZ. El hilo de Claude Code guarda además copias de lo que se le mandó al modelo (`api-request-blob`), sin
 * hora y con resultados de herramientas que ya estaban en el hilo. Contadas como frenos nuevos, salían repetidas y sin
 * hora, y `new Date(null)` las mostraba a las 21:00 (el 1/1/1970 en Argentina). Por eso cada llamada cuenta una vez, y
 * su hora y su comando salen del registro que los trae.
 */
function brakesOf(records, { denials = false } = {}) {
  const calls = new Map();
  const out = [];
  const seen = new Map();
  const add = (id, message, at) => {
    const was = id ? seen.get(id) : null;
    if (was) { if (!was.at && at) was.at = at; return; }
    const brake = { message, command: '', at, next: [] };
    if (id) seen.set(id, brake);
    out.push(brake);
  };
  for (const r of records) {
    const p = r && r.type === 'response_item' && r.payload && typeof r.payload === 'object' ? r.payload : null;
    if (p) {
      if (/^(?:custom_tool_call|function_call|local_shell_call)$/.test(String(p.type)) && p.call_id) calls.set(p.call_id, { tool: String(p.name || ''), command: commandOf(p.input !== undefined ? p.input : p.arguments) });
      if (/^(?:custom_tool_call_output|function_call_output)$/.test(String(p.type))) {
        const m = CODEX_BRAKE.exec(resultText(p.output));
        if (m) add(p.call_id, m[1], r.timestamp);
      }
      continue;
    }
    const msg = r && (r.message || r);
    const content = msg && Array.isArray(msg.content) ? msg.content : [];
    for (const b of content) {
      if (!b) continue;
      if (b.type === 'tool_use' && b.id) calls.set(b.id, { tool: String(b.name || ''), command: commandOf(b.input) });
      if (b.type === 'tool_result' && b.is_error === true && (msg.role || r.type) === 'user') {
        const t = resultText(b.content).trim();
        if (!CLAUDE_BRAKE.test(t) && !(denials && CLAUDE_DENIAL.test(t))) continue;
        let rest = t.replace(CLAUDE_BRAKE, '').replace(/^<tool_use_error>/, '');
        if (t.startsWith('<tool_use_error>') && rest.endsWith(CLAUDE_WRAP_END)) rest = rest.slice(0, -CLAUDE_WRAP_END.length).trimEnd();
        if (rest.startsWith('[')) { const i = rest.indexOf(']: '); if (i >= 0) rest = rest.slice(i + 3); }
        add(b.tool_use_id, rest, r.timestamp);
      }
    }
  }
  const ids = [...calls.keys()];
  for (const [id, brake] of seen) {
    if (!calls.has(id)) continue;
    const i = ids.indexOf(id) + 1;
    brake.command = calls.get(id).command;
    brake.next = ids.slice(i, i + NEXT_STEPS).map((k) => calls.get(k));
  }
  return out;
}

module.exports = { brakesOf, readRecords, unnumbered, plain, plainWhole, officeOf, peerOf, personOf, eachLineBackward, readTranscript, recentSteps, backgroundPendingIds, wholeLines, codexTranscript, peerMessagesSince, readConversation, coverSecrets, readSessionTokens, dayTokens, contextLimit, encargoOf, HEAD_BYTES, TAIL_BYTES, ENCARGO_MAX, FRASE_MAX };
