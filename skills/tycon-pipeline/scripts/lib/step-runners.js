'use strict';
/**
 * step-runners.js — quién hace cada paso del modo de trabajo, y con qué nivel de modelo y qué esfuerzo se lanza cada
 * agente que lanza el arnés.
 *
 * Por qué existe. Cada paso del modo trae `level` y `effort` (scripts/lib/work-modes.js), y nadie los leía: los agentes
 * del arnés corrían con el modelo de siempre y sin esfuerzo. Acá se decide, en un solo lugar, qué pide cada lanzamiento
 * en una corrida con modo; lo leen los comandos del pipeline que dan lanzamientos, el renglón del pedido
 * (work-mode-choice.js `prLine`) y, después, el editor del sitio.
 *
 * El modo sale de la copia del registro aceptado de la rama (run-mode.js `modeOf`), y vale sólo si su huella es la del
 * `workMode` del marcador: nunca de un archivo que el agente escriba. Sin modo, nada de esto se usa y todo sale como hoy.
 *
 * El orden, para un agente de un paso:
 *   nivel    = pedido de la corrida ?? excepción del revisor ?? nivel del paso (el nivel `max`, Fable, sin el pedido del
 *              dev corre en `strong`, avisado)
 *   esfuerzo = el del paso; `max` sin `marker.js set-effort max` corre en `high`, avisado
 *   final    = con techo obligatorio, el techo de nivel y el de esfuerzo (`effort_ceiling`); en Codex `max` va como `xhigh`
 * La precedencia de nivel la aplica models.js (`modeModel`); acá se calcula el nivel del modo y el esfuerzo.
 *
 * Lo que una herramienta no deja fijar (`TOOL_SUPPORT`) se lanza como hoy y se dice: «no disponible en <herramienta>».
 *
 *   runnersFor(copia, { tool })              un renglón por paso prendido, en el orden de MODE_STEPS
 *   resolveStep({ copia, step, type, agent, tool, org, requests, flags, effortRequest, warnings })   un lanzamiento
 *   reviewerLaunches({ copia, tool, org, requests, costTier, tierOf, set, fullSet, iter, effortRequest, warnings })
 *   effortFor({ copia, step, tool, org, effortRequest, warnings })   el esfuerzo pedido y el lanzado
 *   copiaDeLaCorrida(marker, { casa })       la copia del modo de la corrida, o null
 *   writeLaunches(runDir, rows) · readLaunches(runDir) → { rows, problem }   `models-launched.jsonl` de la ejecución
 *   prBlock({ copia, tool, rows, hookLines, problem })   el bloque «Modelo y esfuerzo:» del pedido
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const M = require('./models.js');
const WM = () => require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));

const TOOLS = Object.freeze(['claude', 'codex', 'cursor']);
const TOOL_NAMES = Object.freeze({ claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' });
const LAUNCHES_FILE = 'models-launched.jsonl';
const SESSION_TEXT = 'lo fija el dev en su sesión';

/** Quién hace cada paso del modo (el de `plan` e `implement` cambia a `ayudante` con «delega: sí»). */
const WHO = Object.freeze({
  start: 'maquina', 'run-tests': 'maquina', 'prepare-commit': 'maquina', 'approve-plan': 'persona',
  'validate-story': 'agente', 'plan-review': 'agente', reviewers: 'agente', 'adversarial-pass': 'agente',
  plan: 'sesion', implement: 'sesion', 'live-check': 'sesion',
});
/** Qué lanza cada paso de agente o de ayudante. */
const LAUNCH_TYPES = Object.freeze({
  'validate-story': ['validator', 'story-review'], 'plan-review': ['workflow'], reviewers: ['reviewers'],
  'adversarial-pass': ['workflow'], plan: ['helper'], implement: ['helper'],
});
/**
 * Qué lanzamiento deja fijar el modelo y el esfuerzo en cada herramienta. En Codex el validador, el revisor de la historia
 * y los flujos los lanza el modelo, que usa el modelo del despliegue; los revisores y el ayudante los lanza un guion.
 * En Cursor el arnés no le pasa ninguno (models.js, CURSOR_NOT_APPLIED).
 */
const TOOL_SUPPORT = Object.freeze({
  claude: Object.freeze({ validator: true, 'story-review': true, reviewers: true, workflow: true, helper: true }),
  codex: Object.freeze({ validator: false, 'story-review': false, reviewers: true, workflow: false, helper: true }),
  cursor: Object.freeze({ validator: false, 'story-review': false, reviewers: false, workflow: false, helper: false }),
});

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const unavailable = (tool) => `no disponible en ${TOOL_NAMES[tool] || tool}`;
const toolOk = (t) => (TOOLS.includes(t) ? t : 'claude');
const supports = (tool, type) => Boolean(TOOL_SUPPORT[toolOk(tool)][type]);
const stepOf = (copia, step) => (isObject(copia) && isObject(copia.steps) && isObject(copia.steps[step]) ? copia.steps[step] : null);
const stepName = (id) => { const s = WM().MODE_STEPS.find((x) => x.id === id); return s ? s.name : id; };

/** La herramienta de esta sesión: Codex por su sesión, Cursor si la máquina lo declara como proveedor; si no, Claude Code. */
function toolOf({ env = process.env, provider = null } = {}) {
  if (require('./external-flags.js').esCodex(env)) return 'codex';
  return provider === 'cursor' ? 'cursor' : 'claude';
}

/** ¿El paso está en la corrida? Prendido en la copia, o del núcleo. */
function stepOn(copia, s) {
  if (s.core) return true;
  const st = stepOf(copia, s.id);
  return Boolean(st && st.on === true);
}

/** Un renglón por paso prendido de la copia, en el orden de `MODE_STEPS` (con `plan-review` antes de `approve-plan`). */
function runnersFor(copia, { tool = 'claude' } = {}) {
  const t = toolOk(tool);
  const out = [];
  for (const s of WM().MODE_STEPS) {
    if (!stepOn(copia, s)) continue;
    const row = { paso: s.id, nombre: s.name, quien: WHO[s.id] };
    const st = stepOf(copia, s.id) || {};
    const delegado = (s.id === 'plan' || s.id === 'implement') && copia && copia.delegate === true;
    if (delegado && supports(t, 'helper')) row.quien = 'ayudante';
    if (row.quien === 'agente' || row.quien === 'ayudante') {
      const tipos = LAUNCH_TYPES[s.id];
      row.nivel = st.level;
      row.esfuerzo = st.effort;
      row.disponible = tipos.every((x) => supports(t, x)) ? true : unavailable(t);
    } else if (row.quien === 'sesion') {
      row.texto = SESSION_TEXT;
      if (delegado) row.delega = unavailable(t);
    }
    out.push(row);
  }
  return out;
}

/**
 * Los pasos prendidos de la copia que piden `campo` = `valor`, entre los que lanza el arnés (los de agente, y los de
 * ayudante con «delega: sí»): para nombrarlos en un aviso. Los de la sesión no corren con el nivel del modo.
 */
function stepsWith(copia, campo, valor, { ids = false } = {}) {
  const lanzados = new Set(runnersFor(copia).filter((r) => r.quien === 'agente' || r.quien === 'ayudante').map((r) => r.paso));
  return WM().MODE_STEPS.filter((s) => lanzados.has(s.id))
    .filter((s) => (stepOf(copia, s.id) || {})[campo] === valor).map((s) => (ids ? s : s.name));
}

/**
 * Con qué sube el dev cada paso al nivel máximo: los `<trabajo>` de `marker.js set-models <trabajo>=max` que lee ese
 * paso (el nombre del agente para la validación y la revisión del plan, el trabajo para los demás) y cómo se juntan:
 * «y» si cada uno sube una parte del paso, «o» si cualquiera lo sube entero. Un paso sin trabajo propio (el ayudante de
 * «Armar el plan» o «Programar», que hoy no se lanza con el nivel del modo) sale con su nombre solo.
 */
const TRABAJO_DEL_PASO = Object.freeze({
  // el validador y el revisor de historias suben cada uno por su nombre
  'validate-story': { trabajos: ['tycon-story-validator', 'tycon-story-adversarial-reviewer'], une: 'y' },
  'plan-review': { trabajos: ['adversarial-verify'], une: 'o' },
  // la primera vuelta y las siguientes tienen su propio pedido (models.js resolveReviewers)
  reviewers: { trabajos: ['reviewers', 'reviewers_reloop'], une: 'y' },
  'adversarial-pass': { trabajos: ['adversarial'], une: 'o', extra: '--deep-review-fable' },
});

/** «<paso> (`set-models <trabajo>=max` …)» para el aviso del nivel máximo. */
function comoSubir(s) {
  const t = TRABAJO_DEL_PASO[s.id];
  if (!t) return `${s.name} (hoy no se sube por pedido)`;
  const cmds = t.trabajos.map((x) => `\`set-models ${x}=max\``);
  if (t.extra) cmds.push(t.extra);
  return `${s.name} (${cmds.join(` ${t.une} `)})`;
}

/**
 * El nivel del paso del modo como modelo de Claude: `max` (Fable) sin el pedido del dev baja a `strong`. → `{ level,
 * model, pedido }` (`pedido` = el nivel que traía el modo). El aviso lo suma `avisarNivelMaximo` si ese nivel se usó.
 */
function modeLevel({ copia, step }) {
  const st = stepOf(copia, step);
  const pedido = st && M.isLevel(st.level) ? st.level : null;
  if (!pedido) return { level: null, model: null, pedido: null };
  const level = pedido === 'max' ? 'strong' : pedido;
  return { level, model: M.modelOf(level), pedido };
}

function avisarNivelMaximo(copia, warnings) {
  if (warnings.some((w) => w && w.key === 'mode:level-max')) return;
  const pasos = stepsWith(copia, 'level', 'max', { ids: true });
  warnings.push({ key: 'mode:level-max', message: `el modo pide el nivel máximo en ${pasos.map((s) => s.name).join(', ')}; corren en potente: el máximo lo pide el dev con marker.js, paso por paso: ${pasos.map(comoSubir).join('; ')}` });
}

/**
 * El esfuerzo de un paso: `max` sin el pedido del dev → `high` (avisado una vez); el techo de esfuerzo de la
 * organización; en Codex `max` → `xhigh`. → `{ esfuerzo_pedido, esfuerzo_lanzado }` (el lanzado, como lo recibe la
 * herramienta), o `{}` si el paso no trae esfuerzo.
 */
function effortFor({ copia, step, tool = 'claude', org = null, effortRequest = null, warnings = [] }) {
  const st = stepOf(copia, step);
  const pedido = st && M.EFFORTS.includes(st.effort) ? st.effort : null;
  if (!pedido) return {};
  let e = pedido;
  if (e === 'max' && effortRequest !== 'max') {
    e = 'high';
    if (!warnings.some((w) => w && w.key === 'mode:effort-max')) {
      warnings.push({ key: 'mode:effort-max', message: `el modo pide esfuerzo máximo en ${stepsWith(copia, 'effort', 'max').join(', ')}; corren en alto: el máximo lo pide el dev (\`marker.js set-effort max\`)` });
    }
  }
  const techo = M.effortCeilingOf(org);
  const capped = M.capEffort(e, techo);
  if (capped !== e && !warnings.some((w) => w && w.key === 'effort-ceiling')) {
    warnings.push({ key: 'effort-ceiling', message: `el esfuerzo ${e} pasa el techo de esfuerzo de la organización (${techo}): uso ${techo}` });
  }
  e = capped;
  if (toolOk(tool) === 'codex' && e === 'max') e = 'xhigh';
  return { esfuerzo_pedido: pedido, esfuerzo_lanzado: e };
}

/**
 * Un lanzamiento de un paso del modo (`type`: `validator`, `story-review`, `workflow`, `helper`). → `{ paso, agente,
 * herramienta, disponible }` y, si la herramienta lo deja fijar, `nivel`, `nivel_pedido`, `model` (el apodo de Claude,
 * por `resolveProviderModel`), `origin`, `effort`, `esfuerzo_pedido`, `esfuerzo_lanzado`.
 * opts: org · requests (pedido de la corrida) · flags (las banderas del pase) · effortRequest · heavy · warnings.
 */
function resolveStep({ copia, step, type, agent, tool = 'claude', org = null, requests = null, flags = {}, heavy = false, effortRequest = null, warnings = [] }) {
  const t = toolOk(tool);
  const base = { paso: step, agente: agent, herramienta: t };
  if (!supports(t, type)) return { ...base, disponible: unavailable(t) };
  const lv = modeLevel({ copia, step });
  let r;
  if (step === 'adversarial-pass') r = M.resolveAdversarial({ org, requests, flags, heavy, modeModel: lv.model, warnings });
  else if (type === 'story-review') r = M.resolveStoryReview({ org, requests, modeModel: lv.model, warnings });
  else {
    // el validador, la revisión del plan y el ayudante: pedido por nombre ?? nivel del modo, con el techo
    const req = isObject(requests) ? requests : {};
    const pedido = M.isModel(req[agent]);
    const model = pedido ? req[agent] : lv.model;
    const ceiling = M.ceilingOf(org);
    const capped = M.capAt(model, ceiling);
    if (capped !== model) warnings.push({ key: pedido ? `request:${agent}` : `mode:${step}`, message: pedido ? `pediste ${model}; el techo de la organización es ${ceiling}: uso ${ceiling} (${agent})` : `${stepName(step)} en ${model} pasa el techo de la organización (${ceiling}): uso ${ceiling}` });
    r = { model: capped, origin: pedido ? 'run' : 'mode' };
  }
  if (r.origin === 'mode' && lv.pedido === 'max') avisarNivelMaximo(copia, warnings);
  const model = M.resolveProviderModel({ provider: 'anthropic', model: r.model }).model || r.model;
  const ef = effortFor({ copia, step, tool: t, org, effortRequest, warnings });
  return { ...base, disponible: true, nivel: M.levelOf(model), nivel_pedido: r.origin === 'mode' ? lv.pedido : null, model, origin: r.origin,
    ...(ef.esfuerzo_lanzado ? { effort: ef.esfuerzo_lanzado, ...ef } : {}) };
}

/**
 * Los lanzamientos de los revisores de un set con modo: `{ <revisor>: { model, origin, first_round?, nivel, effort,
 * esfuerzo_pedido, esfuerzo_lanzado, disponible } }`; en una herramienta que no los deja fijar, `{ disponible }` solo.
 */
function reviewerLaunches({ copia, tool = 'claude', org = null, requests = null, costTier, tierOf, set = [], fullSet, iter, agentsDir, effortRequest = null, warnings = [] }) {
  const t = toolOk(tool);
  if (!supports(t, 'reviewers')) return Object.fromEntries(set.map((r) => [r, { disponible: unavailable(t) }]));
  const lv = modeLevel({ copia, step: 'reviewers' });
  const res = M.resolveReviewers({ org, requests, costTier, tierOf, set, fullSet, iter, agentsDir, modeModel: lv.model, warnings });
  const ef = effortFor({ copia, step: 'reviewers', tool: t, org, effortRequest, warnings });
  const out = {};
  for (const r of set) {
    const e = res[r];
    if (!e) continue;
    if (e.origin === 'mode' && lv.pedido === 'max') avisarNivelMaximo(copia, warnings);
    // lo que el modo pedía, sólo si el nivel salió del modo: una excepción o un pedido no son lo que el modo pedía
    out[r] = { ...e, nivel: M.levelOf(e.model), nivel_pedido: e.origin === 'mode' ? lv.pedido : null, disponible: true,
      ...(ef.esfuerzo_lanzado ? { effort: ef.esfuerzo_lanzado, ...ef } : {}) };
  }
  return out;
}

/**
 * La copia del modo de la corrida: la del registro aceptado de la rama del repo de la corrida, si su huella es la del
 * `workMode` del marcador. Sin `workMode`, null callado (todo como hoy). Con `workMode` y sin poder usar el registro (no
 * está aceptado, no se pudo leer o su huella es otra), null también, pero `onProblem` recibe el motivo: el modo estaba
 * aceptado y la corrida va a lanzar como hoy. Nunca tira.
 */
function copiaDeLaCorrida(marker, { casa, log, onProblem } = {}) {
  const wm = marker && marker.workMode;
  if (!wm) return null;
  const decir = (motivo) => { if (typeof onProblem === 'function') onProblem(`el modo «${wm.nombre || wm.id}» está en el marcador, pero ${motivo}: los lanzamientos van como hoy`); };
  try {
    if (!marker.repoPath) { decir('el marcador no dice el repo de la ejecución'); return null; }
    const reg = require('./run-mode.js').modeOf({ repo: marker.repoPath, tanda: wm.tanda == null ? null : wm.tanda, ...(casa ? { casa } : {}), ...(log ? { log } : {}) });
    if (!reg) { decir('no encontré su registro aceptado en la rama (o no se pudo leer: gates.log, mode-read-failed)'); return null; }
    if (reg.huella_modo !== wm.huella_modo) { decir('su registro cambió desde que arrancó la ejecución (otra huella)'); return null; }
    if (!isObject(reg.copia)) { decir('su registro no trae la copia del modo'); return null; }
    return reg.copia;
  } catch (e) {
    decir(`no pude leer su registro (${String((e && e.message) || e).split('\n')[0]})`);
    return null;
  }
}

/** El paso de un agente lanzado con `Agent` en una corrida con modo: el validador y el revisor de la historia, o los revisores. */
function stepOfAgent(agent) {
  return agent === 'tycon-story-validator' || agent === M.STORY_REVIEWER ? 'validate-story' : 'reviewers';
}

/** Suma los renglones a `models-launched.jsonl` de la carpeta de la ejecución. Nunca tira: devuelve el error o null. */
function writeLaunches(runDir, rows) {
  if (!runDir || !rows || !rows.length) return null;
  try {
    fs.mkdirSync(runDir, { recursive: true });
    const ts = new Date().toISOString();
    fs.appendFileSync(path.join(runDir, LAUNCHES_FILE), rows.map((r) => JSON.stringify({ ts, ...r })).join('\n') + '\n');
    return null;
  } catch (e) { return String((e && e.message) || e); }
}

/**
 * Los renglones de `models-launched.jsonl`: `{ rows, problem }`. Sin archivo, `rows: []` y `problem: null` (no se lanzó
 * nada). Un archivo que está y no se puede leer, o con renglones rotos, deja `problem` con el motivo: «no pude leer»
 * no es «sin lanzamientos». Nunca tira.
 */
function readLaunches(runDir) {
  let text;
  try { text = fs.readFileSync(path.join(runDir, LAUNCHES_FILE), 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { rows: [], problem: null };
    return { rows: [], problem: `no pude leer ${LAUNCHES_FILE} (${(e && (e.code || e.message)) || e})` };
  }
  let rotos = 0;
  const rows = text.split('\n').filter((l) => l.trim())
    .map((l) => { try { const r = JSON.parse(l); if (r && typeof r === 'object') return r; } catch (_) { /* roto: se cuenta abajo */ } rotos += 1; return null; })
    .filter(Boolean);
  return { rows, problem: rotos ? `${rotos === 1 ? '1 renglón ilegible' : `${rotos} renglones ilegibles`} en ${LAUNCHES_FILE}` : null };
}

/** El renglón del archivo para un lanzamiento ya resuelto. */
const launchRow = (l) => ({ paso: l.paso, agente: l.agente, herramienta: l.herramienta, nivel: l.nivel || null, nivel_pedido: l.nivel_pedido || null,
  modelo: l.model || null, esfuerzo_pedido: l.esfuerzo_pedido || null, esfuerzo_lanzado: l.esfuerzo_lanzado || null, disponible: l.disponible });

// --- el renglón del pedido -----------------------------------------------------------------------------------------------

const LEVEL_TEXT = Object.freeze({ economy: 'económico', balanced: 'equilibrado', strong: 'potente', max: 'máximo' });
const EFFORT_TEXT = Object.freeze({ low: 'bajo', medium: 'medio', high: 'alto', max: 'máximo', xhigh: 'máximo' });
const SESSION_DONE = 'lo fijó el dev en su sesión (esfuerzo: no se sabe)';
const NOT_HERE = Object.freeze({
  codex: 'no disponible en Codex: modelo del despliegue, esfuerzo de Codex',
  cursor: 'no disponible en Cursor: el modelo y el esfuerzo los eligió Cursor',
});
const frase = (nivel, esfuerzo) => `${LEVEL_TEXT[nivel] || nivel || '?'}${esfuerzo ? `, esfuerzo ${EFFORT_TEXT[esfuerzo] || esfuerzo}` : ''}`;

/**
 * El renglón del gancho de la misma vuelta que `row`: el primer lanzamiento de ese agente en ese paso desde que el arnés
 * dio `row` y antes del renglón siguiente del mismo agente (la vuelta siguiente). Sin hora en el renglón, ninguno.
 */
function vistoEnSuVuelta(row, rows, hookLines) {
  const t = Date.parse(row.ts || '');
  if (!Number.isFinite(t)) return null;
  const siguientes = rows.filter((x) => x !== row && x.agente === row.agente && x.paso === row.paso).map((x) => Date.parse(x.ts || '')).filter((x) => Number.isFinite(x) && x > t);
  const hasta = siguientes.length ? Math.min(...siguientes) : Infinity;
  return (hookLines || []).filter((h) => h && h.advisor === row.agente && h.paso === row.paso)
    .map((h) => ({ h, at: Date.parse(h.ts || '') })).filter((x) => Number.isFinite(x.at) && x.at >= t && x.at < hasta)
    .sort((a, b) => a.at - b.at).map((x) => x.h)[0] || null;
}

/** Lo que se lanzó de un renglón, cruzado con el gancho de su vuelta si es un `Agent` de Claude Code: si difieren, vale el gancho. */
function lanzadoDe(row, hookLines, rows = [row]) {
  let nivel = row.nivel;
  let esfuerzo = row.esfuerzo_lanzado;
  let nota = '';
  const visto = row.herramienta === 'claude' && WHO[row.paso] === 'agente' && LAUNCH_TYPES[row.paso].some((x) => x === 'validator' || x === 'reviewers')
    ? vistoEnSuVuelta(row, rows, hookLines) : null;
  if (visto) {
    const hNivel = M.levelOf(visto.model) || null;
    // un esfuerzo que no es de los conocidos (un registro viejo, o escrito a mano) no se copia al pedido
    const hEsf = EFFORT_TEXT[visto.esfuerzo] ? visto.esfuerzo : null;
    if (hNivel !== (nivel || null) || hEsf !== (esfuerzo || null)) {
      nota = ` (lo vio el gancho; el arnés había dado ${frase(nivel, esfuerzo)})`;
      nivel = hNivel;
      esfuerzo = hEsf;
    }
  }
  // lo que el modo pedía y no corrió (el máximo sin el pedido del dev, o el techo): «máximo» solo es el esfuerzo
  const bajoNivel = !nota && row.nivel_pedido && row.nivel_pedido !== nivel;
  const bajoEsf = !nota && row.esfuerzo_pedido && EFFORT_TEXT[row.esfuerzo_pedido] !== EFFORT_TEXT[esfuerzo];
  let pidio = '';
  if (bajoNivel && bajoEsf) pidio = ` (el modo pedía el nivel ${LEVEL_TEXT[row.nivel_pedido]} y esfuerzo ${EFFORT_TEXT[row.esfuerzo_pedido]})`;
  else if (bajoNivel) pidio = ` (el modo pedía el nivel ${LEVEL_TEXT[row.nivel_pedido]})`;
  else if (bajoEsf) pidio = ` (el modo pedía ${EFFORT_TEXT[row.esfuerzo_pedido]})`;
  return `${frase(nivel, esfuerzo)}${nota}${pidio}`;
}

/**
 * El bloque «Modelo y esfuerzo:» del pedido: un renglón por paso prendido que no sea de la máquina ni de una persona.
 * `rows`: los de `models-launched.jsonl` de la ejecución; `hookLines`: el registro del gancho de esa sesión; `problem`:
 * el de `readLaunches` (el archivo no se pudo leer entero). Nunca dice que corrió con algo que el arnés no lanzó, ni
 * «sin lanzamientos anotados» cuando no pudo leerlos.
 */
function prBlock({ copia, tool = 'claude', rows = [], hookLines = [], problem = null }) {
  const lines = ['Modelo y esfuerzo:'];
  const sinRenglones = problem ? `no medido (${problem})` : 'sin lanzamientos anotados';
  // sin herramienta (no hay lanzamientos anotados de los que sacarla), los pasos de agente dicen «sin lanzamientos
  // anotados»: lo que diga el renglón no depende de quién lo arma
  const conocida = tool != null;
  const t = toolOk(tool);
  // un revisor que Codex lanzó sin -m (reviewers-run lo anota después) reemplaza el renglón anterior del mismo revisor:
  // el nivel que había dado `advisors` no corrió
  const reemplazados = new Set();
  for (const s of rows) {
    if (!s || !s.lanzado_sin_modelo) continue;
    const previo = rows.filter((x) => x && x !== s && !x.lanzado_sin_modelo && x.agente === s.agente && x.paso === s.paso && String(x.ts || '') <= String(s.ts || '')).pop();
    if (previo) reemplazados.add(previo);
  }
  // cada renglón con su herramienta: una corrida con renglones de dos herramientas dice cada uno con la suya
  const textoDe = (x, delPaso) => {
    if (x.disponible !== true) return NOT_HERE[toolOk(x.herramienta)] || (typeof x.disponible === 'string' ? x.disponible : 'no disponible');
    if (x.lanzado_sin_modelo) return `modelo del perfil de Codex${x.esfuerzo_lanzado ? `, esfuerzo ${EFFORT_TEXT[x.esfuerzo_lanzado] || x.esfuerzo_lanzado}` : ''}`;
    return lanzadoDe(x, hookLines, delPaso);
  };
  for (const r of runnersFor(copia, { tool: t })) {
    if (r.quien === 'maquina' || r.quien === 'persona') continue;
    const delPaso = rows.filter((x) => x && x.paso === r.paso && !reemplazados.has(x));
    let texto;
    if (r.quien === 'sesion' || (r.quien === 'ayudante' && !delPaso.length)) texto = SESSION_DONE;
    else if (!conocida && !delPaso.length) texto = sinRenglones;
    else if (!delPaso.length) texto = r.disponible !== true ? (NOT_HERE[t] || String(r.disponible)) : sinRenglones;
    else texto = [...new Set(delPaso.map((x) => textoDe(x, delPaso)))].join('; ');
    lines.push(`  · ${r.nombre}: ${texto}`);
  }
  // con renglones leídos y otros rotos, lo leído se muestra y lo que faltó se dice
  if (problem && rows.length) lines.push(`  · ojo: ${problem}; puede faltar algún lanzamiento`);
  return lines;
}

module.exports = {
  TOOLS, TOOL_NAMES, TOOL_SUPPORT, WHO, LAUNCH_TYPES, LAUNCHES_FILE,
  toolOf, unavailable, runnersFor, modeLevel, effortFor, resolveStep, reviewerLaunches, copiaDeLaCorrida, stepOfAgent,
  writeLaunches, readLaunches, launchRow, prBlock,
};
