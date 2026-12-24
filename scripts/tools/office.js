#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * office.js — el trabajo en curso de esta máquina dibujado como una oficina en 3D (el comando /office).
 *
 *   node office.js [--open] [--json] [--out <archivo>] [--now <fecha>]
 *   node office.js --owner-waits [--now <fecha>]
 *
 * Los datos son los de /wip (work-in-progress.js, con los pedidos ya preguntados), las firmas pendientes de la
 * coordinación y la sesión coordinadora designada. Cada sesión es una persona en su escritorio: su nombre, su estado
 * en palabras, la hora de fin con su atraso o adelanto, el avance, lo que hace y lo que hace mientras tanto. El estado
 * sale de si la sesión trabaja, no del paso: ocupada, parada o esperando algo del dueño, lo que dice su herramienta. El
 * atraso de una corrida se mide contra la hora de su paso (`horaDelPaso`, la anota marker.js); sin ella, contra su promesa
 * (su arranque más su estimado, del marcador); sin estimado, contra la primera hora que se vio para esa sesión y ese
 * trabajo, guardada en `<estado>/office/promises.json`.
 * La sección «El trabajo» se ve en tablas o en kanban. El kanban tiene cinco columnas (Sin sesión, En curso, Tu firma, Esperan entrar, Terminados): En curso, Tu firma
 * y Esperan entrar salen del estado real, y el tablero de la coordinadora (`<estado>/coordination/tablero.json`) suma lo que la
 * máquina no sabe. Una fila con `historia` toma su estado de la corrida; con `pedido`, de consultarlo. El panel de la
 * pared cuenta esas columnas. Sin pipeline, la tarjeta dice el encargo, lo que hace ahora y su última acción, leídos del
 * principio y del final de su conversación (scripts/lib/session-transcript.js): van sólo en la foto viva y en `--json`.
 * El título de una sesión es lo que ella dice que hace: su carril o su nota (`marker.js doing`), o su último mensaje; el
 * encargo se muestra como encargo, porque son las instrucciones de quien la abrió. «En curso» es lo que tiene una sesión
 * viva haciéndolo: lo que no, va a su columna y una sola vez. «Corriendo pruebas» se dice sólo si el árbol de procesos de la
 * sesión tiene pruebas corriendo. Una hora de fin que pasó no es un pronóstico: se dice que se pasó y desde cuándo no hay novedades.
 *
 * Las tablas «Hoy» y «Pendientes» (`buildTables`) se arman solas de las mismas tarjetas que el kanban: una fila por tema, con
 * una línea de estado contada de las tarjetas. Nadie las escribe. El tema de cada trabajo sale de office/topics.js, que corre
 * de fondo: armar la foto no llama al modelo ni lo espera.
 *
 * `--open` abre la oficina viva: arranca el proceso local de office/server.js (o reusa el que ya está) y abre su
 * dirección; la página recibe cada cambio por WebSocket. `--out` escribe la foto fija en un archivo, y `--json` imprime
 * los datos. `--owner-waits` imprime, para la coordinadora (`coordination.js owner-next` y `owner-wait`), lo que «Tu firma»
 * tiene esperando a una sesión (`ownerWaitsOf`), con su ficha, sin escribir nada. La foto fija es un solo archivo, sin nada de afuera: la librería 3D (three.js 0.160.0, MIT, en
 * office/vendor/three/) va adentro, y si el navegador no puede dibujar en 3D se ve la tabla. Sólo mira: no cambia nada
 * del trabajo de las sesiones.
 *
 * Con la oficina viva, un mensaje entre dos sesiones vuela como un sobre entre sus escritorios (`sobres` en la foto: quién,
 * a quién y cuándo, sin el texto). Al tocar a una persona, la página le pide al proceso sus últimos mensajes con la
 * coordinadora; los de la coordinadora incluyen los que cruzó con la persona. Ese texto no entra en la foto: no llega a
 * ningún otro lado, y la página no puede mandar nada de vuelta. Cada sesión dice cómo trabaja (`comoTrabaja`), de su marca.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { designacionVigente } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
const { OVERDUE_HOUR: OVERDUE, wipNow, sessionsBySid, codexNames, realState, replacedByNewer, hourVerdict, readPrs, offQueueOf, identityOf, remoteOfFolder, SAFE_SID, LOOSE_STALE_MS, SAVE_WAIT, SAVE_ASK, SAVE_WAITS, SAVE_OK, listedName } = require('./work-in-progress.js');
const topics = require(path.join(__dirname, 'office', 'topics.js'));
// las tablas y las filas del tablero viven aparte: la imagen del sitio las carga sin office.js (historia 8.342)
const { buildTables, buildBoard, tocaDelTablero, boardView, workCards, quietLine, KANBAN_COLUMNS, NO_NUMBER } = require(path.join(__dirname, 'office', 'tables.js'));
const boardTool = require(path.join(__dirname, 'office', 'board.js'));
const { closesOf } = require(path.join(ROOT, 'scripts', 'lib', 'pr-messages.js'));
const PS = require(path.join(__dirname, 'office', 'project-stories.js'));
const FLOW = require(path.join(__dirname, 'office', 'flow.js'));
const FORECAST = require(path.join(__dirname, 'office', 'forecast.js'));
// el estado de una historia de los proyectos, en palabras
const STORY_STATE_WORD = { 'ready-for-dev': 'lista', 'in-progress': 'en curso', review: 'en revisión' };
// la fila escrita a mano sin numerar
const signatureList = require(path.join(ROOT, 'scripts', 'lib', 'signature-list.js'));
const sessionState = require(path.join(ROOT, 'scripts', 'lib', 'session-state.js'));
const waitCard = require(path.join(ROOT, 'scripts', 'lib', 'owner-wait-card.js'));
const { readTranscript, codexTranscript, peerMessagesSince, readConversation, readSessionTokens, TAIL_BYTES } = require(path.join(ROOT, 'scripts', 'lib', 'session-transcript.js'));

const PARTS = require('./office/page-parts.js');
const { MODULES, moduleSource } = PARTS;
// Los estados de una sesión que trabaja o espera: los únicos en que estar callada dice algo.
const QUIET_STATES = new Set(['trabajando', 'prueba', 'firma', 'pregunta', 'espera', 'esperando']);
// lo que le toca contestar a una persona: una firma o una pregunta. La coordinadora que espera eso no dice «Coordinando»
const ASKS_OWNER = new Set(['firma', 'pregunta']);
const OWNER_WAITS_CARDS_MS = 25000;
// lo que una firma ya aprobada deja de pedirle al dueño: el plan y el guardado, cada uno con la firma que lo aprueba
// (signatures.js). Un cuadro de permiso en pantalla lo sigue esperando
const REPEAT_WAITS = new Map([['que apruebes el plan', 'plan-approval'], [SAVE_WAIT, 'save']]);
// Las clases de trabajo sin corrida abierta: lo que hacen se lee de su conversación.
const NO_RUN_KINDS = new Set(['activity', 'nomarker', 'loose', 'note']);
// El nombre del paso que espera la aprobación del dueño, como lo anota el archivo de estado de la sesión.
const PLAN_STEP_NAME = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js')).stepName('approve-plan');
const PROMISE_KEEP_MS = 24 * 3600000;
// Claude deja el estado de una sesión en «idle» aunque siga escribiendo su conversación (con trabajo de fondo, por ejemplo). Si
// escribió bastante después de que su estado dijo parada, no paró: el fin de un turno escribe sus últimos renglones enseguida.
const WRITES_AFTER_STOP_MS = 60000;
const STILL_WORKING_MS = 5 * 60000;
// la sesión callada (decisión 20): sin novedades hace más de este umbral, en minutos; el perfil del equipo lo cambia
// con `office.quiet_minutes`, desde el sitio
const QUIET_DEFAULT_MIN = 15;
// un archivo de estado inactivo de más de un día no se dibuja (los de Codex nunca se borran); queda en disco
const SESSION_FILE_KEEP_MS = 24 * 3600000;
// Hasta 10 escritorios, según cuántas sesiones haya; las demás quedan en las tarjetas de abajo. El tope de sesiones por
// coordinadora no cuenta acá: la oficina muestra todas las de la máquina.
const MAX_DESKS = 10;
// Hasta cinco, los cinco lugares de siempre; más, dos filas de cinco a los costados del sofá: [x, z, giro].
const FIVE = [[5.6, 1.45, 0], [1.95, 3.1, Math.PI / 2], [8.75, 6.9, Math.PI / 2], [1.95, 7.0, Math.PI / 2], [5.3, 8.55, 0]];
const GRID = [1.6, 3.4, 5.2, 7.0, 8.8].flatMap((z) => [[2.6, z, 0], [8.4, z, 0]]);
/** Los lugares de `n` escritorios (como mucho MAX_DESKS). */
const deskSlots = (n) => (n <= FIVE.length ? FIVE : GRID).slice(0, Math.min(n, MAX_DESKS));

const pad = (n) => String(n).padStart(2, '0');
const orElse = (v, other) => (v != null ? v : other);
// La hora local como la lee la página: 'YYYY-MM-DDTHH:MM'.
const localIso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
// La hora como la dice la página: «sáb 19:36».
const dayHhmm = (ms) => `${DAYS[new Date(ms).getDay()]} ${hhmm(ms)}`;
const difTxt = (m) => { const a = Math.abs(m); return a < 60 ? `${a} min` : `${Math.floor(a / 60)} h ${pad(a % 60)}`; };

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

// Una oración llana por sesión: qué está haciendo, sin el detalle técnico de /wip.
function sentenceOf(estado, x, row) {
  if (estado === 'firma') return 'Espera tu respuesta o un permiso.';
  if (estado === 'pregunta') return 'Te hizo una pregunta en su pantalla.';
  if (estado === 'coordina') return 'Coordina las sesiones de esta máquina.';
  // terminado sin cerrar: la ejecución con todos sus pasos hechos, o el camino corto con su pedido
  if (x.finishedOpen && x.kind === 'loose') return `Terminó «${plain(x.text) || 'un camino corto'}»: falta cerrar el camino corto${x.openPr ? ` (${x.openPr})` : ''}.`;
  if (x.finishedOpen) return x.finishedReview
    ? `Terminó la story ${x.storyId || '?'}: falta revisar lo cambiado después de los revisores.`
    : `Terminó la story ${x.storyId || '?'}: falta cerrarla.`;
  if (x.kind === 'pipeline') {
    const step = (x.steps || []).find((s) => s.id === x.current);
    return step ? `Va por el paso «${step.name}».` : 'Implementa su historia.';
  }
  if (x.kind === 'finished') return x.saveOk ? `${SAVE_OK}.` : `${SAVE_WAITS}.`;
  if (x.kind === 'entering') return 'Terminó: sus cambios están entrando a los repos.';
  if (x.kind === 'stalled') {
    return /choca con main/.test(row.state || '')
      ? 'Terminó, pero sus pedidos no están en la cola y su pedido choca con main.'
      : 'Terminó, pero sus pedidos no están en la cola.';
  }
  // el trabajo suelto y la nota dicen con sus palabras qué hacen
  if ((x.kind === 'loose' || x.kind === 'note') && plain(x.text)) return plain(x.text);
  if (x.kind === 'loose') return 'Hace un trabajo suelto, sin pasos fijos.';
  if (x.kind === 'note') return 'Trabaja en algo de fondo.';
  if (x.kind === 'activity') return 'Trabaja sin pipeline.';
  if (x.kind === 'nomarker') return 'Sigue con algo: tocó archivos hace poco.';
  return 'Trabaja.';
}

// Lo que corre pruebas, en la línea de un proceso. El comando de una consola (`zsh -c "… vitest …"`) o una búsqueda
// (`grep vitest`) nombra pruebas sin correrlas; su hijo, si las corre, se reconoce solo.
const TEST_COMMAND = /(?:^|[\s/\\])(?:test-gate\.sh|run-suites(?:-json)?\.js|pytest|(?:vitest|jest)(?:\.[cm]?js|\.cmd)?)(?:\s|$)|node_modules[\\/](?:vitest|jest)[\\/]|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t)\b|\b(?:go|cargo|dotnet)\s+test\b|\bdotnet\s+vstest\b|\bplaywright\s+test\b|\s--test(?:\s|$)|\.test\.(?:js|ts|sh)(?:\s|$)/;
const ONLY_NAMES_TESTS = /^(?:(?:ba|z|da|k)?sh\s+-l?c\b|(?:grep|rg|sed|awk|cat|tail|head)\b)/;
/**
 * ¿Hay pruebas corriendo bajo este proceso? true o false, mirando sus descendientes en `processes` (`{ pid, ppid, comando }`,
 * de `leerArbol`); null si no se puede saber: sin la lista de procesos (Windows), sin el proceso de la sesión o si no está en
 * la lista. Codex corre
 * sus comandos desde un servidor compartido: no encontrarlas bajo su proceso no dice que no las haya.
 */
function runningTests(pid, processes, tool = 'claude') {
  if (!Array.isArray(processes) || !Number.isInteger(pid) || pid <= 0 || !processes.some((p) => p.pid === pid || p.ppid === pid)) return null;
  const children = new Map();
  for (const p of processes) { if (!children.has(p.ppid)) children.set(p.ppid, []); children.get(p.ppid).push(p); }
  const seen = new Set([pid]);
  const queue = [pid];
  while (queue.length) {
    for (const c of children.get(queue.pop()) || []) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      queue.push(c.pid);
      // el programa se mira sin su carpeta: una carpeta que se llama «cat» no lo vuelve una lectura
      if (TEST_COMMAND.test(c.comando) && !ONLY_NAMES_TESTS.test(c.comando.replace(/^\S*[\\/]/, ''))) return true;
    }
  }
  return tool === 'codex' ? null : false;
}

// Un agente de Codex en la línea de un proceso: `codex exec`, directo o por su lanzador de Node. Se mira qué programa corre:
// un comando que sólo nombra a Codex (`grep "codex exec"`) no es un agente.
const CODEX_AGENT = /^(?:\S*[\\/])?(?:(?:node|bun)(?:\.exe)?\s+\S*[\\/])?codex(?:\.js|\.exe)?\s+exec(?:\s|$)/i;
// Un agente de Claude corre dentro de su sesión, sin proceso propio: cuenta como activo si su archivo se tocó hace menos que esto
const CLAUDE_AGENT_ACTIVE_MS = 3 * 60000;
// Una tanda de agentes con la carpeta quieta hace más que esto ya terminó: sus archivos no se miran
const AGENT_BATCH_KEEP_MS = 6 * 3600000;
const REVIEW_STEPS = new Set(['reviewers', 'adversarial-pass', 'Revisores', 'Pase adversarial']);

/**
 * Cuántos agentes de Codex corren bajo este proceso, mirando sus descendientes en `processes`. El lanzador de Node y su
 * programa son el mismo agente: al encontrar uno no se sigue bajando. null sin la lista de procesos (Windows) o sin el proceso.
 */
function codexAgentsUnder(pid, processes) {
  if (!Array.isArray(processes) || !Number.isInteger(pid) || pid <= 0) return null;
  const children = new Map();
  for (const p of processes) { if (!children.has(p.ppid)) children.set(p.ppid, []); children.get(p.ppid).push(p); }
  const seen = new Set([pid]);
  const queue = [pid];
  let count = 0;
  while (queue.length) {
    for (const c of children.get(queue.pop()) || []) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      if (CODEX_AGENT.test(c.comando)) count += 1;
      else queue.push(c.pid);
    }
  }
  return count;
}

/** Cuántos agentes de Claude de esta conversación tocaron su archivo hace poco: una cuenta aproximada. Sólo mira fechas. */
function claudeAgentsActive(transcript, nowMs) {
  const root = path.join(path.dirname(transcript), path.basename(transcript, '.jsonl'), 'subagents');
  const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
  const namesIn = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
  const activeIn = (dir) => namesIn(dir).filter((n) => /^agent-.*\.jsonl$/.test(n)).filter((n) => {
    const at = mtimeOf(path.join(dir, n));
    return at != null && nowMs - at < CLAUDE_AGENT_ACTIVE_MS;
  }).length;
  let count = activeIn(root);
  const batches = path.join(root, 'workflows');
  for (const n of namesIn(batches)) {
    const dir = path.join(batches, n);
    const at = mtimeOf(dir);
    if (at != null && nowMs - at < AGENT_BATCH_KEEP_MS) count += activeIn(dir);
  }
  return count;
}

// Lo que dice una sesión de sus agentes: «Unos» si la cuenta incluye agentes de Claude, que es aproximada.
function agentsSaid({ codex, claude }, reviewing) {
  const total = codex + claude;
  const doing = reviewing ? 'revisando' : 'trabajando';
  if (total === 1) return `1 agente ${doing}`;
  return `${claude ? 'Unos ' : ''}${total} agentes ${doing}`;
}

// El estado real, corregido por la conversación: quien la sigue escribiendo mucho después de que su estado dijo parada no
// paró; y si dejó de escribir hace rato, paró cuando dejó de escribir.
function notStoppedYet(real, lastWrite, statusAt, nowMs) {
  if (real.estado !== 'parada' || !Number.isFinite(lastWrite) || !(statusAt > 0) || lastWrite <= statusAt + WRITES_AFTER_STOP_MS) return real;
  return nowMs - lastWrite <= STILL_WORKING_MS ? { estado: 'trabajando' } : { estado: 'parada', parada: `parada desde las ${hhmm(lastWrite)}` };
}
// Una hora de fin que pasó no es un pronóstico: se dice eso, y desde cuándo no hay novedades.
const overdueFin = (at) => ({ hora: OVERDUE, dif: Number.isFinite(at) ? `sin novedades desde las ${hhmm(at)}` : '', cls: 'late' });
const latest = (...times) => { const v = times.filter(Number.isFinite); return v.length ? Math.max(...v) : NaN; };

/**
 * El título de la tarjeta de las firmas de una sesión. La tarjeta va en una línea y corta con puntos lo que no entra, así
 * que cuántas esperan va delante del título, donde no se corta: «Firmas (3): …», o «(3) …» si la primera es un permiso.
 */
function signatureCardTitle(rows, isPermission = false) {
  const title = plain(rows[0].title);
  if (rows.length < 2) return `${isPermission ? '' : 'Firma: '}${title}`;
  return `${isPermission ? `(${rows.length}) ` : `Firmas (${rows.length}): `}${title}`;
}

/**
 * Lo que la lista de firmas pone en «Tu firma»: lo de la terminal, un renglón por fila; lo de una sesión, una sola tarjeta
 * por sesión. Con la sesión ya esperando la firma (`conTarjeta`), su tarjeta alcanza. `yaAvisada`: la sesión ya está en «te
 * toca» por lo que espera, el plan o el guardado. De un permiso sólo sale su título: el pedido no se muestra.
 */
function cardsOfSignatures(signatures, agents, sidOf) {
  const cards = [];
  const bySession = new Map();
  for (const s of signatures) {
    if (!s || !s.title) continue;
    const at = Number.isFinite(s.at) ? s.at : null;
    if (!s.destino) { cards.push({ titulo: `Firma: ${plain(s.title)}`, quien: 'vos', at, linea: `Firmar: ${plain(s.title)}`, sid: null }); continue; }
    const k = String(s.destino);
    if (!bySession.has(k)) bySession.set(k, []);
    bySession.get(k).push({ ...s, at });
  }
  for (const [sid, rows] of bySession) {
    rows.sort((a, b) => (a.at || 0) - (b.at || 0));
    const first = rows[0];
    const more = rows.length > 1 ? ` y ${rows.length - 1} más` : '';
    const isPermission = first.tipo === 'permiso';
    const agent = agents.find((a) => String(sidOf.get(a)) === sid);
    const quien = agent ? agent.nombre : plain(first.nombre) || plain(sid.slice(0, 8));
    const waits = Boolean(agent) && agent.estado === 'firma';
    // `cuenta`: cuántas firmas lleva la tarjeta; los números de «Tu firma» cuentan ésas, no las tarjetas
    cards.push({ titulo: signatureCardTitle(rows, isPermission), quien, at: first.at, conTarjeta: waits, sid, ...(rows.length > 1 ? { cuenta: rows.length } : {}),
      yaAvisada: waits && (agent.espera === 'que apruebes el plan' || agent.espera === SAVE_WAIT),
      linea: `${isPermission ? '' : 'Firmar: '}${plain(first.title)}${more} (${quien})` });
  }
  return cards;
}

/**
 * La mano levantada y a quién espera (`mano`: `dueno` o `coordinadora`). Al dueño: la sesión con la pantalla frenada
 * esperándolo, o la que pidió una firma que sigue pendiente en el registro, unida por el id de su sesión (`manoPor` dice
 * cuál). A la coordinadora: la que anotó que la espera, por su nombre o por la palabra. Si espera a los dos, al dueño.
 */
const HAND_LABEL = { dueno: 'Espera tu firma', coordinadora: 'Espera a la Coordinadora' };
function raiseHands(agents, signatures, sidOf, coordinatorName) {
  // lo que espera una sesión de otro proyecto no sale con su título: se dice de qué es, como sus tarjetas
  const raise = (a, who, por) => { a.mano = who; a.manoEtiqueta = HAND_LABEL[who]; if (por) a.manoPor = a.otroProyecto ? 'Otro proyecto' : por; };
  // qué espera ya lo dice su renglón «Espera»: la mano sólo nombra la firma pendiente, que no sale de otro lado
  for (const a of agents) if (ASKS_OWNER.has(a.estado)) raise(a, 'dueno', null);
  for (const s of [...signatures].sort((p, q) => (p.at || 0) - (q.at || 0))) {
    if (!s || !s.destino || !s.title) continue;
    const a = agents.find((x) => String(sidOf.get(x)) === String(s.destino));
    if (a && !a.manoPor) raise(a, 'dueno', `${s.tipo === 'permiso' ? '' : 'Firma: '}${plain(s.title)}`);
  }
  const word = (n) => new RegExp(`(?<![\\p{L}\\p{N}])${String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
  for (const a of agents) {
    if (a.mano || a.estado !== 'esperando') continue;
    const said = String(a.termina || '').replace(/^espera /, '');
    if (word('coordinadora').test(said) || (coordinatorName && word(coordinatorName).test(said))) raise(a, 'coordinadora', null);
  }
}

// Lo trabado, por a quién espera: la primera sesión abierta que nombra su espera, o el dueño; si no nombra a nadie, «otra
// cosa». La tanda más grande primero, y «otra cosa» al final.
const OWNER_WAIT = Symbol('el dueño');
// A quién espera una sesión «esperando»: la primera sesión que nombra su espera, o el dueño si no nombra ninguna y lo
// nombra a él; null si no nombra a nadie
function waitedBy(a, names) {
  const said = String(a.termina || '').replace(/^espera /, '');
  return names.find((n) => n !== a.nombre && new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(said)) || (/(?<![\p{L}\p{N}])dueñ[oa](?![\p{L}\p{N}])/iu.test(said) ? OWNER_WAIT : null);
}
const waitsForOwner = (a, names) => waitedBy(a, names) === OWNER_WAIT;
function stuckGroups(agents, coordinatorName) {
  const groups = new Map();
  const names = agents.map((a) => a.nombre).filter(Boolean);
  for (const a of agents) {
    if (a.estado !== 'esperando') continue;
    const said = String(a.termina || '').replace(/^espera /, '');
    const who = waitedBy(a, names);
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who).push(`${a.nombre}: ${said}`);
  }
  const verb = (n) => `${n} ${n === 1 ? 'espera' : 'esperan'}`;
  return [...groups.entries()].sort(([p, x], [q, y]) => (p === null) - (q === null) || y.length - x.length)
    .map(([who, filas]) => ({ titulo: who === null ? `${verb(filas.length)} otra cosa` : who === OWNER_WAIT ? `${verb(filas.length)} al dueño` : `${verb(filas.length)} a ${who === coordinatorName ? 'la ' : ''}${who}`, filas }));
}

/**
 * Los datos de la página, sin leer nada: `wip` es lo que devuelve wipNow, `signatures` las firmas pendientes,
 * `coordinatorSid` la sesión coordinadora (o null), `promises` la primera hora vista de cada sesión y story, `board` el
 * tablero de la coordinadora ya armado (`buildBoard`), `prAnswers` lo que contestó cada pedido que nombra (por
 * `<repo>#<número>`), `transcripts` lo que dice la conversación de cada sesión (por sesión), `backgroundTasks` cuántas tareas de fondo esperan las sesiones con corrida abierta (por sesión), `lastWrites` cuándo se escribió
 * por última vez la conversación de cada sesión y `processes` los procesos de la máquina (null: no se pudieron leer).
 * Devuelve `{ data, promises }`, con las promesas ya al día para guardarlas.
 */
function buildOffice({ wip, signatures = [], coordinatorSid = null, coordinatorName = null, promises = {}, nowMs = Date.now(),
  sessionFiles = [], codexNames: cxNames = new Map(), runningAgents = new Map(), quietMin = QUIET_DEFAULT_MIN, isAlive, board = null, prAnswers = new Map(), transcripts = null, backgroundTasks = new Map(), lastWrites = new Map(), processes = null, openPrs = [], openPrsNote = null, enteredPrs = [], waitingPrs = null, testSessions = new Set(), personSessions = new Set(), otherProjects = new Set(), projectOf = () => 'nuestro', projectOfRepo = () => 'nuestro', projectStories = null, ownerCard = null, pronostico = null, compartido = null, boardTopics = null } = {}) {
  const kept = {};
  for (const [k, p] of Object.entries(promises || {})) {
    if (p && Number.isFinite(p.at) && Number.isFinite(p.seen) && nowMs - p.seen < PROMISE_KEEP_MS) kept[k] = p;
  }
  // el archivo de estado de cada sesión, por sesión
  const files = new Map();
  for (const f of sessionFiles || []) if (f && f.session) files.set(String(f.session), f);
  const used = new Set();
  // la sesión de cada tarjeta: desempata dos con el mismo nombre, para que no cambien de escritorio
  const sidOf = new Map();
  // el paso de cada tarjeta de una ejecución, para decir si sus agentes revisan
  const stepOf = new Map();
  // lo que anotó que espera cada tarjeta, o que su pedido choca con main: decide su grupo de esperas
  const waitOf = new Map();
  const quiet =Number.isFinite(quietMin) && quietMin > 0 ? quietMin : QUIET_DEFAULT_MIN;
  const fileEnd = (f) => { const t = Date.parse(f && f.endAt); return Number.isFinite(t) ? t : null; };
  // la última novedad, para la página y su reloj: quieta más que el umbral, «sin novedades desde las HH:MM»
  const novelty = (a, f, ...newer) => {
    const at = latest(Date.parse(f.updatedAt), ...newer);
    if (!Number.isFinite(at)) return;
    a.novedadMs = at;
    a.sinPid = f.pid == null;
    // sin pid, pasadas las 2 h, inactiva: lo mismo que decide el reloj de la página, así la foto no la devuelve atrás
    if (a.sinPid && nowMs - at > sessionState.DEAD_AFTER_MS) {
      a.estado = 'inactiva';
      a.haciendo = `Inactiva: sin novedades desde las ${hhmm(at)}.`;
      delete a.espera;
      return;
    }
    // la parada ya dice desde cuándo; acá sólo cuenta si, sin pid, pasó el tiempo de darla por inactiva
    if (a.estado !== 'parada' && nowMs - at > quiet * 60000) a.callada = `sin novedades desde las ${hhmm(at)}`;
  };
  const agents = [];
  // la historia de cada tarjeta, para cruzarla con el tablero: en la página no van números de historia
  const storyOfAgent = new Map();
  // las corridas que terminaron y esperan entrar de una sesión que siguió con otra cosa
  const closedRuns = [];
  // qué espera del dueño cada corrida de una sesión cerrada, por sesión
  const halfwayOf = new Map();
  for (const h of wip.halfwayItems || []) if (h && h.sid != null && h.kind === 'run') halfwayOf.set(String(h.sid), h);
  const toldOwner = [];
  // la firma del registro ya aprobada (`aprobada`, de aprobadasSinRepetir) espera que su sesión repita el comando: no le
  // pide nada al dueño. Con qué firmas aprobadas cuenta cada sesión (`repite`): deja de esperarlo por su plan o su
  // guardado sólo si lo aprobado es esa firma (otra firma aprobada no aprueba el plan), y sólo sin un cuadro en pantalla
  // (`onScreen`: ése lo contesta el dueño). Otra firma suya sin aprobar no lo cambia: va sola a «Tu firma»
  // la desviada a la coordinadora (`conLaCoordinadora`, de delegation-routing.js) la firma ella: tampoco espera al dueño
  const pendingSigs = signatures.filter((s) => !(s && (s.aprobada || s.conLaCoordinadora)));
  const repite = new Map();
  for (const s of signatures) {
    if (!s || !s.aprobada || !s.destino) continue;
    const k = String(s.destino);
    repite.set(k, new Set([...(repite.get(k) || []), s.firma]));
  }
  // las sesiones con un cuadro en pantalla: no viaja en la foto, sólo decide acá
  const onScreenAgents = new Set();
  const repeats = (sid, espera, onScreen = false) => !onScreen && sid != null && REPEAT_WAITS.has(espera) && Boolean(repite.get(String(sid))) && repite.get(String(sid)).has(REPEAT_WAITS.get(espera));
  wip.rows.forEach((row, i) => {
    const d = (wip.details && wip.details[i]) || {};
    const x0 = (wip.extra && wip.extra[i]) || {};
    const f = d.sid != null ? files.get(String(d.sid)) || null : null;
    if (f) used.add(String(d.sid));
    // el trabajo de ahora: un carril o una nota posteriores toman la tarjeta. De una corrida terminada, que va aparte a su
    // columna; de una abierta sin actividad desde entonces, que queda debajo, en pausa, sin hora
    // Lo que la marca o el dueño esperan no se tapa: la corrida sigue con su tarjeta y lo nuevo va como «mientras tanto»
    // el cuadro que abre una sesión de prueba es parte de la prueba: no le toca a nadie
    const isTest = d.sid != null && testSessions.has(String(d.sid));
    const dNow = isTest ? { ...d, status: 'busy' } : d;
    const fNow = isTest && f ? { ...f, waitingForOwner: false } : f;
    const keeps = Boolean(x0.mark) || (x0.kind === 'pipeline' && x0.current === 'approve-plan' && realState(x0, dNow, fNow).estado === 'firma');
    const replacesClosed = !keeps && replacesClosedRun(x0);
    const replacesOpen = !keeps && replacedByNewer(x0, nowMs);
    const declared = x0.kind === 'loose' || x0.kind === 'note' ? plain(x0.text) : '';
    const runTitle = unnumbered(x0.batch) || unnumbered(x0.title) || declared || plain(row.work) || null;
    const x = replacesClosed || replacesOpen
      ? { kind: x0.meanwhileKind, text: x0.meanwhile, endAt: x0.meanwhileEnd, hourAt: x0.meanwhileDeclaredAt, promiseAt: x0.meanwhileDeclaredAt }
      : x0;
    const replaced = x !== x0;
    const proyecto = d.sid != null && otherProjects.has(String(d.sid)) ? 'otro' : projectOf(x0.cwd || x0.runFolder);
    if (replacesClosed) closedRuns.push({ titulo: runTitle, quien: row.session, storyId: x0.storyId, stalled: x0.kind === 'stalled', proyecto });
    // el archivo manda en lo que sabe: el paso mientras hay pipeline, el trabajo suelto declarado y la espera; lo que no
    // sabe (la entrada a los repos, la nota, la actividad sin marcador) sigue saliendo de /wip
    // lo terminado sin cerrar lo sabe /wip, no el archivo: el archivo guarda el motivo del carril, no que falta cerrarlo
    const knows = !replaced && Boolean(f) && !x.finishedOpen && ((x.kind === 'pipeline' && f.step) || x.kind === 'loose');
    const lastWrite = d.sid != null ? lastWrites.get(String(d.sid)) : undefined;
    const real = notStoppedYet(realState(x, dNow, fNow), lastWrite, Number(d.statusAt), nowMs);
    // un cuadro en pantalla (un permiso, una pregunta): el estado de una ejecución sin el paso del plan ni el guardado
    // terminado sigue esperando al dueño
    const onScreen = ASKS_OWNER.has(realState({ kind: 'pipeline' }, dNow, fNow).estado);
    // «Corriendo pruebas» sólo con pruebas corriendo: estar en el paso no alcanza
    const tests = real.estado === 'prueba' ? runningTests(f && f.pid, processes, f ? f.tool : undefined) : undefined;
    if (tests === false || tests === null) real.estado = 'trabajando';
    // lo que espera algo manda también sobre la coordinadora
    const isCoordinator = Boolean(coordinatorSid) && d.sid === coordinatorSid;
    const prsSaid = waitingPrs && d.sid != null ? waitingPrs.get(String(d.sid)) : null;
    // si ya pasó todo lo que esperaba, la espera vieja no se dice: se dice qué pasó. La que siguió trabajando la tapa sólo
    // mientras no está quieta: quieta con la marca puesta, vuelve a esperar (la fila de turnos pide confirmar, a propósito).
    // Quieta es lo que dice el estado de esta tarjeta (Codex por su archivo, el estado atrasado de Claude corregido)
    const quietNow = real.estado === 'parada';
    const waitingFor = (prsSaid && prsSaid.all) || (!quietNow && workedAfterWait(x0, lastWrite, d.status)) ? '' : plain(x0.waitingFor, { keepPrs: true });
    // quien declaró que espera a otro no está trabajando en eso, aunque siga escribiendo
    const declaredWait = Boolean(waitingFor) && !x.mark && !ASKS_OWNER.has(real.estado);
    const estado = isCoordinator && !ASKS_OWNER.has(real.estado) ? 'coordina' : declaredWait ? 'esperando' : real.estado;
    // el título es el de la tanda que corre, entero; sin tanda, el de la historia. Sin carril ni nota no hay título.
    const blind = row.work === 'no se ve qué hace' || x.kind === 'activity' || x.kind === 'nomarker';
    const titulo = blind ? null : replaced ? plain(x.text) || null : runTitle;
    // quien espera algo sigue diciendo por qué paso va; la firma sin más sólo se dice si no se sabe qué espera
    const said0 = knows && f.sentence ? f.sentence : sentenceOf(real.espera ? ASKS_OWNER.has(real.estado) ? 'espera' : estado : estado, x, row);
    const haciendo = x.kind === 'pipeline' && x.current === 'run-tests' && tests !== true && tests !== undefined
      ? `${said0} ${tests === false ? 'Ahora no hay pruebas corriendo.' : 'No se sabe si hay pruebas corriendo.'}` : said0;
    // la tarjeta de una ejecución dice la carpeta de esa ejecución: la del último archivo tocado puede ser de otro arreglo
    const a = { nombre: row.session, estado, titulo, haciendo, carpeta: (!replaced && x0.runFolder) || row.folder || null };
    if (real.espera) a.espera = real.espera;
    if (real.parada && estado === 'parada') a.parada = real.parada;
    if (knows && f.step) a.paso = f.step;
    if (titulo && !replaced && unnumbered(x.batch) && unnumbered(x.title)) a.historia = unnumbered(x.title);
    if (replacesOpen) a.enPausa = runTitle;
    // la corrida en pausa sigue abierta: su historia es de esta tarjeta y la fila del tablero no manda
    if (!replacesClosed && x0.storyId) storyOfAgent.set(a, String(x0.storyId));
    // al dueño le toca lo que le espera a él: aprobar un plan o dar el ok de guardar
    if (onScreen) onScreenAgents.add(a);
    if (a.espera === 'que apruebes el plan' && !repeats(d.sid, a.espera, onScreen)) toldOwner.push(`Aprobar el plan: ${titulo || haciendo} (${row.session})`);
    if (a.espera === SAVE_WAIT && !repeats(d.sid, a.espera, onScreen)) toldOwner.push(`${SAVE_ASK}: ${titulo || haciendo} (${row.session})`);
    if (estado === 'pregunta') toldOwner.push(`Contestar: ${titulo || haciendo} (${row.session})`);
    // la promesa que la corrida anotó al arrancar; sin estimado, es también la hora de fin de la que sigue trabajando.
    // La que terminó y espera entrar no la toma: su hora es la de la cola, y sin ella no hay hora (como en /wip)
    const promisedAt = Number.isFinite(x.promisedAt) ? x.promisedAt : null;
    const done = x.kind === 'entering' || x.kind === 'stalled' || x.kind === 'finished';
    const noteEnd = Number.isFinite(x.endAt) ? x.endAt : null;
    // el archivo de la sesión no sabe la hora que anotó una nota sobre su arreglo rápido
    // la hora nueva que anotó una ejecución con su nota manda sobre la de su paso
    const ownEnd = orElse(x.noteEnd, knows ? orElse(fileEnd(f), x.kind === 'loose' ? noteEnd : null) : noteEnd);
    // quien espera a otro no da una hora: dice qué espera y desde cuándo
    const rawEnd = x.mark || waitingFor || (prsSaid && prsSaid.all) ? null : ownEnd != null ? ownEnd : done ? null : promisedAt;
    // la hora que ya no dice nada se dice en palabras, no como atraso: la del trabajo que cambió y la vieja
    const verdict = x.kind === 'pipeline' || x.kind === 'loose' || x.kind === 'note'
      ? hourVerdict({ endAt: rawEnd, hourAt: orElse(x.noteEndAt, x.hourAt), activityAt: x.activityAt, nowMs, run: x.kind === 'pipeline' && x.noteEnd == null }) : null;
    // la hora vieja sigue siendo una hora que pasó; sólo la del trabajo que cambió ya no es de este trabajo
    const workChanged = Boolean(verdict) && verdict !== OVERDUE;
    const endAt = !workChanged && Number.isFinite(rawEnd) ? rawEnd : null;
    // lo que terminó y espera la cola no está atrasado: su hora pasada no se muestra. Los pedidos sin encolar no esperan
    // la cola: siguen con su atraso.
    // se mira la hora sin el corte de STALE_END_MS: esperar la cola más de 12 h sigue siendo esperar
    const waiting = Number.isFinite(x.endAt) && x.endAt < nowMs && x.kind === 'entering';
    // una corrida marcada dice su marca en lugar de la hora
    if (x.mark) { a.marca = x.mark; a.haciendo = x.mark; a.termina = x.mark; }
    // sin hora, se dice que no la hay: un texto en el lugar de la hora parece una hora
    else if (prsSaid && prsSaid.all) a.termina = prsSaid.text;
    // una espera que ya empieza diciéndolo («espera a main (main-1)») no lo dice dos veces
    else if (waitingFor) a.termina = `${/^espera\b/i.test(waitingFor) ? '' : 'espera '}${waitingFor}${prsSaid ? ` · ${prsSaid.text}` : ''}`;
    else if (workChanged) a.termina = verdict;
    else if (waiting) a.termina = 'esperando entrar';
    else if (estado !== 'coordina' && endAt == null) a.termina = 'sin hora estimada';
    const meanwhile = replaced ? '' : plain(x.meanwhile);
    // el «mientras tanto» es de ahora: tocado en la última hora y después de que arrancó la corrida
    const current = !Number.isFinite(x.meanwhileAt) || (nowMs - x.meanwhileAt <= LOOSE_STALE_MS && !(Number.isFinite(x.runStartedAt) && x.meanwhileAt < x.runStartedAt));
    if (meanwhile && current) { a.mientras = meanwhile; a.mientrasEstado = 'trabajando'; }
    if (x.steps) { a.pasos = x.steps; a.avance = x.progress; }
    // el renglón del paso, el mismo que /wip muestra en Estado (run-lines.js): sólo de la ejecución que la tarjeta dibuja, y
    // no con una marca, que ya dice lo suyo
    if (!replaced && !x.mark && typeof x.stepLine === 'string' && x.stepLine) a.renglon = x.stepLine;
    a.fin = a.termina ? { hora: a.termina, dif: '', cls: '' } : null;
    if (waitingFor && !x.mark && Number.isFinite(x0.waitingSince)) a.fin.dif = `desde las ${hhmm(x0.waitingSince)}`;
    // la espera que la sesión no repitió en 12 h venció (work-in-progress.js, T-537): no espera nada, y se dice qué esperaba
    if (!waitingFor && !x.mark && a.fin && typeof x0.waitExpired === 'string' && Number.isFinite(x0.waitExpiredAt)) {
      const t = new Date(x0.waitExpiredAt);
      a.fin.dif = `venció la espera «${plain(x0.waitExpired)}» (anotada el ${t.getDate()}/${t.getMonth() + 1})`;
    }
    // la sesión que tomó el arreglo de main lo dice, como en /wip: es uno solo para todas las que esperan
    const fixIds = (wip.mainFixers || {})[String(d.sid)];
    if (Array.isArray(fixIds) && fixIds.length && !x.mark) a.haciendo = `${a.haciendo ? `${a.haciendo} · ` : ''}arregla main (${fixIds.join(', ')})`;
    // la corrida que va por el doble de lo estimado (scripts/lib/run-overrun.js), como en /wip y en coordination.js status
    const over = f ? require('../lib/run-overrun.js').overrunText(f.overrun) : null;
    if (over && !x.mark) a.haciendo = `${a.haciendo ? `${a.haciendo} · ` : ''}${over}`;
    if (endAt != null && !waiting) {
      // sin historia, la promesa es del trabajo que se declaró, y de esa declaración: otro arreglo u otra nota de la misma
      // sesión no la hereda, ni una nota nueva con el mismo texto
      const key = `${d.sid || row.session}|${x.storyId || `${x.kind || ''}:${x.text || ''}${Number.isFinite(x.promiseAt) ? `@${x.promiseAt}` : ''}`}`;
      // la promesa propia de la corrida gana a la primera hora vista: dos corridas vistas a la vez no comparten atraso
      if (promisedAt != null && !done) kept[key] = { at: promisedAt, seen: nowMs };
      else if (!kept[key]) kept[key] = { at: endAt, seen: nowMs };
      kept[key].seen = nowMs;
      a.estimadaIso = localIso(kept[key].at);
      a.pronosticoIso = localIso(endAt);
      if (x.late) a.atrasada = true;
      // el atraso se mide siempre contra lo prometido: anotar otra hora o pasar de paso cambia el pronóstico, no la promesa
      const reference = kept[key].at;
      if (x.noteEnd != null) a.horaPorque = `la anotó a las ${hhmm(x.noteEndAt)}`;
      else if (x.hourStep) a.horaPorque = `recalculada al pasar a ${x.hourStep}`;
      // la hora pasó y no terminó: el atraso es el de ahora contra la prometida, no el de la hora vieja
      // (o contra la hora vieja, si la prometida todavía no llegó: una hora pasada nunca está en hora)
      if (endAt < nowMs) { a.atrasoMin = Math.max(1, Math.round((nowMs - Math.min(reference, endAt)) / 60000)); a.atrasada = true; }
      // la hora y su diferencia contra la prometida se calculan acá, una vez: todas las partes de la página dicen esto
      const dd = a.atrasoMin > 0 ? a.atrasoMin : Math.round((endAt - reference) / 60000);
      a.fin = dd > 15 ? { hora: dayHhmm(endAt), dif: `+${difTxt(dd)} tarde`, cls: 'late' }
        : dd < -15 ? { hora: dayHhmm(endAt), dif: `${difTxt(dd)} antes`, cls: 'early' }
          : { hora: dayHhmm(endAt), dif: 'en hora', cls: 'ontime' };
      if (endAt < nowMs) {
        const told = transcripts && d.sid != null ? transcripts.get(String(d.sid)) : null;
        a.fin = overdueFin(latest(x.activityAt, Date.parse(f && f.updatedAt), lastWrite, told ? told.lastWriteMs : NaN, x.lastAt));
        a.termina = OVERDUE;
        delete a.horaPorque;
        delete a.pronosticoIso;
      }
    }
    // parada no va «en hora», adelantada ni atrasada: lo que hay que saber es qué espera. La sesión de una persona espera a su
    // persona; una de fondo no lo anotó, y sólo ella puede decirlo
    if (estado === 'parada' && !x.mark) {
      const person = d.sid != null && personSessions.has(String(d.sid));
      if (person || endAt != null) {
        for (const k of ['atrasada', 'atrasoMin', 'horaPorque', 'pronosticoIso', ...(person ? ['estimadaIso'] : [])]) delete a[k];
        if (a.termina === OVERDUE) delete a.termina;
      }
      // una sesión de persona parada con tareas de fondo lanzadas y sin aviso de fin espera esas tareas, no a su persona:
      // decir que espera a la persona era una falsa alarma para el dueño. Lo dice su conversación (fondoPendiente).
      const told = person && transcripts ? transcripts.get(String(d.sid)) : null;
      const pend = told ? told.fondoPendiente : person ? backgroundTasks.get(String(d.sid)) : 0;
      const bgTasks = Number(pend) > 0 ? Number(pend) : 0;
      if (bgTasks) {
        const since = latest(lastWrite, Number(d.statusAt) > 0 ? Number(d.statusAt) : NaN);
        a.termina = bgTasks === 1 ? 'espera una tarea de fondo' : `espera ${bgTasks} tareas de fondo`;
        a.fin = { hora: a.termina, dif: Number.isFinite(since) ? `desde las ${hhmm(since)}` : '', cls: '' };
      } else if (person) {
        const since = latest(lastWrite, Number(d.statusAt) > 0 ? Number(d.statusAt) : NaN);
        a.termina = 'espera a su persona';
        a.fin = { hora: a.termina, dif: Number.isFinite(since) ? `desde las ${hhmm(since)}` : '', cls: '' };
      } else if (endAt != null) a.fin = { hora: dayHhmm(endAt), dif: 'parada, no anotó qué espera', cls: '' };
    }
    // coordinar no tiene hora de fin
    if (isCoordinator) {
      for (const k of ['termina', 'estimadaIso', 'pronosticoIso', 'horaPorque', 'atrasada', 'atrasoMin']) delete a[k];
      a.fin = null;
    }
    a.tipo = x.kind || null;
    // sale de su marca: una nota no cambia cómo trabaja una sesión, y un arreglo rápido más nuevo sí
    if (x.kind === 'note' && (replaced || x.finishedStoryId)) a.comoTrabaja = waysOfWorking('pipeline', x0.storyId || x.finishedStoryId);
    else a.comoTrabaja = waysOfWorking(x.kind, replaced ? null : x0.storyId);
    // el título de la historia va aparte del trabajo: el panel y la ventana dicen «número — título» aunque corra una tanda
    if (/^Historia \S/.test(a.comoTrabaja) && unnumbered(x0.title)) a.historiaTitulo = unnumbered(x0.title);
    // sin pipeline, lo que dice su propia conversación
    const said = transcripts && NO_RUN_KINDS.has(x.kind) && d.sid != null ? transcripts.get(String(d.sid)) : null;
    if (said) saySession(a, said, x.lastAt, Boolean(titulo) && (x.kind === 'note' || x.kind === 'loose'));
    // el primer mensaje de una sesión abierta por una persona queda viejo y contradice al trabajo de ahora
    if (d.sid != null && personSessions.has(String(d.sid))) delete a.encargo;
    if (isTest) a.comoTrabaja = 'Sesión de prueba';
    else if (d.sid != null && otherProjects.has(String(d.sid))) { a.comoTrabaja = 'Otro proyecto'; a.otroProyecto = true; }
    // una nota dice cómo va, no qué se está haciendo: si siguió a una ejecución, el trabajo es el de esa ejecución
    Object.defineProperties(a, { proyecto: { value: proyecto }, esNota: { value: x.kind === 'note' }, tituloTrabajo: { value: x.kind === 'note' && replaced ? runTitle : null }, historiaTrabajo: { value: x.kind === 'note' && replaced && x0.storyId ? String(x0.storyId) : null },
      // los números de tarea que la sesión escribió, antes de pasar su texto en limpio: la nota de un camino corto no es su título
      tareasDichas: { value: x.kind === 'loose' || x.kind === 'note' ? tasksIn(x.text, x.noteText) : [] } });
    if (f && (QUIET_STATES.has(a.estado) || a.estado === 'parada')) novelty(a, f, x.activityAt, lastWrite);
    sidOf.set(a, d.sid);
    if (x.current) stepOf.set(a, x.current);
    const crashes = /choca con main/.test(row.state || '');
    if (crashes || (waitingFor && !x.mark)) waitOf.set(a, { que: waitingFor, kind: x0.waitingKind, choca: crashes, pedidos: crashingPrsOf(row.state) });
    agents.push(a);
  });
  // la coordinadora quieta no está libre: coordina a las demás. Una libre que espera algo, por su archivo o por lo que dice
  // Claude de ella, espera
  (wip.free || []).forEach((name, i) => {
    const sid = (wip.freeSids || [])[i];
    const f = sid != null ? files.get(String(sid)) || null : null;
    if (f) used.add(String(sid));
    const isTest = sid != null && testSessions.has(String(sid));
    const real = isTest ? { estado: 'trabajando' } : realState({}, { status: (wip.freeStatus || [])[i] }, f);
    const waits = ASKS_OWNER.has(real.estado);
    const a = isTest ? { nombre: name, estado: 'trabajando', haciendo: 'Una prueba: su cuadro es parte de la prueba.' }
      : name === coordinatorName && !waits ? { nombre: name, estado: 'coordina', haciendo: 'Coordina las sesiones de esta máquina' }
        : waits ? { nombre: name, estado: real.estado, espera: real.espera, haciendo: (f && f.sentence) || 'Sin trabajo' }
          : { nombre: name, estado: 'libre', haciendo: 'Sin trabajo' };
    a.comoTrabaja = isTest ? 'Sesión de prueba' : waysOfWorking(null);
    if (real.estado === 'pregunta') toldOwner.push(`Contestar: su pregunta (${name})`);
    if (waits && f) novelty(a, f);
    sidOf.set(a, sid);
    agents.push(a);
  });
  // las sesiones que sólo tienen su archivo: Codex sin marcador, o una que se cayó sin avisar. Una de Claude viva que no
  // está en /wip está sin uso hace horas: /wip la cuenta mejor y no se dibuja de nuevo. Inactiva de más de un día, no se
  // dibuja (sigue en disco)
  const fromFile = new Set();
  // una de Claude con su proceso muerto (cerrada sin que Claude Code avisara): sin escritorio, en «Cerradas». El id
  // sirve sólo para «Quitar» de la oficina local: no viaja al sitio
  const cerradas = [];
  for (const [sid, f] of files) {
    if (used.has(sid)) continue;
    const stale = sessionState.isStale(f, { now: nowMs, ...(isAlive ? { isAlive } : {}) });
    const at = Date.parse(f.updatedAt);
    if (stale && closedByPid(f)) { cerradas.push({ nombre: f.name || sid.slice(0, 8), ultimaNovedad: Number.isFinite(at) ? at : null, id: sid }); continue; }
    if (stale && (!Number.isFinite(at) || nowMs - at > SESSION_FILE_KEEP_MS)) continue;
    if (f.tool === 'claude' && !stale && !f.waitingForOwner) continue;
    const a = { nombre: f.name || cxNames.get(sid) || sid.slice(0, 8), titulo: null, carpeta: null };
    const ownRun = halfwayOf.get(sid);
    a.comoTrabaja = waysOfWorking(!stale && (f.step || ownRun) ? 'pipeline' : null, ownRun && ownRun.storyId);
    if (stale) {
      a.estado = 'inactiva';
      a.haciendo = `Inactiva: sin novedades desde las ${Number.isFinite(at) ? hhmm(at) : '—'}.`;
    } else {
      // la corrida de esta sesión: Codex no tiene archivo de sesión de Claude, y su marcador sale como de una sesión cerrada
      const h = halfwayOf.get(sid);
      const awaits = h && h.awaits ? h.awaits : f.step === PLAN_STEP_NAME ? 'plan' : null;
      const real = realState(awaits === 'save' ? { kind: 'finished' } : { kind: 'pipeline', current: awaits === 'plan' ? 'approve-plan' : null }, {}, f);
      // un cuadro en pantalla: sin el paso del plan ni el guardado, sigue esperando al dueño
      const onScreen = ASKS_OWNER.has(realState({ kind: 'pipeline' }, {}, f).estado);
      if (onScreen) onScreenAgents.add(a);
      const mark = h && h.mark ? h.mark : null;
      const works = Boolean(f.step) || (f.sentence && f.sentence !== sessionState.NO_PIPELINE) || f.busy === true || Boolean(awaits) || Boolean(mark);
      a.estado = ASKS_OWNER.has(real.estado) ? real.estado : works ? real.estado : 'libre';
      if (a.estado === 'pregunta') toldOwner.push(`Contestar: ${a.haciendo || 'su pregunta'} (${a.nombre})`);
      a.haciendo = works ? (awaits === 'save' ? `${SAVE_WAITS}.` : f.sentence) : f.waitingForOwner ? (f.sentence || 'Sin trabajo') : 'Sin trabajo';
      if (real.espera) a.espera = real.espera;
      if (a.estado === 'parada') a.parada = real.parada;
      if (f.step) a.paso = f.step;
      if (a.espera === 'que apruebes el plan' || a.espera === SAVE_WAIT) {
        a.titulo = h ? unnumbered(h.text) : a.haciendo;
        if (!repeats(sid, a.espera, onScreen)) toldOwner.push(`${a.espera === SAVE_WAIT ? SAVE_ASK : 'Aprobar el plan'}: ${a.titulo} (${a.nombre})`);
      }
      if (h && h.storyId) storyOfAgent.set(a, String(h.storyId));
      if (a.estado !== 'libre') {
        const e = mark ? null : fileEnd(f);
        // una corrida marcada dice su marca en lugar de la hora, como las que salen de /wip
        if (mark) { a.marca = mark; a.haciendo = mark; a.termina = mark; a.fin = { hora: mark, dif: '', cls: '' }; }
        else if (e != null && e < nowMs && a.estado === 'parada') a.fin = { hora: dayHhmm(e), dif: 'parada, no anotó qué espera', cls: '' };
        else if (e != null && e < nowMs) { a.termina = OVERDUE; a.fin = overdueFin(latest(at, lastWrites.get(sid))); } else if (e != null) { a.pronosticoIso = localIso(e); a.fin = { hora: dayHhmm(e), dif: '', cls: '' }; } else { a.termina = 'sin hora estimada'; a.fin = { hora: a.termina, dif: '', cls: '' }; }
        a.tipo = 'archivo';
        // el trabajo que declaró la sesión es su título, como en Claude: el encargo no lo tapa
        if (!a.titulo && !f.step && !awaits && f.sentence && f.sentence !== sessionState.NO_PIPELINE && !mark) a.titulo = plain(f.sentence) || null;
        const said = transcripts && !f.step && !awaits && !mark ? transcripts.get(sid) : null;
        if (said) saySession(a, said, Date.parse(f.updatedAt), Boolean(a.titulo));
        novelty(a, f);
        fromFile.add(sid);
      }
    }
    sidOf.set(a, sid);
    agents.push(a);
  }
  // la que espera su plan o su guardado ya aprobados no espera al dueño: está parada hasta que repita el comando. No
  // `esperando`, que la contaría como trabada. Una sesión libre de /wip no espera un plan ni un guardado: no llega acá
  const repeatSaid = (nombre, sid) => { const n = String(nombre || '').trim(); return `aprobada: espera que ${n && n !== '—' ? n : `— (${String(sid).slice(0, 8)})`} la repita`; };
  // la firma que ya dice la tarjeta de cada sesión: la del plan o la del guardado que esperaba
  const saidByCard = new Map();
  for (const a of agents) {
    if (a.estado !== 'firma' || !repeats(sidOf.get(a), a.espera, onScreenAgents.has(a))) continue;
    saidByCard.set(String(sidOf.get(a)), REPEAT_WAITS.get(a.espera));
    a.estado = 'parada';
    a.espera = repeatSaid(a.nombre, sidOf.get(a));
    a.parada = a.espera;
  }
  // las demás aprobadas (no son el plan ni el guardado que dice su tarjeta) van a «En curso» con su propia tarjeta, una
  // por sesión, como las de «Tu firma»: de otro modo dejarían de verse
  const repeatCards = [];
  const approvedBySid = new Map();
  for (const s of signatures) {
    if (!s || !s.aprobada || !s.destino || !s.title || saidByCard.get(String(s.destino)) === s.firma) continue;
    const k = String(s.destino);
    approvedBySid.set(k, [...(approvedBySid.get(k) || []), s]);
  }
  for (const [sid, rows] of approvedBySid) {
    rows.sort((p, q) => (p.at || 0) - (q.at || 0));
    const agent = agents.find((a) => String(sidOf.get(a)) === sid);
    const quien = agent ? agent.nombre : plain(rows[0].nombre) || '';
    repeatCards.push({ titulo: signatureCardTitle(rows), quien: quien || `— (${sid.slice(0, 8)})`, espera: repeatSaid(quien, sid), sid, agent });
  }
  // las desviadas a la coordinadora van a «En curso», una tarjeta por sesión: las firma ella, no el dueño
  const byCoordinator = new Map();
  for (const s of signatures) {
    if (!s || !s.conLaCoordinadora || s.aprobada || !s.destino || !s.title) continue;
    byCoordinator.set(String(s.destino), [...(byCoordinator.get(String(s.destino)) || []), s]);
  }
  for (const [sid, rows] of byCoordinator) {
    rows.sort((p, q) => (p.at || 0) - (q.at || 0));
    const agent = agents.find((a) => String(sidOf.get(a)) === sid);
    const quien = agent ? agent.nombre : plain(rows[0].nombre) || '';
    repeatCards.push({ titulo: signatureCardTitle(rows), quien: quien || `— (${sid.slice(0, 8)})`, espera: 'la firma la coordinadora', sid, agent });
  }
  // la sesión dice cuántos agentes corren ahora; con agentes corriendo no está libre
  const notFree = new Set();
  for (const a of agents) {
    const running = runningAgents.get(String(sidOf.get(a)));
    if (!running || !(running.codex + running.claude)) continue;
    const said = agentsSaid(running, REVIEW_STEPS.has(stepOf.get(a)) || REVIEW_STEPS.has(a.paso));
    if (a.estado === 'libre') {
      a.estado = 'trabajando';
      a.haciendo = said;
      notFree.add(a.nombre);
    } else a.agentesAhora = said;
  }
  // un orden fijo para las tarjetas y los escritorios: la coordinadora primero y después por nombre, y entre nombres iguales
  // por sesión. Con más sesiones que escritorios, se eligen primero las que trabajan; entre los elegidos el orden sigue
  // siendo ése, así nadie cambia de lugar cuando otro cambia de estado
  const bySession = (p, q) => { const s = String(sidOf.get(p)); const t = String(sidOf.get(q)); return s < t ? -1 : s > t ? 1 : 0; };
  const byCoordinatorThenName = (p, q) => (q.estado === 'coordina') - (p.estado === 'coordina') || String(p.nombre).localeCompare(String(q.nombre), 'es') || bySession(p, q);
  agents.sort(byCoordinatorThenName);
  // la coordinadora no trabaja en una cosa: coordina, aunque tenga un arreglo abierto o algo que el dueño tenga que firmar
  for (const a of agents) if ((coordinatorSid && sidOf.get(a) === coordinatorSid) || (coordinatorName && a.nombre === coordinatorName)) a.comoTrabaja = 'Coordinando';
  if (agents.length > MAX_DESKS) {
    const rank = (a) => (a.estado === 'coordina' ? 0 : a.estado === 'trabajando' || a.estado === 'prueba' ? 1 : ASKS_OWNER.has(a.estado) ? 2 : a.estado === 'parada' || a.estado === 'espera' || a.estado === 'esperando' ? 3 : 4);
    const chosen = new Set([...agents].sort((p, q) => rank(p) - rank(q) || byCoordinatorThenName(p, q)).slice(0, MAX_DESKS));
    agents.sort((p, q) => Number(chosen.has(q)) - Number(chosen.has(p)) || byCoordinatorThenName(p, q));
  }
  agents.forEach((a, i) => { a.orden = i; });

  // lo pendiente es el trabajo de las filas de /wip, no la coordinadora quieta
  const items = agents.filter((a) => a.tipo).map((a) => ({
    titulo: a.titulo || a.haciendo, quien: a.nombre, estimadaIso: a.estimadaIso || null, pronosticoIso: a.pronosticoIso || null, fin: a.fin,
    estado: a.tipo === 'stalled' ? 'riesgo' : a.estado === 'espera' ? 'espera' : a.estado === 'firma' ? 'firma' : 'curso', // lo demás, una pregunta incluida, sigue en curso
    ...(a.marca ? { marca: a.marca } : {}),
  }));
  const signatureCards = cardsOfSignatures(pendingSigs, agents, sidOf);
  raiseHands(agents, pendingSigs, sidOf, coordinatorName);
  for (const s of signatureCards) {
    if (s.conTarjeta) continue;
    items.push({ titulo: s.titulo, quien: s.quien, estado: 'firma', estimadaIso: s.at == null ? null : localIso(s.at), pronosticoIso: null, fin: s.at == null ? null : { hora: dayHhmm(s.at), dif: '', cls: '' } });
  }
  // lo que espera al dueño es su firma, y lo dejado a propósito sigue en curso. A medio camino queda sólo lo que de verdad
  // quedó sin terminar: archivos sin guardar o commits fuera de la rama principal, una fila por carpeta. Lo demás de una
  // sesión cerrada ya no dice nada; lo que no se pudo saber se dice una vez, y una nota de `doing` nunca cuenta.
  const halfwayCards = [];
  const leftovers = new Map();
  let halfwayUnknown = 0;
  const hasOpenPr = (branch) => Boolean(branch) && openPrs.some((p) => p.branch === branch);
  for (const h of wip.halfwayItems || []) {
    // la corrida de una sesión que se dibuja desde su archivo no quedó a medio camino: está trabajando
    if (h.sid != null && fromFile.has(String(h.sid))) continue;
    // lo que ya entró a la rama principal tampoco: terminó
    if (h.entered) continue;
    // el de una corrida es el título de su historia: lo escribió una persona y queda entero
    const titulo = (h.kind === 'run' ? unnumbered(h.text) : plain(h.text)) || 'Un trabajo sin nombre';
    const proyecto = h.sid != null && otherProjects.has(String(h.sid)) ? 'otro' : projectOf(((h.left || [])[0] || {}).folder);
    const espera = h.awaits === 'plan' ? 'que apruebes el plan' : h.awaits === 'save' ? SAVE_WAIT : null;
    if (espera || h.mark) {
      // la que espera tu firma dice de qué sesión es, para encontrarla; la marcada va a «Sin sesión», y ahí el id corto de una
      // sesión cerrada no le dice nada a nadie: su nombre, si lo tuvo
      const quien = espera ? h.name || '—' : !h.name || (h.sid != null && String(h.sid).startsWith(String(h.name))) ? '' : h.name;
      const it = { titulo, quien, estado: espera ? 'firma' : 'espera', estimadaIso: null, pronosticoIso: null, fin: null, ...(h.mark ? { marca: h.mark } : {}), ...(espera ? { espera } : {}) };
      items.push(it);
      halfwayCards.push({ columna: espera ? 'firma' : 'sinEmpezar', card: { titulo, quien, hora: '', ...(espera ? { espera } : {}), ...(h.mark ? { marca: h.mark } : {}) }, storyId: h.storyId, sid: h.sid, proyecto });
      if (espera) toldOwner.push(`${h.awaits === 'save' ? SAVE_ASK : 'Aprobar el plan'}: ${titulo} (${it.quien})`);
      continue;
    }
    if (h.kind === 'note') continue;
    if (h.unknown || h.cleanAfter === 'unknown') halfwayUnknown += 1;
    for (const l of h.left || []) {
      // una rama con su pedido abierto no quedó sin terminar: está entrando
      const ahead = hasOpenPr(l.branch) ? 0 : l.ahead;
      if (!l.changes && !ahead) continue;
      const was = leftovers.get(l.folder);
      if (was) { was.changes = Math.max(was.changes, l.changes); was.ahead = Math.max(was.ahead, ahead); } else leftovers.set(l.folder, { ...l, ahead, work: titulo, historia: h.storyId, proyecto: h.sid != null && otherProjects.has(String(h.sid)) ? 'otro' : projectOf(l.folder) });
    }
  }
  for (const l of leftovers.values()) items.push(Object.defineProperties({ ...leftoverCard(l), estado: 'riesgo', quien: '—', estimadaIso: null, pronosticoIso: null, fin: null }, { trabajo: { value: l.work }, historia: { value: l.historia }, proyecto: { value: l.proyecto } }));
  // la sesión de fondo que cerró Claude Code no está trabajando ni libre: se dice qué pasó y cómo se levanta
  for (const r of wip.retired || []) {
    const quien = plain(r.session) || r.short;
    const esperaba = r.waited ? `esperaba ${plain(r.waited)}; ` : 'no anotó qué esperaba; ';
    items.push({ titulo: `${quien}: la cerró Claude Code (${plain(r.reason)}), quieta ${r.idleMin} min`, quien, estado: 'riesgo', estimadaIso: null, pronosticoIso: null, fin: null, espera: `${esperaba}para levantarla: claude respawn ${r.short}` });
  }
  // la coordinadora dejó lugares libres a propósito, o cerró su turno sin abrir ni motivo: se ve como un riesgo, con el motivo
  for (const r of wip.freeSlots || []) {
    const FS = require(path.join(ROOT, 'scripts', 'lib', 'free-slots.js'));
    items.push({ titulo: FS.line(r), quien: plain(r.session || String(r.sid || '').slice(0, 8)), estado: 'riesgo', estimadaIso: null, pronosticoIso: null, fin: null, espera: `vale hasta las ${hhmm(Date.parse(r.expiresAt))}` });
  }
  // lo que entró hoy sin que nadie lo anote: las historias que pasaron a cerradas en main (de la lectura de fondo) y los
  // pedidos de la persona que entraron
  const closedStories = projectStories && projectStories.snap ? (projectStories.snap.proyectos || []).flatMap((p) => (p.cerradasHoy || []).map((h) => ({ ...h, proyecto: p.nombre, remoto: p.remoto }))) : [];
  const kanban = buildKanban({ agents, storyOfAgent, closedRuns, halfwayCards, items, signatures: signatureCards.filter((s) => !s.conTarjeta), repeatCards, board, prAnswers, openPrs, openPrsNote, doneToday: { historias: closedStories, pedidos: enteredPrs }, nowMs, projectOf, projectOfRepo, sidOf });
  // «te toca» es sólo lo que pide una firma o una decisión del dueño: las firmas, lo que le preguntan y la lista del tablero,
  // que mantiene la coordinadora. Las notas no se leen: una frase no dice si es para ahora. Del tablero, sólo la fila en
  // firma que quedó sola en «Tu firma»: la unida a una sesión ya la dice esa sesión, y la de una sesión que ya no está no
  // espera a nadie. Con el tablero en el sitio (`compartido`, historia 8.342) sus líneas van una vez, en `tableroVista`,
  // salvo la fila en firma unida a lo que dejó una sesión cerrada: se queda en la foto, que la reclama, y la dice la foto
  const enLaFoto = new Set((kanban.deTablero || []).filter((b) => b.id === 'firma' && b.parked).map((b) => b.f));
  const delTablero = !compartido ? tocaDelTablero(board, boardInFirma(kanban))
    : ((board && board.firmas) || []).filter((x) => enLaFoto.has(x.fila)).map((x) => x.linea);
  const teToca = [...signatureCards.filter((s) => !s.yaAvisada).map((s) => s.linea), ...toldOwner, ...delTablero];
  if (halfwayUnknown) kanban.medioCaminoNoSe = halfwayUnknown === 1 ? 'De un trabajo de una sesión cerrada no se pudo saber si dejó algo sin terminar.' : `De ${halfwayUnknown} trabajos de sesiones cerradas no se pudo saber si dejaron algo sin terminar.`;
  if (kanban.medioCamino.length || kanban.medioCaminoNoSe) kanban.medioCaminoLeido = `Leído a las ${hhmm(wip.halfwayReadAt || nowMs)}`;
  // las historias de los proyectos de la persona, de la lectura de fondo (`{ snap, nota, runs }`): van al final de «Sin
  // sesión», después de las filas del tablero, y sus filas de «Pendientes» se guardan para las tablas
  let storyCards = null;
  if (projectStories) {
    const names = new Map((wip.details || []).map((d, i) => [d && d.sid, wip.rows && wip.rows[i] ? wip.rows[i].session : null]));
    const v = PS.view({ ...projectStories, filas: (board && board.filas) || [], nameOf: (sid) => names.get(sid) || null, wordOf: (e) => STORY_STATE_WORD[e] || e, now: nowMs });
    storyCards = { cards: v.cards, nota: projectStories.nota || null };
    kanban.columnas.find((c) => c.id === 'sinEmpezar').tarjetas.push(...v.cards);
    kanban.historias = { filas: v.rows, pie: v.pie, ...(projectStories.nota ? { nota: projectStories.nota } : {}) };
    // las historias abiertas en main: una sesión con tarjeta (la misma regla que la columna del kanban) que nombra su
    // historia la tiene en curso, salvo la coordinadora
    const remoteOf = projectStories.remoteOf || (() => null);
    const coordSid = (projectStories.coordinator && projectStories.coordinator.sid) || coordinatorSid;
    const sessionStories = agents.filter((a) => storyOfAgent.get(a) && sidOf.get(a) !== coordSid && !(coordinatorName && a.nombre === coordinatorName)
      && (a.estado === 'firma' || (a.tipo && a.estado !== 'inactiva' && a.estado !== 'libre')))
      .map((a) => ({ id: storyOfAgent.get(a), remote: a.carpeta ? remoteOf(a.carpeta) : null }));
    kanban.abiertas = openStories({ ...projectStories, coordinator: projectStories.coordinator || (coordinatorSid ? { sid: coordinatorSid, cwd: null, remote: null } : null), sessionStories, nowMs });
  }
  const runsDelFlujo = flowRuns({ agents, stepOf, halfwayCards, closedRuns });
  const flujo = FLOW.buildFlow({ runs: runsDelFlujo, porEmpezar: storyCards, enKanban: flowTally({ kanban, runs: runsDelFlujo, halfwayCards }) });
  const meta = {
    actualizado: hhmm(nowMs),
    teToca,
    // las filas quietas del tablero van con el aviso de «Te toca»: los dos dicen lo que el tablero tiene y no se muestra
    // y el del pronóstico (historia 8.339): el tablero crece hace 7 fotos o más
    ...(!compartido && ((board && board.tocaAviso) || kanban.quietas || (pronostico && pronostico.aviso)) ? { tocaAviso: [board && board.tocaAviso, quietLine(kanban.quietas), pronostico && pronostico.aviso].filter(Boolean).join(' · ') } : {}),
    trabado: stuckGroups(agents, coordinatorName),
    extra: Math.max(0, agents.length - MAX_DESKS),
    puestos: deskSlots(agents.length),
    quietMin: quiet,
  };
  // el pronóstico de pendientes, ya armado por quien leyó las fotos (historia 8.339): va al kanban y a su línea
  if (pronostico && !compartido) kanban.pronostico = pronostico;
  kanban.linea = boardLine(kanban, { trabado: meta.trabado });
  const esperan = placeWaits({ agents, kanban, sidOf, waitOf, ownerCard });
  if (esperan) meta.esperan = esperan;
  meta.teNecesita = ownerNeeds({ agents, kanban, board });
  const facts = boardFacts({ agents, storyOfAgent, sidOf, board, prAnswers, halfwayCards, nowMs, openPrs });
  const tableroVista = compartido ? shareBoard(kanban, { board, pronostico, compartido, nowMs, topicsCtx: boardTopics }) : null;
  // la tabla dice lo mismo que las tarjetas, en llano
  const rows = agents.filter((a) => a.tipo).map((a) => ({ work: a.titulo || '', state: a.mientras ? `${a.haciendo} Mientras tanto: ${a.mientras}.` : a.haciendo, end: a.fin ? a.fin.hora + (a.fin.dif ? ` · ${a.fin.dif}` : '') : '', session: a.nombre, folder: a.carpeta || '' }));
  cerradas.sort((a, b) => (b.ultimaNovedad || 0) - (a.ultimaNovedad || 0));
  return { data: { agents, items, kanban, flujo, meta, rows, free: (wip.free || []).filter((name) => !notFree.has(name)), unreadable: wip.unreadable || [], cerradas, ...(tableroVista ? { tableroVista } : {}) }, promises: kept, facts: facts.list, factsComplete: facts.complete && !halfwayUnknown };
}

/** Las filas del tablero que quedaron solas en «Tu firma» del kanban (sin una sesión que las haga). */
function boardInFirma(kanban) {
  return new Set(((kanban && kanban.deTablero) || []).filter((b) => b.id === 'firma').map((b) => b.f));
}

/**
 * Con el tablero en el sitio (historia 8.342): saca del kanban de la foto las tarjetas que salieron de una fila sin
 * sesión, de sus columnas y de `anteriores`, y las devuelve armadas como `tableroVista`, que no viaja. Una fila unida a
 * lo que dejó una sesión cerrada de esta máquina (`parked`) se queda en la foto, reclamada por su número, salvo la
 * terminada otro día: `anteriores` no viaja y nadie la reclamaría. Lo que
 * necesita el dueño (`teNecesita`) ya se contó con todo. `topicsCtx` (`{ temas, sinModelo, prs }`, los temas guardados):
 * las tablas del tablero agrupan sus filas con ellos, como las de la foto.
 */
function shareBoard(kanban, { board, pronostico, compartido, nowMs, topicsCtx = null }) {
  // lo de días anteriores no viaja en la foto: una fila terminada otro día va al tablero aunque la haya dejado una sesión
  // cerrada, porque en la foto nadie la reclamaría
  const before = new Set(kanban.anteriores || []);
  const own = (kanban.deTablero || []).filter((b) => !b.parked || before.has(b.card));
  const gone = new Set(own.map((b) => b.card));
  const where = new Map();
  for (const c of kanban.columnas) for (const t of c.tarjetas) if (gone.has(t)) where.set(t, c.id);
  for (const t of kanban.anteriores || []) if (gone.has(t)) where.set(t, 'anteriores');
  for (const c of kanban.columnas) c.tarjetas = c.tarjetas.filter((t) => !gone.has(t));
  kanban.anteriores = (kanban.anteriores || []).filter((t) => !gone.has(t));
  return boardView({
    tarjetas: own.filter((b) => where.has(b.card)).map((b) => ({ id: where.get(b.card), card: b.card })),
    quietas: kanban.quietas || 0,
    teToca: tocaDelTablero(board, new Set(own.filter((b) => where.get(b.card) === 'firma').map((b) => b.f))),
    tocaAviso: [board && board.tocaAviso],
    hora: compartido.hora, copia: compartido.copia, cola: compartido.cola || [], pronostico, nowMs, tz: compartido.tz || null,
    ...(topicsCtx || {}),
  });
}

// Las ejecuciones de historia de esta máquina para la vista «Flujo» (office/flow.js): el paso en que va cada una y si espera
// una de las tres firmas del dueño. Un arreglo suelto, una nota o una sesión de prueba no son una historia en curso; la
// ejecución tapada por un trabajo más nuevo tampoco se ve en su tarjeta, y acá tampoco.
const RUN_ENDED = new Set(['finished', 'entering', 'stalled']);
function flowRuns({ agents, stepOf, halfwayCards = [], closedRuns = [] }) {
  const runs = [];
  const titleOf = (titulo, otro) => (otro ? 'Otro proyecto' : titulo);
  for (const a of agents) {
    if (a.comoTrabaja === 'Sesión de prueba') continue;
    let paso = null;
    let ahora = null;
    if (a.tipo === 'pipeline') { paso = stepOf.get(a) || null; if (!paso) ahora = 'Terminó la ejecución'; }
    else if (RUN_ENDED.has(a.tipo)) ahora = a.tipo === 'finished' ? 'Terminó la ejecución' : 'Espera entrar a main';
    else if (a.tipo === 'archivo') {
      paso = a.espera === 'que apruebes el plan' ? 'approve-plan' : FLOW.stepIdOfName(a.paso);
      if (!paso && a.espera !== SAVE_WAIT) continue;
      if (!paso) ahora = 'Terminó la ejecución';
    } else continue;
    // las tres firmas: el plan, los hallazgos (un cuadro en su paso) y el pull request (el sí para abrirlo, o el permiso
    // de su paso). Un permiso o una pregunta en otro paso no es una de ellas
    const firma = a.estado === 'firma' && a.espera === 'que apruebes el plan' ? 'plan'
      : paso === 'findings' && ASKS_OWNER.has(a.estado) ? 'hallazgos'
        : a.estado === 'firma' && (a.espera === SAVE_WAIT || paso === 'prepare-commit') ? 'pedido' : null;
    runs.push(Object.defineProperty({ titulo: titleOf(a.titulo || a.historiaTitulo || a.haciendo, a.otroProyecto), quien: a.nombre, paso, ahora, firma }, 'agente', { value: a }));
  }
  // la de una sesión cerrada que espera el plan o el sí para el pull request
  for (const h of halfwayCards) {
    if (h.columna !== 'firma' || !h.card) continue;
    const plan = h.card.espera === 'que apruebes el plan';
    runs.push({ titulo: titleOf(h.card.titulo, h.proyecto === 'otro'), quien: h.card.quien, paso: plan ? 'approve-plan' : null, ahora: plan ? null : 'Terminó la ejecución', firma: plan ? 'plan' : 'pedido' });
  }
  // la que terminó y espera entrar, de una sesión que siguió con otra cosa
  for (const r of closedRuns) runs.push({ titulo: titleOf(r.titulo, r.proyecto === 'otro'), quien: r.quien, paso: null, ahora: 'Espera entrar a main', firma: null });
  return runs;
}

/**
 * Lo que el kanban tiene en sus columnas, partido en lo que Flujo cuenta y lo que no, de las mismas tarjetas: así los
 * números de las dos vistas cierran. Una tarjeta es del flujo si es de una sesión con su ejecución en Flujo, de una
 * ejecución que terminó y espera entrar, o de una firma de una sesión cerrada. En «Tu firma», del flujo son sólo las
 * tres firmas del pipeline. `sinPipeline`: las tarjetas de «En curso» que no son del flujo (el modo ágil, una fila del
 * tablero con su pedido sin preguntar), con su título y su sesión.
 */
function flowTally({ kanban, runs, halfwayCards = [] }) {
  const of = (id) => (kanban.columnas.find((c) => c.id === id) || { tarjetas: [] });
  const cuenta = (l) => l.reduce((s, t) => s + (Number.isInteger(t.cuenta) && t.cuenta > 0 ? t.cuenta : 1), 0);
  const runOf = new Map(runs.filter((r) => r.agente).map((r) => [r.agente, r]));
  const agenteDe = kanban.agenteDe || new Map();
  const deEjecucion = kanban.deEjecucion || new Set();
  const medio = new Set(halfwayCards.filter((h) => h.columna === 'firma' && h.card).map((h) => h.card));
  const delFlujo = (c) => runOf.has(agenteDe.get(c)) || deEjecucion.has(c) || medio.has(c);
  const firmaDelFlujo = (c) => Boolean((runOf.get(agenteDe.get(c)) || {}).firma) || medio.has(c);
  const fila = (id, es) => { const c = of(id); const total = cuenta(c.tarjetas); return { id, nombre: c.nombre, total, delFlujo: cuenta(c.tarjetas.filter(es)) }; };
  const sin = of('curso').tarjetas.filter((c) => !delFlujo(c));
  return {
    columnas: [fila('curso', delFlujo), fila('firma', firmaDelFlujo), fila('entrando', delFlujo)],
    sinPipeline: sin.map((c) => ({ titulo: c.otro ? 'Otro proyecto' : c.titulo || 'Sin título', quien: c.quien || '' })),
    sinPipelineCuenta: cuenta(sin),
  };
}

/** Los pedidos que chocan con main según la fila de /wip («x #236 (choca con main)»), con la clave de su tarjeta. */
function crashingPrsOf(state) {
  return [...String(state || '').matchAll(/(\S+) [#!](\d+)(?: \(borrador\))? \(choca con main\)/g)].map((m) => topics.workKey({ pedido: { repo: m[1], numero: m[2] } }));
}

/**
 * La ficha de lo que espera al dueño (`ownerCard`, si la hay) en sus tarjetas y en quien levantó la mano, y las esperas en
 * sus tres grupos: `{ dueno, main, sesion }`, un renglón por espera, o null sin esperas. Lo que le falte a una ficha queda
 * dentro de ella: `unreadable` es lo que la coordinadora toma por una foto incompleta.
 */
function placeWaits({ agents, kanban, sidOf, waitOf, ownerCard }) {
  const cardOf = (row, sid) => {
    if (!ownerCard) return null;
    try { return ownerCard({ row, sid }) || null; } catch (_) { return waitCard.failedCard(row); }
  };
  const originOf = (a) => (!ASKS_OWNER.has(a.estado) ? 'lista' : a.estado === 'pregunta' ? 'pregunta' : a.espera === 'que apruebes el plan' ? 'plan' : a.espera === SAVE_WAIT ? 'guardar' : 'cuadro');
  const rows = [];
  const bySession = new Map();
  // el pedido de una sesión que ya cuenta como su espera no se cuenta otra vez por su tarjeta
  const prsOfSessions = new Set();
  for (const a of agents) {
    const sid = sidOf.get(a);
    const clave = `sesion:${sid == null ? a.nombre : sid}`;
    if (a.mano === 'dueno') {
      const ficha = cardOf({ origen: originOf(a), quien: a.nombre }, sid);
      if (ficha) { a.ficha = ficha; bySession.set(String(sid), ficha); }
      rows.push({ clave, quien: a.nombre, dueno: true, linea: ficha ? ficha.linea : null });
    }
    const w = waitOf.get(a);
    if (w) {
      rows.push({ clave, quien: a.nombre, waitingFor: w.que, waitingKind: w.kind, choca: w.choca, otro: Boolean(a.otroProyecto) });
      for (const pr of w.pedidos) prsOfSessions.add(pr);
    }
  }
  kanban.columnas.find((c) => c.id === 'firma').tarjetas.forEach((t, i) => {
    if (!t.origen) return;
    // la tarjeta de la sesión es la de su espera; una firma de la lista propone lo suyo, aunque vaya a esa sesión
    const ficha = (t.origen === 'sesion' && t.sid != null && bySession.get(String(t.sid))) || cardOf({ origen: t.origen === 'sesion' ? 'cuadro' : t.origen, quien: t.quien }, t.sid);
    if (ficha) t.ficha = ficha;
    rows.push({ clave: t.sid != null ? `sesion:${t.sid}` : `${t.origen}#${i}`, quien: t.quien, dueno: true, linea: ficha ? ficha.linea : null });
  });
  for (const t of kanban.columnas.find((c) => c.id === 'entrando').tarjetas) {
    if (t.motivo === 'choca con main' && !prsOfSessions.has(t.clave)) rows.push({ clave: t.clave, quien: t.quien || t.titulo, choca: true });
  }
  const groups = waitCard.waitGroups(rows);
  if (!groups.dueno.length && !groups.main.length && !groups.sesion.length) return null;
  return Object.fromEntries(Object.entries(groups).map(([k, list]) => [k, list.map(waitCard.waitText)]));
}

// La opción que alguien anotó como recomendada en el texto de una espera, una firma o una línea del tablero: «recomiendo: A»,
// con los dos puntos y sin un «no» delante, hasta el fin del texto o, si la marca abre un paréntesis, hasta el que lo
// cierra. Sin esa marca no hay recomendación: la página lo dice y no la inventa.
function recommendedIn(text) {
  const s = String(text || '');
  const m = /(?<![\p{L}\p{N}])recomiendo:\s*/iu.exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index);
  if (/(?<![\p{L}\p{N}])no\s+(?:lo\s+|la\s+)?$/iu.test(before)) return null;
  let rest = s.slice(m.index + m[0].length);
  if (/\(\s*$/.test(before)) {
    let depth = 1;
    for (let j = 0; j < rest.length; j += 1) {
      if (rest[j] === '(') depth += 1;
      else if (rest[j] === ')' && --depth === 0) { rest = rest.slice(0, j); break; }
    }
  }
  return rest.trim() || null;
}

/**
 * Lo que te necesita, para la página de la oficina local: `[{ clase, que, quien?, donde, porque?, recomendada? }]`, en
 * cuatro clases: `firma` (las tarjetas de «Tu firma»), `cuadro` (la sesión con una pregunta en su pantalla), `espera` (la
 * sesión que anotó que espera al dueño, como en «lo trabado») y `tablero` (lo que te toca según el tablero). `porque` es el
 * riesgo de su ficha, si la tiene. Sólo la espera se contesta desde la página: lo demás dice dónde se contesta.
 */
function ownerNeeds({ agents, kanban, board }) {
  const out = [];
  const add = (it, text) => { const r = recommendedIn(text); out.push({ ...it, ...(r ? { recomendada: r } : {}) }); };
  const porque = (ficha) => (ficha && ficha.riesgo ? { porque: ficha.riesgo } : {});
  const enSuChat = (n) => `en el chat de ${n}, con el click`;
  const COORD = 'con la coordinadora';
  for (const t of kanban.columnas.find((c) => c.id === 'firma').tarjetas) {
    const quien = String(t.quien || '').trim();
    // «vos» en una firma de la lista es el dueño, no una sesión
    const nombrada = Boolean(quien) && quien !== '—' && !/^vos$/iu.test(quien);
    const donde = t.origen === 'tablero' ? COORD
      : t.origen === 'lista' ? 'en el chat de la coordinadora, que te trae el cuadro'
        : t.origen === 'medio' ? `la sesión${nombrada ? ` ${quien}` : ''} está cerrada: retomala o decidilo ${COORD}`
          : nombrada ? enSuChat(quien) : 'en el chat de la sesión que la pidió, con el click';
    add({ clase: 'firma', que: String(t.titulo || 'Una firma'), ...(nombrada ? { quien } : {}), donde, ...porque(t.ficha) }, t.titulo);
  }
  const names = agents.map((a) => a.nombre).filter(Boolean);
  for (const a of agents) {
    if (a.estado === 'pregunta') add({ clase: 'cuadro', que: a.haciendo || 'Te hizo una pregunta en su pantalla.', quien: a.nombre, donde: enSuChat(a.nombre), ...porque(a.ficha) }, a.haciendo);
    else if (a.estado === 'esperando' && waitsForOwner(a, names)) {
      const said = String(a.termina || '').replace(/^espera /, '');
      add({ clase: 'espera', que: said, quien: a.nombre, donde: 'acá: tu respuesta le llega como un mensaje de la oficina' }, said);
    }
  }
  // las filas en firma ya se contaron como tarjetas de «Tu firma»: del tablero, sólo sus líneas
  for (const line of (board && (board.tocaMeta || board.teToca)) || []) add({ clase: 'tablero', que: String(line), donde: COORD }, line);
  return out;
}

/**
 * Las fichas que declara un pedido que entró, con la lectura única de los commits de un pedido (pr-messages.js
 * `closesOf`, la misma del latido de la retro): un renglón «Cierra: T-n» o «Closes: T-n» en uno de sus commits. Ni el
 * título ni la descripción cuentan. «fix(T-n): …» nombra la ficha, no dice que quedó hecha.
 * `declara` es lo ya leído y recordado. null si no se sabe: la lectura no trajo los commits enteros.
 */
function declaredList(pr) {
  if (!pr) return null;
  if (Array.isArray(pr.declara)) return pr.declara;
  return Array.isArray(pr.commitMessages) ? closesOf(pr.commitMessages) : null;
}

/** ¿El pedido que entró declara la ficha `numero`? true, false, o null si no se sabe. */
function declares(pr, numero) {
  const list = declaredList(pr);
  return list ? list.includes(numero) : null;
}

/**
 * El merge de una ficha vale si alguno de sus pedidos la declara (T-941). Si entraron todos y ninguno la declara, la ficha
 * no se cierra: queda en riesgo con «entró #N sin declararla» (`sin-declarar`). Si de alguno no se sabe, no sale nada y
 * `unknown`: la foto no está completa.
 */
function closeIfDeclared(merge, verdicts) {
  if (!merge.length) return { facts: [], unknown: false };
  if (verdicts.some((v) => v === true)) return { facts: merge, unknown: false };
  if (!verdicts.every((v) => v === false)) return { facts: [], unknown: true };
  const m = merge[0];
  return { facts: [{ tipo: 'sin-declarar', clave: `sin-declarar:${m.clave.slice('merge:'.length)}`, tarea: m.tarea, pedido: m.pedido, at: m.at }], unknown: false };
}

/**
 * Los hechos de esta foto para mover el tablero (`board.js sync`): cada sesión viva con su historia o con un número en lo que
 * hace (arrancó, o espera al dueño), cada pedido de una fila que entró o se cerró sin entrar, y cada ejecución de una
 * sesión cerrada que quedó cortada. `complete` es false si algún pedido no se pudo preguntar: entonces `sync` no aplica lo
 * que sale de no ver algo.
 */
function boardFacts({ agents, storyOfAgent, sidOf, board, prAnswers, halfwayCards, nowMs, openPrs = [] }) {
  const list = [];
  let complete = true;
  for (const a of agents) {
    if (!a.tipo || a.estado === 'coordina' || a.estado === 'inactiva' || a.estado === 'libre') continue;
    const historia = storyOfAgent.get(a) || a.historiaTrabajo || null;
    const tarea = tasksIn(a.titulo, a.haciendo, ...(a.tareasDichas || []))[0] || null;
    if (!historia && !tarea) continue;
    const sid = String(sidOf.get(a) || a.nombre);
    const waits = a.mano === 'dueno';
    list.push({ tipo: waits ? 'firma' : 'curso', clave: `${waits ? 'firma' : 'curso'}:${sid}`, ...(tarea ? { tarea } : { historia }), quien: a.nombre, titulo: a.titulo || undefined, at: nowMs });
  }
  // la historia que una sesión está haciendo no se pregunta a los repos (askBoardPrs la saltea): su pedido no falta
  const inCourse = new Set(agents.map((a) => storyOfAgent.get(a) || a.historiaTrabajo).filter(Boolean).map(String));
  for (const f of (board && board.filas) || []) {
    if (f.historia && inCourse.has(String(f.historia))) continue;
    // la fila con pedidos que la nombran (T-731) se cierra cuando entraron todos, con el recordado si lo tiene
    if (!f.pedido && f.numero && f.nombrados && f.nombrados.length) {
      const all = [...(f.recordado ? [f.recordado] : []), ...f.nombrados].filter((p, i, a) => a.findIndex((q) => `${q.repo}#${q.numero}`.toLowerCase() === `${p.repo}#${p.numero}`.toLowerCase()) === i);
      const pedidos = all.map((p) => {
        const answered = (prAnswers.get(`${p.repo}#${p.numero}`) || {}).pr || null;
        const pr = p.mergedAt ? { ...(answered || {}), state: 'merged', mergedAt: p.mergedAt, ...(Array.isArray(p.declara) ? { declara: p.declara } : {}) } : answered;
        const merged = Boolean(pr && pr.state === 'merged');
        return { repo: p.repo, numero: p.numero, state: pr ? pr.state : 'open', mergedAt: merged ? (Date.parse(pr.mergedAt) || nowMs) : null, declara: merged ? declares(pr, f.numero) : null };
      });
      const decided = closeIfDeclared(boardTool.mergeFacts([{ tarea: f.numero, pedidos }]), pedidos.map((p) => p.declara));
      if (decided.unknown) complete = false;
      list.push(...decided.facts);
      continue;
    }
    const asked = f.pedido || f.recordado;
    if (!asked || !f.numero) continue;
    const answer = prAnswers.get(`${asked.repo}#${asked.numero}`);
    if (!answer || !answer.pr) { complete = false; continue; }
    const pr = answer.pr;
    if (pr.state === 'merged') {
      const merge = boardTool.mergeFacts([{ tarea: f.numero, pedidos: [{ repo: asked.repo, numero: asked.numero, state: 'merged', mergedAt: Date.parse(pr.mergedAt) || nowMs }] }]);
      // el pedido anotado en la fila y el de una historia la cierran como siempre; el recordado de la sesión, sólo si la declara
      if (f.pedido || f.historia) { list.push(...merge); continue; }
      const decided = closeIfDeclared(merge, [declares(pr, f.numero)]);
      if (decided.unknown) complete = false;
      list.push(...decided.facts);
    } else if (pr.state === 'closed') list.push({ tipo: 'abandonado', clave: `abandonado:${String(asked.repo).toLowerCase()}#${asked.numero}`, tarea: f.numero, pedido: asked, at: Date.parse(pr.closedAt) || nowMs });
  }
  // una fila hecha que vuelve a tener un pedido abierto que la declara se reabre (T-731): la cerró una tanda, no el final.
  // board.js decide si vale (sólo una cerrada por sus pedidos, y con un pedido que no es de los que la cerraron)
  for (const f of (board && board.filas) || []) {
    // la que tiene su pedido anotado la mueve ese pedido: reabierta, su merge la volvería a cerrar en cada foto
    if (f.estado !== 'hecho' || !f.numero || f.pedido) continue;
    for (const p of openPrs) {
      if (!p || !Number.isInteger(p.number) || !p.repoName || !declaredTasks(p.fullTitle || p.title, p.branch).includes(f.numero)) continue;
      const answer = (prAnswers.get(`${p.repoName}#${p.number}`) || {}).pr;
      if (answer && answer.state !== 'open') continue;
      list.push({ tipo: 'reabierta', clave: `reabierta:${String(p.repoName).toLowerCase()}#${p.number}`, tarea: f.numero, pedido: { repo: p.repoName, numero: p.number }, at: nowMs });
    }
  }
  for (const h of halfwayCards) {
    if (!h.storyId || h.columna === 'firma') continue;
    list.push({ tipo: 'cortada', clave: `cortada:${h.storyId}`, historia: String(h.storyId), at: nowMs });
  }
  return { list, complete };
}

// Una carpeta que quedó sin terminar, en llano y con qué hacer.
function leftoverCard({ folder, branch, changes, ahead, work }) {
  const name = path.basename(folder);
  const files = changes ? `${changes === 1 ? '1 archivo' : `${changes} archivos`} sin guardar` : '';
  const commits = ahead ? `${ahead === 1 ? '1 commit' : `${ahead} commits`} que no entraron a main` : '';
  const was = Array.from(work);
  const about = `Era «${was.length > 70 ? `${was.slice(0, 69).join('')}…` : work}». `;
  return {
    titulo: `${name}: ${[files, commits].filter(Boolean).join(' y ')}`,
    accion: `${about}${changes ? 'Abrí una sesión en esa carpeta y guardalos en un pedido, o descartalos si ya no hacen falta.' : `Abrí un pedido con la rama ${branch || 'de esa carpeta'}, o borrala si ya no hace falta.`}`,
  };
}

// La hora de una tarjeta, la misma de la persona.
// Cómo trabaja una sesión, por su marca y nunca por lo que dice: una ejecución (abierta o terminada y entrando) es una
// historia, un arreglo declarado es camino corto y lo demás es otra cosa. La coordinadora dice «Coordinando».
const RUN_KINDS = new Set(['pipeline', 'finished', 'entering', 'stalled']);
function waysOfWorking(kind, storyId) {
  if (RUN_KINDS.has(kind)) return storyId ? `Historia ${storyId}` : 'Historia';
  return kind === 'loose' ? 'Camino corto' : 'Otra cosa';
}
// ¿Siguió trabajando después de anotar lo que esperaba? Tocó archivos, o está ocupada y su conversación se escribió: recibir un
// mensaje estando quieta no es trabajar.
const WAIT_WORKED_MS = 5 * 60000;
function workedAfterWait(x, lastWrite, status) {
  if (!x.waitingFor || !Number.isFinite(x.waitingSince)) return false;
  const past = (at) => Number.isFinite(at) && at - x.waitingSince > WAIT_WORKED_MS;
  return past(x.touchedAt) || past(x.activityAt) || ((status === 'busy' || status === 'shell') && past(lastWrite));
}
const cardHour = (fin) => (fin ? fin.hora + (fin.dif ? ` · ${fin.dif}` : '') : '');
const firstWord = (t) => String(t || '').trim().split(/\s+/)[0].toLowerCase();
// el nombre de una sesión: una palabra de letras, números, guion y guion bajo («Tero», «Tero-2», «H-8290»)
const SESSION_NAME = /^[\p{L}\p{N}_-]+$/u;
// el dueño dicho en una palabra, que también podría pasar por un nombre de sesión
const OWNER_WHO = /^(vos|dueñ[oa]|duen[oa])$/iu;
// Lo que sólo usan las tablas (la clave del trabajo, su hora y el tema de su fila) va en campos que no se enumeran: no llega a
// la página ni al sitio, y la tarjeta sigue igual.
// Una tarjeta sin título anotado muestra lo que dice su conversación: eso no es un título y no se clasifica (`sinTitulo`).
// De qué proyecto es: `otro` es la marca de siempre; si no se sabe (`sinSaber`) tampoco se manda al modelo ni viaja en las tablas.
// El título de una tarjeta puede ser una nota de cómo va, o su conversación (`esNota`): en las tablas y para el modelo cuenta el
// del trabajo (`tituloTrabajo`), que no cambia con cada nota.
// De qué sesión es una tarjeta de «Tu firma» y de dónde sale (`sesion`, `lista`, `medio` o `tablero`): no viaja en el JSON,
// y lo lee `ownerWaitsOf` para la coordinadora
const signedBy = (card, sid, origen) => Object.defineProperties(card, { sid: { value: sid == null ? null : String(sid), writable: true }, origen: { value: origen, writable: true } });

function withWork(card, { historia, pedido, tarea, finMs, tema, sinTitulo = false, proyecto, tituloTrabajo = null, esNota = false } = {}) {
  const own = (value) => ({ value, writable: true });
  if (proyecto === 'otro') card.otro = true;
  return Object.defineProperties(card, { clave: own(topics.workKey({ historia, pedido, tarea, titulo: tituloTrabajo || card.titulo })), finMs: own(finMs), tema: own(tema || undefined), sinTitulo: own(sinTitulo && !tituloTrabajo), sinSaber: own(proyecto === 'nose'), tituloTrabajo: own(tituloTrabajo || undefined), esNota: own(esNota), pedidoTexto: own(pedido && pedido.repo ? `${pedido.repo}#${pedido.numero}` : undefined) });
}

// El tablero dice cuál es el trabajo de una tarjeta que sólo trae una nota.
function setWorkTitle(card, titulo) {
  if (!card.esNota || card.tituloTrabajo || !titulo) return;
  card.tituloTrabajo = titulo;
  card.sinTitulo = false;
  if (!card.clave.startsWith('historia:') && !card.clave.startsWith('tarea:')) card.clave = topics.workKey({ titulo });
}

// Los números del tablero que nombra un texto: «T-41 · arreglo» nombra T-41.
const TASK_IN_TEXT = /(?<![\p{L}\p{N}-])T-([1-9]\d*)(?![\p{L}\p{N}])/giu;
const tasksIn = (...texts) => [...new Set(texts.filter(Boolean).flatMap((t) => [...String(t).matchAll(TASK_IN_TEXT)].map((m) => `T-${m[1]}`)))];

// El pedido de una tarjeta, para su detalle. Con `org/repo` es de GitHub y con `org/proyecto/repo`, de Azure DevOps; con sólo el
// nombre no se sabe dónde está, y dice su número sin enlace.
function cardPr(repo, numero) {
  const parts = String(repo || '').split('/').map(encodeURIComponent);
  if (parts.length === 2) return { numero, sitio: 'github', ruta: `${parts.join('/')}/pull/${numero}` };
  if (parts.length === 3) return { numero, sitio: 'azure', ruta: `${parts[0]}/${parts[1]}/_git/${parts[2]}/pullrequest/${numero}` };
  return { numero };
}

/**
 * Lo que la oficina pone en «Tu firma» y espera a una sesión, para la coordinadora: `[{ sid, quien, trabajo, espera,
 * cerrada }]`. Las firmas de la lista ya las pasa `owner-next` y las filas del tablero las escribió ella: no salen. Una por
 * sesión; si tiene tarjeta propia y otra a medio camino, gana la propia. Sin nombre, el id corto; sin espera, «algo de vos».
 */
function ownerWaitsOf(data) {
  const firma = ((data && data.kanban && data.kanban.columnas) || []).find((c) => c.id === 'firma');
  const bySession = new Map();
  for (const t of (firma && firma.tarjetas) || []) {
    if (t.origen !== 'sesion' && t.origen !== 'medio') continue;
    const k = t.sid == null ? `sin sesión:${t.titulo}` : t.sid;
    const prev = bySession.get(k);
    if (!prev || (prev.origen === 'medio' && t.origen === 'sesion')) bySession.set(k, t);
  }
  return [...bySession.values()].map((t) => {
    const nombre = String(t.quien || '').trim();
    const quien = nombre && nombre !== '—' ? nombre : t.sid == null ? '—' : `— (${t.sid.slice(0, 8)})`;
    return { sid: t.sid, quien, trabajo: String(t.titulo || ''), espera: t.espera || 'algo de vos', cerrada: t.origen === 'medio', ...(t.ficha ? { ficha: t.ficha } : {}) };
  });
}

/**
 * El panel de pendientes: cinco columnas siempre en el mismo orden. En curso, Tu firma y Esperan entrar salen del estado real (una tarjeta
 * por cada sesión con trabajo, lo que quedó de las sesiones cerradas y las firmas del registro) y el tablero de la
 * coordinadora suma lo que la máquina no sabe. Una fila de una historia con corrida no aporta estado: aporta su nota. Una
 * con pedido va adonde diga el pedido; si la consulta falló, queda donde dice el archivo. «En curso» es lo que tiene una
 * sesión viva: la fila que dice «curso» sin una sesión que la haga va a «Sin sesión», y la ejecución marcada de una sesión
 * cerrada es esa misma fila, si la hay, o una tarjeta en esa columna.
 */
// los números de una tarjeta que junta varias filas del tablero
const { cardNumbers, addCardNumber } = require(path.join(__dirname, 'office', 'tables.js'));
function buildKanban({ agents, storyOfAgent, closedRuns, halfwayCards, items, signatures, repeatCards = [], board, prAnswers, openPrs = [], openPrsNote = null, doneToday = {}, nowMs = Date.now(), projectOf = () => 'nuestro', projectOfRepo = () => 'nuestro', sidOf = new Map() }) {
  const cols = KANBAN_COLUMNS.map(([id, nombre]) => ({ id, nombre, tarjetas: [] }));
  const col = (id) => cols.find((c) => c.id === id);
  // cómo se ordena «En curso»: lo que termina antes, arriba; después lo que espera o no tiene hora, y al final la coordinadora
  const inProgress = new Map();
  // una historia puede tener más de una tarjeta, y una persona también: el tema de su fila va a todas
  const byStory = new Map();
  const addStory = (id, card) => { const k = String(id); byStory.set(k, [...(byStory.get(k) || []), card]); };
  // el número de una fila que una sesión dice en lo que hace: esa sesión hace esa fila
  const byTask = new Map();
  // la sesión de cada tarjeta: el número de su fila del tablero vuelve a su ficha, para nombrarla desde la tarjeta
  const agentOfCard = new Map();
  const rowNumbers = new Set(((board && board.filas) || []).map((f) => f.numero).filter(Boolean));
  // las tarjetas de las ejecuciones que terminaron y esperan entrar: Flujo las cuenta en «Cerrar» (`flowTally`)
  const runCards = new Set();
  const ocultas = [];
  for (const a of agents) {
    const card = { titulo: a.titulo || a.haciendo, quien: a.nombre, hora: cardHour(a.fin), ...(a.fin && a.fin.cls ? { cls: a.fin.cls } : {}), ...(a.espera ? { espera: a.espera } : {}), ...(a.marca ? { marca: a.marca } : {}), ...(a.parada ? { motivo: a.parada } : {}), ...(a.mano ? { mano: a.mano } : {}) };
    let id = null;
    if (a.estado === 'firma') { id = 'firma'; signedBy(card, sidOf.get(a), 'sesion'); }
    // la marcada con la sesión viva va a «En curso», salvo que espere firma
    else if (a.tipo && a.estado === 'espera' && !a.marca) id = 'entrando';
    else if (a.tipo && a.estado !== 'inactiva' && a.estado !== 'libre') id = 'curso';
    // la coordinadora no es un pendiente, salvo que su trabajo anotado sea una fila del tablero: coordinar no es una tarea.
    // Su tarjeta no sale, pero queda dicho por qué (`ocultas`); una sesión sin columna no tiene tarjeta que ocultar
    if (!id) continue;
    if (a.estado === 'coordina' && (!a.titulo || !tasksIn(a.titulo, a.haciendo, ...(a.tareasDichas || [])).some((n) => rowNumbers.has(n)))) {
      ocultas.push({ quien: a.nombre, motivo: 'coordina y su trabajo anotado no es una fila del tablero' });
      continue;
    }
    if (a.tipo === 'stalled') card.marca = 'riesgo';
    if (a.otroProyecto) { card.quien = `${a.nombre} · Otro proyecto`; card.otro = true; }
    const hourAt = a.estado === 'esperando' ? NaN : Date.parse(a.pronosticoIso || a.estimadaIso);
    inProgress.set(card, a.estado === 'coordina' ? { tier: 2 } : Number.isFinite(hourAt) ? { tier: 0, at: hourAt } : { tier: 1 });
    const story = storyOfAgent.get(a) || a.historiaTrabajo;
    const tasks = tasksIn(a.titulo, a.haciendo, ...(a.tareasDichas || []));
    withWork(card, { historia: story, tarea: tasks[0], finMs: Number.isFinite(hourAt) ? hourAt : undefined, sinTitulo: !a.titulo, proyecto: a.otroProyecto ? 'otro' : a.proyecto, tituloTrabajo: a.tituloTrabajo, esNota: a.esNota || !a.titulo });
    col(id).tarjetas.push(card);
    agentOfCard.set(card, a);
    // por número, la tarjeta se une sólo al primero que nombra, el mismo que usa su hecho: si nombra otros, esas filas van
    // en su propia tarjeta. Por su historia, en cambio, junta todas las filas de esa historia y lleva sus números
    if (tasks[0]) byTask.set(tasks[0], [...(byTask.get(tasks[0]) || []), card]);
    if (story) addStory(story, card);
  }
  for (const r of closedRuns) {
    // con los pedidos sin encolar no está esperando la cola: hay que encolarlos
    const card = r.stalled ? { titulo: r.titulo, quien: r.quien, hora: 'sin hora estimada', marca: 'riesgo', motivo: 'ningún pedido está en la cola' } : { titulo: r.titulo, quien: r.quien, hora: 'esperando entrar' };
    col('entrando').tarjetas.push(withWork(card, { historia: r.storyId, proyecto: r.proyecto }));
    runCards.add(card);
    if (r.storyId) addStory(r.storyId, card);
  }
  // una firma dice de qué sesión es, si es de una: del proyecto de esa sesión
  for (const s of signatures) {
    const who = agents.find((a) => a.nombre === s.quien);
    col('firma').tarjetas.push(signedBy(withWork({ titulo: s.titulo, quien: s.quien, hora: s.at == null ? '' : dayHhmm(s.at), ...(s.cuenta ? { cuenta: s.cuenta } : {}) },{ proyecto: who ? (who.otroProyecto ? 'otro' : who.proyecto) : projectOf(null) }), s.sid, 'lista'));
  }
  // la firma ya aprobada que espera que su sesión la repita: no es del dueño, es de esa sesión
  for (const r of repeatCards) {
    const card = withWork({ titulo: r.titulo, quien: r.quien, hora: '', espera: r.espera }, { proyecto: r.agent ? (r.agent.otroProyecto ? 'otro' : r.agent.proyecto) : projectOf(null) });
    inProgress.set(card, { tier: 1 });
    col('curso').tarjetas.push(card);
  }
  // las ejecuciones marcadas de sesiones cerradas se cruzan con el tablero al final: pueden ser una de sus filas
  const parked = [];
  for (const h of halfwayCards) {
    withWork(h.card, { historia: h.storyId, proyecto: h.proyecto });
    if (h.columna !== 'firma') { parked.push(h); continue; }
    col(h.columna).tarjetas.push(signedBy(h.card, h.sid, 'medio'));
    if (h.storyId) addStory(h.storyId, h.card);
  }
  const boardCards = [];
  // las filas del tablero que irían a «Sin sesión» sin movimiento de días: no cuentan, y el aviso dice cuántas
  let quietas = 0;
  for (const f of (board && board.filas) || []) {
    // la fila que hace una sesión, por su historia o por su número, va en la tarjeta de esa sesión: no suma otra
    const joined = (f.historia && byStory.get(f.historia)) || (f.numero && byTask.get(f.numero));
    if (joined) {
      if (f.nota) joined[joined.length - 1].nota = f.nota;
      for (const c of joined) {
        if (f.numero) {
          // varias filas de la misma historia en una tarjeta: lleva todos sus números, y el sitio no las repite en «Sin sesión»
          c.numero = addCardNumber(c.numero, f.numero);
          if (agentOfCard.has(c)) agentOfCard.get(c).tarea = f.numero;
          if (!c.clave.startsWith('historia:')) c.clave = topics.workKey({ tarea: f.numero });
        }
        if (f.tema) c.tema = f.tema;
        setWorkTitle(c, f.titulo);
      }
      continue;
    }
    // el pedido que se recuerda para la fila sólo la mueve cuando entró: mientras tanto manda su `estado`
    const asked = f.pedido || f.recordado;
    const answer = asked ? (prAnswers.get(`${asked.repo}#${asked.numero}`) || {}).pr : null;
    const pr = f.pedido || (answer && answer.state === 'merged') ? answer : null;
    // la hora de una fila también puede haber pasado
    const late = Number.isFinite(f.finAt) && f.finAt < nowMs;
    const card = withWork({ titulo: f.titulo, numero: f.numero || NO_NUMBER, quien: f.quien, hora: late ? OVERDUE : f.fin, ...(late ? { cls: 'late' } : {}), ...(f.nota ? { nota: f.nota } : {}), ...(f.marca ? { marca: f.marca } : {}), ...(f.grupo ? { grupo: f.grupo } : {}), ...(f.pedido ? { pedido: cardPr(f.pedido.repo, f.pedido.numero) } : {}) }, { historia: f.historia, pedido: f.pedido, tarea: f.numero, finMs: Number.isFinite(f.finAt) ? f.finAt : undefined, tema: f.tema, proyecto: f.pedido ? projectOfRepo(f.pedido.repo) : 'nuestro' });
    let id = f.columna;
    if (id === 'hechos') card.terminadoMs = f.realAt;
    if (pr && pr.state === 'merged') {
      id = 'hechos';
      const at = Date.parse(pr.mergedAt);
      card.hora = Number.isFinite(at) ? dayHhmm(at) : 'sin hora';
      card.terminadoMs = Number.isFinite(at) ? at : null;
    } else if (pr && pr.state === 'open') {
      id = 'entrando';
      if (pr.draft === true) card.motivo = 'en borrador';
      else if (offQueueOf(pr)) card.motivo = 'fuera de la cola';
    } else if (pr) card.motivo = 'se cerró sin entrar';
    // llegó hasta acá sin una sesión viva que la haga. Si no se pudo preguntar por su pedido, no se sabe: queda donde dice el archivo
    if (id === 'curso' && (!f.pedido || pr)) id = 'sinEmpezar';
    // una firma anotada para una sesión que ya no está en la oficina no espera al dueño: no hay quién la use. Va a «Sin
    // sesión», con el motivo. Sólo si `quien` es un nombre de sesión entero: el dueño o un texto libre se quedan. Se
    // compara como lo lista /wip, que corta un nombre largo con «…»
    const quien = String(f.quien || '').normalize('NFC').trim();
    const listado = (n) => listedName(String(n || '').normalize('NFC').trim()).toLowerCase();
    if (id === 'firma' && SESSION_NAME.test(quien) && !OWNER_WHO.test(quien) && !agents.some((a) => a.nombre && listado(a.nombre) === listado(quien))) {
      id = 'sinEmpezar';
      card.motivo = 'la sesión que la esperaba ya no está';
    }
    // sin una sesión que la haga no hay nadie atrasado: se dice para cuándo estaba. Lo que espera la cola tampoco está atrasado
    if (id === 'sinEmpezar' && f.quieta) { quietas += 1; continue; }
    if (late && id === 'sinEmpezar') { card.hora = `estaba para ${f.fin}`; delete card.cls; }
    if (late && id === 'entrando') { card.hora = 'esperando entrar'; delete card.cls; }
    inProgress.set(card, Number.isFinite(f.finAt) ? { tier: 0, at: f.finAt } : { tier: 1 });
    if (id === 'firma') signedBy(card, null, 'tablero');
    col(id).tarjetas.push(card);
    boardCards.push({ f, id, card });
  }
  for (const h of parked) {
    const byId = h.storyId ? boardCards.find((b) => b.f.historia === String(h.storyId)) : null;
    let best = byId || null;
    if (!best) {
      let top = 0;
      for (const b of boardCards) {
        if (b.id === 'hechos' || b.parked) continue;
        const score = topics.sameWorkScore(h.card.titulo, b.f.titulo);
        if (score > top) { top = score; best = b; }
      }
    }
    if (!best) { col(h.columna).tarjetas.push(h.card); continue; }
    best.parked = true;
    if (best.id !== 'hechos' && h.card.marca) best.card.marca = h.card.marca;
  }
  // los pedidos reales que esperan entrar: los que ya tienen fila del tablero no se repiten
  const filas = (board && board.filas) || [];
  const prKey = (repo, numero) => `${repo}#${numero}`.toLowerCase();
  const onBoard = new Set(filas.filter((f) => f.pedido).map((f) => prKey(f.pedido.repo, f.pedido.numero)));
  // el recordado de una fila, o el que nombra su número en el título o la rama, va con su fila si esa fila espera entrar:
  // la que no tiene sesión pasa a «Esperan entrar» con él. Si la fila está en otra columna, o ya lleva otro pedido, el
  // pedido sale suelto: esconderlo callaría que espera la cola o que choca con main
  const open = boardCards.filter((b) => b.id !== 'hechos');
  const rowOfPr = (p) => open.find((b) => b.f.recordado && prKey(b.f.recordado.repo, b.f.recordado.numero) === prKey(p.repoName, p.number))
    || tasksIn(p.title, p.branch).map((n) => open.find((b) => b.f.numero === n)).find(Boolean);
  // el pedido que ya se unió a cada fila, con su repo: el mismo número en otro repo es otro pedido
  const joinedPr = new Map();
  for (const p of openPrs) {
    if (p.waiting && !p.ajeno && p.conflict && onBoard.has(prKey(p.repoName, p.number))) {
      const row = boardCards.find((b) => b.id === 'entrando' && b.f.pedido && prKey(b.f.pedido.repo, b.f.pedido.numero) === prKey(p.repoName, p.number));
      if (row && !row.card.motivo) row.card.motivo = 'choca con main';
    }
    if (!p.waiting || p.ajeno || onBoard.has(prKey(p.repoName, p.number))) continue;
    const b = rowOfPr(p);
    const own = b && (!b.card.pedido || joinedPr.get(b.card) === prKey(p.repoName, p.number));
    if (own && (b.id === 'sinEmpezar' || b.id === 'entrando')) {
      if (b.id === 'sinEmpezar') {
        col('sinEmpezar').tarjetas = col('sinEmpezar').tarjetas.filter((c) => c !== b.card);
        col('entrando').tarjetas.push(b.card);
        b.id = 'entrando';
      }
      Object.assign(b.card, { hora: p.inQueue ? 'en la cola' : 'con auto-completar', pedido: cardPr(p.repo, p.number) });
      joinedPr.set(b.card, prKey(p.repoName, p.number));
      delete b.card.cls;
      if (p.conflict) b.card.motivo = 'choca con main';
      else delete b.card.motivo;
      continue;
    }
    col('entrando').tarjetas.push(withWork({ titulo: p.title, quien: `pedido ${p.mark}${p.number}`, hora: p.inQueue ? 'en la cola' : 'con auto-completar', pedido: cardPr(p.repo, p.number), ...(p.conflict ? { motivo: 'choca con main' } : {}) }, { pedido: { repo: p.repoName, numero: p.number }, proyecto: projectOfRepo(p.repoName) }));
  }
  if (openPrsNote) col('entrando').nota = openPrsNote;
  const rank = (c) => inProgress.get(c) || { tier: 1 };
  col('curso').tarjetas.sort((p, q) => rank(p).tier - rank(q).tier || (rank(p).tier === 0 ? rank(p).at - rank(q).at : 0));
  // lo que entró hoy sin fila del tablero: las historias que pasaron a cerradas en main y los pedidos de la persona que
  // entraron. Una fila de «Terminados» que ya lo dice, por su historia o por su pedido, no se repite
  const doneRows = boardCards.filter((b) => b.id === 'hechos');
  const shortPr = (repo, numero) => `${String(repo || '').split('/').pop()}#${numero}`.toLowerCase();
  const rowStories = new Set(doneRows.map((b) => b.f.historia).filter(Boolean).map(String));
  const rowPrs = new Set(doneRows.flatMap((b) => [b.f.pedido, b.f.recordado]).filter(Boolean).map((p) => shortPr(p.repo, p.numero)));
  // sólo lo de hoy: una lectura de ayer no suma a la tabla «Hechos», que ya dice lo anterior por sus filas
  const enteredToday = (ms) => Number.isFinite(ms) && new Date(ms).toDateString() === new Date(nowMs).toDateString();
  // la tarjeta de cada historia cerrada hoy, o null si la dice una fila del tablero: el pedido que la nombra va con ella
  const storyCards = new Map([...rowStories].map((id) => [id, null]));
  for (const h of doneToday.historias || []) {
    if (!enteredToday(h.at) || rowStories.has(String(h.id))) continue;
    rowStories.add(String(h.id));
    // como las demás tarjetas de historia de tus proyectos, es de esta máquina: no viaja al sitio ni va a las tablas
    const card = withWork({ titulo: `${h.id} · ${h.titulo}`, quien: 'historia cerrada en main', hora: hhmm(h.at), ...(h.proyecto ? { grupo: h.proyecto } : {}), local: true }, { historia: h.id, proyecto: h.remoto ? projectOfRepo(h.remoto) : 'nose' });
    card.terminadoMs = h.at;
    storyCards.set(String(h.id), card);
    col('hechos').tarjetas.push(card);
  }
  // la historia que nombra el título de un pedido, entera: «8.45» no es la «8.451» ni la «18.45»
  const storyOfTitle = (title) => [...storyCards.keys()].find((id) => new RegExp(`(^|[^\\d.])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\.?\\d)`).test(String(title || '')));
  for (const p of doneToday.pedidos || []) {
    if (!enteredToday(p.at) || rowPrs.has(shortPr(p.repo, p.number))) continue;
    rowPrs.add(shortPr(p.repo, p.number));
    const github = /^[^/]+\/[^/]+$/.test(p.repo);
    const historia = storyOfTitle(p.title);
    if (historia !== undefined) {
      // el pedido que llevó una historia cerrada hoy no es otra tarjeta: la suya dice el pedido y la hora del último
      // (una fila del tablero que dice la historia ya lo cuenta; un segundo pedido de la misma historia sale aparte)
      const card = storyCards.get(historia);
      if (card === null) continue;
      if (!card.pedido) {
        card.quien = `historia cerrada en main · pedido ${github ? '#' : '!'}${p.number}`;
        card.pedido = cardPr(p.repo, p.number);
        if (Number.isFinite(p.at) && p.at > card.terminadoMs) { card.terminadoMs = p.at; card.hora = hhmm(p.at); }
        continue;
      }
    }
    const card = withWork({ titulo: p.title, quien: `pedido ${github ? '#' : '!'}${p.number}`, hora: hhmm(p.at), pedido: cardPr(p.repo, p.number) }, { pedido: { repo: p.repoName, numero: p.number }, proyecto: projectOfRepo(p.repoName) });
    card.terminadoMs = p.at;
    col('hechos').tarjetas.push(card);
  }
  // «Terminados» es lo de hoy, lo último primero; lo anterior, o lo que no dice cuándo, va a la tabla «Hechos» para que la
  // columna no crezca sin fin
  const today = new Date(nowMs).toDateString();
  const done = col('hechos').tarjetas;
  const isToday = (c) => Number.isFinite(c.terminadoMs) && new Date(c.terminadoMs).toDateString() === today;
  const anteriores = done.filter((c) => !isToday(c));
  col('hechos').tarjetas = done.filter(isToday).sort((p, q) => q.terminadoMs - p.terminadoMs);
  for (const c of done) delete c.terminadoMs;
  // las tarjetas que no salen, con su motivo: no viajan a la página ni al sitio (no se enumeran)
  return Object.defineProperties({ anteriores, columnas: cols, medioCamino: items.filter((i) => i.estado === 'riesgo' && i.accion).map((i) => Object.defineProperties({ titulo: i.titulo, quien: i.quien, accion: i.accion }, { trabajo: { value: i.trabajo }, historia: { value: i.historia }, proyecto: { value: i.proyecto } })) }, { ocultas: { value: ocultas }, quietas: { value: quietas }, deTablero: { value: boardCards }, agenteDe: { value: agentOfCard }, deEjecucion: { value: runCards } });
}

/**
 * La línea de arriba del kanban, armada de las tarjetas: lo primero de «En curso» que tiene hora (ya van por hora), lo
 * que espera la firma del dueño, lo trabado (lo mismo que cuenta el cuadro de resumen) y cuándo se escribió el tablero.
 */
function boardLine(kanban, { trabado = [], escritoAt = null, hourOf = (c) => c.finMs } = {}) {
  const of = (id) => ((kanban.columnas || []).find((c) => c.id === id) || { tarjetas: [] }).tarjetas;
  const first = of('curso').find((c) => Number.isFinite(hourOf(c)));
  const parts = [first ? `Sale primero: ${first.numero && first.numero !== NO_NUMBER ? `${first.numero} ` : ''}${first.titulo} · ${first.quien} · ${first.hora}` : 'Nada con hora en curso'];
  parts.push(`Tu firma: ${of('firma').reduce((n, c) => n + (Number.isInteger(c.cuenta) && c.cuenta > 0 ? c.cuenta : 1), 0)}`, `Trabado: ${trabado.reduce((n, g) => n + g.filas.length, 0)}`);
  if (Number.isFinite(escritoAt)) parts.push(`Tablero escrito a las ${hhmm(escritoAt)}`);
  // el pronóstico va al final: «Pendientes: a este ritmo se vacía el 31/12» (historia 8.339)
  if (kanban.pronostico && kanban.pronostico.linea) parts.push(`Pendientes: ${kanban.pronostico.linea}`);
  return parts.join(' · ');
}

/**
 * «¿Cómo va la T-41?»: la tarjeta con ese número, en una línea (columna, título, quién, hora, nota y pedido). `dados`: los
 * números que dio el tablero, para decir si uno que no está se borró. `ultimo`: el último hecho que movió la fila, en una
 * línea, que va al final. `{ code: 0|1, line, card }`.
 */
function findTask(data, id, { dados = {}, ultimo = null } = {}) {
  const want = boardTool.taskId(id);
  if (!want) return { code: 1, line: `«${id}» no es un número de tarea: va como T-41 o 41` };
  const line = (columna, card) => [want, columna, card.titulo, card.quien || '—', card.hora || '—', card.nota || '—', card.pedidoTexto ? `pedido ${card.pedidoTexto}` : 'sin pedido', ...(ultimo ? [ultimo] : [])].join(' · ');
  for (const c of data.kanban.columnas) {
    const card = c.tarjetas.find((t) => cardNumbers(t.numero).includes(want));
    if (card) return { code: 0, card, line: line(c.nombre, card) };
  }
  const old = (data.kanban.anteriores || []).find((t) => cardNumbers(t.numero).includes(want));
  if (old) return { code: 0, card: old, line: line('Hechos', old) };
  return { code: 1, line: Object.prototype.hasOwnProperty.call(dados, want) ? `${want} no está en el tablero: esa fila se borró del tablero («${dados[want]}»)` : `${want} no está en el tablero` };
}

/** El aviso de un tablero que cambió sin board.js (lo que el freno no vio); null si no cambió o no se puede saber. */
// Cerrada por su proceso: una de Claude con un pid. Las que no tienen pid (Codex) siguen la regla de las horas.
function closedByPid(f) {
  const pid = Number(f && f.pid);
  return Boolean(f) && f.tool === 'claude' && f.pid != null && Number.isInteger(pid) && pid > 0;
}

const REMOVE_REASONS = { open: 'ya no está cerrada', disabled: 'el registro de sesiones está apagado en esta máquina', error: 'la máquina no dejó borrarlo' };

/**
 * «Quitar» de una cerrada: borra su archivo de estado y nada más (el marcador de su corrida queda). Sólo si está entre
 * las cerradas de la última foto y su archivo, releído, sigue siendo de Claude con el proceso muerto; justo antes de
 * borrar lo relee otra vez y, si cambió (se reabrió), no lo borra. `{ status, motivo }`: 204 borrada o ya no estaba,
 * 409 ya no está cerrada, 500 si no se pudo.
 */
function removeClosed(sdir, sid, closedIds, { isAlive: alive = isAlive, env = process.env, beforeUnlink = null, unlink = fs.unlinkSync } = {}) {
  const no = (status, why) => ({ status, motivo: REMOVE_REASONS[why] });
  if (typeof sid !== 'string' || !(closedIds || []).includes(sid)) return no(409, 'open');
  if (!sessionState.enabled(env)) return no(500, 'disabled');
  const file = sessionState.pathOf(sdir, sid);
  const read = () => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  let text;
  try { text = read(); } catch { return no(500, 'error'); }
  if (text == null) return { status: 204 };
  let f;
  try { f = JSON.parse(text); } catch { f = null; }
  if (!closedByPid(f) || !sessionState.isStale(f, { isAlive: alive })) return no(409, 'open');
  if (beforeUnlink) beforeUnlink();
  try {
    if (read() !== text) return no(409, 'open');
    unlink(file);
  } catch (e) {
    if (e.code === 'ENOENT') return { status: 204 };
    sessionState.logError(sdir, `sesión ${sid}: no pude quitar su estado (${e.code || e.message})`);
    return no(500, 'error');
  }
  return { status: 204 };
}

function boardEditedNotice(sdir) {
  const p = boardTool.printCheck(sdir);
  if (p && p.ilegible) return `no se puede leer la huella del tablero (${p.motivo}): no sé si se editó fuera del comando; corré board.js check`;
  return p && p.cambiado ? `el tablero se editó fuera del comando a las ${hhmm(p.at)}: corré board.js check` : null;
}

/**
 * Lo que la cuenta de abiertas necesita de la máquina, con lo mismo que usa la coordinadora: las sesiones vivas (Claude con
 * su proceso vivo y los hilos de Codex con actividad reciente), las ejecuciones detenidas con plan firmado, la carpeta y el
 * remoto de la coordinadora, el remoto de cada carpeta (recordado entre fotos) y la hora del FETCH_HEAD de cada lugar, que
 * se lee en cada foto sin correr git. coordination.js se carga acá: él carga esta oficina y no se arma un ciclo al arrancar.
 */
function openStoriesInputs({ home, sdir, nowMs, sessions, coordinatorSid, codexHome, remembered, problems }) {
  const CO = require('./coordination.js');
  const alive = new Set([...sessions].filter(([, s]) => s.alive).map(([sid]) => String(sid)));
  for (const c of CO.codexThreads(codexHome || path.join(home, '.codex'), problems)) if (c.last && nowMs - c.last < CO.CODEX_IDLE_MS) alive.add(c.id);
  const markers = CO.markersBySid(home, problems);
  const nameOf = (sid) => { const s = sessions.get(sid); return (s && s.name) || String(sid).slice(0, 8); };
  let stopped = [];
  try { stopped = CO.stoppedRuns(home, nowMs, markers, alive, nameOf, problems); } catch (e) { problems.push(`las ejecuciones detenidas no se pudieron leer (${e.message})`); }
  const remotes = remembered.storyRemotes || (remembered.storyRemotes = new Map());
  const remoteOf = (dir) => {
    if (!remotes.has(dir)) remotes.set(dir, PS.remoteKey(dir));
    return remotes.get(dir);
  };
  const s = coordinatorSid ? sessions.get(coordinatorSid) : null;
  const cwd = s && s.cwd ? s.cwd : null;
  return {
    alive, stopped, remoteOf,
    coordinator: coordinatorSid ? { sid: coordinatorSid, cwd, remote: cwd ? remoteOf(cwd) : null } : null,
    fetchedOf: (p) => (p.lugar && p.lugar.common ? PS.fetchedAt(p.lugar.common) : null),
  };
}

// El número de abiertas: lo que dice la pantalla sin dato, y la nota de una lectura de antes de este número.
const OPEN_NO_DATA = 'Abiertas: sin dato';
const OPEN_OLD_READ = 'La lectura es de antes del número de abiertas: se relee en el próximo control';
const ymdOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** El proyecto de la coordinadora: `{ principal }` o `{ motivo }`. Primero por su lugar de historias, después por sus repos. */
function principalOf(proyectos, coordinator) {
  if (!coordinator || !coordinator.sid) return { motivo: 'no hay coordinadora designada' };
  if (!coordinator.cwd) return { motivo: 'no sé en qué carpeta trabaja la coordinadora' };
  const remote = coordinator.remote;
  if (!remote) return { motivo: 'no reconozco el repo de la carpeta de la coordinadora' };
  for (const match of [(p) => p.remoto === remote, (p) => (p.repos || []).includes(remote)]) {
    const found = proyectos.filter(match);
    if (found.length === 1) return { principal: found[0] };
    if (found.length > 1) return { motivo: 'más de un proyecto es del repo de la coordinadora' };
  }
  return { motivo: 'el repo de la coordinadora no es de ningún proyecto leído' };
}

/**
 * Las historias abiertas en main, por proyecto y por grupo, sin leer nada: `kanban.abiertas`. Lo cuenta la foto y la
 * página sólo dibuja sus líneas, así que `office.js --json` y la pantalla dicen el mismo número. Cada abierta cae en un
 * solo grupo, en este orden: en curso (una ejecución de `active/` con su sesión viva, que no es la coordinadora; una
 * detenida con plan firmado; o, en el principal, una sesión con tarjeta que la nombra), en espera (`review`, `blocked`,
 * `pendientes` o `pausa` de hoy en adelante) y sin comenzar. Las ejecuciones se cruzan por el nombre del archivo y, si se
 * conoce, por el remoto de su repo. Sin lectura, vieja o de antes de este número: `Abiertas: sin dato` con su nota.
 */
function openStories({ snap = null, nota = null, runs = [], alive = null, stopped = [], sessionStories = [], coordinator = null, remoteOf = () => null, fetchedOf = () => null, nowMs = Date.now() } = {}) {
  if (!snap) return { linea: OPEN_NO_DATA, nota: nota || 'No pude leer los pendientes de tus proyectos' };
  const proyectos = snap.proyectos || [];
  if (proyectos.some((p) => !Array.isArray(p.abiertas))) return { linea: OPEN_NO_DATA, nota: OPEN_OLD_READ };
  const coordSid = coordinator && coordinator.sid ? String(coordinator.sid) : null;
  const live = runs.filter((r) => r.activo && r.sessionId && alive && alive.has(String(r.sessionId)) && String(r.sessionId) !== coordSid)
    .map((r) => ({ archivo: r.archivo, remote: r.repoPath ? remoteOf(r.repoPath) : null }));
  const halted = (stopped || []).map((s) => ({ archivo: s.archivo, remote: s.repoPath ? remoteOf(s.repoPath) : null }));
  const today = ymdOf(nowMs);
  const leidoAt = snap.at;
  const pick = principalOf(proyectos, coordinator);
  const count = (p, isPrincipal) => {
    const ofThis = (remote) => !remote || (p.repos || []).includes(remote);
    const runsHere = (list, a) => list.some((r) => r.archivo === a.archivo && ofThis(r.remote));
    let enCurso = 0; let enEspera = 0; let sinComenzar = 0; let conParte = 0;
    for (const a of p.abiertas) {
      if (runsHere(live, a) || runsHere(halted, a) || (isPrincipal && sessionStories.some((s) => String(s.id) === String(a.id) && ofThis(s.remote)))) enCurso += 1;
      else if (a.estado === 'review' || a.estado === 'blocked' || (Array.isArray(a.pendientes) && a.pendientes.length) || (a.pausa && a.pausa >= today)) enEspera += 1;
      else { sinComenzar += 1; if (a.estado === 'in-progress') conParte += 1; }
    }
    const total = p.abiertas.length;
    const traidoAt = fetchedOf(p) || p.traidoAt || null;
    const grupos = `${enCurso} en curso · ${enEspera} en espera · ${sinComenzar} sin comenzar`;
    const linea = `Abiertas: ${total} · ${grupos}`;
    const fetched = Date.parse(traidoAt);
    const hora = `Leído a las ${hhmm(Date.parse(leidoAt))} · ${p.deTuCopia ? 'de tu copia' : Number.isFinite(fetched) ? `main traído ${PS.ago(nowMs - fetched)}` : 'no sé cuándo se trajo main'}`;
    const avisos = [];
    const unread = p.sinLeer ? (p.sinLeer === 1 ? '1 no se pudo leer' : `${p.sinLeer} no se pudieron leer`) : null;
    if (unread) avisos.push(unread);
    if (p.deTuCopia) avisos.push('de tu copia');
    return {
      nombre: p.nombre, total, enCurso, enEspera, sinComenzar, conParte, leidoAt, traidoAt, commit: p.commit == null ? null : p.commit,
      // las no leídas no entran en el número: la línea de la hora lo dice, en la pared, el detalle y el kanban («de tu
      // copia» ya va en ella)
      linea, hora: unread ? `${hora} · ${unread}` : hora, detalle: conParte ? `${linea} (${conParte} con una parte hecha)` : linea, avisos,
      renglon: [`${p.nombre}: ${total} abiertas · ${grupos}`, ...avisos].join(' · '),
    };
  };
  const otros = proyectos.filter((p) => p !== pick.principal).map((p) => count(p, false));
  if (!pick.principal) {
    const why = `Sin proyecto principal: ${pick.motivo}`;
    return { linea: why, nota: why, otros };
  }
  const principal = count(pick.principal, true);
  return { principal, otros, linea: principal.linea, hora: principal.hora };
}

// La fila de cada pedido recordado: su clave no cambia con la hora ni con la sesión, y con número tampoco con el título.
// Lo recordado antes por el título sigue valiendo hasta que se guarda con la clave nueva.
const rowKey = (f) => topics.workKey({ historia: f.historia, tarea: f.numero, titulo: f.titulo });
const oldRowKey = (f) => topics.workKey({ historia: f.historia, titulo: f.titulo });
const rememberedRow = (filas, f) => filas[rowKey(f)] || filas[oldRowKey(f)];

// Las ramas que comparte todo el equipo: el pedido de `dev` no dice qué hace la sesión parada ahí.
const SHARED_BRANCHES = new Set(['dev', 'develop', 'main', 'master']);

/**
 * Qué pedido se recuerda, sin leer nada: el de la rama de una sesión viva, para la única fila abierta que la nombra (con varias,
 * no se sabe de cuál es), y el de cada sesión, para sus esperas. Lo ya recordado sigue aunque la sesión se cierre; lo de una
 * fila que ya no está abierta se olvida; lo de una sesión, si cambió de rama. Sin saber qué filas hay (`filas` null, un tablero
 * ilegible) no se olvida nada. Una fila nombra a la sesión con ese nombre; si ninguna lo tiene entero, a la única cuya primera
 * palabra coincide. `sessions`: `{ nombre, sid, repo, identity, branch }`.
 */
function rowPrsNow({ filas, memory, openPrs, sessions }) {
  const nombrados = namedPrsNow({ filas, memory: memory.nombrados || {}, openPrs });
  const fullName = (t) => String(t || '').trim().toLowerCase();
  const sessionOf = (quien) => {
    const exact = sessions.filter((s) => fullName(s.nombre) === fullName(quien));
    const list = exact.length ? exact : sessions.filter((s) => firstWord(s.nombre) === firstWord(quien));
    return list.length === 1 ? list[0] : null;
  };
  const prOf = (s) => (s.branch && !SHARED_BRANCHES.has(s.branch.toLowerCase()) ? openPrs.find((p) => !p.ajeno && p.branch === s.branch && String(p.repoName).toLowerCase() === String(s.repo).toLowerCase()) : null);
  const remembered = (s, p) => ({ repo: s.repo, numero: p.number, identity: s.identity });
  let next = memory.filas;
  if (filas) {
    const open = filas.filter((f) => f.estado !== 'hecho');
    const named = new Map();
    for (const f of open) {
      const s = f.quien ? sessionOf(f.quien) : null;
      if (s) named.set(s.sid, (named.get(s.sid) || 0) + 1);
    }
    next = {};
    for (const f of open) {
      const key = rowKey(f);
      if (f.pedido) continue;
      if (rememberedRow(memory.filas, f)) { next[key] = rememberedRow(memory.filas, f); continue; }
      const s = f.quien ? sessionOf(f.quien) : null;
      if (!s || named.get(s.sid) !== 1) continue;
      const p = prOf(s);
      if (p) next[key] = remembered(s, p);
    }
  }
  const sesiones = {};
  for (const s of sessions) {
    const p = prOf(s);
    const was = memory.sesiones && memory.sesiones[s.sid];
    if (p) sesiones[s.sid] = { ...remembered(s, p), branch: s.branch };
    else if (was && was.branch === s.branch) sesiones[s.sid] = was;
  }
  return { filas: next, sesiones, nombrados };
}

// el número de una fila en una rama: «wt/Tero-T712» o «wt/T467-parte-corto», con T mayúscula y sin letra ni número pegados:
// «MB-T410-t3» es la tanda 3 y no la T-3, y «T7c» no es la T-7
const TASK_IN_BRANCH = /(?<![\p{L}\p{N}])T-?([1-9]\d*)(?![\p{L}\p{N}])/gu;
const tasksInBranch = (branch) => [...new Set([...String(branch || '').matchAll(TASK_IN_BRANCH)].map((m) => `T-${m[1]}`))];
// la tanda o la parte de una ficha en la rama: «wt/Lanus2-T453-t4», «wt/Loustau-3-T615-parte2», «…-tanda-3»
const BRANCH_BATCH = /(?<![\p{L}\p{N}])(T-?\d+-t\d|tanda-?\d|parte-?\d)/iu;
// un pedido que hace una parte de su ficha lo dice en cualquier lugar del título: «T-516 tanda 2», «(T-117, primera
// parte)», «lo que encontró Fable en la parte 2». «El parte corto» (un informe) no es una parte
const PARTIAL = /(?<![\p{L}])tanda(?![\p{L}])|(?<![\p{L}])parte\s+\d|(?<![\p{L}])(primera|segunda|tercera|cuarta|quinta|última)\s+parte(?![\p{L}])/iu;

/**
 * Las fichas que un pedido declara como suyas: las de su rama, las del encabezado del título (hasta los dos puntos:
 * «fix(T-706,T-708)», «9.3 (T-609)») y las del paréntesis final («… (T-630)»); en un título de varios tramos separados
 * por «;», cada uno con su paréntesis final, las de cada tramo. Lo que nombra en el medio («como pide T-694»)
 * es una mención, no la ficha que resuelve. Un pedido que se declara parte o tanda de su ficha no declara ninguna: la ficha
 * no se cierra cuando entra una tanda, sino con el pedido que no lo dice.
 */
function declaredTasks(title, branch) {
  const t = String(title || '');
  const i = t.indexOf(':');
  const head = i < 0 ? '' : t.slice(0, i);
  const tailOf = (x) => (/\(([^()]*)\)\s*\.?\s*$/.exec(x) || [])[1] || '';
  if (PARTIAL.test(t) || BRANCH_BATCH.test(String(branch || ''))) return [];
  // un título que junta varios trabajos, cada uno con su paréntesis final de sólo fichas («A (T-1); B (T-2); C (T-3)»):
  // declara los de cada tramo. Si algún tramo no termina así («sigue a T-12», una mención), vale sólo el final del título
  // entero (T-968)
  const tramos = t.split(';').map((x) => x.trim()).filter(Boolean);
  const soloFichas = (x) => /^\s*T-?\d+(?:\s*,\s*T-?\d+)*\s*$/.test(tailOf(x));
  const tails = tramos.length > 1 && tramos.every(soloFichas) ? tramos.map(tailOf) : [tailOf(t)];
  return [...new Set([...tasksInBranch(branch), ...tasksIn(head), ...tails.flatMap((x) => tasksIn(x))])];
}

/**
 * Los pedidos de cada fila abierta (T-731), por su número: los abiertos que la declaran como suya (`declaredTasks`), más
 * los que ya se recordaban. Un pedido que entra cierra sólo las fichas que dice resolver. Así una fila se une a su pedido aunque ninguna sesión la tenga a su
 * nombre, y lo recuerda después de que el pedido entra y deja de estar abierto. Lo de una fila que ya no está abierta se
 * olvida; sin saber qué filas hay (`filas` null) no se olvida nada. `{ 'T-n': [{ repo, numero, identity?, mergedAt? }] }`.
 */
function namedPrsNow({ filas, memory, openPrs }) {
  if (!filas) return memory;
  const out = {};
  const open = new Set(filas.filter((f) => f.estado !== 'hecho' && f.numero && !f.pedido).map((f) => f.numero));
  const same = (a, b) => Number(a.numero) === Number(b.numero) && String(a.repo).toLowerCase() === String(b.repo).toLowerCase();
  const push = (n, p) => {
    if (!open.has(n)) return;
    const list = out[n] || (out[n] = []);
    if (!list.some((x) => same(x, p))) list.push(p);
  };
  // lo recordado que sigue abierto se vuelve a mirar: un pedido que se retituló «tanda 2» o pasó a otra ficha se suelta
  const stillOpen = new Map((openPrs || []).filter((p) => p && Number.isInteger(p.number) && p.repoName).map((p) => [`${String(p.repoName).toLowerCase()}#${p.number}`, p]));
  for (const [n, list] of Object.entries(memory || {})) {
    for (const p of Array.isArray(list) ? list : []) {
      if (!p || !p.repo || !Number.isInteger(p.numero)) continue;
      const now = stillOpen.get(`${String(p.repo).toLowerCase()}#${p.numero}`);
      if (now && !declaredTasks(now.fullTitle || now.title, now.branch).includes(n)) continue;
      push(n, p);
    }
  }
  for (const p of openPrs || []) {
    if (!p || !Number.isInteger(p.number) || !p.repoName) continue;
    // el repo por su nombre corto, como el recordado de una sesión: la identidad sale de él al preguntar
    // el título entero: «fix(T-639): …» dice su número en el alcance, que el título que se muestra no trae
    for (const n of declaredTasks(p.fullTitle || p.title, p.branch)) push(n, { repo: p.repoName, numero: p.number });
  }
  return out;
}

/** Le pone a cada fila del tablero el pedido que se recuerda para ella. */
function applyRowPrs(board, memory) {
  for (const f of (board && board.filas) || []) {
    const r = rememberedRow(memory.filas, f);
    if (r && !f.pedido) f.recordado = r;
    const named = f.numero && !f.pedido && memory.nombrados ? memory.nombrados[f.numero] : null;
    if (named && named.length) f.nombrados = named.map((p) => ({ ...p }));
  }
}

/** Con las respuestas: lo que entró guarda su hora, para no volver a preguntar; lo cerrado sin entrar se olvida. */
function settleRowPrs(board, answers, memory) {
  const filas = { ...memory.filas };
  for (const f of (board && board.filas) || []) {
    if (!f.recordado) continue;
    const pr = (answers.get(`${f.recordado.repo}#${f.recordado.numero}`) || {}).pr;
    if (oldRowKey(f) !== rowKey(f)) delete filas[oldRowKey(f)];
    if (pr && pr.state === 'merged') { const d = declaredList(pr); filas[rowKey(f)] = { ...f.recordado, mergedAt: pr.mergedAt, ...(d ? { declara: d } : {}) }; }
    else if (pr && pr.state === 'closed') { delete filas[rowKey(f)]; delete f.recordado; }
  }
  // los nombrados: el que entró guarda su hora; el que se cerró sin entrar deja de contar para la fila
  const nombrados = { ...(memory.nombrados || {}) };
  for (const f of (board && board.filas) || []) {
    if (!f.nombrados || !f.numero) continue;
    const list = [];
    for (const p of f.nombrados) {
      const pr = p.mergedAt && Array.isArray(p.declara) ? null : (answers.get(`${p.repo}#${p.numero}`) || {}).pr;
      if (pr && pr.state === 'closed') continue;
      const d = pr && pr.state === 'merged' ? declaredList(pr) : null;
      list.push(pr && pr.state === 'merged' ? { ...p, mergedAt: pr.mergedAt, ...(d ? { declara: d } : {}) } : p);
    }
    f.nombrados = list;
    if (list.length) nombrados[f.numero] = list; else delete nombrados[f.numero];
  }
  return { ...memory, filas, nombrados };
}

/**
 * El pronóstico de pendientes para esta lectura (historia 8.339): las fotos de esta máquina con `photos(sdir)`, la fecha
 * de arranque y las filas crudas del tablero ya leído, y la cuenta de ahora en lugar de la foto de hoy (la foto se anota
 * después, y no en toda lectura). Sólo lee. Si algo falla, «sin dato» con el motivo: la oficina sigue.
 */
function boardForecast(sdir, board, nowMs, { photos = boardTool.photos, compartido = null } = {}) {
  try {
    const rows = board.crudas || [];
    const read = photos(sdir);
    const hoy = { ...boardTool.leftOf(rows), ...boardTool.movesOf(rows, boardTool.localDay(nowMs)) };
    // con el tablero en el sitio y las fotos de esta máquina, la línea lo dice (historia 8.341, AC 26)
    const origen = compartido && read.origen !== 'sitio' ? 'maquina-en-compartido' : 'maquina';
    return FORECAST.forecast({ fotos: read.fotos, error: read.error || null, desde: board.pronosticoDesde, rows, hoy, now: nowMs, origen });
  } catch (e) {
    return FORECAST.forecast({ error: `no pude leer las fotos del tablero (${e.message})`, now: nowMs });
  }
}

// El tablero de la coordinadora, y cuándo se escribió. Sin archivo, no hay tablero; uno roto o ilegible se dice en `problem`.
function readBoard(file, { now } = {}) {
  let raw;
  let writtenAt = null;
  try { raw = fs.readFileSync(file, 'utf8'); writtenAt = fs.statSync(file).mtimeMs; } catch (e) {
    return e.code === 'ENOENT' ? { board: null } : { board: null, problem: `el tablero de la coordinadora no se pudo leer (${e.code || e.message})` };
  }
  try { return { board: buildBoard(JSON.parse(raw), { now, writtenAt }), writtenAt }; } catch (e) {
    return { board: null, problem: `el tablero de la coordinadora no se pudo leer (${e.message})` };
  }
}

/**
 * El tablero que lee la oficina (historia 8.341). Sin el tablero en el sitio, el archivo de la máquina, como siempre. Con
 * él, el de la copia del sitio, con la cola sin red adentro: `{ board, writtenAt, compartido: true, copiaHora, cola }`.
 * Sin copia todavía, no hay tablero ni `sync` hasta la primera lectura.
 */
function boardReadOf(sdir, { now } = {}) {
  const BR = require(path.join(__dirname, 'office', 'board-remote.js'));
  let c;
  // una copia que no se puede leer no es «sin sitio»: se dice, y no se dibuja el tablero local congelado
  try { c = BR.leerCopia(sdir); } catch (e) { return { board: null, problem: `el tablero del sitio: ${e.message}` }; }
  if (!(c && c.compartido === true)) return readBoard(path.join(sdir, 'coordination', 'tablero.json'), { now });
  if (!Array.isArray(c.filas)) return { board: null, problem: 'el tablero del sitio todavía no se leyó' };
  const cambio = Date.parse(c.ultimoCambio || '');
  const writtenAt = Number.isFinite(cambio) ? cambio : (Number.isFinite(c.hora) ? c.hora : null);
  // con las fechas de «Te toca» (vencen a las 24 h) y el inicio del pronóstico, igual que el tablero local
  const meta = BR.metaDeLaCopia(c);
  const raw = { pendientes: c.filas, ...(meta ? { meta } : {}) };
  let cola = [];
  try { cola = BR.pendientesDeCola(sdir); } catch { /* sin cola legible, sin tarjetas de la cola */ }
  try { return { board: buildBoard(raw, { now, writtenAt }), writtenAt, compartido: true, copiaHora: Number.isFinite(c.hora) ? c.hora : null, cola }; } catch (e) {
    return { board: null, problem: `la copia del tablero del sitio no se pudo leer (${e.message})`, compartido: true, cola };
  }
}

// La foto fija lleva la librería adentro; la página del proceso local la pide a su dirección, con el token.
const moduleUrl = (live) => (key) => `/modules/${encodeURIComponent(key)}?t=${live.token}`;
const importMap = (live = null) => PARTS.importMap(live ? moduleUrl(live) : null);

/**
 * La página entera. Con `live`, la del proceso local: pide su código y sus datos con el token. Sin él, la foto fija, que
 * lleva todo adentro. El enlace al sitio sale de acá, no de lo que llega después por la conexión.
 */
function page(data, { live = null } = {}) {
  const site = data && data.meta && data.meta.sitio;
  if (!live) return PARTS.renderPage({ data, site });
  return PARTS.renderPage({ source: 'local', token: live.token, site, urlOf: moduleUrl(live), script: `page.js?t=${live.token}` });
}

/**
 * Lo asignado a la persona de esta máquina, para «asignada a vos» en las historias de sus proyectos: la lista medida de
 * my-assigned.js (null si está apagada, no medida o es de más de un día) y la plataforma que el perfil elige hoy para los
 * pedidos de trabajo, con la que tiene que coincidir. Nada de esto viaja: las historias son de la máquina.
 */
function assignedInputs({ home, sdir, nowMs }) {
  try {
    const mine = require(path.join(__dirname, 'office', 'my-assigned.js')).readMine(sdir, { home, now: nowMs });
    if (!mine) return { mine: null, workPlatform: null };
    const c = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).choose('work-item.read');
    return { mine, workPlatform: c && c.ok ? c.value.connector : null };
  } catch { return { mine: null, workPlatform: null }; }
}

// Una clave de la configuración, con el mismo lector que el comando /org-site: sale 0 con el valor, 3 si no está y 2 si
// la configuración no se pudo leer.
function readConfigKey(key) {
  const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'), 'get', key], { input: '', encoding: 'utf8', timeout: 5000, windowsHide: true });
  return { code: r.status == null ? 2 : r.status, out: r.status === 0 ? r.stdout : (r.stderr || r.stdout || (r.error && r.error.message) || '') };
}
// La dirección del sitio de la organización.
const readSiteUrl = () => readConfigKey('site.url');
// El umbral de la sesión callada, en minutos (decisión 20).
const readQuietMinutes = () => readConfigKey('office.quiet_minutes');

// Las horas prometidas guardadas. Sin archivo, ninguna; un archivo roto o ilegible se dice en `problem`: tomarlo por
// vacío haría medir los atrasos contra la hora de ahora sin avisar.
function readPromises(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { promises: {} } : { promises: {}, problem: `las horas prometidas no se pudieron leer (${e.code || e.message})` };
  }
  try {
    const p = JSON.parse(text);
    if (p && typeof p === 'object' && !Array.isArray(p)) return { promises: p };
  } catch { /* abajo: lo mismo que un archivo que no es un objeto */ }
  return { promises: {}, problem: 'las horas prometidas no se pudieron leer (el archivo está roto): el atraso se mide desde ahora' };
}

// ¿Un carril o una nota posteriores toman la tarjeta de esta corrida terminada?
const replacesClosedRun = (x) => (x.kind === 'entering' || x.kind === 'stalled') && Number.isFinite(x.meanwhileAt) && Number.isFinite(x.closedAt) && x.meanwhileAt > x.closedAt;

// Las historias con tarjeta del estado real: las de cada fila de /wip y lo que quedó de una sesión cerrada esperando al
// dueño. Son las mismas que el kanban cruza con el tablero; lo demás que quedó a medio camino no tiene tarjeta, y su fila manda.
const storiesWithCard = (wip) => new Set([
  ...(wip.extra || []).map((x) => x && x.storyId),
  ...(wip.halfwayItems || []).filter((h) => h && h.awaits).map((h) => h.storyId),
].filter(Boolean).map(String));

// Los pedidos que nombra el tablero, salvo los de una fila cuya historia tiene corrida en esta máquina: esa manda. Se
// preguntan sólo ésos (la consulta de la oficina viva los recuerda un minuto). Lo que falla queda en `problems`.
async function askBoardPrs(board, wip, opts, problems, open = { prs: [] }) {
  const answers = new Map();
  const runs = storiesWithCard(wip);
  const seen = new Set();
  const asked = [];
  for (const f of (board && board.filas) || []) {
    if (f.historia && runs.has(f.historia)) continue;
    // el pedido que se recuerda para la fila se pregunta sólo si salió de la lectura de abiertos y todavía no se sabe que entró
    const p = f.pedido || f.recordado;
    if (!p) continue;
    const key = `${p.repo}#${p.numero}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // lo que entró se recuerda con las fichas que declara; sin ellas (recordado antes de T-941) se vuelve a leer
    if (!f.pedido && p.mergedAt && Array.isArray(p.declara)) { answers.set(key, { pr: { state: 'merged', mergedAt: p.mergedAt, declara: p.declara } }); continue; }
    if (!f.pedido && open.prs.some((x) => x.number === p.numero && String(x.repoName).toLowerCase() === String(p.repo).toLowerCase())) continue;
    asked.push({ root: `pedido:${key}`, repo: p.repo, numero: p.numero, identity: f.pedido ? identityOfRepo(p.repo, wip) : p.identity });
  }
  // los pedidos que nombra la fila (T-731): se pregunta el que no se sabe que entró y ya no está entre los abiertos
  for (const f of (board && board.filas) || []) {
    if (f.pedido || !f.nombrados) continue;
    for (const p of f.nombrados) {
      const key = `${p.repo}#${p.numero}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (p.mergedAt && Array.isArray(p.declara)) { answers.set(key, { pr: { state: 'merged', mergedAt: p.mergedAt, declara: p.declara } }); continue; }
      if (open.prs.some((x) => x.number === p.numero && String(x.repoName).toLowerCase() === String(p.repo).toLowerCase())) continue;
      asked.push({ root: `pedido:${key}`, repo: p.repo, numero: p.numero, identity: p.identity || identityOfRepo(p.repo, wip) });
    }
  }
  if (!asked.length) return answers;
  const replies = await (opts.queryPrs || readPrs)(asked);
  asked.forEach((q, i) => {
    const r = replies[i] || { error: 'sin respuesta' };
    answers.set(`${q.repo}#${q.numero}`, r);
    if (r.error) problems.push(`el pedido ${q.numero} de ${q.repo}: ${r.error}`);
  });
  return answers;
}

// Una lectura de pedidos de más de esto ya no dice qué sigue abierto: un pedido entra en minutos. Con una página viva se
// renueva cada 3 (office/server.js).
const OPEN_PRS_OLD_MS = 15 * 60000;
const PR_KIND_PREFIX = /^[a-z]+(?:\([^)]*\))?!?:\s*/i;
/**
 * Los pedidos abiertos de los repos del arnés, de la última lectura que dejó `stuck-pr-notice.js` en
 * `<estado>/stuck-prs-photo.json`; armar la foto no sale a la red por esto. Sólo cuentan como esperando entrar los que no son
 * borrador y están en la cola o con auto-completar. Devuelve `{ prs, note }`; `note` dice qué se midió o que no se pudo.
 */
function readOpenPrs(sdir, nowMs) {
  let photo;
  try { photo = JSON.parse(fs.readFileSync(path.join(sdir, 'stuck-prs-photo.json'), 'utf8')); } catch { photo = null; }
  const at = photo ? Date.parse(photo.at) : NaN;
  // qué repos sigue el arnés no cambia en 15 minutos: una lectura vieja no sirve para los pedidos, pero sí para eso
  const repos = photo && photo.lecturas ? Object.keys(photo.lecturas).map((repo) => repo.split('/').pop().toLowerCase()) : null;
  if (!photo || !photo.lecturas || !Number.isFinite(at) || nowMs - at > OPEN_PRS_OLD_MS) return { prs: [], measured: false, repos, note: 'Los pedidos no se midieron: no hay una lectura de los últimos 15 minutos.' };
  let own;
  try { own = JSON.parse(fs.readFileSync(path.join(sdir, 'own-prs.json'), 'utf8')); } catch { own = null; }
  if (own && !(nowMs - Date.parse(own.at) <= OPEN_PRS_OLD_MS)) own = null;
  const prs = new Map();
  const unread = [];
  const add = (lecturas, ajeno) => {
    for (const [repo, r] of Object.entries(lecturas || {})) {
      const repoName = repo.split('/').pop();
      if (!r || !r.ok || !Array.isArray(r.value)) { unread.push(repoName); continue; }
      for (const p of r.value) {
        if (!p || !Number.isInteger(p.number)) continue;
        const github = /^[^/]+\/[^/]+$/.test(repo);
        prs.set(`${repo}#${p.number}`.toLowerCase(), { ajeno, repo, repoName, number: p.number, mark: github ? '#' : '!', branch: p.sourceBranch || null, title: plain(String(p.title || '').replace(PR_KIND_PREFIX, '')) || 'Un pedido sin título', fullTitle: String(p.title || ''), inQueue: p.inQueue === true, conflict: p.mergeState === 'conflict' || p.mergeState === 'dirty', waiting: !p.draft && (p.inQueue === true || p.autoComplete === true) });
      }
    }
  };
  // la lista de los repos del arnés sigue sabiendo si un pedido está abierto; la columna muestra sólo los de la persona
  add(photo.lecturas, true);
  if (own) add(own.lecturas, false);
  const failed = own ? (own.fallos || []) : [];
  const whoNote = !own ? ' No muestro pedidos: no pude saber quién sos en esta máquina.' : failed.length ? ` No pude leer tus pedidos de ${failed.join(', ')}.` : '';
  const note = `Tus pedidos en la cola o con auto-completar, leídos a las ${hhmm(at)}.${unread.length ? ` No se pudo leer ${unread.join(', ')}.` : ''}${whoNote}`;
  return { prs: [...prs.values()], measured: true, note, repos };
}

/**
 * Los pedidos de la persona que entraron hoy, de la misma lectura (`own-prs.json`, `entraronHoy`): `[{ repo, repoName,
 * number, title, at }]`. Una lectura vieja sigue valiendo para lo que ya entró, si es de hoy; lo de otro día no sale.
 */
function readEnteredToday(sdir, nowMs) {
  let own;
  try { own = JSON.parse(fs.readFileSync(path.join(sdir, 'own-prs.json'), 'utf8')); } catch { return []; }
  const today = new Date(nowMs).toDateString();
  const isToday = (ms) => Number.isFinite(ms) && new Date(ms).toDateString() === today;
  if (!own || !own.entraronHoy || !isToday(Date.parse(own.at))) return [];
  const out = [];
  for (const [repo, list] of Object.entries(own.entraronHoy.lecturas || {})) {
    for (const p of Array.isArray(list) ? list : []) {
      const at = p ? Date.parse(p.at) : NaN;
      if (Number.isInteger(p.number) && isToday(at)) out.push({ repo, repoName: repo.split('/').pop(), number: p.number, title: plain(String(p.title || '').replace(PR_KIND_PREFIX, '')) || 'Un pedido sin título', at });
    }
  }
  return out;
}

// Un trabajo que quedó y nombra sus pedidos («#878», «!6008»): si todos entraron, entró, aunque su carpeta siga con otra cosa.
// «#» es de GitHub y «!» de Azure: el mismo número en otro repo es otro pedido. Lo que no se puede preguntar no dice que entró.
const NAMED_PR = /(?:^|[\s(])([#!])(\d{3,})\b/g;
async function askHalfwayPrs(wip, opts) {
  const plan = [];
  const asked = new Map();
  for (const h of wip.halfwayItems || []) {
    if (h.entered || !Array.isArray(h.folders) || !h.folders.length || typeof h.text !== 'string') continue;
    const remotes = h.folders.map((f) => remoteOfFolder(f)).filter((q) => q && q.kind);
    const named = [...h.text.matchAll(NAMED_PR)].map(([, sign, n]) => ({ sign, numero: Number(n), keys: [] }));
    if (!named.length) continue;
    for (const n of named) {
      for (const q of remotes) {
        if ((n.sign === '#') !== (q.kind === 'github')) continue;
        const key = `${q.name}#${n.numero}`;
        n.keys.push(key);
        if (!asked.has(key)) asked.set(key, { root: `pedido:${key}`, repo: q.name, numero: n.numero, identity: identityOf(q) });
      }
    }
    plan.push({ h, named });
  }
  if (!asked.size) return;
  const list = [...asked.values()];
  const replies = await (opts.queryPrs || readPrs)(list);
  const merged = new Set();
  list.forEach((q, i) => { const r = replies[i]; if (r && r.pr && r.pr.state === 'merged') merged.add(`${q.repo}#${q.numero}`); });
  for (const { h, named } of plan) if (named.every((n) => n.keys.some((k) => merged.has(k)))) h.entered = true;
}

// Los pedidos que nombra una nota: «#915», «!6116», «pedido 913» y el número que sigue a otro («#915 y 6116»). Un número
// suelto («la 8.182», «a las 1900») no es un pedido.
function prsNamedIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/([#!]|\bpedidos?\s+|\by\s+|,\s*)?(?<![\d.])(\d{3,})\b/gu)) {
    const before = (m[1] || '').trim();
    const continues = before === 'y' || before === ',';
    if (!before || (continues && !out.length) || out.some((n) => n.numero === Number(m[2]))) continue;
    out.push({ numero: Number(m[2]), sign: before === '#' || before === '!' ? before : null });
  }
  return out;
}

const WAITED_ENDED = new Set(['merged', 'closed']);
// Qué se dice de los pedidos de una espera, de los que terminaron. Lo que sigue abierto o no se sabe queda como espera.
function waitedPrsSaid(results) {
  const entered = results.filter((r) => r.state === 'merged').map((r) => r.numero);
  const closed = results.filter((r) => r.state === 'closed').map((r) => r.numero);
  if (!entered.length && !closed.length) return null;
  const list = (ns) => ns.map((n, i) => (i ? `el ${n}` : `El ${n}`)).join(' y ');
  const parts = [];
  if (entered.length) parts.push(`${list(entered)} ya ${entered.length === 1 ? 'entró' : 'entraron'}`);
  if (closed.length) parts.push(`${list(closed)} se ${closed.length === 1 ? 'cerró' : 'cerraron'} sin entrar`);
  return { text: parts.join(' · '), all: entered.length + closed.length === results.length };
}

/**
 * De las notas de espera que nombran pedidos, cuáles ya terminaron. Lo abierto sale de la lectura de pedidos; uno que ya no está
 * ahí se pregunta por número, una sola vez, al repo de la carpeta de la sesión y con el mismo lector de los demás pedidos. Una
 * ausencia no dice que entró. Un número sin marca puede ser de otro repo, así que tiene que haber entrado después de la nota, y
 * «se cerró» no se dice de él: un pedido cerrado no trae fecha. Sin una lectura de pedidos no se pregunta nada. El pedido de la
 * rama de la sesión (`opts.sessionPrs`, por sesión) cuenta si la nota no nombra ninguno, y sólo si entró después de anotarla.
 * Lo que entró antes de anotar la espera no la tira: esa espera es de otra cosa.
 */
async function askWaitingPrs(wip, open, opts, known) {
  const out = new Map();
  if (!open.measured) return out;
  const plan = [];
  const asked = new Map();
  const sessionPrs = opts.sessionPrs || {};
  (wip.rows || []).forEach((row, i) => {
    const x = (wip.extra && wip.extra[i]) || {};
    const d = (wip.details && wip.details[i]) || {};
    const named = x.waitingFor && d.sid != null ? prsNamedIn(x.waitingFor) : [];
    // la nota que nombra pedidos espera esos; la que no nombra ninguno, el de su rama
    const own = x.waitingFor && d.sid != null && !named.length ? sessionPrs[String(d.sid)] : null;
    if (own) {
      const n = { numero: own.numero, branch: true, open: open.prs.some((p) => p.number === own.numero && String(p.repoName).toLowerCase() === String(own.repo).toLowerCase()) };
      if (!n.open) {
        n.key = `${own.repo}#${own.numero}`;
        if (!known.has(n.key) && !asked.has(n.key)) asked.set(n.key, { root: `pedido:${n.key}`, repo: own.repo, numero: own.numero, identity: own.identity });
      }
      named.push(n);
    }
    if (!named.length) return;
    const q = x.cwd || x.runFolder ? remoteOfFolder(x.cwd || x.runFolder) : null;
    for (const n of named) {
      if (n.branch) continue;
      n.open = open.prs.some((p) => p.number === n.numero && (!n.sign || p.mark === n.sign));
      if (n.open || !q || !q.kind || (n.sign && (n.sign === '#') !== (q.kind === 'github'))) continue;
      n.key = `${q.name}#${n.numero}`;
      if (!known.has(n.key) && !asked.has(n.key)) asked.set(n.key, { root: `pedido:${n.key}`, repo: q.name, numero: n.numero, identity: identityOf(q) });
    }
    plan.push({ sid: String(d.sid), named, since: x.waitingSince });
  });
  const list = [...asked.values()];
  if (list.length) {
    const replies = await (opts.queryPrs || readPrs)(list);
    list.forEach((q, i) => {
      const pr = replies[i] && replies[i].pr;
      if (pr && WAITED_ENDED.has(pr.state)) known.set(`${q.repo}#${q.numero}`, { state: pr.state, mergedAt: Date.parse(pr.mergedAt) });
    });
  }
  for (const { sid, named, since } of plan) {
    const results = named.map((n) => {
      const a = n.key ? known.get(n.key) : null;
      if (!a) return { numero: n.numero, state: null };
      const after = a.state === 'merged' && Number.isFinite(since) && a.mergedAt > since;
      if (n.sign) return { numero: n.numero, state: a.state === 'merged' && Number.isFinite(since) && !after ? null : a.state };
      return { numero: n.numero, state: after ? 'merged' : null };
    });
    const said = waitedPrsSaid(results);
    if (said) out.set(sid, said);
  }
  return out;
}

// La rama de una carpeta, recordada un minuto por la oficina viva; '' si no se puede saber.
const BRANCH_KEEP_MS = 60000;
function branchOfFolder(dir, remembered, nowMs) {
  const seen = remembered.branches.get(dir);
  if (seen && nowMs - seen.at < BRANCH_KEEP_MS) return seen.branch;
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 2000, windowsHide: true });
  const branch = r.status === 0 ? r.stdout.trim() : '';
  remembered.branches.set(dir, { at: nowMs, branch });
  return branch;
}

// Las sesiones cuyo pedido hay que recordar: las que nombra una fila abierta y las que anotaron una espera. La carpeta es la de su
// ejecución, si tiene: una sesión puede estar parada en otro checkout. Una sesión quieta sin trabajo anotado también cuenta:
// es la que dejó su pedido en la cola y espera.
function sessionsForPrs(wip, board, remoteOf, remembered, nowMs, liveSessions = new Map()) {
  const named = new Set(((board && board.filas) || []).filter((f) => f.estado !== 'hecho' && f.quien).map((f) => firstWord(f.quien)));
  const out = [];
  (wip.rows || []).forEach((row, i) => {
    const x = (wip.extra && wip.extra[i]) || {};
    const d = (wip.details && wip.details[i]) || {};
    const cwd = x.runFolder || x.cwd;
    if (!cwd || d.sid == null || !(x.waitingFor || named.has(firstWord(row.session)))) return;
    const q = remoteOf(cwd);
    if (q && q.kind) out.push({ nombre: row.session, sid: String(d.sid), repo: q.name, identity: identityOf(q), branch: branchOfFolder(cwd, remembered, nowMs) });
  });
  (wip.free || []).forEach((name, i) => {
    const sid = (wip.freeSids || [])[i];
    const s = sid != null ? liveSessions.get(sid) || liveSessions.get(String(sid)) : null;
    if (!s || !s.cwd || !named.has(firstWord(name))) return;
    const q = remoteOf(s.cwd);
    if (q && q.kind) out.push({ nombre: name, sid: String(sid), repo: q.name, identity: identityOf(q), branch: branchOfFolder(s.cwd, remembered, nowMs) });
  });
  return out;
}

// Los caracteres que parten o ensucian un renglón del registro: los de control y los separadores de línea.
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]+', 'g');

// El renglón del registro de la oficina para las tarjetas que no salen (`kanban.ocultas`), o null: sólo cuando la lista
// cambió desde la última foto (`seen` es la memoria del proceso), para no repetirlo en cada refresco; una lista vacía no
// dice nada.
function hiddenCardsLine(ocultas, seen) {
  const list = ocultas || [];
  const key = JSON.stringify(list);
  if (seen.hiddenCards === key) return null;
  seen.hiddenCards = key;
  // el nombre lo pone una persona: en un renglón del registro, sin caracteres de control que lo partan
  const said = (v) => String(v == null ? '' : v).replace(CONTROL_CHARS, ' ').trim();
  return list.length ? list.map((o) => `no muestro la tarjeta de ${said(o.quien)}: ${said(o.motivo)}`).join(' · ') : null;
}

// Las sesiones de un repo que el arnés no sigue, de los que lee la lista de pedidos. Si no se sabe de qué repo es, cuenta.
function otherProjectsOf(wip, open, remoteOf) {
  const out = new Set();
  if (!open.repos) return out;
  (wip.rows || []).forEach((row, i) => {
    const x = (wip.extra && wip.extra[i]) || {};
    const d = (wip.details && wip.details[i]) || {};
    const q = d.sid != null && (x.cwd || x.runFolder) ? remoteOf(x.cwd || x.runFolder) : null;
    if (q && q.kind && q.name && !open.repos.includes(String(q.name).toLowerCase())) out.add(String(d.sid));
  });
  return out;
}

// Un número de tokens en llano: «762 mil», «95,6 millones».
function tokensTxt(n) {
  if (n < 1000) return String(n);
  if (n < 999500) return `${Math.round(n / 1000)} mil`;
  const m = n / 1e6;
  if (m < 1.05) return '1 millón';
  const said = m < 100 ? m.toFixed(1).replace('.', ',').replace(/,0$/, '') : String(Math.round(m)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `${said} millones`;
}

// El modelo con su nombre corto, el mismo de Ejecuciones (lib/model-nickname.js): `claude-opus-5-5` es «Opus 5.5», y el
// sufijo entre corchetes va en palabras (`[1m]`, «(1M)»). Uno que no se conoce va tal como viene; sin modelo, «sin dato».
const NO_DATA = 'sin dato';
function modelWords(id) {
  if (typeof id !== 'string' || !id) return NO_DATA;
  return require('../lib/model-nickname.js').modelNickname(id);
}
// El esfuerzo con la palabra del selector de /model; uno que no se conoce va tal como viene.
const EFFORT_WORDS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
const effortWords = (e) => (typeof e === 'string' && e ? EFFORT_WORDS[e] || e : NO_DATA);

// Lo que dice la tarjeta de los tokens de una sesión. Su modelo y su esfuerzo van en campos que no se enumeran: no salen
// en `tokens` (ni al sitio por ahí); la foto los pasa a cada sesión, que es lo que la página lee.
function tokensCard(t) {
  // el nombre completo va aparte: la página lo pone al pasar el mouse sobre el corto
  const how = { modelo: { value: modelWords(t && t.modelo) }, modeloCompleto: { value: (t && typeof t.modelo === 'string' && t.modelo) || null }, esfuerzo: { value: effortWords(t && t.esfuerzo) } };
  if (!t || t.noMedido) return Object.defineProperties({ noMedido: true }, how);
  const contexto = t.limite ? `${tokensTxt(t.contexto)} de ${tokensTxt(t.limite)} · ${Math.round((t.contexto / t.limite) * 100)} %` : `${tokensTxt(t.contexto)} · porcentaje no medido`;
  return Object.defineProperties({ contexto, consumidos: `Read ${tokensTxt(t.lectura)} · Write ${tokensTxt(t.escritura)} · Cache Read ${tokensTxt(t.cache)}`, agentes: t.agentes }, how);
}

// El ajuste de compactación de cada modelo, de la configuración de esta máquina. Sin él, cuenta la ventana del modelo.
function readModelSettings(home) {
  try { const s = JSON.parse(fs.readFileSync(path.join(claudeDir(home), 'settings.json'), 'utf8')); return s && s.modelSettings; } catch { return null; }
}

// Los tokens de cada persona de la oficina, por nombre. Quedan al nivel de arriba de la foto, como los sobres: la lista de
// lo que viaja al sitio no los trae. Lo que ya se contó no se vuelve a leer (`counts`).
function readTokens(wip, states, counts, { home, nowMs, projectsDir, codexHome, cxNames }) {
  const dir = projectsDir || path.join(claudeDir(home), 'projects');
  const modelSettings = readModelSettings(home);
  const out = {};
  for (const p of peopleOf(wip)) {
    const file = transcriptOf(dir, p.sid, p.cwd);
    if (file && !out[p.name]) out[p.name] = tokensCard(readSessionTokens(file, counts, { modelSettings }));
  }
  for (const f of states) {
    if (f.tool !== 'codex') continue;
    // el mismo nombre con que sale su tarjeta
    const name = f.name || cxNames.get(f.session) || String(f.session).slice(0, 8);
    if (out[name]) continue;
    const file = codexTranscript(codexHome || path.join(home, '.codex'), f.session, { now: nowMs });
    if (file) out[name] = tokensCard(readSessionTokens(file, counts, {}));
  }
  return out;
}

// A quién preguntarle por un pedido: el repo de una corrida de esta máquina, por su origin, o el que declara el equipo.
function identityOfRepo(name, wip) {
  const wanted = name.toLowerCase();
  const local = (wip.wanted || []).find((q) => q.kind && String(q.name).toLowerCase() === wanted);
  if (local) return identityOf(local);
  // `wanted` sólo trae las corridas cerradas: una abierta se reconoce por el origin de su carpeta
  for (const root of wip.runRepos || []) {
    const q = remoteOfFolder(root);
    if (q && q.kind && String(q.name).toLowerCase() === wanted) return identityOf(q);
  }
  return require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).identityByName(name);
}

// El archivo de la conversación de una sesión de Claude: en la carpeta de su arranque, o en la de un proyecto en el que arrancó
// antes de cambiar de carpeta (`cwd` es la de ahora, y la conversación no se muda). null si no está.
function transcriptOf(dir, sid, cwd) {
  if (!SAFE_SID.test(String(sid))) return null;
  const name = `${sid}.jsonl`;
  if (typeof cwd === 'string' && cwd) {
    const guess = path.join(dir, cwd.replace(/[^A-Za-z0-9-]/g, '-'), name);
    if (fs.existsSync(guess)) return guess;
  }
  let folders;
  try { folders = fs.readdirSync(dir); } catch { return null; }
  for (const f of folders) {
    const file = path.join(dir, f, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/**
 * Los hilos de Codex que no son sesiones de una persona: los que lanzó un guion (`exec`) y los subagentes, de la base más
 * nueva, en sólo lectura. Sin Codex, ninguno. Si la base no se puede leer no se sabe: no se oculta nada y se dice una vez.
 */
function codexAgentThreads(codexHome, problems) {
  const unknown = () => { problems.push('No pude leer la lista de sesiones de Codex: alguna de estas personas puede ser un agente.'); return new Set(); };
  let bases;
  try { bases = fs.readdirSync(codexHome).filter((f) => /^state_\d+\.sqlite$/.test(f)); } catch (e) { return e.code === 'ENOENT' ? new Set() : unknown(); }
  const newest = bases.sort((a, b) => Number(/\d+/.exec(a)[0]) - Number(/\d+/.exec(b)[0])).pop();
  if (!newest) return new Set();
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(codexHome, newest), { readOnly: true });
    // Codex toma su base unos instantes mientras escribe: se espera hasta un segundo antes de decir que no se pudo leer
    db.exec('PRAGMA busy_timeout = 1000');
    const cols = new Set(db.prepare('PRAGMA table_info(threads)').all().map((c) => c.name));
    const where = [cols.has('source') ? "source = 'exec'" : null, cols.has('thread_source') ? "thread_source = 'subagent'" : null].filter(Boolean);
    if (!where.length) return unknown();
    return new Set(db.prepare(`SELECT id FROM threads WHERE ${where.join(' OR ')}`).all().map((r) => String(r.id)));
  } catch { return unknown(); } finally { try { if (db) db.close(); } catch { /* ya cerrada */ } }
}

// Los agentes que corren ahora en cada sesión con persona en la oficina: `sesión → { codex, claude }`. Los de Codex, bajo su
// proceso; una sesión de Codex no da el suyo y no se cuentan.
function countRunningAgents(wip, sessions, processes, { dir, nowMs }) {
  const out = new Map();
  for (const p of peopleOf(wip)) {
    const session = sessions.get(p.sid);
    const codex = (session && session.alive && codexAgentsUnder(session.pid, processes)) || 0;
    const file = transcriptOf(dir, p.sid, p.cwd);
    const claude = file ? claudeAgentsActive(file, nowMs) : 0;
    if (codex || claude) out.set(p.sid, { codex, claude });
  }
  return out;
}

// Cuándo se escribió por última vez la conversación de cada sesión de /wip, por sesión: sólo la fecha del archivo.
function readLastWrites(wip, { home, projectsDir }) {
  const out = new Map();
  const dir = projectsDir || path.join(claudeDir(home), 'projects');
  (wip.details || []).forEach((d, i) => {
    if (!d || d.sid == null) return;
    const file = transcriptOf(dir, d.sid, ((wip.extra && wip.extra[i]) || {}).cwd);
    if (!file) return;
    try { out.set(String(d.sid), fs.statSync(file).mtimeMs); } catch { /* se fue: no se sabe */ }
  });
  return out;
}

// Lo que dice la conversación de las sesiones sin corrida abierta, por sesión; de las que tienen una, sólo cuántas tareas de
// fondo esperan, en `backgroundTasks`. Nada de esto se guarda en disco.
function readTranscripts(wip, states, { home, nowMs, projectsDir, codexHome, backgroundTasks = null }, problems) {
  const out = new Map();
  const dir = projectsDir || path.join(claudeDir(home), 'projects');
  const say = (sid, file, name) => {
    const r = file ? readTranscript(file, { now: nowMs }) : { encargo: null, haciendoAhora: null, ultimaAccion: null, lastWriteMs: null, problem: null };
    out.set(String(sid), r);
    if (r.problem) problems.push(`la conversación de ${name}: ${r.problem}`);
  };
  (wip.rows || []).forEach((row, i) => {
    const x = (wip.extra && wip.extra[i]) || {};
    const d = (wip.details && wip.details[i]) || {};
    if (d.sid == null) return;
    // una corrida terminada tapada por un carril ya no es la tarjeta: la sesión dice lo suyo como una sin corrida
    if (NO_RUN_KINDS.has(x.kind) || (replacesClosedRun(x) && !x.mark)) { say(d.sid, transcriptOf(dir, d.sid, x.cwd), row.session); return; }
    // con una corrida abierta, de la conversación sólo se toman las tareas de fondo que esperan: lo demás lo dice la corrida
    const file = backgroundTasks ? transcriptOf(dir, d.sid, x.cwd) : null;
    if (file) backgroundTasks.set(String(d.sid), readTranscript(file, { now: nowMs }).fondoPendiente);
  });
  for (const f of states) {
    if (f.tool === 'codex' && !f.step && !out.has(String(f.session))) say(f.session, codexTranscript(codexHome || path.join(home, '.codex'), f.session, { now: nowMs }), f.name || String(f.session).slice(0, 8));
  }
  return out;
}

// Lo que se dice de una sesión sin corrida abierta, de su conversación: su oración es lo que está haciendo. El título no sale
// de acá: el encargo son las instrucciones de quien la abrió, y su último mensaje ya es lo que hace. Sin nada legible, desde
// cuándo no hay novedades. Lo que ella misma anotó (`annotated`) le gana a lo que se deduce de su último mensaje.
function saySession(a, said, fallbackAt, annotated = false) {
  if (said.encargo) a.encargo = said.encargo;
  if (said.ultimaAccion) a.ultimaAccion = said.ultimaAccion;
  if (annotated) return;
  if (said.haciendoAhora) a.haciendoAhora = said.haciendoAhora;
  if (said.haciendoAhora) { a.haciendo = said.haciendoAhora; return; }
  const at = [said.lastWriteMs, fallbackAt].find(Number.isFinite);
  a.haciendo = at === undefined ? 'Sin novedades.' : `Sin novedades desde las ${hhmm(at)}`;
}

// Los sobres: lo que vive sólo en el proceso de la oficina abierta. La foto fija y `--json` no lo crean, así que ni los
// sobres ni la conversación pueden salir de esa oficina. De cada conversación se recuerda hasta dónde se leyó: si no
// creció, no se lee nada. El texto nunca entra en la foto: se pide al tocar a una persona (`conversationOf`).
const ENVELOPE_WINDOW_MS = 60 * 1000;
const createEnvelopes = () => ({ offsets: new Map(), files: new Map(), recent: new Map(), coordinator: null, tokens: new Map(), prsEnded: new Map(), remotes: new Map(), branches: new Map() });

// Las personas de la oficina que tienen una sesión: las que trabajan y las libres.
function peopleOf(wip) {
  const people = [];
  (wip.rows || []).forEach((row, i) => {
    const d = (wip.details && wip.details[i]) || {};
    if (d.sid != null) people.push({ name: row.session, sid: String(d.sid), cwd: ((wip.extra && wip.extra[i]) || {}).cwd });
  });
  (wip.free || []).forEach((name, i) => { const sid = (wip.freeSids || [])[i]; if (sid != null) people.push({ name, sid: String(sid) }); });
  return people;
}

function readEnvelopes(env, wip, { home, nowMs, projectsDir, sessions }) {
  const dir = projectsDir || path.join(claudeDir(home), 'projects');
  const people = peopleOf(wip);
  env.files.clear();
  for (const p of people) {
    const file = transcriptOf(dir, p.sid, p.cwd);
    if (!file) continue;
    const session = sessions && sessions.get(p.sid);
    if (!env.files.has(p.name)) env.files.set(p.name, { file, sid: p.sid, background: Boolean(session) && session.kind === 'bg' });
    let offset = env.offsets.get(file);
    if (offset === undefined) {
      // la primera vez, desde poco antes del final: lo viejo no vuela
      try { offset = Math.max(0, fs.statSync(file).size - TAIL_BYTES); } catch { continue; }
    }
    const got = peerMessagesSince(file, offset);
    env.offsets.set(file, got.offset);
    for (const m of got.items) if (!env.recent.has(m.id)) env.recent.set(m.id, { id: m.id, de: m.de, a: p.name, at: m.at });
  }
  for (const [id, m] of env.recent) if (!Number.isFinite(m.at) || nowMs - m.at > ENVELOPE_WINDOW_MS) env.recent.delete(id);
  return [...env.recent.values()].sort((p, q) => p.at - q.at);
}

// Los estados en que su pantalla espera un cuadro de la persona (`ASKS_OWNER`) y en que está trabajando: un mensaje de la
// oficina entra recién cuando contesta el cuadro o cuando termina el paso.
const WORKING = ['trabajando', 'prueba'];

/**
 * A quién se le puede escribir desde la oficina, sólo en la oficina viva: a cada persona le pone `recibe` (`si`, `sin-vigilante`,
 * `codex`, `apagado` o `espera-cierre`) y deja en `env.recipients` su sesión y su estado, para el proceso. La lista cerrada de
 * lo que viaja al sitio (`office/fields.js`) no lo lleva.
 */
function markRecipients(data, env, states, sdir, { isAlive, startOf, cxNames = new Map() } = {}) {
  const om = require(path.join(ROOT, 'scripts', 'lib', 'office-messages.js'));
  const off = process.env.TYCON_OFFICE_MESSAGES === '0';
  // con el mismo nombre que le pone la oficina a una sesión de Codex sin nombre en su archivo
  const codex = new Set(states.filter((s) => s.tool === 'codex' && (s.name || s.session)).map((s) => s.name || cxNames.get(s.session) || String(s.session).slice(0, 8)));
  env.recipients = new Map();
  // quien espera al dueño en texto: sólo a ésa le llega una respuesta de la página de lo que te necesita
  const waitsOwner = new Set((((data.meta || {}).teNecesita) || []).filter((i) => i.clase === 'espera').map((i) => i.quien));
  // dos sesiones con el mismo nombre comparten la entrada: a ninguna le llega una respuesta de esa página
  const names = (data.agents || []).map((a) => a && a.nombre).filter(Boolean);
  const repeated = new Set(names.filter((n, i) => names.indexOf(n) !== i));
  for (const a of data.agents || []) {
    if (!a || !a.nombre) continue;
    const e = env.files.get(a.nombre);
    let recibe;
    if (off) recibe = 'apagado';
    else if (codex.has(a.nombre)) recibe = 'codex';
    else if (!e) continue;
    else {
      const w = om.watcherState(sdir, e.sid, { ...(isAlive ? { isAlive } : {}), ...(startOf ? { startOf } : {}) });
      recibe = w.alive ? 'si' : (Number.isFinite(w.deliveredAt) ? 'espera-cierre' : 'sin-vigilante');
    }
    a.recibe = recibe;
    env.recipients.set(a.nombre, { sid: e ? e.sid : null, recibe, estado: a.estado, ocupada: WORKING.includes(a.estado), cuadro: ASKS_OWNER.has(a.estado), esperaDueno: waitsOwner.has(a.nombre) && !repeated.has(a.nombre), ...(repeated.has(a.nombre) ? { repetido: true } : {}) });
  }
}

/** Los últimos mensajes de una persona que está en la oficina, a pedido; null si no está. Nada de esto se guarda. */
function conversationOf(env, name, { lastActivityOf = (n) => closedSessionLastAt(os.homedir(), n) } = {}) {
  const e = env.files.get(name);
  if (!e) return null;
  const c = env.coordinator;
  // la designada puede no tener nombre (una sesión de VS Code nombrada por click): sigue siendo la coordinadora, y su
  // ventana no dice que no hay. Se la llama por su cargo, como la nombran las sesiones; nunca por su identificador
  const said = readConversation(e.file, { coordinator: c && (c.name || 'Coordinadora'), isCoordinator: Boolean(c) && e.sid === c.sid, background: e.background });
  return said && said.conSesiones ? markClosedSessions(said, env, { lastActivityOf }) : said;
}

/**
 * «Con las sesiones» de la coordinadora: primero las vivas (las mismas que tienen escritorio), después las cerradas,
 * cada grupo con la que habló último primero. A una cerrada se le pone la hora de su última actividad, o null si no se
 * encuentra su conversación: la hora en que se cerró no está escrita en ningún lado.
 */
function markClosedSessions(said, env, { lastActivityOf }) {
  const live = said.conSesiones.filter((s) => env.files.has(s.sesion));
  const closed = said.conSesiones.filter((s) => !env.files.has(s.sesion)).map((s) => ({ ...s, cerrada: true, ultimaActividad: lastActivityOf(s.sesion) }));
  return { ...said, conSesiones: [...live, ...closed] };
}

// La hora del último renglón de la conversación de una sesión ya cerrada, buscada por su nombre en el estado de las
// sesiones de fondo (la más reciente con ese nombre); null si no se encuentra.
function closedSessionLastAt(home, name) {
  const dir = path.join(claudeDir(home), 'jobs');
  let best = null;
  let ids = [];
  try { ids = fs.readdirSync(dir); } catch { return null; }
  for (const id of ids) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, id, 'state.json'), 'utf8')); } catch { continue; }
    if (!s || s.name !== name || typeof s.linkScanPath !== 'string') continue;
    if (!best || String(s.updatedAt) > String(best.updatedAt)) best = s;
  }
  if (!best) return null;
  let tail;
  try {
    const fd = fs.openSync(best.linkScanPath, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      tail = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  for (const line of tail.split('\n').reverse()) {
    const m = /"timestamp":"([^"]+)"/.exec(line);
    const at = m ? Date.parse(m[1]) : NaN;
    if (Number.isFinite(at)) return at;
  }
  return null;
}

/** Mueve el tablero con los hechos de la foto. La foto sale igual si falla: el motivo va una vez a lo que no se pudo leer. */
function syncBoardFromPhoto(sdir, facts, complete, problems, { now, home, sync = boardTool.sync, photo = sync === boardTool.sync ? boardTool.photo : null } = {}) {
  // con el tablero en el sitio, los hechos van al sitio en el mismo proceso, sin esperar y sin cola (historia 8.341,
  // AC 21): la foto no se traba; un fallo sale en la foto siguiente
  if (sync === boardTool.sync) {
    const BR = require(path.join(__dirname, 'office', 'board-remote.js'));
    let compartida;
    try { compartida = BR.sharedMode(sdir); } catch (e) { problems.push(`el tablero no se movió solo: ${e.message}`); return null; }
    if (compartida) {
      if (lastSiteSyncProblem) { problems.push(lastSiteSyncProblem); lastSiteSyncProblem = null; }
      const c = BR.leerCopia(sdir) || {};
      if (facts && facts.length && c.site) {
        BR.sync(sdir, c.site, facts).then((r) => { if (!r.ok) lastSiteSyncProblem = `los hechos no llegaron al sitio: ${r.motivo}`; }, (e) => { lastSiteSyncProblem = `los hechos no llegaron al sitio: ${e.message}`; });
      }
      return null;
    }
  }
  try {
    const r = sync(sdir, facts, { complete, now, home });
    if (r && r.aviso) problems.push(r.aviso);
    // con la clave aprobada y el tablero que no llega al sitio, el hijo lo dice en sus líneas: la oficina también
    const caida = r && Array.isArray(r.lines) ? require(path.join(__dirname, 'office', 'board-remote.js')).caidaDe(r.lines) : null;
    if (caida) problems.push(caida);
    // la foto del día de cuántas quedan, también en un día sin cambios en el tablero
    const p = photo ? photo(sdir, { now }) : null;
    if (p && p.aviso && !problems.includes(p.aviso)) problems.push(p.aviso);
    return r;
  } catch (e) {
    problems.push(`el tablero no se movió solo: ${e.message}`);
    return null;
  }
}

// lo que pasó con los hechos mandados al sitio en la foto anterior: se dice en la siguiente
let lastSiteSyncProblem = null;

// El proceso de la oficina de esta máquina está vivo: es él quien mueve el tablero.
function officeProcessAlive(sdir) {
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
    return Number.isInteger(pid) && isAlive(pid);
  } catch { return false; }
}

// La carga de la máquina para los racks de la oficina. La memoria es la que decide los turnos pesados (`freeMemory()` de
// heavy-turn.js), con un tope propio: la foto no espera los 5 s del turno pesado.
const MEMORY_TIMEOUT_MS = 1000;
// un aviso del tope que llega más tarde que esto encontró al hilo ocupado: la respuesta pudo llegar y no haberse leído
const MEMORY_LATE_MS = 100;
// el procesador se mide entre dos lecturas: la anterior de este proceso, si es reciente, o dos separadas por CPU_GAP_MS
const CPU_GAP_MS = 250;
const CPU_PREVIOUS_MAX_MS = 10000;
let lastCpuRead = null;

/**
 * El comando que mide la memoria libre en macOS, con el tope de la oficina. Corre sin shell y sin frenar al proceso vivo de
 * la oficina mientras espera; devuelve lo que imprimió. El tope cuenta sólo el tiempo en que el hilo pudo leer la respuesta:
 * si su aviso llega tarde porque el hilo estuvo ocupado armando la foto, da otra vuelta en vez de cortar al comando, que ya
 * pudo haber contestado.
 */
function memoryCommand(exec = require('child_process').execFile, { now = Date.now, later = setTimeout, cancel = clearTimeout } = {}) {
  return () => new Promise((resolve, reject) => {
    let timer = null;
    let child = null;
    let done = false;
    const settle = (fn, value) => { if (done) return; done = true; cancel(timer); fn(value); };
    const arm = () => {
      const due = now() + MEMORY_TIMEOUT_MS;
      timer = later(() => {
        if (done) return;
        if (now() - due > MEMORY_LATE_MS) { arm(); return; }
        settle(reject, Object.assign(new Error(`memory_pressure pasó su tope de ${MEMORY_TIMEOUT_MS} ms`), { code: 'ETIMEDOUT' }));
        try { if (child) child.kill(); } catch { /* ya terminó */ }
      }, MEMORY_TIMEOUT_MS);
    };
    arm();
    child = exec('memory_pressure', ['-Q'], { encoding: 'utf8', windowsHide: true }, (err, stdout) => {
      if (err) settle(reject, err);
      else settle(resolve, String(stdout));
    });
  });
}

/** El tiempo de todos los procesadores juntos: cuánto estuvieron ocupados y cuánto pasó. */
function cpuTimes(cpus) {
  let busy = 0;
  let total = 0;
  for (const c of cpus) {
    const t = (c && c.times) || {};
    const all = Object.values(t).reduce((s, v) => s + (Number(v) || 0), 0);
    total += all;
    busy += all - (Number(t.idle) || 0);
  }
  return { busy, total };
}

/**
 * La memoria y el procesador en uso, en porcentajes enteros: `{ memoria, procesador }`. La medida que no se pudo leer no
 * va: nunca se inventa ni se repite una vieja. Los lectores se pasan en las pruebas; `previous` es la lectura anterior del
 * procesador (`{ at, times }`, o null para no usar ninguna).
 */
async function machineLoad({ platform = process.platform, run, readFile, readCpus = os.cpus, freemem = os.freemem, totalmem = os.totalmem, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, previous } = {}) {
  const out = {};
  try {
    let free = null;
    // en Windows `freeMemory()` no mide, y cambiarla cambiaría cuándo esa máquina recibe el segundo turno pesado
    if (platform === 'win32') { const total = totalmem(); free = total > 0 ? (freemem() / total) * 100 : null; }
    else {
      // el comando corre antes y sin esperar: `freeMemory()` lee su texto como si lo hubiera corrido ella
      const text = platform === 'darwin' ? await (run || memoryCommand())() : null;
      free = require('./heavy-turn.js').freeMemory({ platform, run: () => text, readFile }).pct;
    }
    const used = Number.isFinite(free) ? Math.round(100 - free) : null;
    if (used !== null && used >= 0 && used <= 100) out.memoria = used;
  } catch { /* sin medida de memoria: no va */ }
  try {
    const prev = previous === undefined ? lastCpuRead : previous;
    const age = prev ? now() - prev.at : Infinity;
    // una lectura «del futuro» (el reloj se atrasó después de leerla) no vale: si no, se esperaría el tamaño del salto
    let first = age >= 0 && age < CPU_PREVIOUS_MAX_MS ? prev.times : null;
    if (!first) { first = cpuTimes(readCpus()); await wait(CPU_GAP_MS); }
    // una lectura muy reciente se usa, pero el reloj del sistema tiene que llegar a avanzar
    else if (age < CPU_GAP_MS) await wait(CPU_GAP_MS - age);
    const second = cpuTimes(readCpus());
    if (previous === undefined) lastCpuRead = { at: now(), times: second };
    const total = second.total - first.total;
    const used = total > 0 ? Math.round(((second.busy - first.busy) / total) * 100) : null;
    if (used !== null && used >= 0 && used <= 100) out.procesador = used;
  } catch { /* sin medida del procesador: no va */ }
  return out;
}

/**
 * La versión del arnés de la máquina (`AAAA.MM.DD.N`), del estado del mecanismo de instalación, o null si no se sabe
 * (sin estado, ilegible o sin número con esa forma al principio). Viaja en la foto: con el tablero en el sitio, `board.js check`
 * nombra las máquinas con un arnés de antes del modo compartido (T-718).
 */
function harnessVersion(home) {
  try {
    const r = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js')).read(home);
    const v = r && r.state && r.state.version && typeof r.state.version === 'object' ? r.state.version.number : null;
    // el número puede venir con lo que sigue («2026.10.27.3 · capa 1a2b3c4»): viaja sólo el número
    const m = typeof v === 'string' ? /^(\d{4}\.\d{2}\.\d{2}\.\d{1,4})(?=$|\s)/.exec(v) : null;
    return m ? m[1] : null;
  } catch { return null; }
}

/**
 * Quién corre una ejecución grande y cuántas suites, para la etiqueta de los racks: `[{ sesion, suites }]`, de la más vieja
 * a la más nueva (`holders()` de heavy-turn.js), o null sin turno tomado. Lo que no se sabe (una sesión sin nombre, un
 * `what` sin la cuenta) no va; un lugar del turno que no se puede leer va a `problems`, una sola vez: /wip lee los mismos
 * lugares y ya pudo haberlo anotado ahí.
 */
function heavyTurns(sdir, nowMs, problems) {
  let turns;
  const mine = [];
  try {
    const HT = require('./heavy-turn.js');
    turns = HT.holders({ state: sdir, now: nowMs, problems: mine }).map((t) => {
      const e = {};
      const name = typeof t.session === 'string' ? t.session.trim() : '';
      if (name) e.sesion = name;
      // el lugar guardado para el paso siguiente (T-1123) no corre suites todavía
      const suites = t.hold ? null : HT.suitesOf(t);
      if (Number.isInteger(suites) && suites >= 0) e.suites = suites;
      return e;
    });
  } catch (e) {
    mine.push(`el turno de tarea pesada no se pudo leer (${e.code || e.message})`);
    turns = [];
  }
  for (const p of mine) if (!problems.includes(p)) problems.push(p);
  return turns.length ? turns : null;
}

/**
 * Lee todo lo de esta máquina y arma los datos; guarda las promesas al día. `arbol` y `validarAprobacion` van a la
 * lectura de las firmas ya aprobadas (`aprobadasSinRepetir`); se pasan en las pruebas.
 */
async function collect(opts = {}) {
  const home = opts.home || os.homedir();
  const sdir = opts.stateDir || stateDir(home);
  // los pedidos, con la lectura guardada de la máquina (work-in-progress.js `readPrs`, T-600) de esta casa
  if (!opts.queryPrs) opts = { ...opts, queryPrs: (qs) => readPrs(qs, { cacheFile: path.join(sdir, 'office', 'pr-reads.json') }) };
  const nowMs = opts.now ? Date.parse(opts.now) : Date.now();
  // la carga de la máquina se mide mientras se arma el resto; `machine: false` no la mide (quien sólo lee las firmas)
  const load = opts.machine === false ? null : machineLoad(opts.machine).catch(() => ({}));
  // /wip trae la foto que ya armó (`opts.wip`), para no preguntar dos veces por los mismos pedidos
  const wip = opts.wip || await wipNow(opts);
  const problems = [];
  let signatures = [];
  try {
    const open = signatureList.abiertos(home, { arnes: opts.arnes, env: opts.env, ahora: nowMs });
    problems.push(...open.problemas);
    const names = sessionsBySid(opts.sessionsDir || path.join(claudeDir(home), 'sessions'), [], null);
    signatures = open.filas.map((f) => (f.destino && names.get(f.destino) ? { ...f, nombre: names.get(f.destino).name } : f));
    // las ya aprobadas que esperan que su sesión las repita: el mismo chequeo que owner-next. Lo que no se pudo leer queda
    // pendiente, con su motivo en los avisos
    try {
      const ya = signatureList.aprobadasSinRepetir({ casa: home, filas: open.filas, ahora: nowMs, ...(opts.arbol !== undefined ? { arbol: opts.arbol } : {}), ...(opts.validarAprobacion ? { validar: opts.validarAprobacion } : {}) });
      problems.push(...ya.problemas);
      if (ya.ids.size) signatures = signatures.map((f) => (ya.ids.has(f.id) ? { ...f, aprobada: true } : f));
    } catch (e) { problems.push(`no se pudo saber qué firmas ya están aprobadas: ${e.message}`); }
    // las desviadas a la coordinadora, dentro del plazo y con ella viva: las firma ella
    const suyas = require(path.join(ROOT, 'scripts', 'lib', 'who-signs.js')).delegacion.desvio().deLaCoordinadora({ casa: home, filas: open.filas, ahora: nowMs, arnes: opts.arnes, env: opts.env });
    if (suyas.size) signatures = signatures.map((f) => (suyas.has(f.id) ? { ...f, conLaCoordinadora: true } : f));
  } catch (e) { problems.push(`las firmas pendientes no se pudieron leer: ${e.message}`); }
  const des = designacionVigente({ dir: sdir });
  if (des && des.error) problems.push(`no se sabe cuál es la coordinadora: ${des.error}`);
  const coordinatorSid = des && des.sesion ? des.sesion : null;
  let coordinatorName = null;
  const sessions = sessionsBySid(opts.sessionsDir || path.join(claudeDir(home), 'sessions'), [], null);
  if (coordinatorSid) {
    const s = sessions.get(coordinatorSid);
    coordinatorName = s && s.name ? s.name : null;
  }
  // lo que se recuerda de una foto a la otra; la foto fija empieza de cero
  const remembered = opts.envelopes || createEnvelopes();
  const file = path.join(sdir, 'office', 'promises.json');
  const saved = readPromises(file);
  if (saved.problem) problems.push(saved.problem);
  // los archivos de estado de cada sesión; uno que no se puede usar se dice, y esa sesión sale como la deduce /wip
  const ss = sessionState.readAll(sdir);
  problems.push(...ss.problems);
  // un agente lanzado por un guion escribe su archivo como cualquier Codex, pero no es una sesión: desde acá no existe. El que
  // anotó un trabajo o va por un paso sí lo es
  const mayBeAgent = (s) => s.tool === 'codex' && !s.step && (!s.sentence || s.sentence === sessionState.NO_PIPELINE);
  const agentThreads = ss.states.some(mayBeAgent) ? codexAgentThreads(opts.codexHome || path.join(home, '.codex'), problems) : new Set();
  const isAgent = (s) => mayBeAgent(s) && agentThreads.has(String(s.session));
  const states = ss.states.filter((s) => !isAgent(s));
  const cxNames = states.some((s) => s.tool === 'codex' && !s.name) ? codexNames(opts.codexHome || path.join(home, '.codex'), problems) : new Map();
  // el umbral de la sesión callada: un número entero de minutos, o el de por defecto
  let q;
  try { q = await (opts.quietMinutes || readQuietMinutes)(); } catch (e) { q = { code: 2, out: e.message }; }
  const qn = q && q.code === 0 ? Number(String(q.out || '').trim()) : NaN;
  const quietMin = Number.isInteger(qn) && qn > 0 ? qn : QUIET_DEFAULT_MIN;
  if (q && q.code === 2) problems.push(`el umbral de la sesión callada no se pudo leer: ${String(q.out || '').trim().split('\n')[0] || 'sin motivo'}; uso ${QUIET_DEFAULT_MIN} min`);
  else if (q && q.code === 0 && quietMin !== qn) problems.push(`office.quiet_minutes no es un número de minutos (${String(q.out || '').trim().slice(0, 40)}); uso ${QUIET_DEFAULT_MIN} min`);
  // `noBoard`: sin el tablero de la coordinadora, como lo pide /wip, que muestra sólo lo que pasa en la máquina
  // `boardRead`: quien lee el tablero; con el tablero en el sitio dice `compartido` y la hora de la copia (historia 8.342)
  const board = opts.noBoard ? { board: null } : (opts.boardRead || boardReadOf)(sdir, { now: nowMs });
  const compartido = board.board && board.compartido ? { hora: Number.isFinite(board.writtenAt) ? board.writtenAt : null, copia: Number.isFinite(board.copiaHora) ? board.copiaHora : null, cola: Array.isArray(board.cola) ? board.cola : [] } : null;
  if (board.problem) problems.push(board.problem);
  if (board.board) problems.push(...board.board.avisos);
  const edited = board.board ? boardEditedNotice(sdir) : null;
  if (edited) problems.push(edited);
  const open = readOpenPrs(sdir, nowMs);
  const remoteOf = (cwd) => {
    if (!remembered.remotes.has(cwd)) remembered.remotes.set(cwd, remoteOfFolder(cwd));
    return remembered.remotes.get(cwd);
  };
  // de qué proyecto es algo, por lo que se sabe: lo que no se puede decir que es de un repo que sigue el arnés no sale de la máquina
  const projectOfRepo = (name) => (!open.repos ? 'nose' : open.repos.includes(String(name || '').split('/').pop().toLowerCase()) ? 'nuestro' : 'otro');
  const projectOf = (folder) => {
    if (!folder || !open.repos) return 'nose';
    const q = remoteOf(folder);
    return q && q.kind && q.name ? projectOfRepo(q.name) : 'nose';
  };
  // el pedido que se recuerda para cada fila y cada sesión: sin una lectura de abiertos no se aprende nada nuevo
  const rowMemory = topics.readRowPrs(sdir);
  if (rowMemory.problem) problems.push(rowMemory.problem);
  const rowFilas = board.board ? board.board.filas : board.problem ? null : [];
  const rowPrs = rowPrsNow({ filas: rowFilas, memory: rowMemory, openPrs: open.measured ? open.prs : [], sessions: sessionsForPrs(wip, board.board, remoteOf, remembered, nowMs, sessions) });
  applyRowPrs(board.board, rowPrs);
  const prAnswers = await askBoardPrs(board.board, wip, opts, problems, open);
  const rowPrsAfter = settleRowPrs(board.board, prAnswers, rowPrs);
  if (!opts.readOnly && JSON.stringify({ filas: rowPrsAfter.filas, sesiones: rowPrsAfter.sesiones, nombrados: rowPrsAfter.nombrados }) !== JSON.stringify({ filas: rowMemory.filas, sesiones: rowMemory.sesiones, nombrados: rowMemory.nombrados })) {
    try { topics.saveRowPrs(sdir, rowPrsAfter.filas, nowMs, rowPrsAfter.sesiones, rowPrsAfter.nombrados); } catch (e) { problems.push(`row-prs.json no se pudo guardar (${e.code || e.message})`); }
  }
  await askHalfwayPrs(wip, opts);
  const backgroundTasks = new Map();
  const transcripts = opts.noTranscripts ? null : readTranscripts(wip, states, { home, nowMs, projectsDir: opts.projectsDir, codexHome: opts.codexHome, backgroundTasks }, problems);
  const lastWrites = readLastWrites(wip, { home, projectsDir: opts.projectsDir });
  // los procesos se leen sólo si alguien está en un paso de pruebas o hay un agente de Codex sin terminar
  const needsTree = (wip.extra || []).some((x) => x && x.kind === 'pipeline') || ss.states.some((s) => isAgent(s) && s.busy !== false);
  const processes = opts.processes !== undefined ? opts.processes : needsTree ? require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js')).leerArbol() : null;
  const runningAgents = countRunningAgents(wip, sessions, processes, { dir: opts.projectsDir || path.join(claudeDir(home), 'projects'), nowMs });
  const waitingPrs = await askWaitingPrs(wip, open, { ...opts, sessionPrs: rowPrsAfter.sesiones }, remembered.prsEnded);
  const testSessions = wip.testSids || new Set();
  const personSessions = new Set([...sessions].filter(([, s]) => s.kind === 'interactive').map(([sid]) => String(sid)));
  // las historias de tus proyectos: lo que dejó la lectura de fondo, que la foto no espera, y las ejecuciones de esta máquina
  const projectStories = { ...PS.readSnapshot(sdir, nowMs), runs: PS.runsOfThisMachine({ stateDir: sdir, now: nowMs }) };
  if (projectStories.snap) Object.assign(projectStories, openStoriesInputs({ home, sdir, nowMs, sessions, coordinatorSid, codexHome: opts.codexHome, remembered, problems }), assignedInputs({ home, sdir, nowMs }));
  // la ficha de cada espera, con un solo tiempo para todas; quien llama con su propio límite lo pasa en `riskUntil`
  const budget = waitCard.newBudget({ until: opts.riskUntil });
  const ownerCard = ({ row, sid }) => waitCard.card({ row, marker: waitCard.markerOf(sdir, sid), budget });
  // los temas guardados, antes de armar la oficina: las tablas del tablero compartido también agrupan con ellos
  const savedTopics = topics.readTopics(sdir);
  const topicState = topics.readState(sdir).state;
  const sinModelo = Boolean(topicState.sinModelo);
  const topicsCtx = { temas: savedTopics.temas, sinModelo, prs: sinModelo ? topics.prScopes(topics.readPrTitles(sdir)) : [] };
  const { data, promises, facts, factsComplete } = buildOffice({ boardTopics: topicsCtx, ownerCard, wip, signatures, coordinatorSid, coordinatorName, promises: saved.promises, nowMs, sessionFiles: states, codexNames: cxNames, runningAgents, quietMin, board: board.board, prAnswers, transcripts, backgroundTasks, lastWrites, processes, openPrs: open.prs, openPrsNote: open.note, enteredPrs: readEnteredToday(sdir, nowMs), waitingPrs, testSessions, personSessions, otherProjects: otherProjectsOf(wip, open, remoteOf), projectOf, projectOfRepo, projectStories, pronostico: board.board ? boardForecast(sdir, board.board, nowMs, { compartido }) : null, compartido });
  // el tablero se mueve solo con los hechos de esta foto: lo hace sólo quien tiene el candado de la oficina, con board.js
  if (opts.syncBoard && board.board && !opts.readOnly) syncBoardFromPhoto(sdir, facts, factsComplete && open.measured !== false, problems, { now: nowMs, home, sync: opts.boardSync });
  // por qué no sale una tarjeta, al registro del proceso de la oficina (su salida de errores va a server.log): sólo él
  if (opts.syncBoard && opts.memory) {
    const hidden = hiddenCardsLine(data.kanban.ocultas, opts.memory);
    if (hidden) process.stderr.write(`${new Date(nowMs).toISOString()} ${hidden}\n`);
  }
  // con la oficina abierta, y en `--json` (`opts.tokens`): la primera pasada lee conversaciones enteras, y la foto fija
  // empezaría de cero cada vez
  if ((opts.envelopes || opts.tokens) && !opts.noTranscripts) data.tokens = readTokens(wip, states, remembered.tokens, { home, nowMs, projectsDir: opts.projectsDir, codexHome: opts.codexHome, cxNames });
  // el modelo y el esfuerzo de cada sesión, de su última respuesta: van con la persona, a su etiqueta y a sus tarjetas
  if (data.tokens) for (const a of data.agents) { const t = data.tokens[a.nombre]; if (t) { a.modelo = t.modelo; a.modeloCompleto = t.modeloCompleto; a.esfuerzo = t.esfuerzo; } }
  // lo del tablero que no es una fila: su resumen, lo que dice que le toca al dueño y cuándo se escribió
  if (savedTopics.problem) problems.push(savedTopics.problem);
  data.tablas = buildTables({ kanban: data.kanban, nowMs, ...topicsCtx, nota: topics.tableNote(topicState, nowMs) });
  // las tarjetas del tablero compartido salieron del kanban de la foto: se clasifican igual, y sus temas viajan por su
  // número, historia o pedido (nunca por su título) para que el sitio, sin modelo, las agrupe
  const boardWorkCards = data.tableroVista ? workCards({ columnas: [...data.tableroVista.columnas, { tarjetas: data.tableroVista.anteriores || [] }] }) : [];
  if (boardWorkCards.length) {
    const temasTablero = {};
    for (const c of boardWorkCards) {
      const tema = c.clave && !String(c.clave).startsWith('titulo:') ? topics.topicOf(c, topicsCtx) : null;
      if (tema && tema !== topics.OTHERS && tema !== topics.OTHER_PROJECT) temasTablero[c.clave] = tema;
    }
    if (Object.keys(temasTablero).length) data.temasTablero = temasTablero;
  }
  // sólo la oficina viva deja qué falta clasificar: la foto fija y `--json` no lanzan nada
  if (opts.envelopes) {
    try { topics.writePending(sdir, topics.pendingWorks([...workCards(data.kanban), ...boardWorkCards], savedTopics.temas)); } catch (e) { problems.push(`los trabajos por clasificar no se pudieron guardar (${e.code || e.message})`); }
  }
  // con el tablero en el sitio, lo suyo va en `tableroVista`, que no viaja
  data.tablero = board.board && !compartido ? { actualizado: board.board.actualizado, teToca: tocaDelTablero(board.board, boardInFirma(data.kanban)) } : null;
  // la marca del dueño ausente (lib/owner-away.js): mientras está puesta, las revisiones siguen la celda de «dueño ausente»
  data.meta.ausente = null;
  try {
    const leida = require(path.join(__dirname, '..', 'lib', 'owner-away.js')).get({ estado: sdir, ahora: nowMs });
    if (leida.problem) problems.push(`la marca del dueño ausente: ${leida.problem}`);
    const marca = leida.mark;
    if (marca) {
      const desde = hhmm(Date.parse(marca.setAt));
      data.meta.ausente = { desde, quien: marca.quien, frase: marca.frase, linea: `El dueño está ausente desde las ${desde} (la puso ${marca.quien})` };
    }
  } catch (e) { problems.push(`la marca del dueño ausente no se pudo leer (${e.code || e.message})`); }
  if (opts.envelopes) {
    opts.envelopes.coordinator = coordinatorSid ? { sid: coordinatorSid, name: coordinatorName } : null;
    data.sobres = readEnvelopes(opts.envelopes, wip, { home, nowMs, projectsDir: opts.projectsDir, sessions });
    markRecipients(data, opts.envelopes, states, sdir, { cxNames });
  }
  if (board.board && !compartido && Number.isFinite(board.writtenAt)) data.kanban.escrito = `Tablero escrito a las ${hhmm(board.writtenAt)}${nowMs - board.writtenAt > quietMin * 60000 ? ' (vieja)' : ''}`;
  data.kanban.linea = boardLine(data.kanban, { trabado: data.meta.trabado, escritoAt: board.board && !compartido ? board.writtenAt : null });
  // los archivos que declara cada trabajo vivo de esta máquina: con la foto llegan al sitio, y la otra máquina avisa si
  // declara lo mismo (T-2097). Sólo lo de acá: lo que esta máquina leyó de otras no vuelve a viajar
  try {
    const SF = require(path.join(__dirname, '..', 'lib', 'shared-files.js'));
    const isLive = (sid) => Boolean(sessions.get(String(sid)) && sessions.get(String(sid)).alive);
    const labelOf = (sid) => (sessions.get(String(sid)) && sessions.get(String(sid)).name) || String(sid).slice(0, 8);
    const archivos = SF.forPhoto(SF.collect({ stateDir: sdir, isLive, labelOf, home, others: false }));
    if (archivos.length) data.archivos = archivos;
  } catch (e) { problems.push(`los archivos que declara cada trabajo no se pudieron leer (${e.code || e.message})`); }
  data.unreadable.push(...problems);
  // el enlace al sitio, sólo con una dirección web: cualquier otra cosa no se muestra
  let site;
  try { site = await (opts.siteUrl || readSiteUrl)(); } catch (e) { site = { code: 2, out: e.message }; }
  const url = site.code === 0 ? String(site.out || '').trim() : '';
  if (/^https?:\/\/\S+$/i.test(url)) data.meta.sitio = url;
  else if (site.code === 2) data.unreadable.push(`la dirección del sitio no se pudo leer: ${String(site.out || '').trim().split('\n')[0] || 'sin motivo'}`);
  const arnes = (opts.harnessVersion || harnessVersion)(home);
  if (arnes) data.meta.arnes = arnes;
  if (load) {
    data.meta.maquina = await load;
    // el turno de tarea pesada va con la carga: quien no mide la máquina (el lector de las firmas) tampoco lo lee
    const turns = heavyTurns(sdir, nowMs, data.unreadable);
    if (turns) data.meta.turnoPesado = turns;
  }
  if (!opts.readOnly) try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // entero y después renombrado: otro lector (la foto fija y el proceso vivo leen el mismo) nunca lo ve a medias
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(promises, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (e) { data.unreadable.push(`las horas prometidas no se pudieron guardar (${e.code || e.message}): el atraso se mide contra la hora de ahora`); }
  return data;
}

// Abre un archivo o una dirección en el navegador, sin shell: en Windows, `rundll32` recibe la ruta como un solo
// argumento, así un `&`, un `|` o un `^` de la ruta no corren otra orden.
function openFile(target, { platform = process.platform, spawn: run = spawn } = {}) {
  const [cmd, args] = platform === 'darwin' ? ['open', [target]] : platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', target]] : ['xdg-open', [target]];
  const child = run(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => process.stderr.write(`office.js: no pude abrirla; abrila a mano: ${target}\n`));
  child.unref();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// El proceso del candado contesta en 1 s, con su pid. Quién es el dueño del candado lo dice un solo lugar, lockOwner del
// enlace al sitio: el arranque de la oficina desde el gancho y la apertura con --open preguntan igual.
async function answers(lock) {
  return (await require('./office/site-link.js').lockOwner(lock, 1000)) === 'office';
}

/**
 * La oficina viva: reusa el proceso local si contesta o arranca uno aparte, y devuelve su dirección. Dos aperturas a la
 * vez no arrancan dos: la que llega segunda espera a la primera y usa su proceso.
 */
async function openLive(home = os.homedir()) {
  const dir = path.join(stateDir(home), 'office');
  const lockFile = path.join(dir, 'server.json');
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) { throw new Error(`no puedo escribir el candado en ${dir} (${e.code || e.message})`); }
  const readLock = () => { try { return JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { return null; } };
  const urlOf = (l) => `http://127.0.0.1:${l.port}/?t=${l.token}`;
  const mutex = path.join(dir, 'server.starting');
  for (let i = 0; ; i += 1) {
    try { fs.closeSync(fs.openSync(mutex, 'wx', 0o600)); break; } catch (e) {
      if (e.code !== 'EEXIST') throw new Error(`no puedo escribir el candado en ${dir} (${e.code})`);
      try { if (Date.now() - fs.statSync(mutex).mtimeMs > 15000) fs.unlinkSync(mutex); } catch { /* lo sacó el otro */ }
      if (i > 150) throw new Error('otra apertura de la oficina no terminó en 15 s');
      await sleep(100);
    }
  }
  try {
    const current = readLock();
    if (await answers(current)) return { url: urlOf(current), reused: true };
    const log = path.join(dir, 'server.log');
    // el registro junta los arranques: lo de este empieza donde termina hoy, y sólo eso se cita si no arranca
    let start = 0;
    try { start = fs.statSync(log).size; } catch { /* sin registro todavía */ }
    const out = fs.openSync(log, 'a', 0o600);
    const child = spawn(process.execPath, [path.join(__dirname, 'office', 'server.js')], { detached: true, stdio: ['ignore', 'ignore', out], windowsHide: true });
    fs.closeSync(out);
    let exited = null;
    child.on('exit', (code) => { exited = code; });
    child.unref();
    // el proceso nuevo se va sin tocar el candado (sale 0) si el que está sólo tardaba en contestar: vale cualquier
    // candado cuyo dueño conteste, con su pid. El plazo es por hora y pasa los 10 s que el nuevo le espera al de antes
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const lock = readLock();
      if (lock && await answers(lock)) return { url: urlOf(lock), reused: lock.pid !== child.pid };
      if (exited != null && exited !== 0) break;
      await sleep(50);
    }
    let why = exited != null && exited !== 0 ? `terminó con el código ${exited} sin decir por qué` : 'no contestó en 15 s';
    try { why = fs.readFileSync(log).subarray(start).toString('utf8').trim().split('\n').pop() || why; } catch { /* sin registro */ }
    try { process.kill(child.pid, 'SIGTERM'); } catch { /* ya salió */ }
    throw new Error(`la oficina viva ${why}`);
  } finally {
    try { fs.unlinkSync(mutex); } catch { /* ya no está */ }
  }
}

/**
 * La dirección de la oficina de esta máquina en el sitio, o null si la oficina se ve sólo acá: sin sitio, con el enlace
 * apagado, sin aprobar, o sin saber cómo se llama la máquina. El nombre es el de la subida al buzón: con él la conoce el sitio.
 */
function officeInSite(sdir) {
  const { linkedSite, readLinkState } = require('./office/site-link.js');
  const site = linkedSite(readSiteUrl());
  if (!site || readLinkState(sdir) !== 'aprobada') return null;
  let machine = null;
  try { machine = require('../metrics/upload-runs.js').nombreDeMaquina(); } catch { /* sin nombre, la local */ }
  return machine ? `${new URL(site).origin}/offices#${encodeURIComponent(machine)}` : null;
}

async function main(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--owner-waits') opts.ownerWaits = true;
    else if (a === '--open') opts.open = true;
    else if (a === '--local') opts.local = true;
    else if (a === '--write-tables') {
      process.stderr.write('office.js: las tablas se arman solas: ya no se escriben. El tema de un trabajo se corrige con `tema` en su fila del tablero.\n');
      return 2;
    } else if (a === '--out' || a === '--now' || a === '--task') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) { process.stderr.write(`office.js: ${a} pide un valor\n`); return 2; }
      opts[a.slice(2)] = v;
    } else { process.stderr.write(`office.js: opción desconocida ${a}\n`); return 2; }
  }
  // lo que espera a la persona en «Tu firma», para la coordinadora: sólo mira, no escribe nada (ni el tablero, ni los pedidos
  // de las filas, ni las promesas), así no compite con la oficina viva
  if (opts.ownerWaits) {
    let data;
    // quien lo llama corta a los 30 s, y antes de las fichas ya pudieron irse hasta 20 en preguntar por los pedidos.
    // `leftovers: false`: lo que dejó una sesión cerrada en su carpeta va a «A medio camino», nunca a «Tu firma»; no se lo
    // mira con git, así la lectura no crece con las carpetas viejas que haya en el disco (T-1905)
    try { data = await collect({ now: opts.now, noTranscripts: false, syncBoard: false, readOnly: true, machine: false, leftovers: false, riskUntil: Date.now() + OWNER_WAITS_CARDS_MS }); } catch (e) {
      if (e.code === 'NO_STATE' || e.code === 'BAD_ARG') { process.stderr.write(`office.js: ${e.message}\n`); return 2; }
      throw e;
    }
    process.stdout.write(`${JSON.stringify({ esperas: ownerWaitsOf(data), problemas: data.unreadable || [] })}\n`);
    return 0;
  }
  // --open sin foto fija: la pestaña del sitio si esta máquina está aprobada; si no, la oficina viva, del proceso local
  if (opts.open && !opts.json && !opts.out && !opts.now) {
    const inSite = opts.local ? null : officeInSite(stateDir(os.homedir()));
    if (inSite) {
      process.stdout.write(`La oficina está en el sitio: ${inSite}\n`);
      if (process.env.TYCON_OFFICE_NO_BROWSER !== '1') openFile(inSite);
      return 0;
    }
    let r;
    try { r = await openLive(); } catch (e) { process.stderr.write(`office.js: ${String(e.message).split('\n')[0]}\n`); return 1; }
    process.stdout.write(r.reused ? `La oficina ya estaba abierta: ${r.url}\n` : `La oficina está abierta en ${r.url}\n`);
    const { waitingLine, linkedSite } = require('./office/site-link.js');
    const waiting = waitingLine(stateDir(os.homedir()));
    // sin sitio o con el enlace apagado, nadie la aprueba ni el estado cambia: la línea no diría nada cierto
    if (waiting && linkedSite(readSiteUrl())) process.stdout.write(`${waiting}\n`);
    if (process.env.TYCON_OFFICE_NO_BROWSER !== '1') openFile(r.url);
    return 0;
  }
  let data;
  // la foto que queda en un archivo no lleva nada de las conversaciones: eso sólo viaja en la foto viva
  // sin el proceso de la oficina, el tablero lo mueve esta foto; una foto de otra hora no escribe nada
  // `--json` lee además los tokens: el modelo y el esfuerzo de cada sesión salen de ahí
  const sdir = stateDir(os.homedir());
  try { data = await collect({ now: opts.now, noTranscripts: !opts.json && !opts.task, tokens: Boolean(opts.json), syncBoard: !opts.now && !officeProcessAlive(sdir) }); } catch (e) {
    if (e.code === 'NO_STATE' || e.code === 'BAD_ARG') { process.stderr.write(`office.js: ${e.message}\n`); return 2; }
    throw e;
  }
  if (opts.task) {
    const r = findTask(data, opts.task, { dados: boardTool.readNumbers(sdir).dados, ultimo: boardTool.lastFactLine(sdir, boardTool.taskId(opts.task)) });
    if (opts.json && r.card) process.stdout.write(`${JSON.stringify(r.card, null, 2)}\n`);
    else process.stdout.write(`${r.line}\n`);
    return r.code;
  }
  if (opts.json) { process.stdout.write(`${JSON.stringify(data, null, 2)}\n`); return 0; }
  const file = opts.out ? path.resolve(opts.out) : path.join(os.tmpdir(), 'tycon-office', 'office.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, page(data));
  process.stdout.write(`La oficina está en ${file}\n`);
  if (opts.open) openFile(file);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`office.js: ${e && e.stack ? e.stack : e}\n`);
    process.exitCode = 1;
  });
}

module.exports = { harnessVersion, transcriptOf, answers, codexAgentThreads, workedAfterWait, hiddenCardsLine, otherProjectsOf, readOpenPrs, ownerWaitsOf, closedByPid,removeClosed, markRecipients, markClosedSessions, closedSessionLastAt, prsNamedIn, waitedPrsSaid, askWaitingPrs, tokensTxt, tokensCard, buildOffice, buildBoard, boardForecast, boardReadOf, boardLine, findTask, boardEditedNotice, syncBoardFromPhoto, page, importMap, moduleSource, collect, createEnvelopes, conversationOf, waysOfWorking, openFile, openLive, deskSlots, readSiteUrl, readQuietMinutes, plain, plainWhole, runningTests, cardPr, codexAgentsUnder, claudeAgentsActive, buildTables, rowPrsNow, namedPrsNow, declaredTasks, boardFacts, applyRowPrs, settleRowPrs, askBoardPrs, workCards, readTranscripts, readLastWrites, machineLoad, memoryCommand, MODULES, openStories };
