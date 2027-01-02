'use strict';
/**
 * validator-record — ¿corrió el validador de historias sobre este archivo después de su última escritura?
 *
 * Llamar a la skill que crea historias no prueba que se siguieron sus pasos: un modelo puede invocarla, no hacer nada
 * de lo que dice y escribir la historia igual. Lo que sí prueba que la historia se revisó es una llamada al revisor
 * `tycon-story-validator` cuyo pedido nombra esa historia, con su respuesta, posterior a la última escritura del
 * archivo. Eso se lee de la cadena de la conversación que guarda la herramienta (`person-ok.leerConversacion` con
 * `soloCadena`), donde el agente no escribe: un renglón agregado al archivo por fuera no cuenta.
 *
 * La respuesta es el `tool_result` de la llamada, sin error. Un validador lanzado de fondo contesta primero con el
 * acuse de lanzamiento, que no alcanza: cuenta su informe entregado (`entregaDe`) o el aviso de fin (`<task-notification>`
 * con el número de la llamada y `completed`), que la herramienta agrega al terminar el subagente: lo que llegue primero.
 *
 * La ruta se reconoce como la nombra un agente: absoluta, relativa al repo, con `~`, o sólo el nombre del archivo.
 * También dice si la última validación terminó con `bloquea: sí`, y si no se le pudo leer el veredicto. Sólo mira la
 * conversación de la sesión que escribe: un validador corrido en otra sesión, o antes de un `/clear`, no se ve.
 */
const os = require('os');
const path = require('path');
const { relativeInside, slashPath } = require('./path-resolver.js');

const VALIDADOR = /(^|:)tycon-story-validator$/;
const ESCRITURAS = ['Write', 'Edit', 'MultiEdit'];
const ACUSE = /^\s*Async agent launched/i;
/**
 * El informe que un agente entregó en este registro: `{ agente, informe }`, o null. Sale de `origin`, que escribe la
 * herramienta aparte del texto: un texto que copia la forma del mensaje no lo trae.
 */
function entregaDe(r) {
  const o = r && (r.type === 'attachment' ? r.attachment && r.attachment.origin : r.type === 'user' ? r.origin : null);
  return o && o.handback === true && typeof o.senderTaskId === 'string' ? { agente: o.senderTaskId, informe: String(o.handbackReportText || '') } : null;
}

const contenido = (r) => (r && r.message && Array.isArray(r.message.content) ? r.message.content : []);
const texto = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
const unificar = (p) => slashPath(p);

/** Las formas en que un agente nombra la historia, de la más larga a la más corta. */
function nombres(ruta, { repoRoot, home = os.homedir() } = {}) {
  const abs = unificar(path.resolve(String(ruta)));
  const out = [abs];
  // desde el repo y desde la casa, sólo si la historia está adentro (no la carpeta misma)
  if (repoRoot) {
    const rel = relativeInside(path.resolve(repoRoot), path.resolve(String(ruta)));
    if (rel) out.push(rel);
  }
  const h = unificar(home);
  const desdeLaCasa = h ? relativeInside(h, abs) : null;
  if (desdeLaCasa) out.push(`~/${desdeLaCasa}`);
  out.push(path.basename(abs));
  return [...new Set(out)];
}

/** ¿El texto nombra la historia? El nombre tiene que terminar ahí: `story-x.md.bak` no es `story-x.md`. */
function nombra(t, formas) {
  // el texto entero del pedido, no una ruta: sólo se dan vuelta las barras (normalizarlo como ruta colapsaría su prosa)
  const s = String(t || '').split('\\').join('/');
  for (const f of formas) {
    let i = s.indexOf(f);
    while (i >= 0) {
      const antes = i > 0 ? s[i - 1] : '';
      const despues = s[i + f.length] || '';
      const sigue = s[i + f.length + 1] || '';
      const bordeAntes = !antes || !/[\w.-]/.test(antes) || (antes === '/' && !f.startsWith('/') && !f.startsWith('~') && !f.includes('/'));
      const bordeDespues = !despues || (!/[\w/-]/.test(despues) && !(despues === '.' && /\w/.test(sigue)));
      if (bordeAntes && bordeDespues) return true;
      i = s.indexOf(f, i + 1);
    }
  }
  return false;
}

const mismoArchivo = (a, b, cwd) => unificar(path.resolve(cwd || '/', String(a || ''))) === unificar(path.resolve(String(b)));

/**
 * Los registros de la conversación que cuentan: la cadena (`person-ok.enLaCadena`, desde el pedido) más las respuestas
 * que cuelgan de un registro de la cadena. Con llamadas en paralelo, Claude Code encadena las llamadas entre sí y la
 * respuesta de cada una queda como hija de su propia llamada, afuera de la cadena: sin esto, un validador lanzado junto
 * con otra herramienta no tendría respuesta. Sólo entran resultados de herramientas y avisos de la herramienta escritos
 * antes de la punta; en el orden del archivo.
 */
function conRespuestas(registros, { pedido } = {}) {
  const cadena = new Set(require('./person-ok.js').enLaCadena(registros, { pedido }));
  const uuids = new Set([...cadena].map((r) => r.uuid));
  let punta = -1;
  registros.forEach((r, i) => { if (cadena.has(r)) punta = i; });
  return registros.filter((r, i) => cadena.has(r) || (i < punta && r && !r.isSidechain && uuids.has(r.parentUuid) &&
    (r.type === 'attachment' || (r.type === 'user' && contenido(r).some((b) => b && b.type === 'tool_result')))));
}

/**
 * Las partes del freno de escrituras que usa este módulo, sin cargar el freno entero (on-bash-write-gate.js). Lo que
 * daba cargarlo se conserva: una parte que falta sube con el mismo motivo del freno, y lo que sus partes atrapan y
 * callan va al mismo registro (el del freno, si ya lo conectó en este proceso).
 */
function partesDelFreno() {
  try {
    require('./bash-gate-net.js').usarRegistro(fallaCallada, { siFalta: true });
    return require('./bash-gate-scripts.js');
  } catch (e) {
    const falta = e && e.code === 'MODULE_NOT_FOUND' && /bash-gate-[\w-]+\.js/.exec(String(e.message).split('\n')[0]);
    if (!falta) throw e;
    throw new Error(`al freno de escrituras le falta una parte suya, lib/${falta[0]} (reinstalá el arnés)`);
  }
}
// el renglón del registro del freno (on-bash-write-gate.js `logHookError`): el de la instalación, o el de las copias si
// este archivo no es el instalado
function fallaCallada(e, rotulo = 'falla atrapada') {
  try {
    const fs = require('fs');
    let dir;
    try { dir = require('./state-dir.js').stateDir(os.homedir()); } catch { dir = os.tmpdir(); }
    const raiz = path.resolve(__dirname, '..', '..', '..', '..');
    let copia = false;
    try { const arbol = require('./installed-tree.js'); const raices = arbol.roots({ home: os.homedir() }); copia = raices.length > 0 && !arbol.inside(raices, raiz); } catch { copia = false; }
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, copia ? 'hook-errors-copies.log' : 'hook-errors.log'),
      `[${new Date().toISOString()}] on-bash-write-gate${copia ? ` (copia en ${raiz})` : ''} ${rotulo}: ${(e && e.stack) || e}\n\n`, 'utf8');
  } catch { /* sin dónde anotarlo */ }
}

/** Los archivos que escribe un comando de la terminal: sus destinos y la ruta que devuelve el guion sin BMAD. */
function escritosPorTerminal(comando, cwd, salida) {
  const out = [];
  // sin el lector de destinos no se sigue a ciegas: el error sube a quien llama, que lo anota (el freno frena con el
  // motivo en gates.log; el cierre deja su línea unknown-error)
  const { destinosResueltos } = partesDelFreno();
  for (const d of destinosResueltos(String(comando || ''), cwd || process.cwd())) out.push(d.abs);
  // `story-without-bmad.js write` escribe la historia desde node y devuelve `{"path": "<ruta>"}`
  const m = /"path"\s*:\s*"([^"]+\.md)"/.exec(String(salida || ''));
  if (m && /story-without-bmad\.js\s+write\b/.test(String(comando || ''))) out.push(m[1]);
  return out;
}

const esValidador = (b) => (b.name === 'Agent' || b.name === 'Task') && VALIDADOR.test(String((b.input || {}).subagent_type || ''));

/**
 * Las respuestas de cada llamada: `tool_use_id` → { error, acuse }, si respondió (la de fondo, cuando terminó), y lo que
 * dijo cada validador (`dichos`, en el orden de la conversación). El informe de un validador llega de tres formas: en la
 * respuesta de la llamada, en el aviso de fin o en un mensaje del agente, que trae el número del agente y no el de la
 * llamada.
 */
function respuestas(registros) {
  const resultados = new Map();
  const terminados = new Set();
  const validadores = new Set();
  const agentes = new Map();
  const dichos = [];
  for (const r of registros) {
    for (const b of contenido(r)) {
      if (b && b.type === 'tool_use' && esValidador(b)) validadores.add(b.id);
      if (b && b.type === 'tool_result') {
        const t = texto(b.content);
        resultados.set(b.tool_use_id, { error: !!b.is_error, acuse: ACUSE.test(t), salida: t.slice(0, 4000) });
        if (!validadores.has(b.tool_use_id)) continue;
        // el número del agente lo guarda la herramienta aparte de la respuesta: el texto lo puede haber escrito el agente
        const agente = r.toolUseResult && r.toolUseResult.agentId;
        if (typeof agente === 'string') agentes.set(agente, b.tool_use_id);
        dichos.push({ llamada: b.tool_use_id, informe: t });
      }
    }
    const aviso = r && r.type === 'attachment' && r.attachment && typeof r.attachment.prompt === 'string' ? r.attachment.prompt
      : r && r.type === 'user' && typeof (r.message && r.message.content) === 'string' ? r.message.content : '';
    if (aviso.includes('<task-notification>') && /<status>\s*completed\s*<\/status>/.test(aviso)) {
      const m = aviso.match(/<tool-use-id>\s*([\w-]+)\s*<\/tool-use-id>/);
      if (m) { terminados.add(m[1]); dichos.push({ llamada: m[1], informe: aviso }); }
    }
    const entrega = entregaDe(r);
    if (entrega) dichos.push(entrega);
    // un agente entrega su informe al terminar: es su fin, aunque el aviso de la herramienta llegue después
    if (entrega && agentes.has(entrega.agente)) terminados.add(agentes.get(entrega.agente));
  }
  const respondio = (id) => { const res = resultados.get(id); return !!res && !res.error && (!res.acuse || terminados.has(id)); };
  return { resultados, respondio, dichos: dichos.map((d) => ({ llamada: d.llamada || agentes.get(d.agente), informe: d.informe })) };
}

/** Lo último que dijo esa llamada con su renglón de veredicto (`scripts/lib/validator-verdict.js`), o `sin_veredicto`. */
function veredictoDeLaLlamada(id, dichos) {
  const { veredictoDe } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'validator-verdict.js'));
  const leidos = dichos.filter((d) => d.llamada === id).map((d) => veredictoDe(d.informe));
  return leidos.filter((v) => v.estado !== 'sin_veredicto').pop() || veredictoDe('');
}

/**
 * El estado de la historia en estos registros: `{ hay, bloquea, veredicto, reglas, escrita, llamadas }`. `hay` = una
 * llamada al validador que la nombra, con respuesta, posterior a la última escritura que no falló. `bloquea`, `veredicto`
 * y `reglas` son de la última de ésas; `bloquea` en null: no se pudo leer si bloquea. `escrita` = la sesión la escribió.
 */
function enRegistros(registros, { ruta, repoRoot, home } = {}) {
  const formas = nombres(ruta, { repoRoot, home });
  const { resultados, respondio, dichos } = respuestas(registros);
  let ultimaEscritura = -1;
  const llamadas = [];
  registros.forEach((r, i) => {
    for (const b of contenido(r)) {
      if (!b || b.type !== 'tool_use') continue;
      const inp = b.input || {};
      if (ESCRITURAS.includes(b.name) && mismoArchivo(inp.file_path, ruta, r.cwd)) {
        const res = resultados.get(b.id);
        if (res && !res.error) ultimaEscritura = i;
      } else if (b.name === 'Bash') {
        // una escritura por la terminal también deja vieja la constancia: el validador no vio lo que quedó
        const res = resultados.get(b.id);
        if (res && !res.error && escritosPorTerminal(inp.command, r.cwd, res.salida).some((f) => mismoArchivo(f, ruta))) ultimaEscritura = i;
      } else if (esValidador(b) && nombra(inp.prompt || '', formas) && respondio(b.id)) {
        llamadas.push({ i, id: b.id });
      }
    }
  });
  const vigente = llamadas.filter((l) => l.i > ultimaEscritura).pop();
  const v = vigente ? veredictoDeLaLlamada(vigente.id, dichos) : { estado: null, bloquea: null, reglas: [] };
  return { hay: !!vigente, bloquea: v.bloquea, veredicto: v.estado, reglas: v.reglas, escrita: ultimaEscritura >= 0, llamadas: llamadas.length };
}

/** Cuántas llamadas al validador con respuesta hay en estos registros, nombren la historia que nombren. */
function respuestasDelValidador(registros) {
  const { respondio } = respuestas(registros);
  let n = 0;
  for (const r of registros) for (const b of contenido(r)) if (b && b.type === 'tool_use' && esValidador(b) && respondio(b.id)) n++;
  return n;
}

// Con `claude -p`, Claude Code escribe el pedido mientras el freno ya corre: suele aparecer en menos de 200 ms. En una
// sesión con pantalla o de fondo lo escribe cuando el freno ya contestó (story-skill-gate-io.js `validatorRecordFor`)
const REQUEST_WAIT_MS = 2000;
const PAUSE_MS = 50;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * La constancia para una sesión y una ruta: `{ legible, motivo?, requestMissing? }` y lo de `enRegistros`. `pedido` es
 * la punta de la cadena (el `tool_use_id` que se juzga); sin él, el último registro. Sin conversación legible, no hay
 * constancia. Si el pedido no está en la conversación, la vuelve a leer hasta `waitMs`; si no aparece, contesta
 * `requestMissing`: no se sabe si el validador corrió. No usa en su lugar el último registro: puede ser de otra rama de
 * la conversación, y daría por buena una validación ajena.
 */
function constancia({ sesion, ruta, repoRoot, pedido, home = os.homedir(), env = process.env, waitMs = REQUEST_WAIT_MS } = {}) {
  const pok = require('./person-ok.js');
  const none = { legible: false, hay: false, escrita: false, llamadas: 0 };
  const deadline = performance.now() + waitMs;
  for (;;) {
    const conv = pok.leerConversacion({ env, home, sesion });
    if (!conv.legible) return { ...none, motivo: conv.motivo };
    const chain = conRespuestas(conv.registros, { pedido });
    if (!pedido || chain.length) return { legible: true, ...enRegistros(chain, { ruta, repoRoot, home }) };
    if (performance.now() >= deadline) return { ...none, requestMissing: true, motivo: 'el pedido que se juzga no está escrito en ella' };
    pause(PAUSE_MS);
  }
}

module.exports = { constancia, enRegistros, conRespuestas, escritosPorTerminal, respuestasDelValidador, nombres, nombra };
