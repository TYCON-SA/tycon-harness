#!/usr/bin/env node
/**
 * tycon hook dispatcher.
 *
 * Corre múltiples handlers de hook en UN solo proceso Node por evento, en vez de
 * spawnear un proceso por hook. Reduce los ~4 cold-starts de Node por Edit a ~2
 * (medido: ~219ms → ~110ms en el critical path síncrono).
 *
 * Uso (desde ~/.claude/settings.json):
 *   node .../dispatch.js pre-edit      # PreToolUse  matcher Edit|Write
 *   node .../dispatch.js post-edit     # PostToolUse matcher Edit|Write
 *
 * Contrato de los handlers (cada módulo exporta handle(event)):
 *   null            → nada
 *   { reminder: t } → advisory → se envuelve en <system-reminder> a stdout
 *   { systemMessage: t } → se le muestra a la PERSONA en pantalla (solo PostToolUse). Con algo que mostrar, la salida
 *                   es el JSON de Claude Code ({ systemMessage, hookSpecificOutput.additionalContext } con los
 *                   reminders adentro), salvo que un handler lanzado aparte ya haya escrito: ahí va como reminder
 *   { block: msg }  → BLOQUEAR → stderr + exit 2 (solo válido en PreToolUse)
 *
 * Un control que no corre (no carga, no exporta handle o tira) nunca se saltea en silencio: deja su línea
 * `FAILED OPEN` o `FAILED CLOSED` en hook-errors.log (la carpeta del estado). Qué hace después lo declara cada entrada
 * en `failMode`: `closed` frena la edición, `open` sigue con el resto y `closed-on-state` frena sólo si la edición cae
 * en la carpeta del estado. Las entradas de una integración y todo post-edit son `open`: después de editar no se
 * puede frenar. La excepción de un control `closed` frena desde FAIL_CLOSED_ON_THROW_FROM; hasta entonces deja pasar
 * con su línea. Una entrada que no se puede leer frena en pre-edit y deja su línea en post-edit.
 *
 * Los hooks de una integración que corren en CADA tool (y de fondo) no pasan por acá: tienen otro matcher, y los
 * registra el instalador desde el manifiesto de la integración.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

const { stateDir: stateDirOf } = require('./lib/state-dir.js');   // La carpeta del estado, de una sola pieza
// Normalización apply_patch→Edit/Write (Codex): en Codex la tool de
// edición es `apply_patch` y su tool_input es un TEXTO de patch — editEventsFrom() lo convierte
// en N eventos claude-shaped (uno por archivo) y las hojas de la cadena no se enteran.
// Require con FALLBACK deliberado: si la lib no está en esta máquina, todo se comporta
// EXACTAMENTE igual que sin esta normalización — el rollout
// cross-repo es seguro por orden. Lado Claude: editEventsFrom es identidad, cero cambio.
let editEventsFrom = null;
let ARNES_DIR = null;
let AVISO_SIN_ARNES = null;
// Los normalizadores que no cargaron: `[{ pieza, error }]`. Se sigue sin ellos, como antes, pero dispatch() deja su
// línea FAILED OPEN: sin eso, un evento de Codex sin archivo o una ruta de Git Bash sin repo no dejan rastro.
const NORMALIZADORES_CAIDOS = [];
try {
  // Dónde está el arnés lo dice UN lector (lib/harness-path.js): TYCON_GUIDES_DIR (o TCG, que
  // exporta el runner del banco, cuyo HOME va sandboxeado) › el lugar del arnés (`placePath` de tycon-home.js).
  // Nunca una carpeta escrita a mano. Un hook no frena por esto: lo dice y sigue (fail-open).
  const r = require('./lib/harness-path.js').rutaArnesHook();
  if (r.dir) {
    ARNES_DIR = r.dir;
    try { ({ editEventsFrom } = require(path.join(r.dir, 'scripts', 'lib', 'hook-io.js'))); } catch (e) { NORMALIZADORES_CAIDOS.push({ pieza: 'hook-io.js', error: e }); }
  }
  // el aviso lo da dispatch(), cuando corre un gancho; quien sólo carga el archivo para leer sus cadenas (el sitio,
  // al armar «Cómo trabaja») no corre ninguno, y en su registro sería ruido en cada carga
  else AVISO_SIN_ARNES = r.aviso;
} catch { /* fallback: sin normalización, conducta actual */ }

// Una llave de integración del arnés. Configuración ROTA: el aviso en cada edición y apagada. Sin arnés, o con un arnés
// sin `integracionParaHook`: fail-open.
function integrationOn(key) {
  if (!ARNES_DIR) return true;
  try {
    const cfg = require(path.join(ARNES_DIR, 'scripts', 'lib', 'tycon-config.js'));
    if (typeof cfg.integracionParaHook !== 'function') return true;
    const c = cfg.integracionParaHook(key);
    if (!c.ok) process.stderr.write(c.aviso + '\n');
    return c.prendida;
  } catch { return true; }
}

// Las entradas de la integración de horas elegida para este modo (su manifiesto en integrations/ del arnés):
// `[{ name, path, steps, effect, integration }]`. Sin arnés, sin elegir o con la configuración rota, ninguna (rota: el
// aviso, como integrationOn). El despachador no conoce ninguna herramienta por su nombre.
function integrationEntries(mode) {
  if (!ARNES_DIR) return [];
  // cada salida sin entradas que no sea «ninguna elegida» se dice: la herramienta elegida quedaría sin su control
  const warn = (why) => { process.stderr.write(`dispatch: la integración de horas no suma sus controles (${why})\n`); return []; };
  try {
    const TC = require(path.join(ARNES_DIR, 'scripts', 'lib', 'tycon-config.js'));
    const INT = require(path.join(ARNES_DIR, 'scripts', 'lib', 'integrations.js'));
    if (typeof TC.timeTracking !== 'function' || typeof TC.leerParaHook !== 'function') return [];
    const r = TC.leerParaHook();
    if (!r.ok) { if (r.aviso) process.stderr.write(r.aviso + '\n'); return []; }
    const chosen = TC.timeTracking(r.config).value;
    if (chosen === 'none') return [];
    const m = INT.find(chosen, { kind: 'timeTracking' });
    if (m) return INT.dispatchEntries(m, mode);
    const broken = INT.listManifests().problems.find((p) => p.name === chosen);
    return warn(broken ? `«${chosen}» tiene el manifiesto roto: ${broken.reasons.join('; ')}` : `no encuentro «${chosen}» en integrations/`);
  } catch (e) { return warn(`falló al leerla: ${(e && (e.code || e.message)) || e}`); }
}

// La hoja que pide el pedido de trabajo de una story nueva corre sólo si hay dónde crearlo: el repo de la story declara
// sus pedidos de trabajo (los archivos que lee work-items-config.js, con el nombre nuevo y el viejo), la máquina tiene
// la llave de la integración prendida, o la capa de plataforma tiene un conector elegido para crearlos. Sin ninguna de
// las tres, la skill se saltea sola después de un turno de aviso: ruido para quien no tiene dónde crearlos. Sin arnés:
// fail-open. Un arnés sin la pieza no es una falla; una pieza que está y no carga se dice, para que el aviso que no
// salió deje rastro.
function platformPiece(file) {
  const p = path.join(ARNES_DIR, 'scripts', 'lib', 'platform', file);
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) {
    process.stderr.write(`despachador: el aviso del pedido de trabajo no mira ${file}: no carga (${oneLineError(e)})\n`);
    return null;
  }
}
const oneLineError = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);
function repoDeclaresWorkItems(filePath) {
  const pieza = platformPiece('work-items-config.js');
  const files = pieza?.FILES;
  if (!Array.isArray(files)) {
    // la pieza carga pero no trae la lista de archivos: el aviso no sale por eso, y se dice, como cuando no carga
    if (pieza) process.stderr.write('despachador: el aviso del pedido de trabajo no mira work-items-config.js: no exporta FILES (la lista de archivos que declaran los pedidos de trabajo)\n');
    return false;
  }
  let dir = path.dirname(path.resolve(String(filePath || '.')));
  for (;;) {
    if (files.some((f) => fs.existsSync(path.join(dir, '.tycon', f)))) return true;
    if (fs.existsSync(path.join(dir, '.git'))) return false;
    const up = path.dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}
// la capa elige un conector para crear el pedido de trabajo (el perfil, o la plataforma del repo de operaciones). Sin
// árbol fijo: la capa lo resuelve como cuando crea el pedido (`TYCON_TREE` de la máquina, o el suyo)
function layerChoosesWorkItems() {
  const platform = platformPiece('platform.js');
  if (!platform) return false;
  try { return platform.choose('work-item.create').ok === true; } catch (e) {
    process.stderr.write(`despachador: el aviso del pedido de trabajo no supo si la capa elige dónde crearlo (${oneLineError(e)})\n`);
    return false;
  }
}
const workItemsForStory = (event) => !ARNES_DIR || repoDeclaresWorkItems(event?.tool_input?.file_path) || integrationOn('ado') || layerChoosesWorkItems();

// Las tres formas de una ruta de Windows: el evento llega a los portones con su ruta ya
// nativa. Sin la lib (un skill a medias): el evento tal cual.
let nativeEvent = (event) => event;
try { ({ nativeEvent } = require('./lib/path-shape.js')); } catch (e) { NORMALIZADORES_CAIDOS.push({ pieza: 'path-shape.js', error: e }); }

const PIPELINE_SCRIPTS = __dirname;
const SKILLS_DIR = path.join(__dirname, '..', '..');
// integrations/ del mismo árbol que las skills; si las skills vienen de un clon que sólo trae skills/, agents/ y packs/,
// la del arnés
const INTEGRATIONS_DIR = [path.join(SKILLS_DIR, '..', 'integrations'), ARNES_DIR && path.join(ARNES_DIR, 'integrations')]
  .find((d) => d && fs.existsSync(d)) || path.join(SKILLS_DIR, '..', 'integrations');

// mode → lista ORDENADA de handlers. El blocking (on-dod-evidence-guard +
// on-frontmatter-write) va primero en pre-edit: si bloquea, no tiene sentido
// acumular reminders advisory.
//
// Entries `spawn: true`: scripts top-level
// de OTROS skills que no exportan handle() — se spawnean como subproceso, pero
// SOLO si spawnIf(event) matchea. Si no, correrían como hooks standalone en CADA
// Write (2 spawns Node extra por evento); sólo cuando el Write toca una
// story Mary+GOLD (el único caso que les importa).
//
// Qué es "una story" lo decide la IDENTIDAD DECLARADA (`story:` en el frontmatter del content),
// con el criterio del descubridor canónico (lib/story-discovery.js, el mismo del lint).
// Un regex de RUTA (`/specs/stories/`) no sirve: 13 de los 15 repos con stories del equipo
// (751 de 1083 stories) usan otro layout, así que los dos hooks de story-create no correrían
// fuera de ese layout — sin un solo error. Las hojas ya detectan por contenido; un pre-filtro
// por ruta las dejaría sin spawnear.
//
// Por qué NO genera falsos positivos caros (esto corre en CADA Write): el 99% de los Writes se
// descartan por extensión sin mirar content; un `.md` se decide con un regex EN MEMORIA sobre el
// content que ya vino en el evento — sin IO, sin spawn. PRDs/épicos/arquitectura declaran
// `status:` pero no `story:` (medido: 0 de los 13 docs de planning del corpus).
// Plantillas y material de evals sí declaran `story:` y pasan el pre-filtro: las HOJAS deciden
// (mismo comportamiento que bajo specs/stories/; el skill ADO además pide
// confirmación al dev). El disco se lee SOLO si el evento no trae content (forma Codex
// apply_patch→Write sin la extracción de hook-io): esto es PostToolUse — el archivo ya existe.
let declaresStoryIdentity = null;
try {
  ({ declaresStoryIdentity } = require(path.join(__dirname, 'lib', 'story-discovery.js')));
} catch { /* sin la lib (skill roto a medias): fallback abajo a la conducta previa por ruta */ }

const isStoryWrite = (event) => {
  if (event?.tool_name !== 'Write') return false;
  const fp = String(event?.tool_input?.file_path || '');
  if (!/\.md$/i.test(fp)) return false;
  if (!declaresStoryIdentity) return /\/specs\/stories\/[^/]+\.md$/.test(fp.replace(/\\/g, '/'));
  const content = event?.tool_input?.content;
  if (typeof content === 'string' && content.length) return declaresStoryIdentity(content);
  try {
    return declaresStoryIdentity(fs.readFileSync(fp, 'utf8'));
  } catch {
    return false; // el archivo no está / no se puede leer → no es un Write real de una story
  }
};

const CHAINS = {
  'pre-edit': [
    // Sacar un control del arnés de la configuración de la herramienta (disableAllHooks, un interruptor en env, un hook
    // del arnés) frena antes, en cualquier paso. Ver lib/controls-off.js; la terminal la mira safety-guard-pre.sh.
    { name: 'on-controls-off', path: path.join(PIPELINE_SCRIPTS, 'on-controls-off.js'), steps: ['all'], effect: 'blocks', failMode: 'closed' },
    // La coordinadora no cambia archivos de los repos ni de la copia instalada del arnés: se lo encarga a una sesión.
    // Antes del portón de carril, así ve su mensaje. Ver scripts/lib/coordination-writes.js; la consola la mira
    // on-bash-write-gate.js.
    { name: 'on-coordination-write', path: path.join(PIPELINE_SCRIPTS, 'on-coordination-write.js'), steps: ['all'], effect: 'blocks', failMode: 'closed' },
    // Una lista de pendientes congelada (renglón 1 con `tycon:congelada`) no se escribe: los pendientes van al tablero.
    // Abierto: es una regla de orden; si no corre, deja pasar. Ver scripts/lib/frozen-lists.js; la consola la mira
    // on-bash-write-gate.js.
    { name: 'on-frozen-list-write', path: path.join(PIPELINE_SCRIPTS, 'on-frozen-list-write.js'), steps: ['all'], effect: 'blocks', failMode: 'open' },
    // Portón de CARRIL: deniega código sin pipeline/ad-hoc, código antes del plan aprobado,
    // y escrituras directas al estado del pipeline. Va PRIMERO: es el más amplio. Ver lib/story-gate.js.
    // `steps` (los pasos del pipeline donde actúa, o 'all') y `effect` (blocks · warns · records) no los usa el
    // despachador: los muestra «Cómo trabaja», en el sitio de la organización, en lugar del despachador mismo.
    // `failMode` sí: es qué hace el despachador si el control no corre (ver el encabezado). Su parte del estado frena
    // fabricar marcador o evidencia; la de carril tiene otras capas después, y un falso positivo trabaría todo.
    { name: 'on-story-gate', path: path.join(PIPELINE_SCRIPTS, 'on-story-gate.js'), steps: ['approve-plan', 'implement'], effect: 'blocks', failMode: 'closed-on-state' },
    // Freno de STORY A MANO: deniega CREAR un .md con identidad de story sin constancia
    // de tycon-create-story en la sesión (la deja on-skill-invoke.js, PostToolUse Skill). Editar una
    // story existente pasa siempre. Ver lib/story-skill-gate.js.
    { name: 'on-story-skill-gate', path: path.join(PIPELINE_SCRIPTS, 'on-story-skill-gate.js'), steps: ['validate-story'], effect: 'blocks', failMode: 'open' },
    { name: 'on-dod-evidence-guard', path: path.join(PIPELINE_SCRIPTS, 'on-dod-evidence-guard.js'), steps: ['live-check'], effect: 'blocks', failMode: 'closed' },
    { name: 'on-frontmatter-write', path: path.join(PIPELINE_SCRIPTS, 'on-frontmatter-write.js'), steps: ['live-check', 'prepare-commit'], effect: 'blocks', failMode: 'closed' },
    // Portón ATDD preventivo: deniega el PRIMER archivo de código de una corrida de
    // pipeline si no se tocó ningún test antes. Las capas post-mortem (complete-step run-tests, commit)
    // detectan; ésta impide. Ver on-atdd-preedit.js + lib/atdd-preedit.js.
    { name: 'on-atdd-preedit', path: path.join(PIPELINE_SCRIPTS, 'on-atdd-preedit.js'), steps: ['implement'], effect: 'blocks', failMode: 'open' },
    // Una prueba que ya existía y está en rojo en el último reporte de esta sesión no se edita sin decir por qué: pide
    // la nota (`marker.js note-red-test`) o, si es la prueba de un control, la firma del dueño. Ver lib/red-test-edit.js.
    { name: 'on-red-test-edit', path: path.join(PIPELINE_SCRIPTS, 'on-red-test-edit.js'), steps: ['all'], effect: 'blocks', failMode: 'closed' },
    { name: 'on-write-collision', path: path.join(PIPELINE_SCRIPTS, 'on-write-collision.js'), steps: ['implement'], effect: 'warns', failMode: 'open' },
    // Los documentos de planificación: frena un PRD aprobado sin la validación de otro agente y avisa lo demás
    // (reglas 12.1 y 12.4 de workflow-orchestration.md). Abierto: un error del control no frena un documento.
    { name: 'on-planning-artifact', path: path.join(PIPELINE_SCRIPTS, 'on-planning-artifact.js'), steps: ['all'], effect: 'blocks', failMode: 'open' },
    // El plan de la migración de BMAD 6 a 7 (migration-v6-v7/migration-v6-v7.md) en un repo con historias nuestras: la
    // migración no avanza sin él. Cerrado: si no corre, no se escribe el plan.
    { name: 'on-bmad-migration-plan', path: path.join(PIPELINE_SCRIPTS, 'on-bmad-migration-plan.js'), steps: ['all'], effect: 'blocks', failMode: 'closed' },
    // Código deprecado del repo (lib/deprecated.js): con `deprecated.edit: block`, editarlo sin una historia que lo pida
    // frena acá; con `warn`, el aviso sale después de editar (en post-edit), que es el que le llega al modelo.
    { name: 'on-deprecated-edit', path: path.join(PIPELINE_SCRIPTS, 'on-deprecated-edit.js'), steps: ['all'], effect: 'blocks', failMode: 'open' },
    // El resultado del pase adversarial no declara limpia una lente sin su constancia en disco: se mira al escribirlo,
    // no recién al cerrar. Cerrado: si no corre, el resultado no se escribe.
    { name: 'on-adversarial-result-write', path: path.join(PIPELINE_SCRIPTS, 'on-adversarial-result-write.js'), steps: ['all'], effect: 'blocks', failMode: 'closed' },
  ],
  'post-edit': [
    // antes de esta tabla van las entradas de la integración de horas elegida (integrationEntries)
    { name: 'on-edit', path: path.join(PIPELINE_SCRIPTS, 'on-edit.js'), steps: ['all'], effect: 'records', failMode: 'open' },
    // Lo editado en un repo del arnés que no carga (`node --check`, `bash -n`) o que suma un hallazgo de lint: se le dice
    // a la sesión en el mismo turno, y calla si está bien. Tope de 3 s; lo que no pudo mirar queda en el registro de fallas
    { name: 'edit-check', path: path.join(PIPELINE_SCRIPTS, 'lib', 'edit-check.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // Lint de la config del repo: `.tycon/advisors.yaml` es la única
    // superficie que puede apagar frenos y NO dispara revisores (un commit que sólo la toca se
    // clasifica como docs). Determinístico, sin modelo, avisa y nunca bloquea.
    { name: 'on-config-lint', path: path.join(PIPELINE_SCRIPTS, 'on-config-lint.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // Los frenos de nombres y de historia interna del commit, corridos al escribir un archivo del arnés: avisa en el
    // momento lo que después frenaría el commit, y nunca frena (el commit y el empuje siguen mirando igual)
    { name: 'on-publish-write', path: path.join(PIPELINE_SCRIPTS, 'on-publish-write.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // Código deprecado editado sin una historia que lo pida, con `deprecated.edit: warn`: se le dice a la persona y al modelo
    { name: 'on-deprecated-edit', path: path.join(PIPELINE_SCRIPTS, 'on-deprecated-edit.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // El plan escrito se lo muestra el arnés a la persona en pantalla (el agente no siempre lo hace: medido)
    { name: 'plan-display', path: path.join(PIPELINE_SCRIPTS, 'lib', 'plan-display.js'), steps: ['plan', 'approve-plan'], effect: 'warns', failMode: 'open' },
    // El crítico que se quiere eximir se lo muestra el arnés a la persona al escribirse el pedido (instalación mínima)
    { name: 'critical-display', path: path.join(PIPELINE_SCRIPTS, 'lib', 'critical-display.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // Los criterios que se van a marcar como probados a mano se los muestra el arnés a la persona (instalación mínima)
    { name: 'manual-check-display', path: path.join(PIPELINE_SCRIPTS, 'lib', 'manual-checks.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // El criterio que se quiere firmar como imposible de probar en vivo, al escribirse el pedido (instalación mínima)
    { name: 'waiver-display', path: path.join(PIPELINE_SCRIPTS, 'lib', 'waiver-display.js'), steps: ['all'], effect: 'warns', failMode: 'open' },
    // Una historia con pantalla en un repo sin prueba con navegador: el arnés le ofrece a la persona prepararla
    { name: 'browser-test-offer', path: path.join(PIPELINE_SCRIPTS, 'lib', 'browser-test.js'), steps: ['plan', 'approve-plan'], effect: 'warns', failMode: 'open' },
    // crea el pedido de trabajo en ADO: `integration` lo dice para «Cómo trabaja» (lo apagado en la organización no se muestra).
    // Las dos `spawn: true` corren aparte, con su propio catch, y no pasan por el camino de «no corrió»
    { name: 'ado-story-create', path: path.join(INTEGRATIONS_DIR, 'azure-devops', 'scripts', 'on-story-create.js'), spawn: true, spawnIf: (event) => isStoryWrite(event) && workItemsForStory(event), steps: ['validate-story'], effect: 'records', integration: 'ado', failMode: 'open' },
    { name: 'followup-story-create', path: path.join(SKILLS_DIR, 'tycon-story-followup-link', 'scripts', 'on-story-create.js'), spawn: true, spawnIf: isStoryWrite, steps: ['validate-story'], effect: 'records', failMode: 'open' },
  ],
};

// La excepción de un control `closed` frena desde este día; antes deja pasar con su línea, que mide en hook-errors.log
// si algún crítico tira con ediciones sanas. Se compara con el `hoy` de dispatch(); ninguna variable de ambiente la mueve.
const FAIL_CLOSED_ON_THROW_FROM = '2026-11-28';
const REPARAR = 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado';
const detalle = (e) => (e && (e.stack || e.message)) || String(e);

/**
 * La línea de un control que no corrió, en hook-errors.log de la carpeta del estado:
 * `dispatch handler "<name>" FAILED OPEN|CLOSED[ (frena desde <fecha>)]: <motivo>`, o `dispatch FAILED …` sin nombre (el
 * despachador mismo). El registro es ayuda, no la decisión: si no se puede escribir, calla.
 */
function logDispatchFailure(name, modo, e, { frenaDesde } = {}) {
  const marca = `FAILED ${modo === 'closed' ? 'CLOSED' : 'OPEN'}${frenaDesde ? ` (frena desde ${frenaDesde})` : ''}`;
  try {
    const logDir = stateDirOf(os.homedir());
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'hook-errors.log'),
      `[${new Date().toISOString()}] ${name ? `dispatch handler "${name}"` : 'dispatch'} ${marca}: ${detalle(e)}\n\n`, 'utf8');
  } catch { /* noop */ }
}

function logHookError(name, e) {
  try {
    process.stderr.write(`⚠ tycon dispatch: handler "${name}" error (failing open): ${detalle(e)}\n`);
  } catch { /* noop */ }
  logDispatchFailure(name, 'open', e);
}

/** `{ event }`, o `{ motivo }` si la entrada está vacía, no es JSON o no es un objeto. */
function readEvent() {
  let stdin;
  try { stdin = fs.readFileSync(0, 'utf8'); } catch (e) { return { motivo: `no pude leer la entrada (${oneLineError(e)})` }; }
  if (!stdin || !stdin.trim()) return { motivo: 'la entrada llegó vacía' };
  let event;
  try { event = JSON.parse(stdin); } catch (e) { return { motivo: `la entrada no es JSON (${oneLineError(e)})` }; }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return { motivo: `la entrada es JSON pero no un objeto (${Array.isArray(event) ? 'una lista' : oneLineError(JSON.stringify(event))})` };
  }
  return { event };
}

/**
 * ¿Alguno de los archivos de la edición cae en la carpeta del estado? Sin ruta, o sin poder resolverla: sí. La ruta se
 * resuelve como la resuelve el sistema al escribir, con la misma función que el portón de carril (lib/installed-tree.js):
 * un enlace roto que apunta a un archivo nuevo de la carpeta del estado también cae adentro.
 */
function caeEnElEstado(events) {
  try {
    const { realPath } = require('./lib/installed-tree.js');
    const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const estado = norm(realPath(stateDirOf(os.homedir())));
    return events.some((ev) => {
      const fp = ev && ev.tool_input && ev.tool_input.file_path;
      if (typeof fp !== 'string' || !fp) return true;
      const abs = norm(realPath(path.isAbsolute(fp) ? fp : path.join(String(ev.cwd || process.cwd()), fp)));
      return abs === estado || abs.startsWith(estado.endsWith(path.sep) ? estado : estado + path.sep);
    });
  } catch {
    return true;
  }
}

/**
 * Un control que no corrió (`clase`: no-carga · sin-handle · tira). Decide su modo efectivo, deja su línea una vez por
 * llamada y, si es cerrado, frena la edición. Si es abierto, vuelve y la cadena sigue.
 */
function noCorrio(h, clase, e, { mode, events, hoy, anotados }) {
  let modo = h.integration || mode !== 'pre-edit' ? 'open' : (h.failMode || 'open');
  if (modo === 'closed-on-state') modo = caeEnElEstado(events) ? 'closed' : 'open';
  let frenaDesde = null;
  if (modo === 'closed' && clase === 'tira' && hoy < FAIL_CLOSED_ON_THROW_FROM) { modo = 'open'; frenaDesde = FAIL_CLOSED_ON_THROW_FROM; }
  const motivo = clase === 'sin-handle' ? 'no exporta handle' : oneLineError(e);
  if (modo === 'closed') {
    logDispatchFailure(h.name, 'closed', clase === 'sin-handle' ? motivo : e);
    cerrarConsumos({ paso: false });
    process.stderr.write(`⛔ el control ${h.name} ${clase === 'tira' ? 'tiró' : 'no carga'} (${motivo}) y es de los que frenan: esta edición no pasa. ${REPARAR}\nCómo seguir: hacé ese arreglo y volvé a intentar la edición.\n`);
    process.exit(2);
  }
  if (anotados.has(h.name)) return;
  anotados.add(h.name);
  // el control de una integración elegida que no carga se dice como siempre: elegida y sin su control es un error a la vista
  if (h.integration && clase === 'no-carga') process.stderr.write(`despachador: el control «${h.name}» de la integración ${h.integration} no carga (${(e && e.code) || 'error'}): ${h.path}\n`);
  logDispatchFailure(h.name, 'open', clase === 'sin-handle' ? motivo : e, { frenaDesde });
  if (clase === 'tira' && !frenaDesde) {
    process.stderr.write(`⚠ tycon dispatch: handler "${h.name}" error (failing open): ${detalle(e)}\n`);
  } else {
    process.stderr.write(`⚠ dispatch handler "${h.name}" FAILED OPEN${frenaDesde ? ` (frena desde ${frenaDesde})` : ''}: ${motivo}\n`);
  }
}

/**
 * Los eventos que va a ver la cadena: apply_patch (Codex) → N eventos claude-shaped, uno por archivo del patch;
 * cualquier otro pasa como identidad. Y en Windows, cada uno con su ruta en forma nativa: un `file_path` en la forma
 * de Git Bash (`/c/a/b`) no encontraría su repo y los portones dejarían pasar.
 */
function prepareEvents(rawEvent, platform = process.platform) {
  const events = editEventsFrom ? editEventsFrom(rawEvent) : [rawEvent];
  return events.map((event) => nativeEvent(event, platform));
}

/**
 * Las firmas sobre un archivo (scripts/lib/owner-window.js) se gastan sólo si la escritura pasa la cadena entera: con
 * los consumos abiertos, la regla que valida una firma la reserva, y al terminar se gastan (pasó) o vuelven a su lugar
 * (frenó otra regla, de este u otro handler). Un gancho de otro proceso que frena después no se entera: ése la gasta igual.
 * Devuelve las que no se pudieron cerrar; cada una queda en el registro de errores de los ganchos.
 */
const CONSUMOS = Symbol.for('tycon.consumos-diferidos');
function abrirConsumos() { globalThis[CONSUMOS] = []; }
function cerrarConsumos({ paso }) {
  const lista = globalThis[CONSUMOS];
  delete globalThis[CONSUMOS];
  if (!Array.isArray(lista) || !lista.length) return [];
  let errores;
  try {
    errores = require(path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'owner-window.js')).confirmarConsumos(lista, { paso: !!paso });
  } catch (e) {
    errores = lista.map(({ f }) => ({ f, error: e.message }));
  }
  for (const { f, error } of errores) logHookError('consumos-de-firmas', new Error(`la firma ${path.basename(f)} no se pudo ${paso ? 'gastar' : 'devolver'} (${error}): queda reservada, no se reusa`));
  return errores;
}

/**
 * Corre la cadena del modo y termina el proceso. `hoy` (YYYY-MM-DD) lo pasan sólo las pruebas, para la fecha de
 * FAIL_CLOSED_ON_THROW_FROM; los ganchos llaman sin opciones y vale el día de hoy.
 */
function dispatch(mode, { hoy = new Date().toISOString().slice(0, 10) } = {}) {
  if (AVISO_SIN_ARNES) process.stderr.write(AVISO_SIN_ARNES + '\n');
  for (const { pieza, error } of NORMALIZADORES_CAIDOS) logDispatchFailure(`normalizador ${pieza}`, 'open', error);
  const chain = CHAINS[mode];
  if (!chain) {
    // modo desconocido → no-op (nunca romper el tool call por esto)
    process.exit(0);
  }
  abrirConsumos();

  const leida = readEvent();
  if (!leida.event) {
    if (mode === 'pre-edit') {
      logDispatchFailure(null, 'closed', `entrada ilegible (${leida.motivo})`);
      cerrarConsumos({ paso: false });
      process.stderr.write(`⛔ el despachador de ediciones no pudo leer esta edición y la frenó: ${leida.motivo}. Reiniciá la sesión; si sigue, /tycon-harness dice si el arnés quedó bien instalado\nCómo seguir: reiniciá la sesión y volvé a intentar la edición.\n`);
      process.exit(2);
    }
    logDispatchFailure(null, 'open', `entrada ilegible (${leida.motivo})`);
    process.exit(0);
  }
  const rawEvent = leida.event;
  // Un block en CUALQUIER archivo de un patch bloquea el patch entero (es un solo tool call
  // atómico — semántica correcta).
  const events = prepareEvents(rawEvent);
  const reminders = [];
  const paraLaPersona = [];
  let escribioAparte = false;
  const fullChain = integrationEntries(mode).concat(chain);
  const fallo = { mode, events, hoy, anotados: new Set() };

  for (const event of events) for (const h of fullChain) {
    // Scripts top-level de otros skills (sin handle()) — spawn condicional por contenido.
    if (h.spawn) {
      try {
        // Las hojas deciden por tool_input.content. Un Write de `.md` sin content (evento Codex
        // normalizado por un hook-io viejo, sin extracción de Add File) las dejaría mudas: esto
        // es PostToolUse — el archivo ya está en disco — así que se completa acá UNA vez, y
        // spawnIf y las hojas siguen siendo content-based.
        let spawnEvent = event;
        const ti = event?.tool_input;
        if (event?.tool_name === 'Write' && ti && typeof ti.content !== 'string'
            && /\.md$/i.test(String(ti.file_path || ''))) {
          try {
            spawnEvent = Object.assign({}, event, {
              tool_input: Object.assign({}, ti, { content: fs.readFileSync(String(ti.file_path), 'utf8') }),
            });
          } catch { /* archivo ilegible: el evento sigue tal cual y spawnIf decide */ }
        }
        if (!h.spawnIf || h.spawnIf(spawnEvent)) {
          if (fs.existsSync(h.path)) {
            const { execFileSync } = require('child_process');
            // el mismo Node que corre este despachador (el del arnés, si lo lanzó así), no el del PATH
            const out = execFileSync(process.execPath, [h.path], {
              windowsHide: true,
              input: JSON.stringify(spawnEvent || {}),
              encoding: 'utf8',
              timeout: 15000,
              stdio: ['pipe', 'pipe', 'pipe'],
            });
            if (out && out.trim()) { process.stdout.write(out); escribioAparte = true; }
          } else if (h.integration) {
            // el control de una integración que no está donde se lo busca se dice, como el que no carga
            process.stderr.write(`despachador: el control «${h.name}» de la integración ${h.integration} no está: ${h.path}\n`);
          }
        }
      } catch (e) {
        logHookError(h.name, e); // fail-open + visible (PostToolUse: nunca bloquea)
      }
      continue;
    }

    let mod;
    try {
      mod = require(h.path);
    } catch (e) {
      noCorrio(h, 'no-carga', e, fallo);
      continue;
    }
    if (!mod || typeof mod.handle !== 'function') {
      noCorrio(h, 'sin-handle', null, fallo);
      continue;
    }

    let result;
    try {
      result = mod.handle(event);
    } catch (e) {
      noCorrio(h, 'tira', e, fallo);
      continue;
    }

    if (!result) continue;

    if (result.block) {
      // BLOQUEAR inmediatamente. Los reminders advisory acumulados se descartan
      // (el tool call va a ser denegado de todas formas). Las firmas que validaron las reglas anteriores no se gastan.
      cerrarConsumos({ paso: false });
      process.stderr.write(result.block);
      process.exit(2);
    }
    if (result.reminder) {
      reminders.push(result.reminder);
    }
    if (result.systemMessage && mode === 'post-edit') paraLaPersona.push({ texto: String(result.systemMessage), alMostrar: result.alMostrar, name: h.name });
  }
  // ninguna regla frenó: la escritura pasa y las firmas que la dejaron pasar quedan usadas
  cerrarConsumos({ paso: true });

  // Después de editar, lo del modelo va siempre en `additionalContext`: Claude Code no le pasa a la sesión el texto suelto
  // de un gancho de PostToolUse (medido: el aviso de horas, solo, salió 1.125 veces en una semana y llegó 2). El camino
  // de abajo queda para antes de editar y para cuando un control que corre aparte ya escribió su propia salida.
  if (mode === 'post-edit' && (paraLaPersona.length || reminders.length) && !escribioAparte) {
    const contexto = reminders.map((t) => `<system-reminder>\n${String(t).trim()}\n</system-reminder>`).join('\n');
    process.stdout.write(JSON.stringify({
      ...(paraLaPersona.length ? { systemMessage: paraLaPersona.map((p) => p.texto).join('\n\n') } : {}),
      ...(contexto ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: contexto } } : {}),
    }));
    // recién mostrado, se anota (`alMostrar`): lo que bajó a reminder abajo lo lee sólo el agente y no se anota
    for (const p of paraLaPersona) if (typeof p.alMostrar === 'function') { try { p.alMostrar(); } catch (e) { logHookError(p.name, e); } }
    process.exit(0);
  }
  for (const p of paraLaPersona) reminders.push(p.texto);
  if (reminders.length > 0) {
    const out = reminders
      .map((t) => `<system-reminder>\n${String(t).trim()}\n</system-reminder>\n`)
      .join('');
    process.stdout.write(out);
  }
  process.exit(0);
}

module.exports = { dispatch, prepareEvents, CHAINS, integrationEntries, abrirConsumos, cerrarConsumos, logDispatchFailure, FAIL_CLOSED_ON_THROW_FROM, repoDeclaresWorkItems };

// CLI: `node dispatch.js pre-edit|post-edit` (los entry-scripts hook-*.js lo llaman).
if (require.main === module) {
  dispatch(process.argv[2]);
}
