#!/usr/bin/env node
/**
 * build/deploy-codex-hooks.js — despliega adapters/codex/hooks.json a ~/.codex/hooks.json
 * con MERGE QUIRÚRGICO. Lo invoca install-tycon-hooks.sh dentro del
 * bloque TYCON_CODEX=1; nunca corre solo en máquinas sin la llave.
 *
 * Filosofía = la del instalador de settings.json de Claude: lo que el dev escribió a mano en
 * ~/.codex/hooks.json queda INTACTO; solo se reemplazan las entradas TYCON. La propiedad se
 * detecta por PATH en el comando (contiene el clon del arnés o el de agent-skills)
 * — sin markers que se pierdan al editar a mano.
 *
 * - ${TCG} y ${SKILLS} del fragmento se sustituyen por las rutas reales de esta máquina.
 * - Al archivo desplegado va SOLO la clave estándar `hooks` (el __doc y pending_e2 del
 *   fragmento son metadata del repo — tolerancia de claves extrañas en Codex no probada).
 * - Backup una sola vez (~/.codex/hooks.json.bak-tycon) antes del primer cambio.
 * - Atomic write. Idempotente: correrlo dos veces deja el mismo archivo.
 * - Exit 0 con línea "sin cambios" o "desplegado" — el instalador imprime el aviso de TRUST
 *   solo cuando hubo cambios (Codex aprueba cada hook por su contenido: cada cambio pide aprobarlo de nuevo;
 *   se re-aprueba con /hooks en una sesión interactiva).
 *
 * Uso: node deploy-codex-hooks.js [--dry-run] [--selftest]
 *      env: CODEX_HOME (default ~/.codex) · TYCON_SKILLS_DIR (por defecto, las skills instaladas)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// por el enlace, si este árbol es la versión a la que apunta: esta ruta queda escrita, y actualizar sólo mueve el enlace
// (una copia parcial del árbol no trae al que sabe del enlace, y una copia tampoco es la versión a la que apunta)
const TCG = (() => {
  const tree = path.resolve(__dirname, '..');
  const tools = path.join(tree, 'scripts', 'setup', 'harness', 'tools.js');
  return fs.existsSync(tools) ? require(tools).throughLink(tree, os.homedir(), process.env) : tree;
})();
// Resolución TOLERANTE (raíz O carpeta de skills — las dos semánticas conviven documentadas).
// La variante «instalada», porque estas rutas quedan ESCRITAS en ~/.codex/hooks.json:
// con «el propio clon primero» los comandos pasarían a apuntar al clon del arnés.
const SKILLS = require(path.join(__dirname, '..', 'scripts', 'lib', 'skills-dir.js')).resolveInstalledSkillsDirs().repo;
// Los marcadores que el fragmento lleva como texto y el despliegue cambia por rutas (no son plantillas de JS).
const PH_TCG = '$' + '{TCG}';
const PH_SKILLS = '$' + '{SKILLS}';
const SH_RUNNER = 'scripts/lib/run-sh-hook.js';
// El freno de producción, como lo escribe el fragmento, y el lanzador que lo corre en una máquina con el freno instalado
// (install-guard.sh, de root): el mismo que registra la configuración administrada de Claude Code. Corre la copia de
// /opt/tycon con el Node de root, y si el freno no contesta a los 14 s frena el comando. Llamado directo, un freno colgado
// o cortado por Codex deja correr el comando.
const PROD_GUARD_CMD = `node ${PH_TCG}/scripts/hooks/prod-access-guard.js`;
const PROD_SHIM = '/opt/tycon/node-shim.sh';
/** El lanzador del freno de producción, si esta máquina lo tiene instalado (nunca en Windows: el freno no se instala ahí). */
function prodShimOf(platform = process.platform) {
  if (platform === 'win32') return null;
  try { return fs.statSync(PROD_SHIM).isFile() ? PROD_SHIM : null; } catch (e) {
    // que falte es lo normal sin el freno instalado; otra falla deja a Codex con el freno directo, y se dice
    if (e && e.code !== 'ENOENT' && e.code !== 'ENOTDIR') {
      process.stderr.write(`deploy-codex-hooks: no pude mirar ${PROD_SHIM} (${e.code || e.message}); Codex llama al freno de producción directo, sin el lanzador.\n`);
    }
    return null;
  }
}

/**
 * El fragmento con `${TCG}` y `${SKILLS}` cambiados por las rutas de esta máquina, texto por texto.
 *
 * 🔴 POR QUÉ NO SOBRE EL JSON ENTERO. Reemplazar en el fragmento ya serializado y volver a leerlo falla: con una ruta de
 * Windows (`C:\<carpeta de la persona>\.tycon\harness`) las barras invertidas caen SIN escapar adentro de un texto de JSON
 * y la lectura tira («Bad escaped character»), y el despliegue de hooks de Codex falla entero en cualquier Windows.
 * Reemplazando en cada texto, la ruta entra tal cual y quien serializa después la escapa.
 */
function substitute(fragment, tcg0, skills0, { interp = harnessInterpreter(), platform = process.platform, shortPath = null, prodShim = prodShimOf(platform) } = {}) {
  // En Windows, Codex lanza cada gancho con la consola de la sesión (`cmd` o PowerShell). Un `.sh` va por el lanzador en
  // Node, porque `bash` no está en el camino de búsqueda; un freno, también el `.js`, porque PowerShell cambia su 2 por 1 y
  // Codex sigue: el lanzador niega de una forma que no depende de la consola (scripts/lib/run-sh-hook.js). Barras normales
  const enWindows = platform === 'win32';
  // cmd corta o interpreta una ruta con `&`, `^` o `(` aunque no tenga espacios: el freno no arrancaría, y Codex sigue
  const needsQuotes = (v) => (enWindows ? /[^A-Za-z0-9_./:\\-]/ : /\s/).test(v);
  const tcg = enWindows ? String(tcg0).replace(/\\/g, '/') : tcg0;
  const skills = enWindows ? String(skills0).replace(/\\/g, '/') : skills0;
  const porLanzador = (x, ev) => {
    if (!enWindows) return x;
    // todo gancho antes de una herramienta va como freno: sin depender de leer la lista, que si falla dejaría seguir
    const m = (ev === 'PreToolUse' ? /^(?:bash|node) (\$\{(?:TCG|SKILLS)\}\/\S+\.(?:sh|js))$/ : /^bash (\$\{(?:TCG|SKILLS)\}\/\S+\.sh)$/).exec(x);
    if (!m) return x;
    return `node ${PH_TCG}/${SH_RUNNER}${ev === 'PreToolUse' ? ' --gate' : ''} ${m[1]}`;
  };
  // un comando del arnés que arranca con `node ` sale con el intérprete que decide
  // harness-node.js#interpreter MIRANDO EL DISCO (el Node propio del arnés, o `node`): la misma regla que el aplicador de
  // Claude Code, así quien despliega y quien audita (harness-parity.js, que llama a esta función) no se contradicen
  const prefix0 = (interp && interp.prefix) || 'node';
  // en Windows el comando no puede empezar con comillas: PowerShell lo toma como un texto, da error y Codex sigue. Un Node
  // en una ruta con espacio («C:\Program Files\nodejs») va por su nombre corto de Windows, que no tiene espacios; sin
  // nombre corto, `node` a secas (en cmd, un `node` de la carpeta del proyecto correría primero: por eso no es lo primero)
  const winPrefix = () => {
    const bare = prefix0.replace(/"/g, '');
    const short = (shortPath || windowsShortPath)(bare);
    const fwd = short ? String(short).replace(/\\/g, '/') : null;
    // el `~` del nombre corto no lo interpreta ninguna de las dos consolas en el medio de una ruta
    return fwd && /^[A-Za-z]:\//.test(fwd) && !/[^A-Za-z0-9_./:~-]/.test(fwd) ? fwd : 'node';
  };
  const prefix = enWindows && needsQuotes(prefix0.replace(/"/g, '')) ? winPrefix() : needsQuotes(prefix0) && !prefix0.startsWith('"') ? `"${prefix0}"` : prefix0;
  // sin el Node del arnés (y sin apagarlo a propósito), un comando del arnés va por el piso de Node, como en el aplicador
  // de Claude Code: con un Node viejo en el PATH vuelve a lanzar con el del arnés o lo dice
  const floor = path.join(tcg, 'scripts', 'lib', 'node-floor.js');
  const viaFloor = prefix === 'node' && interp && interp.switch !== 'off' && fs.existsSync(floor);
  // barras normales en las dos plataformas, como el prefijo del Node propio: así `plantillas` reconoce la forma venga del
  // árbol que venga
  const floorFwd = floor.replace(/\\/g, '/');
  const floorHead = `node ${needsQuotes(floorFwd) ? `"${floorFwd}"` : floorFwd}`;
  // un freno antes de una herramienta (en la lista de Claude Code, PreToolUse con effect: blocks) va con --gate: con un
  // Node viejo falla cerrado
  const gates = viaFloor ? codexGateTails(tcg) : [];
  const headFor = (orig, ev) => (!viaFloor ? prefix : ev === 'PreToolUse' && (gates.some((t) => orig.endsWith(`/${t}`)) || orig.includes(`${SH_RUNNER} --gate `)) ? `${floorHead} --gate` : floorHead);
  const withInterp = (orig, str, ev) => { const head = headFor(orig, ev); return head !== 'node' && /^node \$\{(?:TCG|SKILLS)\}/.test(orig) ? `${head}${str.slice('node'.length)}` : str; };
  // una ruta con espacio («C:\\Users\\Nombre Apellido»): el trozo del comando que la lleva va entre comillas dobles, si no el
  // hook queda escrito y no corre nunca
  const quoted = (str, name, value) => {
    if (!needsQuotes(value)) return str.split(name).join(value);
    return str.replace(new RegExp(`(\\S*)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\S*)`, 'g'), (m0, pre, post) => (pre.startsWith('"') ? m0.split(name).join(value) : `"${pre}${value}${post}"`));
  };
  // `ev`: el evento del bloque `hooks.<evento>` en el que está el comando
  const walk = (x, ev) => {
    // con el freno de producción instalado, Codex lo corre por su lanzador, como Claude Code
    if (typeof x === 'string' && ev === 'PreToolUse' && prodShim && x === PROD_GUARD_CMD) return prodShim;
    if (typeof x === 'string') { const y = porLanzador(x, ev); return withInterp(y, quoted(quoted(y, '${TCG}', tcg), '${SKILLS}', skills), ev); }
    if (Array.isArray(x)) return x.map((v) => walk(v, ev));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, ev)]));
    return x;
  };
  const byEvent = (m) => Object.fromEntries(Object.entries(m).map(([ev, v]) => [ev, walk(v, ev)]));
  if (fragment && fragment.hooks && typeof fragment.hooks === 'object' && !Array.isArray(fragment.hooks)) {
    const out = walk(Object.assign({}, fragment, { hooks: undefined }), null);
    out.hooks = byEvent(fragment.hooks);
    return out;
  }
  // el mapa de eventos solo (`{ PreToolUse: [...], Stop: [...] }`), como lo pide la auditoría de paridad
  if (fragment && typeof fragment === 'object' && !Array.isArray(fragment) && Object.keys(fragment).length
    && Object.entries(fragment).every(([k, v]) => /^[A-Z][A-Za-z]+$/.test(k) && Array.isArray(v))) return byEvent(fragment);
  return walk(fragment, null);
}

/**
 * El nombre corto de Windows de un archivo (`C:\PROGRA~1\nodejs\node.exe`), o null: fuera de Windows, si el archivo no
 * está, si el disco no guarda nombres cortos (entonces sale la misma ruta con su espacio) o si cmd no contesta. Lo da cmd
 * (`%~s`), que es quien los conoce; una vez por ruta en este proceso.
 */
const shortPaths = new Map();
function windowsShortPath(file) {
  if (process.platform !== 'win32' || !file || !fs.existsSync(file)) return null;
  if (shortPaths.has(file)) return shortPaths.get(file);
  let out = null;
  try {
    // la línea de cmd tal cual (sin las comillas que Node agrega a cada argumento): /s saca las de afuera
    const win = String(file).replace(/\//g, '\\');
    const r = require('child_process').spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${win}") do @echo %~sI"`], { encoding: 'utf8', windowsHide: true, timeout: 5000, windowsVerbatimArguments: true });
    const s = r.status === 0 ? String(r.stdout || '').trim().split(/\r?\n/).pop() : '';
    out = s && !/\s/.test(s) && fs.existsSync(s) ? s : null;
  } catch (_) { out = null; }
  shortPaths.set(file, out);
  return out;
}

/** La cola de ruta de cada freno antes de una herramienta de la lista de Claude Code (`scripts/hooks/x.js`, `tycon-pipeline/…`). */
function codexGateTails(tcg) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(tcg, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
    return list.hooks.filter((h) => h.event === 'PreToolUse' && h.effect === 'blocks' && /\.js$/.test(h.spec))
      .map((h) => (h.spec.startsWith('@tcg:') ? `scripts/hooks/${h.spec.slice(5)}` : h.spec));
  } catch (_) { return []; }
}

/** El intérprete de los hooks `.js` de esta máquina o `node` si el módulo no está (un árbol viejo). */
function harnessInterpreter(env = process.env) {
  try { return require(path.join(TCG, 'scripts', 'setup', 'harness', 'harness-node.js')).interpreter({ tree: TCG, env }); } catch (e) {
    // sólo si lo que falta es el propio harness-node.js (árbol viejo); si falta algo que él pide, se dice
    if (e && e.code === 'MODULE_NOT_FOUND' && /harness-node\.js/.test(String(e.message).split('\n')[0])) return { prefix: 'node', own: false };
    throw e;
  }
}

// ── Qué hooks del fragmento registra ESTA máquina ────────────────────────────────────────────────────────────────────
// El fragmento trae TODOS los hooks del lado Codex. Desplegado entero, con una integración apagada sus hooks (los de
// engram, la herramienta de horas y los nocturnos) quedarían registrados en Codex igual. Del lado Claude Code no, porque el aplicador
// (scripts/setup/apply-hooks.js) decide cada uno por el `when` de scripts/setup/hooks-list.json.
// La decisión es la MISMA del aplicador (`decide`, con la configuración leída por `readConfig`) y la usan quien
// despliega y quien audita (scripts/lib/harness-parity.js): no pueden mirar listas distintas.
//   · se filtran los hooks de una integración (`when: integration:*`) y los opt-in que nacen apagados (`optin:*` con
//     `default: off`, T-1323): éstos van sólo con su variable en `1`, como del lado Claude Code. Lo de siempre, los
//     opt-in que nacen prendidos y el perfil siguen como están en Codex. La decisión es la misma de Mac y Linux en las dos
//     plataformas: lo que Windows excluye por `platforms.windows` tampoco se filtra acá.
//   · el barrido de la herramienta de horas no está en la lista (del lado Claude Code no lo registra el aplicador): su integración va en
//     NOT_IN_HOOKS_LIST. El hook de CodeGraph tampoco está, y NO se filtra: del lado Claude Code lo registra
//     install-codegraph.sh sin mirar la llave `codegraph`, que es informativa y el perfil del equipo no trae (atarlo a
//     la llave lo sacaría de Codex a quien tiene CodeGraph instalado).
//   · sin el aplicador o la lista al lado (este archivo copiado suelto a un laboratorio): todo el fragmento.
//     Con la configuración rota o ilegible, también todo, y se dice: el aplicador tampoco toca nada en ese caso.
//   · los hooks de una integración no están en el fragmento: los declara su manifiesto (integrations/<nombre>/, los de
//     `tools` con codex) y activeFragment los suma con `${TCG}/integrations/…`. De una de horas van sólo los de la
//     elegida; de una de prender y apagar, los suyos si está prendida y los `always` siempre. Sin poder decidir, los
//     de prender y apagar van todos y los de horas ninguno.
const NOT_IN_HOOKS_LIST = Object.freeze({});

/** El `spec` de la lista que nombra el comando de un hook del fragmento (`@tcg:<guion>`, `@int:…` o `<skill>/…`), o null. */
function specOf(command) {
  const c = String(command || '');
  let m = /\$\{TCG\}\/scripts\/hooks\/(\S+)/.exec(c);
  if (m) return `@tcg:${m[1].replace(/"$/, '')}`;
  m = /\$\{TCG\}\/integrations\/([a-z0-9][a-z0-9-]*)\/(\S+)/.exec(c);
  if (m) return `@int:${m[1]}/${m[2].replace(/"$/, '')}`;
  m = /\$\{SKILLS\}\/skills\/(\S+)/.exec(c);
  return m ? m[1].replace(/"$/, '') : null;
}

/**
 * El fragmento con los hooks de Codex de las integraciones (de sus manifiestos) agregados: cada uno en el primer grupo
 * sin matcher de su evento (o uno nuevo), con `node ${TCG}/integrations/<nombre>/<guion>`. `only` elige cuáles de sus
 * registros se suman. Devuelve también esos registros, para decidir cuáles van. Sin la biblioteca de integraciones, el
 * fragmento tal cual.
 */
function withIntegrationHooks(raw, tcg, only = () => true) {
  let INT;
  const lib = path.join(tcg, 'scripts', 'lib', 'integrations.js');
  // sin la biblioteca en el árbol, no hay integraciones; con ella y sin poder cargarla, se dice
  try { INT = require(lib); } catch (e) { return { raw, entries: [], broken: fs.existsSync(lib) ? [`no pude cargar integrations.js (${e.code || e.message}): los hooks de Codex de las integraciones no se registran`] : [] }; }
  const dir = path.join(tcg, 'integrations');
  const entries = [];
  const all = INT.listManifests({ dir });
  // un manifiesto roto no suma hooks, y se dice: la integración elegida quedaría sin los suyos
  const broken = all.problems.map((b) => `la integración «${b.name}» tiene el manifiesto roto (${b.reasons.join('; ')}): sus hooks de Codex no se registran`);
  for (const m of all.manifests) entries.push(...INT.hookEntries(m, { tool: 'codex' }).filter(only));
  if (!entries.length) return { raw, entries, broken };
  const hooks = JSON.parse(JSON.stringify(raw.hooks || {}));
  for (const e of entries) {
    // la ruta ya pasó la regla del manifiesto (sólo letras, números, «.», «-», «_» y «/»): nada de ella llega al comando
    // como otra cosa que una ruta
    const p = INT.parseIntSpec(e.spec);
    if (!p) continue;
    const runner = /\.sh$/.test(p.rel) ? 'bash' : (/\.py$/.test(p.rel) ? 'python3' : 'node');
    const hook = { type: 'command', command: `${runner} \${TCG}/integrations/${p.name}/${p.rel}` };
    const groups = hooks[e.event] || (hooks[e.event] = []);
    let g = groups.find((x) => !x.matcher && !e.matcher) || groups.find((x) => x.matcher === e.matcher && e.matcher);
    if (!g) { g = e.matcher ? { matcher: e.matcher, hooks: [] } : { hooks: [] }; groups.push(g); }
    g.hooks.push(hook);
  }
  return { raw: Object.assign({}, raw, { hooks }), entries, broken };
}

/**
 * El fragmento con los hooks que esta máquina registra.
 * @param {{hooks: object}} raw  el fragmento tal cual (con ${TCG} y ${SKILLS})
 * @param {{env?: object, tcg?: string}} [opts]
 * @returns {{fragment: object, dropped: {event: string, spec: string, when: string}[], filtered: boolean, aviso: string|null,
 *   integrations?: object}}  `integrations`: los valores leídos (sólo si se filtró), para la huella de deploy-codex-all.js
 */
function activeFragment(raw0, { env = process.env, tcg = TCG } = {}) {
  const { raw, entries: intEntries, broken } = withIntegrationHooks(raw0, tcg);
  const rotos = broken.length ? broken.join(' · ') : null;
  const juntar = (...a) => a.filter(Boolean).join(' · ') || null;
  // sin poder decidir, los de una integración de horas NO van (registrarlos con la herramienta sin elegir haría
  // correr sus avisos en cada sesión); los de una de prender y apagar van sin filtrar, como el resto del fragmento
  const sinHoras = withIntegrationHooks(raw0, tcg, (e) => !String(e.when).startsWith('time:')).raw;
  const asIs = (aviso) => ({ fragment: sinHoras, dropped: [], filtered: false, aviso: juntar(aviso, rotos) });
  const listFile = path.join(tcg, 'scripts', 'setup', 'hooks-list.json');
  let ah;
  try { ah = require(path.join(tcg, 'scripts', 'setup', 'apply-hooks.js')); } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') return asIs(null);
    throw e;
  }
  if (!fs.existsSync(listFile)) return asIs(null);
  const list = ah.loadList(listFile, { integrationsDir: path.join(tcg, 'integrations') });   // una lista rota tira: no es «no hay hooks»
  const cfg = ah.readConfig({ env, libDir: path.join(tcg, 'scripts', 'lib') });
  if (cfg.integ.state !== 'ok') {
    return asIs(`la configuración del arnés ${cfg.integ.state === 'rota' ? 'está ROTA' : 'no se pudo leer'}: los hooks de Codex de las integraciones quedan registrados sin filtrar, como antes`);
  }
  const extra = Object.entries(NOT_IN_HOOKS_LIST).map(([spec, when]) => ({ event: null, spec, when, platforms: { windows: true } }));
  const all = list.hooks.concat(extra, intEntries);
  // los que dependen de una integración (llave o herramienta de horas) y los opt-in que nacen apagados
  const isGated = (h) => /^(integration|time):/.test(h.when) || (/^optin:/.test(h.when) && h.default === 'off');
  const gated = all.filter(isGated);
  const { active } = ah.decide({ hooks: gated }, { env, integ: cfg.integ, profile: { state: 'ok', value: 'full' }, minimalIds: null, platform: 'posix' });
  const dropped = [];
  const keep = (event, command) => {
    const spec = specOf(command);
    if (!spec) return true;
    const hits = all.filter((h) => h.spec === spec);
    const sameEvent = hits.filter((h) => h.event === event);
    const relevant = sameEvent.length ? sameEvent : hits;
    if (!relevant.length || relevant.some((h) => !isGated(h))) return true;
    if (relevant.some((h) => active.includes(h))) return true;
    dropped.push({ event, spec, when: relevant[0].when });
    return false;
  };
  const hooks = {};
  for (const [event, groups] of Object.entries(raw.hooks || {})) {
    const kept = [];
    for (const g of groups) {
      const hs = (g.hooks || []).filter((h) => keep(event, h.command));
      if (hs.length) kept.push(Object.assign({}, g, { hooks: hs }));
    }
    if (kept.length) hooks[event] = kept;
  }
  return { fragment: Object.assign({}, raw, { hooks }), dropped, filtered: true, aviso: rotos, integrations: Object.assign({}, cfg.integ.values, { timeTracking: cfg.integ.timeTracking }) };
}

// El gancho único de los avisos de arranque (T-714), del lado de Codex: con TYCON_STARTUP_DISPATCH, los avisos de arranque
// que la lista de ganchos marca `"dispatch": "startup"` (y no `"codex": false`) salen del SessionStart del fragmento y los
// corre scripts/hooks/startup-notices.js, registrado en el lugar del primero y en UserPromptSubmit (lo que terminó de
// fondo). La regla de la llave es la del aplicador de Claude Code (apply-hooks.js#startupDispatchOn).
const STARTUP_CMD = `node ${PH_TCG}/scripts/hooks/startup-notices.js --tool codex`;

/** El fragmento con el gancho único puesto, y los avisos que corre: `{ fragment, notices }` (`notices` null si no va). */
function withStartupDispatch(fragment, { on, tcg = TCG } = {}) {
  if (!on) return { fragment, notices: null };
  let disp;
  try {
    const SN = require(path.join(tcg, 'scripts', 'hooks', 'startup-notices.js'));
    const list = JSON.parse(fs.readFileSync(path.join(tcg, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
    disp = new Set(SN.dispatchable(list).filter((h) => h.codex).map((h) => h.name));
  } catch (_) { return { fragment, notices: null }; }   // sin el gancho en este árbol, todo como antes
  const hooks = JSON.parse(JSON.stringify(fragment.hooks || {}));
  const notices = [];
  for (const g of hooks.SessionStart || []) {
    const kept = [];
    for (const h of g.hooks || []) {
      const spec = specOf(h && h.command);
      const name = spec && spec.startsWith('@tcg:') ? spec.slice(5) : null;
      if (name && disp.has(name)) {
        notices.push({ name, matcher: '' });
        if (!kept.some((x) => x.command === STARTUP_CMD)) kept.push({ type: 'command', command: STARTUP_CMD });
        continue;
      }
      kept.push(h);
    }
    g.hooks = kept;
  }
  if (!notices.length) return { fragment, notices: null };
  const ups = hooks.UserPromptSubmit || (hooks.UserPromptSubmit = []);
  let g = ups.find((x) => !x.matcher);
  if (!g) { g = { hooks: [] }; ups.push(g); }
  g.hooks.push({ type: 'command', command: STARTUP_CMD });
  return { fragment: Object.assign({}, fragment, { hooks }), notices };
}

/**
 * Las formas de los comandos del fragmento, con ${TCG} y ${SKILLS} como "cualquier ruta".
 *
 * 🔴 POR QUÉ. Detectar la propiedad sólo por la ruta de ESTE clon no alcanza. Corrido desde
 * una copia temporal (las sesiones trabajan en clones descartables para no pisar el checkout
 * compartido), las entradas de la ruta real parecerían ajenas: se conservarían y se sumarían las de la
 * copia, y cada hook del arnés quedaría registrado varias veces, algunas apuntando a copias que ya
 * no existen — Codex correría cada aviso varias veces y algunas fallarían, sin error visible. Con las formas de cada comando, un hook del arnés se reconoce venga de la ruta que
 * venga, y el próximo despliegue desde el clon de siempre limpia lo que dejaron las copias.
 */
function plantillas(fragmentoCrudo) {
  const out = [];
  const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const recorrer = (x) => {
    if (Array.isArray(x)) return x.forEach(recorrer);
    if (!x || typeof x !== 'object') return;
    if (typeof x.command === 'string' && /\$\{(TCG|SKILLS)\}/.test(x.command)) {
      // el `node` del principio puede estar escrito como la ruta del Node del arnés, con o sin comillas
      // …y, sin el Node del arnés, con el piso de Node en el medio
      const head = /^node /.test(x.command) ? '(?:node|[^\\s"]*/node(?:\\.exe)?|"[^"]*/node(?:\\.exe)?") (?:(?:"[^"]*[\\\\/]node-floor\\.js"|\\S*[\\\\/]node-floor\\.js)(?: --gate)? )?' : '';
      const body = head ? x.command.slice('node '.length) : x.command;
      out.push(new RegExp('^' + head + body.split(/\$\{(?:TCG|SKILLS)\}/).map(escapar).join('\\S+') + '$'));
    }
    Object.values(x).forEach(recorrer);
  };
  recorrer((fragmentoCrudo && fragmentoCrudo.hooks) || {});
  return out;
}

function isTycon(command, tcg, skills, formas = []) {
  const c = String(command);
  // el lanzador del freno de producción lo escribe este despliegue: es del arnés aunque no nombre su carpeta
  if (c.trim() === PROD_SHIM) return true;
  if (c.includes(tcg) || c.includes(skills) || c.includes(`/${SH_RUNNER}`) || c.includes(String(tcg).replace(/\\/g, '/')) || c.includes(String(skills).replace(/\\/g, '/')) || formas.some((re) => re.test(c))) return true;
  // Un hook que apunta a scripts de una copia temporal tampoco es configuración del dev, aunque el
  // arnés ya no lo tenga: lo dejó un despliegue desde una copia.
  // En Windows la ruta empieza en la unidad (`C:`), con `/` o `\` y entre comillas si tiene espacios. Se resuelve desde
  // la raíz: en Mac y Linux una ruta con unidad colgaría de la carpeta actual, que puede ser temporal.
  const deWindows = c.match(/(?:^|\s)(?:"([A-Za-z]:[\\/][^"]*[\\/](?:scripts|skills)[\\/][^"]+)"|([A-Za-z]:[\\/]\S*[\\/](?:scripts|skills)[\\/]\S+))/);
  const ruta = deWindows ? (deWindows[1] || deWindows[2]).replace(/\\/g, '/') : (c.match(/(\/\S*\/(?:scripts|skills)\/\S+)/) || [])[1];
  return Boolean(ruta) && enCarpetaTemporal(path.resolve('/', ruta));
}

/**
 * ¿Esta ruta vive en una carpeta temporal? Un despliegue desde una copia temporal no toca la
 * configuración de Codex de la máquina: sus hooks tienen que apuntar al clon de siempre, no a una
 * carpeta que se borra sola. Se permite si el destino TAMBIÉN es temporal (las pruebas).
 */
function enCarpetaTemporal(p) {
  // Una ruta que todavía no existe se resuelve por su antepasado más cercano que sí: en macOS las
  // carpetas temporales viven detrás de un enlace (/var → /private/var), y sin esto un destino
  // nuevo parecería no temporal. En Windows la da el sistema, con las mayúsculas del disco y el nombre largo: la carpeta
  // temporal suele venir con el corto (`NOMBRE~1`).
  const enDisco = process.platform === 'win32' ? fs.realpathSync.native : fs.realpathSync;
  const real = (x) => {
    let actual = path.resolve(x), resto = [];
    for (;;) {
      try { return path.join(enDisco(actual), ...resto.reverse()); } catch (_) { /* sube */ }
      const padre = path.dirname(actual);
      if (padre === actual) return path.resolve(x);
      resto.push(path.basename(actual)); actual = padre;
    }
  };
  const r = real(p);
  const raices = [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].map(real);
  return raices.some((t) => r === t || r.startsWith(t + path.sep));
}

/** núcleo puro (testeable offline): merge del fragmento sobre el hooks.json existente */
function merge(existing, fragment, tcg, skills, formas = []) {
  const out = JSON.parse(JSON.stringify(existing || {}));
  out.hooks = out.hooks || {};
  const events = new Set([...Object.keys(out.hooks), ...Object.keys(fragment.hooks || {})]);
  for (const event of events) {
    const kept = [];
    for (const group of out.hooks[event] || []) {
      // de cada grupo existente se conservan SOLO los comandos ajenos; los TYCON se re-generan
      const foreign = (group.hooks || []).filter((h) => !isTycon(h.command, tcg, skills, formas));
      if (foreign.length) kept.push(Object.assign({}, group, { hooks: foreign }));
    }
    const ours = fragment.hooks && fragment.hooks[event] ? fragment.hooks[event] : [];
    const merged = kept.concat(JSON.parse(JSON.stringify(ours)));
    if (merged.length) out.hooks[event] = merged;
    else delete out.hooks[event];
  }
  return out;
}

function selftest() {
  const tcg = '/x/tcg', skills = '/x/skills';
  const frag = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `bash ${tcg}/scripts/hooks/safety-guard-pre.sh` }] }] } };
  const existing = {
    otra_clave_del_dev: true,
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'bash /home/dev/mi-hook-propio.sh' }, { type: 'command', command: `bash ${tcg}/scripts/hooks/viejo-tycon.sh` }] },
      ],
      SessionEnd: [{ hooks: [{ type: 'command', command: 'node /home/dev/despedida.js' }] }],
    },
  };
  const m1 = merge(existing, frag, tcg, skills);
  const flat = JSON.stringify(m1);
  const checks = [
    ['el hook propio del dev se preserva', flat.includes('mi-hook-propio.sh')],
    ['el TYCON viejo se reemplaza (no se acumula)', !flat.includes('viejo-tycon.sh')],
    ['el TYCON nuevo queda', flat.includes('safety-guard-pre.sh')],
    ['los eventos ajenos quedan intactos', flat.includes('despedida.js')],
    ['las claves top-level del dev quedan', m1.otra_clave_del_dev === true],
    ['idempotente: merge(merge(x)) === merge(x)', JSON.stringify(merge(m1, frag, tcg, skills)) === flat],
    [`sustitución de ${PH_TCG}/${PH_SKILLS}`, JSON.stringify(substitute({ hooks: { X: [{ hooks: [{ command: `node ${PH_TCG}/a ${PH_SKILLS}/b` }] }] } }, tcg, skills)).includes('/x/tcg/a /x/skills/b')],
    // una ruta de Windows no rompe el fragmento, y lo desplegado se vuelve a leer con la ruta entera
    ['sustitución con una ruta de Windows (barras invertidas): no tira y la ruta queda entera', (() => {
      const win = 'C:\\Users\\dev\\.tycon\\harness';
      let out;
      try { out = substitute({ hooks: { X: [{ hooks: [{ command: `node ${PH_TCG}/scripts/hooks/a.js` }] }] } }, win, win, { interp: { prefix: 'node' } }); } catch (_) { return false; }
      const cmd = JSON.parse(JSON.stringify(out, null, 1)).hooks.X[0].hooks[0].command;
      return cmd === `node ${win}/scripts/hooks/a.js`;
    })()],
    ['un hook con la ruta de Windows se reconoce como del arnés al re-desplegar (no se acumula)', (() => {
      const win = 'C:\\Users\\dev\\.tycon\\harness';
      const f = substitute({ hooks: { X: [{ hooks: [{ type: 'command', command: `node ${PH_TCG}/scripts/hooks/a.js` }] }] } }, win, win);
      const once = merge(null, f, win, win);
      return JSON.stringify(merge(once, f, win, win)) === JSON.stringify(once) && once.hooks.X.length === 1;
    })()],
    // con el Node del arnés, el `node` del principio sale con su ruta; lo demás del comando igual
    [`con el Node del arnés, node ${PH_TCG}/… sale con su ruta y bash ${PH_TCG}/… no cambia`, (() => {
      const own = { prefix: '/h/.tycon/node/current/bin/node' };
      const out = substitute({ hooks: { X: [{ hooks: [{ command: `node ${PH_TCG}/scripts/hooks/a.js` }, { command: `bash ${PH_TCG}/scripts/hooks/b.sh` }] }] } }, tcg, skills, { interp: own });
      const cmds = out.hooks.X[0].hooks.map((h) => h.command);
      return cmds[0] === `${own.prefix} ${tcg}/scripts/hooks/a.js` && cmds[1] === `bash ${tcg}/scripts/hooks/b.sh`;
    })()],
    ['un hook del arnés en cualquiera de las dos formas, desde otra copia, se reconoce por la forma (no se duplica)', (() => {
      const crudo = { hooks: { X: [{ hooks: [{ type: 'command', command: `node ${PH_TCG}/scripts/hooks/a.js` }] }] } };
      const formas = plantillas(crudo);
      return formas.some((re) => re.test('/h/.tycon/node/current/bin/node /otra/copia/scripts/hooks/a.js'))
        && formas.some((re) => re.test('"/mi casa/.tycon/node/current/bin/node" /otra/copia/scripts/hooks/a.js'))
        && formas.some((re) => re.test('node /otra/copia/scripts/hooks/a.js'));
    })()],
  ];
  let bad = 0;
  for (const [name, ok] of checks) { console.log(`${ok ? '✅' : '❌'} selftest-deploy: ${name}`); if (!ok) bad++; }
  return bad ? 1 : 0;
}

function main() {
  if (process.argv.includes('--selftest')) return selftest();
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  if (enCarpetaTemporal(TCG) && !enCarpetaTemporal(codexHome)) {
    console.log(`⚠ deploy-codex-hooks: NO desplegado — el arnés corre desde una copia temporal (${TCG}). Los hooks de Codex de la máquina se despliegan desde el clon de siempre.`);
    return 0;
  }
  const target = path.join(codexHome, 'hooks.json');
  const crudo = JSON.parse(fs.readFileSync(path.join(TCG, 'adapters', 'codex', 'hooks.json'), 'utf8'));
  // sólo los hooks que esta máquina registra; las formas (`plantillas`) salen del fragmento ENTERO, así un hook de una
  // integración que se apagó se reconoce como del arnés y se saca del hooks.json que ya estaba desplegado
  let act;
  try { act = activeFragment(crudo); } catch (e) {
    // una lista de hooks rota no es «no hay hooks»: no se despliega nada y se dice por qué (el aplicador hace lo mismo)
    console.log(`✗ deploy-codex-hooks: NO desplegado — ${(e && e.message) || e}`);
    return 1;
  }
  if (act.aviso) console.log(`⚠ deploy-codex-hooks: ${act.aviso}`);
  let startupOn = false;
  try { startupOn = require(path.join(TCG, 'scripts', 'setup', 'apply-hooks.js')).startupDispatchOn(process.env); } catch (_) { startupOn = false; }
  const sd = withStartupDispatch(act.fragment, { on: startupOn });
  const fragment = substitute(sd.fragment, TCG, SKILLS);
  let existing = null;
  try { existing = JSON.parse(fs.readFileSync(target, 'utf8')); } catch (_) { existing = null; }
  // las formas incluyen los hooks de las integraciones: uno desplegado desde otro clon se reconoce como del arnés y no
  // queda duplicado
  // la forma del gancho único entra siempre en las formas del arnés: apagado, el que quedó desplegado se reconoce y se saca
  const conGancho = withIntegrationHooks(crudo, TCG).raw;
  const formas = plantillas(Object.assign({}, conGancho, { hooks: Object.assign({}, conGancho.hooks, { __gancho_unico: [{ hooks: [{ type: 'command', command: STARTUP_CMD }] }] }) }));
  const merged = merge(existing, { hooks: fragment.hooks }, TCG, SKILLS, formas);
  // la lista del gancho único: se escribe con el gancho desplegado; se borra sólo si el desplegado lo tenía y ya no
  const listaDelGancho = () => {
    if (process.argv.includes('--dry-run')) return;
    try {
      const SN = require(path.join(TCG, 'scripts', 'hooks', 'startup-notices.js'));
      const teniaGancho = existing && JSON.stringify(existing).includes('startup-notices.js');
      if (sd.notices) SN.writeList('codex', sd.notices);
      else if (teniaGancho) SN.removeList('codex');
    } catch (e) { console.log(`⚠ deploy-codex-hooks: no pude escribir la lista de avisos de arranque (${e.message}): el gancho único corre los que van siempre y lo dice`); }
  };
  const next = JSON.stringify(merged, null, 1) + '\n';
  const current = existing !== null ? fs.readFileSync(target, 'utf8') : null;
  if (current === next) { listaDelGancho(); console.log('deploy-codex-hooks: sin cambios'); return 0; }
  if (process.argv.includes('--dry-run')) { console.log('deploy-codex-hooks: CAMBIARÍA (dry-run)'); return 0; }
  fs.mkdirSync(codexHome, { recursive: true });
  const bak = target + '.bak-tycon';
  if (current !== null && !fs.existsSync(bak)) fs.writeFileSync(bak, current);
  const tmp = target + '.tmp-tycon';
  fs.writeFileSync(tmp, next);
  fs.renameSync(tmp, target);
  listaDelGancho();
  console.log(`deploy-codex-hooks: DESPLEGADO → ${target} (backup: ${current !== null ? bak : 'no había archivo previo'})`);
  if (act.dropped.length) {
    console.log(`deploy-codex-hooks: sin registrar porque su integración o su variable está apagada: ${act.dropped.map((d) => `${d.spec.replace(/^@tcg:/, '')} (${d.when.split(':')[1]})`).join(' · ')}`);
  }
  // Codex aprueba cada control por su contenido: uno que cambió vuelve a pedir aprobación, y sin ella no corre. La marca
  // ⚠ es la que hace que el informe de la instalación repita el renglón (report.warningLines y tools.js NOTICE_RE).
  console.log('⚠ Qué sigue en Codex: abrí codex, escribí /hooks y aprobá los controles nuevos. Sin eso no corren, y Codex no avisa.');
  return 0;
}

module.exports = { withStartupDispatch, STARTUP_CMD, PROD_GUARD_CMD, PROD_SHIM, prodShimOf, substitute, plantillas, merge, enCarpetaTemporal, activeFragment, withIntegrationHooks, specOf, harnessInterpreter, NOT_IN_HOOKS_LIST, SKILLS, TCG, FRAGMENT: path.join(TCG, 'adapters', 'codex', 'hooks.json') };
if (require.main === module) process.exit(main());
