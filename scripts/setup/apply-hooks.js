#!/usr/bin/env node
'use strict';
/**
 * apply-hooks.js — registra en `settings.json` los hooks de `scripts/setup/hooks-list.json`. Módulo y comando. Lo llaman los dos instaladores: `install-tycon-hooks.sh` (Mac y
 * Linux) y `install-tycon-hooks.ps1` (Windows). Ninguno de los dos lleva una lista propia.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────────────────────
 * Con una lista y un código propios en cada instalador (un bloque de Python en el `.sh` y uno de PowerShell en el
 * `.ps1`), los dos se desfasan sin que nada lo diga: el `.ps1` registraría menos controles que el `.sh`, entre los
 * que faltarían los frenos de comandos. Una lista y un aplicador no se pueden desfasar de sí mismos.
 *
 * ── QUÉ HACE ────────────────────────────────────────────────────────────────────────────────────────────────────
 *   1. decide qué hooks van (`decide`): cada uno por su `when` y la configuración del arnés (integraciones y perfil de
 *      instalación, leídos con scripts/lib/tycon-config.js), las variables de opt-in y la plataforma;
 *   2. saca lo reemplazado por los despachadores (`superseded`), las formas viejas (`legacy_fragments`) y lo apagado;
 *   3. registra cada hook una sola vez, en su lugar canónico (el orden de la lista), con el intérprete de su
 *      extensión (`.js` → node, `.sh` → bash, `.py` → python3), sin mover lo ajeno;
 *   4. no reescribe el archivo si no hay nada que cambiar; si escribe, lo hace atómico y con copia (salvo bajo
 *      `harness.js`, que ya tomó la suya: `TYCON_HARNESS_SNAPSHOT_DIR`).
 * Una lista rota o un `settings.json` que no es JSON NO se leen como «no hay hooks»: sale 1 nombrando el archivo y el
 * motivo, y no escribe nada. Un guion de la lista que no está en el disco se nombra; no se saltea callado.
 *
 * ── LAS DOS PLATAFORMAS (`--platform posix|windows`; sin la opción, la de la máquina) ───────────────────────────
 * Se conservan las dos reglas propias de cada plataforma, probadas por separado:
 *   · posix (el bloque de Python del `.sh`): un hook es «el mismo» si su comando nombra el MISMO ARCHIVO —por la ruta,
 *     por el enlace o con otra caja en un disco que no la distingue—; otra carpeta es otro hook.
 *     Normaliza el `git pull` de la línea de arranque y escribe `cleanupPeriodDays` y la variable de `env` del arnés.
 *   · windows (el bloque de PowerShell del `.ps1`): un hook es «el mismo» si su comando invoca la ruta del
 *     guion DENTRO DE SU REPO (`scripts/hooks/…` o `skills/…`), con cualquier raíz y cualquier intérprete (la carpeta
 *     se nombra por el clon, por el enlace o como `/c/…`). Con el Node propio del arnés, un `.sh` va detrás de ese
 *     Node y del lanzador `scripts/lib/run-sh-hook.js` (`<node.exe> "<lanzador>" [--gate] "<guion>"`), que busca el
 *     bash de Git en sus carpetas de instalación aunque no esté en el PATH de la sesión: con `bash` a secas, una sesión
 *     de Claude Code que arrancó antes de instalar Git lanza los hooks por PowerShell, no encuentra `bash` y FRENA todo.
 *     Sin el Node propio va `bash "<guion>"`. Un `.sh` con `\r\n` en el disco, o que no se pudo leer, no se
 *     registra. Lo que `platforms.windows: false` excluye no se toca.
 *     Un freno JS suelto antes de una herramienta va también por el lanzador con `--gate` (`<node> "<lanzador>" --gate
 *     "<guion>"`, o detrás del piso de Node sin el Node propio): PowerShell cambia el 2 de un freno por 1, y el
 *     lanzador niega con la respuesta «deny» y 0. Si un freno así no puede quedar en esa forma (falta el lanzador, o una
 *     ruta trae un carácter que un shell leería mal), no se escribe nada y sale 1 nombrándolo. La entrada única de los
 *     frenos de consola ya contesta así y no se envuelve.
 *     La ruta del lanzador y la del piso salen de la carpeta por la que se llamó al aplicador: una ya escrita que sólo
 *     cambia en las mayúsculas y lleva al mismo archivo queda como estaba (en Mac y Windows la carpeta del clon se
 *     puede escribir con otras letras, y la línea no se reescribe en cada instalación).
 *   · las dos: una ruta con `$`, acento grave o comilla doble no se escribe en un comando (lo lee un shell) y se dice.
 *
 * ── SALIDAS ─────────────────────────────────────────────────────────────────────────────────────────────────────
 *   --report-out <archivo>   el informe de texto que imprime el `.sh` (ADDED/EXISTED/REMOVED/MISSING/NORMALIZED/BACKUP)
 *   --json-out <archivo>     el mismo informe en JSON (lo lee el `.ps1`)
 *   TYCON_REPORT_PIECES      (variable) cada pieza que queda: `hook<TAB>settings<TAB><EVENTO>:<spec>`
 *   TYCON_PLAN_PIECES        (variable, sólo con --check) el plan: lo mismo con la acción
 *
 * Uso:  node scripts/setup/apply-hooks.js --skills <carpeta skills> [--settings <archivo>] [--check]
 *         [--platform posix|windows] [--hooks-dir <scripts/hooks>] [--list <hooks-list.json>]
 *         [--effects <install-effects.json>] [--report-out <archivo>] [--json-out <archivo>]
 * Sale 0 si aplicó (o, con --check, si pudo revisar); 1 si la lista, el settings.json o la escritura fallaron.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// La carpeta de los mods del arnés en CLAUDE_CODE_PLUGIN_DIRS. Se carga recién al escribir settings.json:
// hay quien carga este archivo solo, sin su carpeta, para usar sus funciones (count-hooks.js, los laboratorios).
let pluginDirs = null;
const PDmod = () => pluginDirs || (pluginDirs = require('./harness/plugin-dirs.js'));

const SETUP_DIR = __dirname;
const SCRIPTS_DIR = path.dirname(SETUP_DIR);

// `Notification` y `SessionEnd` sirven al aviso de espera: el pedido de permiso y la sesión que se cierra.
// `PermissionRequest` anota en el momento qué permiso se pide; su matcher nunca alcanza al cuadro de firmas.
// `SubagentStop` lee lo que contestó un revisor cuando termina (los revisores corren de fondo: el gancho de después de la
// herramienta vuelve al lanzar, sin la respuesta). `PostToolUseFailure` es el después de una herramienta que falló: en
// Claude Code un comando que sale distinto de 0 no manda `PostToolUse`. `StopFailure` reemplaza a `Stop` cuando el
// proveedor cortó el turno (provider-retry.js reanuda la sesión)
const EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'StopFailure', 'SessionStart', 'Notification', 'SessionEnd', 'PermissionRequest', 'SubagentStop'];
// `time:<integración>`: un hook de una integración de horas, que va sólo si es la elegida (los suma loadList de su
// manifiesto en integrations/)
const WHEN_RE = /^(always|integration:[a-z]+|time:[a-z0-9-]+|optin:TYCON_[A-Z_]+)$/;
// La carpeta de las integraciones del árbol, y su lector. Se carga al leer la lista (quien carga este archivo solo,
// sin su árbol, no tiene integraciones: la lista queda como está).
const INTEGRATIONS_DIR = path.join(SCRIPTS_DIR, '..', 'integrations');
// null sin la biblioteca; si está y no carga, `{ error }` (loadList lo dice: la integración elegida quedaría sin sus hooks)
const INTmod = () => {
  const lib = path.join(SCRIPTS_DIR, 'lib', 'integrations.js');
  try { return require(lib); } catch (e) { return fs.existsSync(lib) ? { error: e.code || e.message } : null; }
};
/** El spec `@int:<integración>/<ruta>` → `{ name, rel }`, o null. */
// La ruta, con la misma regla que el manifiesto (scripts/lib/integrations.js): sólo letras, números, «.», «-» y «_»
// separados por `/`, sin `..` ni `.`; así nada de una ruta de manifiesto sale de su carpeta ni llega a un comando.
function intSpec(spec) {
  const m = /^@int:([a-z0-9][a-z0-9-]*)\/([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)$/.exec(String(spec || ''));
  return m && !m[2].split('/').some((s) => s === '..' || s === '.') ? { name: m[1], rel: m[2] } : null;
}
// El informe de piezas (`TYCON_REPORT_PIECES`) lo lee quien lanzó este aplicador, y en una actualización desde una
// versión vieja ése es el programa viejo: su comprobación de salud resuelve la ruta de cada hook del informe y falla con
// un prefijo que no conoce (la versión vuelve sola, y en Windows nunca más actualiza). Un hook viaja en el informe sólo
// con un prefijo que entiende cualquier juez (sin prefijo, o los de esta lista, CONGELADA: es lo que entendía el juez
// más viejo en uso; agrandarla rompe a las versiones viejas) o uno que quien lo lanza declara en
// `TYCON_REPORT_HOOK_PREFIXES`. El hook igual queda registrado en settings.json: sólo no viaja.
const OLD_JUDGE_PREFIXES = Object.freeze(['@tcg:']);
// Lo mismo con el evento: el juez lee `<evento>:<ruta>` sólo con un evento de su lista, y con otro toma el id entero por
// la ruta. Viaja un evento de esta lista, CONGELADA (la del juez más viejo en uso), o uno que quien lo lanza declara en
// `TYCON_REPORT_HOOK_EVENTS`.
const OLD_JUDGE_EVENTS = Object.freeze(['PreToolUse', 'PostToolUse', 'SessionStart', 'SessionEnd', 'Stop', 'SubagentStop', 'UserPromptSubmit', 'Notification', 'PreCompact']);
function reportableHookId(id, env = process.env) {
  const ev = /^([A-Za-z]+):(?=.)/.exec(String(id));
  if (ev && !OLD_JUDGE_EVENTS.includes(ev[1]) && !String((env && env.TYCON_REPORT_HOOK_EVENTS) || '').split(',').map((s) => s.trim()).includes(ev[1])) return false;
  const spec = String(id).replace(/^[A-Za-z]+:(?=.)/, '');
  const m = /^(@[a-z0-9-]+:)/.exec(spec);
  if (!m || OLD_JUDGE_PREFIXES.includes(m[1])) return true;
  return String((env && env.TYCON_REPORT_HOOK_PREFIXES) || '').split(',').map((s) => s.trim()).includes(m[1]);
}
const NEEDS = new Set(['telegram-plugin']);
const STEP_RE = /^(all|[a-z][a-z0-9-]*)$/;
const EFFECTS = ['blocks', 'warns', 'records'];
const ASYNC_ALLOWED = true;
// el plazo más largo que acepta la lista para un gancho: un día
const MAX_TIMEOUT_S = 86400;

/**
 * Lo que la lista manda sobre un gancho propio, puesto sobre el gancho escrito: el modo de fondo (`async`), el que
 * despierta a la sesión (`asyncRewake`) y el plazo (`timeout`). Lo que la lista trae se escribe y lo que no trae se
 * borra: un plazo que quedó de una versión anterior hace que un freno que se agota deje pasar, y un freno que quedó de
 * fondo no frena. Sólo toca un gancho del arnés (el que la lista reconoce como suyo); lo ajeno no pasa por acá.
 * true si cambió algo.
 */
const LIST_RULED = Object.freeze(['async', 'asyncRewake', 'timeout']);
function withRewake(hookObj, h) {
  let changed = false;
  const want = { async: h.async === true ? true : undefined, asyncRewake: h.asyncRewake === true ? true : undefined, timeout: h.timeout };
  for (const k of LIST_RULED) {
    if (want[k] === undefined) { if (k in hookObj) { delete hookObj[k]; changed = true; } continue; }
    if (hookObj[k] !== want[k]) { hookObj[k] = want[k]; changed = true; }
  }
  return changed;
}

class ApplyError extends Error {}

// ── La lista ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** El matcher como conjunto: «Edit|Write» = «Write|Edit», y un nombre repetido cuenta una vez (el frozenset del Python). */
function normMatcher(m) {
  const parts = [...new Set(String(m || '').split(/[|,]/).map((x) => x.trim()).filter(Boolean))].sort();
  // «*» es lo mismo que sin filtro: Claude Code corre el grupo para todo
  return parts.includes('*') ? '' : parts.join('|');
}

/**
 * La forma de cada grupo de SessionStart (el único evento donde prender el gancho único vacía grupos), por filtro:
 * `{ "SessionStart\0<filtro normalizado>": { matcher, matcherFirst } }`; el grupo sin filtro también (`matcher: null`
 * sin la clave, «» o «*»). Un grupo sin `hooks` (mal formado) no cuenta.
 */
function groupShapes(hooks) {
  const out = {};
  const ev = 'SessionStart';
  for (const e of hooks && Array.isArray(hooks[ev]) ? hooks[ev] : []) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || !Array.isArray(e.hooks)) continue;
    const ks = Object.keys(e);
    const raw = typeof e.matcher === 'string' ? e.matcher : null;
    const key = `${ev}\0${normMatcher(raw)}`;
    if (!out[key]) out[key] = { matcher: raw, matcherFirst: raw !== null && ks.indexOf('matcher') < ks.indexOf('hooks') };
  }
  return out;
}

/** Los problemas de forma de la lista, uno por línea, nombrando el registro. Vacío = sana. */
function validateList(list) {
  const out = [];
  if (!list || typeof list !== 'object' || Array.isArray(list)) return ['la lista no es un objeto JSON'];
  if (!Array.isArray(list.hooks) || list.hooks.length === 0) out.push('falta `hooks` (un arreglo con al menos un registro)');
  for (const k of ['superseded', 'legacy_fragments']) {
    if (list[k] !== undefined && !(Array.isArray(list[k]) && list[k].every((x) => typeof x === 'string' && x))) out.push(`\`${k}\` tiene que ser un arreglo de textos`);
  }
  // `moved_to`: a qué hook pasó cada ruta reemplazada que se mudó (para volver a registrarlo si su ruta vieja ya no existe)
  if (list.moved_to !== undefined) {
    const mt = list.moved_to;
    if (!mt || typeof mt !== 'object' || Array.isArray(mt)) out.push('`moved_to` tiene que ser un objeto');
    else for (const [from, to] of Object.entries(mt)) {
      if (!(list.superseded || []).includes(from)) out.push(`moved_to: «${from}» no está en superseded`);
      if (typeof to !== 'string' || !(to.startsWith('@tcg:') || intSpec(to))) out.push(`moved_to: «${from}» lleva a un spec @tcg: o @int:`);
    }
  }
  const seen = new Set();
  (Array.isArray(list.hooks) ? list.hooks : []).forEach((h, i) => {
    const who = h && typeof h.spec === 'string' ? h.spec : `registro ${i}`;
    if (!h || typeof h !== 'object') { out.push(`${who}: no es un objeto`); return; }
    if (!EVENTS.includes(h.event)) out.push(`${who}: event «${h.event}» fuera del vocabulario (${EVENTS.join(', ')})`);
    if (typeof h.matcher !== 'string') out.push(`${who}: matcher tiene que ser un texto (vacío = sin matcher)`);
    if (typeof h.spec !== 'string' || !/\.(js|sh|py)$/.test(h.spec) || /["$`]/.test(h.spec)) out.push(`${who}: spec tiene que ser la ruta de un .js, .sh o .py, sin comillas ni $`);
    if (typeof h.label !== 'string' || !h.label) out.push(`${who}: falta label`);
    if (typeof h.when !== 'string' || !WHEN_RE.test(h.when)) out.push(`${who}: when «${h.when}» fuera del vocabulario (always · integration:<llave> · optin:<VARIABLE>)`);
    const optin = typeof h.when === 'string' && h.when.startsWith('optin:');
    if (optin && !['on', 'off'].includes(h.default)) out.push(`${who}: un opt-in lleva default on u off`);
    if (!optin && (h.default !== undefined || h.profile !== undefined || h.brake !== undefined || h.needs !== undefined)) out.push(`${who}: default/profile/brake/needs son sólo de un opt-in`);
    if (h.profile !== undefined && h.profile !== 'full-only') out.push(`${who}: profile sólo puede ser full-only`);
    // full-only describe un opt-in que nace PRENDIDO en full (en minimal, sólo con su variable en 1): con default off
    // `decide` no tendría qué hacer y lo prendería igual
    if (h.profile === 'full-only' && h.default !== 'on') out.push(`${who}: profile full-only va con default on (un opt-in que nace apagado no depende del perfil)`);
    if (h.brake !== undefined && h.brake !== true) out.push(`${who}: brake sólo puede ser true`);
    if (h.needs !== undefined && !NEEDS.has(h.needs)) out.push(`${who}: needs «${h.needs}» fuera del vocabulario (${[...NEEDS].join(', ')})`);
    if (h.override !== undefined && !(typeof h.override === 'string' && /^TYCON_[A-Z_]+$/.test(h.override) && String(h.when).startsWith('integration:'))) out.push(`${who}: override es una variable TYCON_ y sólo va en un hook de integración`);
    if (h.async !== undefined && (h.async !== true || !ASYNC_ALLOWED)) out.push(`${who}: async sólo puede ser true`);
    // el gancho de fondo que despierta a la sesión al terminar con 2 (el vigilante de la oficina) y su plazo en segundos
    if (h.asyncRewake !== undefined && h.asyncRewake !== true) out.push(`${who}: asyncRewake sólo puede ser true`);
    // el lanzador que va delante de un freno `.js` (scripts/hooks/<lanzador>): sin Node, decide por el terreno del freno
    if (h.launcher !== undefined && !(h.launcher === 'node-missing-launcher.sh' && typeof h.spec === 'string' && h.spec.startsWith('@tcg:') && h.spec.endsWith('.js'))) out.push(`${who}: launcher sólo puede ser node-missing-launcher.sh, delante de un .js del arnés`);
    if (h.timeout !== undefined && !(Number.isInteger(h.timeout) && h.timeout > 0 && h.timeout <= MAX_TIMEOUT_S)) out.push(`${who}: timeout es un entero de segundos entre 1 y ${MAX_TIMEOUT_S}`);
    if (!h.platforms || typeof h.platforms !== 'object' || typeof h.platforms.windows !== 'boolean') out.push(`${who}: falta platforms.windows (true o false)`);
    // en qué pasos del pipeline actúa y qué hace: no cambian lo que se registra; los muestra «Cómo trabaja» del sitio
    // (que cada id sea un paso de verdad lo cruza la prueba del sitio contra la tabla de pasos). Sin ellos la lista se
    // aplica igual: son datos para mostrar, y que la lista real los traiga lo exige su prueba
    if (h.steps !== undefined && (!Array.isArray(h.steps) || !h.steps.length || !h.steps.every((s) => typeof s === 'string' && STEP_RE.test(s)))) out.push(`${who}: steps tiene que ser una lista de pasos del pipeline («4», «7c»…) o ["all"]`);
    if (h.effect !== undefined && !EFFECTS.includes(h.effect)) out.push(`${who}: effect «${h.effect}» fuera del vocabulario (${EFFECTS.join(', ')})`);
    // el grupo de los frenos de consola (historia 10.27): sólo antes de una herramienta de consola
    if (h.group !== undefined) {
      const tools = normMatcher(h.matcher).split('|').filter(Boolean);
      if (!(h.group === 'pre-bash' && h.event === 'PreToolUse' && tools.length && tools.every((x) => CONSOLE_TOOLS.includes(x)))) out.push(`${who}: group sólo puede ser «pre-bash», en un PreToolUse cuyo matcher nombra sólo Bash, PowerShell o Monitor`);
    }
    const key = `${h.event}|${normMatcher(h.matcher)}|${h.spec}`;
    if (seen.has(key)) out.push(`${who}: registro repetido (${h.event}, ${h.matcher || 'sin matcher'})`);
    seen.add(key);
  });
  return out;
}

/** Lee y valida la lista. Tira ApplyError con el archivo y el motivo: una lista rota nunca es «no hay hooks». */
function loadList(file, { integrationsDir = INTEGRATIONS_DIR } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    throw new ApplyError(`${file}: la lista de hooks no está (${e.code || e.message}) — no escribo nada: una lista que no se puede leer no es «no hay hooks»`);
  }
  let list;
  try { list = JSON.parse(text); } catch (e) {
    throw new ApplyError(`${file}: la lista de hooks no es JSON (${e.message}) — no escribo nada`);
  }
  const problems = validateList(list);
  if (problems.length) throw new ApplyError(`${file}: la lista de hooks no pasa su validación — no escribo nada:\n  · ${problems.join('\n  · ')}`);
  // los hooks del lado Claude Code de cada integración de horas, de su manifiesto: `decide` prende sólo los de la elegida
  // y saca los de las otras. Un manifiesto roto no suma nada y se dice (la integración elegida quedaría sin sus hooks).
  const INT = INTmod();
  const hooks = list.hooks.slice();
  const warnings = [];
  // los guiones de una integración cuyos hooks no se pudieron leer: su ruta de antes de tener manifiesto (en
  // `superseded`) no se saca, porque no hay ruta nueva que la reemplace
  const unread = new Set();
  const scriptsOf = (dir) => { try { return fs.readdirSync(dir, { recursive: true }).map((f) => path.basename(String(f))); } catch (_) { return []; } };
  if (INT && INT.error && integrationsDir && fs.existsSync(integrationsDir)) {
    warnings.push(`no pude cargar integrations.js (${INT.error}): los hooks de las integraciones no se registran`);
    for (const n of scriptsOf(integrationsDir)) unread.add(n);
  } else if (INT && integrationsDir && fs.existsSync(integrationsDir)) {
    const { manifests, problems: broken } = INT.listManifests({ dir: integrationsDir });
    for (const b of broken) warnings.push(`la integración «${b.name}» tiene el manifiesto roto (${b.reasons.join('; ')}): sus hooks no se registran`);
    for (const b of broken) for (const n of scriptsOf(path.join(integrationsDir, b.name))) unread.add(n);
    for (const m of manifests) hooks.push(...INT.hookEntries(m, { tool: 'claude' }));
    const extra = validateList({ hooks });
    if (extra.length) throw new ApplyError(`${integrationsDir}: los hooks de las integraciones no pasan la validación de la lista — no escribo nada:\n  · ${extra.join('\n  · ')}`);
  }
  // `{claude-dir}` en una forma vieja: el nombre de la carpeta de Claude Code, el de tycon-home.js
  const claudeName = path.basename(require('./harness/tycon-home.js').claudeDir(os.homedir()));
  const legacy = (list.legacy_fragments || []).map((f) => String(f).split('{claude-dir}').join(claudeName));
  return { hooks, superseded: list.superseded || [], movedTo: list.moved_to || {}, legacy, warnings, unreadIntegrationScripts: unread };
}

/**
 * Los ids `<EVENTO>:<spec>` que la lista de efectos marca `minimal`: los del archivo y los de los hooks de las
 * integraciones, que traen sus textos en su manifiesto. null si el archivo no se pudo leer; un manifiesto roto no suma.
 */
function loadMinimalIds(file, { integrationsDir = INTEGRATIONS_DIR } = {}) {
  let ids;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    ids = new Set(j.effects.filter((e) => e.kind === 'hook' && (e.profiles || []).includes('minimal')).map((e) => e.id));
  } catch (_) { return null; }
  const INT = INTmod();
  if (INT && !INT.error && typeof INT.effectEntries === 'function' && integrationsDir && fs.existsSync(integrationsDir)) {
    for (const m of INT.listManifests({ dir: integrationsDir }).manifests) {
      for (const e of INT.effectEntries(m)) if ((e.profiles || []).includes('minimal')) ids.add(e.id);
    }
  }
  return ids;
}

// ── La configuración del arnés ───────────────────────────────────────────────────────────────────────────────────

/**
 * Integraciones y perfil, como los lee el instalador: con el comando de tycon-config.js (sus códigos de salida).
 * `runConfig(args)` (opcional): con qué correr ese comando. Lo pasa la tanda del aplicador
 * (scripts/setup/applier-batch.js), que lo corre en su mismo proceso; devuelve `{ status, stdout }` como `spawnSync`.
 * Sin él, un proceso de Node por pregunta.
 */
function readConfig({ env = process.env, libDir = path.join(SCRIPTS_DIR, 'lib'), runConfig = null } = {}) {
  const cfg = path.join(libDir, 'tycon-config.js');
  const integ = { state: 'sin-lector', values: {} };
  const profile = { state: 'sin-lector', value: undefined };
  // los frenos que la organización encendió desde el sitio (`switches` del perfil), como variables de la máquina
  const switches = { state: 'sin-lector', env: {} };
  if (!fs.existsSync(cfg)) return { integ, profile, switches };
  const ask = (args) => (runConfig ? runConfig(args) : spawnSync(process.execPath, [cfg, ...args], { windowsHide: true, encoding: 'utf8', env }));
  const r = ask(['integrations', '--shell']);
  if (r.status === 0) {
    integ.state = 'ok';
    for (const line of String(r.stdout).split(/\r?\n/)) {
      const m = /^TYCON_INTEG_([A-Z]+)=(0|1|detect)$/.exec(line.trim());
      if (m) integ.values[m[1].toLowerCase()] = m[2];
    }
  } else if (r.status === 2) integ.state = 'rota';
  // la integración de horas elegida (sólo con la configuración legible: rota, sus hooks quedan como están)
  if (integ.state === 'ok') {
    const t = ask(['time-tracking']);
    const v = String(t.stdout || '').trim();
    // un valor con otra forma no es «ninguna»: no se sabe cuál es, así que sus hooks quedan como están, y se dice
    if (t.status === 0 && /^[a-z0-9][a-z0-9-]*$/.test(v)) integ.timeTracking = v;
    else {
      integ.timeTracking = null;
      integ.timeTrackingProblem = t.status === 0 ? `la herramienta de horas no se entiende («${v.slice(0, 40)}»)` : `no pude leer la herramienta de horas (salida ${t.status})`;
    }
  }
  const p = ask(['get', 'install.profile']);
  const out = String(p.stdout || '').trim();
  if (p.status === 3) profile.state = 'ok';
  else if (p.status === 0 && (out === 'minimal' || out === 'full')) { profile.state = 'ok'; profile.value = out; }
  else profile.state = 'rota';
  // sólo `VAR=1` de un freno conocido: otra línea no se usa. Rota: ningún freno se enciende por la organización (cada
  // control queda como lo dice su variable o su fábrica) y el aplicador lo dice
  const sw = ask(['switches', '--env']);
  if (sw.status === 0) {
    switches.state = 'ok';
    for (const line of String(sw.stdout || '').split(/\r?\n/)) {
      const m = /^(TYCON_[A-Z_]+)=1$/.exec(line.trim());
      if (m) switches.env[m[1]] = '1';
    }
  } else switches.state = 'rota';
  return { integ, profile, switches };
}

/** El entorno con que se decide qué controles van: el de la máquina, más los frenos que encendió la organización donde
 *  la máquina no puso su variable (puesta, con cualquier valor, gana la máquina). */
function envWithOrgSwitches(env, switches) {
  const out = Object.assign({}, env);
  for (const [k, v] of Object.entries((switches && switches.env) || {})) if (out[k] === undefined || out[k] === '') out[k] = v;
  return out;
}

// ── Qué hooks van (integraciones, perfil, opt-in) ────────────────────────────────────

/**
 * @param {{hooks: object[]}} list
 * @param {{env: object, integ: {state, values}, profile: {state, value}, minimalIds: Set|null, platform: string,
 *          has: (need: string) => boolean}} ctx
 * @returns {{active: object[], known: string[], profileOff: Set<string>, leave: Set<string>}}
 *   active: los registros que van, en el orden de la lista · known: los spec que se SACAN si no están en active ·
 *   profileOff: los que se sacan por el perfil (su línea lo dice) · leave: los que dependen del perfil y quedan como están
 */
function decide(list, ctx) {
  const env = ctx.env || {};
  const v = (name) => (env[name] === undefined || env[name] === null ? '' : String(env[name]));
  let pstate = ctx.profile && ctx.profile.state;
  const pvalue = ctx.profile && ctx.profile.value;
  const minimalIds = ctx.minimalIds || new Set();
  // minimal sin la lista de qué trae: no se puede decidir, queda como estaba (el instalador lo dice)
  if (pstate === 'ok' && pvalue === 'minimal' && minimalIds.size === 0) pstate = 'rota';
  const isMinimal = pstate === 'ok' && pvalue === 'minimal';
  const isFull = pstate === 'ok' && !isMinimal;
  const integOk = ctx.integ && ctx.integ.state === 'ok';
  const integOn = (k) => integOk && ctx.integ.values[k] === '1';
  const windows = ctx.platform === 'windows';
  const has = ctx.has || (() => false);

  const active = [];
  const known = [];
  const addKnown = (s) => { if (!known.includes(s)) known.push(s); };
  const profileOff = new Set();
  const leave = new Set();
  // lo que queda como está, por evento y guion: un guion puede quedar como está en un evento y apagarse en otro
  const leaveKeys = new Set();
  const leaveIt = (h) => { leave.add(h.spec); leaveKeys.add(`${h.event}\0${h.spec}`); };

  for (const h of list.hooks) {
    if (windows && h.platforms.windows === false) continue;   // lo excluido en Windows no se registra ni se saca
    const [kind, arg] = h.when.split(':');
    if (kind === 'time') {
      // sin saber cuál está elegida (un lector viejo que no tiene `time-tracking`), quedan como están
      const chosen = integOk ? ctx.integ.timeTracking : undefined;
      if (chosen === undefined || chosen === null) { leaveIt(h); continue; }
      addKnown(h.spec);
      if (chosen === arg) active.push(h);
      continue;
    }
    if (kind === 'integration') {
      if (h.override) {
        const o = v(h.override);
        const on = o ? o !== '0' : integOn(arg);
        if (integOk || o) addKnown(h.spec);
        if (on) active.push(h);
      } else {
        if (integOk) addKnown(h.spec);
        // el de una integración de prender y apagar, sin saber si está prendida, queda como está: su ruta de antes de
        // tener manifiesto tampoco se saca (la reemplazada, por su nombre de guion)
        else if (intSpec(h.spec)) leaveIt(h);
        if (integOn(arg)) active.push(h);
      }
      continue;
    }
    if (kind === 'always') {
      if (isFull) { active.push(h); continue; }
      if (minimalIds.has(`${h.event}:${h.spec}`)) { active.push(h); continue; }
      if (isMinimal) { profileOff.add(h.spec); addKnown(h.spec); }
      else leaveIt(h);
      continue;
    }
    // optin:<VARIABLE>
    const val = v(arg);
    if (h.profile === 'full-only') {
      let op;
      if (isMinimal) op = val === '1' ? 0 : 1;
      else if (val === '0') op = 1;
      else if (pstate !== 'ok' && !val && !h.brake) op = 2;
      else op = 0;
      if (op === 1 && isMinimal && val !== '0') profileOff.add(h.spec);
      if (op === 2) { leaveIt(h); continue; }
      addKnown(h.spec);
      if (op === 0 && (!h.needs || has(h.needs))) active.push(h);
      continue;
    }
    addKnown(h.spec);
    const on = h.default === 'on' ? val !== '0' : val === '1';
    if (on && (!h.needs || has(h.needs))) active.push(h);
  }
  return { active, known, profileOff, leave, leaveKeys, full: isFull };
}

// ── El gancho único de los avisos de arranque (T-714) ───────────────────────────────────────────────────────────

// Con la llave TYCON_STARTUP_DISPATCH, los avisos de arranque que la lista marca `"dispatch": "startup"` no se registran
// de a uno: los corre scripts/hooks/startup-notices.js en un solo proceso, que se registra en su lugar (en SessionStart,
// y en UserPromptSubmit para entregar lo que terminó de fondo). Cuáles corre lo decide `decide`, con las reglas de
// siempre, y se escribe en la lista de la carpeta del estado (startup-notices.claude.json). Apagada, queda todo como
// antes: cada aviso con su registro, y el gancho único se saca si estaba.
// Nace prendida (STARTUP_DISPATCH_DEFAULT): se apaga por máquina con TYCON_STARTUP_DISPATCH=0.
const STARTUP_DISPATCH_DEFAULT = true;
const STARTUP_SPEC = '@tcg:startup-notices.js';
const STARTUP_DISPATCHER = Object.freeze([
  Object.freeze({ event: 'SessionStart', matcher: '', spec: STARTUP_SPEC, when: 'always', platforms: Object.freeze({ windows: true }), effect: 'warns', label: 'gancho único de los avisos de arranque (corre los avisos en un solo proceso)' }),
  Object.freeze({ event: 'UserPromptSubmit', matcher: '', spec: STARTUP_SPEC, when: 'always', platforms: Object.freeze({ windows: true }), effect: 'warns', label: 'entrega de los avisos de arranque que terminaron de fondo' }),
]);
const isStartupDispatched = (h) => h && h.event === 'SessionStart' && h.dispatch === 'startup' && /^@tcg:[A-Za-z0-9._-]+\.js$/.test(String(h.spec));

/** Si el gancho único va, por la llave (con los frenos de la organización ya puestos en `env`). */
function startupDispatchOn(env = {}) {
  const v = env.TYCON_STARTUP_DISPATCH === undefined || env.TYCON_STARTUP_DISPATCH === null ? '' : String(env.TYCON_STARTUP_DISPATCH);
  return v === '1' || (STARTUP_DISPATCH_DEFAULT && v !== '0');
}

/**
 * La decisión con el gancho único puesto: los avisos que corre salen de `active` (y quedan en `known`, para sacar su
 * registro suelto) y el gancho entra en el lugar del primero. Sin la llave, o sin ningún aviso que correr, el gancho
 * queda en `known` para sacarlo si estaba. Devuelve `{ decision, notices }`: `notices` es `[{ name, matcher }]` o null.
 *
 * `previous` es la lista de la máquina sólo si el gancho está registrado (si no, es vieja y no cuenta). Un aviso que
 * `decide` deja «como está» (el perfil o las integraciones no se pudieron leer: ni va ni se saca) sigue también
 * en la lista: si la lista anterior lo nombraba, lo sigue nombrando; con la llave apagada, vuelve a su registro suelto.
 * Sin esto «como está» sería no correr, porque su registro suelto se había sacado al prender.
 */
function withStartupDispatch(decision, { on, list = null, previous = null }) {
  const known = decision.known.includes(STARTUP_SPEC) ? decision.known.slice() : decision.known.concat(STARTUP_SPEC);
  const disp = on ? decision.active.filter(isStartupDispatched) : [];
  // «como está»: ni va ni se saca (queda como está en su evento, o ni en active ni en known); ése, con la lista de
  // antes, sigue en la lista
  const before = new Map((Array.isArray(previous) ? previous : []).filter((n) => n && typeof n.name === 'string').map((n) => [n.name, n]));
  const kept = list && Array.isArray(list.hooks)
    ? list.hooks.filter((h) => isStartupDispatched(h) && !decision.active.includes(h) && before.has(h.spec.slice(5))
      && ((decision.leaveKeys && decision.leaveKeys.has(`${h.event}\0${h.spec}`)) || !decision.known.includes(h.spec)))
    : [];
  if (!on || (!disp.length && !kept.length)) {
    // sin el gancho: lo que la lista corría y queda «como está» vuelve a su registro suelto (al prender se había sacado);
    // si no, apagar con la configuración sin leer dejaría esos avisos sin correr en ningún lado
    const base = decision.active.filter((h) => h.spec !== STARTUP_SPEC);
    const back = kept.filter((h) => !base.includes(h));
    // en el orden de la lista: así el registro queda como el de una máquina que nunca prendió la llave
    const active = back.length && list && Array.isArray(list.hooks) ? list.hooks.filter((h) => base.includes(h) || back.includes(h)) : base;
    return { decision: Object.assign({}, decision, { known, active, dispatched: new Set() }), notices: null };
  }
  // el gancho va PRIMERO entre los de arranque: la revisión de salud lanza el primero de cada evento (también la de una
  // versión vieja, que no sabe de él), y con la sesión de la salud el gancho comprueba la lista y cada aviso
  const active = [];
  for (const h of decision.active) {
    if (h.spec === STARTUP_SPEC || isStartupDispatched(h)) continue;
    if (h.event === 'SessionStart' && !active.includes(STARTUP_DISPATCHER[0])) active.push(STARTUP_DISPATCHER[0]);
    active.push(h);
  }
  if (!active.includes(STARTUP_DISPATCHER[0])) active.push(STARTUP_DISPATCHER[0]);
  active.push(STARTUP_DISPATCHER[1]);
  for (const h of disp) if (!known.includes(h.spec)) known.push(h.spec);
  const dispatched = new Set(disp.map((h) => h.spec));
  // en el orden de la lista de ganchos, los decididos y los que quedan como estaban
  const notices = list && Array.isArray(list.hooks)
    ? list.hooks.filter((h) => disp.includes(h) || kept.includes(h)).map((h) => ({ name: h.spec.slice(5), matcher: h.matcher || '' }))
    : disp.map((h) => ({ name: h.spec.slice(5), matcher: h.matcher || '' }));
  return { decision: Object.assign({}, decision, { active, known, dispatched }), notices };
}

// ── Los frenos de consola en un solo proceso (historia 10.27) ───────────────────────────────────────────────────────

// Los frenos que la lista marca `"group": "pre-bash"` no se registran de a uno: los corre scripts/hooks/pre-bash.js en
// un solo proceso, cada uno en su hilo y sin tocar su archivo, que se registra en su lugar con sus frenos como
// argumentos: `<intérprete> "<pre-bash.js>" --member "<freno>" "<matcher>" …`. Cuáles van lo decide `decide`, con las
// reglas de siempre (perfil, variable, sistema). Por qué: en Windows con el antivirus, cada proceso que arranca se
// revisa, y once frenos en once procesos hacían esperar unos 5 s antes de cada comando.
// La entrada se reconoce por su guion (pre-bash.js), nunca por las rutas de sus argumentos: con `namesFile`, un solo
// freno apagado se llevaba la entrada entera.
const PRE_BASH_SPEC = '@tcg:pre-bash.js';
const PRE_BASH_MATCHER = 'Bash|PowerShell|Monitor';
const PRE_BASH_WHY = 'lo corre la entrada única de los frenos de consola (pre-bash.js)';
const CONSOLE_TOOLS = Object.freeze(['Bash', 'PowerShell', 'Monitor']);
const isPreBashMember = (h) => Boolean(h) && h.event === 'PreToolUse' && h.group === 'pre-bash';
/** ¿El comando es la entrada del grupo? Su guion (lo que sigue al intérprete, al piso y al lanzador) es pre-bash.js. */
function isPreBashCmd(cmd) { return /[\\/]pre-bash\.js"(?=\s|$)/.test(String(cmd || '')); }
/** La entrada del grupo hasta su guion: lo que la identifica. Cualquier otro comando, tal cual. */
function preBashHead(cmd) {
  const m = /^[\s\S]*?[\\/]pre-bash\.js"(?=\s|$)/.exec(String(cmd || ''));
  return m ? m[0] : String(cmd || '');
}
/** Los frenos que nombra la entrada del grupo, en su orden: `[{ file, matcher }]`. */
function preBashMembersOf(cmd) {
  const out = [];
  for (const m of String(cmd || '').matchAll(/--member\s+"([^"]*)"\s+"([^"]*)"/g)) out.push({ file: m[1], matcher: m[2] });
  return out;
}
/** La ruta de un spec dentro de su repo, con barras: `scripts/hooks/<x>`, `integrations/<i>/<x>` o `skills/<x>`. */
function specRepoPath(spec) {
  if (spec.startsWith('@tcg:')) return `scripts/hooks/${spec.slice(5)}`;
  const i = intSpec(spec);
  return i ? `integrations/${i.name}/${i.rel}` : `skills/${spec}`;
}
/** Los specs de los frenos del grupo que nombra la entrada registrada en `settings` (ninguno si no está). */
function preBashPrevious(settings, list) {
  const files = [];
  for (const g of ((settings && settings.hooks) || {}).PreToolUse || []) {
    for (const x of g && Array.isArray(g.hooks) ? g.hooks : []) {
      if (x && typeof x.command === 'string' && isPreBashCmd(x.command)) files.push(...preBashMembersOf(x.command).map((m) => fwd(m.file)));
    }
  }
  return ((list && list.hooks) || []).filter((h) => isPreBashMember(h) && files.some((f) => f.endsWith(`/${specRepoPath(h.spec)}`))).map((h) => h.spec);
}
/** ¿El matcher de una entrada alcanza a una herramienta de consola? Sin matcher, alcanza a todas. */
function matcherReachesConsole(matcher) {
  const n = normMatcher(matcher);
  return !n || n === '*' || n.split('|').some((x) => CONSOLE_TOOLS.includes(x));
}

/**
 * La decisión con la entrada del grupo puesta: los frenos del grupo que `decide` deja activos salen de `active` (y
 * quedan en `grouped`, para sacar su registro suelto de consola) y la entrada entra en el lugar del primero, con sus
 * frenos en el orden de la lista. `previous`: los specs que nombraba la entrada registrada (un freno que `decide` deja
 * «como está» sigue en el grupo si ella lo nombraba). Sin ningún freno, la entrada queda en `known` para sacarla.
 */
function withPreBashGroup(decision, { list = null, previous = [], deferSh = false } = {}) {
  const known = decision.known.includes(PRE_BASH_SPEC) ? decision.known.slice() : decision.known.concat(PRE_BASH_SPEC);
  const hooks = list && Array.isArray(list.hooks) ? list.hooks : decision.active;
  const before = new Set(Array.isArray(previous) ? previous : []);
  const kept = hooks.filter((h) => isPreBashMember(h) && !decision.active.includes(h) && before.has(h.spec)
    && ((decision.leaveKeys && decision.leaveKeys.has(`${h.event}\0${h.spec}`)) || !decision.known.includes(h.spec)));
  // deferSh (lanzado por un harness.js de antes, en Windows): un freno .sh que la entrada registrada no nombraba queda
  // suelto, y el registro lo trata como a cualquier .sh suelto (sigue si ya estaba; si no, entra en la ejecución siguiente)
  const members = hooks.filter((h) => isPreBashMember(h) && (decision.active.includes(h) || kept.includes(h))
    && !(deferSh && runnerFor(h.spec) === 'bash' && !before.has(h.spec)));
  const base = decision.active.filter((h) => h.spec !== PRE_BASH_SPEC);
  if (!members.length) return { decision: Object.assign({}, decision, { known, active: base, grouped: new Set() }) };
  const timeouts = members.map((h) => h.timeout).filter((x) => Number.isInteger(x));
  const entry = Object.freeze({
    event: 'PreToolUse', matcher: PRE_BASH_MATCHER, spec: PRE_BASH_SPEC, when: 'always', platforms: Object.freeze({ windows: true }),
    effect: 'blocks', steps: ['all'], label: 'entrada única de los frenos de consola (corre en un solo proceso los frenos antes de cada comando)',
    members: Object.freeze(members.map((h) => Object.freeze({ spec: h.spec, matcher: h.matcher || '' }))),
    ...(members.some((h) => h.launcher) ? { launcher: 'node-missing-launcher.sh' } : {}),
    ...(timeouts.length ? { timeout: Math.max(...timeouts) } : {}),
  });
  const active = [];
  for (const h of base) {
    if (isPreBashMember(h) && members.includes(h)) { if (!active.includes(entry)) active.push(entry); continue; }
    active.push(h);
  }
  if (!active.includes(entry)) active.push(entry);
  for (const h of members) if (!known.includes(h.spec)) known.push(h.spec);
  return { decision: Object.assign({}, decision, { active, known, grouped: new Set(members.map((h) => h.spec)) }) };
}

// ── Identidad de un hook (las dos reglas de hoy) ─────────────────────────────────────────────────────────────────

const QUOTED = /"([^"]+)"/g;
const caseBlindCache = new Map();
const fileIdCache = new Map();

/** realpath que, como os.path.realpath de Python, resuelve lo que existe y deja el resto como está. */
function looseRealpath(p) {
  let head = path.resolve(p);
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(head), ...tail); } catch (_) { /* sigue subiendo */ }
    const parent = path.dirname(head);
    if (parent === head) return path.join(head, ...tail);
    tail.unshift(path.basename(head));
    head = parent;
  }
}
function swapcase(s) { return s.replace(/[a-zA-ZÀ-ÿ]/g, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())); }
/** ¿El disco de `p` NO distingue mayúsculas? Se mide en la carpeta existente más cercana cuyo nombre tenga letras. */
function caseBlind(p) {
  let d = p;
  for (;;) {
    const name = path.basename(d);
    if (swapcase(name) !== name && fs.existsSync(d)) break;
    const parent = path.dirname(d);
    if (parent === d) return false;
    d = parent;
  }
  if (!caseBlindCache.has(d)) {
    let r = false;
    try {
      const a = fs.statSync(d, { bigint: true });
      const b = fs.statSync(path.join(path.dirname(d), swapcase(path.basename(d))), { bigint: true });
      r = a.dev === b.dev && a.ino === b.ino;
    } catch (_) { r = false; }
    caseBlindCache.set(d, r);
  }
  return caseBlindCache.get(d);
}
/** Qué archivo es `p`: dispositivo e inodo; si no está en el disco, su ruta real con la caja que diga el disco. */
function fileId(p) {
  if (fileIdCache.has(p)) return fileIdCache.get(p);
  let k = null;
  try {
    const st = fs.statSync(p, { bigint: true });
    if (st.ino) k = `file:${st.dev}:${st.ino}`;
  } catch (_) { k = null; }
  if (!k) {
    const r = looseRealpath(p);
    k = `path:${caseBlind(r) ? r.toLowerCase() : r}`;
  }
  fileIdCache.set(p, k);
  return k;
}
function quotedPaths(cmd) { return [...String(cmd).matchAll(QUOTED)].map((m) => m[1]); }
/**
 * El archivo que el comando nombra con la ruta reemplazada `rel`: `'gone'` si es una ruta absoluta que falta en el
 * disco, `'there'` si está, `'unknown'` si el comando no lo nombra con una ruta absoluta (`~`, `$HOME`, una variable).
 */
function oldFileState(cmd, rel) {
  const words = quotedPaths(cmd).concat(String(cmd).split(/\s+/).map((w) => w.replace(/^["']|["']$/g, '')));
  const hit = words.find((w) => fwd(w).endsWith(`/${rel}`) && (path.isAbsolute(w) || /^[A-Za-z]:[\\/]/.test(w)));
  if (!hit) return 'unknown';
  return fs.existsSync(hit) ? 'there' : 'gone';
}
/** posix: ¿el comando nombra ese archivo? Tal cual, con cualquiera de las dos barras, o por otra ruta absoluta (entre comillas) al mismo archivo. */
function namesFile(cmd, abs) {
  // la entrada del grupo de frenos de consola nombra a sus frenos en los argumentos: la identifica sólo su guion
  const c = preBashHead(cmd);
  if (fwd(c).includes(fwd(abs))) return true;
  const want = fileId(abs);
  return quotedPaths(c).some((q) => path.isAbsolute(q) && q !== abs && fileId(q) === want);
}
/**
 * windows: ¿el comando INVOCA ese guion? `<intérprete> "<raíz>/<ruta en su repo>"`, hasta el final del comando, con el piso
 * de Node y el lanzador de los `.sh` (run-sh-hook.js) delante si están.
 */
function invokesRepoPath(cmd, repoPath) {
  if (!cmd || !repoPath) return false;
  const c = String(cmd).replace(/\\/g, '/').trim();
  const rel = repoPath.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^(?:"[^"]+"|[^\\s"]+)\\s+(?:"[^"]*/node-floor\\.js"\\s+(?:--gate\\s+)?)?(?:"[^"]*/run-sh-hook\\.js"\\s+(?:--gate\\s+)?)?"[^"]*/${rel}"(?:\\s|$)`, 'i').test(c);
}
/** El guion que un comando de hook corre: la última ruta entre comillas (después del intérprete o del piso de Node). */
function scriptOf(cmd) {
  // en la entrada del grupo, lo que sigue a pre-bash.js son sus frenos y sus matchers: el guion es pre-bash.js
  const q = quotedPaths(preBashHead(cmd));
  return q.length ? q[q.length - 1] : null;
}
/** El piso de Node del mismo árbol que este aplicador: con él se registran los `.js` cuando el arnés no tiene Node propio. */
const NODE_FLOOR = path.join(__dirname, '..', 'lib', 'node-floor.js');
/** El lanzador de los `.sh` en Windows, del mismo árbol: busca el bash de Git en sus carpetas aunque no esté en el PATH. */
const RUN_SH = path.join(__dirname, '..', 'lib', 'run-sh-hook.js');

// ── Los lugares viejos ───────────────────────────────────────────────────────────────────────────────────────────
// Los lugares del arnés bajo la carpeta de Claude Code que se retiran, cada uno con su lugar nuevo. Mientras el viejo es
// un enlace al nuevo, un gancho escrito por el viejo anda; el día que se retira el enlace, da error. Por eso un gancho
// (del arnés o de la persona) que pasa por un lugar viejo se reescribe al nuevo: sólo el tramo de la ruta, sólo para un
// archivo adentro del lugar (el lugar pelado no: `rm -rf <enlace>` y `rm -rf <carpeta>` no son lo mismo), y sólo si el
// viejo es un enlace al nuevo o, ya retirado, el archivo está en el nuevo. Lo demás se deja y se avisa.
// La línea de arranque no se toca acá: la reconocen sus propios lectores (startup-line.js) por su forma de hoy.

/**
 * Los lugares viejos que se retiran y el nuevo de cada uno, leídos de tycon-home.js; ninguno si el lugar nuevo no existe.
 * Sólo los dos que se retiran: el nombre viejo del arnés y el estado de siempre. El lugar del arnés y las skills
 * instaladas bajo la carpeta de Claude Code siguen (son por donde Claude Code los descubre): no se mudan.
 */
function legacyMoves(home, env = {}) {
  const H = require('./harness/tycon-home.js');
  let own;
  // una casa propia mal declarada (TYCON_HOME relativa) la dice quien la lee; acá no se muda nada
  try { own = H.ownPathsOf({ home, env }); } catch (_) { return []; }
  const state = path.join(own.root, path.basename(H.ownStateDir(home)));
  return [
    { old: H.legacyPlacePath(home), to: own.harness },
    { old: H.legacyStateDir(home), to: state },
  ].filter((m) => path.resolve(m.old) !== path.resolve(m.to) && fs.existsSync(m.to));
}

/** ¿El lugar viejo se puede leer como el nuevo? `{ ok, gone }`: sí si es un enlace que lleva al nuevo, o si ya no está. */
function legacyIsTheNew(m) {
  let st;
  try { st = fs.lstatSync(m.old); } catch (_) { return { ok: true, gone: true }; }
  if (!st.isSymbolicLink()) return { ok: false, why: 'el lugar viejo es una carpeta de verdad, no un enlace al nuevo' };
  try {
    if (fs.realpathSync(m.old) === fs.realpathSync(m.to)) return { ok: true, gone: false };
  } catch (_) { return { ok: false, why: 'el enlace viejo o el lugar nuevo no se pueden leer' }; }
  return { ok: false, why: 'el enlace viejo lleva a otro lado que el lugar nuevo' };
}

const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Reescribe por el lugar nuevo las rutas de los ganchos que pasan por un lugar viejo, en todos los eventos. Cada ruta se
 * escribe como estaba (`$HOME/…`, `${HOME}/…`, `~/…` o absoluta) y sólo cambia su tramo de adelante. Lo que todavía
 * nombra un lugar viejo después (una forma que no se reconoce) se avisa. Devuelve `{ moved: [{ event, from, to }],
 * stuck: [{ event, path, why }] }`.
 */
function relocateLegacyHooks(settings, { home, windows: windowsForm, env = {}, moves = legacyMoves(home, env) }) {
  // en una máquina Windows las rutas vienen con cualquiera de las dos barras, también con la forma de consola
  const windows = windowsForm || process.platform === 'win32';
  const out = { moved: [], stuck: [] };
  const hooks = settings && settings.hooks;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks) || !moves.length) return out;
  const startup = require('./harness/startup-line.js');
  const sep = windows ? '[\\\\/]' : '/';
  const flags = windows ? 'gi' : 'g';
  const homeAbs = path.resolve(home);
  const written = (p) => (windows ? fwd(p) : p);
  const spellings = [];
  for (const m of moves) {
    const relOld = path.relative(homeAbs, path.resolve(m.old));
    const relNew = path.relative(homeAbs, path.resolve(m.to));
    const parts = (p) => p.split(/[\\/]/).map(escapeRx).join(sep);
    const forms = [{ rx: parts(path.resolve(m.old)), to: written(path.resolve(m.to)) }];
    if (!relOld.startsWith('..') && !path.isAbsolute(relOld)) {
      const underHome = !relNew.startsWith('..') && !path.isAbsolute(relNew);
      for (const h of ['$HOME', '${HOME}', '~']) {
        forms.push({ rx: `${escapeRx(h)}${sep}${parts(relOld)}`, to: underHome ? `${h}/${relNew.split(path.sep).join('/')}` : written(path.resolve(m.to)) });
      }
    }
    for (const f of forms) spellings.push({ m, rx: new RegExp(`(^|[\\s"'=:(])${f.rx}(?=${sep}|$|[\\s"'\`;|&)<>])((?:${sep}[^\\s"'\`;|&)<>]*)?)`, flags), to: f.to });
  }
  // lo que nombra todavía un lugar viejo, en cualquier forma: después de reescribir, se avisa
  const claudeName = path.basename(require('./harness/tycon-home.js').claudeDir(home));
  const still = new RegExp(`(?:^|[\\\\/\\s"'=:(])${escapeRx(claudeName)}[\\\\/](?:${moves.map((m) => escapeRx(path.basename(m.old))).join('|')})(?![\\w.-])`, 'i');
  const verdicts = new Map();
  const verdictOf = (m) => { if (!verdicts.has(m)) verdicts.set(m, legacyIsTheNew(m)); return verdicts.get(m); };
  for (const [event, bucket] of Object.entries(hooks)) {
    if (!Array.isArray(bucket)) continue;
    for (const entry of bucket) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.hooks)) continue;
      for (const hk of entry.hooks) {
        if (!hk || typeof hk !== 'object' || typeof hk.command !== 'string') continue;
        if (startup.isNew(hk.command) || startup.classify(hk.command) || startup.mentionsHarness(hk.command)) continue;
        let cmd = hk.command;
        const stuckBefore = out.stuck.length;
        for (const s of spellings) {
          cmd = cmd.replace(s.rx, (whole, before, rest) => {
            const shown = whole.slice(before.length);
            if (!rest.split(/[\\/]/).filter(Boolean).length) { out.stuck.push({ event, path: shown, why: 'nombra el lugar mismo, no un archivo adentro' }); return whole; }
            const v = verdictOf(s.m);
            if (!v.ok) { out.stuck.push({ event, path: shown, why: v.why }); return whole; }
            // con el enlace al nuevo, la ruta es la misma exista o no el archivo (un registro que el gancho crea); ya
            // retirado el enlace, se mueve sólo lo que está en el nuevo
            if (v.gone && !fs.existsSync(path.join(s.m.to, ...rest.split(/[\\/]/).filter(Boolean)))) {
              out.stuck.push({ event, path: shown, why: 'el archivo no está en el lugar nuevo' });
              return whole;
            }
            const next = `${s.to}${windows ? rest.replace(/\\/g, '/') : rest}`;
            out.moved.push({ event, from: shown, to: next });
            return `${before}${next}`;
          });
        }
        if (out.stuck.length === stuckBefore && still.test(cmd)) out.stuck.push({ event, path: cmd, why: 'nombra la carpeta vieja en una forma que no reconozco' });
        hk.command = cmd;
      }
    }
  }
  return out;
}

// ── Aplicar ──────────────────────────────────────────────────────────────────────────────────────────────────────

function runnerFor(spec) {
  if (spec.endsWith('.sh')) return 'bash';
  if (spec.endsWith('.py')) return 'python3';
  return 'node';
}
// Un hook `.js` en cualquiera de sus dos formas: `node "<guion>"` o la ruta del Node del arnés,
// sin comillas (`…/node/current/bin/node "<guion>"`, `C:/…/node.exe "<guion>"`) o con comillas (`"…/node" "<guion>"`).
const JS_RUNNER = /(?:^|[\s/\\"])node(?:\.exe)?"?\s+"/i;
/** El intérprete escrito al principio de un comando: lo que va antes de ` "<guion>"` (con sus comillas si las trae). */
function leadingInterpreter(cmd) {
  const m = /^\s*("[^"]+"|[^\s"]+)\s+"/.exec(String(cmd || ''));
  return m ? m[1] : null;
}
const fwd = (p) => String(p).replace(/\\/g, '/');
/**
 * Una ruta como se escribe en un comando: en Windows, con barras normales. También con `--platform posix`, que ahí es el
 * instalador de consola corrido por Git Bash: con barras invertidas, owner-approvals.js toma por ajenos los ganchos del
 * arnés. En Mac y Linux, tal cual: la barra invertida puede ser parte de un nombre.
 */
const inCommand = (p, windows = false) => (windows || process.platform === 'win32' ? fwd(p) : p);
const nameOf = (spec) => spec.replace(/^@tcg:/, '');

/** Tres resultados, nunca dos: tiene \r\n · no tiene · no se pudo leer (con el motivo). */
function crlfOnDisk(p) {
  try { return { ok: true, crlf: fs.readFileSync(p, 'utf8').includes('\r\n'), reason: null }; } catch (e) { return { ok: false, crlf: false, reason: e.message }; }
}
function unsafeChar(p) { for (const ch of ['$', '`', '"']) if (String(p).includes(ch)) return ch; return null; }

/** Dos rutas que llevan al mismo archivo del disco (el mismo dispositivo y el mismo número de archivo). */
function sameFileOnDisk(a, b) {
  try {
    const x = fs.statSync(a, { bigint: true }); const y = fs.statSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch { return false; }
}
/**
 * El comando `next` que el aplicador armaría para un gancho ya escrito como `cur`: si sólo cambian rutas entre comillas
 * que se escriben igual salvo las mayúsculas y llevan al mismo archivo, queda `cur`. En un disco que no distingue
 * mayúsculas (Mac, Windows), el aplicador llamado por la carpeta del clon escrita con otras letras arma con ellas la ruta
 * del lanzador y la del piso de Node: la línea ya escrita anda igual y no se reescribe.
 */
function keepSameFilePaths(next, cur) {
  const before = String(cur).trim();
  if (next === before) return next;
  const rx = /"([^"]+)"/g;
  const a = [...next.matchAll(rx)].map((m) => m[1]); const b = [...before.matchAll(rx)].map((m) => m[1]);
  if (a.length !== b.length || next.replace(rx, '""') !== before.replace(rx, '""')) return next;
  const same = a.every((p, i) => p === b[i] || (p.toLowerCase() === b[i].toLowerCase() && sameFileOnDisk(p, b[i])));
  return same ? before : next;
}

function lugarCanonico(indices, mio) {
  let antes = -1; let despues = -1;
  indices.forEach((k, j) => {
    if (k === null || k === undefined) return;
    if (k < mio) antes = j;
    else if (k > mio && despues < 0) despues = j;
  });
  if (antes >= 0) return antes + 1;
  if (despues >= 0) return despues;
  return indices.length;
}

/**
 * El lugar en el orden del arnés de un hook ya registrado (`null` = es ajeno). Por la INVOCACIÓN, no por un pedazo del
 * texto: un comando ajeno que sólo menciona la ruta no es ese hook, y `retro-pending.js` no es
 * `pending.js`.
 *   posix   `orden`: Map `${evento}\0${ruta absoluta}` → índice; cuenta si el comando trae `"<ruta>"` y no es `bash -c`/`sh -c`.
 *   windows `ordenWin`: [{ ev, repoPath, idx }]; cuenta si el comando invoca la ruta del guion en su repo (invokesRepoPath).
 */
function harnessIndexOf(ev, hk, { windows, orden = new Map(), ordenWin = [] }) {
  const cmd = preBashHead(hk && typeof hk === 'object' && typeof hk.command === 'string' ? hk.command : '');
  if (windows) { const o2 = ordenWin.find((x) => x.ev === ev && invokesRepoPath(cmd, x.repoPath)); return o2 ? o2.idx : null; }
  if (/^\s*(bash -c|sh -c)/.test(cmd)) return null;
  for (const [k, idx] of orden) { const [e, ap] = k.split('\0'); if (e === ev && cmd.includes(`"${ap}"`)) return idx; }
  return null;
}

const PULL_FLAGS = ['--ff-only', '--autostash'];
const PULL_RES = [
  /(cd\s+\S*(?:tycon-claude-guides|agent-skills)\S*\s*(?:&&|;)\s*git\s+pull)((?:\s+--[\w-]+(?:=\S+)?)*)/g,
  /(git\s+-C\s+\S*(?:tycon-claude-guides|agent-skills)\S*\s+pull)((?:\s+--[\w-]+(?:=\S+)?)*)/g,
];
function normalizePullLine(cmd) {
  let changed = false;
  let out = cmd;
  for (const rx of PULL_RES) {
    out = out.replace(rx, (all, head, flags = '') => {
      const present = new Set(flags.split(/\s+/).filter(Boolean));
      const faltan = PULL_FLAGS.filter((f) => !present.has(f) && !present.has(f.replace('--', '--no-')));
      if (!faltan.length) return all;
      changed = true;
      return `${head} ${faltan.join(' ')}${flags}`;
    });
  }
  return { cmd: out, changed };
}

const TOP_CANONICAL = { cleanupPeriodDays: 365 };
const ENV_CANONICAL = { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' };

/**
 * Aplica la decisión sobre el objeto `settings` (lo modifica). Devuelve el resultado; no escribe nada.
 * @param {object} settings
 * @param {{list, decision, platform, hooksDir, skills, check, env, settingsPath}} o
 */
/**
 * Cómo empieza el comando de un hook (el intérprete y lo que va delante del guion), según la plataforma, el Node del
 * arnés (`o.interp`), el piso de Node (`o.floor`) y el lanzador de Windows (`o.runSh`). Lo usan el aplicador y el banco
 * de controles, que lanza un freno con el mismo comando que queda registrado.
 *
 * El piso y el lanzador salen por el mismo árbol que el guion (`script`, como queda escrito en el comando) si por ahí
 * son el mismo archivo. Un guion que nombra el lugar del arnés con un lanzador que nombra la carpeta del clon deja al
 * freno sin arrancar cuando el clon cambia de carpeta, y un freno que no arranca no frena.
 */
function hookHeads(o) {
  const windows = o.platform === 'windows';
  // con qué se escribe un hook `.js`: lo decide harness-node.js#interpreter mirando el disco; quien no
  // lo pasa (una prueba, un llamador viejo) queda con `node`
  const jsPrefix = (o.interp && o.interp.prefix) || 'node';
  // sin el Node del arnés, un `.js` no se registra con `node` pelado: va por el piso de Node, que con un Node viejo
  // vuelve a lanzar con el del arnés o lo dice, y en un freno antes de una herramienta falla cerrado (`--gate`)
  const ownNode = Boolean(o.interp && o.interp.own);
  const floorAbs = o.floor === undefined ? NODE_FLOOR : o.floor;
  // apagado a propósito (TYCON_HARNESS_NODE=0): el dev pidió el Node del PATH y queda `node` a secas
  const switchedOff = Boolean(o.interp && o.interp.switch === 'off');
  const useFloor = !ownNode && !switchedOff && Boolean(floorAbs) && fs.existsSync(floorAbs);
  const isGate = (h) => h.event === 'PreToolUse' && h.effect === 'blocks';
  // `file` (una pieza de scripts/<carpeta>/) por el árbol de `script`; si ahí no está, es otro archivo o no se puede
  // saber, `file` tal cual
  const beside = (file, h, script) => {
    const rel = specRepoPath(h.spec);
    if (!script || !fwd(script).toLowerCase().endsWith(`/${rel.toLowerCase()}`)) return file;
    const here = path.join(script.slice(0, -rel.length), ...file.split(/[\\/]/).slice(-3));
    return !unsafeChar(here) && fs.existsSync(here) && fileId(here) === fileId(file) ? here : file;
  };
  const written = (file, h, script) => { const p = beside(file, h, script); return inCommand(p, windows); };
  const jsHead = (h, script) => (useFloor ? `node "${written(floorAbs, h, script)}"${isGate(h) ? ' --gate' : ''}` : jsPrefix);
  // un freno con lanzador (`launcher` en la lista) va detrás de él: `bash "<lanzador>" <intérprete> "<guion>"`. En
  // Windows no: la herramienta lanza ahí los ganchos con el bash de Git y el lanzador no está medido (límite declarado)
  const launcherOf = (h) => {
    if (windows || !h.launcher || !o.hooksDir) return null;
    const l = path.join(o.hooksDir, h.launcher);
    return fs.existsSync(l) ? l : null;
  };
  const runShAbs = o.runSh === undefined ? RUN_SH : o.runSh;
  const runShOk = Boolean(runShAbs) && fs.existsSync(runShAbs) && !unsafeChar(fwd(runShAbs));
  // En Windows un freno JS suelto antes de una herramienta va por el lanzador (run-sh-hook.js) con `--gate`: el 2 sale
  // como la respuesta «deny» con 0. PowerShell cambia el 2 de un programa por 1, que el asistente toma como aviso, y el
  // freno dejaba pasar el comando. La entrada única de los frenos de consola (`members`) ya contesta así sola
  const jsGateWin = (h) => windows && isGate(h) && runnerFor(h.spec) === 'node' && !h.members;
  const headFor = (h, script) => {
    if (jsGateWin(h)) return `${jsHead(h, script)} "${written(runShAbs, h, script)}" --gate`;
    return launcherOf(h) ? `bash "${written(launcherOf(h), h, script)}" ${jsHead(h, script)}` : jsHead(h, script);
  };
  // En Windows un `.sh` va por Node y el lanzador (run-sh-hook.js), que encuentra el bash de Git en su carpeta de
  // instalación. Con `bash` a secas, una sesión de Claude Code que arrancó sin Git lanza el hook por PowerShell, no
  // encuentra `bash` y lo toma como falla que frena (sin Git Bash «sólo 0 o 2 cuentan»): se traba toda la sesión. Un
  // freno va con `--gate`: el 2 sale como la respuesta «deny» con 0, que PowerShell no cambia por 1.
  // Sólo con el Node propio del arnés, por su ruta absoluta: con `node` a secas, esa misma sesión tampoco encuentra
  // `node`, y en una con Git Bash y sin `node` en el PATH el freno no correría y el comando pasaría sin revisar. Sin ese
  // Node, o sin el lanzador en el árbol, va `bash "<guion>"`
  const shViaNode = windows && ownNode && Boolean(runShAbs) && fs.existsSync(runShAbs);
  const shHead = (h, script) => (shViaNode ? `${jsHead(h, script)} "${written(runShAbs, h, script)}"${isGate(h) ? ' --gate' : ''}` : 'bash');
  const headOf = (h, runner, script) => (runner === 'node' ? headFor(h, script) : runner === 'bash' ? shHead(h, script) : runner);
  return { written, jsHead, launcherOf, headFor, runShAbs, runShOk, shViaNode, shHead, headOf, jsGateWin };
}

/**
 * El comando con que el aplicador registra en Windows el hook `h` (una entrada de la lista, o la entrada única con sus
 * `members: [{ file, matcher }]`) cuyo guion está en `script`. `o`: `interp`, `floor` y `runSh`, como al aplicar.
 */
function windowsHookCommand(h, script, o = {}) {
  const heads = hookHeads(Object.assign({}, o, { platform: 'windows' }));
  const members = (h.members || []).map((m) => ` --member "${fwd(m.file)}" "${m.matcher}"`).join('');
  return `${heads.headOf(h, runnerFor(h.spec), script)} "${fwd(script)}"${members}`;
}

function applyToSettings(settings, o) {
  const windows = o.platform === 'windows';
  const env = o.env || {};
  // tres clases de spec: `@tcg:` (scripts/hooks del árbol), `@int:` (integrations/ del árbol) y el resto (skills/)
  const intDir = o.integrationsDir || path.join(path.dirname(path.dirname(o.hooksDir)), 'integrations');
  const resolve = (spec) => {
    if (spec.startsWith('@tcg:')) return inCommand(path.join(o.hooksDir, spec.slice(5)));
    const i = intSpec(spec);
    return inCommand(i ? path.join(intDir, i.name, i.rel) : path.join(o.skills, spec));
  };
  const repoPathOf = (spec) => {
    if (spec.startsWith('@tcg:')) return `scripts/hooks/${spec.slice(5)}`;
    const i = intSpec(spec);
    return i ? `integrations/${i.name}/${i.rel}` : `skills/${spec}`;
  };
  const repoOf = (spec) => (spec.startsWith('@tcg:') ? path.dirname(path.dirname(o.hooksDir)) : (intSpec(spec) ? path.dirname(intDir) : path.dirname(o.skills)));
  if (!settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) settings.hooks = settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks) ? settings.hooks : {};
  const hooks = settings.hooks;
  // La forma de un grupo nuevo (el texto del filtro y si `matcher` va antes que `hooks`): prender el gancho único vacía
  // grupos que se borran, y apagar los vuelve a crear; tienen que volver como estaban (visita del 9/12 en Windows, donde
  // Claude Code había escrito `matcher` primero). Primero la forma que el grupo tenía cuando se prendió (`o.shapes`,
  // guardada en la lista del gancho único); si no, el orden de los otros grupos del mismo evento; si no, el de la mayoría
  // del archivo; si no hay ninguno, `hooks` primero, como siempre. Con una lista de antes de esto (sin formas), el filtro
  // vuelve con el texto de la lista de ganchos.
  const shapes = groupShapes(hooks);
  const keptShapes = Object.assign({}, o.shapes && typeof o.shapes === 'object' ? o.shapes : {}, shapes);
  const firstBy = (groups) => {
    let yes = 0; let no = 0;
    for (const e of groups) {
      const ks = e && typeof e === 'object' && !Array.isArray(e) ? Object.keys(e) : [];
      if (ks.includes('matcher') && ks.includes('hooks')) { if (ks.indexOf('matcher') < ks.indexOf('hooks')) yes++; else no++; }
    }
    return yes === no ? null : yes > no;
  };
  const fileFirst = firstBy([].concat(...Object.keys(hooks).map((ev) => (Array.isArray(hooks[ev]) ? hooks[ev] : []))));
  const shapeFor = (ev, matcher, bucket) => {
    const remembered = keptShapes[`${ev}\0${normMatcher(matcher)}`];
    if (remembered && (remembered.matcher === null || typeof remembered.matcher === 'string')
      && normMatcher(remembered.matcher) === normMatcher(matcher)) {
      return { matcher: remembered.matcher, matcherFirst: Boolean(remembered.matcherFirst) };
    }
    if (!normMatcher(matcher)) return { matcher: null, matcherFirst: false };
    const ev1 = firstBy(bucket);
    return { matcher, matcherFirst: ev1 !== null ? ev1 : Boolean(fileFirst) };
  };
  const r = { added: [], existed: [], removed: [], missing: [], notInstalled: [], deferred: [], normalized: [], reformed: [], retimed: [], present: [], topAdded: [], envAdded: [] };
  // lo que se guarda en la lista del gancho único al prender: las formas de antes, con las de ahora encima
  r.shapes = keptShapes;
  const { written, jsHead, launcherOf, headFor, runShAbs, shViaNode, shHead, headOf, jsGateWin, runShOk } = hookHeads(o);
  // En Windows, un freno JS que no puede ir por el lanzador (falta en el árbol, o su ruta o la del freno traen un
  // carácter que un shell leería mal) no se registra en otra forma: esa avisaría y no frenaría por PowerShell. No se
  // escribe nada, como con una lista rota, y se nombra cada uno
  if (windows) {
    const bad = [];
    for (const h of o.decision.active) {
      if (!jsGateWin(h)) continue;
      const abs = resolve(h.spec);
      if (!fs.existsSync(abs)) continue;
      const ch = unsafeChar(fwd(abs));
      if (ch) bad.push(`${nameOf(h.spec)}: su ruta trae «${ch}», que un shell leería como otra cosa (${fwd(abs)})`);
      else if (!runShOk) bad.push(`${nameOf(h.spec)}: el lanzador ${runShAbs ? `(${fwd(runShAbs)}) no está en el árbol o su ruta trae un carácter que un shell leería mal` : 'no tiene ruta'}`);
    }
    // un freno registrado en varios eventos se nombra una vez
    if (bad.length) throw new ApplyError(`en Windows estos frenos no pueden quedar con la forma que frena por cualquier consola — no escribo nada:\n  · ${[...new Set(bad)].join('\n  · ')}\nMové el arnés a una carpeta sin «$», acento grave ni comilla doble, o volvé a instalarlo entero.`);
  }
  // se copia: un hook que queda como está pero cuyo archivo de antes ya no existe vuelve en su ruta nueva (abajo)
  const active = o.decision.active.slice();
  const activeSpecs = new Set(active.map((h) => h.spec));
  const inactive = o.decision.known.filter((s) => !activeSpecs.has(s));
  // un guion puede estar prendido en un evento y apagado en otro (el aviso de llegada de session-collision-guard.js va
  // siempre; su freno, sólo con su variable): lo apagado se saca por evento y guion, no sólo por guion
  const activeKeys = new Set(active.map((h) => `${h.event}\0${h.spec}`));
  const offInEvent = (ev) => o.list.hooks.filter((h) => h.event === ev && activeSpecs.has(h.spec) && !activeKeys.has(`${ev}\0${h.spec}`)).map((h) => h.spec);
  // …y lo que queda como está en un evento (sin perfil, un «siempre») no sale porque el mismo guion se apague en otro
  const leftInEvent = (ev, s) => Boolean(o.decision.leaveKeys && o.decision.leaveKeys.has(`${ev}\0${s}`));
  const cmdOf = (hk) => (hk && typeof hk === 'object' && typeof hk.command === 'string' ? hk.command : '');
  const keptByLeave = new Set([...(o.decision.leave || [])].map(intSpec).filter(Boolean).map((i) => path.posix.basename(i.rel)));
  const revive = new Set();   // `${evento}\0${guion}` de una ruta vieja que salió por estar muerta

  // 1 · sacar lo reemplazado, lo apagado y lo viejo
  for (const ev of Object.keys(hooks)) {
    const bucket = Array.isArray(hooks[ev]) ? hooks[ev] : [];
    const next = [];
    for (const entry of bucket) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.hooks)) { if (windows) next.push(entry); continue; }
      const kept = [];
      for (const hk of entry.hooks) {
        // la entrada del grupo de frenos de consola se identifica por su guion: sus argumentos nombran a sus frenos
        const cmd = preBashHead(cmdOf(hk));
        const cmdFwd = fwd(cmd);
        let why = null; let what = null;
        const sup = o.list.superseded.find((s) => (windows ? invokesRepoPath(cmd, s) : cmdFwd.includes(s) && JS_RUNNER.test(cmdFwd)));
        // la ruta vieja de un hook de integración que queda como está (no se sabe qué herramienta eligió) no se saca:
        // sacarla dejaría a la herramienta sin su hook hasta que la configuración se lea
        // …salvo que su archivo ya no exista: un hook que apunta a un archivo movido sólo da error; sale, y si se sabe su
        // ruta nueva vuelve ahí (estaba registrado, así que quedar como estaba es seguir corriendo)
        const supName = sup && path.posix.basename(sup);
        const guarded = sup && (keptByLeave.has(supName) || (o.list.unreadIntegrationScripts && o.list.unreadIntegrationScripts.has(supName)));
        const state = guarded ? oldFileState(cmd, sup) : null;
        if (sup && (!guarded || state === 'gone')) {
          what = sup; why = guarded ? 'superseded: su archivo ya no está' : 'superseded by H10 dispatcher';
          if (guarded) revive.add(`${ev}\0${sup}`);
        } else if (state === 'unknown') {
          // se conserva, y se dice: sin una ruta absoluta no se puede mirar si el archivo todavía existe
          r.missing.push({ event: ev, matcher: entry.matcher || '', relpath: `${sup} (ruta vieja que no se puede comprobar; si su archivo se movió, corregila a mano)`, label: '' });
        }
        if (!what) {
          const off = [...inactive, ...offInEvent(ev)].find((s) => !leftInEvent(ev, s) && (windows ? invokesRepoPath(cmd, repoPathOf(s)) : namesFile(cmd, resolve(s))));
          if (off) { what = off; why = o.decision.dispatched && o.decision.dispatched.has(off) && ev === 'SessionStart' ? 'lo corre el gancho único de arranque (startup-notices.js)' : o.decision.grouped && o.decision.grouped.has(off) && ev === 'PreToolUse' ? PRE_BASH_WHY : o.decision.profileOff.has(off) ? 'fuera del perfil minimal' : 'disabled by env var'; }
        }
        // un freno del grupo registrado suelto para una herramienta de consola sale: lo corre la entrada del grupo. Su
        // registro para otras herramientas (Edit, Write, AskUserQuestion…) queda
        if (!what && ev === 'PreToolUse' && o.decision.grouped && o.decision.grouped.size && !isPreBashCmd(cmd) && matcherReachesConsole(entry.matcher)) {
          const g = [...o.decision.grouped].find((s) => (windows ? invokesRepoPath(cmd, repoPathOf(s)) : namesFile(cmd, resolve(s))));
          if (g) { what = g; why = PRE_BASH_WHY; }
        }
        if (!what) {
          const lf = o.list.legacy.find((f) => cmd.includes(f) || cmdFwd.includes(f));
          if (lf) { what = lf; why = 'legacy path migrado a @tcg (repo guides)'; }
        }
        if (what) r.removed.push({ event: ev, relpath: what, why }); else kept.push(hk);
      }
      if (kept.length) { entry.hooks = kept; next.push(entry); }
    }
    if (next.length) hooks[ev] = next; else delete hooks[ev];
  }

  // 1b · lo que quedaba como está y salió por apuntar a un archivo que ya no existe vuelve en su ruta nueva: la que
  // declara `moved_to` de la lista (sin ella no se adivina por el nombre: dos integraciones pueden tener el mismo guion)
  for (const key of revive) {
    const [ev, sup] = key.split('\0');
    const spec = (o.list.movedTo || {})[sup];
    if (!spec || activeSpecs.has(spec) || !(o.decision.leave || new Set()).has(spec)) continue;
    const h = o.list.hooks.find((x) => x.spec === spec && x.event === ev);
    if (h) { active.push(h); activeSpecs.add(spec); }
  }

  // 2 · el orden canónico y los matchers con que la lista registra cada guion
  const orden = new Map();   // posix: `${ev}\0${abs}` → idx · windows: lista de {ev, repoPath, idx}
  const ordenWin = [];
  active.forEach((h, i) => {
    const abs = resolve(h.spec);
    if (!orden.has(`${h.event}\0${abs}`)) orden.set(`${h.event}\0${abs}`, i);
    ordenWin.push({ ev: h.event, repoPath: repoPathOf(h.spec), idx: i });
  });
  if (!windows) {
    const byFile = new Map([...orden].map(([k, i]) => { const [ev, abs] = k.split('\0'); return [`${ev}\0${fileId(abs)}`, i]; }));
    for (const [ev, bucket] of Object.entries(hooks)) {
      for (const entry of Array.isArray(bucket) ? bucket : []) {
        for (const hk of entry && Array.isArray(entry.hooks) ? entry.hooks : []) {
          for (const q of quotedPaths(preBashHead(cmdOf(hk)))) {
            if (path.isAbsolute(q) && !orden.has(`${ev}\0${q}`) && byFile.has(`${ev}\0${fileId(q)}`)) orden.set(`${ev}\0${q}`, byFile.get(`${ev}\0${fileId(q)}`));
          }
        }
      }
    }
  }
  const indiceDelArnes = (ev, hk) => harnessIndexOf(ev, hk, { windows, orden, ordenWin });
  const wanted = new Map();
  for (const h of active) {
    const k = `${h.event}\0${windows ? repoPathOf(h.spec) : resolve(h.spec)}`;
    if (!wanted.has(k)) wanted.set(k, new Set());
    wanted.get(k).add(normMatcher(h.matcher));
  }
  const isStrictSubset = (a, b) => { const A = a.split('|').filter(Boolean); const B = new Set(b.split('|').filter(Boolean)); return A.length > 0 && A.length < B.size && A.every((x) => B.has(x)); };
  // un `.js` es el mismo hook en las dos formas del intérprete: se reconoce y se reescribe en su lugar
  // una ruta muerta que termina en la misma ruta del repo (una carpeta de versión que ya se borró) es el mismo hook: se
  // re-arraiga en vez de quedar al lado, dando error en cada evento
  // …y también una carpeta de versión que sigue en el disco: seguir ahí es correr los ganchos de antes de actualizar
  const versionesDe = fwd(path.join(path.dirname(path.dirname(path.dirname(o.hooksDir))), 'versions'));
  const deUnaVersion = (sc, h) => { const f = fwd(sc); return f !== fwd(resolve(h.spec)) && f.toLowerCase().startsWith(`${versionesDe.toLowerCase()}/`) && f.split('/').slice(versionesDe.split('/').length + 1).join('/') === repoPathOf(h.spec); };
  const deadSame = (cmd, h) => { const sc = scriptOf(cmd); return Boolean(sc) && fwd(sc).endsWith(`/${repoPathOf(h.spec)}`) && (!fs.existsSync(sc) || deUnaVersion(sc, h)); };
  const sameHook = (cmd, h, abs, runner) => (windows ? invokesRepoPath(cmd, repoPathOf(h.spec)) : (namesFile(cmd, abs) || deadSame(cmd, h)) && (runner === 'node' ? JS_RUNNER.test(cmd) : cmd.includes(`${runner} "`)));
  // el comando con el intérprete que corresponde, si el de hoy es otro: sólo se cambia el intérprete (el guion queda escrito
  // como estaba); null si ya está bien o no es un `.js`
  const reform = (cmd, runner, h, absCmd) => {
    // un `.sh` en Windows pasa a la forma con el lanzador (o se queda en ella), con el guion como estaba escrito si existe
    if (runner === 'bash' && shViaNode) {
      const sc = scriptOf(cmd);
      const script = sc && fs.existsSync(sc) && !deadSame(cmd, h) ? sc : absCmd;
      const next = keepSameFilePaths(`${shHead(h, script)} "${script}"`, cmd);
      return next === String(cmd).trim() ? null : next;
    }
    // sin el Node del arnés, un `.sh` de Windows escrito con el lanzador vuelve a `bash "<guion>"` (ver shHead)
    if (runner === 'bash' && windows && /run-sh-hook\.js"/.test(String(cmd))) {
      const sc = scriptOf(cmd);
      return `bash "${sc && fs.existsSync(sc) && !deadSame(cmd, h) ? sc : absCmd}"`;
    }
    // un `.sh` en Mac y Linux no cambia de intérprete: sólo sale de la carpeta de una versión
    if (runner !== 'node') { const sc = scriptOf(cmd); return sc && deUnaVersion(sc, h) ? String(cmd).split(sc).join(absCmd) : null; }
    // un lanzador delante (el de ahora o uno viejo) no es el intérprete: se mira lo que sigue
    const launched = /^\s*bash\s+"[^"]*node-missing-launcher\.sh"\s+/.exec(String(cmd || ''));
    const now = leadingInterpreter(launched ? String(cmd).slice(launched[0].length) : cmd);
    // sólo un intérprete que es un Node (`node`, o una ruta que termina en node/node.exe): otro comando no se toca
    if (!now || !/(?:^|[/\\"])node(?:\.exe)?"?$/i.test(now)) return null;
    // el guion queda como estaba escrito si existe; la ruta de una versión, borrada o no, vuelve a la estable
    const old = scriptOf(cmd);
    const script = old && fs.existsSync(old) && !deadSame(cmd, h) ? inCommand(old) : absCmd;
    // el lanzador escrito queda si existe, y sale por el árbol del guion si ahí es el mismo archivo: correr el aplicador
    // por el enlace o por el clon no cambia la línea
    const keptL = launched && /"([^"]+)"/.exec(launched[0])[1];
    const head = launcherOf(h) && keptL && fs.existsSync(keptL) ? `bash "${written(keptL, h, script)}" ${jsHead(h, script)}` : headFor(h, script);
    const next = keepSameFilePaths(`${head} "${script}"`, cmd);
    return next === String(cmd).trim() ? null : next;
  };
  const takeNarrower = (bucket, h, abs, runner) => {
    const taken = [];
    const target = normMatcher(h.matcher);
    if (!target) return taken;
    const want = wanted.get(`${h.event}\0${windows ? repoPathOf(h.spec) : abs}`) || new Set();
    for (const entry of [...bucket]) {
      const old = entry && typeof entry === 'object' && typeof entry.matcher === 'string' ? entry.matcher : '';
      const oldN = normMatcher(old);
      // sin matcher es «todos»: un hook que la lista pasó a un matcher se mueve ahí, no queda también en «todos»
      // (un aviso de arranque sin matcher corre también al compactar)
      if (want.has(oldN) || !(oldN ? isStrictSubset(oldN, target) : true)) continue;
      if (!entry || !Array.isArray(entry.hooks)) continue;
      const keep = [];
      for (const hk of entry.hooks) { if (sameHook(cmdOf(hk), h, abs, runner)) taken.push({ hook: hk, matcher: old }); else keep.push(hk); }
      if (keep.length === entry.hooks.length) continue;
      if (keep.length) entry.hooks = keep; else bucket.splice(bucket.indexOf(entry), 1);
    }
    return taken;
  };

  const deferSh = windows && env.TYCON_HARNESS_LOCK_HELD === '1' && env.TYCON_HARNESS_GIT_BASH_HEALTH !== '1' && !o.check;

  // 3 · registrar
  active.forEach((h, specIdx) => {
    const abs = resolve(h.spec);
    const id = `${h.event}:${h.spec}`;
    const runner = runnerFor(h.spec);
    const isSh = runner === 'bash';
    const repo = repoOf(h.spec);
    if (!fs.existsSync(abs)) {
      r.missing.push({ event: h.event, matcher: h.matcher, relpath: h.spec, label: h.label });
      if (windows) r.notInstalled.push({ kind: 'missing', event: h.event, relpath: nameOf(h.spec), repo });
      return;
    }
    const absCmd = windows ? fwd(abs) : abs;
    // En Windows un .sh va por Node y el lanzador (shHead, arriba). Nunca con la ruta absoluta del bash de Git entre
    // comillas: lanzado por PowerShell es un error de sintaxis y sale 1 aun con una entrada legítima.
    // un `.js` con el Node del arnés si está (sin comillas, o con comillas en Mac y Linux si la ruta trae
    // espacios); si no, `node`. La ruta del intérprete nunca deja un hook sin registrar: lo decide sólo la del guion
    // la entrada del grupo de frenos de consola lleva sus frenos como argumentos, en el orden de la lista; uno que falta
    // en el disco o con una ruta que un shell leería mal no va, y se dice como si fuera suelto
    const sameFile = (a, b) => (windows ? fwd(a).toLowerCase() === fwd(b).toLowerCase() : a === b || fileId(a) === fileId(b));
    // en Windows un freno de la entrada se reconoce como un gancho suelto: por su ruta dentro del repo, llegue por el clon,
    // por el enlace o con otras mayúsculas, si el archivo escrito existe y no es de la carpeta de una versión (seguir ahí
    // es correr los frenos de antes de actualizar, como un gancho suelto: deUnaVersion)
    const sameMember = (written, spec, maCmd) => (windows
      ? fwd(written).toLowerCase().endsWith(`/${repoPathOf(spec).toLowerCase()}`) && fs.existsSync(written) && !deUnaVersion(written, { spec })
      : sameFile(written, maCmd));
    // lanzado por un harness.js de antes (deferSh): un freno .sh de la entrada única se trata como uno suelto. Si la
    // entrada ya lo lleva, queda en su línea y no va al informe; si no lo lleva, no entra en esta ejecución y se dice
    // los frenos que la entrada registrada ya lleva en su línea
    let prevFiles = [];
    if (Array.isArray(h.members)) {
      for (const entry of Array.isArray(hooks[h.event]) ? hooks[h.event] : []) {
        const cur = entry && Array.isArray(entry.hooks) ? entry.hooks.find((hk) => sameHook(cmdOf(hk), h, abs, runner)) : null;
        if (cur) { prevFiles = preBashMembersOf(cmdOf(cur)).map((x) => x.file); break; }
      }
    }
    const heldFiles = deferSh ? prevFiles : [];
    const groupMembers = [];
    for (const m of h.members || []) {
      const ma = resolve(m.spec);
      const maCmd = windows ? fwd(ma) : ma;
      if (!fs.existsSync(ma)) {
        r.missing.push({ event: h.event, matcher: m.matcher, relpath: m.spec, label: `freno de la entrada única (${nameOf(m.spec)})` });
        if (windows) r.notInstalled.push({ kind: 'missing', event: h.event, relpath: nameOf(m.spec), repo: repoOf(m.spec) });
        continue;
      }
      const mch = unsafeChar(maCmd) || unsafeChar(m.matcher);
      if (mch) { r.notInstalled.push({ kind: 'unsafe-path', event: h.event, relpath: nameOf(m.spec), repo: repoOf(m.spec), path: maCmd, char: mch }); continue; }
      const held = deferSh && runnerFor(m.spec) === 'bash';
      if (held && !heldFiles.some((f) => sameMember(f, m.spec, maCmd))) { if (!r.deferred.includes(nameOf(m.spec))) r.deferred.push(nameOf(m.spec)); continue; }
      // en Windows un freno .sh de la entrada pasa por lo mismo que uno suelto: con finales \r\n (sale 255 y no frena) o
      // sin poder leerlo, no entra; si ya estaba registrado (en la entrada o suelto), queda y se avisa
      const mEol = windows && runnerFor(m.spec) === 'bash' ? crlfOnDisk(ma) : null;
      if (mEol && (!mEol.ok || mEol.crlf)) {
        const was = prevFiles.some((f) => sameMember(f, m.spec, maCmd))
          || r.removed.some((x) => x.event === h.event && x.relpath === m.spec && x.why === PRE_BASH_WHY);
        const kind = mEol.ok ? 'crlf' : 'unverified';
        const extra = mEol.ok ? {} : { path: maCmd, reason: mEol.reason };
        r.notInstalled.push(Object.assign({ kind: was ? `${kind}-registered` : kind, event: h.event, relpath: nameOf(m.spec), repo: repoOf(m.spec) }, extra));
        if (!was) continue;
      }
      groupMembers.push({ spec: m.spec, file: maCmd, matcher: m.matcher, held });
    }
    // los frenos que la entrada única lleva de verdad en su línea: el informe nombra éstos, no los que pidió la lista
    // (uno que falta en el disco o con una ruta insegura no va en la línea, y tampoco al informe, como un gancho suelto;
    // un .sh que se queda sin juzgar, tampoco) (fuera de la enumeración: el informe en JSON que lee el .ps1 queda igual)
    if (Array.isArray(h.members)) Object.defineProperty(r, 'preBashWritten', { value: groupMembers.filter((m) => !m.held).map((m) => m.spec), enumerable: false, configurable: true });
    const memberArgs = groupMembers.map((m) => ` --member "${m.file}" "${m.matcher}"`).join('');
    const command = `${headOf(h, runner, absCmd)} "${absCmd}"${memberArgs}`;
    // la entrada del grupo no pasa por `reform` (que la rearmaría sin sus argumentos): se compara entera. La cabeza (el
    // intérprete y el guion) queda como estaba escrita si `reform` no la cambiaría, y los frenos van si son otros; un freno
    // que ya estaba queda con su ruta como estaba escrita (correr el aplicador por el enlace o por el clon no cambia la línea)
    const regroup = (cur) => {
      const headFix = reform(preBashHead(cur), runner, h, absCmd);
      const now = preBashMembersOf(cur);
      const same = now.length === groupMembers.length && now.every((x, i) => x.matcher === groupMembers[i].matcher && sameMember(x.file, groupMembers[i].spec, groupMembers[i].file));
      if (headFix === null && same) return null;
      // un freno que la entrada llevaba y que la lista ya no le da (apagado por su variable o por el perfil) sale, y se
      // dice como cuando se saca uno suelto
      const own = new Set((h.members || []).map((m) => m.spec));
      for (const x of now) {
        const off = (o.list.hooks || []).find((s) => isPreBashMember(s) && !own.has(s.spec)
          && fwd(x.file).toLowerCase().endsWith(`/${repoPathOf(s.spec).toLowerCase()}`));
        if (off && !r.removed.some((y) => y.event === h.event && y.relpath === off.spec)) r.removed.push({ event: h.event, relpath: off.spec, why: 'sale de la entrada única de los frenos de consola: apagado' });
      }
      const args = groupMembers.map((m) => {
        const was = now.find((x) => x.matcher === m.matcher && sameMember(x.file, m.spec, m.file));
        return ` --member "${was ? was.file : m.file}" "${m.matcher}"`;
      }).join('');
      return `${headFix === null ? preBashHead(cur) : headFix}${args}`;
    };
    const eol = windows && isSh ? crlfOnDisk(abs) : null;
    const crlf = !!(eol && eol.ok && eol.crlf);
    const unverified = !!(eol && !eol.ok);

    const bucketExisted = Array.isArray(hooks[h.event]);
    const bucket = bucketExisted ? hooks[h.event] : [];
    const target = normMatcher(h.matcher);
    let found = null;
    for (const entry of bucket) {
      if (!entry || typeof entry !== 'object' || normMatcher(entry.matcher) !== target || !Array.isArray(entry.hooks)) continue;
      found = entry.hooks.find((hk) => sameHook(cmdOf(hk), h, abs, runner)) || null;
      if (found) break;
    }
    const deferThis = deferSh && isSh;
    if (found && deferThis) { r.existed.push({ event: h.event, relpath: h.spec, deferred: true }); r.planKeep = (r.planKeep || []).concat(id); return; }
    let carried = null;
    if (!deferThis) {
      const narrow = takeNarrower(bucket, h, abs, runner);
      for (const n of (found ? narrow : narrow.slice(1))) r.removed.push({ event: h.event, relpath: h.spec, why: `duplicado con el matcher viejo «${n.matcher || '*'}»: queda el de «${h.matcher}»` });
      if (!found && narrow.length) carried = narrow[0];
    }
    const warnRegistered = () => {
      if (crlf) r.notInstalled.push({ kind: 'crlf-registered', event: h.event, relpath: nameOf(h.spec), repo });
      if (unverified) r.notInstalled.push({ kind: 'unverified-registered', event: h.event, relpath: nameOf(h.spec), repo, path: fwd(abs), reason: eol.reason });
    };
    if (found) {
      // el mismo hook en la otra forma del intérprete: se reescribe ESE comando, en su lugar (misma posición, matcher y
      // `async`), y se informa como cambio de forma
      const next = h.members ? regroup(cmdOf(found)) : reform(cmdOf(found), runner, h, absCmd);
      if (next) { r.reformed.push({ event: h.event, relpath: h.spec, from: leadingInterpreter(cmdOf(found)), to: headOf(h, runner, scriptOf(next)) }); found.command = next; }
      // el mismo hook escrito otra vez en el grupo (la ruta de una versión borrada al lado de la viva, lo que dejaba el
      // aplicador anterior): queda uno solo, el ya reescrito, sin importar en qué orden estaban
      const emptied = [];
      for (const entry of bucket) {
        if (!entry || normMatcher(entry.matcher) !== target || !Array.isArray(entry.hooks)) continue;
        const kept = scriptOf(found.command);
        const keep = entry.hooks.filter((hk) => hk === found || !sameHook(cmdOf(hk), h, abs, runner)
          || (cmdOf(hk) !== found.command && !deadSame(cmdOf(hk), h) && fwd(scriptOf(cmdOf(hk))) !== fwd(kept)));
        if (keep.length !== entry.hooks.length) {
          // en otro grupo con el mismo filtro (un «*» al lado de uno sin filtro, lo que dejaba el aplicador de antes), o
          // con la ruta de una versión borrada en el mismo grupo
          const why = entry.hooks.includes(found) ? 'repetido con una ruta que ya no existe: queda el de la ruta estable'
            : `repetido en otro grupo con el mismo filtro («${entry.matcher || '*'}»): queda el primero`;
          r.removed.push({ event: h.event, relpath: h.spec, why });
          entry.hooks = keep;
          if (!keep.length) emptied.push(entry);
        }
      }
      // el grupo que quedó sin ganchos sale, como en los otros caminos que sacan ganchos
      for (const e of emptied) { const i = bucket.indexOf(e); if (i >= 0) bucket.splice(i, 1); }
      // el modo de fondo y el plazo los manda la lista: uno ya registrado con otro valor se pone al día en su lugar
      if (withRewake(found, h)) r.retimed.push({ event: h.event, relpath: h.spec });
      r.existed.push({ event: h.event, relpath: h.spec });
      r.present.push(id);
      warnRegistered();
      return;
    }
    if (deferThis) { if (!r.deferred.includes(nameOf(h.spec))) r.deferred.push(nameOf(h.spec)); return; }
    if (carried) warnRegistered();
    else if (crlf) { r.notInstalled.push({ kind: 'crlf', event: h.event, relpath: nameOf(h.spec), repo }); return; }
    if (unverified && !carried) { r.notInstalled.push({ kind: 'unverified', event: h.event, relpath: nameOf(h.spec), repo, path: fwd(abs), reason: eol.reason }); return; }
    if (!carried) {
      // una ruta con `$`, acento grave o comilla doble: el comando lo lee un shell, que leería otra ruta. No se escribe un
      // comando roto, en ninguna plataforma
      const ch = unsafeChar(absCmd);
      if (ch) { r.notInstalled.push({ kind: 'unsafe-path', event: h.event, relpath: nameOf(h.spec), repo, path: absCmd, char: ch }); return; }
    }
    let hookObj; let label = h.label;
    if (carried) {
      hookObj = carried.hook; label = `${h.label} — matcher ${normMatcher(carried.matcher) ? 'ampliado' : 'reducido'} de «${carried.matcher || '*'}» a «${h.matcher}»`;
      const next = h.members ? regroup(cmdOf(hookObj)) : reform(cmdOf(hookObj), runner, h, absCmd);
      if (next) { r.reformed.push({ event: h.event, relpath: h.spec, from: leadingInterpreter(cmdOf(hookObj)), to: headOf(h, runner, scriptOf(next)) }); hookObj.command = next; }
    }
    else hookObj = { type: 'command', command };
    withRewake(hookObj, h);
    let appended = false;
    // entre los grupos con el mismo filtro, el que ya tiene ganchos del arnés: un grupo ajeno («*» o sin filtro) delante
    // no se queda con los avisos al apagar. Sin ninguno del arnés, el primero
    const sameFilter = bucket.filter((e) => e && typeof e === 'object' && normMatcher(e.matcher) === target);
    const ours = sameFilter.find((e) => Array.isArray(e.hooks) && e.hooks.some((x) => indiceDelArnes(h.event, x) !== null));
    const into = ours || sameFilter[0];
    if (into) {
      if (!Array.isArray(into.hooks)) into.hooks = [];
      into.hooks.splice(lugarCanonico(into.hooks.map((x) => indiceDelArnes(h.event, x)), specIdx), 0, hookObj);
      appended = true;
    }
    if (!appended) {
      const shape = shapeFor(h.event, h.matcher || '', bucket);
      const newEntry = shape.matcher === null ? { hooks: [hookObj] }
        : shape.matcherFirst ? { matcher: shape.matcher, hooks: [hookObj] } : { hooks: [hookObj], matcher: shape.matcher };
      const primeros = bucket.map((e) => {
        const ks = (e && Array.isArray(e.hooks) ? e.hooks : []).map((x) => indiceDelArnes(h.event, x)).filter((k) => k !== null);
        return ks.length ? Math.min(...ks) : null;
      });
      bucket.splice(lugarCanonico(primeros, specIdx), 0, newEntry);
    }
    if (!bucketExisted) hooks[h.event] = bucket;
    r.added.push({ event: h.event, matcher: h.matcher, relpath: h.spec, label });
    r.present.push(id);
  });

  // 4 · posix: la línea de arranque y las dos claves del arnés (como el bloque de Python del .sh)
  if (!windows) {
    for (const entry of Array.isArray(hooks.SessionStart) ? hooks.SessionStart : []) {
      for (const hk of entry && Array.isArray(entry.hooks) ? entry.hooks : []) {
        const cmd = cmdOf(hk);
        if (!cmd.includes('pull')) continue;
        const n = normalizePullLine(cmd);
        if (n.changed) { hk.command = n.cmd; r.normalized.push(cmd); }
      }
    }
  }
  return r;
}

// ── El comando ───────────────────────────────────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const a = { check: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const val = () => { const x = argv[++i]; if (x === undefined) throw new ApplyError(`apply-hooks: ${k} pide un valor`); return x; };
    if (k === '--check') a.check = true;
    else if (k === '--settings') a.settings = val();
    else if (k === '--platform') a.platform = val();
    else if (k === '--hooks-dir') a.hooksDir = val();
    else if (k === '--skills') a.skills = val();
    else if (k === '--list') a.list = val();
    else if (k === '--effects') a.effects = val();
    else if (k === '--report-out') a.reportOut = val();
    else if (k === '--json-out') a.jsonOut = val();
    else throw new ApplyError(`apply-hooks: no conozco la opción ${k}`);
  }
  return a;
}

/** Anota líneas en el temporal de piezas o del plan. Devuelve false si no pudo (y lo dice): quien llama decide si frena. */
function appendLines(file, lines) {
  if (!file || !lines.length) return true;
  try { fs.appendFileSync(file, lines.map((l) => `${l}\n`).join('')); return true; } catch (e) {
    process.stderr.write(`⚠ tycon: no pude anotar los hooks y ajustes en ${file} (${e.message})\n`);
    return false;
  }
}

/**
 * La plataforma con que se separa CLAUDE_CODE_PLUGIN_DIRS. Esa lista la lee Claude Code con el separador de la máquina,
 * no con el del shell del aplicador: el instalador de consola pasa `--platform posix` también en Git Bash de Windows (por
 * la forma de los comandos), y con «:» una ruta «C:\…» se parte y la carpeta del arnés se suma de nuevo en cada pasada.
 * `machine` es para las pruebas.
 */
function pluginDirsPlatform(platform, machine = process.platform) {
  return machine === 'win32' ? 'win32' : platform;
}

/**
 * El archivo mínimo de un gancho retirado: lee la entrada entera y sale 0 sin decir nada. Una sesión abierta antes de
 * que el gancho se retirara lo sigue llamando por su ruta en cada comando; sin archivo, muestra «Cannot find module».
 * El doctor (auditTree de harness/release.js) no lo cuenta «de más» sólo si el contenido es exactamente éste.
 */
const RETIRED_HOOK_TEXT = [
  '#!/usr/bin/env node',
  "'use strict';",
  '// Gancho retirado: lo deja el aplicador en la copia instalada para las sesiones abiertas antes de retirarlo.',
  '// Lee la entrada entera y sale 0 sin decir nada.',
  "try { require('fs').readFileSync(0); } catch (_) { /* sin entrada */ }",
  '',
].join('\n');
// sólo un gancho propio y en JS (el archivo mínimo lo corre node): de la carpeta de ganchos del árbol, o de la carpeta
// `scripts/` de una skill (una sesión abierta lo llama por las skills instaladas, un enlace que cae en el árbol)
const RETIRED_HOOK_RE = /^(?:scripts\/hooks|skills\/[A-Za-z0-9][A-Za-z0-9._-]*\/scripts)\/[A-Za-z0-9][A-Za-z0-9._-]*\.js$/;

/**
 * La ruta en el árbol del archivo mínimo de un gancho de la lista `superseded`, o null si el archivo mínimo no lo cubre.
 * La lista nombra los ganchos de dos formas: `scripts/hooks/<x>.js` tal cual, y los de una skill como en su registro,
 * `<skill>/scripts/<x>.js`, que viven bajo `skills/`.
 */
function retiredStubPath(entry) {
  if (typeof entry !== 'string') return null;
  const rel = entry.startsWith('scripts/hooks/') ? entry : `skills/${entry}`;
  return RETIRED_HOOK_RE.test(rel) ? rel : null;
}

/** ¿`root` es el clon que mueve el instalador? Su rama es la del mecanismo; la de un clon de trabajo o un worktree, no. */
function isInstalledClone(root) {
  try {
    const head = fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8').trim();
    return head === `ref: refs/heads/${require('./harness/sources.js').INSTALLED_BRANCH}`;
  } catch (_) { return false; }
}

/** Las carpetas de las skills que git sigue en el clon. Una de la persona no está; si git no contesta, ninguna. */
function trackedSkillFolders(root) {
  const { gitOut, sinGitDelPadre } = require('../lib/clean-git-env.js');
  const files = gitOut(root, ['ls-files', '-z', '--', 'skills'], { env: sinGitDelPadre() }) || '';
  return new Set(files.split('\0').map((f) => path.posix.dirname(f)));
}

/**
 * Anota `rel` en `.git/info/exclude` del clon instalado: git no lo cuenta como archivo sin seguir, y la vuelta atrás a
 * una versión que trae el gancho lo pisa en vez de frenar. La anotación vale también en las copias de trabajo de ese
 * clon, que comparten el archivo: ahí un archivo nuevo con el nombre de un gancho retirado no sale en `git status`.
 * Devuelve si quedó anotado.
 */
function excludeFromClone(root, rel) {
  const file = path.join(root, '.git', 'info', 'exclude');
  const line = `/${rel}`;
  try {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (text.split(/\r?\n/).includes(line)) return true;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
    return true;
  } catch (_) { return false; }
}

/**
 * En la copia instalada, deja el archivo mínimo en la ruta de cada gancho «superseded» propio que ya no está. La copia
 * instalada es la que trae el manifiesto de la versión, o el clon que mueve el instalador, donde además queda anotado en
 * su `exclude`. Un archivo que existe no se toca; en cualquier otro repo no escribe nada. El de una skill, sólo en una
 * carpeta que trae la versión (no en una skill de la persona, del equipo o de terceros) y que, por sus enlaces, queda
 * dentro del árbol. `root`: la carpeta del árbol (la de `scripts/hooks`). Devuelve las rutas escritas; nunca tira.
 */
function writeRetiredHookStubs(root, superseded) {
  const written = [];
  try {
    if (!root) return written;
    const clone = isInstalledClone(root);
    if (!clone && fs.existsSync(path.join(root, '.git'))) return written;
    let shipped;
    if (clone) shipped = trackedSkillFolders(root);
    else {
      let release = null;
      try { release = require('./harness/release.js'); } catch (_) { return written; }
      if (!release.MANIFEST_NAME || !fs.existsSync(path.join(root, release.MANIFEST_NAME))) return written;
      const manifest = release.readManifest(root);
      shipped = new Set(((manifest && manifest.files) || []).map((f) => f && typeof f.path === 'string' && path.posix.dirname(f.path)));
    }
    const realRoot = fs.realpathSync(root);
    for (const entry of superseded || []) {
      const rel = retiredStubPath(entry);
      if (!rel) continue;
      if (rel.startsWith('skills/') && !shipped.has(path.posix.dirname(rel))) continue;
      const abs = path.join(root, ...rel.split('/'));
      if (fs.existsSync(abs) || !fs.existsSync(path.dirname(abs))) continue;
      let realDir = '';
      try { realDir = fs.realpathSync(path.dirname(abs)); } catch (_) { continue; }
      if (!realDir.startsWith(realRoot + path.sep)) continue;
      if (clone && !excludeFromClone(root, rel)) continue;
      try { fs.writeFileSync(abs, RETIRED_HOOK_TEXT, { flag: 'wx', mode: 0o644 }); written.push(rel); } catch (_) { /* otro lo escribió, o no se puede: sigue el cartel */ }
    }
  } catch (_) { /* nunca corta la instalación */ }
  return written;
}

/**
 * El aviso de una Windows sin el bash de Git, o null si está o si la máquina no es una Windows. Mira la máquina, no
 * `--platform`. `ctx` es el de git-bash.js (`platform`, `env`, `exists`). Avisa y no corta: si no se puede buscar, calla.
 */
function gitBashNotice(ctx = {}) {
  let notice = null;
  try { notice = require('../lib/git-bash.js').windowsGitNotice(ctx); } catch (_) { /* un árbol copiado sin el buscador */ }
  return notice && notice.level === 'warn' ? `⚠ tycon: ${notice.text}. La instalación sigue.` : null;
}

function main(argv = process.argv.slice(2), env = process.env, { runConfig = null } = {}) {
  const a = parseArgs(argv);
  const sinGitBash = gitBashNotice({ env });
  if (sinGitBash) process.stderr.write(`${sinGitBash}\n`);
  const platform = a.platform || (process.platform === 'win32' ? 'windows' : 'posix');
  if (!['posix', 'windows'].includes(platform)) throw new ApplyError(`apply-hooks: --platform es posix o windows, no «${platform}»`);
  const windows = platform === 'windows';
  const home = os.homedir();
  const settingsPath = path.resolve(a.settings || env.TYCON_SETTINGS_PATH || path.join(home, '.claude', 'settings.json'));
  // se lanza también con la carpeta numerada de la versión: lo que se escribe nombra el enlace, que actualizar mueve
  const { throughLink } = require('./harness/tools.js');
  const hooksDir = throughLink(path.resolve(a.hooksDir || path.join(SCRIPTS_DIR, 'hooks')), home, env);
  if (!a.skills) throw new ApplyError('apply-hooks: falta --skills (la carpeta skills/ del arnés)');
  const skills = throughLink(path.resolve(a.skills), home, env);
  // las integraciones del mismo árbol que los hooks del núcleo
  const integrationsDir = path.join(path.dirname(path.dirname(hooksDir)), 'integrations');
  const list = loadList(a.list || path.join(SETUP_DIR, 'hooks-list.json'), { integrationsDir });
  for (const w of list.warnings || []) process.stderr.write(`apply-hooks: ${w}\n`);

  let raw = '';
  let existed = true;
  try { raw = fs.readFileSync(settingsPath, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw new ApplyError(`${settingsPath}: no pude leer settings.json (${e.message}) — no lo toco`);
    existed = false;
  }
  // un BOM al principio es válido en Windows y no lo hace ilegible (como harness/shared.js, managed.js y remove.js):
  // ConvertFrom-Json lo acepta, y sin esto el instalador de Windows entero se caería
  raw = raw.replace(/^﻿/, '');
  let settings;
  try { settings = raw.trim() ? JSON.parse(raw) : {}; } catch (e) {
    throw new ApplyError(`${settingsPath}: settings.json no es JSON (${e.message}) — no lo toco; arreglalo (o restaurá su copia .bak) y volvé a correr el instalador`);
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new ApplyError(`${settingsPath}: settings.json no es un objeto JSON — no lo toco`);

  const { integ, profile, switches } = readConfig({ env, runConfig });
  if (integ.timeTrackingProblem) process.stderr.write(`apply-hooks: ${integ.timeTrackingProblem}: los hooks de las integraciones de horas quedan como están\n`);
  if (switches.state === 'rota') process.stderr.write('apply-hooks: no pude leer los frenos de la organización (la configuración está rota): cada freno queda como lo dice su variable o como viene de fábrica\n');
  const minimalIds = loadMinimalIds(a.effects || path.join(SETUP_DIR, 'install-effects.json'), { integrationsDir });
  const has = (need) => need === 'telegram-plugin' && fs.existsSync(path.join(home, '.claude', 'plugins', 'cache', 'claude-plugins-official', 'telegram'));
  const envSw = envWithOrgSwitches(env, switches);
  // el gancho único sólo si está en el árbol que se registra (una copia parcial del árbol no lo trae: todo como antes)
  const startupFile = path.join(hooksDir, nameOf(STARTUP_SPEC));
  const startupHere = fs.existsSync(startupFile);
  // la lista de la máquina de antes, si el gancho está registrado: lo que queda «como está» sigue en ella (o vuelve a su
  // registro suelto al apagar). Sin el gancho registrado la lista es vieja (un registro restaurado de una copia)
  let previousNotices = null;
  let previousShapes = null;
  const startupRegistered = ((settings.hooks && settings.hooks.SessionStart) || []).some((g) => g && Array.isArray(g.hooks) && g.hooks.some((x) => x && typeof x.command === 'string' && /startup-notices\.js/.test(x.command)));
  if (startupHere && startupRegistered) { try { const j = JSON.parse(fs.readFileSync(require(startupFile).listPath('claude', env), 'utf8')); previousNotices = j && j.notices; previousShapes = j && j.shapes; } catch (_) { /* sin lista de antes */ } }
  const { decision: decided, notices: startupNotices } = withStartupDispatch(decide(list, { env: envSw, integ, profile, minimalIds, platform, has }), { on: startupHere && startupDispatchOn(envSw), list, previous: previousNotices });
  // la entrada única de los frenos de consola, si su guion está en el árbol que se registra (una copia parcial no la
  // trae: cada freno suelto, como antes). Lo que nombraba la entrada registrada cuenta para lo que queda «como está»
  // …ni una ruta que un shell leería mal (`$`, acento grave, comilla): la entrada no se podría registrar y se llevaría a
  // sus frenos, también a los de rutas sanas. Así, cada freno suelto, como antes, y no se registra sólo el de ruta insegura
  const preBashFile = path.join(hooksDir, nameOf(PRE_BASH_SPEC));
  const preBashHere = fs.existsSync(preBashFile) && !unsafeChar(windows ? fwd(preBashFile) : preBashFile);
  const deferShHere = windows && env.TYCON_HARNESS_LOCK_HELD === '1' && env.TYCON_HARNESS_GIT_BASH_HEALTH !== '1' && !a.check;
  // con la ruta insegura, la entrada que ya estaba registrada (por otra ruta) sale: sus frenos van sueltos y no corren dos veces
  const decision = preBashHere ? withPreBashGroup(decided, { list, previous: preBashPrevious(settings, list), deferSh: deferShHere }).decision
    : fs.existsSync(preBashFile) && !decided.known.includes(PRE_BASH_SPEC) ? Object.assign({}, decided, { known: decided.known.concat(PRE_BASH_SPEC) }) : decided;
  // el intérprete de los hooks `.js`: mirando el disco, también si este instalador corre suelto
  const interp = require('./harness/harness-node.js').interpreter({ env, platform: windows ? 'win32' : (process.platform === 'win32' ? 'linux' : process.platform) });
  // antes de todo, lo que pasa por un lugar viejo pasa al nuevo: así el resto lo reconoce por su ruta de hoy
  const relocated = relocateLegacyHooks(settings, { home, windows, env });
  const r = applyToSettings(settings, { list, decision, platform, hooksDir, skills, integrationsDir, check: a.check, env, settingsPath, interp, floor: throughLink(NODE_FLOOR, home, env), runSh: throughLink(RUN_SH, home, env), shapes: previousShapes });
  // los ganchos retirados que una sesión abierta antes todavía llama: su archivo mínimo, sólo en la copia instalada
  if (!a.check) writeRetiredHookStubs(path.dirname(path.dirname(hooksDir)), list.superseded);
  // la lista del gancho único: la escribe quien lo registra. Se borra sólo si este aplicador sacó el gancho (así una
  // corrida con otro settings.json, una prueba, no le borra la lista a la máquina)
  if (!a.check && startupHere) {
    const SN = require(startupFile);
    if (startupNotices && r.present.includes(`SessionStart:${STARTUP_SPEC}`)) {
      try { SN.writeList('claude', startupNotices, { env, shapes: r.shapes }); } catch (e) {
        process.stderr.write(`apply-hooks: no pude escribir la lista de avisos de arranque (${e.message}): el gancho único corre los que van siempre y lo dice\n`);
      }
    } else if (r.removed.some((x) => x.relpath === STARTUP_SPEC)) SN.removeList('claude', { env });
  }
  // sin el Node del arnés, se dice en rojo y con el arreglo: nunca «en el próximo arranque»
  if (!interp.own && interp.switch !== 'off') {
    let repair = windows ? 'pwsh -File "<arnés>/scripts/install-tycon-hooks.ps1"' : 'bash "<arnés>/scripts/install-tycon-hooks.sh"';
    try { repair = require('../lib/node-floor.js').repairCommand(env, windows ? 'win32' : process.platform); } catch (_) { /* un árbol copiado sin el piso: el texto genérico */ }
    // tres casos, cada uno dicho como es: el Node del arnés está pero su ruta no entra en un comando; no está; o no está
    // y tampoco el piso (los hooks quedan con `node` a secas, los frenos incluidos)
    const why = interp.present ? `el Node del arnés está, pero ${interp.reason}` : (interp.reason || 'sin Node del arnés');
    const text = fs.existsSync(NODE_FLOOR)
      ? `✗ tycon: los hooks .js quedan por el piso de Node: ${why}`
      : `✗ tycon: los hooks .js quedan con el Node del PATH, frenos incluidos, sin piso de Node en este árbol: ${why}`;
    process.stderr.write(`${text}: corré \`${repair}\`\n`);
  }

  // las dos claves del arnés (posix): como el .sh, salvo que las haya hecho harness.js o el perfil no sea full
  // fuera de full (minimal, o el perfil sin saber) las dos claves tampoco se escriben ni se anotan; en
  // Windows las hace harness.js (scripts/setup/harness/shared.js)
  const sharedDone = windows || env.TYCON_HARNESS_SHARED_DONE === '1' || !decision.full;
  const added = r.added.map((x) => [x.event, x.matcher, x.relpath, x.label]);
  if (!sharedDone) {
    for (const [k, v] of Object.entries(TOP_CANONICAL)) if (!(k in settings)) { settings[k] = v; r.topAdded.push(k); }
    if (r.topAdded.length) added.push(['settings', '', `settings:${r.topAdded.join(',')}`, 'clave canónica del arnés']);
  }
  const removed = r.removed.map((x) => [x.event, x.relpath, x.why]);
  const lines = [];
  if (relocated.moved.length) { lines.push(`RELOCATED:${relocated.moved.length}`); for (const x of relocated.moved) lines.push(`  ~ ${x.event}: ${x.from} → ${x.to}`); }
  if (relocated.stuck.length) { lines.push(`STUCK:${relocated.stuck.length}`); for (const x of relocated.stuck) lines.push(`  ! ${x.event}: ${x.path} [${x.why}: corregila a mano]`); }
  if (r.normalized.length) lines.push(`NORMALIZED:${r.normalized.length}`);
  if (r.reformed.length) { lines.push(`REFORMED:${r.reformed.length}`); for (const x of r.reformed) lines.push(`  ~ ${x.event} → ${x.relpath}  [${x.from} → ${x.to}]`); }
  if (added.length) { lines.push(`ADDED:${added.length}`); for (const [e, m, p, l] of added) lines.push(`  + ${e} (matcher='${m || '*'}') → ${p}  [${l}]`); }
  if (r.existed.length) lines.push(`EXISTED:${r.existed.length}`);
  if (removed.length) { lines.push(`REMOVED:${removed.length}`); for (const [e, p, w] of removed) lines.push(`  - ${e} → ${p}  [${w}]`); }
  if (r.missing.length) { lines.push(`MISSING:${r.missing.length}`); for (const x of r.missing) lines.push(`  ! ${x.event} (matcher='${x.matcher || '*'}') → ${x.relpath}`); }
  // las rutas que un shell leería mal (en Windows lo imprime el .ps1 desde el JSON)
  const unsafe = r.notInstalled.filter((n) => n.kind === 'unsafe-path');
  if (!windows && unsafe.length) { lines.push(`UNSAFE:${unsafe.length}`); for (const n of unsafe) lines.push(`  !! ${n.event} → ${n.relpath}  [la ruta trae «${n.char}»: ${n.path}]`); }

  // la variable de `env` (después del informe, como en el .sh: escribe el archivo pero no tiene línea propia)
  const envObj = sharedDone ? {} : (settings.env && typeof settings.env === 'object' ? settings.env : (settings.env = {}));
  // la carpeta de los mods del arnés (la misma unión que shared.js): con TYCON_NO_MODS=1 no se toca
  const PD = sharedDone || env.TYCON_NO_MODS === '1' ? null : PDmod();
  if (!sharedDone) {
    for (const [k, v] of Object.entries(ENV_CANONICAL)) if (!(k in envObj)) { envObj[k] = v; r.envAdded.push(k); }
    const dirs = !PD ? { changed: false } : PD.addDir(envObj[PD.PLUGIN_DIRS_KEY], PD.ourDir(home), { sep: PD.separator(pluginDirsPlatform(platform)), home, inherited: env[PD.PLUGIN_DIRS_KEY] });
    if (dirs.changed) { envObj[PD.PLUGIN_DIRS_KEY] = dirs.value; r.envAdded.push(PD.PLUGIN_DIRS_KEY); r.pluginDirsAdded = true; }
    if (r.envAdded.length) added.push(['env', '', `env:${r.envAdded.join(',')}`, 'variable canónica del arnés']);
  }
  const modsPiece = Boolean(PD) && PD.hasDir(envObj[PD.PLUGIN_DIRS_KEY], PD.ourDir(home), { sep: PD.separator(pluginDirsPlatform(platform)), home });

  const where = settingsPath;
  const outOfReport = env.TYCON_REPORT_PIECES ? r.present.filter((id) => !reportableHookId(id, env)) : [];
  if (outOfReport.length) {
    process.stdout.write(`tycon: ${outOfReport.length} hook(s) con un prefijo o un evento que quien me lanzó no declara entender no van al informe ` +
      `(siguen registrados): ${outOfReport.join(', ')}\n`);
  }
  // la entrada única va al informe como sus frenos, cada uno con su nombre, y no como una pieza más: cada freno sigue
  // registrado (dentro de ella), quien lee el informe (el estado del arnés, el doctor, la cuenta de los que frenan) los ve
  // como antes, y desinstalar un freno lo saca de la entrada (la entrada se va con el último)
  const groupEntry = decision.active.find((h) => h.spec === PRE_BASH_SPEC && Array.isArray(h.members));
  const withMembers = (ids) => [...new Set(ids.flatMap((id) => (groupEntry && id === `PreToolUse:${PRE_BASH_SPEC}`
    ? (r.preBashWritten || groupEntry.members.map((m) => m.spec)).map((spec) => `PreToolUse:${spec}`) : [id])))];
  appendLines(env.TYCON_REPORT_PIECES, [
    ...withMembers(r.present.filter((id) => !outOfReport.includes(id))).map((id) => `hook\t${where}\t${id}`),
    ...(sharedDone ? [] : [
      ...Object.entries(TOP_CANONICAL).filter(([k, v]) => settings[k] === v).map(([k, v]) => `setting\t${where}\t${k}\t${JSON.stringify(v)}`),
      ...Object.entries(ENV_CANONICAL).filter(([k, v]) => envObj[k] === v).map(([k, v]) => `setting\t${where}\tenv.${k}\t${JSON.stringify(v)}`),
      ...(modsPiece ? [`setting\t${where}\t${PD.PLUGIN_DIRS_ID}\t${JSON.stringify(PD.ourDir(home))}`] : []),
    ]),
  ]);
  if (a.check) {
    const fresh = new Set(r.added.filter((x) => !x.rewritten).map((x) => `${x.event}:${x.relpath}`));
    // un gancho al que sólo se le corrige lo que manda la lista (el plazo, el modo de fondo) también cambia: el plan lo dice
    const rewritten = new Set([...r.added.filter((x) => x.rewritten), ...r.reformed, ...r.retimed].map((x) => `${x.event}:${x.relpath}`));
    // un plan al que le falta algo no se muestra: si no se pudo anotar, sale distinto de 0 y el instalador no arma el plan
    const planOk = appendLines(env.TYCON_PLAN_PIECES, [
      ...r.present.flatMap((id) => withMembers([id]).map((x) => `hook\t${where}\t${x}\t${fresh.has(id) ? 'add' : rewritten.has(id) ? 'update' : 'keep'}`)),
      ...(r.planKeep || []).map((id) => `hook\t${where}\t${id}\tkeep`),
      ...r.removed.map((x) => `hook\t${where}\t${x.event}:${x.relpath}\tremove`),
      // un gancho que pasa de la carpeta vieja a la nueva cambia: el plan lo dice
      ...relocated.moved.map((x) => `hook\t${where}\t${x.event}:${x.from}\tupdate`),
      ...r.normalized.map((c) => `pull-line\t${where}\t${c.split(/\s+/).filter(Boolean).join(' ')}\tupdate`),
      ...(sharedDone ? [] : [
        ...Object.entries(TOP_CANONICAL).map(([k, v]) => (r.topAdded.includes(k) ? `setting\t${where}\t${k}\tadd` : settings[k] === v ? `setting\t${where}\t${k}\tkeep` : null)).filter(Boolean),
        ...Object.entries(ENV_CANONICAL).map(([k, v]) => (r.envAdded.includes(k) ? `setting\t${where}\tenv.${k}\tadd` : envObj[k] === v ? `setting\t${where}\tenv.${k}\tkeep` : null)).filter(Boolean),
        ...(modsPiece ? [`setting\t${where}\t${PD.PLUGIN_DIRS_ID}\t${r.pluginDirsAdded ? 'add' : 'keep'}`] : []),
      ]),
    ]);
    if (!planOk) throw new ApplyError(`no pude anotar los hooks en el plan (${env.TYCON_PLAN_PIECES}): el plan quedaría incompleto y no se escribe`);
  }

  const changed = added.length > 0 || removed.length > 0 || r.normalized.length > 0 || r.reformed.length > 0 || r.retimed.length > 0 || relocated.moved.length > 0;
  let backup = null;
  if (!a.check && changed) {
    // con la foto del mecanismo de actualización (harness.js), la copia es esa foto: una sola, y el aviso dice dónde quedó
    const ts = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${ts.getFullYear()}-${pad(ts.getMonth() + 1)}-${pad(ts.getDate())}T${pad(ts.getHours())}-${pad(ts.getMinutes())}-${pad(ts.getSeconds())}`;
    if (existed && !env.TYCON_HARNESS_SNAPSHOT_DIR) {
      // dos corridas en el mismo segundo no se pisan la copia
      for (let n = 0; ; n++) {
        const p = `${settingsPath}.bak.${stamp}${n ? `-${n}` : ''}`;
        try { fs.copyFileSync(settingsPath, p, fs.constants.COPYFILE_EXCL); backup = p; break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
      lines.push(`BACKUP:${backup}`);
    }
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const tmp = path.join(path.dirname(settingsPath), `.settings.${process.pid}.${Date.now()}.tmp`);
    // los permisos: los del archivo que estaba; uno nuevo nace 0600 (settings.json suele guardar tokens en `env`)
    let mode = 0o600;
    try { if (existed) mode = fs.statSync(settingsPath).mode & 0o777; } catch (_) { mode = 0o600; }
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { mode });
      fs.chmodSync(tmp, mode);   // writeFileSync aplica la umask: el permiso exacto, aparte
      fs.renameSync(tmp, settingsPath);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) { /* no quedó */ }
      throw new ApplyError(`${settingsPath}: no pude escribir settings.json (${e.message})`);
    }
  }
  // el aviso a la persona: qué gancho cambió de lugar, dónde quedó el respaldo y lo que no se pudo mover
  if (!a.check && (relocated.moved.length || relocated.stuck.length)) {
    const said = [];
    if (relocated.moved.length) said.push(`⚠️ tycon: ${relocated.moved.length} ruta(s) de los ganchos de ${settingsPath} pasaban por la carpeta vieja del arnés y ahora van por la nueva (sólo cambió ese tramo de la ruta)${backup ? `; el archivo de antes quedó en ${backup}` : env.TYCON_HARNESS_SNAPSHOT_DIR ? `; el archivo de antes quedó en la foto de la actualización (${env.TYCON_HARNESS_SNAPSHOT_DIR})` : ''}:`, ...relocated.moved.map((x) => `  ~ ${x.event}: ${x.from} → ${x.to}`));
    if (relocated.stuck.length) said.push(`⚠️ tycon: ${relocated.stuck.length} ruta(s) de los ganchos pasan por la carpeta vieja y no los pude mover solo; corregilos a mano antes del retiro de la carpeta vieja:`, ...relocated.stuck.map((x) => `  ! ${x.event}: ${x.path} (${x.why})`));
    process.stdout.write(`${said.join('\n')}\n`);
    for (const l of lines.filter((x) => /^(RELOCATED|STUCK|BACKUP):/.test(x))) process.stdout.write(`${l}\n`);
  }
  // un gancho del arnés al que se le corrigió el plazo o el modo de fondo: se dice cuál (con un plazo de más, un freno
  // que se agota deja pasar)
  if (!a.check && r.retimed.length) {
    process.stdout.write(`⚠️ tycon: ${r.retimed.length} control(es) del arnés tenían en ${settingsPath} un plazo o un modo de fondo distinto del declarado y quedaron como en la lista: ${r.retimed.map((x) => `${x.event} → ${nameOf(x.relpath)}`).join(', ')}\n`);
  }
  if (a.reportOut) fs.writeFileSync(a.reportOut, lines.length ? `${lines.join('\n')}\n` : '');
  if (a.jsonOut) {
    fs.writeFileSync(a.jsonOut, `${JSON.stringify({
      platform, settings: settingsPath, check: a.check, changed, backup,
      added: r.added, existed: r.existed.length, removed: r.removed, missing: r.missing, notInstalled: r.notInstalled,
      deferred: r.deferred, normalized: r.normalized.length, reformed: r.reformed, retimed: r.retimed, topAdded: r.topAdded, envAdded: r.envAdded,
      relocated: relocated.moved, relocatedStuck: relocated.stuck,
      profileLeave: [...decision.leave], profileOff: [...decision.profileOff],
    }, null, 2)}\n`);
  }
  return 0;
}

/**
 * La línea de comandos entera, como función: lo mismo que corre el arranque de este archivo como programa,
 * con su `try/catch`. Devuelve el código de salida. La llama la tanda del aplicador (scripts/setup/applier-batch.js),
 * que le pasa `runConfig` para leer la configuración en su mismo proceso.
 */
function cli(argv, opts = {}) {
  try { return main(argv, process.env, opts); } catch (e) {
    process.stderr.write(`✗ tycon: ${e instanceof ApplyError ? e.message : (e && e.stack) || e}\n`);
    return 1;
  }
}

module.exports = { RETIRED_HOOK_TEXT, RETIRED_HOOK_RE, retiredStubPath, writeRetiredHookStubs, PRE_BASH_SPEC,PRE_BASH_MATCHER, withPreBashGroup, isPreBashCmd, preBashHead, preBashMembersOf, preBashPrevious, specRepoPath, startupDispatchOn, withStartupDispatch, STARTUP_DISPATCHER, STARTUP_SPEC,relocateLegacyHooks, legacyMoves, OLD_JUDGE_PREFIXES, OLD_JUDGE_EVENTS, reportableHookId, scriptOf, NODE_FLOOR, RUN_SH, isPreBashMember, windowsHookCommand, unsafeChar, TOP_CANONICAL, ENV_CANONICAL, lugarCanonico, harnessIndexOf, validateList, loadList, loadMinimalIds, readConfig, envWithOrgSwitches, decide, applyToSettings, normMatcher, invokesRepoPath, namesFile, runnerFor, normalizePullLine, pluginDirsPlatform, gitBashNotice, main, cli, ApplyError };

if (require.main === module) process.exitCode = cli(process.argv.slice(2));
