/**
 * story-gate.js — el portón de CARRIL: en un repo que trabaja con el arnés TYCON, no se edita código
 * sin haber decidido por qué carril va el trabajo (story + pipeline, o ajuste chico declarado).
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────
 * Ante una funcionalidad pedida, el agente puede anunciar que va a armar la story (Mary+GOLD) y el
 * pipeline… y largarse a codear igual. Y dentro del pipeline puede ir tomando confianza y saltearse
 * etapas. Las dos cosas tienen la misma causa: TODO lo que pasa ANTES de que exista un marker es
 * advisory (un `<system-reminder>` que el modelo puede leer y seguir de largo), y el orden de los
 * steps dentro del pipeline lo gatea `complete-step` (ver marker.js). La regla del equipo: **un control que hay que acordarse de
 * respetar es un control que no corre** — lo que funciona en este harness (ATDD pre-edit, DoD,
 * suite completa) funciona porque algo lo DENIEGA, no porque algo lo recuerda.
 *
 * ── QUÉ HACE ──────────────────────────────────────────────────────────────────────────────────────
 * Corre en PreToolUse (Edit|Write) vía dispatch.js, y el mismo cálculo lo reusa el guard de Bash
 * (`on-bash-write-gate.js`) para las escrituras por `sed -i` / heredoc / `tee`. Decide sobre UNA
 * edición:
 *
 *   BLOQUEA siempre · (state-dir) un Write/Edit bajo `~/.tycon/state/` — el único escritor
 *                     legítimo del estado del pipeline es `marker.js`; fabricar un marker/ad-hoc con
 *                     la tool Write es el bypass más barato.
 *
 *   PASA si:  · el archivo no es código (md, json, yaml, specs, docs, salidas del arnés…)
 *             · está en un repo del harness (agent-skills / el arnés)
 *             · hay pipeline activo (marker de esta sesión) → el carril es "story"; el resto lo
 *               juzgan el portón ATDD, los gates del complete-step y el DoD. La ÚNICA excepción es
 *               el sub-portón de PLAN (abajo). 🔴 El marker se mira ANTES que cualquier criterio de
 *               repo: un marker con el plan sin aprobar frena aunque el descubrimiento de stories no
 *               vea nada.
 *             · el repo NO trabaja con el arnés: sin `.tycon/` y sin stories Mary+GOLD (propias) —
 *               un script suelto, un repo legacy: acá no hay carril que decidir. 🔴 `.tycon/` es la
 *               señal principal: en 4 de 6 productos del equipo las stories viven en OTRO repo git
 *               que el código, y "repo con stories" dejaría el portón apagado justo ahí.
 *             · hay carril AD-HOC declarado para esta sesión (hotfix / ajuste chico SIN story) y
 *               no se pasó del cupo de archivos de implementación.
 *
 *   BLOQUEA si: · (no-lane) repo bajo el arnés, sin marker ni ad-hoc → hay que elegir carril.
 *               · (plan)    hay marker pero el paso «Aprobar el plan» sigue PENDIENTE → no se toca
 *                           código antes de que el user apruebe el plan. Esto es lo que convierte
 *                           "tomó confianza y se salteó el HITL" en algo que no puede pasar.
 *               · (adhoc-cap) el ad-hoc ya tocó su cupo de archivos de implementación distintos →
 *                           eso no es un hotfix, es una feature: story + pipeline (o re-declarar
 *                           con cupo mayor y motivo, que queda logueado).
 *
 * ── CALIBRADO (por qué bloquea poco y dónde están las salidas) ──────────────────────────────────
 * El portón ATDD enseñó que un gate con falsos positivos se apaga, y apagado no sirve. Por eso:
 *   · Sólo CÓDIGO (`CODE_EXTS` de atdd-order + sql/css/html/razor…). `.md`, `.json`, `.yaml` pasan
 *     siempre — crear la story, tocar `plugin.json`, escribir la evidencia del DoD, todo eso es
 *     trabajo legítimo sin carril. (Explícito: implementación hecha 100% en config
 *     —`plugin.json`, `appsettings`, `.csproj`, `.bpmn`— no dispara el carril.)
 *   · El carril ad-hoc es UN comando (`marker.js adhoc set '{"reason":"…"}'`), y lo aprueba el dueño en la ventana
 *     de permiso (la firma `adhoc-lane`): el agente lo pide, la ventana le muestra el motivo y el cupo. Queda en
 *     `adhoc.log`.
 *   · Resume cross-session: antes de decir "no hay carril", el handler busca markers de OTRAS
 *     sesiones cuyo repo contenga el archivo y ofrece `adopt-session`.
 *   · Kill-switch del dev: env `TYCON_STORY_GATE=off` (el agente no puede setearlo: las env de los
 *     hooks vienen del proceso de Claude Code) — apaga los DOS hooks enteros (carril, plan y state-dir).
 *     Por repo: `.tycon/advisors.yaml → pipeline.story_gate: false`, leído de lo COMMITEADO (`git show
 *     HEAD:`), no del working tree — si no, apagarlo sería un Write a un yaml. La config por repo
 *     apaga SOLO el carril (no-lane / adhoc-cap): el sub-portón de plan y el state-dir siguen.
 *   · Es un portón ANTI-OLVIDO, no anti-evasión: el agente puede declarar el ad-hoc él mismo. Lo
 *     que se logra es que saltearse el carril deja de ser una omisión silenciosa y pasa a ser un
 *     comando explícito, logueado y auditable.
 *
 * Función PURA: sin fs, sin Date, sin process — recibe el estado y devuelve el veredicto. El I/O
 * (marker, ad-hoc, descubrimiento, config) vive en el handler `on-story-gate.js`.
 */

'use strict';

const path = require('path');
const { isTestPath, isImplPath } = require('./atdd-order.js');
const { isInside } = require('./atdd-preedit.js');
const { homePath, signatureCommand, pipelineRel } = require('./home-command.js');
const claudeDirName = () => require('./state-dir.js').claudeDirName();
const estadoParaMostrar = () => { const sd = require('./state-dir.js'); return sd.paraMostrar(sd.stateDir()); };
// El registro de una integración en la carpeta del estado (el de horas, por ejemplo) lo escribe el comando que ella declara
// en su manifiesto (`looseStores[].writer`, scripts/lib/loose-logs.js): `{ label, writer }`, o null
function escritorDeIntegracion(f) {
  try {
    const L = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'loose-logs.js'));
    const fs = require('fs');
    let real = String(f);
    try { real = fs.realpathSync(String(f)); } catch { try { real = path.join(fs.realpathSync(path.dirname(String(f))), path.basename(String(f))); } catch { /* la escrita */ } }
    const home = require('os').homedir();
    for (const s of L.integrationStores()) {
      if (!s.writer) continue;
      // el lugar de ahora, y el viejo en la carpeta de Claude Code (queda como enlace y lo nombran instrucciones viejas)
      const dirs = [L.looseLogPath(s.name), s.linkOld ? path.join(require('./state-dir.js').claudeDir(home), s.name) : null].filter(Boolean);
      if (dirs.some((dir) => isInside(dir, String(f)) || isInside(dir, real))) return { label: s.label, writer: s.writer };
    }
  } catch { /* sin el árbol, el mensaje de siempre */ }
  return null;
}

// Código = lo que `atdd-order` ya considera código, más lo que en los stacks del equipo se edita
// como implementación y no es "markup de specs": SQL (migraciones), estilos, templates .NET/HTML.
const EXTRA_CODE_EXTS = new Set([
  '.sql', '.css', '.scss', '.less', '.html', '.razor', '.cshtml', '.ps1', '.sh', '.bicep', '.tf', '.php',
]);

// Segmentos de path que NUNCA son "código de la story": salidas de build, dependencias, y las
// carpetas del propio arnés dentro del repo (evidencia, config, memoria, waivers).
// La carpeta de Claude Code (`claudeDirName`) se excluye SALVO que el segmento siguiente sea `worktrees`: un
// worktree de la tool Agent puede colgar de `<repo>/<esa carpeta>/worktrees/<name>` y ahí SÍ hay código.
const NEVER_CODE_SEGMENTS = new Set([
  'node_modules', 'bin', 'obj', 'dist', 'build', 'out', 'coverage', 'target', 'vendor',
  '.git', '.advisors', '.tycon', '.engram', '.dashboard', '.specs',
]);

// Repos del harness: se editan TODO el tiempo sin story ni pipeline (es el trabajo sobre el
// harness mismo).
// 🔴 Quién es un repo del harness lo dice su REMOTO, no la carpeta. Por segmento de
// path, un clon descartable del arnés (…/scratchpad/tcg) chocaría con el portón que en el checkout
// canónico no existe, y —peor— un repo de PRODUCTO clonado debajo de una carpeta con el nombre
// del arnés pasaría el portón sin story ni pipeline ni revisores, en silencio. El remoto
// lo lee el BORDE (story-gate-io.js → isHarnessRepo, con el criterio único del arnés:
// ~/.tycon/harness/scripts/lib/harness-repo.js) y llega acá como `isHarness`. Esta lista queda
// como RESPALDO: decide sólo cuando nadie resolvió el dato (llamador viejo, lib del arnés ausente).
// Los dos nombres del arnés: el repo interno y el público, que se clona con el nombre del lugar.
// Escritos acá: las skills pueden vivir en un clon aparte sin scripts/ al lado (copia declarada en
// scripts/tests/fixtures/harness-place-names.json → recognizers).
const HARNESS_REPO_SEGMENTS = new Set(['agent-skills', 'tycon-claude-guides', 'tycon-harness']);

// Los topes de FÁBRICA del camino corto. Cada organización los cambia en su perfil (`short_path`, tycon-config.js); éstos
// rigen sin perfil o cuando el lector no se puede leer. Esta biblioteca no lee archivos: el tope que rige le llega del
// borde (story-gate-io.js → topesDelCaminoCorto).
const DEFAULT_ADHOC_MAX_FILES = 8;
// el arreglo rápido que abre la coordinadora por delegación: más chico que el que firma una persona
const DELEGATED_ADHOC_MAX_FILES = 5;
const cupoDelegado = (pedido, tope = DELEGATED_ADHOC_MAX_FILES) => Math.min(pedido, tope);
/**
 * El cupo que queda al declarar: el pedido, el que ya tenía o el de la organización. Lo hecho por delegación o en una
 * pestaña sin permisos va con el cupo delegado. Pedir sin número no achica lo que la persona ya eligió con su click:
 * trabaría el arreglo. `topes`: `{ delegado, maximo }` de la organización; sin ellos, los de fábrica. `sobreCupo`: la
 * coordinadora firmó pasar el tope (`adhoc-lane:sobre-cupo`, delegada en el perfil): el cupo pedido no se recorta.
 */
function cupoAlDeclarar({ pedido, existing, via, topes, sobreCupo = false }) {
  const delegado = topes && Number.isInteger(topes.delegado) ? topes.delegado : DELEGATED_ADHOC_MAX_FILES;
  const maximo = topes && Number.isInteger(topes.maximo) ? topes.maximo : DEFAULT_ADHOC_MAX_FILES;
  const cupo = pedido !== undefined ? pedido : (existing ? existing.maxFiles : maximo);
  const porDelegacion = via === 'delegacion' || via === 'avisado';
  return porDelegacion && !sobreCupo && !(pedido === undefined && existing && existing.sobreCupo) ? cupoDelegado(cupo, delegado) : cupo;
}
/** El cupo de un carril: el suyo, o `defecto` (el tope de la organización) si no trae uno que se pueda leer. */
const cupoDelCarril = (adhoc, defecto = DEFAULT_ADHOC_MAX_FILES) => (Number.isFinite(Number(adhoc && adhoc.maxFiles)) && Number(adhoc.maxFiles) > 0 ? Number(adhoc.maxFiles) : defecto);
// la ruta de marker.js bajo la carpeta de la persona: `node ${MARKER_JS} …` imprime `node "$HOME/…"`, que anda también en
// PowerShell; una firma se imprime con la ruta absoluta (signatureCommand), porque la forma de la firma exige un literal
const MARKER_REL = pipelineRel('scripts/marker.js');
const MARKER_JS = homePath(MARKER_REL);
// el tablero de la oficina, en la carpeta de estado: lo escribe sólo su comando. Con el tablero en el sitio (historia
// 8.341), también la copia del sitio, la cola sin red y los nombres de los pendientes
const BOARD_FILE = /(^|[\\/])coordination[\\/]tablero(-sitio\.json|-cola\.jsonl|-cola-nombres\.json|\.json)$/;
const BOARD_JS = homePath('.tycon/harness/scripts/tools/office/board.js');

function norm(p) {
  return String(p || '').replace(/\\/g, '/');
}

/** ¿Es un archivo de CÓDIGO a efectos del carril? (impl o test, extensiones del equipo y de la organización) */
function isCodeFile(filePath, { extra } = {}) {
  const s = norm(filePath);
  if (!s) return false;
  const segs = s.split('/');
  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i];
    if (NEVER_CODE_SEGMENTS.has(seg)) return false;
    if (seg === claudeDirName() && segs[i + 1] !== 'worktrees') return false;
  }
  if (isImplPath(s, { extra }) || isTestPath(s, { extra })) return true;
  return EXTRA_CODE_EXTS.has(path.extname(s).toLowerCase());
}

// Los manifiestos de dependencias y sus locks: no son código para el carril (un `.json` se edita sin historia), pero con
// el pipeline abierto el freno de edición invisible los mira como código: reescritos por la terminal, el registro no
// los ve y el cierre no sabe que cambiaron.
const MANIFEST_FILES = new Set([
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'packages.lock.json',
  'Directory.Packages.props',
]);

/** ¿Es un manifiesto de dependencias o su lock, del repo (no de una dependencia ni de una salida de build)? */
function isManifestFile(filePath) {
  const segs = norm(filePath).split('/');
  if (!MANIFEST_FILES.has(segs[segs.length - 1])) return false;
  return !segs.slice(0, -1).some((seg) => NEVER_CODE_SEGMENTS.has(seg));
}

/** RESPALDO por carpeta: ¿algún segmento del path se llama como un repo del harness? */
function isHarnessPath(filePath) {
  return norm(filePath).split('/').some((seg) => HARNESS_REPO_SEGMENTS.has(seg));
}

function sameFile(a, b) {
  return norm(a).toLowerCase() === norm(b).toLowerCase();
}

/**
 * @param {object} p
 * @param {string}  p.filePath        archivo que se va a editar (absoluto)
 * @param {string|null} p.stateDir    `~/.tycon/state` (Writes ahí se deniegan siempre)
 * @param {string|null} [p.realFilePath]  la ruta real del archivo (por los enlaces); sin ella, `filePath`
 * @param {string[]} [p.installedRoots]   rutas reales del árbol instalado del arnés (Writes ahí se deniegan siempre)
 * @param {string|null} [p.realStateDir]  la ruta real de `stateDir` (si es un enlace); sin ella, `stateDir`
 * @param {string|null} p.homeDir     home del user (un "repo" que es el home no cuenta como repo)
 * @param {string|null} p.repoRoot    raíz del repo git del archivo (null si no hay repo)
 * @param {boolean} p.repoHasTycon    existe `<repoRoot>/.tycon/`
 * @param {boolean} p.repoHasStories  el repo tiene ≥1 story Mary+GOLD descubierta (o excluida por id)
 * @param {boolean} [p.gateEnabled=true]   kill-switch (env / config commiteada del repo)
 * @param {object|null} p.marker      marker de ESTA sesión (o null)
 * @param {object|null} p.adhoc       declaración ad-hoc de ESTA sesión (o null); forma
 *                                    { reason, maxFiles, files: [] }
 * @returns {{action:'pass'|'block', kind?:string, reason:string}}
 */
// los cuatro lugares de las constancias (`approvals` de scripts/ci/controls-from-base.json), por su final, en cualquier carpeta
// (sin distinguir mayúsculas: en la Mac y en Windows `.GitHub/Control-Changes/` es la misma carpeta). La carpeta misma
// también: `cp x .github/control-changes/` deja su destino sin la barra final
const CONTROL_APPROVAL_DIR = /(^|\/)\.(github|tycon)\/control-changes(\/|$)/i;
const CONTROL_APPROVAL_FILE = /(^|\/)\.(github|tycon)\/control-changes\.jsonl$/i;
/** ¿La ruta es una constancia de cambio de control? Casos: scripts/controls-bench/cases/hooks/01-frenos-duros.json */
// La configuración de git de un clon (la del repo, la de un worktree o la de un submódulo): ahí está el `origin`, y los
// controles que comparan contra main del servidor (`clear --replaced-by`, `ls-remote`) le creen
const GIT_CONFIG_FILE = /(^|\/)\.git\/(?:worktrees\/[^/]+\/|modules\/.+\/)?config(?:\.worktree)?$/i;
/** ¿La ruta es la configuración de git de un clon? */
function isGitConfig(p) { return GIT_CONFIG_FILE.test(norm(String(p || ''))); }
function isControlApproval(p) {
  const f = norm(String(p || ''));
  return CONTROL_APPROVAL_DIR.test(f) || CONTROL_APPROVAL_FILE.test(f);
}
// La constancia del salteo del pase adversarial: la escribe sólo `marker.js sign-adversarial-skip`, con la firma del dueño.
const ADVERSARIAL_SKIP_FILE = /(^|\/)adversarial-skips\.jsonl$/i;
function isAdversarialSkipRecord(p) { return ADVERSARIAL_SKIP_FILE.test(norm(String(p || ''))); }
// El registro de las aprobaciones de la persona (scripts/lib/owner-approvals.js) y lo ya gastado (`usadas/`): lo escribe sólo
// su gancho, y borrar una usada devuelve una aprobación ya gastada. Sólo se lee del estado de la cuenta, en una de sus dos
// carpetas (la carpeta misma también): una con ese nombre en un producto no es el registro
const OWNER_APPROVALS_DIR = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/owner-approvals(\/|$)/i;
function isOwnerApprovalsRecord(p) { return OWNER_APPROVALS_DIR.test(norm(String(p || ''))); }
// Las sesiones que abrió la coordinadora (scripts/tools/coordination.js `noteLaunched`): sacar un renglón deja a esa sesión
// preguntarle a la persona. Lo escribe sólo `coordination.js`; como el registro de arriba, sólo en el estado de la cuenta
const LAUNCHED_SESSIONS_FILE = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/coordination\/launched\.json$/i;
function isLaunchedSessionsRecord(p) { return LAUNCHED_SESSIONS_FILE.test(norm(String(p || ''))); }
// El buzón de la oficina (scripts/lib/office-messages.js): lo que la persona le manda a cada sesión, lo tomado, lo ya usado y
// el registro. Lo escriben sólo el proceso de la oficina, el vigilante de cada sesión y `office-message.js verify`: escribirlo a
// mano es fingir un mensaje de la persona, y borrar lo usado devuelve uno ya gastado. Sólo en el estado de la cuenta
const OFFICE_MAILBOX = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/office\/(?:(?:inbox|tomados|usados|vigilantes)(\/|$)|messages\.jsonl(?:\.1)?$)/i;
function isOfficeMailboxRecord(p) { return OFFICE_MAILBOX.test(norm(String(p || ''))); }
// El registro de los críticos que reportó cada revisor (lib/reported-criticals.js): lo escriben sólo el gancho del fin
// del revisor, el de su lanzamiento y `reviewers-run`. Escribirlo es inventar o borrar lo que dijo un revisor. Sólo en el
// estado de la cuenta, en una de sus dos carpetas (la carpeta misma también)
const REPORTED_CRITICALS_DIR = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/reported-criticals(\/|$)/i;
function isReportedCriticalsRecord(p) { return REPORTED_CRITICALS_DIR.test(norm(String(p || ''))); }
// El registro de corridas de los revisores (lib/advisor-ledger.js): lo escriben sólo el gancho del lanzamiento de cada
// revisor (on-advisor-run.js) y el de Codex. El cierre lo usa para ver salidas de revisores que no quedaron en el registro
// de críticos: borrarlo apaga ese control y deja saltear revisores. Sólo en el estado de la cuenta (la carpeta también)
const ADVISOR_RUNS_DIR = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/advisor-runs(\/|$)/i;
function isAdvisorRunsRecord(p) { return ADVISOR_RUNS_DIR.test(norm(String(p || ''))); }
// Las fotos de lo protegido y sus copias (lib/protected-photo.js): las escribe sólo el gancho de después del comando
// (on-bash-write-after.js). Cambiar una foto es decidir a qué vuelve una historia, o que no se deshaga lo que escribió el
// comando. Sólo en el estado de la cuenta (la carpeta también)
const WRITE_PHOTOS_DIR = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/write-photos(\/|$)/i;
function isWritePhotosRecord(p) { return WRITE_PHOTOS_DIR.test(norm(String(p || ''))); }
// La revisión automática del plan (lib/plan-review.js): el pedido, sus args, el resultado del corredor y la constancia
// con el veredicto. Lo escriben sólo `marker.js plan-review` y el corredor del pase (`workflow-lite.js` con el guion del
// pase del arnés). Escribir el resultado o la constancia es darse un «aprobado». Sólo en el estado de la cuenta
const PLAN_REVIEW_DIR = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/plan-review(\/|$)/i;
function isPlanReviewRecord(p) { return PLAN_REVIEW_DIR.test(norm(String(p || ''))); }
// Las marcas de la constancia de Codex (scripts/lib/harness-sign.js `acknowledge`): las escribe sólo la terminal de la
// persona, y owner-approvals.js las exige al lado de su renglón del registro. Escribir una es fingir una constancia. Sólo
// en el estado de la cuenta, en una de sus dos carpetas (la carpeta misma también)
const TERMINAL_ACKS_DIR = /(^|\/)(?:\.tycon\/state|\.tycon-pipeline)\/terminal-acknowledgments(\/|$)/i;
function isTerminalAcknowledgmentsRecord(p) { return TERMINAL_ACKS_DIR.test(norm(String(p || ''))); }
// El registro del modo de trabajo que eligió el dev al encargar (scripts/lib/work-mode-choice.js): un archivo por elección
// en `.tycon/work-mode-choices/` de cualquier repo, y en el estado de la cuenta las propuestas de la coordinadora y las
// elecciones pendientes de cada sesión. Lo escribe sólo `work-mode-choice.js`: escribirlo a mano es elegir el modo por el
// dev, y borrar una pendiente o una propuesta cambia lo que eligió (la carpeta misma también)
const WORK_MODE_CHOICES_DIR = /(^|\/)(?:\.tycon|\.tycon\/state|\.tycon-pipeline)\/work-mode-choices(\/|$)/i;
function isWorkModeChoicesRecord(p) { return WORK_MODE_CHOICES_DIR.test(norm(String(p || ''))); }
// Las constancias de las exenciones de las historias (lib/exemptions.js): las anota sólo el gancho del encabezado, con la
// firma del dueño, y los portones del commit y de CI las piden. Escribir una es eximirse solo. En cualquier repo, en el
// archivo viejo o en un archivo de su carpeta (un archivo por firma, T-515)
const EXEMPTIONS_FILE = /(^|\/)\.tycon\/exemptions(?:\.jsonl|\/[^/]+)$/i;
function isExemptionsRecord(p) { return EXEMPTIONS_FILE.test(norm(String(p || ''))); }
// Las exenciones en vivo de un criterio (lib/runtime-waiver.js): las anota sólo `marker.js runtime-waiver`, con la firma
// del dueño, y el cierre las acepta en lugar de la evidencia. Escribir una es eximirse solo. En cualquier repo, en el
// archivo viejo o en un archivo de su carpeta (T-515)
const RUNTIME_WAIVERS_FILE = /(^|\/)\.tycon\/runtime-waivers(?:\.jsonl|\/[^/]+)$/i;
function isRuntimeWaiversRecord(p) { return RUNTIME_WAIVERS_FILE.test(norm(String(p || ''))); }
// Las aprobaciones de una ejecución (lib/approvals.js): las anotan sólo los comandos de `marker.js`, y las manuales llevan
// la firma de una persona. En la carpeta de corridas del repo o de una subcarpeta (`carpetasDeCorrida` de approvals.js)
const RUN_APPROVALS_FILE = /(^|\/)\.advisors\/pipeline-runs\/[^/]+\/approvals\.jsonl$/i;
function isRunApprovalsRecord(p) { return RUN_APPROVALS_FILE.test(norm(String(p || ''))); }
// Los resultados de las acciones extra de una ejecución (lib/extra-actions.js): los escriben sólo las acciones al correr,
// y una «frena si falla» que figura «ok» destraba el freno de edición antes de Programar y el cierre del paso
const RUN_EXTRA_ACTIONS_FILE = /(^|\/)\.advisors\/pipeline-runs\/[^/]+\/extra-actions\.json$/i;
function isExtraActionResultsRecord(p) { return RUN_EXTRA_ACTIONS_FILE.test(norm(String(p || ''))); }
// Los informes de los revisores de una ejecución (`step-05-advisor-reports/`, sus subcarpetas también): los deja el
// orquestador con la herramienta de escritura (Write), con lo que devolvió cada revisor, o `pipeline.js reviewers-run`
// desde su proceso. El pipeline lee su renglón «Veredicto:», así que escribirlo por consola es darse una revisión
// limpia. Sólo la consola: el freno de Edit y Write no los mira, porque es el camino del orquestador
const RUN_ADVISOR_REPORTS = /(^|\/)\.advisors\/pipeline-runs\/[^/]+\/step-05-advisor-reports\/.*[^/]$/i;
function isAdvisorReportRecord(p) { return RUN_ADVISOR_REPORTS.test(norm(String(p || ''))); }
// un destino con variables que el mismo comando asigna y que, puestas, caen en la carpeta de los informes de los
// revisores, aunque esas asignaciones no se puedan dar por ciertas (un `printf` con un `$` deja el comando sin leer y
// `$R` sin resolver): el informe con su «Veredicto:» escrito por un bucle sobre `$R/$a.md`, con `R` en la carpeta de
// los informes o más arriba (`$RUN/step-05-advisor-reports/$a.md`), con comillas en el valor o no, y con `R` armada
// con otra variable (`R=$RUN/step-05-advisor-reports`)
// `informeDeRevisorArmado(cmd)` da, para los destinos de ese comando, la ruta del informe o null. Lo usa el freno de
// escrituras por consola (bash-gate-records.js)
function informeDeRevisorArmado(cmd) {
  const INFORMES = /(^|[\\/])\.advisors[\\/]pipeline-runs[\\/][^\\/]+[\\/]step-05-advisor-reports([\\/]|$)/i;
  // `$R`, `${R}` y `${R<operación>}` (`${R%/}`, `${R:-x}`): con la operación también se pone el valor entero
  const poner = (texto, a) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(a.nombre)) ? texto
    : texto.replace(new RegExp(`\\$(?:\\{${a.nombre}(?:[:%#/^,][^}]*)?\\}|${a.nombre}(?![A-Za-z0-9_]))`, 'g'), () => String(a.valor || ''));
  // la ruta puesta se mira sin comillas y normalizada: las comillas son del shell, y `./`, `//` y `<x>/..` no la sacan de
  // la carpeta de los informes
  const normalizada = (p) => path.posix.normalize(String(p).replace(/["']/g, '').replace(/\\/g, '/'));
  // pone la primera asignación de cada nombre hasta que la ruta no cambia: una variable armada con otra. Con tope de
  // pasadas, para la que se arma consigo misma (`R=$R/x`)
  const ponerElResto = (t) => {
    for (let pasada = 0; pasada < 5; pasada++) {
      const vistos = new Set();
      let s = t;
      for (const a of asigs) if (!vistos.has(a.nombre)) { vistos.add(a.nombre); s = poner(s, a); }
      if (s === t) break;
      t = s;
    }
    return t;
  };
  // la variable de un `for` se lee sin valor: cada palabra de su lista (`for d in $RUN/step-05-advisor-reports a b`) es uno
  // de sus valores, y va antes que las asignaciones para que sea la que se pone con el resto
  const delFor = (texto) => {
    const out = [];
    for (const m of texto.matchAll(/(?:^|[\s;&|(])for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([^;\n]*?)\s*(?:;|\n|\bdo\b)/g)) {
      for (const palabra of m[2].split(/\s+/).filter(Boolean)) out.push({ nombre: m[1], valor: palabra });
    }
    return out;
  };
  // la ruta con las variables puestas, normalizada, o null: cada asignación sola (cualquiera de un mismo nombre) con el
  // resto puesto y, después, todas juntas. Las asignaciones se leen una vez por llamada, y sólo si algún destino lleva un
  // `$`. Si no se pueden leer, falla cerrado: el destino con `$` de un comando que nombra la carpeta de los informes
  // cuenta como un informe
  let asigs = null;
  const informeArmado = (raw) => {
    const texto = String(raw);
    if (!/\$/.test(texto)) return null;
    if (asigs === null) { try { asigs = [...delFor(String(cmd)), ...require('./command-vars.js').asignaciones(cmd)]; } catch (_) { asigs = null; } }
    if (asigs === null) return /step-05-advisor-reports/i.test(String(cmd)) ? texto : null;
    for (const a of asigs) {
      const sola = poner(texto, a);
      if (sola === texto) continue;
      const puesta = normalizada(ponerElResto(sola));
      if (INFORMES.test(puesta)) return puesta;
    }
    const juntas = ponerElResto(texto);
    return juntas !== texto && INFORMES.test(normalizada(juntas)) ? normalizada(juntas) : null;
  };
  return informeArmado;
}
// Las carpetas de constancias del repo: donde todo archivo es una constancia, o donde vive el archivo de una. Un comodín o
// una copia con un origen que no se lee frena si cae en una de éstas, y en ninguna otra
const RECORDS_DIR = /(^|\/)(?:\.tycon|\.tycon\/control-changes|\.tycon\/work-mode-choices|\.tycon\/exemptions|\.tycon\/runtime-waivers|\.github\/control-changes|\.advisors\/pipeline-runs\/[^/]+|\.advisors\/pipeline-runs\/[^/]+\/step-05-advisor-reports(?:\/[^/]+)*)\/?$/i;
function isRecordsDir(p) { return RECORDS_DIR.test(norm(String(p || ''))); }
// Los nombres de los archivos de constancias, en la carpeta que sea (el comodín o la ruta armada que los nombra)
const RECORD_FILE_NAMES = ['exemptions.jsonl', 'control-changes.jsonl', 'adversarial-skips.jsonl', 'runtime-waivers.jsonl', 'approvals.jsonl', 'extra-actions.json'];
/** ¿El nombre (sin carpeta) es el de un archivo de constancias? */
function isRecordFileName(nombre) { return RECORD_FILE_NAMES.includes(String(nombre || '').toLowerCase()); }
/** ¿Es una constancia firmada que no se escribe a mano? `control-approvals`, `adversarial-skip-record`, `owner-approvals`, `terminal-acknowledgments`, `launched-sessions`, `office-mailbox`, `reported-criticals`, `plan-review`, `work-mode-choices`, `exemptions`, `runtime-waivers`, `run-approvals` o null. */
function signedRecordKind(p) {
  if (isPlanReviewRecord(p)) return 'plan-review';
  if (isWorkModeChoicesRecord(p)) return 'work-mode-choices';
  if (isExemptionsRecord(p)) return 'exemptions';
  if (isRuntimeWaiversRecord(p)) return 'runtime-waivers';
  if (isRunApprovalsRecord(p)) return 'run-approvals';
  if (isExtraActionResultsRecord(p)) return 'extra-action-results';
  if (isAdvisorReportRecord(p)) return 'advisor-reports';
  if (isControlApproval(p)) return 'control-approvals';
  if (isOwnerApprovalsRecord(p)) return 'owner-approvals';
  if (isTerminalAcknowledgmentsRecord(p)) return 'terminal-acknowledgments';
  if (isLaunchedSessionsRecord(p)) return 'launched-sessions';
  if (isOfficeMailboxRecord(p)) return 'office-mailbox';
  if (isReportedCriticalsRecord(p)) return 'reported-criticals';
  if (isAdvisorRunsRecord(p)) return 'advisor-runs';
  if (isWritePhotosRecord(p)) return 'write-photos';
  return isAdversarialSkipRecord(p) ? 'adversarial-skip-record' : null;
}

// Con una historia abierta, el código de un repo fuera de su grupo: 'aviso' (pasa y queda anotado) o 'freno'. Pasar a
// freno es un commit que cambia este valor; ninguna variable, opción ni archivo lo cambia
const MODO_FUERA_DEL_GRUPO = 'aviso';
const modoFueraDelGrupo = () => (module.exports.MODO_FUERA_DEL_GRUPO === 'freno' ? 'freno' : 'aviso');

function computeStoryGate({
  filePath, stateDir, homeDir, repoRoot, repoHasTycon, repoHasStories, gateEnabled = true, marker, adhoc,
  isHarness, realFilePath = null, installedRoots = [], realStateDir = null, sensitiveCheck = null,
  adhocRepoRoot = null, riesgoAlto = null, listGateEnabled = true, batchList = null, grupo = null, extraActionStop = null,
  controlGrave = null,
}) {
  if (!filePath) return { action: 'pass', reason: 'sin file_path' };
  // la ruta real (por los enlaces) la resuelve el borde; sin ella, la escrita
  const real = realFilePath || filePath;

  // El estado del pipeline lo escribe marker.js, nunca la tool Write/Edit. Sin kill-switch.
  if (stateDir && (isInside(stateDir, filePath) || isInside(realStateDir || stateDir, real))) {
    return { action: 'block', kind: 'state-dir', reason: `escritura directa al estado del pipeline (${estadoParaMostrar()}/)` };
  }
  // El árbol instalado del arnés lo reemplaza cada actualización: se cambia con un pedido a su repo.
  // Sin kill-switch del repo y antes del pase de los repos del arnés: vale en cualquier modo de permisos.
  const raiz = Array.isArray(installedRoots) ? installedRoots.find((r) => isInside(r, real)) : null;
  if (raiz) {
    // `adentro`: la parte de la ruta dentro del árbol (el mensaje mira ahí, no en las carpetas de arriba)
    const adentro = norm(real).slice(norm(raiz).replace(/\/+$/, '').length);
    return { action: 'block', kind: 'installed-tree', reason: 'escritura en el árbol instalado del arnés', adentro };
  }
  // Las constancias de los cambios de control las escribe `run-base-controls.sh approve`, desde su propio proceso. Sin
  // kill-switch del repo y en cualquier repo, también en los del arnés.
  if (isControlApproval(filePath) || isControlApproval(real)) {
    return { action: 'block', kind: 'control-approvals', reason: 'escritura a mano de una constancia de cambio de control' };
  }
  // El `origin` de un clon no se cambia a mano: por consola lo frena on-bash-write-gate.js (el caso `git remote`), y acá
  // la edición de su configuración. Sin kill-switch del repo y en cualquier repo, también en los del arnés.
  if (isGitConfig(filePath) || isGitConfig(real)) {
    return { action: 'block', kind: 'git-config', reason: 'edición a mano de la configuración de git de un clon' };
  }
  if (isAdversarialSkipRecord(filePath) || isAdversarialSkipRecord(real)) {
    return { action: 'block', kind: 'adversarial-skip-record', reason: 'escritura a mano de la constancia del salteo del pase adversarial' };
  }
  if (isOwnerApprovalsRecord(filePath) || isOwnerApprovalsRecord(real)) {
    return { action: 'block', kind: 'owner-approvals', reason: 'escritura a mano del registro de aprobaciones de la persona' };
  }
  if (isTerminalAcknowledgmentsRecord(filePath) || isTerminalAcknowledgmentsRecord(real)) {
    return { action: 'block', kind: 'terminal-acknowledgments', reason: 'escritura a mano de la marca de una constancia dada en la terminal' };
  }
  if (isLaunchedSessionsRecord(filePath) || isLaunchedSessionsRecord(real)) {
    return { action: 'block', kind: 'launched-sessions', reason: 'escritura a mano del registro de las sesiones que abrió la coordinadora' };
  }
  if (isOfficeMailboxRecord(filePath) || isOfficeMailboxRecord(real)) {
    return { action: 'block', kind: 'office-mailbox', reason: 'escritura a mano del buzón de la oficina' };
  }
  if (isReportedCriticalsRecord(filePath) || isReportedCriticalsRecord(real)) {
    return { action: 'block', kind: 'reported-criticals', reason: 'escritura a mano del registro de críticos reportados' };
  }
  if (isAdvisorRunsRecord(filePath) || isAdvisorRunsRecord(real)) {
    return { action: 'block', kind: 'advisor-runs', reason: 'escritura a mano del registro de corridas de los revisores' };
  }
  if (isWritePhotosRecord(filePath) || isWritePhotosRecord(real)) {
    return { action: 'block', kind: 'write-photos', reason: 'escritura a mano de las fotos de lo protegido' };
  }
  if (isPlanReviewRecord(filePath) || isPlanReviewRecord(real)) {
    return { action: 'block', kind: 'plan-review', reason: 'escritura a mano de la constancia de la revisión del plan' };
  }
  if (isWorkModeChoicesRecord(filePath) || isWorkModeChoicesRecord(real)) {
    return { action: 'block', kind: 'work-mode-choices', reason: 'escritura a mano del registro del modo de trabajo' };
  }
  if (isExemptionsRecord(filePath) || isExemptionsRecord(real)) {
    return { action: 'block', kind: 'exemptions', reason: 'escritura a mano de la constancia de una exención' };
  }
  if (isRuntimeWaiversRecord(filePath) || isRuntimeWaiversRecord(real)) {
    return { action: 'block', kind: 'runtime-waivers', reason: 'escritura a mano de la constancia de una exención en vivo' };
  }
  if (isRunApprovalsRecord(filePath) || isRunApprovalsRecord(real)) {
    return { action: 'block', kind: 'run-approvals', reason: 'escritura a mano del registro de aprobaciones de una ejecución' };
  }
  if (isExtraActionResultsRecord(filePath) || isExtraActionResultsRecord(real)) {
    return { action: 'block', kind: 'extra-action-results', reason: 'escritura a mano de los resultados de las acciones extra' };
  }
  // El arreglo rápido que abrió la coordinadora por delegación no toca lo sensible: eso lo firma el dueño. Antes del
  // portón apagado y del pase de los repos del arnés, que es donde están esos archivos. La lista de lo sensible vive en el
  // arnés (scripts/lib/signatures.js): unas skills instaladas aparte no la alcanzan, y sin la lista el carril delegado
  // no toca nada
  // (el de una pestaña sin permisos, «hecho y avisado», tampoco)
  // La raíz del repo para estos dos frenos la resuelve el borde (`adhocRepoRoot`): sin ella, la de la llamada.
  const raizDelCarril = adhocRepoRoot || repoRoot;
  if (adhoc && adhoc.reason && (adhoc.via === 'delegacion' || adhoc.via === 'avisado') && raizDelCarril) {
    const rels = [filePath, real].map((f) => norm(path.relative(raizDelCarril, f))).filter((rel) => !rel.startsWith('..'));
    let sensible;
    try {
      const esSensible = sensitiveCheck || require('./save-ok.js').esSensible;
      sensible = rels.find((rel) => esSensible(rel));
    } catch (_) {
      if (rels.length) return { action: 'block', kind: 'adhoc-sensitive', reason: `el arreglo rápido delegado no encuentra la lista de lo sensible del arnés (scripts/lib/signatures.js): ${rels[0]} lo firma una persona` };
    }
    if (sensible) {
      return { action: 'block', kind: 'adhoc-sensitive', reason: `el arreglo rápido delegado no toca lo sensible (${sensible}): ese cambio lo firma una persona` };
    }
  }
  // Un camino rápido de riesgo alto no se delega: el carril abierto por delegación no escribe una ruta de riesgo alto,
  // sea código o no. La regla la calcula el borde (lib/risk-paths.js, la misma de la historia) y llega en `riesgoAlto`.
  if (adhoc && adhoc.reason && adhoc.via === 'delegacion' && riesgoAlto && riesgoAlto.value) {
    const archivo = norm(raizDelCarril ? path.relative(raizDelCarril, filePath) : filePath);
    return {
      action: 'block', kind: 'adhoc-high-risk', regla: riesgoAlto.rule, archivo,
      reason: `el camino rápido delegado no escribe una ruta de riesgo alto (${archivo}: ${riesgoAlto.reason})`,
    };
  }
  // La lista del camino corto: lo que no nombra no se edita, sea código o no, en el arnés y en un producto. Con una
  // corrida abierta manda la corrida. El carril delegado (o de una pestaña sin permisos) frena aunque el portón del repo
  // esté apagado; el de una persona, sólo con el portón prendido. La comparación vive en `lib/adhoc-list.js`.
  if (adhoc && adhoc.reason && Array.isArray(adhoc.allowedFiles) && !(marker && marker.storyId)) {
    const delegado = adhoc.via === 'delegacion' || adhoc.via === 'avisado';
    // el arreglo de un rojo de CI va sin revisores: su lista frena siempre, y sin dejar pasar pruebas por su nombre
    if (delegado || listGateEnabled !== false || adhoc.ciRojo) {
      const fuera = require('./adhoc-list.js').fueraDeLaLista({
        lista: adhoc.allowedFiles, filePath, real, repoRoot: adhocRepoRoot, home: homeDir, delegado, estricta: Boolean(adhoc.ciRojo),
        maqueta: adhoc.mockup && adhoc.mockup.file,
      });
      if (fuera) {
        // el archivo de un repo al lado que no vale como hermano: el texto dice por qué no se puede sumar a la lista
        const vecino = require('./adhoc-list.js').repoVecinoFueraDelGrupo({ repoRoot: adhocRepoRoot, cwd: adhoc.cwd });
        return {
          action: 'block', kind: 'adhoc-out-of-list', archivo: fuera.archivo, lista: adhoc.allowedFiles, ...(vecino ? { vecino } : {}),
          reason: `${fuera.archivo}: ${fuera.motivo} del camino corto «${adhoc.reason}»`,
        };
      }
    }
  }

  if (gateEnabled === false) return { action: 'pass', reason: 'gate apagado (env o config commiteada del repo)' };
  // Con el plan de una parte aprobado por delegación, la implementación se queda en la lista congelada al aprobar (la de
  // la constancia de la revisión, que el borde verificó): antes del pase del arnés, que es donde aprueba la coordinadora,
  // y con la regla de código por extensión (la de las historias): el código dentro de `.advisors/` también cuenta. Una
  // guía o una configuración fuera de la lista no frena acá: la mide el cierre. La prueba de un archivo de la lista y el
  // papeleo pasan.
  // se mira la ruta dentro del repo: un repo puesto bajo una carpeta `tests/` o `specs/` no hace pasar todo por prueba
  const relDeLaCorrida = () => {
    const raiz = (batchList && batchList.repoRoot) || (marker && marker.repoPath) || null;
    if (!raiz) return filePath;
    for (const [r, f] of [[raiz, filePath], [raiz, real]]) {
      if (f && isInside(r, f)) return path.relative(r, f).split(path.sep).join('/');
    }
    try {
      const rr = require('fs').realpathSync(raiz);
      if (real && isInside(rr, real)) return path.relative(rr, real).split(path.sep).join('/');
    } catch (_) { /* sin raíz real, la ruta como vino */ }
    return filePath;
  };
  const esCodigoDeLaParte = () => { const rel = relDeLaCorrida(); return isImplPath(rel) && require('./story-checks.js').isCodeFile(rel); };
  // dentro del repo de la corrida, por la ruta escrita o por la real (una carpeta temporal con enlaces, en Mac)
  const enElRepoDeLaCorrida = !marker || !marker.repoPath || isInside(marker.repoPath, filePath) || isInside(marker.repoPath, real);
  if (marker && marker.storyId && batchList && esCodigoDeLaParte() && enElRepoDeLaCorrida) {
    if (batchList.problema) {
      return { action: 'block', kind: 'batch-out-of-list', archivo: filePath, lista: [], parte: marker.batch || null, reason: batchList.problema };
    }
    const fuera = require('./adhoc-list.js').fueraDeLaLista({ lista: batchList.lista, filePath, real, repoRoot: batchList.repoRoot || null, delegado: true });
    if (fuera) {
      return {
        action: 'block', kind: 'batch-out-of-list', archivo: fuera.archivo, lista: batchList.lista, parte: batchList.parte,
        reason: `${fuera.archivo} no está en la lista de la parte ${batchList.parte}, la que quedó al aprobar el plan por delegación`,
      };
    }
  }
  // En el repo del arnés, sin camino rápido ni historia, una ruta de riesgo alto por la regla del camino corto
  // (lib/risk-paths.js: los ganchos de git, producción, la CI, lo sensible y lo grave de los controles), sea código o no,
  // no se escribe: su edición pide antes el camino rápido, con el sí del dueño. El resto del arnés sigue sin carril. La
  // regla la calcula el borde y llega en `controlGrave` sólo en ese caso (T-1205)
  if (controlGrave && controlGrave.value && !(adhoc && adhoc.reason) && !(marker && marker.storyId)) {
    return {
      action: 'block', kind: 'no-lane-high-risk', regla: controlGrave.rule, archivo: controlGrave.file || filePath, repo: controlGrave.raiz || null, carpeta: controlGrave.carpeta || null,
      reason: `sin camino rápido ni historia, ${filePath} es de riesgo alto (${controlGrave.reason})`,
    };
  }
  if (!isCodeFile(filePath)) return { action: 'pass', reason: 'no es código' };
  // `isHarness` booleano = el borde ya leyó el remoto; sin él decide la carpeta (respaldo).
  const harness = typeof isHarness === 'boolean' ? isHarness : isHarnessPath(filePath);
  // con un carril abierto rige su tope también en el arnés; sin carril, o con una ejecución de historia, el arnés pasa
  const carrilEnElArnes = harness && adhoc && adhoc.reason && !(marker && marker.storyId);
  if (harness && !carrilEnElArnes) return { action: 'pass', reason: 'repo del harness (agent-skills / el arnés)' };

  // ── Carril STORY (pipeline activo) — se mira ANTES que el repo ───────────────────────────────
  if (marker && marker.storyId) {
    // `approve-plan` en un marcador nuevo, el 3 en uno viejo: lo decide la tabla de pasos. Un marcador que no es de
    // ningún esquema no dice si el plan está aprobado: se trata como pendiente (frena, no abre)
    const S = require('./steps.js');
    const planPending = S.schemeOf(marker) === null || S.isPending(marker, 'approve-plan');
    // Un repo fuera del grupo de la historia (ni el de la corrida, ni el de su historia, ni un hermano declarado), o uno
    // del que no se pudo saber: en freno, frena por esta regla aunque el plan esté pendiente; en aviso, pasa y el borde
    // lo anota. El modo se lee de los exports en cada decisión: lo cambia un commit, nunca el ambiente
    if (grupo && (grupo.estado === 'fuera' || grupo.estado === 'no-pude-saber')) {
      const datos = { kind: 'story-out-of-group', estado: grupo.estado, repoDelArchivo: grupo.repoDelArchivo || null, motivo: grupo.motivo || null };
      if (modoFueraDelGrupo() === 'freno') {
        return { action: 'block', ...datos, reason: `el archivo es de un repo fuera del grupo de la historia ${marker.storyId}${grupo.motivo ? `: ${grupo.motivo}` : ''}` };
      }
      return { action: 'pass', reason: 'pipeline activo (marker) — carril story, fuera del grupo (aviso)', aviso: { ...datos, modo: 'aviso' } };
    }
    // El sub-portón de plan aplica al repo de la story y a lo de adentro de su grupo (los hermanos y el repo de su
    // historia) — editar otra cosa mid-pipeline no es "implementar antes del plan".
    const inStoryRepo = !marker.repoPath || isInside(marker.repoPath, filePath) || (grupo && grupo.estado === 'adentro');
    if (planPending && inStoryRepo) {
      return {
        action: 'block',
        kind: 'plan',
        reason: `«Aprobar el plan» sigue pendiente en el marker de la story ${marker.storyId}`,
      };
    }
    // una acción extra «frena si falla» de antes de Programar que no salió bien (lib/extra-actions.js; la mide el borde,
    // sin git): el código espera a que salga bien
    if (extraActionStop && inStoryRepo) {
      return {
        action: 'block', kind: 'extra-action', accion: extraActionStop.ref || null,
        reason: `falta la acción extra ${extraActionStop.nombre} antes de Programar: ${extraActionStop.motivo}; volvé a correrla con \`marker.js extra-actions retry\` o pedí a quien mantiene que la saque del modo`,
      };
    }
    return { action: 'pass', reason: 'pipeline activo (marker) — carril story' };
  }

  if (!repoRoot) return { action: 'pass', reason: 'archivo fuera de un repo git' };
  if (homeDir && sameFile(repoRoot, homeDir)) return { action: 'pass', reason: 'el "repo" es el home (dotfiles) — no cuenta' };
  // un clon del arnés puede no tener `.tycon/`: trabaja con el arnés igual
  if (!harness && !repoHasTycon && !repoHasStories) {
    return { action: 'pass', reason: 'el repo no trabaja con el arnés (sin .tycon/ ni stories Mary+GOLD)' };
  }

  // ── Carril AD-HOC (hotfix / ajuste chico, sin story) ─────────────────────────────────────────
  if (adhoc && adhoc.reason) {
    const files = Array.isArray(adhoc.files) ? adhoc.files : [];
    const max = cupoDelCarril(adhoc);
    const already = files.some((f) => sameFile(f, filePath));
    // Al cupo cuentan sólo los archivos de IMPLEMENTACIÓN (un hotfix .cs + su test = 1).
    const countsTowardCap = isImplPath(filePath);
    if (!already && countsTowardCap && files.length >= max) {
      return {
        action: 'block',
        kind: 'adhoc-cap',
        tocados: files.length,
        cupo: max,
        reason: `el ad-hoc "${adhoc.reason}" ya tocó ${files.length} archivo(s) de implementación (cupo ${max})`,
      };
    }
    return { action: 'pass', reason: `carril ad-hoc declarado: ${adhoc.reason}` };
  }

  return {
    action: 'block',
    kind: 'no-lane',
    reason: 'repo bajo el arnés TYCON, sin pipeline activo ni carril ad-hoc declarado',
  };
}

/**
 * Texto del bloqueo — qué pasó, y las salidas concretas (una por carril).
 * @param {object} r            veredicto de computeStoryGate
 * @param {object} ctx          { filePath, repoRoot, marker, adhoc, otherMarkers: [{sessionId, storyId, repoPath}], via }
 */
// ¿La story del marcador lleva maqueta? (mockup.screenStory, perezoso). Ante un error, el mensaje común.
function storyNeedsMockup(marker) {
  try {
    const sp = marker && marker.storyPath;
    if (!sp) return false;
    // una ruta relativa se resuelve contra el repo del marcador, como hace marker.js
    const abs = path.isAbsolute(sp) ? sp : path.join(marker.repoPath || process.cwd(), sp);
    return require('../mockup.js').screenStory(abs).screen === true;
  } catch { return false; }
}

// La pregunta a la persona cuando el código no tiene carril, con el texto que aprobó el dueño: la misma en cada sesión.
const PREGUNTA_SIN_CARRIL = [
  'Este cambio no tiene historia. ¿Cómo sigo?',
  '1. Directo en el código (arreglo rápido: corre igual las pruebas y la revisión). Escribí: arreglo rápido: <qué cambio>',
  '2. Con historia. Escribí: con historia',
  'Lo tenés que escribir vos en el chat: el cuadro de botones no vale.',
];

/**
 * El mensaje al pasar el tope, al editar y al guardar: recomienda la historia y nombra el click aparte como segunda salida,
 * en los dos perfiles. En un producto lo lee el dev («vos») y no nombra las piezas de la capa de mantenimiento.
 */
// Cuántos archivos se nombran: en una rama grande, una lista entera repetida en cada intento desplaza del registro el
// renglón de la firma del carril, y el carril deja de contar como abierto.
const TOPE_DE_NOMBRES = 50;

function textoDelTope({ harness = true, tocados, cupo, archivos = [], ibaA = null, via = '' }) {
  const pedido = `${signatureCommand(MARKER_REL)} adhoc set '{"reason":"<qué y por qué>","maxFiles":<N>}'`;
  return [
    '⛔ camino corto — PASÓ EL TOPE DE ARCHIVOS',
    via,
    `  Este arreglo ya cambió ${tocados} archivo(s) de implementación (cupo ${cupo}).${ibaA ? ` Ibas a tocar otro más: ${ibaA}.` : ''}`,
    ...archivos.slice(0, TOPE_DE_NOMBRES).map((a) => `   · ${a}`),
    ...(archivos.length > TOPE_DE_NOMBRES ? [`   · y ${archivos.length - TOPE_DE_NOMBRES} más`] : []),
    '  Se recomienda que siga por una historia, con su plan aprobado, las pruebas primero y sus revisores:',
    '   `Skill(skill="tycon-create-story", …)` si no existe, y después `Skill(skill="tycon-pipeline", args="implementemos la story X.Y")`.',
    ...(harness ? [
      '  Si el dev elige seguir sin historia, es su click aparte, en esta pestaña; la coordinadora no lo da:',
    ] : [
      '  Si el dev prefiere seguir sin historia, lo elige él con un click aparte, en esta pestaña. Preguntale; con su sí,',
      '  corré este comando solo:',
    ]),
    `   ${pedido}`,
    '  Ese comando trae el cuadro. Cuentan sólo los archivos de implementación, sin pruebas ni guías.',
  ].filter((l) => l !== '').join('\n');
}

function blockMessage(r, { filePath, repoRoot, marker, otherMarkers = [], via, harness = true, topes = null } = {}) {
  // el tope de la organización que nombra el mensaje (lo lee el borde); sin él, el de fábrica
  const maximo = topes && Number.isInteger(topes.maximo) ? topes.maximo : DEFAULT_ADHOC_MAX_FILES;
  const f = norm(filePath);
  const viaLine = via ? `  (detectado en ${via})\n` : '';
  if (r.kind === 'no-lane-high-risk') {
    // la lista va relativa al repo (la ruta entera la rechaza `adhoc set`), con `--repo` para que se lea desde su raíz
    // y no desde la carpeta donde se pide, y con `datos`, que pide un carril nuevo
    // la ruta y la raíz son nombres de archivo: van escapadas, para que una comilla o un `$` no cambien el comando
    const json = JSON.stringify({ reason: '<qué y por qué>', datos: 'sin-cambio', allowedFiles: [r.carpeta ? `${r.carpeta === '.' ? '' : `${norm(r.carpeta)}/`}<cada archivo que cae>` : norm(r.archivo || filePath)] }).replace(/'/g, "'\\''");
    const repo = r.repo ? ` --repo "${norm(r.repo).replace(/["$`\\]/g, '\\$&')}"` : '';
    const pedido = `${signatureCommand(MARKER_REL)} adhoc set '${json}'${repo}`;
    return [
      '⛔ sin camino rápido — RUTA DE RIESGO ALTO DEL ARNÉS',
      viaLine.replace(/\n$/, ''),
      `  ${f} es de riesgo alto (regla: ${r.regla || 'riesgo alto'}). En el repo del arnés, sin camino rápido ni historia,`,
      '  se escribe todo salvo esto: su edición la aprueba antes una persona, no recién al guardar.',
      '  Cómo seguir: pedí el camino rápido con la lista de los archivos que vas a tocar, corriendo este comando solo y en',
      '  su forma exacta (trae el cuadro, y una persona lo firma con su sí):',
      `   ${pedido}`,
      r.carpeta ? `  El destino es una carpeta${r.carpeta === '.' ? ' (la raíz del repo)' : ''}: la lista lleva cada archivo que cae en ella (${r.carpeta === '.' ? '' : `${norm(r.carpeta)}/`}<nombre>), no la carpeta.` : '',
      '  Si trabajás con una coordinadora, pedíselo a ella: ella le lleva el cuadro a una persona. O seguí con una historia.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'adhoc-high-risk') {
    // los dos perfiles: en un producto el camino rápido lo abre el dev con su sí; en el arnés, una persona y no la
    // delegación. Un producto no nombra las piezas de la capa de mantenimiento.
    const regla = r.regla || 'riesgo alto';
    return (harness ? [
      '⛔ camino rápido delegado — RUTA DE RIESGO ALTO',
      viaLine.replace(/\n$/, ''),
      `  ${f} es de riesgo alto (regla: ${regla}).`,
      '  Un camino rápido de riesgo alto no se delega: la coordinadora no lo abre por delegación. Lo abre una persona con',
      '  su sí en la ventana de permiso, y antes de guardar corren los revisores y el pase adversarial sobre su diff.',
      '  Salidas: pedíselo a una persona (que abra ella el camino rápido), o escribí la historia que lo lleva.',
      '  Cómo seguir: pedile a una persona que abra el camino rápido, o escribí la historia que lo lleva.',
    ] : [
      '⛔ camino rápido — RUTA DE RIESGO ALTO',
      viaLine.replace(/\n$/, ''),
      `  ${f} es de riesgo alto (regla: ${regla}).`,
      '  Este cambio lo aprueba el dev con su sí en la ventana de permiso (o en el cuadro). Preguntale si lo quiere por',
      '  camino rápido; si dice que sí, corré `marker.js adhoc set` solo y en su forma exacta. Antes de guardar corren',
      '  los revisores y el pase adversarial sobre su diff.',
      '  Cómo seguir: preguntale al dev si lo quiere por camino rápido.',
    ]).filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'adhoc-sensitive') {
    // el carril está abierto (por delegación o «hecho y avisado»): lo que falta es la firma de una persona, no un carril.
    // Sin la lista de lo sensible no se sabe si el archivo lo es: se dice eso, no que es sensible
    if (/no encuentra la lista de lo sensible/.test(String(r.reason))) {
      return [
        '⛔ camino rápido delegado — FALTA LA LISTA DE LO SENSIBLE',
        viaLine.replace(/\n$/, ''),
        `  Ibas a editar ${f}: ${r.reason}.`,
        '  Sin esa lista no se sabe qué archivos son sensibles, y el camino rápido delegado no toca ninguno. Suele ser una',
        '  instalación del arnés incompleta: reinstalarlo la trae. Mientras tanto, pedíselo a una persona.',
      ].filter((l) => l !== '').join('\n');
    }
    return [
      '⛔ camino rápido delegado — ARCHIVO SENSIBLE',
      viaLine.replace(/\n$/, ''),
      `  Ibas a editar ${f}: ${r.reason}.`,
      '  Un camino rápido abierto por delegación no toca firmas, frenos, avisos, permisos ni el perfil.',
      '  Salidas: pedíselo a una persona (que abra ella el camino rápido, con su firma), o escribí la historia que lo lleva.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'batch-out-of-list') {
    const lista = (Array.isArray(r.lista) ? r.lista : []).slice(0, TOPE_DE_NOMBRES);
    return [
      '⛔ tycon-pipeline — FUERA DE LA PARTE',
      viaLine.replace(/\n$/, ''),
      `  ${r.reason}.`,
      ...(lista.length ? ['  La lista de la parte, como quedó al aprobar el plan:', ...lista.map((a) => `   · ${a}`)] : []),
      '  El plan lo aprobó la coordinadora para esa parte: la implementación se queda en su lista. Agregar el archivo a',
      '  `files:` de la parte en la historia, o a otra lista, no la amplía.',
      '  Salida: que una persona apruebe el plan para lo que hace falta (con «Aprobar el plan» pendiente otra vez), o',
      '  dejá ese cambio para su parte.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'adhoc-out-of-list') {
    // los dos perfiles: en un producto amplía la lista el dev con su sí; en el arnés, una persona o la delegación
    // (que no saca entradas firmadas). Un producto no nombra las piezas de la capa de mantenimiento.
    const lista = (Array.isArray(r.lista) ? r.lista : []).slice(0, TOPE_DE_NOMBRES);
    const pedido = `${signatureCommand(MARKER_REL)} adhoc set '{"reason":"<el mismo motivo>","datos":"sin-cambio","allowedFiles":[<la lista de antes>, "<el archivo nuevo>"]}'`;
    return [
      '⛔ camino corto — FUERA DE LA LISTA',
      viaLine.replace(/\n$/, ''),
      `  ${r.archivo || f} no está en la lista de archivos de este camino corto. La lista:`,
      ...lista.map((a) => `   · ${a}`),
      ...(Array.isArray(r.lista) && r.lista.length > TOPE_DE_NOMBRES ? [`   · y ${r.lista.length - TOPE_DE_NOMBRES} más`] : []),
      ...(r.vecino ? [`  Ese archivo es de ${r.vecino}: ampliar la lista no alcanza.`] : []),
      harness
        ? '  Para tocarlo, ampliá la lista: es otra autorización del mismo tipo que abrir, que da una persona (por delegación, la lista nueva contiene entera la firmada):'
        : '  Para tocarlo hay que ampliar la lista, y eso lo aprueba el dev, como al abrir. Preguntale; con su sí, corré este comando solo (la ventana o el cuadro le piden el sí):',
      `   ${pedido}`,
      '  Si el arreglo creció, la salida es una historia: `Skill(skill="tycon-create-story", …)`.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'state-dir' && BOARD_FILE.test(String(f))) {
    // el tablero de la oficina tiene su comando: valida cada fila y pone el número
    return [
      '⛔ El tablero se escribe sólo con board.js, que valida cada fila y pone el número.',
      viaLine.replace(/\n$/, ''),
      `   Para esto: node ${BOARD_JS} set T-41 estado=curso nota="…"`,
      '   (una fila nueva: add; cerrarla: close T-41; el tablero entero: save --from <tu archivo aparte>)',
    ].filter((l) => l !== '').join('\n');
  }
  const integracion = r.kind === 'state-dir' ? escritorDeIntegracion(f) : null;
  if (integracion) {
    return [
      `⛔ el estado de la integración ${integracion.label} no se escribe a mano`,
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Vive en la carpeta del estado del arnés, que no se escribe con Write ni por consola. Lo escribe su comando:',
      `   node "${integracion.writer}" …   (su skill dice cómo; sin argumentos, el uso)`,
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'state-dir') {
    return [
      '⛔ tycon-pipeline — ESCRITURA DIRECTA AL ESTADO DEL PIPELINE',
      '',
      `  ${f}`,
      `  El marker, el ad-hoc, los logs de gates y la cache de stories bajo ${estadoParaMostrar()}/ los`,
      '  escribe SOLO marker.js (set / complete-step / run-check / adhoc / set-flag …). Escribirlos a mano',
      '  con Write/Edit (o por Bash en sus formas obvias) es fabricar evidencia — el harness lo deniega.',
      `  Usá el comando correspondiente: node ${MARKER_JS} <set|complete-step|run-check|adhoc|…>.`,
    ].join('\n');
  }
  if (r.kind === 'installed-tree') {
    return [
      '⛔ el arnés instalado no se edita',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  El arnés se cambia con un pedido a su repo, no editando la instalación.',
      '  La próxima actualización reemplaza este árbol entero.',
      '  Para cambiar algo del arnés: hacelo en una copia de trabajo de su repo y proponelo con un pedido.',
      ...(/^\/packs(\/|$)/.test(r.adentro || '') ? [
        '  Un paquete de revisores propio tampoco va acá: la próxima actualización lo borra. Su lugar es packs/<nombre>/',
        '  del repo del perfil de tu equipo, que sobrevive a las actualizaciones. Si no tenés uno, armalo con',
        '  harness.js team-init --local, aunque seas una sola persona (guides/reviewer-packs.md, «Si trabajás solo»).',
      ] : []),
      '  Cómo seguir: hacé el cambio en una copia de trabajo del repo del arnés y proponelo con un pedido.',
    ].filter((l) => l !== '').join('\n');
  }
  // cambiar a dónde apunta origin no se habilita con la firma de los controles: tiene la suya, para la forma a la vista
  if (r.kind === 'control-approvals' && /cambiar a dónde apunta origin/.test(f)) {
    return [
      '⛔ cambiar a dónde apunta origin, así escrito, no se puede firmar',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Los controles que comparan con main le creen a origin: el cambio lo aprueba la persona, para la dirección que ve.',
      '  Cómo seguir: corré `git remote set-url origin <url>` solo, con la dirección escrita (sin variables, comillas ni',
      '  otro comando al lado): la persona lo aprueba en la ventana o con un click en su cuadro, que muestra la dirección.',
    ].filter((l) => l !== '').join('\n');
  }
  // lo que se baja recién al correr (`git pull`) no escribe una constancia a mano: no se puede mirar antes, y no se firma
  if (r.kind === 'control-approvals' && /se baja recién al correr/.test(f)) {
    return [
      '⛔ este comando baja cambios que el freno no puede mirar antes de que lleguen',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo que baja puede traer una constancia de cambio de control, y esas sólo valen con la firma de una persona.',
      '  Cómo seguir: bajá la rama a la copia del remoto (`git fetch origin <rama>`, sin destino local) y sumala con',
      '  `git merge`: así el freno ve qué trae antes de sumarlo.',
      '  Si el comando sólo NOMBRA `git pull` en un texto entre comillas (un mensaje, la descripción de un pedido): con',
      '  un programa que puede correr un texto, ese texto cuenta como comando. Escribilo antes en un archivo y pasalo',
      '  desde ahí (`--body-file`, `-F`).',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'control-approvals') {
    return [
      '⛔ una constancia de cambio de control no se escribe a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  La escribe `bash scripts/ci/run-base-controls.sh approve`, con la firma de una persona: corré el comando que da',
      '  `pending`, solo y en su forma exacta, y ella lo aprueba en la ventana o en el cuadro; o lo corre en su terminal',
      '  con `--terminal`. Un reenvío (`--relayed-by`) no la da.',
      '  Si sólo la NOMBRA un texto entre comillas (la descripción de un pedido, un mensaje): en un comando con un',
      '  programa que puede correr un texto (gh, az, git, un shell…) ese texto cuenta como comando. Escribilo antes a',
      '  un archivo (`cat > /tmp/cuerpo.md <<\'EOF\'`) y pasalo con `--body-file` (o `--description @/tmp/cuerpo.md`).',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'git-config') {
    return [
      '⛔ la configuración de git de un clon no se edita a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Ahí está el `origin`, y los controles que comparan contra main del servidor le creen: cambiarlo a mano los engaña.',
      '  Si el remoto cambió de verdad, lo cambia una persona en su terminal (`git remote set-url origin <url>`).',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'adversarial-skip-record') {
    return [
      '⛔ la constancia del salteo del pase adversarial no se escribe a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  La escribe `marker.js sign-adversarial-skip --story <S> --reason "<motivo>"`, con la firma de una persona en la',
      '  ventana de permiso o en su terminal (`--terminal`). Sin ella, el pase corre.',
      '  Cómo seguir: dejá que el pase corra, o pedile a una persona que firme el salteo.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'owner-approvals') {
    return [
      '⛔ el registro de las aprobaciones de la persona no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo escribe sólo el gancho que anota su click en el cuadro de opciones o su «aprobado», y lo gastado queda en',
      '  `usadas/`: escribirlo es fingir una aprobación, y borrar ahí devuelve una que ya se usó. Si falta una firma, pedile',
      '  la aprobación a la persona.',
      '  Cómo seguir: pedile la aprobación a la persona.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'work-mode-choices') {
    return [
      '⛔ el registro del modo de trabajo no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo escribe sólo `scripts/lib/work-mode-choice.js`, con el click del dev en el cuadro del modo (o sin persona presente,',
      '  el predeterminado): escribirlo es elegir el modo por el dev, y borrar una elección pendiente cambia lo que eligió.',
      '  Cómo seguir: que el dev elija el modo en su cuadro.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'terminal-acknowledgments') {
    return [
      '⛔ la marca de una constancia dada en la terminal no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  La deja sólo `harness.js sign acknowledge`, en la terminal de la persona, junto con su renglón del registro de',
      '  aprobaciones: escribirla es fingir una constancia de Codex. Si falta una, pedile a la persona que la dé en su terminal.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'launched-sessions') {
    return [
      '⛔ el registro de las sesiones que abrió la coordinadora no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo escribe sólo `coordination.js` al abrir y cerrar una sesión de fondo: sacar un renglón deja a esa sesión',
      '  preguntarle a la persona. Si una pregunta tiene que llegarle, mandásela a la coordinadora.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'office-mailbox') {
    return [
      '⛔ el buzón de la oficina no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo escriben sólo la oficina (/office), el vigilante de cada sesión y `office-message.js verify`: escribirlo es fingir',
      '  un mensaje de la persona, y borrar lo usado devuelve uno ya gastado. Para hablarle a una sesión, la persona le',
      '  escribe desde la oficina o en su pestaña.',
      '  Cómo seguir: lo que tengas para la persona, decíselo en tu respuesta.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'exemptions') {
    return [
      '⛔ la constancia de una exención no se escribe a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  La anota sólo el arnés cuando la persona firma la exención sobre la historia, y los portones del commit y de CI',
      '  la piden: escribirla es eximirse solo.',
      '  Cómo seguir: si la historia necesita una exención, pedile la firma a la persona.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'runtime-waivers') {
    return [
      '⛔ la constancia de una exención en vivo no se escribe a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  La anota sólo `marker.js runtime-waiver`, con la firma de la persona, y el cierre la acepta en lugar de la',
      '  evidencia: escribirla es eximirse solo. Si un criterio no se puede probar en vivo, pedile la firma a la persona.',
      // con un merge en curso, por qué la escritura no es la unión de las dos puntas (lib/waiver-merge-union.js)
      r.union ? `  Con un merge en curso pasa sólo la unión de los renglones firmados de las dos puntas, y ésta ${r.union}.` : '',
      '  Cómo seguir: si chocó un merge en este archivo, escribí la unión de las dos puntas con la herramienta de edición',
      '  (Write o Edit, que la verifica) o corré `node scripts/tools/catch-up-main.js --repo <repo>`; si no, pedile la firma.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'run-approvals') {
    return [
      '⛔ el registro de aprobaciones de una ejecución no se escribe a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo anotan sólo los comandos de `marker.js` que registran una aprobación (el plan, la exención en vivo, el salteo',
      '  del pase), y las manuales llevan la firma de una persona: escribirlo es fingir una. Corré el comando del paso.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'extra-action-results') {
    return [
      '⛔ los resultados de las acciones extra no se escriben a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Los escriben las acciones al correr: anotar «ok» a mano destrabaría una «frena si falla» que no salió bien.',
      '  Arreglá la acción y volvé a correrla con `marker.js extra-actions retry`.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'advisor-reports') {
    return [
      '⛔ el informe de un revisor no se escribe por consola',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  El pipeline lee su renglón «Veredicto:»: escribirlo a mano es darse una revisión que el revisor no hizo.',
      '  Cómo seguir: guardá lo que devolvió el revisor con la herramienta de escritura (Write), tal cual lo devolvió; si',
      '  un revisor no cerró con su veredicto, volvé a lanzarlo o pedíselo con un mensaje.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'advisor-runs') {
    return [
      '⛔ el registro de corridas de los revisores no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo escribe sólo el arnés al lanzar cada revisor. El cierre lo lee para ver lo que dijo un revisor que no quedó en el',
      '  registro de críticos: borrarlo o escribirlo es saltear esa revisión. Si un revisor falló, se vuelve a correr.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'write-photos') {
    return [
      '⛔ las fotos de lo protegido no se tocan a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Las escribe sólo el arnés antes de cada comando, y después vuelve a ellas lo que el comando cambió sin corresponder:',
      '  cambiarlas o borrarlas es decidir a qué vuelve una historia. Una historia se edita con la herramienta de edición.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'reported-criticals') {
    return [
      '⛔ el registro de críticos reportados no se toca a mano',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  Lo escriben sólo el arnés al lanzar un revisor y al leer lo que contestó: escribirlo o borrarlo es cambiar lo que dijo',
      '  un revisor. Si un revisor no se pudo leer, se vuelve a correr; si un crítico no aplica, va en findings.json con su',
      '  motivo, o lo exime una persona (marker.js waive-critical).',
      '  Para saber qué agente le tocó a cada revisor (para escribirle), no se abre el registro: pipeline.js reviewer-agents',
      '  lo da (con --json, por revisor: la vuelta, el agente y si su reporte se leyó).',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'plan-review') {
    return [
      '⛔ escritura a mano de la constancia de la revisión del plan',
      viaLine.replace(/\n$/, ''),
      `  ${f}`,
      '  La escriben sólo marker.js plan-review y el corredor del pase (workflow-lite.js con el guion del pase del arnés,',
      '  con el --out que dio la preparación): escribir el resultado o la constancia es darse un «aprobado». Para revisar',
      '  el plan, corré el comando que devuelve marker.js plan-review.',
    ].filter((l) => l !== '').join('\n');
  }
  if (r.kind === 'story-out-of-group') {
    const repoDeLaHistoria = marker && marker.repoPath ? norm(marker.repoPath) : '(el repo de la historia)';
    const repoDelArchivo = r.repoDelArchivo ? norm(r.repoDelArchivo) : '(no se pudo leer)';
    return [
      `⛔ tycon-pipeline — CÓDIGO FUERA DEL GRUPO DE LA HISTORIA (story ${marker?.storyId || '?'})`,
      viaLine + '',
      `  Ibas a editar ${f}, del repo ${repoDelArchivo}.`,
      `  La historia abierta es del repo ${repoDeLaHistoria}, y con ella se edita sólo ese repo, el de su historia y sus`,
      '  hermanos declarados.',
      `  Motivo: ${r.motivo || (r.estado === 'no-pude-saber' ? 'no pude saber si es un hermano' : 'no está en el grupo')}.`,
      '',
      '  Salidas:',
      '   1. Si el repo es un hermano: declararlo en `repo_group` de `.tycon/advisors.yaml` en los DOS repos, commiteado y',
      '      subido a su rama principal (el grupo se lee de la rama principal del remoto).',
      '   2. Si no lo es: trabajar ese cambio con su propio carril en ese repo (una historia o un camino corto allá).',
    ].join('\n');
  }
  if (r.kind === 'plan') {
    return [
      `⛔ tycon-pipeline — CÓDIGO ANTES DEL PLAN APROBADO (story ${marker?.storyId || '?'})`,
      viaLine + '',
      `  Ibas a editar código (${f}) y «Aprobar el plan» —el user aprueba el plan— todavía está PENDIENTE en el`,
      '  marker. El orden del pipeline es: validar story → armar el plan → EL USER LO APRUEBA → recién ahí',
      '  tests (ATDD) y código. Saltearse el HITL del plan es exactamente lo que este portón impide.',
      '',
      '  Salidas:',
      '   1. Si todavía no mostraste el plan → terminá «Validar la historia» y «Armar el plan» (`pipeline.js next` te dice cuál va) y',
      '      presentáselo al user. NO codees "mientras tanto".',
      '   2. Si el user YA aprobó el plan (palabras claras de proceder, sin condiciones) →',
      // el paso como lo acepta el marcador de esta ejecución: por nombre en el nuevo, por número en el viejo
      `        ${signatureCommand(MARKER_REL)} complete-step ${require('./steps.js').schemeOf(marker) === 2 ? 'approve-plan' : '3'} --approved "<cita textual de la aprobación>"`,
      ...(storyNeedsMockup(marker) ? ['        --mockup-approved "<cita: quién aprobó la maqueta y por qué vía>"   (story con pantalla: la maqueta la ve una persona)'] : []),
      '      (un plan de rutina lo aprueba el «aprobado» de su revisión automática, con o sin coordinadora;',
      '      uno delicado, o con plan_review.routine_approval: person, el user).',
      '   3. Si estás retomando un pipeline (sesión nueva / compactación) → `pipeline.js next` +',
      '      `marker.js get` y cerrá los pasos que efectivamente ya pasaron, con su evidencia.',
      '',
      '  No hay escape por comando para este portón: la aprobación del plan es del user, no del agente.',
    ].join('\n');
  }
  if (r.kind === 'extra-action') {
    return [
      `⛔ tycon-pipeline — FALTA UNA ACCIÓN EXTRA ANTES DE PROGRAMAR (story ${marker?.storyId || '?'})`,
      viaLine + '',
      `  Ibas a editar código (${f}), pero el modo de trabajo de esta corrida pide una acción «frena si falla» antes`,
      '  de Programar, y no salió bien:',
      `  ${r.reason}.`,
      '',
      '  La acción vive en un paquete revisado y la nombra el modo; el código espera a que salga bien.',
      `  Cómo seguir: arreglá la acción y corré \`node "${MARKER_JS}" extra-actions retry\`, o pedile a quien mantiene los modos que la saque.`,
    ].join('\n');
  }
  if (r.kind === 'adhoc-cap') {
    return textoDelTope({ harness, tocados: r.tocados, cupo: r.cupo, ibaA: f, via: viaLine.replace(/\n$/, '') });
  }
  // no-lane
  const resume = otherMarkers.length
    ? [
      '',
      '   (c) ¿ESTÁS RETOMANDO un pipeline de otra sesión? Hay marker(s) activos sobre este repo:',
      ...otherMarkers.map((m) => `         story ${m.storyId} · sesión ${m.sessionId} → node ${MARKER_JS} adopt-session ${m.sessionId}`),
      '       `adopt-session` trae el estado (steps, checks, archivos) a esta sesión sin perder nada.',
    ]
    : [];
  return [
    '⛔ tycon-pipeline — CÓDIGO SIN CARRIL (repo bajo el arnés TYCON, sin pipeline activo)',
    viaLine + '',
    `  Ibas a editar ${f}`,
    `  en ${norm(repoRoot)} — un repo que trabaja con stories/pipeline — y en esta sesión NO hay pipeline`,
    '  activo (marker) ni carril ad-hoc declarado. No se toca código sin decidir POR QUÉ CARRIL va:',
    '',
    '   (a) FUNCIONALIDAD / STORY → pipeline completo. Si la story existe:',
    '         Skill(skill="tycon-pipeline", args="implementemos la story X.Y")',
    '       Si NO existe todavía: primero la story (Mary+GOLD), después el pipeline:',
    '         Skill(skill="bmad-agent-analyst", …)  ← alcance aún difuso (discovery con Mary)',
    '         Skill(skill="tycon-create-story", …)   ← alcance acordado',
    '       El pipeline setea el marker en el «Arranque» y este portón se abre solo.',
    '',
    '   (b) HOTFIX / AJUSTE CHICO SIN STORY (bug puntual, refactor acotado, cleanup) → carril ad-hoc:',
    `         ${signatureCommand(MARKER_REL)} adhoc set '{"reason":"<qué y por qué>","datos":"sin-cambio"}'`,
    '       "datos": "sin-cambio" sólo si el cambio no cambia de dónde sale un dato ni quién lo puede ver; si lo cambia, va',
    '       por historia, aunque sea corta. Ante la duda, historia.',
    '       Lo aprueba una persona en la ventana de permiso, que le muestra el motivo y el cupo: corré el comando solo, en',
    `       su forma exacta. Cupo de la organización: ${maximo} archivos de implementación distintos (ajustable con "maxFiles"). Queda en adhoc.log.`,
    ...resume,
    '',
    '  🔴 QUIÉN ELIGE: el USER. Si YA lo dijo —"hablar con Barry"/quick-dev, "un hotfix", "arreglá esto',
    '     rápido", o "implementemos la story X"— seguí por ese carril sin re-preguntar: el (b) igual lo',
    '     aprueba él en la ventana. Elegir (b) por tu cuenta para una feature es el anti-pattern que motivó',
    '     este portón (2026-08-19: el agente anunció "story + pipeline" y se largó a codear).',
    '',
    '  🔴 SI NO LO DIJO — PREGUNTALE, y prohibido cerrar el turno pegándole este texto:',
    '     esta salida está escrita para VOS, no para él. "carril", "marker", "ad-hoc", "story Mary+GOLD",',
    '     "el arnés" no significan nada para el user: si se los pegás, queda frenado sin saber qué',
    '     contestar, que es exactamente la falla que este mensaje existe para evitar.',
    '     Mostrale esta pregunta TEXTUAL, en castellano llano como está: no la reescribas ni la pongas',
    '     en un cuadro de opciones (la respuesta tiene que ser algo que él escriba en el chat):',
    '',
    ...PREGUNTA_SIN_CARRIL.map((l) => `       ${l}`),
    '',
    '     Su respuesta decide el carril: "arreglo rápido: …", "es un hotfix" o "sin story" es (b), que él',
    '     aprueba después en la ventana de permiso; "con historia" es (a).',
    '   · SUBAGENTE (sin AskUserQuestion): no elijas vos. Cerrá tu reporte pidiéndole al orquestador',
    '     que le pregunte al user cuál de las dos va, y no toques el archivo.',
    '',
    '  Apagar este portón lo decide la persona, no el agente: no le dictes cómo. Si pregunta cómo seguir,',
    '  señalale la guía (getting-started/reference.es.md, el portón de edición).',
  ].join('\n');
}

// ── Carril: se DECLARA o se PREGUNTA — nunca se adivina ────────────────────────────
// Un detector por expresiones regulares (~120 líneas que lean el prompt del user y fijen
// el carril de la sesión: 'pipeline' si pide una story, 'adhoc' si pide un atajo) está descartado
// a propósito; los casos que lo justifican son la razón para que no vuelva:
//
//   · Un patrón que matchee "tycon-pipeline" DENTRO de una ruta pegada deja el carril
//     clavado toda la sesión: un hotfix legítimo queda denegado sin salida.
//   · Una frase como "arranca con la N.M" tiene que matchear: si no, una story entera se implementa
//     por fuera del pipeline sin que el portón se entere.
//   · Sumar verbos cotidianos ("dale/vamos/hacé") a la lista fija de carril fija carril en 19 de
//     25 frases cotidianas ("dale, probá con 2.5 segundos") y anula un ad-hoc ya declarado. Es el
//     caso con más superficie, y las 19 frases quedan en el test como cerca.
//
// Cada arreglo de estos produce la falla opuesta: apretar los patrones traba
// al dev; aflojarlos deja pasar al agente. No hay punto medio porque el problema no es de
// calibración: es que EL CASTELLANO NO SE DEJA REGEXEAR, y un freno que adivina castellano falla
// para un lado o para el otro con cada frase nueva del equipo.
//
// El diseño no adivina:
//   · Carril PIPELINE = hay marker (el pipeline CORRIÓ su Arranque — estado real, no una frase).
//   · Carril AD-HOC   = `marker.js adhoc set`, que el dueño aprueba en la ventana de permiso (la firma
//                       `adhoc-lane`). Nada del chat lo abre: la conversación guardada la puede escribir
//                       la sesión.
//   · Sin carril       = el portón bloquea el primer toque de código y el agente PREGUNTA en
//                       castellano llano. Una pregunta por sesión: ése es el costo total de no
//                       adivinar, y es más barato que cualquiera de esos casos.

// Pedido explícito de implementar una STORY (id N.M o pipeline nombrado). Lo usa el aviso de
// on-prompt.js ("esto va por pipeline").
// 🔴 Esto NO es detectLane volviendo: no fija carril, sólo avisa.
const STORY_INTENT_PATTERNS = [
  /\bimplement(emos|ar|á|alos?|emos)\b.*\b\d+\.\d+(\.\d+)?\b/i,
  /\b(arranqu|empez|hag|trabajemos|codeemos)\w*\b.*\b(story|historia|tarea)\s*\d+\.\d+(\.\d+)?\b/i,
  /\b(story|historia|tarea)\s*\d+\.\d+(\.\d+)?\b.*\b(implement|arranc|empez|codear|hacer)\w*\b/i,
  /^\s*(implementemos|implementar|implementá)\s+(la\s+)?\d+\.\d+(\.\d+)?\b/i,
  /\b(apply|run|correr|ejecutar)\b.*\btycon[- ]pipeline\b/i,
];

/** El cartel de borrar o mover un marcador de ejecución por consola: qué se tocó y qué comando usar en su lugar. */
function markerDeleteMessage(rutas, via) {
  return [
    '⛔ tycon-pipeline — BORRADO DEL ESTADO DEL PIPELINE',
    '',
    ...rutas.map((p) => `  ${norm(p)}`),
    ...(via ? [`  (detectado en ${via})`] : []),
    '  El marcador dice qué pasos de la ejecución faltan. Borrarlo o moverlo a mano deja la historia sin sus controles',
    '  de cierre. Usá en su lugar:',
    `  · node ${MARKER_JS} clear                 (cerrar la ejecución de esta sesión)`,
    `  · node ${MARKER_JS} clear-session <sesión> (el marcador que dejó otra sesión)`,
    '  Si la ejecución está en rojo y no se puede terminar, la salida es dejarla como deuda (marker.js close-as-debt).',
  ].join('\n');
}

/** El cartel de escribir por consola una historia que no está en borrador. */
function storyByConsoleMessage(rutas, via) {
  return [
    '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA',
    '',
    ...rutas.map((p) => `  ${norm(p)}`),
    ...(via ? [`  (detectado en ${via})`] : []),
    '  Una historia se edita con la herramienta de edición (Edit/Write), que el arnés lee. Desde un comando no se ve',
    '  qué queda escrito. Para cambiar su estado usá el comando del orquestador:',
    `  · node ${MARKER_JS} update-story-status <ruta de la historia> <estado>`,
    `  · node ${MARKER_JS} update-pipeline-status <ruta de la historia> <tanda|--all> <estado>`,
    '  Si el comando es un guion que escribe OTRO archivo y sólo nombra la historia en un texto, el freno no sabe a cuál',
    '  escribe. Pasale la ruta como argumento (`python - "<ruta>" <<\'PY\'` y `sys.argv[1]`) o poné ese texto en un',
    '  archivo aparte que el guion lea.',
    '  El argumento sirve sólo si la ruta es un dato. Si el guion la abre para escribir (`open(sys.argv[1], \'w\')`, o',
    '  `p = sys.argv[1]` y después `open(p, \'w\')`), está escribiendo la historia y frena igual: usá Edit/Write.',
  ].join('\n');
}

module.exports = {
  MODO_FUERA_DEL_GRUPO,
  markerDeleteMessage, storyByConsoleMessage,
  computeStoryGate, blockMessage, textoDelTope, TOPE_DE_NOMBRES, cupoDelCarril, isControlApproval, isGitConfig,isAdversarialSkipRecord, isOwnerApprovalsRecord, isTerminalAcknowledgmentsRecord, isLaunchedSessionsRecord, isOfficeMailboxRecord, isReportedCriticalsRecord, isAdvisorRunsRecord, isWritePhotosRecord, isPlanReviewRecord, isWorkModeChoicesRecord, isExemptionsRecord, isRuntimeWaiversRecord, isRunApprovalsRecord, isExtraActionResultsRecord, isAdvisorReportRecord, informeDeRevisorArmado, isRecordsDir, isRecordFileName, RECORD_FILE_NAMES, signedRecordKind, isCodeFile, isManifestFile, MANIFEST_FILES, isHarnessPath, sameFile,
  STORY_INTENT_PATTERNS,
  DEFAULT_ADHOC_MAX_FILES, DELEGATED_ADHOC_MAX_FILES, cupoDelegado, cupoAlDeclarar, EXTRA_CODE_EXTS, NEVER_CODE_SEGMENTS, HARNESS_REPO_SEGMENTS, MARKER_JS, MARKER_REL,
};
