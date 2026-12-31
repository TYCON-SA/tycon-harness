#!/usr/bin/env node
/**
 * tycon-pipeline PreToolUse hook (matcher: Task) — log de invocaciones de subagents
 * + freno advisory sobre los spawns AD-HOC de la primera mitad del pipeline.
 *
 * El determinismo de la SELECCIÓN (pipeline.js computa el set) no alcanza: `check-count`
 * confiaría en el `--ran` que el LLM REDACTA — el LLM podría pasar el set esperado sin haberlo
 * corrido. Este hook registra cada subagent realmente spawneado, y `pipeline.js check-count` lo lee
 * como ground-truth en vez de confiar en el self-report. Así el conteo deja de ser "disciplina con asistencia".
 *
 * GOBIERNO DE SPAWNS AD-HOC — medición sobre 58 runs / 795 spawns:
 *   - El subagent más spawneado del pipeline NO es un advisor: es `general-purpose`,
 *     156 de 795 (20%). Sumando `Explore` (30) son 186 — el 23% del total.
 *   - 133 de esos 156 ocurren ANTES del `step5-start`, o sea en los pasos de «Arranque» a «Correr las pruebas», donde
 *     NO hay ninguna de las reglas de costo del pipeline (ni context curado, ni
 *     model hints, ni mech-check, ni batch_rule).
 *   - Un spawn cuesta ~60.000-100.000 tokens ANTES de leer nada (baseline medido):
 *     el más barato medido consumió 67K con un contexto de apenas 6K. El contexto es
 *     como mucho un cuarto del costo — la palanca es abrir MENOS agentes, no alimentarlos
 *     mejor.
 * Por eso este hook, además de loguear, AVISA (nunca bloquea) cuando:
 *   (a) se abre un agente de exploración en un repo que tiene índice de código local
 *       (`.codegraph/`), que contesta lo mismo por ~0 tokens;
 *   (b) se acumulan más de N agentes ad-hoc en la fase actual;
 *   (c) el spawn no declara `model:` — para buscar alcanza uno barato.
 * Es advisory a propósito: las reglas de costo mandatorias
 * mal calibradas degradan el sistema. Acá se mide y se avisa; decide el dev.
 *
 * Append-only, per-session: ~/.tycon/state/advisor-runs/<sessionId>.jsonl
 * Cada línea: {"ts": <iso>, "advisor": <subagent_type>, "model": <model|null>,
 *              "repo": <raíz del repo|null>, "story": <id de story|null>}, y del primer renglón del pedido que no está
 *              en blanco, si lo dice: "motivo" (`Motivo: …`, el de un agente propio) o "lo_pide" (`Lo pide: …`, quién
 *              mandó abrirlo: un paso, una skill, una guía o la persona). Con esos dos se mide lo que la regla ahorra.
 *              Lo que pide otro no cuenta para el aviso (b): la regla cuenta sólo los agentes propios.
 * El repo y la story los resuelve lib/repo-attrib.js (marker de la sesión → raíz de git del cwd).
 * Lo lee `pipeline.js advisor-runs`, que contesta "¿corrieron los revisores de la story X?".
 * Exit 0 siempre: nunca bloquea un spawn. Al tope de vueltas de revisores, un revisor del set fuera de la vuelta abierta
 * lo niega otro gancho, on-advisor-cap.js (sólo en el perfil completo, el de los frenos); éste no anota ese lanzamiento,
 * así no cuenta como revisado aunque el freno no esté instalado.
 *
 * Env:
 *   TYCON_ADHOC_SPAWN_WARN=<n>   umbral de aviso por fase (default 5; 0 = desactiva)
 *   TYCON_SPAWN_GOVERNANCE=0     apaga los avisos (el log sigue igual)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { stateDir: stateDirOf } = require('./lib/state-dir.js');   // la carpeta del estado, de una sola pieza
const { sessionIdFileKey } = require('./lib/session-id.js');
const { attribution } = require('./lib/repo-attrib.js');

// El primer renglón del pedido que no está en blanco: `Motivo: …` (un agente propio) o `Lo pide: …` (lo mandó abrir un
// paso, una skill, una guía o la persona). Cortado: es un dato del registro, no el pedido.
const TOPE_DEL_DATO = 120;
function primerRenglon(prompt) {
  const l = String(prompt || '').split('\n').find((x) => x.trim()) || '';
  const m = /^\s*(Motivo|Lo pide)\s*:\s*(.+?)\s*$/i.exec(l);
  if (!m || !m[2]) return {};
  return { [/^motivo$/i.test(m[1]) ? 'motivo' : 'lo_pide']: m[2].slice(0, TOPE_DEL_DATO) };
}

// Subagents de exploración libre: no tienen contexto curado ni superficie declarada.
const ADHOC = new Set(['general-purpose', 'Explore', 'Plan', 'claude', 'tycon-adversarial-agent', 'tycon-single-review']);

// Sin corrida abierta ni ronda de revisores en el registro, la fase es la última hora.
const NO_RUN_WINDOW_MS = 60 * 60 * 1000;

// Los esfuerzos que acepta `effort` de un `Agent` (los de models.js EFFORTS más `xhigh`, el máximo en Codex). Lo demás se
// anota como null, con `esfuerzo_desconocido`: no se sabe qué esfuerzo corrió.
const ESFUERZOS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// Una ruta dentro del pedido de un agente: absoluta, con `/` o con `\` (Windows).
const RE_PATH = /(?:[A-Za-z]:)?[\\/][^\s'"`«»()<>]+/g;

/**
 * La lectura curada de un agente de tipo libre, o null. Un agente cuyo pedido nombra un archivo que existe y que es su
 * lectura no sale a explorar: un `.prompt.txt` del pase (los pedidos de workflow-lite.js --agents-dir) o el archivo de
 * contexto de los revisores que anotó la ronda (`context_file` y `context_file_overrides` de sus step5-start).
 */
function curatedReading(prompt, lines) {
  const texto = String(prompt || '');
  if (!texto) return null;
  const contextFiles = new Set();
  for (const l of lines) {
    if (!l.includes('"step5-start"')) continue;
    try {
      const d = JSON.parse(l);
      if (typeof d.context_file === 'string') contextFiles.add(d.context_file);
      for (const v of Object.values(d.context_file_overrides || {})) if (typeof v === 'string') contextFiles.add(v);
    } catch { /* línea corrupta: ignorar */ }
  }
  for (const m of texto.matchAll(RE_PATH)) {
    const file = m[0].replace(/[.,;:]+$/, '');
    // una ruta de red (`\\host\…`, `//host/…`) no se mira: en Windows abriría una conexión al equipo que nombre el pedido
    if (/^[\\/]{2}/.test(file)) continue;
    if (!/\.prompt\.txt$/.test(file) && !contextFiles.has(file)) continue;
    try { if (fs.statSync(file).isFile()) return file; } catch { /* no existe: no cuenta */ }
  }
  return null;
}

/**
 * Dónde empieza la fase en el registro de la sesión: `{ idx, since, lastHour, markerUnreadable }`. Cuenta lo que está
 * después del último corte del registro (la ronda de revisores, `step5-start`, o una corrida nueva, `run-start`) y, si
 * la sesión tiene corrida, desde el comienzo de su paso abierto: lo más nuevo de los dos. Sin ninguno, la última hora:
 * `lastHour` dice que no hay corrida; `markerUnreadable`, que el marcador está pero no se pudo leer (también cuenta la
 * última hora, sin afirmar que no hay corrida).
 */
function phaseStart(lines, sessionId, now = Date.now()) {
  let idx = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].includes('"step5-start"') || lines[i].includes('"run-start"')) { idx = i + 1; break; }
  }
  let since = null;
  let markerUnreadable = false;
  try {
    const m = JSON.parse(fs.readFileSync(path.join(stateDirOf(os.homedir()), 'active', `${sessionId}.json`), 'utf8'));
    for (const t of Object.values((m && m.stepTimings) || {})) {
      if (!t || !t.startedAt || t.completedAt) continue;
      const x = Date.parse(t.startedAt);
      if (Number.isNaN(x)) { markerUnreadable = true; continue; }
      if (since === null || x > since) since = x;
    }
  } catch (e) {
    if (!e || e.code !== 'ENOENT') markerUnreadable = true;
  }
  if (since !== null || idx > 0) return { idx, since, lastHour: false, markerUnreadable };
  return { idx: 0, since: now - NO_RUN_WINDOW_MS, lastHour: !markerUnreadable, markerUnreadable };
}

/**
 * Escribe el registro de autoría (`review-roster.json`) en el run dir de la story.
 *
 * 🔴 Best-effort PERO con constancia de falla: si no se pudo escribir, queda un evento
 * `roster-write-failed` en el ledger. "Salió limpio sin dejar constancia" es la falla que el banco
 * de controles busca — un roster que no se escribió Y no dejó rastro se leería igual que uno que sí.
 * Nunca rompe el spawn (el freno real está en el portón, no acá).
 */
function escribirRoster({ logPath, repo, story, sessionId, transcriptPath }) {
  if (process.env.TYCON_REVIEW_ROSTER === '0') return;
  if (!repo || !story) return; // sin marker no hay run dir al que pertenecer
  let motivo = null;
  try {
    const roster = require('./lib/review-roster.js');
    const { resolveRunDir } = require('./pipeline.js');
    // Con la ruta de la story: si su número se repite en el repo, la carpeta lleva la clave. La
    // misma ruta sirve después para proyectar la corrida al repo de la story.
    const m = require('./lib/repo-attrib.js').readMarkerFile(sessionId);
    const storyPath = m && m.storyPath ? (path.isAbsolute(m.storyPath) ? m.storyPath : path.join(m.repoPath || repo, m.storyPath)) : null;
    // la carpeta de ESTA corrida: la del marcador de la sesión que lanzó al revisor (lib/run-dir.js)
    const runDir = resolveRunDir(repo, String(story), true, storyPath || undefined, { marker: m });
    if (!runDir) {
      const k = storyPath ? require('./lib/evidence-key.js').keyInfoOr(storyPath, String(story)) : null;
      motivo = k && k.error ? `run dir no resuelto: sin clave de la story (${String(k.error).slice(0, 160)})` : 'run dir no resuelto';
    } else {
      const { parseJsonl } = require('./lib/advisor-ledger.js');
      // la vuelta entera de la corrida: también lo que se lanzó en una sesión anterior (adoptada o relanzada)
      const lines = parseJsonl(crudasDeLaCorrida(sessionId, logPath).join('\n'));
      let headSha = null;
      try {
        headSha = require('child_process')
          .execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { windowsHide: true, encoding: 'utf8', timeout: 5000 })
          .trim() || null;
      } catch { /* repo sin commits todavía */ }
      // El sello del ÁRBOL que los revisores están mirando. `headSha` sólo dice sobre qué commit
      // se apoya: la implementación se commitea DESPUÉS de la revisión, así que por sí solo no
      // sirve para auditar qué se revisó (el commit base no coincide con el contenido de los
      // archivos que toca la story). Medido acá: ~130 ms por spawn en repos reales, y null
      // limpio cuando no se puede — nunca un sello inventado.
      // Con la vuelta congelada (historia 8.161), el sello es el de su lanzamiento: lo que leyeron los revisores. Sin
      // vuelta congelada (lanzada fuera de `pipeline.js advisors`), el de la carpeta, como antes.
      let treeSha = null;
      try {
        const ft = require('./lib/frozen-tree.js');
        // la vuelta de la ejecución entera: con la vuelta partida, la congeló la sesión vieja
        const v = ft.ultimaVueltaDelMarcador(require('./lib/state-dir.js').stateDir(require('os').homedir()), m, String(sessionId || '').replace(/[/\\]/g, '_'), 'revisores');
        const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
        const delRepo = v && (v.repos || []).find((r) => real(r.repo) === real(repo));
        if (delRepo) treeSha = delRepo.tree;
      } catch { treeSha = null; }
      if (!treeSha) treeSha = roster.treeShaDe(repo);
      roster.write(runDir, {
        lines,
        story: String(story),
        sessionId,
        headSha,
        treeSha,
        implementerModel: roster.implementerModel({ marker: m, transcriptPath }),
        // El salteo firmado del pase, si la ejecución ya lo tiene: un roster que nace después no lo pierde.
        adversarialSkip: (require('./lib/adversarial-skip.js').firmasDelSalteo(m)[0] || {}).firmado,
      });
      // Story en OTRO repo (las stories en un repo, el código en otro) → el portón de
      // CI del repo de la story exige esta constancia AHÍ. Se proyectan sólo roster y
      // findings; una copia que falla deja constancia en el ledger como cualquier otra falla.
      // Un fallo acá NO se disfraza de `roster-write-failed` (el roster SÍ se escribió): evento propio.
      let motivoProyeccion = null;
      try {
        const { projectRunToStoryRepo } = require('./pipeline.js');
        const pr = projectRunToStoryRepo(runDir, storyPath);
        if (pr.reason && pr.reason.startsWith('no se pudo')) motivoProyeccion = pr.reason;
      } catch (e) { motivoProyeccion = String(e.message || e).slice(0, 200); }
      if (motivoProyeccion) {
        try {
          fs.appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), event: 'roster-projection-failed', motivo: motivoProyeccion }) + '\n', 'utf8');
        } catch { /* el stderr es lo último que queda */ }
        process.stderr.write(`⚠️ tycon-pipeline: el registro de autoría no se pudo proyectar al repo de la story (${motivoProyeccion}).\n`);
      }
    }
  } catch (e) {
    motivo = (e && e.message) ? String(e.message).slice(0, 200) : 'error desconocido';
  }
  if (!motivo) return;
  try {
    fs.appendFileSync(
      logPath,
      JSON.stringify({ ts: new Date().toISOString(), event: 'roster-write-failed', motivo }) + '\n',
      'utf8',
    );
  } catch { /* si tampoco se puede escribir el ledger, el stderr es lo último que queda */ }
  process.stderr.write(
    `⚠️ tycon-pipeline: no se pudo escribir el registro de autoría (${motivo}).\n` +
    '   El portón de CI lo va a pedir al cerrar la story: revisá el run dir antes de commitear.\n',
  );
}

// Blanco declarado de una retrospectiva, leído del prompt del spawn. Formato que emite el propio
// aviso del freno: "Post-merge retrospective: repo <ruta absoluta>, merge <sha> …". Se acepta
// cualquier orden y se toleran comillas; si el prompt no lo dice, se devuelve null y el freno cae al
// comportamiento sin blanco declarado (nunca inventa un repo: un blanco inventado es peor que ninguno).
function retroTarget(prompt) {
  if (!prompt || typeof prompt !== 'string') return null;
  const mRepo = prompt.match(/\brepo[:=\s]+["'`]?((?:[A-Za-z]:[\\/]|[\\/])[^\s,;"'`)]+)/i);
  const mSha = prompt.match(/\bmerge[:=\s]+["'`]?([0-9a-f]{7,40})\b/i);
  const repo = mRepo ? mRepo[1].replace(/[.,;:]+$/, '') : null;
  return (repo || mSha) ? { repo, sha: mSha ? mSha[1] : null } : null;
}

/**
 * La constancia de un lanzamiento de revisor: la línea del registro de la sesión (la que lee `check-count`), el
 * registro de autoría y la foto de la vuelta cuando la ronda se completa, y la vuelta manual. La llaman este gancho (al
 * lanzar un agente) y el lanzador de revisores de Codex (`lib/codex-reviewers.js`, al terminar cada proceso), para
 * que los dos caminos dejen lo mismo. `o.extra` va a la línea del registro (el lanzador suma `launcher`, `exit` y
 * `report`). Nunca tira: un fallo de registro no rompe un lanzamiento.
 *
 * @param {{sessionId?: string, cwd?: string, advisor: string, model?: string|null, transcriptPath?: string|null,
 *          prompt?: string|null, extra?: object}} o
 * @returns {{sessionId: string, cwd: string, logPath: string, repo: string|null, story: string|null, ok: boolean,
 *            error?: string}} `ok: false` si la línea del registro no se pudo escribir
 */
/**
 * El nombre de la carpeta de la corrida del marcador de la sesión (`lib/run-dir.js`, sin crearla), o null sin marcador de
 * esa historia o sin carpeta. Nunca tira: sin la corrida, el renglón queda como antes.
 */
function runDeLaSesion(sessionId, story) {
  try {
    const m = require('./lib/repo-attrib.js').readMarkerFile(sessionId);
    if (!m || !story || String(m.storyId) !== String(story) || !m.repoPath) return null;
    const storyPath = m.storyPath ? (path.isAbsolute(m.storyPath) ? m.storyPath : path.join(m.repoPath, m.storyPath)) : undefined;
    const dir = require('./lib/run-dir.js').resolveRunDir(m.repoPath, String(m.storyId), false, storyPath, { marker: m });
    return dir ? path.basename(dir) : null;
  } catch (e) {
    // el renglón queda con `run: null` y el cruce cae a las sesiones de la corrida: se dice por qué
    process.stderr.write(`[on-advisor-run] no pude resolver la carpeta de la corrida de ${sessionId}: ${(e && e.message) || e}\n`);
    return null;
  }
}

/**
 * `{ paso }` del lanzamiento si la corrida de la sesión tiene modo de trabajo: «Revisar la historia» antes de cerrar ese
 * paso, «Revisores» después. Sin modo o sin marcador, `{}`. Un marcador que está y no se puede leer deja
 * `paso_no_medido` con el motivo: no saber el paso no es «sin modo». Nunca tira.
 */
function pasoDelModo(fileKey, advisor) {
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(stateDirOf(os.homedir()), 'active', `${fileKey}.json`), 'utf8')); } catch (e) {
    return e && e.code === 'ENOENT' ? {} : { paso_no_medido: `no pude leer el marcador (${(e && (e.code || e.message)) || e})` };
  }
  try {
    if (!m || !m.workMode) return {};
    const enValidacion = !(m.stepsCompleted || []).map(String).includes('validate-story');
    return { paso: enValidacion ? require('./lib/step-runners.js').stepOfAgent(advisor) : 'reviewers' };
  } catch (e) { return { paso_no_medido: String((e && e.message) || e).split('\n')[0] }; }
}

/**
 * Los renglones crudos del registro de revisores de la corrida: con la corrida adoptada o relanzada con otro id, también
 * los de sus sesiones anteriores, unidos por hora (lib/advisor-round.js `lineasDeLaEjecucion`, lo mismo que cuenta
 * check-count). Sin cadena, o si un registro de la cadena no se puede leer, el de la sesión tal cual, como siempre: el
 * gancho nunca rompe un lanzamiento. Sin el de la sesión, lanza su error, como `readFileSync`.
 */
// Un lanzamiento la pide hasta cinco veces (la foto, el cierre de la ronda, la vuelta manual, el registro de autoría, los
// críticos): se guarda la última respuesta y se reusa mientras el registro de la sesión no cambie de tamaño ni de hora.
// Lo que escribe el gancho mismo (el lanzamiento, un sello) cambia el registro, y ahí se vuelve a leer todo.
let ultimaLectura = null;
function crudasDeLaCorrida(sessionId, logPath) {
  const st = fs.statSync(logPath);
  const clave = `${sessionId}\0${logPath}\0${st.size}\0${st.mtimeMs}`;
  if (ultimaLectura && ultimaLectura.clave === clave) return ultimaLectura.lineas.slice();
  const propias = () => fs.readFileSync(logPath, 'utf8').split('\n');
  let lineas;
  let r = null;
  try {
    const marker = require('./lib/repo-attrib.js').readMarkerFile(sessionId);
    r = require('./lib/advisor-round.js').lineasDeLaEjecucion({ marker, sid: sessionId, dir: path.dirname(logPath) });
  } catch { r = null; }
  if (!r || r.sesiones.length < 2 || r.problemas.length) lineas = propias();
  else lineas = r.lineas.map((d) => JSON.stringify(d));
  ultimaLectura = { clave, lineas };
  return lineas.slice();
}

function recordLaunch(o) {
  const advisor = o.advisor;
  const model = o.model || null;
  const sessionId = sessionIdFileKey(o.sessionId);
  const cwd = o.cwd || process.cwd();
  const dir = path.join(stateDirOf(os.homedir()), 'advisor-runs');
  const logPath = path.join(dir, `${sessionId}.jsonl`);
  // REPO y STORY en cada línea. Sin esto el registro no puede contestar "¿corrieron los revisores
  // de la story X?". El dato está a mano — el marker de la sesión lo tiene, y si no
  // hay marker la raíz de git del cwd alcanza para el repo. Se estampa acá, en el momento del
  // spawn REAL, no en un comando que alguien tiene que acordarse de tipear.
  const { repo, story } = attribution(sessionId, cwd);
  // 🔴 EL BLANCO de una retrospectiva no es el repo de la sesión. `attribution()` contesta "¿en qué repo
  // está trabajando esta sesión?" — perfecto para los advisors, MENTIRA para el capturer: se lanza
  // POST-merge, muchas veces desde el workspace-root (que no es repo git → `repo: null`, en cerca de
  // la mitad de los spawns del capturer) o con el marker de una story de OTRO repo, que gana sobre el
  // cwd. Sobre ese dato, el freno de retrospectiva (retro-pending.js) empareja merge↔retro: con
  // `null` empareja cualquier cosa, y con el repo del marker empareja la equivocada.
  // El dato correcto ya viaja en el prompt del propio spawn (lo arma `launchHint`): a qué repo y a
  // qué merge apunta la retrospectiva. Se estampa aparte, sin tocar `repo`/`story` — de los que
  // dependen el roster de revisores y el snapshot de iteración.
  const retro = advisor === 'tycon-retrospective-capturer' ? retroTarget(o.prompt) : null;
  // la corrida, por el nombre de su carpeta (como la anota Codex): el cierre cruza sólo lo de su corrida, y una
  // ayudante que comparte el marcador escribe la misma. Sin marcador o sin carpeta, null
  const run = runDeLaSesion(sessionId, story);
  // Un revisor sin repo o sin historia no se ata a ninguna corrida: su propio renglón dice por qué, en vez de salir callado.
  // Va en el mismo renglón y no en uno aparte, para que el registro siga teniendo un renglón por lanzamiento
  const { esRevisor } = require('./lib/late-snapshot.js');
  const sinCorrida = esRevisor(advisor) && (!repo || !story)
    ? (!repo ? 'sin repo: no hay marcador ni repo git en la carpeta' : 'sin historia: la sesión no tiene una corrida abierta')
    : null;
  let lineError = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      logPath,
      JSON.stringify({
        ts: new Date().toISOString(), advisor, model, repo, story, run,
        ...(o.extra || {}),
        ...(retro && retro.repo ? { retro_repo: retro.repo } : {}),
        ...(retro && retro.sha ? { retro_sha: retro.sha } : {}),
        ...(sinCorrida ? { sin_corrida: sinCorrida } : {}),
        // la llamada que lo lanzó: el freno del tope corre a la vez que este gancho y no cuenta como «ya lanzado» el
        // renglón de su misma llamada (T-457)
        ...(typeof o.toolUseId === 'string' && o.toolUseId ? { tool_use_id: o.toolUseId } : {}),
      }) + '\n',
      'utf8',
    );
  } catch (e) {
    // best-effort — un fallo de log nunca debe romper el spawn del subagent; quien llama se entera por `ok: false`
    lineError = (e && e.message) || String(e);
  }

  // ── El lanzamiento en el registro de críticos reportados ──────────────────
  // Un revisor del set de la ronda abierta deja su renglón `launched`: sin él, el cierre no sabría que de este revisor
  // falta el reporte (lib/reported-criticals.js). `reviewers-run` anota el suyo al lanzar el proceso, y no pasa por acá.
  // El set sale de la marca `step5-start` de la ronda (sólo su posición y su `expected`, no su `iter`).
  // Un revisor de código lanzado fuera del set con la ronda abierta (el que se lanza a mano para confirmar un arreglo)
  // también: con la marca `outside_set`, su reporte se anota y lo que cierra cuenta. Sin él, su «cerrado» no contaba y
  // el cierre pedía una exención del dueño por un revisor que sí corrió. Un agente que no revisa código no está en la lista.
  if (!o.extra || o.extra.launcher !== 'pipeline') {
    try {
      const parsed = crudasDeLaCorrida(sessionId, logPath).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
      const idx = require('./lib/advisor-round.js').inicioDeLaRonda(parsed);
      const expected = idx >= 0 && Array.isArray(parsed[idx].expected) ? parsed[idx].expected : [];
      // los chequeadores de la historia (el validador, el de cobertura de criterios…) no cuentan fuera del set: se lanzan
      // también para otra historia en medio de la vuelta, y su reporte no es de ésta. La exploración tampoco. Se descartan
      // antes de cargar los paquetes
      const ronda = require('./lib/advisor-round.js');
      const fueraDelSet = idx >= 0 && !expected.includes(advisor) && !ronda.ADHOC.has(advisor) && !ronda.NO_REVISORES.has(advisor)
        && require('./pipeline.js').codeReviewerNames(repo || process.cwd()).includes(advisor);
      if (expected.includes(advisor) || fueraDelSet) {
        require('./lib/reported-criticals.js').recordLaunched({
          stateDir: stateDirOf(os.homedir()), sessionKey: sessionId, advisor, story, run, launcher: o.launcher || 'claude',
          toolUseId: o.toolUseId || null, outsideSet: fueraDelSet,
        });
      }
    } catch (e) {
      // sin el renglón, el cierre dice «no tiene registro» o «no pude leer»: nunca «no reportó nada». Queda dicho
      try { process.stderr.write(`on-advisor-run: no pude anotar el lanzamiento de ${advisor} en el registro de críticos (${(e && e.message) || e})\n`); } catch { /* nada */ }
    }
  }

  // ── El lanzamiento de un revisor de la corrida anota su hora ───────────────────────────────────────────────────────
  // El revisor que figura en el `expected` de alguna vuelta de la corrida (los `step5-start` desde el último `run-start`)
  // anota en el marcador `ultimoRevisorTs`: «Preparar» se repite sólo si alguno se lanzó después de su cierre
  // (lib/steps.js prepareCommitStale). Un agente que no está en ninguna vuelta (exploración, otra etapa) no la mueve.
  // El marcador lo escriben también marker.js y otros lanzamientos: si cambió entre leerlo y reemplazarlo se lee de nuevo,
  // para no pisar lo que anotaron. Sin la marca, «Preparar» decide como antes.
  try {
    if (esRevisor(advisor) && !sinCorrida) {
      const parsed = crudasDeLaCorrida(sessionId, logPath).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
      let desde = 0;
      parsed.forEach((d, i) => { if (d && d.event === 'run-start') desde = i + 1; });
      const deLaCorrida = parsed.slice(desde).some((d) => d && d.event === 'step5-start' && Array.isArray(d.expected) && d.expected.includes(advisor));
      const archivo = path.join(stateDirOf(os.homedir()), 'active', `${sessionId}.json`);
      for (let intento = 0; deLaCorrida && intento < 3; intento++) {
        const crudo = fs.readFileSync(archivo, 'utf8');
        const m = JSON.parse(crudo);
        const ahora = new Date().toISOString();
        if (String(m.storyId) !== String(story) || Date.parse(m.ultimoRevisorTs || '') >= Date.parse(ahora)) break;
        const tmp = `${archivo}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ ...m, ultimoRevisorTs: ahora }, null, 2) + '\n', 'utf8');
        if (fs.readFileSync(archivo, 'utf8') === crudo) { fs.renameSync(tmp, archivo); break; }
        fs.unlinkSync(tmp);
      }
    }
  } catch (e) {
    try { process.stderr.write(`on-advisor-run: no pude anotar el lanzamiento de ${advisor} para la corrida (${(e && e.message) || e})\n`); } catch { /* nada */ }
  }

  // ── La FOTO del estado auditado, tomada sola ──────────────────────────────
  // 🔴 `snapshot-iter N` tiene un único momento correcto: ronda de advisors terminada, ANTES del
  // primer fix. Depender de que el orquestador se acuerde falla con el mismo síntoma:
  // delta vacío en el re-loop y recuperación a mano con `--force-full-reloop` — el set completo de
  // advisors donde el delta real son dos archivos.
  // El dato para detectarlo vive en este mismo log.
  // Se dispara en el SPAWN del último advisor esperado: entre ese spawn y el primer fix no se toca
  // código, así que la foto sale del estado correcto. Kill-switch: TYCON_AUTO_SNAPSHOT=0.
  // 🔴 Dos cosas cuelgan del MISMO momento (ronda completa) pero tienen interruptores distintos y
  // a propósito: apagar la foto no puede apagar el registro de autoría, que es la evidencia que el
  // portón de CI exige para cerrar una story. Meterlos bajo el mismo `if` dejaría el control
  // sin cobertura con sólo poner TYCON_AUTO_SNAPSHOT=0 (que es exactamente lo que hace el banco de controles).
  try {
    const { rondaCompleta } = require('./lib/advisor-round.js');
    const r = rondaCompleta(crudasDeLaCorrida(sessionId, logPath));
    if (r.completa && !r.yaFotografiada && r.iter !== null) {
      // 🔴 El registro de autoría va PRIMERO, y en su propio try: es EVIDENCIA (el portón la
      // exige), la foto es una optimización. Al revés, un fallo del snapshot (marker.js con
      // exit ≠ 0) tragaría todo y el roster no se escribiría NI dejaría
      // constancia, que es justo la falla que esta pieza predica evitar.
      escribirRoster({ logPath, repo, story, sessionId, transcriptPath: o.transcriptPath });
      // cómo quedó la foto, para el sello: null (tomada, o apagada), 'rechazada' o 'de-fondo'
      let foto = null;
      if (process.env.TYCON_AUTO_SNAPSHOT !== '0') {
        const salida = tomarFoto(r.iter, sessionId);
        // Salida 2 es una DECISIÓN de snapshot-iter, ya anotada en gates.log: hay código posterior al último
        // revisor y no hay foto buena que conservar, así que el re-loop corre el set completo. Reintentarla en
        // cada spawn siguiente no la cambia, y el reintento que llegaba después del `start` de otra corrida
        // tomaba la foto sobre el marcador nuevo. Cualquier otra falla (sin marcador) se reintenta.
        if (salida === 2) foto = 'rechazada';
        else if (salida === FOTO_DE_FONDO) foto = 'de-fondo';
        else if (salida !== 0) throw new Error(`snapshot-iter salió con ${salida}`);
        // la que sigue de fondo no se avisa: queda en el sello, y mientras falte las vueltas se dicen «no medido»
        if (foto !== 'de-fondo') {
          process.stderr.write(foto
            ? `📸 tycon-pipeline: la foto de la iteración ${r.iter} no se tomó (hay código editado después del último revisor; ` +
              'el motivo quedó en gates.log). La próxima vuelta corre el set completo de revisores.\n'
            : `📸 tycon-pipeline: foto del estado auditado tomada sola (iteración ${r.iter}, ${r.esperados} advisors).\n` +
              '   Es el insumo del re-loop reducido. Si arreglás algo ahora, el delta de la próxima vuelta sale bien.\n');
        }
      }
      // El sello que impide repetir la ronda. Va DESPUÉS de las dos: si alguna falla, la ronda
      // queda sin sellar y el próximo spawn lo reintenta.
      fs.appendFileSync(
        logPath,
        JSON.stringify({ ts: new Date().toISOString(), event: 'auto-snapshot', iter: r.iter, story: story || null, ...(foto ? { foto } : {}) }) + '\n',
        'utf8',
      );
    } else if (r.completa && r.yaFotografiada && !ADHOC.has(advisor)) {
      // 🔴 Un revisor llamado DESPUÉS del sello (el de la prueba en vivo, o una vuelta manual) también entra
      // al registro de autoría: sin eso, `write-findings` lo rechaza como firmante y su hallazgo termina firmado como
      // «orquestador». La escritura mezcla con el registro anterior.
      escribirRoster({ logPath, repo, story, sessionId, transcriptPath: o.transcriptPath });
    }
  } catch { /* fail-open: nada de esto puede romper un spawn — el freno real vive en el portón */ }

  // ── Las VUELTAS MANUALES también cuentan ──
  // Después del sello de la ronda formal, los revisores que se vuelven a llamar «a mano» (dos o tres
  // puntuales tras el pase adversarial, hasta que confirman limpio) no completan ninguna ronda y no
  // dejarían rastro (con cinco vueltas reales, la métrica daría dos). Cada vuelta manual
  // sella `manual-iter` en el ledger y escribe su `advisors-iter` en gates.log con iter `<N>.<k>`,
  // que el capturador cuenta como un iter distinto sin cambiar su fórmula. Sin foto: la foto es
  // del re-loop formal. Kill-switch compartido con la foto: TYCON_AUTO_SNAPSHOT=0 apaga las dos.
  if (process.env.TYCON_AUTO_SNAPSHOT !== '0') {
    try {
      const { vueltaManual } = require('./lib/advisor-round.js');
      const v = vueltaManual(crudasDeLaCorrida(sessionId, logPath));
      if (v.abre) {
        // sin `advisor`: en el ledger «línea con advisor» ES un spawn para summarize/cost-report/contarRondas
        fs.appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), event: 'manual-iter', iter: v.iter, abierta_por: advisor, story: story || null }) + '\n', 'utf8');
        fs.appendFileSync(
          path.join(path.dirname(dir), 'gates.log'),
          JSON.stringify({ ts: new Date().toISOString(), sessionId, name: 'advisors-iter', storyId: story || null, iter: v.iter, manual: true, repoPath: repo || null, advisor }) + '\n',
          'utf8',
        );
      }
    } catch { /* fail-open: un fallo de conteo no puede romper un spawn */ }
  }

  return { sessionId, cwd, logPath, repo, story, ok: !lineError, ...(lineError ? { error: lineError } : {}) };
}

// cuánto espera el gancho a la foto, y la salida que dice que siguió de fondo (marker.js no la usa)
const FOTO_ESPERA_MS = 10000;
const FOTO_DE_FONDO = 124;
/**
 * Toma la foto de la vuelta (`marker.js snapshot-iter N`) y devuelve su salida, o FOTO_DE_FONDO si a los 10 segundos no
 * terminó. Volver a comprobar la copia congelada de cada repo tarda varios segundos por repo grande en una máquina
 * cargada, y cortarla dejaba la vuelta sin foto. La foto corre en un proceso aparte, que no muere con el gancho ni con
 * quien la espera: pasado el tope, el lanzamiento sigue y ella termina sola.
 */
function tomarFoto(iter, sessionId) {
  const esperar = `const p = require('child_process').spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', () => process.exit(1)); p.on('exit', (s) => process.exit(s === null ? 1 : s));
    setTimeout(() => process.exit(${FOTO_DE_FONDO}), ${FOTO_ESPERA_MS});`;
  return require('child_process').spawnSync(process.execPath, ['-e', esperar, path.join(__dirname, 'marker.js'), 'snapshot-iter', String(iter)], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  }).status;
}

/**
 * El aviso de un revisor del catálogo lanzado por fuera de `pipeline.js advisors`: con la corrida abierta y sin la ronda
 * pedida en ella (ningún `step5-start` desde el último `run-start`), el lanzamiento no entra al conteo de revisores, y
 * hasta ahora se anotaba callado (lo decía `check-count`, con el lanzamiento ya gastado). Sale una vez por corrida: el
 * renglón `outside-round-notice` del registro la marca, sin el campo `advisor` (en el registro, un renglón con `advisor`
 * es un lanzamiento). Avisa y no frena; al tope de vueltas, lo niega on-advisor-cap.js. Null si no aplica o si no se pudo
 * mirar: un fallo propio no rompe el lanzamiento.
 */
function avisoFueraDeRonda({ logPath, repo, story, advisor, sessionId }) {
  try {
    if (!repo || !story) return null;
    const ronda = require('./lib/advisor-round.js');
    if (ronda.ADHOC.has(advisor) || ronda.NO_REVISORES.has(advisor)) return null;
    if (!require('./pipeline.js').codeReviewerNames(repo).includes(advisor)) return null;
    const lineas = crudasDeLaCorrida(sessionIdFileKey(sessionId), logPath).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
    let desde = 0;
    let corte = 'inicio';
    lineas.forEach((d, i) => { if (d && d.event === 'run-start') { desde = i + 1; corte = String(d.ts || i); } });
    if (lineas.slice(desde).some((d) => d && (d.event === 'step5-start' || d.event === 'outside-round-notice'))) return null;
    // la ronda que pidió una sesión anterior de la corrida (adoptada o relanzada) cuenta: check-count lee la cadena entera
    const m = require('./lib/repo-attrib.js').readMarkerFile(sessionIdFileKey(sessionId));
    // una vez por corrida, también con revisores lanzados a la vez: el primero que crea la marca avisa (crear con `wx` es
    // atómico; leer el registro y después escribirlo no lo es)
    const marca = `${logPath}.fuera-de-ronda.${require('crypto').createHash('sha1').update(corte).digest('hex').slice(0, 12)}`;
    try { fs.writeFileSync(marca, `${new Date().toISOString()}\n`, { flag: 'wx' }); } catch (e) { if (e && e.code === 'EEXIST') return null; throw e; }
    // las marcas de corridas anteriores de la sesión ya no sirven, y las de cualquier sesión de hace más de una semana
    // tampoco (su corrida ya cerró): no se acumulan
    const semana = Date.now() - 7 * 24 * 3600 * 1000;
    for (const f of fs.readdirSync(path.dirname(logPath))) {
      if (!f.includes('.fuera-de-ronda.')) continue;
      const abs = path.join(path.dirname(logPath), f);
      if (abs === marca) continue;
      let vieja = false;
      try { vieja = fs.statSync(abs).mtimeMs < semana; } catch { continue; }
      if (f.startsWith(`${path.basename(logPath)}.fuera-de-ronda.`) || vieja) {
        try { fs.unlinkSync(abs); } catch { /* otra la borró */ }
      }
    }
    fs.appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), event: 'outside-round-notice', revisor: advisor, story }) + '\n', 'utf8');
    // `advisors` pide la ruta de la historia, no su número
    const ruta = m && typeof m.storyPath === 'string' && m.storyPath ? (path.isAbsolute(m.storyPath) ? m.storyPath : path.join(repo, m.storyPath)) : '<ruta de la historia>';
    return `⚠️ \`${advisor}\` se lanzó por fuera de \`pipeline.js advisors\`: la corrida de la historia ${story} no tiene la ronda ` +
      'pedida, así que este lanzamiento no va a contar para el conteo de revisores. Pedí el set con ' +
      `\`pipeline.js advisors --repo ${repo} --story ${ruta} --files <los archivos del cambio>\` y lanzá los que devuelve. ` +
      '(Este aviso sale una vez por corrida.)';
  } catch { return null; }
}

/**
 * ¿Se niega este lanzamiento por el tope de vueltas? El mensaje (el cartel del tope) o null. Se niega un revisor del set
 * (el núcleo y los paquetes; no el validador, ni los chequeadores de otras etapas, ni la exploración libre) cuando la
 * corrida de la sesión ya llegó al tope y el revisor no es de la vuelta abierta, o ya se lanzó en ella. Una vuelta extra
 * que firmó el dueño la deja pasar el mismo cartel del tope. Un fallo propio deja pasar: el gancho no rompe un
 * lanzamiento por un error suyo.
 */
function frenoDelTope({ sessionId, advisor, anotar = true, toolUseId = null }) {
  try {
    const { esRevisor } = require('./lib/late-snapshot.js');
    if (!esRevisor(advisor)) return null;
    const key = sessionIdFileKey(sessionId);
    const m = require('./lib/repo-attrib.js').readMarkerFile(key);
    if (!m || typeof m.storyPath !== 'string' || !m.storyPath || !m.repoPath) return null;
    const ctx = require('./lib/pipeline-advisor-context.js');
    if (!ctx.revisoresDelCatalogo().has(advisor)) return null;
    const { resolveRunDir } = require('./lib/pipeline-shared.js');
    const rr = require('./lib/review-rounds.js');
    const rt = require('./lib/rethink.js');
    const stateDir = stateDirOf(os.homedir());
    const repo = path.resolve(m.repoPath);
    const storyAbs = path.isAbsolute(m.storyPath) ? m.storyPath : path.join(repo, m.storyPath);
    const storyId = String(m.storyId || '');
    const runDir = storyId ? resolveRunDir(repo, storyId, false, storyAbs, { marker: m }) : null;
    // las vueltas: las fotos del marcador o las servidas de la corrida (served.json y su copia de fuera del repo), la
    // mayor. Las fotos llevan el número que declaró quien pidió el set: pedidas sin --iter caen todas en la misma.
    const servida = rt.readServed(runDir);
    const espejo = rt.readServedMirror({ stateDir, runDir });
    const n = Math.max(rr.vueltas(m), servida.ok ? servida.last : 0, espejo.ok ? espejo.last : 0);
    if (n < rr.tope({ repo, marker: m }).value) return null;
    // la vuelta abierta: un revisor de su set que todavía no se lanzó en ella es de esa vuelta, no de una más
    let parsed = [];
    try {
      // de toda la ejecución: después de adopt-session, la vuelta abierta pudo arrancar en la sesión de antes (T-1779)
      parsed = require('./lib/advisor-round.js').lineasDeLaEjecucion({ marker: m, sid: key, dir: path.join(stateDir, 'advisor-runs') }).lineas;
    } catch { parsed = []; }
    const idx = require('./lib/advisor-round.js').inicioDeLaRonda(parsed);
    // Claude Code corre este freno y el anotador de lanzamientos a la vez: si el anotador escribió primero, el renglón de
    // esta misma llamada no es un lanzamiento anterior (T-457). Sin id de llamada se cuenta como siempre
    const mismaLlamada = (d) => typeof toolUseId === 'string' && toolUseId && d.tool_use_id === toolUseId;
    if (idx >= 0 && Array.isArray(parsed[idx].expected) && parsed[idx].expected.includes(advisor)
      && !parsed.slice(idx + 1).some((d) => d && d.advisor === advisor && !mismaLlamada(d))) return null;
    const r = ctx.topeDeVueltas({ args: {}, iter: n + 1, rr, marcador: m, runDir, repoAbs: repo, storyId, storyPath: storyAbs, sesion: key });
    // al tope sin nada abierto tampoco hay otra vuelta: lanzarlo a mano sería una
    const cartel = r && typeof r === 'object' ? r.sinAbiertos : r;
    if (!cartel) return null;
    fs.mkdirSync(stateDir, { recursive: true });
    if (anotar) fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), sessionId: key, name: 'review-cap-launch-denied', story: storyId || null, iter: n + 1, advisor })}\n`);
    return `🛑 No lanzo ${advisor}: la corrida ya hizo ${n} vueltas de revisores y no es de la vuelta abierta. Lanzarlo a mano sería una vuelta más.\nSalida: pedí la vuelta por el guion (pipeline.js smart-reloop): te dice si hace falta y, pasado el tope, quién la firma.\n${cartel}`;
  } catch { return null; }
}

function main() {
  let event;
  try {
    const stdin = fs.readFileSync(0, 'utf8');
    event = stdin ? JSON.parse(stdin) : null;
  } catch {
    return;
  }
  // El spawn de subagents se llama `Agent` (VSCode/Agent-SDK) o `Task` (CLI). Aceptar ambos:
  // si solo escuchara 'Task', en el entorno de TYCON (VSCode) el hook nunca dispararía y
  // check-count caería al --ran self-reportado.
  // Codex (sonda con payload real): el spawn es la tool `collaborationspawn_agent` y el nombre
  // del agente viaja en tool_input.task_name (Codex lo underscorea: "tycon_plugin_security_basics").
  // El evento SubagentStart NO sirve acá: su payload trae solo agent_id + agent_type="default", sin
  // el nombre — por eso este hook se registra en Codex como PreToolUse + matcher
  // collaborationspawn_agent, no como SubagentStart.
  if (!event || !TOOLS.has(event.tool_name)) return;

  // Codex (payload completo): la IDENTIDAD del agent viaja en
  // tool_input.agent_type (el nombre EXACTO del TOML, con guiones); task_name es una etiqueta
  // LIBRE que elige el orquestador (puede no coincidir con el agente real) —
  // como ground truth de check-count es falsificable. agent_type gana; task_name queda de
  // fallback (underscoreado → se normaliza) para payloads sin agent_type.
  const ti = event.tool_input || {};
  const advisor = advisorDelEvento(event);
  if (!advisor) return;
  const model = (event.tool_input && event.tool_input.model) || null;

  // ── Después del lanzamiento: el agente que le tocó a la salida ────────────
  // La herramienta devuelve el identificador del agente (`tool_response.agentId`). Se ata a la salida del mismo
  // `tool_use_id` (`launch-agent`): si esa salida muere al arrancar y se relanza, el reporte del relanzado va a la suya.
  // Nada más corre en este evento: la salida ya quedó anotada antes.
  if (event.hook_event_name === 'PostToolUse') {
    const resp = event.tool_response;
    const agentId = resp && typeof resp === 'object' && typeof resp.agentId === 'string' && resp.agentId ? resp.agentId : null;
    if (!agentId || typeof event.tool_use_id !== 'string') return;
    try {
      require('./lib/reported-criticals.js').recordLaunchAgent({
        stateDir: stateDirOf(os.homedir()), sessionKey: sessionIdFileKey(event.session_id), advisor, agentId, toolUseId: event.tool_use_id,
      });
    } catch (e) {
      // sin el renglón, esa salida empareja como antes (la más vieja sin reporte): se dice
      try { process.stderr.write(`on-advisor-run: no pude atar ${advisor} a su agente en el registro de críticos (${(e && e.message) || e})\n`); } catch { /* nada */ }
    }
    return;
  }

  // ── El tope de vueltas también vale a mano ──
  // Al tope, un revisor del set que no es de la vuelta abierta (o que ya se lanzó en ella) lo niega on-advisor-cap.js:
  // si no, lanzarlo con la herramienta de agentes sacaba una vuelta más sin pasar por el guion y sin foto. Acá no se
  // anota: con el freno, no corre; sin él (perfil mínimo), corre pero no cuenta como revisado.
  if (frenoDelTope({ sessionId: event.session_id, advisor, anotar: false, toolUseId: typeof event.tool_use_id === 'string' ? event.tool_use_id : null })) return { negado: true };

  // el registro de antes de este lanzamiento: dice si el pedido trae su lectura curada (y entonces no explora)
  const fileKey = sessionIdFileKey(event.session_id);
  let prevLines = [];
  let logUnreadable = false;
  try {
    // de toda la ejecución: después de adopt-session, el contexto de la ronda lo anotó la sesión de antes (T-1779). Sin log
    // todavía es lo normal; otro error queda anotado: sin el registro, el archivo de contexto de la ronda no se reconoce
    let marcador = null;
    try { marcador = require('./lib/repo-attrib.js').readMarkerFile(fileKey); } catch (_) { marcador = null; }
    const ej = require('./lib/advisor-round.js').lineasDeLaEjecucion({ marker: marcador, sid: fileKey, dir: path.join(stateDirOf(os.homedir()), 'advisor-runs') });
    if (ej.problemas.length) logUnreadable = true;
    prevLines = ej.lineas.map((d) => JSON.stringify(d));
  } catch (_) {
    logUnreadable = true;
  }
  const curated = ADHOC.has(advisor) ? curatedReading(ti.prompt, prevLines) : null;
  const dice = primerRenglon(ti.prompt);
  const base = curated ? { curated: true } : (logUnreadable && ADHOC.has(advisor) ? { curated_check: 'log-unreadable' } : {});
  // el esfuerzo que pidió el lanzamiento (`effort`, o null) y, en una corrida con modo de trabajo, su paso: el
  // renglón del pedido cruza lo que dio el pipeline con lo que se lanzó de verdad. Sólo un esfuerzo conocido se anota:
  // el renglón del pedido lo copia, y un texto cualquiera (saltos de línea, markdown) no puede llegar ahí
  const esfuerzo = typeof ti.effort === 'string' && ESFUERZOS.has(ti.effort) ? ti.effort : null;
  const extra = { ...base, ...dice, esfuerzo, ...(esfuerzo == null && typeof ti.effort === 'string' && ti.effort ? { esfuerzo_desconocido: true } : {}), ...pasoDelModo(fileKey, advisor) };

  const launched = recordLaunch({ sessionId: event.session_id, cwd: event.cwd, advisor, model, transcriptPath: event.transcript_path, prompt: ti.prompt, extra,
    toolUseId: typeof event.tool_use_id === 'string' ? event.tool_use_id : null,
    launcher: event.tool_name === 'collaborationspawn_agent' ? 'codex-agent' : 'claude' });
  const { cwd, logPath } = launched;
  // el revisor lanzado por fuera de la ronda: se le dice a la persona y al agente (que es quien lo lanzó). Una sola
  // salida por lanzamiento, con lo que haya para decir: dos objetos en la salida no se leen
  const fuera = avisoFueraDeRonda({ logPath, repo: launched.repo, story: launched.story, advisor, sessionId: event.session_id });
  const emitir = (persona) => {
    const partes = [fuera, persona].filter(Boolean);
    if (!partes.length) return;
    const salida = { systemMessage: partes.join('\n') };
    if (fuera) salida.hookSpecificOutput = { hookEventName: 'PreToolUse', additionalContext: fuera };
    try { process.stdout.write(JSON.stringify(salida)); } catch { /* nunca romper el spawn */ }
  };
  if (process.env.TYCON_SPAWN_GOVERNANCE === '0') { emitir(null); return; }

  // ── El techo de la organización ───────────────────────────────────────────
  // En Claude el techo lo cumple el modelo que da el pipeline; si un lanzamiento lo pasa (con `model:` o, sin él, el
  // `model:` de su `.md` instalado), se AVISA: no se frena ni se cambia el pedido. Vale para cualquier agente (revisor
  // o ad hoc), por eso va antes del corte por tipo. En Codex no: el modelo ya se recortó al desplegar, y
  // `tool_input.model` no viene (leer el `.md` daría un aviso falso). La configuración, por el mismo lector que el
  // pipeline (orgModels → readOrgModels), nunca por cuenta propia.
  let org = null;
  let notaTecho = null;
  if (event.tool_name !== 'collaborationspawn_agent') {
    try {
      org = require('./pipeline.js').orgModels();
      // la configuración no se pudo leer: el techo no se controla en este lanzamiento, y se dice (no es «sin techo»)
      if (org && org.problem) notaTecho = `${org.problem}; el techo de la organización no se controla en este lanzamiento`;
      if (org && org.declared) {
        const M = require('./lib/models.js');
        const techo = M.ceilingOf(org.data);
        const usa = model || M.frontmatterModel(advisor);
        if (techo && M.isModel(usa) && M.rank(usa) > M.rank(techo)) notaTecho = `este lanzamiento usa ${usa}, por encima del techo de la organización (${techo})`;
      }
    } catch { org = null; }
  }

  // lo que mandó abrir otro (un paso, una skill, una guía, la persona) no es un agente propio: ni suma ni se avisa
  if (!ADHOC.has(advisor) || curated || dice.lo_pide) {
    emitir(notaTecho ? `[tycon-pipeline] lanzamiento \`${advisor}\`: ${notaTecho}` : null);
    return;
  }

  const notes = [];
  if (notaTecho) notes.push(notaTecho);

  // ── Aviso (a) — hay índice de código local ────────────────────────────────
  // Una vez por sesión (T-553): repetido en cada lanzamiento era ruido. Lo dice el primero que crea la marca al lado
  // del registro de la sesión (crear con `wx` es atómico, también con agentes lanzados a la vez); las marcas de más de
  // una semana se barren, como las de «fuera de ronda».
  let hasCodegraph = false;
  try { hasCodegraph = fs.existsSync(path.join(cwd, '.codegraph')); } catch {}
  if (hasCodegraph) hasCodegraph = primeraVezEnLaSesion(logPath, 'codegraph-notice');

  // ── Aviso (b) — cuántos ad-hoc van en esta fase ───────────────────────────
  // La fase la dice phaseStart: el paso abierto de la corrida o la ronda de revisores, lo más nuevo; sin ninguno,
  // la última hora. Los lanzamientos con su lectura curada no cuentan: no exploran. Una línea sin fecha cuenta si está
  // después del corte del registro (su lugar ya la ubica en la fase); sin corte no se puede ubicar, y el aviso la nombra.
  let adhocEnFase = 0;
  let lastHour = false;
  let markerUnreadable = false;
  let undated = 0;
  try {
    const lines = fs.readFileSync(logPath, 'utf8').split('\n');
    const phase = phaseStart(lines, fileKey);
    lastHour = phase.lastHour;
    markerUnreadable = phase.markerUnreadable;
    for (let i = phase.idx; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      try {
        const d = JSON.parse(lines[i]);
        if (!d.advisor || !ADHOC.has(d.advisor) || d.curated || d.lo_pide) continue;
        const t = Date.parse(d.ts);
        if (Number.isNaN(t)) {
          if (phase.idx > 0) adhocEnFase++;
          else undated++;
          continue;
        }
        if (phase.since !== null && t < phase.since) continue;
        adhocEnFase++;
      } catch { /* línea corrupta: ignorar */ }
    }
  } catch { /* sin log todavía */ }

  const umbral = Number.parseInt(process.env.TYCON_ADHOC_SPAWN_WARN ?? '5', 10);
  const pasoUmbral = umbral > 0 && adhocEnFase >= umbral;

  if (hasCodegraph) {
    notes.push(
      'este repo tiene índice de código local (.codegraph/): si este agente sale a BUSCAR ' +
      'dónde está algo, codegraph_search/codegraph_context contesta lo mismo por ~0 tokens',
    );
  }
  if (pasoUmbral) {
    const donde = lastHour ? 'en la última hora (sin corrida abierta)'
      : markerUnreadable ? 'en esta fase (no pude leer el marcador de la corrida: cuento desde el último corte o la última hora)'
        : 'en esta fase';
    notes.push(
      `van ${adhocEnFase} agentes de exploración libre ${donde} (umbral ${umbral})` +
      (undated ? `; ${undated} sin fecha en el registro, no contados` : '') +
      ' — cada uno cuesta ~60-100K tokens antes de leer nada',
    );
  }
  if (!model && (hasCodegraph || pasoUmbral)) {
    // con la configuración de la organización, el modelo de los ayudantes
    let barato = 'uno barato';
    if (org && org.declared) {
      try {
        const h = require('./lib/models.js').resolveHelpers({ org: org.data });
        barato = `\`${h.model}\` (${h.origin === 'default' ? 'valor de hoy' : 'configuración de la organización'})`;
      } catch { /* queda `uno barato` */ }
    }
    notes.push(`este spawn no declara \`model:\` — para buscar/explorar alcanza ${barato}`);
  }

  emitir(notes.length ? `[tycon-pipeline] spawn ad-hoc \`${advisor}\`: ${notes.join(' · ')}` : null);
}

/**
 * Si este aviso todavía no salió en la sesión del registro `logPath`: true la primera vez (y deja la marca), false
 * después. Si la marca no se puede escribir por otra cosa, avisa igual: de más, nunca de menos.
 */
function primeraVezEnLaSesion(logPath, nombre) {
  const marca = `${logPath}.${nombre}`;
  try { fs.mkdirSync(path.dirname(logPath), { recursive: true }); } catch { /* lo dice el writeFileSync */ }
  try { fs.writeFileSync(marca, `${new Date().toISOString()}\n`, { flag: 'wx' }); } catch (e) { return !(e && e.code === 'EEXIST'); }
  const semana = Date.now() - 7 * 24 * 3600 * 1000;
  try {
    for (const f of fs.readdirSync(path.dirname(logPath))) {
      if (!f.endsWith(`.${nombre}`)) continue;
      const abs = path.join(path.dirname(logPath), f);
      try { if (abs !== marca && fs.statSync(abs).mtimeMs < semana) fs.unlinkSync(abs); } catch { /* otra la borró */ }
    }
  } catch { /* sin barrer, sigue */ }
  return true;
}

// Las herramientas que lanzan un subagente, y el nombre del agente que lanza: en Claude Code `subagent_type`; en Codex
// la IDENTIDAD viaja en tool_input.agent_type (el nombre EXACTO del TOML, con guiones), y task_name es una etiqueta libre
// que elige el orquestador: queda de respaldo (underscoreado → se normaliza) para pedidos sin agent_type.
const TOOLS = new Set(['Task', 'Agent', 'collaborationspawn_agent']);
function advisorDelEvento(event) {
  if (!event || !TOOLS.has(event.tool_name)) return null;
  const ti = event.tool_input || {};
  const rawName = ti.subagent_type || (event.tool_name === 'collaborationspawn_agent' && ti.agent_type) || ti.task_name;
  if (!rawName || typeof rawName !== 'string') return null;
  return event.tool_name === 'collaborationspawn_agent' && !ti.agent_type ? rawName.replace(/_/g, '-') : rawName;
}

module.exports = { recordLaunch, curatedReading, primerRenglon, phaseStart, frenoDelTope, advisorDelEvento, TOOLS };

if (require.main === module) {
  try { main(); } catch { /* fail-safe */ }
  process.exit(0);
}
