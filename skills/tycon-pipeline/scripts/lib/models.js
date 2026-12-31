'use strict';
/**
 * lib/models.js — el modelo de cada trabajo del pipeline.
 *
 * POR QUÉ EXISTE: el modelo de cada trabajo estaría escrito a mano en seis lugares (el `model:` de cada revisor, las
 * tablas de pipeline.js, el portón del pase adversarial, la regla de los ayudantes, la sugerencia de sesión y las
 * equivalencias de Codex) y ninguna organización lo podría elegir. Por eso:
 *   - los valores de hoy viven acá (`DEFAULTS`, `TIERS`); el `model:` de cada `agents/*.md`, el `MODEL` de
 *     adversarial-verify.workflow.js y el valor por defecto de build/generate.js son copias que verifica una prueba;
 *   - una organización los cambia en `team-repos.json → models` (lector scripts/lib/team-repos.js) y este módulo es el
 *     ÚNICO que la lee (`readOrgModels`): el pipeline, el control de lanzamientos, el despliegue de Codex y la paridad;
 *   - con `mandatory_ceiling: true` el `ceiling` es un techo: nada lo pasa, se baja y se avisa (nunca frena);
 *   - la organización escribe niveles neutros (`LEVELS`) o los nombres de Claude; `readOrgModels`
 *     devuelve siempre modelos de Claude, así lo que decide no cambia;
 *   - qué modelo es cada nivel en cada proveedor (`PROVIDERS`) lo dice `resolveProviderModel`, el único traductor: la
 *     tabla de la organización (`models.providers`), o la de siempre (Anthropic fija, OpenAI de build/equivalences.json,
 *     Ollama y Cursor `inherit`), con la lista de permitidos (`models.allowed`). El techo se aplica antes.
 *
 * LA PRECEDENCIA, para un revisor r (y un trabajo t):
 *   base(r)  = pedido(r) ?? pedido(reviewers) ?? org.reviewer[r] ?? org.reviewers ?? defaultFor(r)
 *   base(t)  = pedido(t) ?? org[t] ?? DEFAULTS[t]
 *   vuelta>1 = first_round por encima de reviewers_reloop → reviewers_reloop; si no, first_round
 *   final(x) = con techo y x por encima → el techo (y un aviso, una vez por corrida)
 * `pedido` = lo que el dev pidió para la corrida (`marker.js set-models`) y las banderas de hoy (--cost-tier, …).
 *
 * CON UN MODO DE TRABAJO (lib/step-runners.js), el nivel del paso del modo (`modeModel`) entra después del
 * pedido y de la excepción del revisor (`org.reviewer[r]`, `DEFAULTS.reviewer[r]`) y reemplaza a `org.reviewers`,
 * `reviewers_reloop`, el `.md` del revisor, `adversarial.model`/`heavy` y `adversarial.story`. Sin `modeModel`, nada
 * cambia. El esfuerzo tiene su propio techo (`effort_ceiling`, sólo con `mandatory_ceiling: true`): `effortCeilingOf`.
 *
 * Nada de esto lee la máquina salvo `readOrgModels` y `defaultFor` (el `.md` instalado de un revisor): las funciones
 * que deciden reciben la configuración por argumento, así las pruebas nunca ven la de la máquina.
 */

const fs = require('fs');
const path = require('path');

/** El vocabulario, en orden: haiku < sonnet < opus < fable. `team-repos.js` tiene su copia (T21 las compara). */
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const HAIKU = MODELS[0];
const SONNET = MODELS[1];
const OPUS = MODELS[2];
const FABLE = MODELS[3];

/**
 * Los niveles que escribe la organización, en el mismo orden que `MODELS`: cada nivel es el modelo de su
 * posición. `team-repos.js` tiene su copia (T21 las compara).
 */
const LEVELS = ['economy', 'balanced', 'strong', 'max'];
const isLevel = (v) => LEVELS.includes(v);
/** El modelo de Claude de un nivel; un modelo queda como está; otra cosa, null. */
const modelOf = (v) => (isLevel(v) ? MODELS[LEVELS.indexOf(v)] : MODELS.includes(v) ? v : null);
/** El nivel de un modelo de Claude; un nivel queda como está; otra cosa, null. */
const levelOf = (v) => (MODELS.includes(v) ? LEVELS[MODELS.indexOf(v)] : isLevel(v) ? v : null);
/**
 * El identificador de cada modelo de Claude en la API de Anthropic. Las herramientas aceptan el apodo; la API, no: lo
 * usa quien llama a la API directo (la propuesta del modelo de la noche).
 */
const ANTHROPIC_API_IDS = Object.freeze({ haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', fable: 'claude-fable-5-1' });
/** El identificador de la API de un apodo o un nivel; un identificador ya escrito queda como está. */
const anthropicApiId = (v) => { const m = modelOf(v); return m ? ANTHROPIC_API_IDS[m] : v; };
/**
 * Los proveedores de modelos, en orden: de quién es el modelo de cada nivel (`models.providers.<proveedor>.<nivel>`).
 * `team-repos.js` tiene su copia (T6 las compara). La tabla de Anthropic es fija (el alias de cada nivel).
 */
const PROVIDERS = ['anthropic', 'openai', 'ollama', 'cursor'];
const isProvider = (v) => PROVIDERS.includes(v);
/** «el modelo del dev»: sin modelo pedido, cada herramienta usa el suyo (la sesión, el config.toml, el «Auto» de Cursor). */
const INHERIT = 'inherit';
// las claves de `models` que no son modelos de Claude: la traducción no las toca
const PROVIDER_KEYS = ['providers', 'allowed', 'nightly'];
/** `models` con cada nivel pasado a su modelo de Claude (lo demás, tal cual; un comentario, «_…», no se toca). */
function toClaudeModels(v, top = true) {
  if (typeof v === 'string') return isLevel(v) ? modelOf(v) : v;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k.startsWith('_') || (top && PROVIDER_KEYS.includes(k)) ? x : toClaudeModels(x, false)]));
}

/** Los valores de hoy: sin configuración, cada trabajo usa éstos. */
const DEFAULTS = {
  reviewers: SONNET,
  reviewer: { 'tycon-spec-first-checker': OPUS },
  reviewers_reloop: SONNET,
  // `story`: el revisor de historias, que lee la historia antes de programar (una pasada, sin correr código)
  adversarial: { model: SONNET, heavy: OPUS, story: SONNET },
  helpers: HAIKU,
  // una story pesada sugiere opus: el arnés no sugiere fable solo; una organización lo elige con models.session.heavy
  session: { low: SONNET, normal: OPUS, heavy: OPUS },
};

/** El modelo de cada tier de costo de un revisor (lo que en pipeline.js era TIER_TO_MODEL). */
const TIERS = { lean: HAIKU, standard: SONNET, deep: OPUS };

const REVIEWER_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** El esfuerzo de un paso del modo, en orden, y los techos de esfuerzo que acepta la organización (`team-repos.js` tiene su copia de los techos). */
const EFFORTS = ['low', 'medium', 'high', 'max'];
const EFFORT_CEILINGS = ['low', 'medium', 'high'];
const JOBS = ['reviewers', 'reviewers_reloop', 'adversarial', 'helpers'];

const rank = (m) => MODELS.indexOf(m);
const isModel = (m) => MODELS.includes(m);
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** `m` recortado al techo: si `ceiling` existe y `m` lo pasa, el techo. */
function capAt(m, ceiling) {
  if (!ceiling || !isModel(m)) return m;
  return rank(m) > rank(ceiling) ? ceiling : m;
}

/** El techo de una configuración ya validada: sólo con `mandatory_ceiling: true`. */
function ceilingOf(org) {
  return isObject(org) && org.mandatory_ceiling === true && isModel(org.ceiling) ? org.ceiling : null;
}

/** El techo de esfuerzo de una configuración ya validada: sólo con `mandatory_ceiling: true`. */
function effortCeilingOf(org) {
  return isObject(org) && org.mandatory_ceiling === true && EFFORT_CEILINGS.includes(org.effort_ceiling) ? org.effort_ceiling : null;
}

/** `e` recortado al techo de esfuerzo: si `ceiling` existe y `e` lo pasa, el techo. */
function capEffort(e, ceiling) {
  if (!ceiling || !EFFORTS.includes(e)) return e;
  return EFFORTS.indexOf(e) > EFFORTS.indexOf(ceiling) ? ceiling : e;
}

/** La carpeta `agents/` de donde se leen los `.md` instalados: la misma que traduce generate.js. */
function agentsDirDefault() {
  // la misma precedencia que los paquetes (packs.js, dirAgentes): TYCON_AGENTS_DIR primero
  if (process.env.TYCON_AGENTS_DIR) return process.env.TYCON_AGENTS_DIR;
  try {
    const { resolveSkillsDirs } = require(path.resolve(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'skills-dir.js'));
    return path.join(resolveSkillsDirs().repo, 'agents');
  } catch (_) {
    return path.resolve(__dirname, '..', '..', '..', '..', 'agents');
  }
}

/**
 * El `.md` de un revisor: en la carpeta de agentes de la raíz o, si no está ahí, en la de un paquete del mismo árbol
 * (`packs/<p>/agents/`: un paquete puede traer sus agentes). null si no está en ninguna.
 */
const LOOKUP_PROBLEMS = new Set();
function agentFile(name, agentsDir) {
  if (!REVIEWER_NAME.test(String(name || ''))) return null;
  const root = agentsDir || agentsDirDefault();
  const own = path.join(root, `${name}.md`);
  if (fs.existsSync(own)) return own;
  // los paquetes donde los busca el cargador (`TYCON_PACKS_DIR`, o `packs/` del mismo árbol), cada uno con su carpeta de
  // agentes declarada en su manifiesto (`agents`, por defecto `agents`)
  const packsDir = process.env.TYCON_PACKS_DIR || path.join(path.dirname(root), 'packs');
  let packs = [];
  // lo que no se pudo leer queda anotado (`lookupProblems`): «no pude mirar» no es «no existe», y la resolución lo avisa
  try { packs = fs.readdirSync(packsDir).sort(); } catch (e) { packs = []; if (!e || e.code !== 'ENOENT' || process.env.TYCON_PACKS_DIR) LOOKUP_PROBLEMS.add(`no se pudo leer la carpeta de paquetes ${packsDir} (${(e && e.code) || e}): los revisores de un paquete no se encuentran`); }
  for (const p of packs) {
    let sub = 'agents';
    // (una carpeta que sale del paquete —absoluta, con «..» o tramos vacíos— no se sigue: el cargador la da por rota)
    const mf = path.join(packsDir, p, 'pack.json');
    if (fs.existsSync(mf)) {
      try { const j = JSON.parse(fs.readFileSync(mf, 'utf8')); if (j && typeof j.agents === 'string' && j.agents && !path.isAbsolute(j.agents) && !j.agents.includes('\\') && !j.agents.split('/').some((t) => t === '..' || t === '')) sub = j.agents; }
      catch (e) { LOOKUP_PROBLEMS.add(`no se pudo leer ${mf} (${(e && e.message) || e}): sus revisores se buscan en su carpeta agents/`); }
    }
    const f = path.join(packsDir, p, sub, `${name}.md`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** El `model:` del frontmatter del `.md` de un revisor, o null. */
function frontmatterModel(name, { agentsDir } = {}) {
  if (!REVIEWER_NAME.test(String(name || ''))) return null;
  try {
    const file = agentFile(name, agentsDir);
    if (!file) return null;
    const src = fs.readFileSync(file, 'utf8');
    const fm = (src.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
    const m = (fm.match(/^model:\s*["']?([\w.-]+)/m) || [])[1];
    return isModel(m) ? m : null;
  } catch (_) { return null; }
}

/** El valor de hoy de un revisor: `DEFAULTS.reviewer`, si no el `model:` de su `.md`, si no `DEFAULTS.reviewers`. */
function defaultFor(name, opts = {}) {
  return DEFAULTS.reviewer[name] || frontmatterModel(name, opts) || DEFAULTS.reviewers;
}

/** Si el revisor existe en este arnés (tiene su `.md` o está en las tablas de hoy). */
function reviewerExists(name, opts = {}) {
  if (DEFAULTS.reviewer[name]) return true;
  try { return agentFile(name, opts.agentsDir) !== null; } catch (_) { return false; }
}

/**
 * Recorta al techo y anota el aviso. `que` describe el valor («tycon-spec-first-checker», «el pase en una story
 * pesada»); un pedido del dev dice «pediste <x>».
 */
function aplicarTecho(model, ceiling, { key, que, pedido }, warnings) {
  const final = capAt(model, ceiling);
  if (final !== model) {
    warnings.push({
      key,
      message: pedido
        ? `pediste ${model}; el techo de la organización es ${ceiling}: uso ${ceiling}${que ? ` (${que})` : ''}`
        : `${que} en ${model} pasa el techo de la organización (${ceiling}): uso ${ceiling}`,
    });
  }
  return final;
}

/**
 * Los modelos de los revisores de un set: `{ <revisor>: { model, origin, first_round? } }`.
 * opts: org (models validado o null) · requests (`marker.modelRequests.values`) · costTier (`lean`|`deep`|…) ·
 * tierOf(revisor) (el tier de costo de hoy) · iter · agentsDir · warnings (se le suman los avisos).
 */
function resolveReviewers({ org, requests, costTier, tierOf, set, fullSet, iter, agentsDir, modeModel, warnings = [] }) {
  const corrida = fullSet || set || [];
  const o = isObject(org) ? org : {};
  const req = isObject(requests) ? requests : {};
  const ceiling = ceilingOf(o);
  const orgRev = isObject(o.reviewer) ? o.reviewer : {};
  const out = {};
  for (const r of set || []) {
    let model;
    let origin;
    let pedido = false;
    if (costTier === 'deep') { model = TIERS.deep; origin = 'run'; pedido = true; }
    else if (isModel(req[r])) { model = req[r]; origin = 'run'; pedido = true; }
    else if (isModel(req.reviewers)) { model = req.reviewers; origin = 'run'; pedido = true; }
    else if (costTier === 'lean' && tierOf && tierOf(r) === 'lean') { model = TIERS.lean; origin = 'run'; pedido = true; }
    else if (isModel(orgRev[r])) { model = orgRev[r]; origin = 'organization-reviewer'; }
    // con modo, la excepción de hoy (`DEFAULTS.reviewer`) y después el nivel del paso del modo
    else if (isModel(modeModel) && DEFAULTS.reviewer[r]) { model = DEFAULTS.reviewer[r]; origin = 'default-reviewer'; }
    else if (isModel(modeModel)) { model = modeModel; origin = 'mode'; }
    else if (isModel(o.reviewers)) { model = o.reviewers; origin = 'organization'; }
    else { model = defaultFor(r, { agentsDir }); origin = 'default'; }
    // un solo valor (el pedido, `models.reviewers` o el nivel del modo) es un solo aviso, no uno por revisor (avisa una vez)
    const general = !pedido && origin === 'organization';
    const delModo = !pedido && origin === 'mode';
    const first = aplicarTecho(model, ceiling, {
      key: pedido ? 'request:reviewers' : (general ? 'organization:reviewers' : delModo ? 'mode:reviewers' : `reviewer:${r}`),
      que: general ? 'models.reviewers' : delModo ? 'el nivel del modo para los revisores' : r, pedido,
    }, warnings);
    const entry = { model: first, origin };
    if (iter && iter > 1) {
      // las vueltas siguientes: un tope; con --cost-tier deep no bajan
      // con modo, el nivel del modo reemplaza al tope de las vueltas siguientes (el pedido sigue ganando)
      const reloop = isModel(req.reviewers_reloop) ? req.reviewers_reloop : isModel(modeModel) ? modeModel
        : (isModel(o.reviewers_reloop) ? o.reviewers_reloop : DEFAULTS.reviewers_reloop);
      const tope = capAt(reloop, ceiling);
      entry.model = costTier === 'deep' || rank(first) <= rank(tope) ? first : tope;
      entry.first_round = first;
    }
    out[r] = entry;
  }
  // un pedido o una entrada de la organización para un revisor que no está en la corrida / no existe
  for (const r of Object.keys(req)) {
    // los agentes de otros pasos se piden por su nombre y corren fuera del set de revisores (el validador y el revisor de
    // historias en «Validar la historia», adversarial-verify en «Revisar el plan»): no son un pedido perdido
    if (!JOBS.includes(r) && !STEP_AGENTS.includes(r) && REVIEWER_NAME.test(r) && !corrida.includes(r)) {
      warnings.push({ key: `request-unused:${r}`, message: `pediste un modelo para \`${r}\`, que no está en el set de esta corrida: no se aplica` });
    }
  }
  for (const r of Object.keys(orgRev)) {
    if (!r.startsWith('__') && !reviewerExists(r, { agentsDir })) {
      warnings.push({ key: `unknown-reviewer:${r}`, message: `\`${r}\` no es un revisor de este arnés: no se usa` });
    }
  }
  return out;
}

/**
 * El modelo del pase adversarial. Fable no se ofrece nunca: sólo corre con el flag.
 * opts: org · requests · flags { fable, opus, ultracode } · heavy · warnings.
 * → `{ model, origin, reason, capped, fromFlag }`
 */
function resolveAdversarial({ org, requests, flags = {}, heavy, modeModel, warnings = [] }) {
  const o = isObject(org) ? org : {};
  const req = isObject(requests) ? requests : {};
  const adv = isObject(o.adversarial) ? o.adversarial : {};
  const ceiling = ceilingOf(o);
  let model;
  let origin;
  let reason;
  let pedido = false;
  if (flags.fable) { model = FABLE; origin = 'run'; reason = '--deep-review-fable (autorización explícita del user)'; pedido = true; }
  else if (flags.opus) { model = OPUS; origin = 'run'; reason = '--deep-review-opus'; pedido = true; }
  else if (flags.ultracode) { model = OPUS; origin = 'run'; reason = 'ultracode ON → hunters en Opus'; pedido = true; }
  else if (isModel(req.adversarial)) { model = req.adversarial; origin = 'run'; reason = `pedido de esta corrida (marker.js set-models) → ${req.adversarial}`; pedido = true; }
  else if (isModel(modeModel)) { model = modeModel; origin = 'mode'; reason = `${modeModel} (el nivel del paso en el modo de trabajo)`; }
  else if (heavy && isModel(adv.heavy)) { model = adv.heavy; origin = 'organization'; reason = `story pesada → ${adv.heavy} (configuración de la organización)`; }
  else if (!heavy && isModel(adv.model)) { model = adv.model; origin = 'organization'; reason = `${adv.model} (configuración de la organización)`; }
  else if (heavy) { model = DEFAULTS.adversarial.heavy; origin = 'default'; reason = `story pesada → ${DEFAULTS.adversarial.heavy} (valor de hoy)`; }
  else { model = DEFAULTS.adversarial.model; origin = 'default'; reason = `${DEFAULTS.adversarial.model} (valor de hoy)`; }
  const final = aplicarTecho(model, ceiling, { key: pedido ? 'request:adversarial' : origin === 'mode' ? 'mode:adversarial' : (heavy ? 'adversarial.heavy' : 'adversarial.model'), que: heavy && origin !== 'mode' ? 'el pase en una story pesada' : 'el pase adversarial', pedido }, warnings);
  if (final !== model) reason = pedido ? `pediste ${model}; el techo de la organización es ${ceiling} → ${final}` : `${reason}; el techo de la organización es ${ceiling} → ${final}`;
  // la pregunta de Fable ya no existe: la clave vieja de la organización se acepta y se avisa (una vez por sesión)
  if (Object.prototype.hasOwnProperty.call(adv, 'fable_question')) {
    warnings.push({ key: 'retired:adversarial.fable_question', message: '`models.adversarial.fable_question` ya no hace nada: el pase adversarial no ofrece Fable. Se puede sacar del perfil del equipo' });
  }
  return { model: final, origin, reason, capped: final !== model, fromFlag: !!(flags.fable || flags.opus || flags.ultracode) };
}

/** El nombre del revisor de historias: un pedido de la corrida para él se escribe con su nombre, como el de cualquier revisor. */
const STORY_REVIEWER = 'tycon-story-adversarial-reviewer';
/** Los agentes que se piden por su nombre y corren en un paso que no es el de los revisores (step-runners.js `resolveStep`). */
const STEP_AGENTS = Object.freeze(['tycon-story-validator', STORY_REVIEWER, 'adversarial-verify']);

/**
 * El modelo del revisor de historias: pedido por su nombre → `adversarial.story` de la organización → valor de hoy,
 * recortado al techo. → `{ model, origin, reason }`. No mira `adversarial.model` ni `heavy`: es otro trabajo.
 */
function resolveStoryReview({ org, requests, modeModel, warnings = [] } = {}) {
  const o = isObject(org) ? org : {};
  const req = isObject(requests) ? requests : {};
  const adv = isObject(o.adversarial) ? o.adversarial : {};
  let model;
  let origin;
  let reason;
  let pedido = false;
  if (isModel(req[STORY_REVIEWER])) { model = req[STORY_REVIEWER]; origin = 'run'; reason = `pedido de esta corrida → ${model}`; pedido = true; }
  else if (isModel(modeModel)) { model = modeModel; origin = 'mode'; reason = `${model} (el nivel del paso en el modo de trabajo)`; }
  else if (isModel(adv.story)) { model = adv.story; origin = 'organization'; reason = `${model} (models.adversarial.story de la organización)`; }
  else { model = DEFAULTS.adversarial.story; origin = 'default'; reason = `${model} (valor de hoy)`; }
  const ceiling = ceilingOf(o);
  const final = aplicarTecho(model, ceiling, { key: pedido ? 'request:adversarial.story' : 'adversarial.story', que: 'el revisor de historias', pedido }, warnings);
  if (final !== model) reason = `${reason}; el techo de la organización es ${ceiling} → ${final}`;
  return { model: final, origin, reason };
}

/** El modelo de los ayudantes sueltos (búsqueda/exploración): `{ model, origin }`. */
function resolveHelpers({ org, requests, warnings = [] }) {
  const o = isObject(org) ? org : {};
  const req = isObject(requests) ? requests : {};
  let model;
  let origin;
  let pedido = false;
  if (isModel(req.helpers)) { model = req.helpers; origin = 'run'; pedido = true; }
  else if (isModel(o.helpers)) { model = o.helpers; origin = 'organization'; }
  else { model = DEFAULTS.helpers; origin = 'default'; }
  return { model: aplicarTecho(model, ceilingOf(o), { key: pedido ? 'request:helpers' : 'helpers', que: 'los ayudantes', pedido }, warnings), origin };
}

/**
 * La sugerencia de modelo de la sesión. `band` = `low` | `normal` | `heavy`; `today` = `{ recommended, also_ok }` de
 * hoy. Con `session` declarado, la de la organización y `also_ok: []`; con techo, recortada.
 */
function resolveSession({ org, band, today, warnings = [] }) {
  const o = isObject(org) ? org : {};
  const ses = isObject(o.session) ? o.session : {};
  const ceiling = ceilingOf(o);
  let recommended;
  let alsoOk;
  let origin;
  if (isModel(ses[band])) { recommended = ses[band]; alsoOk = []; origin = 'organization'; }
  else { recommended = today.recommended; alsoOk = today.also_ok.slice(); origin = 'default'; }
  recommended = aplicarTecho(recommended, ceiling, { key: `session.${band}`, que: `la sesión sugerida para una story ${band === 'low' ? 'liviana' : band === 'heavy' ? 'pesada' : 'común'}` }, warnings);
  if (ceiling) alsoOk = alsoOk.filter((m) => rank(m) <= rank(ceiling) && m !== recommended);
  return { recommended, also_ok: alsoOk, origin };
}

/** Todo junto (lo que usan las pruebas y quien quiera una sola llamada). */
function resolveModels({ org, requests, costTier, tierOf, set, iter, agentsDir, flags, heavy, band, today } = {}) {
  const warnings = [];
  const out = {
    reviewers: (() => {
      LOOKUP_PROBLEMS.clear();
      const r = resolveReviewers({ org, requests, costTier, tierOf, set, iter, agentsDir, warnings });
      for (const m of LOOKUP_PROBLEMS) warnings.push({ key: 'agents-lookup', message: m });
      return r;
    })(),
    adversarial: resolveAdversarial({ org, requests, flags, heavy, warnings }),
    helpers: resolveHelpers({ org, requests, warnings }),
    ceiling: ceilingOf(org),
    warnings,
  };
  if (band && today) out.session = resolveSession({ org, band, today, warnings });
  return out;
}

/**
 * El nombre del modelo de la sesión, en familia: el de Claude (familia o id completo, con o sin `[1m]`) o el de Codex
 * (las equivalencias al revés). Sin reconocerlo, null.
 */
function normalizeSessionModel(name, equivalences = {}) {
  if (!name || typeof name !== 'string') return null;
  const n = name.trim().toLowerCase().replace(/\[[^\]]*\]$/, '');
  if (isModel(n)) return n;
  for (const [fam, slug] of Object.entries(equivalences || {})) if (String(slug).toLowerCase() === n && isModel(fam)) return fam;
  const m = n.match(/^claude-(haiku|sonnet|opus|fable)\b/);
  return m ? m[1] : null;
}

/** Lo que dice `publicName` de un modelo del que no se sabe el nivel. */
const NO_LEVEL = 'modelo sin nivel conocido';

/**
 * Cómo se nombra un modelo en algo que se sube a un repo (un commit, una constancia). Es la única que contesta si se puede:
 * quien lo escribe le pasa el modelo y pone lo que devuelve. En la nube de Claude la sesión tiene prohibido nombrarlo ahí:
 * da su nivel o, si no tiene uno conocido, lo dice (`NO_LEVEL`): un hueco se leería como que no hubo modelo. En cualquier
 * otro lado, el modelo tal cual; sin modelo, lo que vino. La señal es la que documenta Claude Code: `CLAUDE_CODE_REMOTE`
 * vale `true` en una sesión de la nube.
 */
function publicName(model, env = process.env) {
  if (!model || !env || env.CLAUDE_CODE_REMOTE !== 'true') return model;
  return levelOf(normalizeSessionModel(model)) || levelOf(model) || NO_LEVEL;
}

/** Por qué la tabla de Cursor se guarda y no se aplica: todavía no se midió cómo pedirle un modelo por orden. */
const CURSOR_NOT_APPLIED = 'Cursor está en prueba: no se midió cómo se pide un modelo por orden, así que el arnés no le pasa ninguno (usa su «Auto»)';

/**
 * El modelo de un nivel en un proveedor: el ÚNICO traductor (cada consumidor lo llama; ninguno arma su mapa).
 * opts: org (`models` ya leído por `readOrgModels`) · provider · level, o model (el alias de Claude que el pipeline ya
 * resolvió, techo incluido: acá no se recorta) · equivalences (`build/equivalences.json → models`, para OpenAI) ·
 * warnings (se le suma, una sola vez por clave, el aviso de un modelo fuera de la lista de permitidos).
 * → `{ model, level, origin, applied, reason?, outside? }`. `model` = el nombre del proveedor o `inherit` (el del dev);
 * `origin` = `organization` (la tabla) | `default` (Anthropic fija, OpenAI de las equivalencias, el resto `inherit`);
 * `outside` = el modelo de la tabla que la lista no trae (y por eso `inherit`); `applied: false` sólo en Cursor.
 */
function resolveProviderModel({ org, provider, level, model, equivalences, warnings = [] } = {}) {
  const lvl = isLevel(level) ? level : levelOf(level || model);
  const out = { model: null, level: lvl, origin: 'default', applied: provider !== 'cursor' };
  if (provider === 'cursor') out.reason = CURSOR_NOT_APPLIED;
  if (!lvl || !isProvider(provider)) return out;
  const o = isObject(org) ? org : {};
  const tabla = provider !== 'anthropic' && isObject(o.providers) && isObject(o.providers[provider]) ? o.providers[provider] : null;
  if (tabla && typeof tabla[lvl] === 'string') { out.model = tabla[lvl]; out.origin = 'organization'; }
  else if (provider === 'anthropic') out.model = modelOf(lvl);
  else if (provider === 'openai') {
    const alias = modelOf(lvl);
    out.model = equivalences && typeof equivalences[alias] === 'string' && equivalences[alias] ? equivalences[alias] : INHERIT;
  } else out.model = INHERIT;
  const lista = isObject(o.allowed) && Array.isArray(o.allowed[provider]) && o.allowed[provider].length ? o.allowed[provider] : null;
  if (lista && out.model !== INHERIT && !lista.includes(out.model)) {
    const key = `allowed:${provider}:${out.model}`;
    if (!warnings.some((w) => w && w.key === key)) warnings.push({ key, message: `${out.model} no está entre los permitidos de ${provider}: uso el del dev` });
    out.outside = out.model;
    out.model = INHERIT;
  }
  return out;
}

/** El pedido del dev para un trabajo: `<trabajo>` válido (un trabajo o un nombre de revisor). */
function isJobName(job) {
  return JOBS.includes(job) || REVIEWER_NAME.test(String(job || ''));
}

/**
 * La configuración `models` de la organización, leída de `<dir>/team-repos.json` con el `team-repos.js` que se le pasa
 * (el del árbol que se está leyendo). → `{ declared, data, problem }`; nunca tira. `problem` = la línea «no pude leer…»:
 * un archivo que no es JSON, `sectionProblems.models`, o un lector que rechaza el archivo con `models` adentro. Sin
 * archivo o sin la clave: `declared: false` y sin problema (decisión 19: «no pude leer» nunca es «sin techo» callado).
 */
function readOrgModels({ dir, teamRepos } = {}) {
  const nada = { declared: false, data: null, problem: null };
  if (!dir) return nada;
  const file = path.join(dir, 'team-repos.json');
  let text = '';
  const decir = (primero) => {
    const techo = /mandatory_ceiling/.test(text) ? ': no sé si hay techo' : '';
    return { declared: false, data: null, problem: `no pude leer la configuración de la organización (${file}: ${primero}): uso los valores de hoy${techo}` };
  };
  // sin archivo no hay configuración; cualquier otro error al leerlo (permisos, una carpeta) se dice
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e && e.code === 'ENOENT' ? nada : decir((e && e.code) || String((e && e.message) || e));
  }
  try {
    const TR = teamRepos || require(path.join(dir, 'scripts', 'lib', 'team-repos.js'));
    const r = TR.parse(String(text).replace(/^﻿/, ''));
    const sec = r.sectionProblems && r.sectionProblems.models;
    if (sec && sec.length) return decir(`${sec[0].path}: ${sec[0].message}`);
    if (!r.ok) {
      const conModels = r.problems.find((p) => p.path === 'models' || String(p.path).startsWith('models.'));
      if (r.problems[0] && r.problems[0].path === '' ) return decir(r.problems[0].message);
      if (conModels) return decir(`${conModels.path}: ${conModels.message}`);
      // el archivo entero no vale por un problema ajeno a models: si trae `models`, eso que declaró (un techo, quizás)
      // no se aplica, y se dice (un techo no se pierde en silencio)
      let crudo = null;
      try { crudo = JSON.parse(String(text).replace(/^﻿/, '')); } catch (_) { crudo = null; }
      if (crudo && typeof crudo === 'object' && !Array.isArray(crudo) && crudo.models !== undefined) {
        const p = r.problems[0];
        return decir(`${p.path || '(el archivo)'}: ${p.message}`);
      }
      return nada;   // sin models: un problema ajeno lo reclaman el instalador y los avisos de arranque
    }
    if (!r.data || r.data.models === undefined) return nada;
    return { declared: true, data: toClaudeModels(r.data.models), problem: null };
  } catch (e) {
    return decir(String((e && e.message) || e).split('\n')[0]);
  }
}

module.exports = {
  STEP_AGENTS,
  MODELS, LEVELS, EFFORTS, EFFORT_CEILINGS, effortCeilingOf, capEffort, isLevel, modelOf, levelOf, ANTHROPIC_API_IDS, anthropicApiId, toClaudeModels, PROVIDERS, isProvider, INHERIT, DEFAULTS, TIERS, JOBS, rank, isModel, capAt, ceilingOf, frontmatterModel, defaultFor, reviewerExists,
  resolveReviewers, resolveAdversarial, resolveStoryReview, STORY_REVIEWER, resolveHelpers, resolveSession, resolveModels, normalizeSessionModel, publicName, isJobName,
  resolveProviderModel, CURSOR_NOT_APPLIED,
  readOrgModels, agentsDirDefault,
};
