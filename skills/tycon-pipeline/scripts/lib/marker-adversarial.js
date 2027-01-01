/**
 * marker-adversarial.js — una parte de marker.js: el despachador la carga para sus subcomandos.
 *
 * Responsabilidad: el pase adversarial: lanzarlo, congelarlo, anotar su resultado o su salteo y promover sus pruebas.
 *
 * El código viene de marker.js tal cual, salvo tres reescrituras mecánicas: el estado que cambia mientras corre se lee de
 * `estado` (en marker-shared.js), la carpeta y la ruta de marker.js son `SCRIPTS_DIR` y `MARKER_JS`, y los `require`
 * locales van relativos a esta carpeta.
 */
const {
  SCRIPTS_DIR, STATE_DIR, anotarSalteoEnElRegistro, appendLog,
  carpetaDeLaCorrida, estado, fs, nn, nowIso, paseAtendido, path, posixRelative,
  quitarSalteoDelRegistro, readMarker, resolveStoryPath, sellosDe,
  veredictoPaseAdversarial, writeMarker,
} = require('./marker-shared.js');
const { homeCommand, pipelineRel } = require('./home-command.js');
const { isInside, slashPath, gitOut, gitOrThrow } = require('./path-resolver.js');

/** Dónde corre la corrida, como en los demás renglones de `gates.log` que lee el texto del pedido; sin corrida, nada. */
function dondeCorre(marker) {
  if (!marker || !marker.repoPath) return {};
  return { repo: marker.repoPath, rama: require('./run-mode.js').branchOf(marker.repoPath), tanda: marker.batch == null ? null : String(marker.batch) };
}

// Estado estructurado del pase adversarial
// cuando se lanza TEMPRANO (al cierre de «Correr las pruebas», en paralelo con los revisores).
//
// marker.adversarial = { launchedAtStep, runId, sessionId, launchedAt }
//
// El sessionId es la clave de la DETECCIÓN DE ORFANDAD: el resume de un Workflow es
// same-session-only (memoria del equipo: un runId de otra sesión no se puede joinear
// ni resumir — re-corre todo). El paso «Pase adversarial» (join) compara adversarial.sessionId con la
// sesión actual: igual → join pasivo (esperar la notificación); distinto → el workflow
// quedó huérfano de una sesión muerta, se anuncia y se RELANZA (este comando permite el
// overwrite cross-session exactamente para eso). Sin este campo, la sesión nueva no
// puede distinguir "está corriendo acá" de "murió con la sesión anterior" — y el join
// colgaría esperando algo que jamás llega.
//
// Guard anti-doble-lanzamiento: re-llamar DESDE LA MISMA SESIÓN es un bug del
// orquestador (el pase corre UNA vez por ejecución) → exit 2. El campo NO se borra al
// completar el pase (deepReviewDone=true) — queda como evidencia de auditoría.
/**
 * Sella y congela los repos de la corrida para el pase adversarial (lib/frozen-tree.js). Sin sello o sin copia, el
 * comando frena: el pase no lee la carpeta viva.
 */
function congelarPase(marker, etiqueta, quien) {
  require('./marker-complete-step.js').accionesExtra(marker, 'adversarial-pass', 'before', 'pendientes', quien);
  const ft = require('./frozen-tree.js');
  // el pase mira también el código de los repos hermanos: se sellan con los de la vuelta
  const rutas = ft.reposDelPase({ story: resolveStoryPath(marker.storyPath, marker) || marker.storyPath, repo: marker.repoPath });
  for (const a of rutas.avisos || []) console.error(`⚠ ${a}`);
  // los controles del commit, en seco y antes de sellar (lib/commit-checks-first.js): si frenan, el pase no se lanza
  const antes = rutas.error || !rutas.repos.length ? { ok: true } : require('./commit-checks-first.js').antesDeRevisar({
    repos: rutas.repos, stateDir: STATE_DIR, sid: estado.SID, quien: 'el pase adversarial', story: resolveStoryPath(marker.storyPath, marker) || marker.storyPath || null,
  });
  if (antes.error) {
    appendLog('gates.log', { name: 'commit-checks-first', status: 'blocked', quien, motivo: antes.error.slice(0, 600) });
    console.error(`marker.js ${quien} BLOQUEADO — ${antes.error}. No se anotó nada.`);
    process.exit(2);
  }
  const congelada = rutas.error ? rutas
    : rutas.repos.length ? ft.sealAndFreeze({ stateDir: STATE_DIR, sid: estado.SID, etiqueta, repos: rutas.repos, tipo: 'pase', story: marker.storyId || null })
      : { repos: [] };
  if (congelada.error) {
    appendLog('gates.log', { name: 'frozen-copy', status: 'blocked', quien, motivo: congelada.error });
    console.error(`marker.js ${quien} BLOQUEADO — ${congelada.error}. El pase no lee la carpeta viva: no se anotó nada.`);
    process.exit(2);
  }
  return congelada;
}

// `freeze-adversarial`: congela lo que va a mirar el pase ANTES de lanzarlo, para pasarle sus sellos (y sus copias) en
// los args. `mark-adversarial-launched` usa estos mismos sellos; el resultado del pase los tiene que devolver.
// Con `--adhoc`, los args del pase de un camino corto (`argsDelPaseDelCarril`).
function cmdFreezeAdversarial() {
  const marker = readMarker();
  if (process.argv.includes('--adhoc')) { argsDelPaseDelCarril(marker); return; }
  if (!marker) {
    console.error('marker.js freeze-adversarial: no hay marker activo para esta sesión (en un camino corto: freeze-adversarial --adhoc)');
    process.exit(1);
  }
  const congelada = congelarPase(marker, `pase-${Date.now()}`, 'freeze-adversarial');
  const { sellos, copias } = sellosDe(congelada);
  if (Object.keys(sellos).length) marker.adversarialFrozen = { sellos, copias, at: nowIso() };
  marker.lastTouch = nowIso();
  writeMarker(marker);
  // un pase nuevo arranca con las carpetas de sus lentes limpias; con uno lanzado y todavía sin resultado no se tocan:
  // pueden ser las de sus cazadores, que siguen corriendo
  const apartado = require('./adversarial-verdict.js').apartarAlCongelar(marker, carpetaDeLaCorrida(marker));
  if (apartado.enVuelo) {
    console.error('⚠️  marker.js freeze-adversarial: hay un pase lanzado sin resultado: no aparté las pruebas de sus lentes. Si ese pase murió, '
      + 'las de su carpeta step-05b-probes son viejas: un cazador nuevo que no pueda escribir su constancia ahí queda sin medir.');
  } else {
    avisarApartadas(apartado, 'freeze-adversarial');
  }
  // cada repo con su sello y la base de su rama principal (historia 8.330): con ellos el paso arma la lista del pase. Un
  // repo sin base sale igual, con el motivo: si tiene código en el diff, el paso no lanza el pase
  const ft = require('./frozen-tree.js');
  const repos = Object.keys(sellos).map((repo) => ({ repo, sello: sellos[repo], copia: copias[repo], ...ft.baseDelPase(repo) }));
  process.stdout.write(JSON.stringify({ sellos, copias, repos, laboratorio: rutaDelLaboratorio() }, null, 2) + '\n');
}

// Lo que apartó `apartarPruebas` (lib/adversarial-verdict.js), en una línea; nada si no apartó nada.
function avisarApartadas(r, quien) {
  if (r.apartadas.length) console.error(`ℹ️  marker.js ${quien}: aparté las pruebas viejas (${r.apartadas.join(', ')}) en ${r.destino}: cada lente arranca en una carpeta limpia.`);
  if (r.falla) console.error(`⚠️  marker.js ${quien}: ${r.falla}. Las pruebas viejas que quedaron pueden dejar su lente sin medir.`);
}

/**
 * Un pase anotado con lentes sin medir se completa repitiéndolas: sus carpetas se apartan ahora, para que el cazador de
 * la repetición arranque en una limpia. Sólo lo que no cambió desde que se escribió el resultado: lo que ya escribió una
 * repetición queda. Sin la hora del resultado no se aparta nada.
 */
function apartarLasSinMedir(medicion, ruta, quien) {
  if (!medicion || medicion.medido || !Array.isArray(medicion.lentes_sin_medir) || !medicion.lentes_sin_medir.length) return;
  let hora;
  try {
    const mtime = fs.statSync(ruta).mtimeMs;
    const escrito = require('./adversarial-verdict.js').horaDeEscrito(fs.readFileSync(ruta, 'utf8'));
    hora = Number.isFinite(escrito) ? Math.min(escrito, mtime) : mtime;
  } catch (_) { hora = NaN; }
  if (!Number.isFinite(hora)) {
    console.error(`⚠️  marker.js ${quien}: no aparté las pruebas de ${medicion.lentes_sin_medir.join(', ')}: no pude leer la hora de ${ruta}. `
      + 'Si la repetición encuentra la constancia vieja en su carpeta, esa lente puede volver a salir «de un pase anterior».');
    return;
  }
  avisarApartadas(require('./adversarial-verdict.js').apartarPruebas(path.dirname(ruta), { lentes: medicion.lentes_sin_medir, anterioresA: hora }), quien);
}

/**
 * El carril del camino corto de la sesión que miran los comandos `--adhoc` del pase, elegido una vez (@story-10.34 B4):
 * por `--repo` si viene, si no por la carpeta del proceso. `{ numero, carril, carpeta }` (la carpeta con que se eligió),
 * o null sin camino corto. Con dos en la sesión y una carpeta de ninguno, sale con el problema.
 */
function carrilDelPase(salir) {
  const io = require('./story-gate-io.js');
  const i = process.argv.indexOf('--repo');
  const carpeta = path.resolve(i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : process.cwd());
  const el = io.carrilDeLaSesion(STATE_DIR, estado.SID, { cwd: carpeta });
  if (el && el.problema) salir(el.problema);
  return el ? { numero: el.numero, carril: el.carril, carpeta } : null;
}

// La herramienta con la que los cazadores arman su repo de prueba y corren sus pruebas (hunter-lab.js). Va a los args del
// pase tal cual: sin ella, el cazador arma el laboratorio a mano y los frenos de la sesión lo frenan
const rutaDelLaboratorio = () => slashPath(path.join(SCRIPTS_DIR, 'hunter-lab.js'));

/**
 * `freeze-adversarial --adhoc`: los args del pase de un camino corto firmado: `{ repos: [{ repo, base }], laboratorio,
 * huella_del_carril }`. No congela ni sella: la huella de los archivos de código del carril hace las veces del sello, y
 * con ella se junta la repetición de una lente. Anota en el carril cuándo se lanzó y sobre qué (`paseLanzado`: la hora y
 * la constancia del carril, huella y sello): lo que un cazador dejó antes, de un pase sobre otro código, no cuenta.
 * Pedido otra vez sobre el mismo cambio (para repetir una lente) conserva la hora y devuelve la huella y las bases del lanzamiento:
 * lo que midieron las demás sigue valiendo. «El mismo cambio» es el que la constancia del lanzamiento sigue cubriendo
 * (`constanciaVigente`): un comentario, una prueba o main juntado limpio no tiran el pase en vuelo (T-947).
 */
function argsDelPaseDelCarril(marker) {
  const salir = (t) => { console.error(`marker.js freeze-adversarial --adhoc: ${t}`); process.exit(2); };
  const io = require('./story-gate-io.js');
  const el = carrilDelPase(salir);
  const a = el ? io.adhocFirmado(STATE_DIR, el.numero, el.carril) : null;
  // con la corrida abierta, el pase es del carril sólo si la regla común lo dice (story-gate-io.js `quienManda`, T-1785)
  const regla = io.quienManda(marker, a);
  if (regla.manda === 'corrida') salir(`hay una ejecución abierta en esta sesión y manda la ejecución (${regla.motivo}). Corrélo sin --adhoc.`);
  if (!a) salir('esta sesión no tiene un camino rápido abierto con su firma (marker.js adhoc set).');
  const ab = require('./adhoc-base.js');
  const huella = ab.huellaDelCarril(a);
  if (!ab.huellaCompleta(huella)) salir('git no contestó al medir el carril: la huella quedó incompleta y no ata el pase a su cambio. Reintentá.');
  const ft = require('./frozen-tree.js');
  const { raizDe } = require('./adhoc-list.js');
  const raices = [...new Set([...(a.files || []), ...(a.allowedFiles || [])].map(raizDe).filter(Boolean))].sort();
  const enVuelo = paseEnVuelo(ab, a, huella);
  // la base de cada repo también es la del lanzamiento: juntar exige la misma, y traer main y commitearlo la mueve
  const mismosRepos = (r) => Array.isArray(r) && r.length === raices.length && raices.every((x) => r.some((y) => y && y.repo === x));
  const repos = enVuelo && mismosRepos(enVuelo.repos) ? enVuelo.repos : raices.map((repo) => ({ repo, ...ft.baseDelPase(repo) }));
  if (!enVuelo) {
    const { sello } = ab.constanciaDelCarril(a);
    // lanzar el pase renueva el carril (T-1562): sin esto, un pase largo lo dejaba vencer
    io.writeAdhoc(STATE_DIR, el.numero, { ...io.carrilVigente(STATE_DIR, el.numero), paseLanzado: { huella, ...(sello ? { sello } : {}), repos, at: nowIso() }, lastTouch: nowIso() });
    // la carpeta del pase de un camino corto es siempre la misma: un pase nuevo arranca con las de sus lentes limpias. El
    // pedido otra vez sobre el mismo cambio (para repetir una lente) no las toca: lo medido por las demás sigue valiendo
    avisarApartadas(require('./adversarial-verdict.js').apartarPruebas(carpetaDelPaseDelCarril(repos)), 'freeze-adversarial --adhoc');
  }
  // cuántos archivos muestra el diff de cada repo contra su base, como lo ve el cazador (sin sello: el árbol de trabajo).
  // Con él, el cazador no copia la base: dice lo que vio. Se cuenta ahora, no al lanzar, y no se guarda en el carril
  const conConteo = repos.map((r) => {
    const n = r.base ? ft.archivosEnElDiff(r.repo, r.base) : null;
    return Number.isInteger(n) ? { ...r, archivos_en_el_diff: n } : r;
  });
  process.stdout.write(JSON.stringify({ repos: conConteo, laboratorio: rutaDelLaboratorio(), runDir: carpetaDelPaseDelCarril(repos), huella_del_carril: enVuelo ? enVuelo.huella : huella }, null, 2) + '\n');
}

/**
 * Dónde guarda el pase de un camino corto sus constancias (el resultado, y lo que corrió cada cazador y cada verificador):
 * `<primer repo del carril>/.advisors/pipeline-runs/adversarial-sin-corrida`, el nombre que usa el guion del pase sin
 * `runDir` (que toma el primer repo de los que llevan archivos: con varios, puede ser otro). Va declarada en los args, y el
 * guion usa la que recibe: sin ella cada sesión elegía una, y la carpeta temporal de la sesión vive en la de Claude Code,
 * que pide un permiso que un cazador de fondo no tiene, y el carril delegado la cuenta como carpeta personal. Ésta la
 * acepta la lista del carril (es evidencia) y queda fuera de git (PIPE-C2).
 */
function carpetaDelPaseDelCarril(repos) {
  const primero = Array.isArray(repos) && repos[0] && repos[0].repo;
  return primero ? slashPath(path.join(primero, '.advisors', 'pipeline-runs', 'adversarial-sin-corrida')) : null;
}

/**
 * El pase lanzado sobre el carril que sigue valiendo para lo de ahora, o null: el mismo cambio (la misma huella), o uno
 * que su constancia perdona (adhoc-base.js `constanciaVigente`, T-872). `huella`: la de ahora, ya medida.
 */
function paseEnVuelo(ab, a, huella) {
  const p = a && a.paseLanzado;
  if (!p || typeof p !== 'object' || typeof p.huella !== 'string' || !p.at) return null;
  return ab.constanciaVigente(p, a, undefined, { huella }) ? p : null;
}

/** Dice lo que la revisión no probó (lib/adversarial-verdict.js `loNoProbado`) y el renglón para el pedido. */
const decirLoNoProbado = (n) => console.error(`${n.local.join('\n')}\nPara el texto del pedido, tal cual:\n  Revisión a fondo: ${n.pedido}.`);

function cmdMarkAdversarialLaunched(runId, stepRaw) {
  if (!runId) {
    console.error('marker.js mark-adversarial-launched: runId requerido (1er argumento posicional)');
    process.exit(2);
  }
  // Whitelist explícita del step: el campo es evidencia de auditoría ("¿se lanzó temprano o en el
  // lugar clásico?") — basura o typos ('banana', '5B') NO caen a 4 en silencio.
  const stepArg = String(nn(stepRaw, '4')).toLowerCase();
  if (!['4', '5b'].includes(stepArg)) {
    console.error(`marker.js mark-adversarial-launched: step inválido '${stepRaw}' — debe ser 4 o 5b`);
    process.exit(2);
  }
  const marker = readMarker();
  if (!marker) {
    console.error('marker.js mark-adversarial-launched: no hay marker activo para esta sesión');
    process.exit(1);
  }
  // Escape hatch del guard: --relaunch permite el overwrite same-session
  // para los relanzamientos LEGÍTIMOS (workflow que devolvió no-op por files vacío, diff stale por
  // gate ATDD post-lanzamiento). Queda auditado en bypass.log, mismo patrón que --no-atdd.
  const relaunch = process.argv.includes('--relaunch');
  if (marker.adversarial && marker.adversarial.sessionId === estado.SID && !relaunch) {
    console.error(
      `marker.js mark-adversarial-launched: el pase adversarial YA se lanzó en esta sesión ` +
      `(runId ${marker.adversarial.runId}, step ${marker.adversarial.launchedAtStep}). ` +
      `Corre UNA vez por corrida — el join es el paso «Revisión a fondo», no un re-lanzamiento. ` +
      `Si el relanzamiento es legítimo (no-op por files vacío / diff stale), usá --relaunch (queda en bypass.log).`
    );
    process.exit(2);
  }
  if (marker.adversarial && marker.adversarial.sessionId === estado.SID && relaunch) {
    appendLog('bypass.log', {
      kind: 'ADVERSARIAL_RELAUNCH', story: marker.storyId,
      prevRunId: marker.adversarial.runId, newRunId: String(runId),
    });
    console.error('⚠️  Relanzamiento same-session con --relaunch (queda en bypass.log).');
  }
  if (marker.adversarial && marker.adversarial.sessionId !== estado.SID) {
    // Adopción de huérfano: la sesión que lo lanzó ya no existe, así que el overwrite es legítimo.
    process.stdout.write(
      `adversarial huérfano detectado (sesión ${marker.adversarial.sessionId}, ` +
      `runId ${marker.adversarial.runId}) → overwrite con relanzamiento de esta sesión\n`
    );
  }
  // Lo que mira el pase, congelado por repo (historia 8.161): un sello y una copia de sólo lectura de cada repo de la
  // corrida. Los de `freeze-adversarial`, si se congeló antes de lanzar (así el pase los recibe en sus args); si no, se
  // congela acá. El resultado del pase tiene que traer estos sellos; sin sello o sin copia, el pase no se anota lanzado.
  const previa = marker.adversarialFrozen && marker.adversarialFrozen.sellos && Object.keys(marker.adversarialFrozen.sellos).length
    ? { sellos: marker.adversarialFrozen.sellos, copias: marker.adversarialFrozen.copias || {} } : null;
  const congelada = previa ? null : congelarPase(marker, `pase-${String(runId).replace(/[^\w.-]/g, '_')}`, 'mark-adversarial-launched');
  delete marker.adversarialFrozen;
  marker.adversarial = {
    // 4 = lanzamiento temprano (cierre de «Correr las pruebas») · '5b' = fallback / relanzamiento.
    launchedAtStep: stepArg === '5b' ? '5b' : 4,
    runId: String(runId),
    sessionId: estado.SID,
    launchedAt: nowIso(),
    ...(previa || (congelada.repos.length ? sellosDe(congelada) : {})),
  };
  marker.lastTouch = nowIso();
  writeMarker(marker);
  process.stdout.write(JSON.stringify(marker.adversarial, null, 2) + '\n');
}

// marker.js mark-adversarial-skipped --files <archivos de código del diff> [--no-deep-review]
//
// El cierre sin pase: lo decide el PORTÓN, no quien lo anota. Un salteo tiene que venir del portón: una
// bandera suelta sería igual para «el portón lo salteó», «me olvidé» y «lo dejé corriendo y no miré
// qué encontró». Mismo principio que `complete-step approve-plan --auto-approved`, que no cree en el «LOW»
// declarado y recomputa.
//
// 🔴 El portón se llama como PROCESO (`pipeline.js deep-review-gate`), no como función: así hereda su guarda
// de aridad (`--files` sin partir → exit 2, para no sellar el step con 1 archivo contado) y su «no
// pude medir» (`run: null` sin `--files`) sin copiarlos. Dos copias del criterio se separan solas.
//
// «Forzado» lo decide el interruptor presente (TYCON_NO_DEEP_REVIEW=1 o --no-deep-review), no el texto del
// `reason`. Con el pase ya lanzado, sin interruptor se niega (un pase lanzado se cierra con su resultado);
// con interruptor se anota como ABANDONO, con el runId del lanzamiento, y queda en bypass.log.
/**
 * El salteo del pase en el camino corto de la sesión, sin ejecución del pipeline: lo firma una persona con
 * `sign-adversarial-skip`, como en una ejecución (lib/adversarial-skip.js). La constancia es de este camino corto: su
 * sesión, su carpeta de estado, la hora de su firma y la huella del cambio. Sin la firma se anota el pedido y salen los
 * comandos; con ella, la constancia queda como el pase del carril, con la huella de ahora. Un cambio de código después la
 * vence como a un pase corrido, y saltearlo otra vez pide otra firma. Sale 2 sin camino corto firmado, o sin la firma.
 *
 * Antes de pedir la firma se le pregunta al portón (`pipeline.js deep-review-gate --adhoc`), como en una ejecución: si
 * dice que el pase no corre (por ejemplo, con el modo suspendido del perfil), no hay nada que firmar y el salteo es el
 * que el portón deja anotado en el carril (T-1610). La firma se pide si el portón dice que corre, si pregunta o espera a
 * la persona, si no se pudo mirar, o si ya se lanzó un pase sobre este mismo cambio: dejarlo es abandonarlo.
 */
/**
 * Lo que dice el portón del carril de la sesión (`pipeline.js deep-review-gate --adhoc`), como proceso, igual que en una
 * ejecución. `{ salteado: true, motivo }` si el pase no corre: el portón ya dejó el salteo anotado en el carril. Si no,
 * `{ salteado: false, aviso? }`, con el aviso cuando no se pudo mirar: «no pude mirar» no es «se puede saltear».
 */
function salteoDelPortonDelCarril(carpeta) {
  // el portón elige el carril por su carpeta: la misma con que se eligió acá (con dos caminos cortos, el de esa copia)
  let cwd;
  try { if (carpeta && fs.statSync(carpeta).isDirectory()) cwd = carpeta; } catch (_) { cwd = undefined; }
  const r = require('child_process').spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'pipeline.js'), 'deep-review-gate', '--adhoc'],
    { windowsHide: true, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}) });
  let gate = null;
  if (r.status === 0) { try { gate = JSON.parse(r.stdout); } catch (_e) { gate = null; } }
  if (!gate || typeof gate !== 'object') {
    const detalle = String(r.stderr || '').trim().split('\n')[0] || (r.error && r.error.message) || `salió ${r.status}`;
    return { salteado: false, aviso: `no pude preguntarle al portón del pase (${detalle}): el salteo lo firma una persona` };
  }
  // con varios repos en el carril, cada uno decide: uno que corre, pregunta o espera no deja saltear sin firma
  const sinSalteo = (v) => !v || v.run !== false || v.decision === 'ask' || v.decision === 'wait';
  if (sinSalteo(gate) || (Array.isArray(gate.por_repo) && gate.por_repo.some(sinSalteo))) return { salteado: false };
  return { salteado: true, motivo: gate.reason || null };
}

/** ¿El camino corto firmado de la sesión reemplaza a su corrida abierta? La regla común (story-gate-io.js `quienManda`). */
function mandaElCarril(marker) {
  const io = require('./story-gate-io.js');
  const i = process.argv.indexOf('--repo');
  const el = io.carrilDeLaSesion(STATE_DIR, estado.SID, { cwd: path.resolve(i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : process.cwd()) });
  // sin un carril claro en esta copia (ninguno, o la elección con un problema) manda la corrida
  if (!el || !el.numero || el.problema) return false;
  return io.quienManda(marker, io.adhocFirmado(STATE_DIR, el.numero, el.carril)).manda === 'carril';
}

function salteoDelCaminoCorto() {
  const salir = (t) => { console.error(`marker.js mark-adversarial-skipped: ${t}`); process.exit(2); };
  const io = require('./story-gate-io.js');
  const el = carrilDelPase(salir);
  const a = el ? io.adhocFirmado(STATE_DIR, el.numero, el.carril) : null;
  if (!a) salir('no hay corrida del pipeline en esta sesión ni un camino corto firmado — el salteo del pase adversarial se anota sobre una ejecución o sobre el camino corto de la sesión');
  const sid = io.sesionDelNumero(el.numero);
  // la carpeta del pase es del carril: sale de su número (story-gate-io.js `carpetaDelPase`)
  const carpeta = io.carpetaDelPase(STATE_DIR, el.numero);
  try { fs.mkdirSync(carpeta, { recursive: true }); } catch (e) { salir(`no pude preparar ${carpeta} (${e.code || e.message})`); }
  const sk = require('./adversarial-skip.js');
  const ab = require('./adhoc-base.js');
  const { huella, sello } = ab.constanciaDelCarril(a);
  if (!ab.huellaCompleta(huella)) salir('git no contestó al medir el carril: la huella quedó incompleta y no sirve de constancia. Reintentá.');
  // la constancia se nombra por la sesión que abrió el carril: tomado por otra (adhoc-take.js), sigue siendo la misma
  const story = `camino-corto-${require('./adhoc-take.js').sesionQueAbrio(a, sid).slice(0, 8)}`;
  // la constancia es de este cambio: la ejecución lleva la huella del carril, así que un cambio de código después (o
  // ampliar el carril, que conserva su firma) pide otra firma en lugar de renovar la anterior
  const ejecucion = `${a.firmadaEn || a.declaredAt || 'sin-firma'}·${String(huella).slice(0, 16)}`;
  const delPorton = paseEnVuelo(ab, a, huella) ? null : salteoDelPortonDelCarril(el.carpeta);
  if (delPorton && delPorton.salteado) {
    appendLog('gates.log', { name: 'adversarial-skip-adhoc', status: 'ok', story, porton: true, motivo: delPorton.motivo });
    console.log(JSON.stringify({ ok: true, adhoc: true, salteado: true, porton: true, motivo: delPorton.motivo }, null, 2));
    return;
  }
  if (delPorton && delPorton.aviso) console.error(`marker.js mark-adversarial-skipped: ${delPorton.aviso}`);
  const p = sk.pedirFirma({ story, carpeta, ejecucion, camino: 'mark-adversarial-skipped en el camino corto' });
  if (!p.ok) {
    process.stderr.write(p.texto);
    process.exit(2);
  }
  io.writeAdhoc(STATE_DIR, el.numero, { ...io.carrilVigente(STATE_DIR, el.numero), pase: {
    huella, ...(sello ? { sello } : {}), at: new Date().toISOString(), salteado: true, constancia: p.linea.huella, motivo: p.linea.motivo || null,
  }, lastTouch: nowIso() });
  appendLog('gates.log', { name: 'adversarial-skip-adhoc', status: 'ok', story, constancia: p.linea.huella });
  console.log(JSON.stringify({ ok: true, adhoc: true, salteado: true, constancia: p.linea.huella }, null, 2));
}

function cmdMarkAdversarialSkipped(argsGate) {
  const marker = readMarker();
  // con un camino corto que reemplaza a la corrida (story-gate-io.js `quienManda`, T-1785), el salteo es el del carril
  if (!marker || mandaElCarril(marker)) {
    salteoDelCaminoCorto();
    return;
  }
  const args = [...(argsGate || [])];
  const sk = require('./adversarial-skip.js');
  const lanzado = marker.adversarial ? (typeof marker.adversarial === 'object' ? marker.adversarial : {}) : null;
  if (lanzado) {
    // Un pase lanzado se abandona sólo con la constancia firmada por el dueño para esta ejecución.
    const p = sk.pedirFirma({ story: String(marker.storyId), carpeta: carpetaDeLaCorrida(marker), ejecucion: marker.startedAt, camino: 'abandonar el pase lanzado' });
    if (!p.ok) {
      console.error(`marker.js mark-adversarial-skipped: el pase adversarial YA se lanzó (runId ${lanzado.runId || '?'}, ${lanzado.launchedAt || 'sin fecha'}) — un pase lanzado se cierra con su resultado:`);
      console.error('    marker.js mark-adversarial-result <N confirmados> --type 5b --result <RUN_DIR>/step-05b-adversarial.json --run <runId> --model <modelo> --tests <k> …');
      console.error(`  Abandonarlo lo firma una persona, no el agente (${p.motivo}), y queda en bypass.log como ADVERSARIAL_ABANDONADO.`);
      process.stderr.write(p.texto);
      process.exit(2);
    }
  }
  if (!args.includes('--repo')) args.push('--repo', marker.repoPath || process.cwd());
  // Sin --files, los archivos que el portón midió en esta corrida (`adversarialGate.files`, que anota deep-review-gate):
  // el salteo y el portón salen del mismo cálculo (T-1910). Sin ellos, el portón mide lo que declara la historia entera,
  // como cuando se lo consulta sin --files.
  // Valen sólo sobre el mismo árbol que midió el portón: con un archivo cambiado o un commit después, ya no.
  const ag = marker.adversarialGate && typeof marker.adversarialGate === 'object' ? marker.adversarialGate : null;
  const medidos = ag && Array.isArray(ag.files) ? ag.files.map(String).filter(Boolean) : [];
  if (!args.includes('--files') && medidos.length && ag.tree && ag.tree === huellaDelArbol(marker.repoPath || process.cwd())) args.push('--files', ...medidos);
  const story = resolveStoryPath(marker.storyPath, marker);
  if (!args.includes('--story') && story) args.push('--story', story);
  // spawnSync y no execFileSync: con exit 0 execFileSync no devuelve el stderr.
  const r = require('child_process').spawnSync(process.execPath,
    [path.join(SCRIPTS_DIR, 'pipeline.js'), 'deep-review-gate', ...args],
    { windowsHide: true, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let gate = null;
  // la salida 3 es «corre, y espera su turno»: un veredicto legible, que niega el salteo como cualquier otro `run: true`
  if (r.status === 0 || r.status === 3) { try { gate = JSON.parse(r.stdout); } catch (_e) { gate = null; } }
  if (!gate || typeof gate !== 'object') {
    const detalle = String(r.stderr || '').trim()
      || (r.error && r.error.message)
      || `el portón salió ${r.status} sin decir por qué${r.stdout ? ` (stdout: ${String(r.stdout).trim().slice(0, 200)})` : ''}`;
    console.error(`marker.js mark-adversarial-skipped: no pude evaluar el portón — ${detalle}`);
    console.error('  «No pude mirar» no es «se puede saltear»: arreglá la llamada (los --files del diff, partidos) y repetí. No se anotó nada.');
    process.exit(2);
  }
  // «preguntar» y «esperar» no son un salteo: el pase queda pendiente hasta que alguien conteste la pregunta
  if (gate.run === false && (gate.decision === 'ask' || gate.decision === 'wait')) {
    console.error(`marker.js mark-adversarial-skipped: el portón no saltea el pase, ${gate.decision === 'ask' ? 'pide preguntarle a la persona' : 'pide esperar a la persona'} — ${gate.reason || '(sin reason)'}`);
    console.error('  Se anota la pregunta (marker.js review-ask --kind code) y se espera la respuesta (marker.js review-answer); con «review» se');
    console.error('  lanza, con «skip» se vuelve a correr este comando. No se anotó nada.');
    process.exit(3);
  }
  if (gate.run !== false) {
    console.error(`marker.js mark-adversarial-skipped: el portón dice que el pase CORRE — ${gate.reason || '(sin reason)'}`);
    if (Array.isArray(gate.sign_commands) && gate.sign_commands.length) {
      console.error('  El pedido de saltear no alcanza: lo firma una persona, no el agente, y después se repite este comando:');
      console.error(`    en la ventana de permiso o con un click en el cuadro: ${gate.sign_commands[0]}`);
      if (gate.sign_commands[1]) console.error(`    en Codex, que no tiene cuadro, en su terminal: ${gate.sign_commands[1]}`);
    }
    console.error('  No se saltea: se lanza (guía del pase adversarial §Lanzamiento temprano o §Acción) y se registra con');
    console.error('    marker.js mark-adversarial-launched <runId> 4');
    console.error('  No se anotó el salteo (el veredicto del portón sí queda en la corrida: `next` pide el lanzamiento).');
    process.exit(2);
  }
  // lo que avisó al medir (un archivo que no pudo sumar) se ve también acá: el salteo sale de esa cuenta
  process.stderr.write(r.stderr || '');
  // Se cuentan como los cuenta `parseArgs` de pipeline.js: todos los `--files`, cortando en un argumento
  // vacío o que empieza con `--`. Si no, el número anotado no es el que midió el portón.
  const nombrados = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== '--files') continue;
    while (args[i + 1] && !String(args[i + 1]).startsWith('--')) { nombrados.push(String(args[i + 1])); i += 1; }
  }
  // y con lo que la rama ya traía, que el portón suma solo a los nombrados: la misma cuenta. Lo que avisó el portón ya
  // salió arriba; lo que aparece recién en esta medición (git no contestó) se dice, porque el número anotado sale de acá
  const pedido = { repo: args[args.indexOf('--repo') + 1], story, files: nombrados };
  require('./branch-files.js').addBranchFiles(pedido, { cmd: 'deep-review-gate', marker,
    say: (t) => { if (!String(r.stderr || '').includes(t)) console.error(`marker.js mark-adversarial-skipped: al contar los archivos del salteo, ${t}`); } });
  const archivos = pedido.files.length;
  const abandonado = !!lanzado;
  if (abandonado && !gate.adversarial_skip) {
    console.error('marker.js mark-adversarial-skipped: el pase ya se lanzó y el portón no trae la constancia firmada: no se abandona. No se anotó nada.');
    process.exit(2);
  }
  const runId = abandonado ? (lanzado.runId || null) : null;
  const at = nowIso();
  const salteo = sk.salteoDelPorton(gate, { archivos, abandonado, runId, at });
  // Se relee: el portón que se acaba de lanzar anota su veredicto en el marker (`adversarialGate`), y
  // escribir la copia leída antes lo pisaría.
  const fresco = readMarker() || marker;
  // UNA escritura: el salteo y el cierre del pase nacen juntos — no hay un instante con uno y sin el otro.
  fresco.adversarialSkip = salteo;
  fresco.deepReviewDone = true;
  fresco.lastTouch = at;
  writeMarker(fresco);
  appendLog('gates.log', {
    name: 'adversarial-skip', status: 'ok', storyId: marker.storyId, ...dondeCorre(marker), motivo: salteo.motivo,
    archivos, abandonado, runId, ...(salteo.firmado ? { firmado: salteo.firmado } : {}),
  });
  // El registro de autoría lo dice, se haya escrito antes o se escriba después.
  if (salteo.firmado) anotarSalteoEnElRegistro(marker, salteo.firmado);
  if (abandonado) {
    appendLog('bypass.log', { kind: 'ADVERSARIAL_ABANDONADO', storyId: marker.storyId, runId, motivo: salteo.motivo, firmado: salteo.firmado });
    console.error(`⚠️  pase adversarial ABANDONADO (runId ${runId || '?'}) con la constancia firmada por una persona — queda en bypass.log.`);
  } else if (salteo.firmado) {
    appendLog('bypass.log', { kind: 'ADVERSARIAL_SKIP_FIRMADO', storyId: marker.storyId, motivo: salteo.motivo, firmado: salteo.firmado });
    console.error(`⚠️  pase adversarial salteado con la constancia firmada por el ${salteo.firmado.quien} (huella ${salteo.firmado.huella}) — queda en bypass.log.`);
  }
  process.stdout.write(JSON.stringify(salteo, null, 2) + '\n');
}

// marker.js mark-adversarial-gate '<json>'   ({ run?: bool, files?: [..], early_env?: '0'|'1'|null })
//
// El veredicto del portón del pase, anotado en la corrida. Lo llaman `pipeline.js
// deep-review-gate` (con `run` y `files`, después de «Correr las pruebas») y `pipeline.js next` (sólo `early_env`, cuando ve la
// variable): `next` no tiene los archivos del cambio y no recalcula el portón, lee esto.
//
// 🔴 Va en un campo PROPIO, `adversarialGate`, nunca dentro de `marker.adversarial`: para el salteo, el freno del
// «Preparar el pull request», `next` y el paso de revisores, `adversarial` significa «lanzado» (con él, `mark-adversarial-skipped` se niega).
//
// El temprano apagado (`TYCON_5B_EARLY=0`) se lee del entorno de UN comando, y en una sesión de agente el entorno no
// pasa de un comando al siguiente (un `next` suelto no lleva la variable que tuvo el comando anterior).
// Visto una vez, vale para la corrida; `TYCON_5B_EARLY=1` explícito lo vuelve a prender. Las dos cosas quedan
// anotadas con su origen. Con el pase ya atendido no se reemplaza el veredicto: la consulta es de otro momento.
// Sale con el `adversarialGate` vigente en stdout (el portón imprime el temprano que vale para la corrida).
/**
 * La huella del árbol de trabajo de `repo`: el commit, lo cambiado contra él y los archivos nuevos con su contenido
 * (T-1910). `null` si no se puede leer (sin repo, sin commits): con `null` los archivos anotados no se usan.
 */
function huellaDelArbol(repo) {
  try {
    const run = (a) => gitOrThrow(repo, a, { binary: true, maxBuffer: 512 * 1024 * 1024 });
    const h = require('crypto').createHash('sha256');
    h.update(run(['rev-parse', 'HEAD']));
    h.update(run(['diff', 'HEAD', '--binary']));
    for (const f of run(['ls-files', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0').filter(Boolean)) {
      h.update(`${f}\0`);
      try { h.update(fs.readFileSync(path.join(repo, f))); } catch (_e) { h.update('\0?'); }
    }
    return h.digest('hex');
  } catch (_e) {
    return null;
  }
}

function cmdMarkAdversarialGate(raw) {
  const marker = readMarker();
  if (!marker) process.exit(0);   // sin corrida no se anota ni se avisa: el portón se consulta también a mano
  let d;
  try { d = JSON.parse(String(raw || '')); } catch (_e) { d = null; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    console.error('marker.js mark-adversarial-gate: hace falta un JSON con { run?, files?, early_env? }');
    process.exit(2);
  }
  const prev = marker.adversarialGate && typeof marker.adversarialGate === 'object' ? marker.adversarialGate : null;
  const traeVeredicto = typeof d.run === 'boolean';
  if (traeVeredicto && paseAtendido(veredictoPaseAdversarial(marker))) {
    process.stdout.write(JSON.stringify(prev || {}, null, 2) + '\n');
    return;
  }
  let early = true;
  let origen = null;
  if (d.early_env === '0') { early = false; origen = 'TYCON_5B_EARLY=0'; }
  else if (d.early_env === '1') { early = true; origen = 'TYCON_5B_EARLY=1'; }
  else if (prev && prev.early_launch === false) { early = false; origen = prev.early_origin || null; }
  else if (prev && prev.early_origin) { origen = prev.early_origin; }
  const gate = {
    ...(prev || {}),
    ...(traeVeredicto ? { run: d.run, files: Array.isArray(d.files) ? d.files.map(String) : [],
      // el árbol que midió: con él, el salteo sin --files sabe si los archivos anotados siguen siendo los del cambio
      tree: huellaDelArbol(marker.repoPath || process.cwd()),
      // «preguntar» o «esperar» al dueño: `next` lo pide en vez de leer el run:false como salteo
      decision: d.decision === 'ask' || d.decision === 'wait' ? d.decision : null } : {}),
    early_launch: early,
    at: nowIso(),
    sessionId: estado.SID,
  };
  if (origen) gate.early_origin = origen; else delete gate.early_origin;
  marker.adversarialGate = gate;
  marker.lastTouch = gate.at;
  writeMarker(marker);
  process.stdout.write(JSON.stringify(gate, null, 2) + '\n');
}

// Resultado de un pase adversarial. Un pase corrido DESPUÉS del cierre formal de los revisores puede
// encontrar defectos graves y, sin constancia, el merge sale igual. Sólo las iteraciones de revisores
// dejan línea en gates.log: sin esta constancia, el pase y su veredicto son invisibles para la retrospectiva.
//
// El veredicto sale de un NÚMERO, no de prosa: con hallazgos confirmados, lo que se revisó no estaba
// listo. Sirve igual para el pase adversarial del pipeline y para una revisión lanzada a mano después del cierre
// (sin marker hay que decir de qué story es: una línea sin story no la puede cruzar nadie).
// `head` es el commit sobre el que se anotó: lo que permite comparar después contra el merge.
/**
 * `mark-adversarial-result <N> --adhoc --result <archivo>`: la constancia del pase del camino rápido de la sesión, en el
 * registro del carril, con la huella de sus archivos de código. Como en una corrida, el número sale del resultado y un
 * pase sin medir no deja constancia; cada confirmado va a la suite o se difiere con motivo (`--tests`, `--own`,
 * `--deferred` + `--reason`). Se anota después de arreglar: la huella es la de ese momento.
 */
function anotarPaseDelCarril({ confirmados, marker, flag }) {
  const salir = (t) => { console.error(`marker.js mark-adversarial-result --adhoc: ${t}`); process.exit(2); };
  const io = require('./story-gate-io.js');
  const el = carrilDelPase(salir);
  const a = el ? io.adhocFirmado(STATE_DIR, el.numero, el.carril) : null;
  const regla = io.quienManda(marker, a);
  if (regla.manda === 'corrida') salir(`hay una ejecución abierta en esta sesión y manda la ejecución (${regla.motivo}). Anotalo sin --adhoc.`);
  if (!a) salir('esta sesión no tiene un camino rápido abierto con su firma (marker.js adhoc set).');
  const ruta = flag('--result');
  if (!ruta) salir('el pase se anota con --result <archivo>: el JSON que devolvió. El número sale de ahí, no del que anota.');
  let medicion;
  let crudo;
  try {
    crudo = JSON.parse(fs.readFileSync(path.resolve(ruta), 'utf8'));
    medicion = require('./adversarial-verdict.js').medicionDelResultado(crudo,
      { resultado: path.resolve(ruta), repo: process.cwd(), desde: a.paseLanzado ? Date.parse(a.paseLanzado.at) : NaN });
  } catch (e) {
    salir(`--result ${ruta}: no lo pude leer (${String(e.message).split('\n')[0]}) — no se anotó nada.`);
  }
  if (medicion.confirmados !== confirmados) salir(`<N> = ${confirmados} pero el resultado trae ${medicion.confirmados} confirmado(s) — no se anotó nada.`);
  if (!medicion.medido) {
    apartarLasSinMedir(medicion, path.resolve(ruta), 'mark-adversarial-result --adhoc');
    salir(`el pase quedó sin medir (${medicion.motivo}): un pase que no revisó todo no deja constancia. Relanzalo con el mismo `
      + `comando con que lo corriste (step-08-adversarial-pass.md §Acción: la herramienta Workflow, o workflow-lite.js con --out) `
      + `y anotá el resultado nuevo con ${homeCommand(pipelineRel('scripts/marker.js'))} mark-adversarial-result <N> --adhoc --result <archivo>.`);
  }
  const num = (k) => { const v = flag(k); if (v === undefined) return 0; if (!/^\d+$/.test(String(v))) salir(`${k} '${v}' tiene que ser un entero ≥ 0`); return parseInt(v, 10); };
  const pruebas = num('--tests'), propias = num('--own'), diferidos = num('--deferred');
  if (confirmados > 0 && pruebas + propias + diferidos !== confirmados) salir(`--tests ${pruebas} + --own ${propias} + --deferred ${diferidos} ≠ ${confirmados} confirmados: cada hallazgo va a la suite o se difiere con motivo.`);
  if (diferidos > 0 && !String(flag('--reason') || '').trim()) salir(`${diferidos} diferido(s) sin --reason.`);
  const ab = require('./adhoc-base.js');
  const { huella, sello } = ab.constanciaDelCarril(a);
  if (!ab.huellaCompleta(huella)) salir('git no contestó al medir el carril: la huella quedó incompleta y no sirve de constancia. Reintentá.');
  // el pase miró el código con la huella que trae su resultado: sin hallazgos, si el código cambió después, la constancia
  // diría «revisado» de algo que ningún cazador miró. Con hallazgos el cambio es el arreglo, y se anota como siempre
  // la del resultado; si no la trae (args armados a mano), la que anotó el lanzamiento en el carril
  const huellaValida = (x) => (typeof x === 'string' && /^[0-9a-f]{16,}$/.test(x) ? x : null);
  const delPase = huellaValida(crudo && crudo.huella_del_carril) || huellaValida(a.paseLanzado && a.paseLanzado.huella);
  // lo lanzado cubre lo de ahora si lo de después es lo que su constancia perdona (un comentario, una prueba, main juntado
  // limpio, T-947): la constancia queda con la del lanzamiento, la de lo que miraron los cazadores
  const enVuelo = confirmados === 0 && delPase && delPase !== huella ? paseEnVuelo(ab, a, huella) : null;
  const cubre = !!enVuelo && enVuelo.huella === delPase;
  if (confirmados === 0 && delPase && delPase !== huella && !cubre) {
    const marcador = homeCommand(pipelineRel('scripts/marker.js'));
    salir('el código del carril cambió después del pase: lo que miraron los cazadores no es lo de ahora. Pedí los args de nuevo '
      + `(${marcador} freeze-adversarial --adhoc), relanzá el pase y anotá su resultado — no se anotó nada.`);
  }
  const sinProbar = require('./adversarial-verdict.js').loNoProbado(crudo, { resultado: path.resolve(ruta), desde: a.paseLanzado ? Date.parse(a.paseLanzado.at) : NaN, sid: estado.SID });
  const constancia = cubre ? { huella: enVuelo.huella, ...(enVuelo.sello ? { sello: enVuelo.sello } : {}) } : { huella, ...(sello ? { sello } : {}) };
  io.writeAdhoc(STATE_DIR, el.numero, { ...io.carrilVigente(STATE_DIR, el.numero), pase: {
    ...constancia, at: new Date().toISOString(), confirmados, pruebas, propias, diferidos, motivo: flag('--reason') || null,
    modelo: flag('--model') || null, resultado: path.resolve(ruta),
    ...(medicion.no_cubierto ? { no_cubierto: medicion.no_cubierto } : {}), sin_probar: sinProbar.pedido,
  }, lastTouch: nowIso() });
  decirLoNoProbado(sinProbar);
  // con hallazgos y el código igual que cuando se lanzó el pase, el arreglo todavía no está: hecho después, vence esta
  // constancia y pide el pase otra vez (T-2136). Sólo avisa: lo anotado queda igual
  if (confirmados > 0 && delPase && delPase === huella) {
    console.error(`⚠️  marker.js mark-adversarial-result --adhoc: anoté ${confirmados} confirmado(s) con el código igual que cuando se lanzó el pase. `
      + 'Si todavía hay que arreglarlos, el arreglo vence esta constancia y pide el pase otra vez: arreglá, sumá su prueba y recién después anotá.');
  }
  console.log(JSON.stringify({ ok: true, adhoc: true, confirmados, huella: constancia.huella, ...(medicion.no_cubierto ? { no_cubierto: medicion.no_cubierto } : {}) }, null, 2));
}

function cmdMarkAdversarialResult(countRaw) {
  const argv = process.argv;
  const flag = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  if (!/^\d+$/.test(String(nn(countRaw, '')))) {
    console.error('marker.js mark-adversarial-result: <confirmados> tiene que ser un entero ≥ 0 (los hallazgos que el pase confirmó)');
    process.exit(2);
  }
  const confirmados = parseInt(countRaw, 10);
  const tipo = String(flag('--type') || '5b').toLowerCase();
  if (!['5b', 'revision'].includes(tipo)) {
    console.error(`marker.js mark-adversarial-result: --type inválido '${flag('--type')}' — 5b (el del pipeline) o revision (una lanzada a mano)`);
    process.exit(2);
  }
  const marker = readMarker();
  if (argv.includes('--adhoc')) { anotarPaseDelCarril({ confirmados, marker, flag }); return; }
  const storyId = flag('--story') || (marker && marker.storyId) || null;
  if (!storyId) {
    console.error('marker.js mark-adversarial-result: no hay corrida del pipeline en esta sesión — pasá --story <id> para saber de qué story es el pase');
    process.exit(2);
  }
  // El pase es de la corrida sólo si es de SU story: con
  // `--story B` en una corrida de A, el resultado de B se sumaba a A y le cerraba el pase. De otra story: sólo la
  // línea de gates.log, como una revisión sin corrida.
  const corrida = marker && storyId === marker.storyId ? marker : null;
  // 🔴 EL NÚMERO SALE DEL RESULTADO, NO DE QUIEN LO ANOTA. Con `<N>` solo, un pase cuyos
  // agentes murieron (Codex en su tope) se anotaba `0` y salía `listo`: nada leía lo que devolvió el pase. El pase adversarial exige
  // `--result <archivo>` —el JSON del pase, `<RUN_DIR>/step-05b-adversarial.json`—; de ahí salen los confirmados
  // (tienen que coincidir con `<N>`), las lentes sin medir y los hallazgos sin veredicto. Con alguno de los dos la
  // línea queda `no-medido`, que NO cierra el pase. Una revisión a mano (`--type revision`) no lo exige.
  const resultadoRuta = flag('--result');
  let medicion = null;
  // los hermanos que cambiaron después del lanzamiento y quedan para la próxima vuelta de revisores
  let alReloop = null;
  if (tipo === '5b' || resultadoRuta !== undefined) {
    const { medicionDelResultado, SALIDA_APROBADA, comandosDeRelanzar } = require('./adversarial-verdict.js');
    if (!resultadoRuta) {
      console.error('marker.js mark-adversarial-result: el pase adversarial se anota con --result <archivo>: el JSON que devolvió el pase (<RUN_DIR>/step-05b-adversarial.json). El número sale de ahí, no del que anota.');
      console.error('  Si el pase no corrió entero, relanzalo:');
      for (const l of comandosDeRelanzar(homeCommand(pipelineRel('scripts/marker.js')))) console.error(`    ${l}`);
      console.error(`  O ${SALIDA_APROBADA}.`);
      process.exit(2);
    }
    const abs = path.resolve(resultadoRuta);
    let obj;
    try { obj = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) {
      console.error(`marker.js mark-adversarial-result: --result ${abs}: no lo pude leer como JSON (${e.message.split('\n')[0]}) — no se anotó nada.`);
      process.exit(2);
    }
    // El resultado tiene que ser de lo que se congeló al lanzar el pase: los mismos sellos, repo por repo, y las copias
    // intactas (historia 8.161). Un lanzamiento sin sellos (de antes) no se compara.
    const lanzado = corrida && corrida.adversarial && typeof corrida.adversarial === 'object' ? corrida.adversarial : null;
    if (tipo === '5b' && lanzado && lanzado.sellos && Object.keys(lanzado.sellos).length) {
      const traidos = obj.sellos && typeof obj.sellos === 'object' && !Array.isArray(obj.sellos) ? obj.sellos : null;
      const motivoSellos = !traidos ? 'no trae `sellos` (los del lanzamiento, repo por repo)'
        : (() => {
          const faltan = Object.keys(lanzado.sellos).filter((r) => !(r in traidos));
          const sobran = Object.keys(traidos).filter((r) => !(r in lanzado.sellos));
          const otros = Object.keys(lanzado.sellos).filter((r) => r in traidos && traidos[r] !== lanzado.sellos[r]);
          if (faltan.length) return `le falta el sello de ${faltan.join(', ')}`;
          if (sobran.length) return `trae el sello de un repo que no se lanzó: ${sobran.join(', ')}`;
          if (otros.length) return `trae otro sello para ${otros.map((r) => `${r} (${traidos[r]}, se lanzó ${lanzado.sellos[r]})`).join(', ')}`;
          return null;
        })();
      if (motivoSellos) {
        console.error(`marker.js mark-adversarial-result: --result ${abs} ${motivoSellos}: no es el resultado de lo que se congeló al lanzar el pase — no se anotó nada.`);
        // un pase lanzado a mano no trae los sellos: se lanza de nuevo sobre lo congelado y el pase recibe esos sellos
        console.error('  Para que el pase deje su constancia, lanzalo sobre lo congelado y pasale los sellos:');
        for (const l of comandosDeRelanzar(homeCommand(pipelineRel('scripts/marker.js')))) console.error(`    ${l}`);
        process.exit(2);
      }
      const ft = require('./frozen-tree.js');
      for (const [repo, tree] of Object.entries(lanzado.sellos)) {
        const copia = (lanzado.copias || {})[repo];
        const c = copia ? ft.verify(repo, copia, tree) : { ok: false, error: `la copia de la vuelta no está anotada: repo ${repo}, sello ${tree}` };
        if (!c.ok) {
          appendLog('gates.log', { name: 'frozen-copy', status: 'blocked', quien: 'mark-adversarial-result', repo, tree });
          console.error(`marker.js mark-adversarial-result BLOQUEADO — ${c.error}. No se anotó nada.`);
          process.exit(2);
        }
      }
      // El código de los repos hermanos (los sellados que no son la historia ni el repo de la corrida) no puede haber
      // cambiado desde el lanzamiento: el pase daría por bueno algo que no miró. Las pruebas propias que este cierre
      // declara (`--in`) se escriben a propósito después del pase y no cuentan. Con hallazgos, el cambio es el arreglo:
      // como en el repo principal, lo cubre la vuelta de revisores que sigue, si la última sella ese hermano (así
      // «Preparar» frena si lo guardado no es lo que revisó). Un hermano que no se pudo comparar frena siempre.
      const principales = ft.reposDe([resolveStoryPath(corrida.storyPath, corrida) || corrida.storyPath, corrida.repoPath]);
      const hermanos = principales.error ? Object.keys(lanzado.sellos) : Object.keys(lanzado.sellos).filter((r) => !principales.repos.includes(r));
      const iIn = argv.indexOf('--in');
      const permitidos = rutasDeLasPropias(iIn >= 0 ? String(nn(argv[iIn + 1], '')).split(',').map((s) => s.trim()).filter(Boolean) : [], corrida);
      const cambiados = ft.hermanosCambiados({ sellos: lanzado.sellos, hermanos, permitidos });
      const vuelta = cambiados.length && confirmados > 0 ? ft.ultimaVueltaDelMarcador(STATE_DIR, corrida, estado.SID, 'revisores') : null;
      const sellaLaVuelta = (r) => Boolean(vuelta && (vuelta.repos || []).some((x) => x.repo === r && x.tree));
      if (vuelta && cambiados.every((x) => !x.error && sellaLaVuelta(x.repo))) {
        alReloop = cambiados;
        console.error(`ℹ️  marker.js mark-adversarial-result: un repo hermano tiene cambios desde el lanzamiento del pase; con ${confirmados} hallazgo(s) es el arreglo, y lo revisa la próxima vuelta de revisores: «Preparar» frena si lo guardado no es lo revisado.`);
        for (const x of cambiados) console.error(`   · ${path.basename(x.repo)}: ${x.files.join(', ')}`);
      } else if (cambiados.length) {
        appendLog('gates.log', { name: 'frozen-sibling', status: 'blocked', quien: 'mark-adversarial-result', repos: cambiados.map((x) => x.repo) });
        console.error('marker.js mark-adversarial-result BLOQUEADO — el código de un repo hermano cambió después de lanzar el pase: el pase no miró esto.');
        for (const x of cambiados) console.error(`   · ${path.basename(x.repo)}: ${x.error || x.files.join(', ')}`);
        console.error('  Relanzá el pase sobre lo de ahora. No se anotó nada:');
        for (const l of require('./adversarial-verdict.js').comandosDeRelanzar(homeCommand(pipelineRel('scripts/marker.js')))) console.error(`    ${l}`);
        process.exit(2);
      }
    }
    const lanz = lanzado ? Date.parse(lanzado.launchedAt) : NaN;
    // la prueba de cada lente limpia se mira en disco: junto al resultado, de este pase (desde su lanzamiento)
    try { medicion = medicionDelResultado(obj, { resultado: abs, repo: (corrida && corrida.repoPath) || process.cwd(), desde: lanz }); } catch (e) {
      console.error(`marker.js mark-adversarial-result: --result ${abs}: ${e.message} — no se anotó nada.`);
      process.exit(2);
    }
    if (!Number.isFinite(lanz)) {
      console.error(`⚠️  marker.js mark-adversarial-result: no hay lanzamiento del pase con fecha en esta corrida: no pude comprobar que ${abs} sea de este pase y no de otro.`);
    } else if (fs.statSync(abs).mtimeMs < lanz) {
      console.error(`marker.js mark-adversarial-result: --result ${abs} es anterior al lanzamiento vigente del pase (${corrida.adversarial.launchedAt}): es el resultado de otro lanzamiento — no se anotó nada.`);
      process.exit(2);
    }
    if (medicion.confirmados !== confirmados) {
      console.error(`marker.js mark-adversarial-result: <N> = ${confirmados} pero el resultado trae ${medicion.confirmados} confirmado(s) — se anota lo que devolvió el pase.`);
      process.exit(2);
    }
    medicion.ruta = abs;
    if (Array.isArray(obj.lentes)) medicion.sin_probar = require('./adversarial-verdict.js').loNoProbado(obj, { resultado: abs, desde: lanz, sid: (lanzado && lanzado.sessionId) || estado.SID });
    if (tipo === '5b') apartarLasSinMedir(medicion, abs, 'mark-adversarial-result');
  }
  // 🔴 CADA CONFIRMADO TERMINA EN LA SUITE O SE DIFIERE CON MOTIVO.
  // El paso «Pase adversarial» pide un test de regresión por cada bug confirmado, y este comando lo verifica: si el
  // verificador borrara su prueba, el pipeline no puede seguir. Con hallazgos, este comando no
  // anota el pase sin que se declare cuántos ya tienen su prueba en la suite (`--tests k`,
  // promovidas con `promote-probe`, que es lo que se cuenta — no lo que se dice) y cuántos se
  // difieren (`--deferred d --reason "…"`: un hallazgo en código preexistente que va a una story
  // aparte). k + d tiene que dar N: un confirmado sin destino
  // escrito es un bug que se pierde en silencio.
  // 🔴 LA PRUEBA ESCRITA A MANO TAMBIÉN CUENTA. Con sólo `--tests` (= lo que pasó por promote-probe),
  // un hallazgo ya arreglado con su prueba se declararía diferido. Las pruebas escritas dentro de suites
  // existentes son justo lo que promote-probe manda a hacer («editalo a mano»). `--own p --in
  // <rutas>` cuenta esas; y como `--tests`, no se cree: cada ruta tiene que estar en el repo, existir, ser una
  // prueba (el criterio del freno ATDD) y haberse editado en ESTA corrida después del lanzamiento del pase.
  // Una misma ruta cubre varios hallazgos: no se pide una por hallazgo.
  // `--in` trae su nombre ya traducido (aliasArgv, al entrar).
  const iEn = argv.indexOf('--in');
  const hayEn = iEn >= 0;
  const propiasRaw = flag('--own');
  if (propiasRaw !== undefined && !/^\d+$/.test(String(propiasRaw))) {
    console.error(`marker.js mark-adversarial-result: --own '${propiasRaw}' tiene que ser un entero ≥ 0 (cuántos confirmados se arreglaron con una prueba escrita a mano)`);
    process.exit(2);
  }
  const propias = propiasRaw !== undefined ? parseInt(propiasRaw, 10) : 0;
  const enPedidas = hayEn ? String(nn(argv[iEn + 1], '')).split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (propias > 0 && !hayEn) {
    console.error(`marker.js mark-adversarial-result: --own ${propias} sin --in — decí en qué archivo(s) de prueba quedaron: --in "<ruta>[,<ruta>…]" (relativas al repo)`);
    process.exit(2);
  }
  if (hayEn && enPedidas.length === 0) {
    console.error('marker.js mark-adversarial-result: --in vacío — las rutas de las pruebas propias, separadas por coma');
    process.exit(2);
  }
  if (hayEn && propias === 0) {
    console.error('marker.js mark-adversarial-result: --in sin --own <p> — ¿cuántos confirmados cubren esas pruebas?');
    process.exit(2);
  }
  if (confirmados === 0 && propias > 0) {
    console.error(`marker.js mark-adversarial-result: --own ${propias} con 0 confirmados — no hay hallazgos que cubrir`);
    process.exit(2);
  }
  let pruebas = 0, diferidos = 0, motivo = null;
  if (confirmados > 0) {
    const k = flag('--tests'), d = flag('--deferred');
    if (!/^\d+$/.test(String(nn(k, '')))) {
      console.error(`marker.js mark-adversarial-result: con ${confirmados} confirmado(s) hace falta --tests <k> (cuántos ya tienen su prueba de regresión en la suite, promovida con promote-probe), --own <p> --in "<rutas>" para los arreglados con una prueba escrita a mano y, si falta alguno, --deferred <d> --reason "<por qué>"`);
      process.exit(2);
    }
    pruebas = parseInt(k, 10);
    diferidos = /^\d+$/.test(String(nn(d, ''))) ? parseInt(d, 10) : 0;
    motivo = flag('--reason') || null;
    if (pruebas + propias + diferidos !== confirmados) {
      console.error(`marker.js mark-adversarial-result: --tests ${pruebas} + --own ${propias} + --deferred ${diferidos} ≠ ${confirmados} confirmados — cada hallazgo confirmado termina en la suite (promovida o escrita a mano) o se difiere con motivo, no hay otra opción`);
      process.exit(2);
    }
    if (diferidos > 0 && !String(motivo || '').trim()) {
      console.error(`marker.js mark-adversarial-result: ${diferidos} diferido(s) sin --reason — un hallazgo que no entra a la suite lleva escrito por qué (story de seguimiento, código preexistente…)`);
      process.exit(2);
    }
    // Se cuentan las promovidas para el lanzamiento VIGENTE: tras un relanzamiento, las del pase anterior
    // son de otro resultado. Sin lanzamiento anotado, todas.
    let promovidas = null;
    if (corrida && tipo === '5b') {
      const desde = corrida.adversarial && typeof corrida.adversarial === 'object' ? Date.parse(corrida.adversarial.launchedAt) : NaN;
      promovidas = (corrida.adversarialRegressions || [])
        .filter((g) => !Number.isFinite(desde) || Date.parse(g && g.ts) >= desde).length;
    }
    if (promovidas !== null && promovidas !== pruebas) {
      console.error(`marker.js mark-adversarial-result: --tests ${pruebas} pero para este lanzamiento del pase se promovieron ${promovidas} prueba(s) con promote-probe — se cuenta lo promovido, no lo declarado`);
      process.exit(2);
    }
  }
  const { en, enSinFecha } = propias > 0 ? verificarPruebasPropias(enPedidas, corrida, tipo) : { en: [], enSinFecha: false };
  const head = gitOut((corrida && corrida.repoPath) || process.cwd(), ['rev-parse', '--short', 'HEAD']);
  // En cuántas CAUSAS distintas se agrupan esos hallazgos. Lo devuelve el propio pase
  // (`clases` de adversarial-verify.workflow.js). Sin el dato el volcado no puede decir cuánto se
  // ahorró, y el ratio de duplicación habría que medirlo a mano una corrida por vez. Opcional a
  // propósito: un pase de una versión anterior, o uno corrido con el agrupamiento apagado, no lo trae.
  const clasesRaw = flag('--classes');
  if (clasesRaw !== undefined && !/^\d+$/.test(String(clasesRaw))) {
    console.error(`marker.js mark-adversarial-result: --classes '${clasesRaw}' tiene que ser un entero ≥ 0 (en cuántas causas distintas se agruparon los ${confirmados} hallazgos)`);
    process.exit(2);
  }
  const clases = clasesRaw !== undefined ? parseInt(clasesRaw, 10) : null;
  if (clases !== null && clases > confirmados) {
    console.error(`marker.js mark-adversarial-result: --classes ${clases} con ${confirmados} confirmado(s) — no puede haber más causas que hallazgos`);
    process.exit(2);
  }
  // Y tampoco menos de una: con hallazgos confirmados, cero causas es imposible (el agrupador nunca
  // devuelve 0 clases con ≥1 hallazgo). Dejarlo pasar anota un ahorro igual al total y el ratio, que
  // se mide solo a partir de este volcado, quedaría mintiendo.
  if (clases !== null && confirmados > 0 && clases < 1) {
    console.error(`marker.js mark-adversarial-result: --classes ${clases} con ${confirmados} confirmado(s) — con hallazgos tiene que haber al menos una causa`);
    process.exit(2);
  }
  // Hallazgos que el verificador declaró distintos del que reprodujo: no heredaron su veredicto, o
  // sea que NADIE los miró. Se anotan para que queden en el volcado; hacerlos bloqueantes del cierre
  // no se hace acá.
  const aparteRaw = flag('--separate');
  if (aparteRaw !== undefined && !/^\d+$/.test(String(aparteRaw))) {
    console.error(`marker.js mark-adversarial-result: --separate '${aparteRaw}' tiene que ser un entero ≥ 0 (hallazgos que quedaron para verificar por separado)`);
    process.exit(2);
  }
  const aparte = aparteRaw !== undefined ? parseInt(aparteRaw, 10) : null;
  if (aparte !== null && aparte > confirmados) {
    console.error(`marker.js mark-adversarial-result: --separate ${aparte} con ${confirmados} confirmado(s) — no puede haber más hallazgos sin verificar que confirmados`);
    process.exit(2);
  }
  const pase = {
    tipo,
    confirmados,
    ...(clases !== null ? { clases, agentes_ahorrados: confirmados - clases } : {}),
    ...(aparte !== null ? { a_verificar_aparte: aparte } : {}),
    pruebas,
    propias,
    en,
    ...(enSinFecha ? { enSinFecha: true } : {}),
    diferidos,
    motivo,
    veredicto: medicion && !medicion.medido ? 'no-medido' : confirmados > 0 ? 'no-listo' : 'listo',
    ...(medicion ? { resultado: medicion.ruta } : {}),
    ...(medicion && !medicion.medido ? {
      motivo_no_medido: medicion.motivo, lentes_sin_medir: medicion.lentes_sin_medir, hallazgos_sin_veredicto: medicion.hallazgos_sin_veredicto,
    } : {}),
    // las lentes medidas en parte: cuentan, y el registro dice qué no cubrieron
    ...(medicion && medicion.no_cubierto ? { no_cubierto: medicion.no_cubierto } : {}),
    ...(medicion && medicion.sin_probar ? { sin_probar: medicion.sin_probar.pedido } : {}),
    runId: flag('--run') || null,
    modelo: flag('--model') || null,
    head,
    ...(alReloop ? { hermanos_al_reloop: alReloop.map((x) => ({ repo: x.repo, files: x.files })) } : {}),
  };
  // las de después, antes de anotarlo hecho: con una «frena si falla» en falla no se anota, y el comando se repite
  if (tipo === '5b' && pase.veredicto !== 'no-medido') {
    require('./marker-complete-step.js').accionesExtra(corrida, 'adversarial-pass', 'after', 'no-ok', 'mark-adversarial-result');
  }
  if (alReloop) appendLog('gates.log', { name: 'frozen-sibling', status: 'al-re-loop', quien: 'mark-adversarial-result', storyId, repos: pase.hermanos_al_reloop });
  appendLog('gates.log', { name: 'adversarial-pass', storyId, ...(tipo === '5b' ? dondeCorre(corrida) : {}), ...pase });
  if (corrida) {
    corrida.adversarialPasses = [...(corrida.adversarialPasses || []), { ts: nowIso(), ...pase }];
    // El resultado del pase CIERRA el pase, en la misma escritura que la entrada nueva: no hay un
    // instante con el pase anotado y el paso abierto, ni al revés. Una revisión a mano (`--type revision`) no
    // es el pase de la ejecución y no lo toca.
    // Un pase no medido NO lo cierra, y si ya estaba cerrado lo REABRE: el último resultado manda.
    if (tipo === '5b') corrida.deepReviewDone = pase.veredicto !== 'no-medido';
    corrida.lastTouch = nowIso();
    writeMarker(corrida);
    // Un pase que corrió y midió: si la ejecución no tiene un salteo firmado, el registro de autoría no puede decirlo.
    if (tipo === '5b' && corrida.deepReviewDone && !require('./adversarial-skip.js').firmasDelSalteo(corrida).length) quitarSalteoDelRegistro(corrida);
  }
  if (pase.sin_probar) decirLoNoProbado(medicion.sin_probar);
  // un pase con lentes medidas y otras sin medir se completa repitiendo sólo las que faltan, no el pase entero
  if (medicion && !medicion.medido && medicion.ruta && Array.isArray(medicion.lentes_sin_medir) && medicion.lentes_sin_medir.length
    && medicion.lentes_sin_medir.length < require('./adversarial-verdict.js').LENTES_DEL_PASE.length) {
    const dir = path.dirname(medicion.ruta);
    const verdict = homeCommand(pipelineRel('scripts/lib/adversarial-verdict.js'));
    console.error(`ℹ️  marker.js mark-adversarial-result: quedaron sin medir ${medicion.lentes_sin_medir.join(', ')}. No relances el pase entero: corré el mismo pase, sin relanzarlo, con`);
    console.error(`    solo_lentes: ${JSON.stringify(medicion.lentes_sin_medir)} en sus args (los mismos sellos y copias) y su resultado en ${path.join(dir, 'repeticion-del-pase.json')}; después`);
    console.error(`    ${verdict} juntar ${medicion.ruta} ${path.join(dir, 'repeticion-del-pase.json')} --out ${medicion.ruta}`);
    console.error('    y volvé a anotar el resultado con este mismo comando.');
  }
  process.stdout.write(JSON.stringify({ storyId, ...pase }, null, 2) + '\n');
}

/**
 * Las rutas absolutas de las pruebas propias que declara `--in`, resueltas como las resuelve `verificarPruebasPropias`:
 * relativas al repo de la corrida, o `(<repo>) <ruta>` dentro de ese repo. Una que no resuelve queda tal cual: no libera
 * nada, y `verificarPruebasPropias` la rechaza con su motivo.
 */
function rutasDeLasPropias(rutas, marker) {
  let base = (marker && marker.repoPath) || null;
  if (!base) {
    try { base = require('./repo-attrib.js').gitRoot(process.cwd()); } catch (_e) { base = null; }
  }
  base = base || process.cwd();
  const companionLib = require('./companion-repos.js');
  let hermanos = null;
  return rutas.map((ruta) => {
    const conRepo = companionLib.parseRepoPrefixed(ruta);
    if (!conRepo) return path.resolve(base, ruta);
    if (!hermanos) hermanos = companionLib.companionRoots(base, marker && marker.storyPath);
    const { root } = companionLib.resolveRepoRef(conRepo.ref, base, hermanos);
    return root ? path.resolve(root, conRepo.rest) : ruta;
  });
}

/**
 * Las cuatro verificaciones de `--in`. Sale 2 con la ruta y la condición que falló;
 * devuelve las rutas (relativas a su repo) y si no se pudo fechar contra el lanzamiento.
 *
 * 🔴 Las rutas se comparan CANÓNICAS y sin distinguir mayúsculas: `fs.realpathSync` en JS conserva las mayúsculas como vienen y no resuelve una ruta que no
 * existe, así que `/tmp` ↔ `/private/tmp` o `Specs-Repo` ↔ `specs-repo` dejaban afuera al mismo archivo real, y
 * «fuera del repo» se decidía sobre la ruta ESCRITA contra el repo RESUELTO. Mismo criterio que
 * `lib/atdd-order.js adentroDelRepo` (APFS y NTFS no distinguen mayúsculas).
 *
 * La (d) —«se editó en esta corrida después del lanzamiento»— es la unión de dos evidencias: un evento de
 * edición posterior, o la fecha del archivo posterior. `marker.fileEvents` sólo lo escribe el hook de Edit|Write:
 * una prueba escrita con `sed` o un heredoc no deja evento (la misma ceguera que `lib/late-snapshot.js` ya documenta).
 *
 * Base: el repo de la corrida; sin marker (revisión a mano), la raíz git del directorio actual. Una ruta fuera de
 * esa base se acepta si vive en un repo git donde la corrida EDITÓ archivos (story de
 * dos repos) y se anota como `(<repo>) <ruta>`, la forma que usa la story para lo que vive en agent-skills.
 */
function verificarPruebasPropias(rutas, marker, tipo) {
  let base = (marker && marker.repoPath) || null;
  if (!base) {
    try { base = require('./repo-attrib.js').gitRoot(process.cwd()); } catch (_e) { base = null; }
  }
  base = base || process.cwd();
  // La ruta canónica: la real del sistema (`.native` resuelve enlaces Y mayúsculas); si no existe, la real del
  // ancestro que sí existe más el resto tal cual.
  const canon = (p) => {
    let actual = path.resolve(p);
    const resto = [];
    for (;;) {
      try { return path.join(fs.realpathSync.native(actual), ...resto); } catch (e) {
        // Sólo «no existe» sube al ancestro. Otro error (permisos) no es «no existe»: se usa la ruta tal cual y las
        // verificaciones de abajo dicen lo que ven, sin inventar un motivo.
        if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return path.join(actual, ...resto);
      }
      const padre = path.dirname(actual);
      if (padre === actual) return path.join(actual, ...resto);
      resto.unshift(path.basename(actual));
      actual = padre;
    }
  };
  // la ruta canónica sin mayúsculas en todos los sistemas (fs.realpathSync las conserva como vienen, y
  // una prueba anotada con otras mayúsculas se acepta también en Linux), y «adentro» con la regla común
  const clave = (p) => slashPath(canon(p)).toLowerCase();
  const adentro = (k, raiz) => isInside(k, raiz);
  const falla = (ruta, por) => {
    console.error(`marker.js mark-adversarial-result: --in ${ruta}: ${por} — no se anotó nada.`);
    process.exit(2);
  };
  const { isTestPath } = require('./atdd-order.js');
  const repo = canon(base);
  const repoClave = clave(repo);
  // Lo que la corrida tocó: define los repos hermanos aceptables y es la primera evidencia de la (d).
  const tocadasEventos = (marker && Array.isArray(marker.fileEvents) ? marker.fileEvents : []).filter((ev) => ev && ev.path);
  const tocadasRutas = [
    ...tocadasEventos.map((ev) => ev.path),
    ...(marker && Array.isArray(marker.filesTouched) ? marker.filesTouched : []),
  ].map((p) => clave(p));
  const raizGit = (archivo) => {
    const raiz = gitOut(path.dirname(archivo), ['rev-parse', '--show-toplevel']);
    return raiz ? canon(raiz) : null;
  };
  // La (d) sólo existe con un lanzamiento anotado del pase: una revisión a mano no tiene lanzamiento que anotar.
  const lanz = tipo === '5b' && marker && marker.adversarial && typeof marker.adversarial === 'object' ? marker.adversarial : null;
  const desde = lanz ? Date.parse(lanz.launchedAt) : NaN;
  const conFecha = Number.isFinite(desde);
  const editadasDespues = new Set(conFecha
    ? tocadasEventos.filter((ev) => Date.parse(ev.ts) > desde).map((ev) => clave(ev.path))
    : []);
  const en = [];
  // `(<repo>) <ruta>`: la forma que el paso «Pase adversarial» pide escribir para una prueba del repo hermano; sin este caso
  // se tomaría como una ruta relativa al repo («no existe»). <repo> se prueba como hermano declarado, como ruta y
  // como carpeta vecina (lib/companion-repos.js); lo que resuelve pasa por las mismas cuatro verificaciones.
  const companionLib = require('./companion-repos.js');
  const hermanos = companionLib.companionRoots(base, marker && marker.storyPath, {
    onMissing: (nombre, quien) => console.error(`⚠ el repo hermano «${nombre}» que declara ${companionLib.label(quien)}/.tycon/advisors.yaml no está en disco`),
  });
  for (const ruta of rutas) {
    let abs = path.resolve(base, ruta);
    const conRepo = companionLib.parseRepoPrefixed(ruta);
    if (conRepo) {
      const { root, tried } = companionLib.resolveRepoRef(conRepo.ref, base, hermanos);
      if (!root) falla(ruta, `«${conRepo.ref}» no es un repo git que encontré (probé ${tried.join(' · ')})`);
      abs = path.resolve(root, conRepo.rest);
    }
    const k = clave(abs);
    let esArchivo = false;
    try { esArchivo = fs.statSync(abs).isFile(); } catch (_e) { esArchivo = false; }
    // (a) En el repo de la corrida, o en un repo hermano que la corrida editó.
    let raiz = null;
    let prefijo = '';
    if (adentro(k, repoClave)) {
      raiz = repo;
    } else if (esArchivo) {
      const r2 = raizGit(abs);
      const r2Clave = r2 ? clave(r2) : null;
      if (r2Clave && tocadasRutas.some((t) => adentro(t, r2Clave))) {
        raiz = r2;
        prefijo = `(${path.basename(r2)}) `;
      }
    }
    if (!raiz) falla(ruta, `queda fuera del repo (${repo}) y de los repos que esta corrida editó`);
    // (b)
    if (!esArchivo) falla(ruta, 'no existe (o no es un archivo)');
    const rel = path.relative(raiz, canon(abs)).split(path.sep).join('/');
    if (!rel || rel.startsWith('../') || rel === '..') falla(ruta, `queda fuera del repo por un enlace (apunta a ${canon(abs)})`);
    // (c)
    if (!isTestPath(rel)) falla(ruta, 'no es un archivo de prueba (el criterio de isTestPath, el mismo del freno ATDD)');
    // (d) evento posterior, o fecha del archivo posterior (la edición por consola no deja evento).
    if (conFecha) {
      let mtime;
      try { mtime = fs.statSync(abs).mtimeMs; } catch (_e) { mtime = NaN; }
      if (!editadasDespues.has(k) && !(mtime > desde)) {
        falla(ruta, `no se editó después del lanzamiento del pase (${lanz.launchedAt}): ni un evento de edición posterior en esta corrida ni una fecha de modificación posterior`);
      }
    }
    en.push(prefijo + rel);
  }
  if (!conFecha) {
    console.error(`⚠️  marker.js mark-adversarial-result: no pude verificar que se tocaron después del pase: no hay lanzamiento anotado${lanz ? ' con fecha legible' : ''}. Existen, están en el repo y son pruebas; la entrada lleva enSinFecha.`);
  }
  return { en, enSinFecha: !conFecha };
}

// marker.js promote-probe <probe_dir> --file <nombre.txt> --a <ruta del test, relativa al repo>
//
// La prueba con la que el verificador del pase adversarial CONFIRMÓ un hallazgo pasa a la suite
// del repo como prueba de regresión. El verificador la deja en
// `<RUN_DIR>/step-05b-probes/<lente>-<n>/` con `.txt` en el nombre (para que nada la compile
// mientras el pase sigue corriendo); acá se copia a su lugar definitivo, de a UNA, desde el
// orquestador — nunca desde los agentes del pase, que corren en paralelo y romperían la
// compilación si escribieran en el proyecto de tests. Nace en rojo: el arreglo
// del hallazgo la pone en verde y el test-gate del re-loop la corre.
//
// Lo que se niega, con motivo: un destino fuera del repo · un destino que ya existe (una prueba
// de regresión es nueva; pisar una existente es otra cosa) · 🔴 un destino con nombre de probe
// (`ZZProbe*`, `__probe*`): `lib/ledger-honesty.js` lo excluye de la foto de la iteración y el
// pipeline lo trataría como descartable — sería «promover» a un archivo invisible.
function cmdPromoteProbe(probeDir) {
  const argv = process.argv;
  const flag = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const marker = readMarker();
  if (!marker || !marker.repoPath) {
    console.error('marker.js promote-probe: no hay corrida del pipeline en esta sesión (hace falta el repo del marker)');
    process.exit(2);
  }
  const archivo = flag('--file'), destRel = flag('--a');
  if (!probeDir || !archivo || !destRel) {
    console.error('marker.js promote-probe: uso: promote-probe <probe_dir> --file <nombre.txt> --a <ruta del test relativa al repo>');
    process.exit(2);
  }
  const src = path.join(probeDir, archivo);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
    console.error(`marker.js promote-probe: no existe ${src} — ¿el verificador guardó la prueba? (probe_dir del hallazgo)`);
    process.exit(2);
  }
  const repo = path.resolve(marker.repoPath);
  const dest = path.resolve(repo, destRel);
  if (!isInside(dest, repo)) {
    console.error(`marker.js promote-probe: el destino ${dest} queda fuera del repo ${repo}`);
    process.exit(2);
  }
  if (require('./ledger-honesty.js').esProbe(dest)) {
    console.error(`marker.js promote-probe: ${path.basename(dest)} tiene nombre de probe descartable — el pipeline lo ignoraría (ledger-honesty). Dale nombre de test real`);
    process.exit(2);
  }
  if (fs.existsSync(dest)) {
    console.error(`marker.js promote-probe: ${destRel} ya existe — una prueba de regresión es un archivo nuevo; si querés sumarla a uno existente, editalo a mano`);
    process.exit(2);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const reg = { probeDir: path.resolve(probeDir), archivo, dest: posixRelative(repo, dest), ts: nowIso() };
  marker.adversarialRegressions = [...(marker.adversarialRegressions || []), reg];
  marker.lastTouch = nowIso();
  writeMarker(marker);
  // A propósito NO deja línea en gates.log: no es una evaluación de un control (no tiene veredicto),
  // y el tablero contaría un control «adversarial-regresion» sin estado. Queda en el marker —que
  // viaja entero en el volcado de la corrida— y en la línea `adversarial-pass` como `pruebas`.
  process.stdout.write(JSON.stringify({ storyId: marker.storyId, ...reg, promovidas: marker.adversarialRegressions.length }, null, 2) + '\n');
}

module.exports = {
  congelarPase, cmdFreezeAdversarial, cmdMarkAdversarialLaunched, cmdMarkAdversarialSkipped, cmdMarkAdversarialGate,
  anotarPaseDelCarril, cmdMarkAdversarialResult, verificarPruebasPropias, cmdPromoteProbe,
};
