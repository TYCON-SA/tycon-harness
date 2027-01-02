/**
 * marker-adhoc.js — una parte de marker.js: el despachador la carga para sus subcomandos.
 *
 * Responsabilidad: los carriles de arreglo rápido (adhoc).
 *
 * El código viene de marker.js tal cual, salvo tres reescrituras mecánicas: el estado que cambia mientras corre se lee de
 * `estado` (en marker-shared.js), la carpeta y la ruta de marker.js son `SCRIPTS_DIR` y `MARKER_JS`, y los `require`
 * locales van relativos a esta carpeta.
 */
const {
  ADHOC_CUPO_MAX, ADHOC_MOTIVO_MAX, DATOS_TEXTO, DATOS_VALORES, MARKER_JS,
  PROPIA, SCRIPTS_DIR, STALE_HOURS, STATE_DIR, anotarFirma, appendLog,
  avisarOficina, citar, cupoAlDeclarar, estado, fs, nowIso, os, path,
  sessionLiveness, syncSessionState, untilIso, warnPastUntil,
} = require('./marker-shared.js');
const { relativeInside, spawnGit } = require('./path-resolver.js');

// ── el número del carril de cada comando (@story-10.34 B4) ───────────────────────────────────────────────────────────
//
// Una sesión puede llevar varios caminos cortos, uno por copia, cada uno con su número (story-gate-io.js, el almacén).
// Cada comando elige el carril UNA vez, por `--repo` si viene o si no por la carpeta del proceso, y de ahí para abajo lo
// del carril (leerlo, escribirlo, su pase, su estante, su permiso) va con ese número. Lo de la sesión (los registros, la
// firma, la cadena de retomadas, su vida, `.toma-negada`) sigue con `estado.SID`. Con un solo carril, su número es el de
// la sesión: todo como siempre.

/**
 * La carpeta con que el comando elige su carril: la de `--repo`, si viene, o la del proceso. `soloCarpeta`: el valor
 * cuenta sólo si es una carpeta que existe (en `adhoc test`, `--repo` es el nombre de un repo del carril). Lo que va
 * después de `--` es de otro comando (el de las pruebas de `adhoc test`): su `--repo` no elige el carril.
 */
function carpetaDelComando({ soloCarpeta = false } = {}) {
  const fin = process.argv.indexOf('--');
  const i = process.argv.indexOf('--repo');
  const v = i >= 0 && (fin < 0 || i < fin) ? process.argv[i + 1] : null;
  if (typeof v !== 'string' || !v || v.startsWith('--')) return process.cwd();
  const abs = path.resolve(v);
  if (soloCarpeta) { try { if (!fs.statSync(abs).isDirectory()) return process.cwd(); } catch (_) { return process.cwd(); } }
  return abs;
}

// La pregunta de abrir lleva lo que el control de datos ya midió sólo si entra entera: el registro de la firma guarda el
// resumen hasta 200 letras, y con eso el cuadro no la corta. Si no entra, el click de los datos queda para guardar
const TOPE_DE_LA_PREGUNTA = 200;

/** Los hallazgos medidos al abrir, en castellano y sin rutas: «da permisos en la base (7 renglones)». */
function textoDeLosDatos(medido) {
  const cuenta = new Map();
  for (const h of medido.hallazgos) cuenta.set(h.says, (cuenta.get(h.says) || 0) + 1);
  return [...cuenta].map(([dice, n]) => `${dice} (${n} ${n === 1 ? 'renglón' : 'renglones'})`).join('; ');
}

/**
 * Lo que el control de datos encuentra al abrir (T-2136 §2 A), contra las bases que el carril va a anotar: las que ya
 * tiene el carril de esta copia y, para cada repo nuevo de la lista, la que se trae ahora. `{ bases, medido }`: `medido`
 * es lo de `datosAlAbrir` del freno de guardar. Sin nada que la lista ya haya cambiado, su `huella` es null.
 */
function medirDatosAlAbrir({ allowedFiles, previo }) {
  const adhocBase = require('./adhoc-base.js');
  let a = { allowedFiles, files: [], bases: { ...((previo && previo.bases) || {}) } };
  const repos = [...new Set(allowedFiles.map(adhocBase.raizDe).filter(Boolean))];
  // los avisos de la base (sin red, «sin traer») los dice quien abre: la base que trae esta medida ya no los repite
  const avisos = [];
  for (const repo of repos) { const b = adhocBase.conBase(a, repo); a = b.adhoc; if (b.aviso) avisos.push(b.aviso); }
  return { bases: a.bases, avisos, medido: adhocBase.datosAlAbrir(a, repos) };
}

/** ¿El modo que lleva el carril prende esa casilla? El arreglo de un rojo de la CI no mira el modo. */
const prendeElModo = (carril, casilla) => Boolean(carril && !carril.ciRojo && require('./run-mode.js').checkOn(carril, casilla));

/** El evento de trabajo del arnés, el mismo que usa una historia. Tira si no está o no carga. */
function eventoDeTrabajo() {
  const h = require('./pipeline-shared.js').harnessWorkSignal();
  if (h && h.ws) return h.ws;
  throw new Error(h ? `el evento de trabajo del arnés no carga: ${h.loadError}` : 'el arnés de esta máquina no trae el evento de trabajo');
}

/**
 * El registro de horas de un arreglo sin historia, si su modo lo prende: el evento de trabajo del arnés (`start`, `stop`, o
 * `entry`, que pregunta si hay una entrada abierta). Lo que tiene que hacer el agente se imprime. Nunca frena. Vuelve lo
 * que contestó la herramienta, o null si el modo no las prende o la organización no eligió ninguna.
 */
function horasDelArreglo(evento, carril) {
  if (!prendeElModo(carril, 'time_tracking')) return null;
  let r;
  try {
    r = eventoDeTrabajo().emit(evento, { storyId: `arreglo-${String(require('./adhoc-base.js').idDelCarril(carril)).slice(0, 8)}`,
      title: String(carril.reason), repo: String(carril.cwd), sessionId: estado.SID });
  } catch (e) { r = { ran: true, result: {}, warnings: [`horas: falló (${e.message}); sigo sin registrar`] }; }
  if (evento !== 'entry') {
    for (const w of r.warnings) console.error(`⚠️  ${w}`);
    if (r.result.action) console.error(`Horas: ${r.result.action}${evento === 'start' ? '. Después repetí adhoc actions: comprueba que quedó anotada' : ''}`);
  }
  return r.ran || r.warnings.length ? r : null;
}

/**
 * Al correr `adhoc actions`: abre las horas, si no se abrieron, y anota para el pedido si quedaron abiertas. Una que falló
 * se vuelve a pedir la próxima vez. La que abre el agente con su herramienta cuenta cuando está anotada. Vuelve desde cuándo
 * corren, o null.
 */
function abrirLasHoras(carril) {
  const { laneHours } = require('./extra-actions.js');
  if (!carril.horas) {
    const r = horasDelArreglo('start', carril);
    if (!r) return null;
    // toda falla del evento de trabajo termina diciendo que no se registró; sus otros avisos, no
    const fallo = r.warnings.some((w) => /sin registrar|no registro nada|se trata como ninguna/.test(w));
    laneHours(carril, fallo ? 'no se abrió el registro de horas: la herramienta falló' : r.result.action ? 'no consta que se abriera el registro de horas' : null);
    if (fallo) return null;
  }
  const abierta = horasDelArreglo('entry', carril);
  if (abierta && abierta.result.entryId) laneHours(carril, null);
  return carril.horas || nowIso();
}

/** ¿El modo prende las horas y la organización eligió con qué? Una elección que no se puede usar cuenta: el pedido dice que faltan. */
function correnLasHoras(carril) {
  if (!prendeElModo(carril, 'time_tracking')) return false;
  try { const c = eventoDeTrabajo().chosen(); return Boolean(c.manifest || c.warning); } catch (_) { return true; }
}

/** Las acciones extra del modo del carril, una por renglón: `[{ paso, momento, action, stop_on_fail }]`. */
function accionesDelCarril(carril) {
  return Object.entries((!carril.ciRojo && carril.workMode && carril.workMode.acciones) || {})
    .flatMap(([clave, filas]) => { const [paso, momento] = clave.split('.'); return filas.map((f) => ({ paso, momento, ...f })); });
}

/** Lo que el modo corre en el arreglo y con qué comando, en una frase; null si no trae nada de eso. */
function loQueCorreElModo(carril) {
  const acciones = accionesDelCarril(carril).length;
  const corre = [...(acciones ? [`${acciones} ${acciones === 1 ? 'acción extra' : 'acciones extra'}`] : []), ...(correnLasHoras(carril) ? ['el registro de horas'] : [])];
  return corre.length ? `por el modo «${carril.workMode.nombre || carril.workMode.id}»: ${corre.join(' y ')}. Corré ${require('./open-runs.js').markerEstable(os.homedir())} adhoc actions al empezar y antes de guardar.` : null;
}

/** Cuando el modo entra al arreglo: el pedido nombra lo que pide y nadie corrió, hasta que corra. */
const anotarLoQueCorre = (carril) => require('./extra-actions.js').laneOpened(carril, { tool: correnLasHoras(carril) });

/**
 * `adhoc actions`: abre las horas del arreglo y corre las acciones extra que le tocan ahora (extra-actions.js
 * `laneMoments`). Sale 5 si una «frena si falla» no salió bien: hasta que salga, no guarda.
 */
function cmdAdhocActions(io) {
  const el = carrilDelComando(io, 'actions');
  if (!el || !el.carril) { console.error('marker.js adhoc actions: esta sesión no tiene un camino corto abierto.'); process.exit(1); }
  const { numero, carril } = el;
  const horas = abrirLasHoras(carril);
  io.writeAdhoc(STATE_DIR, numero, { ...carril, ...(horas ? { horas } : {}), lastTouch: nowIso() });
  const { lineas, frenada } = require('./extra-actions.js').laneRun(carril, { numero, log: (l) => appendLog('gates.log', l) });
  process.stdout.write(`${lineas.join('\n') || (accionesDelCarril(carril).length ? 'no hay acciones extra que correr ahora' : 'el modo de este camino corto no trae acciones extra')}\n`);
  process.exit(frenada ? 5 : 0);
}

/**
 * Lo que el camino corto que se abre va a pedir antes de guardar, además de las pruebas, en un solo texto (T-2136): las
 * firmas y de quién, si pide revisores y pase, y por qué regla y qué archivo. El control de datos se mide con el cambio
 * escrito: el texto dice qué archivos mira y que puede pedir otro click, sin prometer que no lo pida.
 */
function textoDeLoQuePide({ obj, riesgo, relLista, cwd }) {
  const LISTA = require('./adhoc-list.js');
  // quién abrió: sin persona, el texto no dice que firmó una («avisado»: riesgo bajo, abierto con aviso)
  const abrir = obj.via === 'delegacion' ? 'la de abrirlo, ya dada por la coordinadora, por delegación'
    : obj.via === 'avisado' ? 'ninguna para abrirlo: se abrió sin firma, con aviso a la persona, por ser de riesgo bajo'
      : `la de abrirlo, ya dada por una persona${obj.via ? ` (${obj.via})` : ''}`;
  const deCodigo = relLista.filter((f) => require('./story-gate.js').isCodeFile(f));
  // lo que suma el modo que lleva (mode-owed.js, lo mismo que mira el freno de guardar), y lo que todavía no corre
  const MO = require('./mode-owed.js');
  const delModo = MO.debe(obj);
  const pide = delModo ? delModo.pasos.map(require('./run-mode.js').stepName) : [];
  const corre = loQueCorreElModo(obj);
  const nombrados = `${deCodigo.slice(0, 4).join(', ')}${deCodigo.length > 4 ? ` y ${deCodigo.length - 4} más` : ''}`;
  const renglones = ['Lo que este camino corto va a pedir antes de guardar:',
    `· firmas: ${abrir}.${deCodigo.length ? ` Además, estos archivos los mira el control de datos (${nombrados}), y puede pedir un segundo click tuyo (adhoc allow-data-change) si no los puede medir o si cambian de dónde sale un dato o quién lo ve.` : ''}`,
    riesgo
      ? `· revisores y pase: por ${LISTA.textoDelRiesgo(riesgo, { cwd })}, pide los revisores (pipeline.js advisors --adhoc) y el pase si su portón lo decide con lo escrito: pipeline.js deep-review-gate --adhoc lo dice, correlo al terminar de escribir.`
      : `· revisores y pase: ${pide.length ? 'por riesgo ' : ''}no los pide, la lista no tiene nada de riesgo alto. Si al guardar la rama lleva algo de riesgo alto, el freno lo dice.`,
    ...(pide.length ? [`· por el modo «${delModo.modo}»: ${pide.join(', ')}.`] : []),
    ...(require('./storyless-plan.js').pidePlan(obj.workMode) ? [`· antes de tocar código, por el modo «${delModo.modo}»: un plan aprobado por una persona. El freno de edición dice dónde se escribe y cómo se aprueba.`] : []),
    ...(corre ? [`· ${corre}`] : []),
    ...(MO.aviso(obj) ? [`· ${MO.aviso(obj)}`] : [])];
  return renglones.join('\n');
}

/**
 * Los carriles de la sesión que sobran:uno de `trabajos/` de la misma copia que el primero (lo deja una vuelta a una
 * versión anterior que abrió otro en el primer lugar). Gana el primero; éstos los nombra `adhoc get` y los borra el
 * próximo `adhoc set` o `adhoc clear` en esa copia. Un carril vigente no sobra junto a un primero vencido: con el mismo
 * criterio que el freno de copias compartidas de `adhoc set` (que compara sólo con los vigentes), es otro carril de la
 * sesión. Uno vencido de la misma copia que el primero sobra igual.
 */
function sobrantesDe(io, sesion, carriles = io.carrilesQueLleva(STATE_DIR, sesion, { todos: true }).carriles) {
  const s = io.sesionDelNumero(sesion);
  const primero = carriles.find((c) => c.numero === s);
  if (!primero) return [];
  const suyas = io.copiasDelCarril(primero.carril);
  return carriles.filter((c) => c !== primero && (primero.vigente || !c.vigente)
    && io.copiasDelCarril(c.carril).some((x) => suyas.some((y) => y.clave === x.clave)));
}

/**
 * Borra los sobrantes de la sesión y lo anota; lo que no puede borrar lo dice y sigue. `lista`: los ya calculados, para
 * quien borró el primero antes (sin el primero, `sobrantesDe` ya no los encuentra).
 */
function borrarSobrantes(io, sesion, comando, lista = sobrantesDe(io, sesion)) {
  for (const c of lista) {
    try {
      io.borrarCarril(STATE_DIR, c.numero);
      appendLog('adhoc.log', { kind: 'ADHOC_LEFTOVER_CLEARED', carril: c.numero, reason: c.carril.reason || null });
    } catch (e) { console.error(`⚠ marker.js adhoc ${comando}: no pude borrar el camino corto que sobra ${c.archivo} (${e.code || e.message}).`); }
  }
}

/**
 * `adhoc clear` sin un carril legible de la carpeta y con carriles de la sesión que no se leen: los borra y lo dice (sale
 * 0), así la sesión no queda trabada. La carpeta de sus carriles sin leer no se puede cerrar: sale 1 y la nombra.
 * `siguen`: los carriles legibles de la sesión, que no se tocan y se nombran.
 */
function cerrarIlegibles(io, sesion, ilegibles, siguen = []) {
  const carpeta = ilegibles.find((f) => !f.endsWith('.json'));
  if (carpeta) {
    console.error(`marker.js adhoc clear: no pude leer ${carpeta}: sin saber qué caminos cortos tiene la sesión ahí, no cerré ninguno. Arreglá el permiso de esa carpeta y corré adhoc clear de nuevo.`);
    process.exit(1);
  }
  const numeroDe = (f) => (f === io.archivoDelCarril(STATE_DIR, sesion) ? sesion : `${sesion}${io.SEPARADOR_DE_COPIA}${path.basename(f, '.json')}`);
  const borrados = [];
  let fallo = false;
  for (const f of ilegibles) {
    const numero = numeroDe(f);
    require('./adhoc-foreign-save.js').borrarPermiso(STATE_DIR, numero);
    try {
      io.borrarCarril(STATE_DIR, numero);
      borrados.push(f);
    } catch (e) {
      fallo = true;
      console.error(`marker.js adhoc clear: no pude borrar ${f} (${e.code || e.message}); ese camino corto sigue abierto.`);
    }
  }
  if (borrados.length) console.error(`marker.js adhoc clear: cerré ${borrados.length === 1 ? 'el camino corto que no se leía' : 'los caminos cortos que no se leían'}: ${borrados.join(', ')}.`);
  if (siguen.length) console.error(`marker.js adhoc clear: sigue${siguen.length === 1 ? '' : 'n'} abierto${siguen.length === 1 ? '' : 's'}, de otra copia: ${siguen.map((c) => `${c.archivo} («${c.carril.reason || ''}»)`).join('; ')}.`);
  avisarOficina();
  appendLog('adhoc.log', { kind: 'ADHOC_CLEAR', carriles: borrados.map(numeroDe), reason: null, files: 0, sinMedir: 'declaración ilegible' });
  syncSessionState(estado.SID);
  if (fallo) process.exit(1);
  process.stdout.write('adhoc: cleared\n');
  process.exit(0);
}

/**
 * El carril del comando: `{ numero, carril }` (vigente), null si la sesión no lleva ninguno, o sale con 2 y el problema
 * si lleva varios y la carpeta no es de uno (corré el comando desde su copia, o con --repo).
 */
function carrilDelComando(io, comando, { carpeta = carpetaDelComando(), sesion = estado.SID } = {}) {
  const el = io.carrilDeLaSesion(STATE_DIR, sesion, { cwd: carpeta });
  if (el && el.problema) {
    console.error(`marker.js adhoc ${comando}: ${el.problema}.`);
    process.exit(2);
  }
  return el;
}

/** ` --repo <carpeta de la lista>` para repetir un comando, sólo si la sesión lleva más de un carril. */
function repoParaRepetir(io, carril, sesion = estado.SID) {
  if (!carril || !carril.cwd || io.carrilesQueLleva(STATE_DIR, sesion).carriles.length < 2) return '';
  return ` --repo ${citar(carril.cwd)}`;
}

/**
 * `adhoc clear-orphan [--only] <sesión>`: los carriles vencidos de una sesión que ya no vive. Con `<sesión>~<copia>`,
 * sólo ése; con la sesión, todos los suyos; con `--only`, sólo el del número tal cual (con la sesión, su primer carril):
 * así se cierra cada carril por su número, como los lista finished-open.js.
 */
function cmdAdhocClearOrphan(sid) {
  const resto = process.argv.slice(process.argv.indexOf('clear-orphan') + 1);
  const solo = resto.includes('--only');
  if (solo) sid = resto.find((x) => x !== '--only');
  if (!sid) {
    console.error('marker.js adhoc clear-orphan: falta el id de la sesión — uso: adhoc clear-orphan <sessionId>');
    process.exit(2);
  }
  const io = require('./story-gate-io.js');
  // El id se compara ya saneado, igual que el nombre del archivo: un id con separadores no esquiva las comprobaciones.
  sid = String(sid).replace(/[/\\]/g, '_');
  const sesion = io.sesionDelNumero(sid);
  const deny = (motivo, code = 3) => {
    appendLog('adhoc.log', { kind: 'ADHOC_CLEAR_ORPHAN_DENIED', sessionId: sid, motivo, by: estado.SID });
    console.error(`marker.js adhoc clear-orphan: no se borró — ${motivo}`);
    process.exit(code);
  };
  if (sesion === String(estado.SID).replace(/[/\\]/g, '_')) deny('es el ad-hoc de esta misma sesión: se termina con `marker.js adhoc clear`');
  // los archivos a borrar: el del número pedido, o todos los de la sesión (también los que no se leen)
  let archivos;
  if (sid !== sesion || solo) archivos = fs.existsSync(io.archivoDelCarril(STATE_DIR, sid)) ? [{ numero: sid, archivo: io.archivoDelCarril(STATE_DIR, sid) }] : [];
  else {
    const { carriles, ilegibles } = io.carrilesQueLleva(STATE_DIR, sesion, { todos: true });
    const numeroDe = (f) => (f === io.archivoDelCarril(STATE_DIR, sesion) ? sesion : `${sesion}${io.SEPARADOR_DE_COPIA}${path.basename(f, '.json')}`);
    archivos = [...carriles.map((c) => ({ numero: c.numero, archivo: c.archivo })),
      ...ilegibles.filter((f) => f.endsWith('.json')).map((f) => ({ numero: numeroDe(f), archivo: f }))];
    const carpetaIlegible = ilegibles.find((f) => !f.endsWith('.json'));
    if (carpetaIlegible) deny(`no pude leer ${carpetaIlegible}: sin saber qué caminos cortos tiene la sesión, no borro ninguno`);
  }
  if (!archivos.length) deny('no hay ad-hoc de esa sesión: no se borró nada', 1);
  const live = sessionLiveness(sesion);
  if (live.unknown) deny(`no pude verificar que la sesión no esté viva (${live.unknown})`);
  if (live.alive) deny(`la sesión está viva (pid ${live.pid})`);
  const leidos = archivos.map((x) => {
    let a = null;
    try { a = JSON.parse(fs.readFileSync(x.archivo, 'utf8')); } catch (_e) { a = null; }
    const reason = a && typeof a === 'object' ? a.reason || null : '(ilegible)';
    // La última vez tocado: la primera fecha legible entre lastTouch y declaredAt; sin ninguna, la del archivo.
    let touched = [a && a.lastTouch, a && a.declaredAt].map((v) => Date.parse(v)).find(Number.isFinite);
    if (touched === undefined) {
      try { touched = fs.statSync(x.archivo).mtimeMs; } catch (e) { deny(`no pude leer la fecha del ad-hoc: ${e.message}`); }
    }
    return { ...x, reason, touched };
  });
  // uno que todavía no venció frena todos: se borran juntos o ninguno
  for (const x of leidos) {
    const until = x.touched + STALE_HOURS * 3600 * 1000;
    if (Date.now() < until) {
      const d = new Date(until);
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      deny(`${leidos.length > 1 ? `el de ${x.numero} ` : ''}lleva menos de ${STALE_HOURS} h sin tocarse: se podrá después de las ${hhmm} del ${d.toISOString().slice(0, 10)}`);
    }
  }
  // appendLog no frena si no puede escribir: se mira que la línea haya quedado y, si no, se avisa.
  const logFile = path.join(STATE_DIR, 'adhoc.log');
  const size = () => { try { return fs.statSync(logFile).size; } catch (_e) { return -1; } };
  for (const x of leidos) {
    try { fs.unlinkSync(x.archivo); } catch (e) { deny(`no pude borrar ${x.archivo}: ${e.message}`, 1); }
    if (x.numero !== sesion) { try { fs.rmdirSync(path.dirname(x.archivo)); } catch (_e) { /* quedan otros carriles de la sesión */ } }
    const before = size();
    appendLog('adhoc.log', { kind: 'ADHOC_CLEAR_ORPHAN', sessionId: sesion, ...(x.numero !== sesion ? { carril: x.numero } : {}), reason: x.reason, lastTouch: new Date(x.touched).toISOString(), by: estado.SID });
    if (size() <= before) console.error(`marker.js adhoc clear-orphan: ⚠ se borró, pero no pude dejar la constancia en ${logFile}`);
  }
  avisarOficina(sesion);
  syncSessionState(sesion);
  for (const x of leidos) process.stdout.write(`adhoc: borrado el de la sesión ${sesion}${x.numero !== sesion ? ` en ${x.numero}` : ''} («${x.reason}»)\n`);
  process.exit(0);
}

/**
 * `adhoc allow-data-change --changed "<qué cambió>" --recommends <pasar|historia|descartar> --why "<por qué>"`: lo que
 * sigue a un freno de los datos (save-brake.js `frenoDeDatos`, que lo anotó en el carril). `pasar` pide la firma
 * `adhoc-lane:datos`, que aprueba sólo el click del dueño (o su terminal), y anota el click sobre la huella de ese freno;
 * `historia` y `descartar` no firman: dicen qué hacer. Ante la duda, historia.
 */
function cmdAdhocAllowDataChange(io) {
  const args = process.argv.slice(4);
  const v = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--terminal') continue;
    // `--repo <carpeta>`: con varios caminos cortos en la sesión, de qué copia es el freno (@story-10.34 B4)
    if (a === '--for-session' || a === '--repo') { i++; continue; }
    const clave = { '--changed': 'changed', '--recommends': 'recommends', '--why': 'why' }[a];
    if (!clave) { console.error(`marker.js adhoc allow-data-change: no conozco «${String(a).slice(0, 60)}».`); process.exit(2); }
    v[clave] = String(args[++i] == null ? '' : args[i]).trim();
  }
  const uso = 'Uso: marker.js adhoc allow-data-change --changed "<qué cambió, en una frase>" --recommends <pasar|historia|descartar> --why "<por qué>"';
  if (!v.recommends) { console.error(`marker.js adhoc allow-data-change: falta --recommends (pasar, historia o descartar). Si no sabés por qué es un falso positivo, es historia.\n  ${uso}`); process.exit(2); }
  if (!['pasar', 'historia', 'descartar'].includes(v.recommends)) { console.error(`marker.js adhoc allow-data-change: --recommends es pasar, historia o descartar.\n  ${uso}`); process.exit(2); }
  if (!v.changed) { console.error(`marker.js adhoc allow-data-change: falta --changed: qué cambió de verdad, en una frase.\n  ${uso}`); process.exit(2); }
  if (!v.why) { console.error(`marker.js adhoc allow-data-change: falta --why: por qué lo recomendás.\n  ${uso}`); process.exit(2); }
  for (const k of ['changed', 'why']) {
    if (v[k].length > ADHOC_MOTIVO_MAX) { console.error(`marker.js adhoc allow-data-change: --${k} de hasta ${ADHOC_MOTIVO_MAX} caracteres: el cuadro no muestra más.`); process.exit(2); }
  }
  const elegido = carrilDelComando(io, 'allow-data-change');
  const a = elegido && elegido.carril;
  if (!a) { console.error('marker.js adhoc allow-data-change: no hay un camino corto abierto en esta sesión.'); process.exit(1); }
  const CARRIL = elegido.numero;
  const f = a.frenoDatos;
  if (!f || !f.huella) { console.error('marker.js adhoc allow-data-change: no hay un freno de datos que destrabar en este carril: lo anota el freno de guardar cuando frena.'); process.exit(1); }
  if (a.datosPermitido && a.datosPermitido.huella === f.huella) { process.stdout.write('adhoc: una persona ya dejó pasar este cambio; guardá como siempre.\n'); process.exit(0); }
  if (v.recommends === 'historia') {
    process.stdout.write([
      'Escribí la historia: un cambio que cambia de dónde sale un dato o quién lo ve no es camino corto, aunque sea corto.',
      `  1. Cerrá el carril: node ${citar(MARKER_JS)} adhoc clear (lo tocado queda en la copia de trabajo, sin guardar).`,
      '  2. Creá la historia con la skill tycon-create-story, con lo que cambió y quién tiene que poder verlo.',
    ].join('\n') + '\n');
    process.exit(0);
  }
  if (v.recommends === 'descartar') {
    // sólo los archivos del carril, cada uno contra la base que usa su repo; lo que no es del carril no se toca. Vuelve a
    // la base lo que la base tiene; lo que no tiene es nuevo del carril, aunque ya esté guardado en la rama. Lo que no se
    // puede saber no se manda a borrar. Los repos son los del carril y los que midió el freno
    const base = require('./adhoc-base.js');
    const medida = base.medirLoPropio(a, { repos: Array.isArray(f.repos) ? f.repos : [] });
    // lo propio, como lo cuenta el tope sin mirar si es implementación: lo sin seguir de otra sesión no entra
    const porRepo = base.rutasDe(medida, a, { como: 'propio' });
    const lineas = ['Descartá lo del carril: vuelven a su base sólo estos archivos, y después se cierra el carril.'];
    for (const m of medida.avisos) lineas.push(`  ⚠ ${m}`);
    // un repo que no se pudo medir: lo anotado ahí queda como «no pude saber», nunca para borrar
    for (const repo of medida.sinMedir) {
      for (const f of [...(a.files || []), ...(a.rutas || [])]) {
        const rel = relativeInside(repo, String(f));
        if (rel) lineas.push(`  ⚠ no pude saber si ${path.join(repo, rel)} está en la base: miralo a mano antes de restaurarlo o borrarlo.`);
      }
    }
    // con tope propio: la lista del árbol entero (`ls-tree -r`) pasa 1 MiB en un repo grande, y sin él Node la corta
    const gitDe = (repo, args) => spawnGit(repo, args, { timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
    const okDe = (r) => !r.error && r.status === 0;
    // las reglas de ignorar de la base, no las de hoy: el carril pudo cambiar un .gitignore. Sus .gitignore se copian a
    // una carpeta aparte, que hace de árbol del repo; las exclusiones del repo y de la máquina valen igual. Lo que git
    // sigue (está en el índice) no cuenta como ignorado. Devuelve true, false o null (no se pudo saber)
    const carpetas = [];
    const reglasDeLaBase = new Map();
    const ignoradoEnLaBase = (repo, sha, rel) => {
      if (!reglasDeLaBase.has(repo)) {
        let reglas = null;
        const gd = gitDe(repo, ['rev-parse', '--absolute-git-dir']);
        const ls = gitDe(repo, ['ls-tree', '-r', '-z', '--name-only', sha]);
        if (okDe(gd) && okDe(ls)) {
          const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'descartar-'));
          carpetas.push(dir);
          reglas = { gitDir: gd.stdout.trim(), dir };
          for (const f of ls.stdout.split('\0').filter((x) => x === '.gitignore' || x.endsWith('/.gitignore'))) {
            const b = gitDe(repo, ['cat-file', 'blob', `${sha}:${f}`]);
            if (!okDe(b)) { reglas = null; break; }
            fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
            fs.writeFileSync(path.join(dir, f), b.stdout);
          }
        }
        reglasDeLaBase.set(repo, reglas);
      }
      const reglas = reglasDeLaBase.get(repo);
      if (!reglas) return null;
      // «./» delante: un nombre que empieza con «:» no se lee como instrucción de git
      const ig = gitDe(reglas.dir, ['--git-dir', reglas.gitDir, '--work-tree', reglas.dir, 'check-ignore', '-q', '--', `./${rel}`]);
      return ig.error || (ig.status !== 0 && ig.status !== 1) ? null : ig.status === 0;
    };
    // la ruta es un nombre, no un patrón: «src/[id].ts» no nombra src/i.ts
    const enElIndice = (repo, rel) => { const r = gitDe(repo, ['--literal-pathspecs', 'ls-files', '-z', '--', rel]); return okDe(r) ? r.stdout.split('\0').includes(rel) : null; };
    try {
      for (const repo of Object.keys(porRepo)) {
        const { sha } = medida.porRepo[repo].base;
        // un archivo movido entra con sus dos rutas: la de la base vuelve y la nueva, si la base no la tiene, se borra. La
        // ruta de la base sale del diff contra la base (movido dos veces, la medida trae la del medio)
        const delCarril = new Set(porRepo[repo]);
        const rels = new Set(delCarril);
        const movidos = [];
        for (const c of medida.porRepo[repo].cambios || []) if (c.vieja && (delCarril.has(c.ruta) || delCarril.has(c.vieja))) movidos.push([c.vieja, c.ruta]);
        if (sha) {
          const d = gitDe(repo, ['-c', 'core.quotepath=false', 'diff', '-z', '-M', '--name-status', sha, '--']);
          if (okDe(d)) {
            const t = d.stdout.split('\0');
            for (let i = 0; i < t.length - 2; i++) if (/^R\d*$/.test(t[i]) && (delCarril.has(t[i + 2]) || delCarril.has(t[i + 1]))) { movidos.push([t[i + 1], t[i + 2]]); i += 2; }
          }
        }
        for (const [vieja, nueva] of movidos) { rels.add(vieja); rels.add(nueva); }
        if (!rels.size) continue;
        // un movimiento que sólo cambia mayúsculas, en un disco que no las distingue: las dos rutas son el mismo archivo.
        // Se devuelve el nombre con git mv y después el contenido con el checkout; la ruta nueva no se borra
        const ignoraMayusculas = gitDe(repo, ['config', '--bool', 'core.ignorecase']).stdout.trim() === 'true';
        const deMayusculas = ignoraMayusculas ? movidos.filter(([v, n]) => v !== n && v.toLowerCase() === n.toLowerCase()) : [];
        for (const [, n] of deMayusculas) rels.delete(n);
        const enLaBase = [];
        const nuevos = [];
        const nuevosEnGit = [];
        const ignorados = [];
        const sinSaber = [];
        for (const rel of [...rels].sort()) {
          if (!sha) { sinSaber.push(rel); continue; }
          const r = gitDe(repo, ['--literal-pathspecs', 'ls-tree', '-z', '--name-only', sha, '--', rel]);
          if (!okDe(r)) { sinSaber.push(rel); continue; }
          if (r.stdout.split('\0').includes(rel)) { enLaBase.push(rel); continue; }
          // lo que git sigue se borra con git, para que no quede preparado y un commit lo vuelva a agregar
          const indice = enElIndice(repo, rel);
          if (indice === null) { sinSaber.push(rel); continue; }
          if (indice) { nuevosEnGit.push(rel); continue; }
          // lo que la base ignora no está en ella aunque existiera antes del carril (un .env): git no lo puede devolver
          const ig = ignoradoEnLaBase(repo, sha, rel);
          if (ig === null) sinSaber.push(rel);
          else (ig ? ignorados : nuevos).push(rel);
        }
        for (const [v, n] of deMayusculas) if (enLaBase.includes(v)) lineas.push(`  git -C ${citar(repo)} mv -f -- ${citar(n)} ${citar(v)}`);
        if (enLaBase.length) lineas.push(`  git -C ${citar(repo)} checkout ${citar(sha)} -- ${enLaBase.map((r) => citar(`:(literal)${r}`)).join(' ')}`);
        if (nuevos.length) lineas.push(`  archivos nuevos del carril, para borrar: ${nuevos.map((r) => citar(path.join(repo, r))).join(' ')}`);
        if (nuevosEnGit.length) lineas.push(`  git -C ${citar(repo)} rm -q -f -- ${nuevosEnGit.map((r) => citar(`:(literal)${r}`)).join(' ')}   # archivos nuevos del carril que git sigue, para borrar`);
        for (const rel of ignorados) lineas.push(`  ⚠ ${path.join(repo, rel)}: git lo ignora y no lo puede devolver (pudo existir antes del carril): no lo borres; deshacé a mano lo que le cambiaste.`);
        for (const rel of sinSaber) lineas.push(`  ⚠ no pude saber si ${path.join(repo, rel)} está en la base: miralo a mano antes de restaurarlo o borrarlo.`);
      }
    } finally {
      for (const dir of carpetas) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* una carpeta temporal que quedó */ } }
    }
    lineas.push(`  Después: node ${citar(MARKER_JS)} adhoc clear`);
    process.stdout.write([...new Set(lineas)].join('\n') + '\n');
    process.exit(0);
  }
  const ow = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  const ss = require('./source-signals.js');
  const h = Array.isArray(f.hallazgos) && f.hallazgos[0];
  const { enUnRenglon } = require('./adhoc-screen.js');
  const r = ow.exigir({ firma: 'adhoc-lane:datos', argv: process.argv.slice(1),
    resumen: enUnRenglon(`dejar pasar el freno de los datos de la sesión ${estado.SID}${h ? `: ${ss.descripcion(h)}` : ''} · qué cambió: «${v.changed}» · la sesión recomienda pasar, porque «${v.why}»`),
    propia: PROPIA, anotar: anotarFirma });
  if (r.codigo !== 0) {
    console.error(`🔒 marker.js adhoc allow-data-change: una persona no lo dejó pasar — ${r.motivo}`);
    console.error('   Lo deja pasar sólo el click de una persona, en esta pestaña o en la de la coordinadora: pedíselo a ella con la pregunta que te da el freno. En Codex, que no tiene cuadro, lo corre ella en su terminal:');
    console.error(`     node ${citar(MARKER_JS)} adhoc allow-data-change --changed ${citar(v.changed)} --recommends pasar --why ${citar(v.why)} --terminal --for-session ${citar(estado.SID)}${repoParaRepetir(io, a)}`);
    process.exit(r.codigo === 2 ? 2 : 1);
  }
  if (!['click', 'terminal'].includes(r.via)) {
    console.error(`🔒 marker.js adhoc allow-data-change: esto lo aprueba sólo el click de una persona, y volvió por ${r.via}; no anoté nada.`);
    process.exit(1);
  }
  const at = nowIso();
  io.writeAdhoc(STATE_DIR, CARRIL, { ...a, datosPermitido: { huella: f.huella, hallazgos: (f.hallazgos || []).slice(0, 5), cambio: v.changed, recomienda: v.recommends, porque: v.why, via: r.via, by: r.sesion || estado.SID, at } });
  appendLog('adhoc.log', { kind: 'ADHOC_DATA_ALLOWED', huella: f.huella, senal: h ? h.id : null, archivo: h ? `${h.file}${h.line ? `:${h.line}` : ''}` : null,
    cambio: v.changed, recomienda: v.recommends, porque: v.why, via: r.via, by: r.sesion || estado.SID });
  process.stdout.write('adhoc: una persona dejó pasar este cambio de datos; guardá como siempre. Si el carril toca otra señal, frena de nuevo.\n');
  process.exit(0);
}

/**
 * `adhoc allow-foreign-save`: lo que sigue al freno de un guardado ajeno al carril (save-brake.js `guardadoAjeno`, que
 * anotó el pedido). Muestra entero lo que guarda y pide la firma `adhoc-lane:guardado-ajeno`, que aprueba el click de una
 * persona (en esta pestaña o en la de la coordinadora), su terminal, o la coordinadora por delegación si el perfil se la da;
 * nunca la firma de trámite (lib/automatic-signing.js). Con ella deja un permiso de un uso, atado a la huella del pedido,
 * por 30 minutos desde la firma. Sin pedido anotado no pide nada.
 */
function cmdAdhocAllowForeignSave(io) {
  const args = process.argv.slice(4);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--terminal') continue;
    // `--repo <carpeta>`: con varios caminos cortos en la sesión, de qué copia es el guardado (@story-10.34 B4)
    if (args[i] === '--for-session' || args[i] === '--repo') { i++; continue; }
    console.error(`marker.js adhoc allow-foreign-save: no conozco «${String(args[i]).slice(0, 60)}». Uso: marker.js adhoc allow-foreign-save`);
    process.exit(2);
  }
  const elegido = carrilDelComando(io, 'allow-foreign-save');
  const a = elegido && elegido.carril;
  if (!a) { console.error('marker.js adhoc allow-foreign-save: no hay un camino corto abierto en esta sesión.'); process.exit(1); }
  const CARRIL = elegido.numero;
  const p = a.guardadoAjeno;
  if (!p || !p.huella) { console.error('marker.js adhoc allow-foreign-save: no hay un guardado ajeno frenado en este carril: lo anota el freno de guardar cuando frena. No pido nada.'); process.exit(1); }
  const fa = require('./adhoc-foreign-save.js');
  // la lista entera, antes del cuadro: el cuadro muestra hasta cinco nombres
  if (process.env[require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'owner-window.js')).PRECHEQUEO] !== '1') {
    process.stdout.write(['Lo que guarda, entero:', ...fa.lineasDe(p, { todo: true }).map((l) => `  ${l}`)].join('\n') + '\n');
  }
  const ow = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  const { enUnRenglon } = require('./adhoc-screen.js');
  const r = ow.exigir({ firma: 'adhoc-lane:guardado-ajeno', argv: process.argv.slice(1),
    resumen: enUnRenglon(`dejar pasar una vez el guardado ajeno de la sesión ${estado.SID}: ${p.comando} en ${p.repo} (rama ${p.rama})`),
    propia: PROPIA, anotar: anotarFirma });
  if (r.codigo !== 0) {
    console.error(`🔒 marker.js adhoc allow-foreign-save: una persona no lo dejó pasar — ${r.motivo}`);
    console.error('   Lo deja pasar el click de una persona, en esta pestaña o en la de la coordinadora, o la coordinadora por delegación si el perfil se la da:');
    console.error(`     node ${citar(MARKER_JS)} adhoc allow-foreign-save --terminal --for-session ${citar(estado.SID)}${repoParaRepetir(io, a)}`);
    process.exit(r.codigo === 2 ? 2 : 1);
  }
  if (!['click', 'terminal', 'delegacion'].includes(r.via)) {
    console.error(`🔒 marker.js adhoc allow-foreign-save: esto lo aprueba sólo el click de una persona (o la coordinadora, si el perfil se lo delega), y volvió por ${r.via}; no anoté nada.`);
    process.exit(1);
  }
  // la firma de trámite vuelve como la delegación, con `automatica`: no la dio nadie. El freno acepta la delegación, así
  // que anotarla dejaría pasar el guardado sin persona ni coordinadora (lib/automatic-signing.js ya no la ofrece como
  // trámite; esto la frena si igual llega)
  if (r.automatica) {
    console.error('🔒 marker.js adhoc allow-foreign-save: volvió como firma de trámite (la dio el arnés solo), y esto lo aprueba una persona o la coordinadora por delegación; no anoté nada.');
    process.exit(1);
  }
  // el click vale para el pedido que mostró el cuadro: si cambió mientras tanto, no se anota
  const ahora = io.carrilVigente(STATE_DIR, CARRIL);
  if (!ahora || !ahora.guardadoAjeno || ahora.guardadoAjeno.huella !== p.huella) {
    console.error('🔒 marker.js adhoc allow-foreign-save: el pedido cambió entre el cuadro y ahora; no anoté nada. Repetí el guardado y pedí el click de nuevo.');
    process.exit(1);
  }
  const at = nowIso();
  const permiso = { huella: p.huella, comando: p.comando, cwd: p.cwd, repo: p.repo, via: r.via, by: r.sesion || estado.SID, at };
  const f = fa.permisoPath(STATE_DIR, CARRIL);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(permiso, null, 2), 'utf8');
  fs.renameSync(tmp, f);
  appendLog('adhoc.log', { kind: 'ADHOC_FOREIGN_SAVE_ALLOWED', huella: p.huella, comando: p.comando, repo: p.repo, rama: p.rama, guarda: fa.lineasDe(p, { todo: true }), via: r.via, by: r.sesion || estado.SID });
  process.stdout.write(`adhoc: ${r.via === 'delegacion' ? 'la coordinadora, por delegación,' : 'una persona'} dejó pasar este guardado una vez. Repetí el mismo comando en los próximos 30 minutos, sin cambiar nada.\n`);
  process.exit(0);
}
/**
 * ¿Hay una conversación de Claude de la sesión `sid` en esta casa (`projects/<carpeta>/<sid>.jsonl` de su carpeta de
 * Claude)? Con la carpeta de Claude en otro lugar no la encuentra, y no toma: falla cerrado.
 */
function conversacionDeClaude(sid) {
  const raiz = path.join(os.homedir(), '.claude', 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(raiz, { withFileTypes: true }); } catch (_) { return false; }
  return dirs.some((d) => d.isDirectory() && fs.existsSync(path.join(raiz, d.name, `${sid}.jsonl`)));
}

// la oficina y el estado de las sesiones se enteran de la toma: las dos sesiones cambiaron de carril
const avisarDeLaToma = (viejo, propio) => {
  syncSessionState(viejo);
  syncSessionState(propio);
  avisarOficina(viejo);
  avisarOficina(propio);
};

/**
 * La toma al leer el carril propio (`adhoc get`, @story-10.34): la sesión toma, por la cadena de retomadas, los carriles
 * de su trabajo de una copia que no lleva; y, si no lleva uno de la copia de su carpeta (`--repo` o la del proceso), el
 * de esa copia por su clave (adhoc-take.js). Sólo la propia sesión, desde su pestaña: leer el carril de otra sesión
 * (`--for-session`, la oficina, la coordinadora) nunca toma.
 *
 * @returns {{ tomado?: object, tomados?: object[], motivo?: string, via?: string, problema?: string }} `problema`: lo
 *   que no se pudo leer y por eso no se buscó por la clave (un carril roto o su carpeta sin permiso, T-1730)
 */
function tomarAlLeer({ conClave = true } = {}) {
  const io = require('./story-gate-io.js');
  const toma = require('./adhoc-take.js');
  if (estado.SID !== PROPIA || estado.SID === '_nosession') return {};
  const porCadena = toma.tomarPorLaCadena(STATE_DIR, PROPIA, { avisar: avisarDeLaToma });
  if (porCadena && porCadena.tomado) return { tomado: porCadena.tomado, tomados: porCadena.tomados || [porCadena.tomado], via: 'cadena', ...(porCadena.motivo ? { motivo: porCadena.motivo } : {}) };
  const carpeta = carpetaDelComando();
  // corta sólo con uno de la copia de su carpeta: otro carril de la sesión, en otra copia, no es el de este trabajo
  if (io.carrilDeLaCopia(STATE_DIR, PROPIA, carpeta).carril || !conClave) return porCadena && porCadena.motivo ? { motivo: porCadena.motivo } : {};
  const { trabajoDe } = require('./work-id.js');
  const t = trabajoDe(carpeta);
  if (!t.clave) return porCadena && porCadena.motivo ? { motivo: porCadena.motivo } : {};
  // lo que no se lee lo dice quien llama (`adhoc get`), con lo demás de la toma
  const candidatos = toma.candidatosPorLaClave({ stateDir: STATE_DIR, propio: PROPIA, clave: t.clave, trabajoDe, vida: sessionLiveness, avisar: null });
  if (candidatos.problema) return { problema: candidatos.problema, ...(porCadena && porCadena.motivo ? { motivo: porCadena.motivo } : {}) };
  if (!candidatos.length) return porCadena && porCadena.motivo ? { motivo: porCadena.motivo } : {};
  // se cuentan los que se pueden tomar, como en adhoc set (paraTomar): el de una sesión viva sigue siendo suyo
  // el motivo se calcula una vez: lo que se dice después de la toma es lo que decidió qué tomar
  const motivos = new Map(candidatos.map((c) => [c, toma.negativaDeVida(c.sid, { vida: sessionLiveness, deClaude: conversacionDeClaude })]));
  const negativa = (c) => motivos.get(c);
  const tomables = candidatos.filter((c) => !negativa(c));
  if (tomables.length > 1) return { motivo: `tu trabajo (${t.rama}) tiene más de un camino corto, de ${tomables.map(toma.quienLoLleva).join(' y de ')}: no tomo ninguno; cerrá el que sobra con adhoc clear-orphan <sesión>` };
  if (!tomables.length) return { motivo: `el camino corto de tu trabajo lo lleva ${toma.quienLoLleva(candidatos[0])}: ${negativa(candidatos[0])}` };
  const [c] = tomables;
  const r = toma.tomarTrabajo({ stateDir: STATE_DIR, propio: PROPIA, viejo: c.sid, via: 'clave', vida: sessionLiveness, deClaude: conversacionDeClaude, trabajo: c.migrar, avisar: avisarDeLaToma });
  if (r.codigo === 0) {
    // los que quedaron sin tomar (una sesión viva, o una de la que no se sabe si vive) se dicen: siguen en el mismo trabajo
    const dejados = candidatos.filter((x) => x !== c).map((x) => `${toma.quienLoLleva(x)}: ${negativa(x)}`);
    if (dejados.length) {
      require('./story-gate-io.js').appendLog(STATE_DIR, 'adhoc.log', PROPIA, { kind: 'ADHOC_TAKE_LEFT', de: c.sid, dejados: dejados.map((d) => d.slice(0, 300)) });
      return { tomado: r.carril, via: 'clave', dejados };
    }
    return { tomado: r.carril, via: 'clave' };
  }
  return { motivo: `el camino corto de tu trabajo lo lleva ${toma.quienLoLleva(c)}: ${r.motivo}` };
}

/**
 * La sesión cuyo camino corto de la copia de `carpeta` tomaría ésta (por la cadena de retomadas o por la clave `clave`),
 * sin tomar nada: el texto con quién lo lleva y desde cuándo, o null.
 */
function paraTomar(clave, trabajoDe, carpeta) {
  const io = require('./story-gate-io.js');
  const toma = require('./adhoc-take.js');
  const R = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'resumed-sessions.js'));
  const filas = R.leer(STATE_DIR);
  // sin poder leer el registro no se sabe si hay uno que tomar: no se abre otro a ciegas
  if (filas.problema) return `una sesión anterior (no sé cuál: ${filas.problema})`;
  for (const s of R.anteriores(STATE_DIR, PROPIA, filas)) {
    // el de la misma copia: uno de otra copia lo toma la cadena sin que la sesión abra nada
    const c = io.losQueContienen(io.carrilesQueLleva(STATE_DIR, s).carriles, carpeta)[0];
    if (c && R.vigenteDe(STATE_DIR, s, filas).vigente === PROPIA) return toma.quienLoLleva({ sid: c.numero, sesion: s, carril: c.carril });
  }
  // sólo los que se pueden tomar: el de una sesión viva sigue siendo suyo, y abrir otro en la misma copia es como hoy
  const candidatos = toma.candidatosPorLaClave({ stateDir: STATE_DIR, propio: PROPIA, clave, trabajoDe, vida: sessionLiveness })
    .filter((c) => !toma.negativaDeVida(c.sid, { vida: sessionLiveness, deClaude: conversacionDeClaude }));
  return candidatos.length ? candidatos.map(toma.quienLoLleva).join(' y de ') : null;
}

// `adhoc adopt` y `adhoc successor` ya no existen: la sesión que sigue el trabajo toma su camino corto sola
function cmdAdhocYaNoExiste(sub) {
  console.error(`marker.js adhoc ${sub}: ya no existe. La sesión que sigue el trabajo (la retomada, o la que abre la misma copia cuando la vieja terminó) toma su camino corto sola: corré adhoc get desde su copia.`);
  process.exit(2);
}

function cmdAdhoc(sub, payloadJson) {
  if (sub === 'clear-orphan') return cmdAdhocClearOrphan(payloadJson);
  if (sub === 'adopt' || sub === 'successor') return cmdAdhocYaNoExiste(sub);
  const io = require('./story-gate-io.js');
  if (sub === 'get') {
    // la propia sesión, sin carril, toma el de su trabajo (por la cadena de retomadas o por la clave de su copia)
    const toma = tomarAlLeer();
    for (const t of toma.tomados || (toma.tomado ? [toma.tomado] : [])) console.error(`adhoc: esta sesión tomó el camino corto de su trabajo de ${t.adoptedFrom} («${t.reason || ''}»), con su firma.`);
    if (toma.dejados) console.error(`adhoc: en el mismo trabajo quedan otros caminos cortos, que no tomé: ${toma.dejados.join('; ')}`);
    else if (toma.motivo) console.error(`adhoc: no tomé el camino corto: ${toma.motivo}`);
    if (toma.problema) console.error(`adhoc: ${toma.problema}`);
    // todos los carriles de la sesión, primero el de la copia de la carpeta; uno solo, como siempre: el carril, entero
    const { carriles: todos, ilegibles } = io.carrilesQueLleva(STATE_DIR, estado.SID);
    // un carril de la sesión que no se lee no se calla: la lista que sigue puede estar incompleta
    for (const f of ilegibles) console.error(`adhoc: no pude leer el camino corto ${f}: lo que sigue puede no estar completo.`);
    const sobran = sobrantesDe(io, estado.SID);
    for (const c of sobran) console.error(`adhoc: sobra el camino corto ${c.numero} (${c.archivo}, «${c.carril.reason || ''}»): es de la misma copia que el primero de la sesión, que es el que vale. Lo borra el próximo adhoc set o adhoc clear en esa copia.`);
    const carriles = todos.filter((c) => !sobran.some((x) => x.numero === c.numero));
    if (carriles.length <= 1) {
      const existing = carriles.length ? carriles[0].carril : null;
      process.stdout.write(JSON.stringify(existing, null, 2) + '\n');
      process.exit(existing ? 0 : 1);
    }
    const deLaCarpeta = io.carrilDeLaSesion(STATE_DIR, estado.SID, { cwd: carpetaDelComando() });
    const enOrden = [...carriles].sort((x, y) => (y.numero === (deLaCarpeta && deLaCarpeta.numero)) - (x.numero === (deLaCarpeta && deLaCarpeta.numero)));
    console.error(`adhoc: esta sesión lleva ${carriles.length} caminos cortos, uno por copia${deLaCarpeta && deLaCarpeta.numero ? '; primero, el de esta copia' : ''}. Cada comando elige el de su carpeta (o el de --repo <copia>).`);
    process.stdout.write(JSON.stringify(enOrden.map((c) => ({ numero: c.numero, ...c.carril })), null, 2) + '\n');
    process.exit(0);
  }
  // `adhoc until HH:MM`: la hora a la que termina el arreglo rápido de esta sesión. No abre ni agranda el carril, así que
  // no pide firma; sin carril no hay dónde anotarla.
  if (sub === 'until') {
    const until = untilIso(payloadJson);
    if (!until) { console.error('marker.js adhoc until: va con una hora HH:MM (por ejemplo 19:30)'); process.exit(2); }
    const elegido = carrilDelComando(io, 'until');
    const existing = elegido && elegido.carril;
    if (!existing) { console.error('marker.js adhoc until: esta sesión no tiene un arreglo rápido abierto: no hay dónde anotar la hora'); process.exit(1); }
    // `untilAt`: cuándo se declaró esta hora; una declaración nueva empieza su propia promesa, y una de hace rato es vieja
    io.writeAdhoc(STATE_DIR, elegido.numero, { ...existing, until, untilAt: nowIso(), lastTouch: nowIso() });
    syncSessionState(estado.SID);
    avisarOficina();
    appendLog('adhoc.log', { kind: 'ADHOC_UNTIL', until });
    warnPastUntil('adhoc until', until);
    process.stdout.write(`adhoc: termina ${String(payloadJson).trim()}\n`);
    process.exit(0);
  }
  // `adhoc test -- <comando>`: corre las pruebas del camino corto y anota en el carril el final de la salida, la hora, el
  // código y la huella de lo que se probó (la de la medida única). No pide firma; el freno de guardar mide que la corrida
  // esté en verde y con la huella de hoy. Sale con el código del comando, o con 1 si salió 0 sin correr ninguna prueba
  // («sin pruebas», zero-tests.js). Sin carril abierto, no corre nada.
  if (sub === 'test') {
    const i = process.argv.indexOf('--');
    const comando = i >= 0 ? process.argv.slice(i + 1) : [];
    const usoDeHoy = () => { console.error('marker.js adhoc test: uso — adhoc test -- <comando de pruebas> (por ejemplo: adhoc test -- npm test -- src/combo)'); process.exit(2); };
    // sin comando corre sólo un carril con un modo sin historia: ahí las pruebas las corre el portón
    if (!comando.length) {
      let previo = null;
      try { previo = io.carrilDeLaSesion(STATE_DIR, estado.SID, { cwd: carpetaDelComando({ soloCarpeta: true }) }); } catch (e) {
        console.error(`marker.js adhoc test: no pude leer el camino corto de esta sesión (${e.message}).`);
        previo = null;
      }
      if (!(previo && previo.carril && previo.carril.workMode && !previo.carril.ciRojo)) usoDeHoy();
    }
    // el carril, por la carpeta del proceso: acá `--repo` es el nombre de un repo del carril, no una carpeta
    const elegido = carrilDelComando(io, 'test', { carpeta: carpetaDelComando({ soloCarpeta: true }) });
    const a = elegido && elegido.carril;
    const CARRIL = elegido && elegido.numero;
    if (!a || !io.adhocFirmado(STATE_DIR, CARRIL, a)) {
      console.error('marker.js adhoc test: esta sesión no tiene un camino corto abierto: no corrí nada.');
      process.exit(2);
    }
    const adhocBase = require('./adhoc-base.js');
    // `--repo <Nombre>`: las pruebas de un repo del carril, en su carpeta. El nombre vale con las reglas de la lista (el
    // del repo de la sesión, o un hermano declarado en los dos sentidos) y tiene que ser un repo del carril
    const k = process.argv.indexOf('--repo');
    let repo = null;
    if (k >= 0 && (i < 0 || k < i)) {
      const r = require('./adhoc-list.js').repoDelCarril(a, process.argv[k + 1], { cwd: process.cwd() });
      if (r.problema) { console.error(`marker.js adhoc test --repo: ${r.problema}; no corrí nada.`); process.exit(2); }
      repo = r.raiz;
    }
    // con un modo sin historia y sin comando, las pruebas las corre el portón sobre lo tocado. Con un comando, el de la
    // sesión, como hoy. Qué repo es del arnés lo juzga una sola regla, la del freno de guardar: en un producto, una
    // corrida sin el portón cuenta como lo tocado sin medir
    const lane = require('./lane-test-gate.js');
    const dirDelRepo = repo || adhocBase.raizDe(a.cwd || process.cwd()) || a.cwd || process.cwd();
    const conPorton = !!(a.workMode && !a.ciRojo && !comando.length);
    // los controles del commit, en seco, ANTES de correr (T-1263): lo que piden (un comentario «stable-data», un nombre
    // real) cambia la huella, y pedido después de una corrida verde la vencía y obligaba a repetirla entera. Con lo del
    // disco que ya pasó, la mirada de después no vuelve a correr el gancho (queda anotado por árbol)
    const controlesDelCommit = (repos) => require('./commit-checks-first.js').antesDeRevisar({ repos, stateDir: STATE_DIR, sid: estado.SID, quien: 'el camino corto', accion: 'no está listo para revisar', volver: 'volvé a correr `adhoc test`' });
    const reposAMirar = () => (repo ? [repo] : adhocBase.reposDelCarril(a)).filter((r) => adhocBase.sigueElRepo(r));
    {
      const previos = reposAMirar();
      const antesDeCorrer = previos.length ? controlesDelCommit(previos) : {};
      if (antesDeCorrer.error) {
        appendLog('adhoc.log', { kind: 'ADHOC_COMMIT_CHECKS', codigo: 1, antesDeCorrer: true, motivo: antesDeCorrer.error.slice(0, 600), ...(repo ? { repo } : {}) });
        console.error(`marker.js adhoc test: no corrí las pruebas: ${antesDeCorrer.error}. Arreglalo antes: un arreglo después de la corrida la vence.`);
        process.exit(1);
      }
    }
    // la huella antes de correr: es lo que se probó, aunque las pruebas escriban algo
    const huella = adhocBase.huellaDelCarril(a);
    const huellaDelRepo = repo ? adhocBase.huellaDelCarril(a, undefined, { repo }) : null;
    // en Windows `npm`, `npx` o `yarn` son `.cmd` y sólo corren por la consola: ahí va con su shell, cada palabra citada
    const enWindows = process.platform === 'win32';
    const citarWin = (w) => (/[\s"&|<>^]/.test(w) ? `"${String(w).replace(/"/g, '""')}"` : w);
    // con el portón, lo que imprimió y lo tocado de su informe; si no, el comando de la sesión
    const porton = conPorton ? lane.correr({ repo: dirDelRepo, base: lane.baseDelCarril(a, dirDelRepo, adhocBase.mismoRepo) }) : null;
    const r = porton ? { stdout: porton.salida, stderr: '', status: porton.codigo }
      : require('child_process').spawnSync(enWindows ? citarWin(comando[0]) : comando[0], enWindows ? comando.slice(1).map(citarWin) : comando.slice(1),
        { windowsHide: true, encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, shell: enWindows, ...(repo ? { cwd: repo } : {}) });
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    const codigo = r.error ? 127 : (r.status === null ? 1 : r.status);
    const { cuantasPruebas, TOPE } = require('./zero-tests.js');
    const entera = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`;
    const salida = entera.slice(-TOPE);
    const comandoTexto = porton ? `${lane.PORTON} ${dirDelRepo} --touched` : comando.join(' ');
    // cuántas corrieron se cuenta sobre la salida entera, antes de recortarla: con lo guardado, un recorte puede perder
    // el resumen de una parte y dar cero, o dejar sólo archivos sin pruebas de node y dar más de cero
    const pruebas = { comando: comandoTexto, codigo, at: nowIso(), huella, salida, cuantas: codigo === 0 ? cuantasPruebas(entera, comandoTexto, { entera: true }) : null,
      ...(porton ? { porton: true, tocado: porton.tocado } : {}) };
    // lo que las reglas verían de más (rule-check.js): queda en el carril con la huella de lo probado; nunca pide nada. Tarda:
    // se mide antes de leer el carril que se escribe, para no pisar una lista que se amplió mientras tanto
    const reglas = require('./rule-check.js').alProbarElCarril(io.carrilVigente(STATE_DIR, CARRIL) || a, { huella, sesion: estado.SID });
    const ahora = io.carrilVigente(STATE_DIR, CARRIL) || a;
    // con `--repo`, la corrida de ese repo, con su huella; en un carril de un solo repo también vale como la general
    const conRepo = repo ? { pruebasPorRepo: { ...(ahora.pruebasPorRepo || {}), [repo]: { ...pruebas, huella: huellaDelRepo } } } : {};
    const unSoloRepo = !repo || adhocBase.reposDelCarril(ahora).length <= 1;
    if (!repo && adhocBase.reposDelCarril(ahora).length > 1) console.error('⚠ marker.js adhoc test: este camino corto es de varios repos: para guardar cuenta la corrida de cada repo con código, con --repo <Nombre>.');
    // correr las pruebas es trabajar en el carril: lo renueva, como editar uno de sus archivos (T-1562)
    io.writeAdhoc(STATE_DIR, CARRIL, { ...ahora, ...(unSoloRepo ? { pruebas } : {}), ...conRepo, reglas, lastTouch: nowIso() });
    appendLog('adhoc.log', { kind: 'ADHOC_TEST', comando: pruebas.comando, codigo, huella, ...(repo ? { repo } : {}) });
    // un comando que sale 0 sin correr ninguna prueba no es verde (@story-9.3): sale 1, y el freno de guardar no guarda
    const cuantas = pruebas.cuantas;
    if (codigo === 0 && cuantas === 0) {
      console.error('marker.js adhoc test: sin pruebas: el comando no corrió ninguna; anotado: así no guarda.');
      process.exit(1);
    }
    console.error(codigo !== 0 ? `marker.js adhoc test: salió con ${codigo}; anotado: así no guarda.`
      : cuantas === null ? 'marker.js adhoc test: en verde; anotado en el camino corto (no pude saber cuántas pruebas corrió).'
        : 'marker.js adhoc test: en verde; anotado en el camino corto.');
    // con las pruebas en verde, los controles del commit sobre lo del disco (T-822): lo que frenarían se arregla ahora,
    // antes de pedir revisores y pase; después, el arreglo vence lo revisado. Las pruebas quedan anotadas como corrieron.
    // Un repo del carril que ya no está en disco (una copia retirada) no tiene nada que mirar: se dice y se sigue. Sin
    // ningún repo, los controles no corren, y también se dice: no haber mirado no es haber pasado
    if (codigo === 0) {
      const delCarril = repo ? [repo] : adhocBase.reposDelCarril(ahora);
      const repos = delCarril.filter((r) => adhocBase.sigueElRepo(r));
      for (const r of delCarril.filter((x) => !repos.includes(x))) console.error(`⚠️  marker.js adhoc test: ${r} ya no es un repo (no está en disco o perdió su .git): sus controles del commit no se corrieron.`);
      if (!repos.length) {
        appendLog('adhoc.log', { kind: 'ADHOC_COMMIT_CHECKS', codigo: 0, sinRepos: true, ...(repo ? { repo } : {}) });
        console.error('⚠️  marker.js adhoc test: el carril no tiene ningún repo en disco: los controles del commit no se corrieron.');
      }
      const antes = controlesDelCommit(repos);
      if (antes.error) {
        appendLog('adhoc.log', { kind: 'ADHOC_COMMIT_CHECKS', codigo: 1, motivo: antes.error.slice(0, 600), ...(repo ? { repo } : {}) });
        console.error(`marker.js adhoc test: las pruebas pasaron, pero ${antes.error}.`);
        process.exit(1);
      }
    }
    process.exit(codigo);
  }
  // `adhoc capture <imagen>`: la captura de la pantalla construida. No pide firma: no aprueba nada, y el freno de guardar
  // mide que sea posterior al último cambio.
  if (sub === 'capture') {
    if (!payloadJson) { console.error('marker.js adhoc capture: va con la ruta de la imagen'); process.exit(2); }
    const file = path.resolve(String(payloadJson));
    const elegido = carrilDelComando(io, 'capture');
    const existing = elegido && elegido.carril;
    if (!existing) { console.error('marker.js adhoc capture: esta sesión no tiene un arreglo rápido abierto: no hay dónde anotar la captura'); process.exit(1); }
    const problema = require('./adhoc-screen.js').problemaDeLaCaptura(file);
    if (problema) { console.error(`marker.js adhoc capture: ${problema}`); process.exit(2); }
    io.writeAdhoc(STATE_DIR, elegido.numero, { ...existing, capture: { file, at: nowIso() }, lastTouch: nowIso() });
    appendLog('adhoc.log', { kind: 'ADHOC_CAPTURE', file });
    process.stdout.write(`adhoc: captura anotada ${file}\n`);
    process.exit(0);
  }
  // `adhoc ci-wait`: después de empujar el arreglo de un rojo de CI, la espera de la compilación del pedido con la punta
  // nueva; con verde, la espera cierra el arreglo (lib/pr-build-wait.js `--close-adhoc`). No pide firma
  if (sub === 'ci-wait') {
    // con varios carriles, el de la carpeta; la espera es de la sesión, y al cerrar busca el carril de ese pedido
    const elegido = carrilDelComando(io, 'ci-wait');
    const a = elegido && elegido.carril;
    if (!a || !a.ciRojo) { console.error('marker.js adhoc ci-wait: esta sesión no tiene abierto el arreglo de un rojo de CI.'); process.exit(2); }
    const pedidos = require('./ci-red-lane.js').esperaTrasEmpujar(a);
    if (!Array.isArray(pedidos)) { console.error(`marker.js adhoc ci-wait: ${(pedidos && pedidos.problema) || `no pude leer la punta de ${a.ciRojo.nombre}`}.`); process.exit(1); }
    require('./ci-red-lane.js').lanzarDeFondo({ stateDir: STATE_DIR, session: estado.SID, lista: { session: estado.SID, storyId: a.ciRojo.storyId || `pedido #${a.ciRojo.pedido}`, pedidos, closeAdhoc: true }, modo: '--file' });
    appendLog('gates.log', { name: 'ci-red-lane', status: 'wait', pedido: a.ciRojo.pedido, commit: pedidos[0].commit });
    console.error(`marker.js adhoc ci-wait: espero la compilación del pedido #${a.ciRojo.pedido} con ${pedidos[0].commit.slice(0, 12)}; con verde cierro el arreglo y aviso. El pedido no está listo hasta ese aviso.`);
    process.exit(0);
  }
  if (sub === 'actions') return cmdAdhocActions(io);
  if (sub === 'allow-data-change') return cmdAdhocAllowDataChange(io);
  if (sub === 'allow-foreign-save') return cmdAdhocAllowForeignSave(io);
  if (sub === 'clear') {
    // sin mirar si venció: el que pasó el tope deja su cuenta aunque lleve horas sin tocarse. Con varios carriles, el de
    // la copia de la carpeta (`--repo` o la del proceso); de ninguno, no cierra nada y nombra los que hay (@story-10.34 B4)
    const sesion = io.sesionDelNumero(estado.SID);
    const { carriles: todos, ilegibles } = io.carrilesQueLleva(STATE_DIR, sesion, { todos: true });
    const sobran = sobrantesDe(io, sesion, todos);
    const carriles = todos.filter((c) => !sobran.some((x) => x.numero === c.numero));
    // un carril que no se lee (el primero o uno de trabajos/), y ningún legible de esta carpeta: se cierra el ilegible
    // (sin leerlo no se sabe de qué copia es, y dejarlo traba a la sesión: el portón frena lo de su copia). Con un
    // ilegible, el único legible no es «el carril» sin mirar la carpeta: puede ser el de otra copia. Uno de formato de
    // antes (sin carpeta ni lista) es de cualquier copia
    if (ilegibles.length) {
      const carpeta = carpetaDelComando();
      if (!carriles.some((c) => !io.copiasDelCarril(c.carril).length || io.carrilContiene(c.carril, carpeta))) {
        cerrarIlegibles(io, sesion, ilegibles, carriles);
        return;
      }
    }
    let CARRIL = sesion;
    let existing = null;
    if (carriles.length === 1) ({ numero: CARRIL, carril: existing } = carriles[0]);
    else if (carriles.length > 1) {
      const carpeta = carpetaDelComando();
      const son = io.losQueContienen(carriles, carpeta);
      const el = son.length === 1 ? son[0] : son.find((c) => c.numero === sesion);
      if (!el) {
        const cuales = carriles.map((c) => `${c.numero} en ${c.carril.cwd || '(sin carpeta)'} («${c.carril.reason || ''}»)`).join('; ');
        console.error(`marker.js adhoc clear: esta sesión lleva ${carriles.length} caminos cortos (${cuales}) y ${carpeta} ${son.length ? 'es de más de uno' : 'no es de ninguno'}: no cerré nada. Corré adhoc clear desde la copia del que querés cerrar, o con --repo <copia>.`);
        process.exit(2);
      }
      ({ numero: CARRIL, carril: existing } = el);
    }
    // lo de después de «Preparar el pull request», sólo si el arreglo guardó algo: uno abandonado no corre ni avisa nada.
    // Sin saberlo (null) corre igual, porque una acción puede frenar, y no avisa que quedó guardado
    const EA = require('./extra-actions.js');
    const guardo = Boolean(existing && existing.workMode && !existing.ciRojo) && EA.laneSaved(existing);
    if (guardo === null) console.error('⚠️  marker.js adhoc clear: no pude saber si este arreglo guardó algo (git no contestó): corro igual las acciones del cierre, y no mando el aviso.');
    if (guardo !== false) {
      const { lineas, frenada } = EA.laneRun(existing, { cerrar: true, log: (l) => appendLog('gates.log', l) });
      for (const l of lineas) console.error(l);
      if (frenada) {
        console.error('marker.js adhoc clear: esa acción extra frena si falla: el camino corto sigue abierto. Arreglala y repetí adhoc clear, o pedí a quien mantiene los modos que la saque.');
        process.exit(5);
      }
    }
    require('./adhoc-foreign-save.js').borrarPermiso(STATE_DIR, CARRIL);
    try { io.borrarCarril(STATE_DIR, CARRIL); } catch (e) {
      // sólo «no existe» es estar cerrado: otro error deja el atajo abierto, y eso se dice
      console.error(`marker.js adhoc clear: no pude borrar la declaración (${e.code || e.message}); el arreglo rápido sigue abierto.`);
      process.exit(1);
    }
    if (CARRIL === sesion) borrarSobrantes(io, sesion, 'clear', sobran);
    avisarOficina();
    // el arreglo que pasó el tope deja lo que contó: es lo que mide si elegirlo valió la pena
    let contados = {};
    if (existing && existing.sobreCupo) {
      try {
        const c = require('./adhoc-base.js').cuentaDelCarril(existing);
        contados = { sobreCupo: true, cupoPedido: existing.cupoPedido, eligio: existing.eligio, contados: c.archivos.length, archivos: c.archivos, ...(c.avisos.length ? { medidoConMenos: c.avisos } : {}), ...(c.fallas.length ? { sinMedir: c.fallas[0] } : {}) };
      } catch (e) { contados = { sobreCupo: true, cupoPedido: existing.cupoPedido, eligio: existing.eligio, sinMedir: e.message }; }
    }
    appendLog('adhoc.log', { kind: 'ADHOC_CLEAR', ...(CARRIL !== sesion ? { carril: CARRIL } : {}), reason: existing ? existing.reason : null, files: existing ? (existing.files || []).length : 0, ...contados });
    syncSessionState(estado.SID);
    // un camino corto común que empujó a una rama con pedido: su CI la espera un proceso de fondo, que avisa el rojo. El
    // arreglo de un rojo ya espera con `adhoc ci-wait`. Nunca frena ni demora el cierre
    if (existing && !existing.ciRojo) {
      try {
        const ramas = require('./ci-red-lane.js').ramasDelCarril(existing);
        if (ramas.length) {
          require('./ci-red-lane.js').lanzarDeFondo({ stateDir: STATE_DIR, session: estado.SID, lista: { session: estado.SID, origen: 'adhoc', ramas }, modo: '--branches' });
          appendLog('gates.log', { name: 'pr-build-wait', status: 'launched', origen: 'adhoc', session: estado.SID, ramas });
          console.error(`marker.js adhoc clear: lancé de fondo la espera de la CI de esta rama (${ramas.map((x) => x.rama).join(', ')}); si tiene un pedido abierto y sale en rojo, aviso.`);
        }
      } catch (e) { console.error(`marker.js adhoc clear: no pude lanzar la espera de la CI de esta rama (${String(e && e.message || e).split('\n')[0]}); su pedido no está listo hasta ver su CI en verde.`); }
    }
    if (existing && existing.horas) horasDelArreglo('stop', existing);
    if (guardo && prendeElModo(existing, 'close_notice')) {
      require('./marker-lifecycle.js').avisarElCierre(() => require('./run-lines.js').noticeText({ storyId: 'Arreglo sin historia', title: existing.reason, final: 'Terminado y guardado.' }));
    }
    process.stdout.write('adhoc: cleared\n');
    process.exit(0);
  }
  if (sub === 'set') {
    let payload;
    const porBanderas = String(payloadJson || '').startsWith('--');
    if (porBanderas) {
      const p = require('./adhoc-screen.js').pedidoPorBanderas(process.argv.slice(4));
      if (p.problema) {
        console.error(`marker.js adhoc set: ${p.problema}.`);
        console.error('  Uso: marker.js adhoc set --reason "<qué y por qué>" [--max-files N] --data sin-cambio|cambian --file <ruta> [--file <ruta> …] --terminal --for-session <id>');
        process.exit(2);
      }
      payload = p.payload;
    } else {
      try { payload = JSON.parse(payloadJson || ''); } catch (err) {
        console.error('marker.js adhoc set: payload JSON inválido —', err.message);
        console.error('  Uso: marker.js adhoc set \'{"reason":"<qué y por qué>","maxFiles":<N>}\'');
        process.exit(2);
      }
    }
    const reason = String((payload && payload.reason) || '').trim();
    if (reason.length < 8) {
      console.error('marker.js adhoc set: "reason" requerido (≥8 caracteres): qué se arregla y por qué, para que la persona lo lea en la ventana.');
      process.exit(2);
    }
    // la ventana y la terminal muestran el motivo hasta 200 caracteres y el cupo: lo que se guarda es lo que el dueño ve
    if (reason.length > ADHOC_MOTIVO_MAX) {
      console.error(`marker.js adhoc set: "reason" de hasta ${ADHOC_MOTIVO_MAX} caracteres: la ventana no muestra más, y la persona firmaría un recorte.`);
      process.exit(2);
    }
    // el motivo en un renglón, firme quien firme: antes de `exigir`, así también lo mira el chequeo previo de la ventana
    const LISTA = require('./adhoc-list.js');
    // los rechazos de la lista en los dos perfiles: en un producto hablan de vos; sin poder leer el repo, el del arnés
    // se lee recién al rechazar: leerlo avisa cuando el arnés no está instalado, y un pedido que pasa no lo necesita
    let perfilDelArnes;
    const enElArnes = () => {
      if (perfilDelArnes === undefined) { try { perfilDelArnes = io.isHarnessRepo(path.join(process.cwd(), '.')) !== false; } catch (_) { perfilDelArnes = true; } }
      return perfilDelArnes;
    };
    const malMotivo = /[\r\n]/.test(reason) ? LISTA.problemaDelMotivo(reason, { harness: enElArnes() }) : null;
    if (malMotivo) {
      console.error(`marker.js adhoc set: ${malMotivo}.`);
      process.exit(2);
    }
    if (payload.maxFiles !== undefined && !(Number.isInteger(payload.maxFiles) && payload.maxFiles >= 1 && payload.maxFiles <= ADHOC_CUPO_MAX)) {
      console.error(`marker.js adhoc set: "maxFiles" es un número entero de 1 a ${ADHOC_CUPO_MAX}.`);
      process.exit(2);
    }
    // la maqueta y quién la aprobó van juntas, y la firma de este comando las cubre: la ventana muestra las dos
    let maqueta = null;
    if (payload.mockup !== undefined || payload.mockupApproved !== undefined) {
      const approval = String(payload.mockupApproved || '').trim();
      if (!String(payload.mockup || '').trim() || !approval) {
        console.error('marker.js adhoc set: "mockup" y "mockupApproved" van juntos: la ruta de la maqueta y quién la aprobó y por qué vía.');
        process.exit(2);
      }
      if (approval.length > ADHOC_MOTIVO_MAX) {
        console.error(`marker.js adhoc set: "mockupApproved" de hasta ${ADHOC_MOTIVO_MAX} caracteres: la ventana no muestra más.`);
        process.exit(2);
      }
      const file = path.resolve(String(payload.mockup));
      const m = require('./adhoc-screen.js').problemaDeLaMaqueta(file);
      if (m.problema) { console.error(`marker.js adhoc set: ${m.problema}`); process.exit(2); }
      maqueta = { file, sha256: m.sha256, approval };
    }
    // la sesión destino: la de --for-session (la designada declara por otra pestaña, o el dueño desde su terminal), o la propia
    const k = process.argv.indexOf('--for-session');
    const pedida = k >= 0 ? process.argv[k + 1] : null;
    if (k >= 0 && !/^[\w-]+$/.test(String(pedida || ''))) {
      console.error('marker.js adhoc set: --for-session necesita el id de la sesión destino.');
      process.exit(2);
    }
    const destino = pedida || estado.SID;
    if (destino === '_nosession') {
      console.error('marker.js adhoc set: sin sesión no sé a qué pestaña abrirle el arreglo rápido: --terminal --for-session <id de la sesión>.');
      process.exit(2);
    }
    // la carpeta de la lista se resuelve acá, sin frenar todavía (lo que no se ubica se frena más abajo, como siempre):
    // con ella se elige el carril, una vez. `--repo <carpeta>`: la carpeta de la lista dicha, para que la terminal de la
    // persona pueda estar en cualquier otra (@story-8.319, AC 8); la misma función que usan el cuadro de la firma y el
    // cupo delegado: el sello nombra los archivos que se abren acá
    const iRepo = process.argv.indexOf('--repo');
    const repoPedido = iRepo >= 0 ? (typeof process.argv[iRepo + 1] === 'string' ? process.argv[iRepo + 1] : '') : null;
    const resuelta = LISTA.carpetaDeLaLista({ repo: repoPedido, forSession: pedida, sesion: PROPIA, cwd: process.cwd(), casa: os.homedir() });
    const carpetaDeLaLista = resuelta.carpeta || process.cwd();
    // el carril de la sesión destino en la copia de esa carpeta, estricto: el que lleva ahí, o el número que tendrá uno
    // nuevo (el de la sesión si su primer lugar está libre, si no `<sesión>~<copia>`). Nunca el de otra copia: abrir en otra
    // no hereda sus datos, su tope ni su firma (@story-10.34 B4)
    const deLaCopia = io.carrilDeLaCopia(STATE_DIR, destino, carpetaDeLaLista);
    const CARRIL = deLaCopia.numero;
    // un tope menor que los archivos ya tocados deja el arreglo trabado: se frena antes de pedir la firma (también en el
    // chequeo previo de la ventana), con el número de archivos tocados
    const actual = deLaCopia.carril;
    // ¿cambia de dónde salen los datos o quién los ve? Lo responde la sesión al abrir; un carril abierto conserva lo que
    // tenía, y uno de antes sigue sin la respuesta. «cambian» no es camino corto: no abre, y no cambia uno abierto
    if (payload.datos !== undefined && !DATOS_VALORES.includes(payload.datos)) {
      console.error(`marker.js adhoc set: "datos" es ${DATOS_VALORES.map((v) => `"${v}"`).join(' o ')}: si el cambio cambia de dónde sale un dato o quién lo puede ver (permisos, roles, la seguridad de un proceso).`);
      process.exit(2);
    }
    if (payload.datos === undefined && !actual) {
      console.error('marker.js adhoc set: falta "datos": ¿el cambio cambia de dónde sale un dato o quién lo puede ver (permisos, roles, la seguridad de un proceso)?');
      console.error(`  "datos": "sin-cambio" si no; "datos": "cambian" si sí, y entonces va por historia. Con banderas: --data ${DATOS_VALORES.join('|')}.`);
      process.exit(2);
    }
    if (payload.datos === 'cambian') {
      console.error('🔒 marker.js adhoc set: esto va por historia, aunque sea corta: un cambio que cambia de dónde sale un dato o quién lo puede ver no es camino corto. Ante la duda, historia.');
      if (actual) console.error(`  No cambié el arreglo rápido abierto: cerralo con node ${citar(MARKER_JS)} adhoc clear (lo tocado queda en la copia de trabajo, sin guardar) y escribí la historia.`);
      console.error('  La historia se escribe con la skill tycon-create-story.');
      process.exit(3);
    }
    // suman los de implementación: la lista cruda trae también pruebas y sondas de la consola
    const tocados = actual ? io.archivosQueSuman(actual.files || [], actual).length : 0;
    if (actual && payload.maxFiles !== undefined && payload.maxFiles < tocados) {
      console.error(`marker.js adhoc set: el arreglo rápido de la sesión ${destino} ya tocó ${tocados} archivos: un tope de ${payload.maxFiles} lo dejaría trabado. Pedí ${tocados} o más, o cerralo con \`adhoc clear\` y abrí uno nuevo.`);
      process.exit(2);
    }
    const ow = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
    // los topes del camino corto de la organización, leídos una vez: la firma, el cupo y los textos dicen el mismo número
    const topes = io.topesDelCaminoCorto({ stateDir: STATE_DIR, sessionId: destino });
    // la lista de archivos: todo camino corto la lleva, cerrada, y se valida antes de pedir la firma
    // pedida para otra sesión (la coordinadora desde su carpeta, o la terminal de una persona con --for-session), la
    // lista va relativa a la carpeta de trabajo de la sesión destino, nunca a la del proceso; la propia sesión, a la suya
    const deOtraSesion = !!pedida && pedida !== PROPIA;
    // una carpeta de otra sesión que no se ubica, o que ya no existe, no se reemplaza por la del proceso
    if (resuelta.problema && repoPedido !== null) {
      console.error(`marker.js adhoc set: ${resuelta.problema}: no declaré nada.`);
      process.exit(2);
    }
    const conLista = Array.isArray(payload.allowedFiles) && payload.allowedFiles.some((f) => typeof f === 'string' && f.trim());
    if (resuelta.problema && conLista) {
      console.error(`marker.js adhoc set: ${resuelta.problema}: que lo pida esa sesión, o pedilo con --repo <carpeta> (la carpeta de trabajo de esa sesión).`);
      process.exit(2);
    }
    const pedidaLista = LISTA.normalizar(payload.allowedFiles, { cwd: carpetaDeLaLista });
    if (pedidaLista.problema) {
      console.error(`marker.js adhoc set: ${LISTA.rechazoDeLaLista(pedidaLista.problema, { harness: enElArnes() })}`);
      process.exit(2);
    }
    // dos caminos cortos de una sesión no comparten una copia (así cada comando sabe cuál es el suyo): uno cuyas copias
    // pisan las de otro carril de la sesión no se abre. El que sobra de la misma copia que el primero no cuenta: se borra
    // al abrir (@story-10.34 B4)
    {
      const nuevas = io.copiasDelCarril({ cwd: carpetaDeLaLista, allowedFiles: pedidaLista.lista });
      const sobran = sobrantesDe(io, destino);
      for (const c of io.carrilesQueLleva(STATE_DIR, destino).carriles) {
        if (c.numero === CARRIL || sobran.some((x) => x.numero === c.numero)) continue;
        const pisa = io.copiasDelCarril(c.carril).filter((x) => nuevas.some((y) => y.clave === x.clave));
        if (!pisa.length) continue;
        console.error(`marker.js adhoc set: la lista pisa ${pisa.map((x) => x.real).join(', ')}, la copia de otro camino corto de la sesión ${destino} («${c.carril.reason || ''}», ${c.numero}): dos caminos cortos de una sesión no comparten una copia. Agrandá aquél desde su copia, o cerralo (adhoc clear --repo <su copia>) y pedí éste de nuevo. No declaré nada.`);
        process.exit(2);
      }
    }
    // el trabajo del carril: el repo y la rama de la carpeta de la lista (@story-10.34). Un commit suelto sin la rama de
    // la corrida, o git que no contesta, no abren: sin saber de qué trabajo es, el carril se perdería al cambiar la sesión
    // de número. Una carpeta que no es un repo abre como hoy, sin clave
    const { trabajoDe } = require('./work-id.js');
    const trabajoDelCarril = trabajoDe(carpetaDeLaLista);
    if (!trabajoDelCarril.clave && !trabajoDelCarril.fuera) {
      console.error(`marker.js adhoc set: no sé de qué trabajo es este camino corto: ${trabajoDelCarril.problema}${trabajoDelCarril.noMedido ? ' (no medido)' : ''}. No declaré nada.`);
      process.exit(2);
    }
    // la propia sesión sin carril, cuyo trabajo ya tiene uno de otra sesión: lo toma con `adhoc get`, sin otro click
    if (!actual && destino === PROPIA && trabajoDelCarril.clave) {
      const deOtra = paraTomar(trabajoDelCarril.clave, trabajoDe, carpetaDeLaLista);
      if (deOtra) {
        console.error(`marker.js adhoc set: tu trabajo (${trabajoDelCarril.rama}) ya tiene un camino corto de ${deOtra}: corré adhoc get desde esta copia y lo toma, con la firma que ya tiene. No declaré nada.`);
        process.exit(1);
      }
    }
    // entradas que nombran otro repo de la máquina que no está al lado: antes de pedir la firma, que si no firma rutas
    // que nadie edita (T-1519)
    const avisosDeLaRaiz = [];
    const deOtroRepo = LISTA.deOtroRepo(pedidaLista.sinCarpeta, { avisos: avisosDeLaRaiz });
    for (const aviso of avisosDeLaRaiz) console.error(`⚠️  marker.js adhoc set: ${aviso}.`);
    if (deOtroRepo.length) {
      console.error(`marker.js adhoc set: ${LISTA.rechazoDeLaLista(LISTA.textoDeOtroRepo(deOtroRepo, { cwd: carpetaDeLaLista }), { harness: enElArnes() })}`);
      process.exit(2);
    }
    const allowedFiles = pedidaLista.lista;
    // una lista fuera de todo repo casi siempre es un pedido desde otra carpeta: cada edición real va a frenar
    if (pedidaLista.sinRepo && pedidaLista.sinRepo.length) {
      console.error(`⚠️  marker.js adhoc set: ${pedidaLista.sinRepo.length} archivo(s) de la lista no caen dentro de ningún repo desde ${carpetaDeLaLista}: ${pedidaLista.sinRepo.slice(0, 5).join(', ')}. Si no es lo que querías, pedila de nuevo desde la carpeta del repo.`);
    }
    // lo que la rama ya guardó contra main también lo cuenta el freno al empujar: sin nombrarlo, el empuje pedía otra firma
    // sobre cupo y otra por la lista (T-1340). Se frena antes de pedir la firma, que cubre el pedido tal como se escribe
    // (no se le suma nada por dentro), con la lista y el cupo para repedirlo una sola vez. El arreglo de un rojo de CI se
    // mide desde la punta del pedido: no aplica, ni sobre uno abierto (abajo se frena con su motivo)
    // Lo cambiado sin guardar en una copia de trabajo aparte cuenta igual (T-1455): guardado entre el pedido y el click, la firma ya dada
    // no lo cubría y hacía falta otra. Es la misma medida del riesgo de más abajo, hecha una sola vez
    let medidaConLaRama = null;
    if (!payload.ciRojo && !(actual && actual.ciRojo)) {
      const BASE = require('./adhoc-base.js');
      const deLaRama = [];
      for (const repo of LISTA.reposDeLaLista(allowedFiles)) {
        // main al día antes de medir, como el freno antes de frenar: lo que ya entró por un merge no se pide
        const traida = BASE.traerBase(repo);
        // sin remoto no hay main que traer ni base contra qué medir: nada que avisar
        if (!traida.traida && traida.origen) console.error(`⚠️  marker.js adhoc set: ${traida.motivo}: mido contra el main que ya estaba en la copia, y puede pedir lo que ya entró.`);
        const r = BASE.loQueLaRamaYaGuardo(repo);
        if (r.falla) console.error(`⚠️  marker.js adhoc set: no pude medir lo que la rama ya guardó en ${repo} (${r.falla}): si nombra archivos que la lista no tiene, el empuje los va a pedir.`);
        deLaRama.push(...r.rutas);
      }
      const guardadas = new Set(deLaRama);
      medidaConLaRama = LISTA.riesgoConLaRama(allowedFiles, {});
      // sólo en una copia de trabajo aparte (su `.git` es un archivo): es de una sola tarea, y lo que tiene cambiado es
      // de ella. En la copia principal de una persona puede haber cambios suyos que no van en este arreglo
      const copiaAparte = (abs) => {
        const repo = BASE.raizDe(abs);
        try { return !!repo && fs.statSync(path.join(repo, '.git')).isFile(); } catch (_) { return false; }
      };
      const sinGuardar = new Set(medidaConLaRama.deLaRama.filter((abs) => !guardadas.has(abs) && copiaAparte(abs)));
      deLaRama.push(...sinGuardar);
      // una carpeta (un submódulo, un enlace a carpeta) no va en la lista: pedirla dejaría el carril sin abrir nunca
      const esArchivo = (abs) => { try { return !fs.statSync(abs).isDirectory(); } catch (_) { return true; } };
      const faltan = [...new Set(deLaRama.filter((abs) => esArchivo(abs) && LISTA.fueraDeLaLista({ lista: allowedFiles, filePath: abs, real: abs })))];
      const completa = [...allowedFiles, ...faltan];
      const { codigo, total } = LISTA.contar(completa);
      const cupoPedido = payload.maxFiles !== undefined ? payload.maxFiles : (actual ? actual.maxFiles : topes.maximo);
      // el cupo cuenta sólo el código, como al firmar (adhoc-list.js `problemaDeTopes`)
      const cupoNecesario = Math.max(cupoPedido, codigo);
      // con todo lo de la rama en la lista, el cupo lo juzga la lista misma (más abajo)
      if (faltan.length) {
        // desde una subcarpeta, lo de arriba no se puede nombrar (la lista no acepta «..» ni rutas enteras): con un solo
        // repo, la lista sugerida va desde su raíz, con `--repo`
        const conSubida = completa.some((f) => String(LISTA.relDeLaLista(f, carpetaDeLaLista, pedidaLista.hermanos)).split(/[\\/]/).includes('..'));
        const reposDeLaCompleta = LISTA.reposDeLaLista(completa);
        const desdeLaRaiz = conSubida && reposDeLaCompleta.length === 1 ? reposDeLaCompleta[0] : null;
        const rel = (f) => LISTA.relDeLaLista(f, desdeLaRaiz || carpetaDeLaLista, pedidaLista.hermanos);
        const sueltas = faltan.filter((f) => sinGuardar.has(f));
        const donde = sueltas.length === faltan.length ? 'la copia ya tiene cambiados sin guardar' : sueltas.length ? 'la rama ya guardó contra main, o tiene cambiados sin guardar,' : 'la rama ya guardó contra main';
        const lineas = [`marker.js adhoc set: ${donde} ${faltan.length} archivo(s) que la lista no nombra, y el freno los cuenta al ${sueltas.length === faltan.length ? 'guardar' : 'empujar'}: no pedí la firma.`];
        for (const f of faltan.slice(0, 20)) lineas.push(`   · ${rel(f)}${sinGuardar.has(f) ? ' (sin guardar)' : ''}`);
        if (faltan.length > 20) lineas.push(`   · … y ${faltan.length - 20} más`);
        if (sueltas.length) lineas.push('  Lo que está sin guardar y no es de este cambio, sacalo de la copia antes de pedirlo: lo que quede lo cuenta el freno al guardar.');
        // lo de la rama de riesgo alto se dice ya: repedir con la lista completa lo vuelve a frenar por el riesgo (T-1279),
        const riesgoDeLaRama = LISTA.riesgoDeLoDeLaRama(faltan);
        if (riesgoDeLaRama) lineas.push(`  Con eso, la lista es de ${LISTA.textoDelRiesgo(riesgoDeLaRama, { cwd: carpetaDeLaLista })}: un camino corto de riesgo alto lo abre una persona.`);
        if (cupoNecesario > ADHOC_CUPO_MAX) {
          lineas.push(`  Con lo de la rama son ${total} archivos (${codigo} de código): pide un cupo de ${cupoNecesario} y el camino corto llega hasta ${ADHOC_CUPO_MAX}. Si main ya trae parte, traé main a la rama y repetí; si no, esto va por historia.`);
        } else {
          const conCupo = cupoNecesario > cupoPedido || cupoNecesario > topes.maximo;
          lineas.push(`  Pedilo una sola vez con la lista completa (${completa.length} archivos)${conCupo ? ` y un cupo de ${cupoNecesario}` : ''}: una firma, en vez de otra sobre cupo y otra por la lista al empujar.`);
          // en la forma del pedido JSON, la que usa una sesión; en la terminal, cada una va con --file
          lineas.push(`  Lista completa: "allowedFiles": ${JSON.stringify(completa.map(rel))}${conCupo ? `, "maxFiles": ${cupoNecesario}` : ''}${desdeLaRaiz ? `, con --repo ${citar(desdeLaRaiz)}` : ''}`);
        }
        console.error(lineas.join('\n'));
        process.exit(2);
      }
      // un control nuevo pide después el inventario de controles y los dueños del código (T-1459): con los dos en la
      // lista desde el principio es una firma; pedidos cuando la prueba los reclama, son otras
      const delControl = LISTA.loQuePideUnControlNuevo(allowedFiles, { conoce: BASE.repoConoce });
      if (delControl) {
        const rel = (f) => LISTA.relDeLaLista(f, carpetaDeLaLista, pedidaLista.hermanos);
        const conLosDos = [...allowedFiles, ...delControl.faltan].sort();
        console.error([
          `marker.js adhoc set: la lista nombra ${delControl.controles.length === 1 ? 'un control nuevo' : `${delControl.controles.length} controles nuevos`} (${delControl.controles.slice(0, 5).map(rel).join(', ')}${delControl.controles.length > 5 ? ', …' : ''}) y no nombra ${delControl.faltan.map(rel).join(' ni ')}: no pedí la firma.`,
          '  Un control nuevo se clasifica en el inventario de controles y entra al archivo que dice quién aprueba cada control, que se vuelve a generar; las pruebas del arnés lo piden después, y sumarlos entonces es otra firma.',
          `  Pedilo una sola vez con ellos: "allowedFiles": ${JSON.stringify(conLosDos.map(rel))}`,
          '  Si al final no hace falta tocarlos, no pasa nada: la lista es un tope, no una obligación.',
        ].join('\n'));
        process.exit(2);
      }
    }
    const deCodigo = LISTA.contar(allowedFiles).codigo;
    if (payload.maxFiles !== undefined && deCodigo > payload.maxFiles) {
      console.error(`marker.js adhoc set: la lista nombra ${deCodigo} archivos de código y pedís un cupo de ${payload.maxFiles}: achicá la lista o pedí un cupo mayor.`);
      process.exit(2);
    }
    if (deCodigo > ADHOC_CUPO_MAX) {
      console.error(`marker.js adhoc set: la lista nombra ${deCodigo} archivos de código; el camino corto llega hasta ${ADHOC_CUPO_MAX}: esto va por historia.`);
      process.exit(2);
    }
    // una lista con más código que el tope de la organización es pasar el tope: el cupo sube a lo que nombra la lista
    // el cupo como se escribió, antes de completarlo: con él se compara el pedido repetido, como lo compara el freno
    const cupoEscrito = payload.maxFiles;
    if (payload.maxFiles === undefined && deCodigo > topes.maximo) payload.maxFiles = deCodigo;
    const cupoDeLaLista = payload.maxFiles !== undefined ? payload.maxFiles : (actual ? actual.maxFiles : topes.maximo);
    const malosTopes = LISTA.problemaDeTopes(allowedFiles, cupoDeLaLista);
    if (malosTopes) {
      console.error(`marker.js adhoc set: ${LISTA.rechazoDeLaLista(malosTopes, { harness: enElArnes() })}`);
      process.exit(2);
    }
    // cada entrada como se pide: la de un repo hermano con su nombre adelante (`B/src/a.cs`), nunca con «..»
    const relLista = allowedFiles.map((f) => LISTA.relDeLaLista(f, carpetaDeLaLista, pedidaLista.hermanos));
    // los repos de la lista y cuántos archivos de cada uno, para el resumen que lee quien firma. Varios repos se aprueban
    // como uno: los hermanos salen del grupo declarado (repo_group, en los dos sentidos) y la sesión no pregunta
    const RG = require('./repo-group.js');
    const reposDeLaLista = LISTA.reposDeLaLista(allowedFiles);
    const variosRepos = reposDeLaLista.length > 1;
    const nombreDelRepo = (raiz) => pedidaLista.hermanos.get(raiz) || path.basename(RG.checkoutPrincipal(raiz) || raiz);
    const enRepos = variosRepos ? ` en ${reposDeLaLista.length} repos: ${reposDeLaLista.map((r) => `${nombreDelRepo(r)} (${allowedFiles.filter((f) => relativeInside(r, f)).length})`).join(', ')}` : '';
    // otra sesión viva en el checkout de un hermano: dos sesiones no editan el mismo archivo sin saberlo
    for (const raiz of pedidaLista.hermanos.keys()) {
      let vivas = [];
      try { vivas = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'live-sessions.js')).others({ root: raiz, selfSessionId: destino, home: os.homedir() }).sessions; } catch (_) { vivas = []; }
      if (vivas.length) {
        const v = vivas[0];
        console.error(`marker.js adhoc set: la sesión ${v.id} está viva en ${nombreDelRepo(raiz)} (${raiz})${v.min != null ? `, anduvo hace ${v.min} min` : ''}${v.why ? ` (${v.why})` : ''}: cerrala o esperá a que termine, y pedí el arreglo de nuevo.`);
        process.exit(2);
      }
    }
    // una ruta de riesgo alto en la lista, o en lo que la rama ya cambió (lo que mide el freno de guardar, T-1279): la
    // firma de una persona lo dice, y sin una persona no se abre
    const conLaRama = medidaConLaRama || LISTA.riesgoConLaRama(allowedFiles, { ciRojo: payload.ciRojo !== undefined && payload.ciRojo !== null && payload.ciRojo !== false });
    const riesgoDeLaLista = conLaRama.riesgo;
    // la clasificación del carril (bajo, común o alto), que decide la máquina con la lista y queda escrita en el carril
    // para auditarla (T-1026). Usa la misma medida del riesgo alto de arriba
    const clasificacion = LISTA.clasificarCarril({ lista: allowedFiles, datos: payload.datos || (actual && actual.datos) || null, cwd: carpetaDeLaLista, riesgo: () => riesgoDeLaLista });
    // adelante en el resumen: se corta a los 200 caracteres, y el riesgo alto es lo primero que tiene que leer quien firma
    const conRiesgo = riesgoDeLaLista ? `${LISTA.textoDelRiesgo(riesgoDeLaLista)} · ` : '';
    const renglon = require('./adhoc-screen.js').enUnRenglon;
    console.error(`marker.js adhoc set: la lista (${allowedFiles.length} archivos): ${relLista.map(renglon).join(', ')}`);
    // quién más declara estos archivos: otra sesión de esta máquina, una de la otra o una rama empujada que no entró a
    // main (T-2097). Sólo un aviso, antes de la firma: no frena. En un proceso aparte y con tope: el despachador no carga
    // esa biblioteca, y lo que tarde o falle ahí no cuelga ni toca la firma de la lista
    try {
      const sf = path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'shared-files.js');
      const r = require('child_process').spawnSync(process.execPath, [sf, 'list-notice', STATE_DIR, destino, ...allowedFiles], { encoding: 'utf8', input: '', timeout: 40000, windowsHide: true });
      if (r.status === 0) for (const l of String(r.stdout || '').split('\n').filter(Boolean)) console.error(`marker.js adhoc set: ⚠️ ${l}`);
      else console.error(`marker.js adhoc set: no pude mirar quién más declara estos archivos (${r.error ? (r.error.code || r.error.message) : `salió ${r.status}`}): sigo`);
    } catch (e) { console.error(`marker.js adhoc set: no pude mirar quién más declara estos archivos (${e.message}): sigo`); }
    // en la terminal el dueño ve este resumen: el motivo y el cupo, como en la ventana
    const cupoPedido = payload.maxFiles !== undefined ? `hasta ${payload.maxFiles} archivos de implementación, sin pruebas ni guías` : `el cupo de la organización (${topes.maximo} archivos de implementación, o el que ya tenía)`;
    // el arreglo de un rojo de CI (lib/ci-red-lane.js): se valida más abajo, con la firma que pide el comando
    let ciRojo = null;
    let archivosDelRojo = [];
    // pasar el tope por delegación: sólo con las dos mitades (who-signs.js `sobreCupoDeUnaPersona`, T-1946), el perfil que la
    // nombra y la lista en los repos del arnés. null si lo puede firmar la coordinadora, o por qué no
    const pasaElTope = () => firmaDelPedido === firmas.SOBRE_CUPO;
    const sobreCupoDeUnaPersona = () => {
      if (!allowedFiles.every((f) => LISTA.raizDe(f))) return 'no sé de qué repo es cada archivo de la lista: pasar el tope lo aprueba el click de la persona';
      return require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).delegacion.sobreCupoDeUnaPersona({ repos: LISTA.reposDeLaLista(allowedFiles) });
    };
    // en los repos del arnés que nombra team-repos.json, abrir por delegación o ampliar sin firma no le manda aviso al
    // dueño (T-2200, decisión 99): queda en adhoc.log y lo cuenta el parte del día. Un archivo sin repo, un producto en la
    // lista o lo que no se pudo leer: el aviso de siempre. Sin el renglón escrito, como sin aviso
    const soloAlRegistro = () => {
      try {
        return allowedFiles.length > 0 && allowedFiles.every((f) => LISTA.raizDe(f))
          && require('../../../../scripts/lib/who-signs.js').delegacion.porQueNoSonDelArnes(LISTA.reposDeLaLista(allowedFiles)) === null;
      } catch (_) { return false; }
    };
    const anotarSinAviso = (que, texto, riesgo = null) => (appendLog('adhoc.log', { kind: 'ADHOC_NOTICE_LOGGED', que, destino, reason, texto, ...(riesgo ? { riesgo } : {}) })
      ? { ok: true } : { ok: false, motivo: 'no pude escribir en adhoc.log el renglón que en los repos del arnés reemplaza el aviso' });
    // los topes con que se declara el cupo: los de la organización, salvo lo que la coordinadora abre más grande en el arnés
    let topesDelCarril = topes;
    // por delegación, el dueño se entera antes de la constancia, por los canales del perfil: sin entrega, no hay arreglo
    const antes = (viaPedida, registro) => {
      // «hecho y avisado» (pestaña sin permisos) cuenta como delegado: tampoco lo leyó una persona
      if (viaPedida !== 'delegacion' && viaPedida !== 'avisado' && !(registro && registro.via === 'avisado')) return null;
      // cada negativa pasa por `negativaDelegada` (adhoc-list.js): la lista única de lo que levanta el modo suspendido
      // del perfil y lo que sigue del dueño, la misma que mira el freno (owner-window.js `pasaDelCupoDelegado`, T-1567).
      // Pasar el tope se niega acá, antes de firmar: una pestaña sin permisos nunca, y la delegación sin las dos mitades.
      // Negarlo después de `exigir` cerraba el renglón de la lista de firmas sin decisión del dueño y sin nada aplicado (T-1347)
      const sobreCupo = LISTA.negativaDelegada('sobre-cupo', !pasaElTope() ? null : viaPedida === 'delegacion' ? sobreCupoDeUnaPersona()
        : 'pasar el tope lo aprueba sólo el click de la persona, nunca la delegación ni una pestaña sin permisos');
      if (sobreCupo) return { codigo: 1, motivo: sobreCupo };
      // en los repos del arnés que nombra team-repos.json, por delegación el riesgo alto, lo de fábrica, el tamaño y sacar una
      // entrada los da la coordinadora (decisión 98, T-2195), cada uno con su medida: la misma que el freno (adhoc-list.js
      // `listaDelArnes`, con la clave de la negativa); en duda, false. Sólo la delegación de verdad: el guion recibe como
      // «delegacion» toda vía sin persona («hecho y avisado», el trámite), y ésas no se levantan (el freno tampoco:
      // `rutinaSinPermisos` mide sin la delegación)
      const delArnes = (clave, sacadas = []) => viaPedida === 'delegacion' && Boolean(registro) && registro.via === 'delegacion' && LISTA.listaDelArnes([...conLaRama.lista, ...sacadas], { riesgo: riesgoDeLaLista, clave });
      // la lista con más archivos de implementación que el cupo delegado: la niega también el freno (owner-window.js
      // `pasaDelCupoDelegado`); acá, para no guardar una lista más larga que el cupo con que queda (T-1799). Pasar el tope
      // es justamente eso, y ya tiene sus dos mitades. En el arnés, el cupo queda en lo que pide
      const pide = pasaElTope() ? 0 : Math.max(deCodigo, payload.maxFiles || 0);
      const mayorDelArnes = pide > topes.delegado && delArnes('tope-delegado');
      topesDelCarril = mayorDelArnes ? { ...topes, delegado: pide } : topes;
      const fueraDelDelegado = LISTA.negativaDelegada('tope-delegado', !pasaElTope() && deCodigo > topes.delegado ? `la lista nombra ${deCodigo} archivos de implementación y sin una persona se abren hasta ${topes.delegado}: uno mayor lo abre una persona, con su click` : null, { delArnes: mayorDelArnes });
      if (fueraDelDelegado) return { codigo: 1, motivo: fueraDelDelegado };
      // el modo suspendido del perfil, medido sólo para la delegación: el riesgo alto de los controles o del instalador con
      // las reglas que cubre (producción y lo sensible, no); lo demás, con que rija en los repos de la lista
      // pasar el tope no: su riesgo alto lo abre siempre una persona
      const suspendido = viaPedida === 'delegacion' && !pasaElTope() && riesgoDeLaLista ? LISTA.suspensionCubreLaLista(conLaRama.lista, riesgoDeLaLista) : null;
      const suspendida = viaPedida === 'delegacion' ? LISTA.suspensionRigeEnLaLista(conLaRama.lista) : null;
      if (suspendido) console.error(`marker.js adhoc set: ${LISTA.textoDelRiesgo(riesgoDeLaLista)}: con el modo suspendido hasta el ${suspendido.hasta} lo abre la coordinadora por delegación (approvals.suspended_until del perfil del equipo)`);
      // lo que no abre nadie más que una persona, antes del aviso: una ruta de riesgo alto
      const deRiesgo = LISTA.negativaDelegada('riesgo-alto', riesgoDeLaLista ? `la lista nombra una ruta de ${LISTA.textoDelRiesgo(riesgoDeLaLista)}: un camino corto de riesgo alto ${enElArnes() ? 'no lo abre la coordinadora por delegación: lo abre una persona' : 'lo abrís vos, en tu ventana'}` : null, { suspendida: suspendido, delArnes: Boolean(riesgoDeLaLista) && delArnes('riesgo-alto') });
      if (deRiesgo) return { codigo: 1, motivo: deRiesgo };
      // de fábrica (el perfil no nombra adhoc-lane), la coordinadora abre sólo el de riesgo bajo; «hecho y avisado» sigue igual
      const deFabrica = viaPedida === 'delegacion' && clasificacion.nivel !== 'bajo'
        && require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).delegacion.delegadaDeFabrica('adhoc-lane');
      const negativa = LISTA.negativaDelegada('de-fabrica', LISTA.negativaDeFabrica({ via: viaPedida, clasificacion, deFabrica }), { suspendida: suspendido || suspendida, delArnes: deFabrica && delArnes('de-fabrica') });
      if (negativa) return { codigo: 1, motivo: negativa };
      // ampliar por delegación: la lista nueva contiene entera la firmada (una firmada con `d:` la contiene `D:`). En el arnés
      // puede sacar entradas si no pasa el tope
      const faltan = actual && Array.isArray(actual.allowedFiles) ? LISTA.faltanEnLaNueva(actual.allowedFiles, allowedFiles) : [];
      const sacaEntradas = LISTA.negativaDelegada('ampliar-sacando', faltan.length ? LISTA.textoDeAmpliar(faltan.map((f) => LISTA.relDeLaLista(f, carpetaDeLaLista, pedidaLista.hermanos)), { harness: enElArnes() }) : null, { suspendida, delArnes: faltan.length > 0 && !pasaElTope() && delArnes('ampliar-sacando', faltan) });
      if (sacaEntradas) return { codigo: 1, motivo: sacaEntradas };
      // un solo carril delegado por repo: dos a la vez se pisan las cuentas
      const mios = new Set(allowedFiles.map(LISTA.raizDe).filter(Boolean));
      // los de toda la máquina, por el almacén: sin la carpeta no hay otros; una que no se lee no deja saber si ya hay uno
      // delegado en el repo
      const enDisco = io.todosLosCarriles(STATE_DIR);
      const sinLeer = LISTA.negativaDelegada('otro-carril', enDisco.problema ? `no pude leer los otros caminos cortos de la máquina (${enDisco.problema}): sin saber si ya hay uno delegado en este repo, no se abre por delegación` : null, { suspendida });
      if (sinLeer) return { codigo: 1, motivo: sinLeer };
      for (const { sesion: sid, numero, carril: o, vigente } of enDisco.carriles) {
        if (numero === CARRIL || !vigente) continue;
        if (!o || (o.via !== 'delegacion' && o.via !== 'avisado') || !Array.isArray(o.allowedFiles)) continue;
        const comun = o.allowedFiles.map(LISTA.raizDe).find((r) => r && mios.has(r));
        const otroCarril = LISTA.negativaDelegada('otro-carril', comun ? LISTA.textoOtroCarril(sid, comun, { harness: enElArnes() }) : null, { suspendida });
        if (otroCarril) return { codigo: 1, motivo: otroCarril };
      }
      const so = require('./save-ok.js');
      const notify = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'notify.js'));
      const cupo = cupoAlDeclarar({ pedido: payload.maxFiles, existing: actual, via: viaPedida, topes: topesDelCarril, sobreCupo: firmas.firmaDelPedidoAdhoc(process.argv.slice(4), topes.maximo, { cwd: carpetaDeLaLista, esCodigo: LISTA.esCodigoRel }) === firmas.SOBRE_CUPO && viaPedida === 'delegacion' });
      // el de una pestaña sin permisos lo abrió la propia sesión, sin firma: «hecho y avisado»
      const quien = registro && registro.via === 'avisado' ? `la sesión ${registro.sesion} abrió sin firma (pestaña sin permisos)` : 'la coordinadora abrió';
      const delRojo = ciRojo ? ` Es el arreglo del rojo de CI del pedido #${ciRojo.pedido} (${ciRojo.nombre}), control «${ciRojo.control}», sin plan ni revisores: ${relLista.join(', ')}.` : '';
      // de riesgo alto en el arnés (decisión 98; en un producto, con el modo suspendido, el texto de siempre): el texto y el renglón nombran la regla y el archivo, y la
      // coordinadora los lee en la terminal para nombrárselos al dueño
      const deRiesgoAlto = riesgoDeLaLista && riesgoDeLaLista.regla !== 'no-pude-saber' && delArnes('riesgo-alto')
        ? { regla: riesgoDeLaLista.regla, archivo: riesgoDeLaLista.archivo ? LISTA.relDeLaLista(riesgoDeLaLista.archivo, carpetaDeLaLista) : null } : null;
      const texto = `Arreglo rápido: ${quien} el de la sesión ${destino}: «${reason}» · hasta ${ciRojo ? firmas.TOPE_CI_ROJO : cupo} archivos, ${deRiesgoAlto ? `con ${LISTA.textoDelRiesgo(riesgoDeLaLista, { cwd: carpetaDeLaLista })}` : 'sin tocar lo sensible'}.${delRojo}`;
      const a = !(registro && registro.via === 'avisado') && viaPedida === 'delegacion' && soloAlRegistro() ? anotarSinAviso('abrio', texto, deRiesgoAlto)
        : so.avisar({ texto, canales: () => notify.canalesDeLaSesion(), mandar: (o) => notify.avisar(o) });
      const sinAviso = LISTA.negativaDelegada('sin-aviso', a.ok ? null : `sin aviso a la persona, la coordinadora no abre el arreglo rápido (${a.motivo})`);
      if (!sinAviso && deRiesgoAlto) console.error(`marker.js adhoc set: la coordinadora lo abre por delegación con ${LISTA.textoDelRiesgo(riesgoDeLaLista, { cwd: carpetaDeLaLista })}: quedó en adhoc.log con la regla y el archivo; nombráselos a la persona en el chat`);
      return sinAviso ? { codigo: 1, motivo: sinAviso } : null;
    };
    // la maqueta va antes del motivo: el resumen se corta a los 200 caracteres, y lo que se aprueba de nuevo es ella. Entero
    // queda en la terminal, antes de la firma, y en adhoc.log
    const datosDelCarril = payload.datos || (actual && actual.datos) || null;
    // lo lee quien firma: sin saltos de línea ni escapes que armen renglones falsos
    const { enUnRenglon } = require('./adhoc-screen.js');
    // una lista que toca una pantalla y va sin maqueta se dice antes de la firma (T-1218): el freno de guardar la pide recién
    // al commit, y anotarla después es firmar de nuevo. La conservada de la misma copia cuenta; el arreglo de un rojo de
    // CI no tiene maqueta. En el resumen va corto, antes del motivo que se corta a los 200; el motivo entero, en la terminal
    let pantallasSinMaqueta = [];
    const conservaMaqueta = actual && actual.mockup && !require('./adhoc-base.js').copiasQueSeReemplazan(actual, allowedFiles);
    if (!maqueta && !conservaMaqueta && payload.ciRojo === undefined) {
      try { pantallasSinMaqueta = require('./adhoc-screen.js').pantallasDeLaLista(allowedFiles); } catch (e) {
        console.error(`⚠ marker.js adhoc set: no pude ver si la lista toca una pantalla (${String(e && e.message || e).split('\n')[0]}): si la toca, al guardar se pide la maqueta aprobada y una captura.`);
      }
    }
    if (pantallasSinMaqueta.length) {
      const nombradas = pantallasSinMaqueta.map((f) => enUnRenglon(LISTA.relDeLaLista(f, carpetaDeLaLista, pedidaLista.hermanos)));
      console.error(`⚠ marker.js adhoc set: la lista toca una pantalla (${nombradas.slice(0, 3).join(', ')}${nombradas.length > 3 ? ', …' : ''}) y no anota la maqueta: al guardar, el freno pide la maqueta aprobada y una captura de lo construido. Si la maqueta ya está aprobada, sumala a este mismo pedido ("mockup": "<ruta>", "mockupApproved": "<quién y por qué vía>") y entra en esta firma; anotarla después pide firmar de nuevo. El motivo, entero: «${enUnRenglon(reason)}».`);
    }
    const conMaqueta = `${maqueta ? `, maqueta ${maqueta.file} aprobada por «${maqueta.approval}»` : ''}${pantallasSinMaqueta.length ? ', pantalla sin maqueta' : ''}${DATOS_TEXTO[datosDelCarril] ? `, ${DATOS_TEXTO[datosDelCarril]}` : ''}`;
    if (maqueta) console.error(`marker.js adhoc set: anota la maqueta ${enUnRenglon(maqueta.file)}, aprobada por «${enUnRenglon(maqueta.approval)}», con el motivo «${enUnRenglon(reason)}».`);
    const firmas = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'signatures.js'));
    // la misma regla que mira el freno: pasar el tope es otra firma
    const firmaDelPedido = firmas.firmaDelPedidoAdhoc(process.argv.slice(4), topes.maximo, { cwd: carpetaDeLaLista, esCodigo: LISTA.esCodigoRel });
    // el arreglo de un rojo de CI: sólo sobre el pedido en rojo de esta sesión, dentro de su repo y su tope, sin lo sensible
    if (payload.ciRojo !== undefined) {
      // sobre un arreglo común abierto heredaría su lista y su tope: se cierra uno y se abre el otro
      // la firma del rojo se calcula de las banderas: en JSON siempre sería otra, y el tope no diría por qué
      if (!String(process.argv[4] || '').startsWith('--')) {
        console.error('marker.js adhoc set: el arreglo de un rojo de CI se pide con banderas (--ci-red <pedido> --check "<control>" --reason … --data … --file …), no en JSON.');
        process.exit(2);
      }
      if (actual && !actual.ciRojo) {
        console.error('marker.js adhoc set: esta sesión tiene abierto un arreglo rápido común; el arreglo de un rojo de CI no se abre encima. Cerralo (marker.js adhoc clear) y pedí el del rojo.');
        process.exit(2);
      }
      if (firmaDelPedido !== firmas.CI_ROJO) {
        console.error(`marker.js adhoc set: la lista nombra más de ${firmas.TOPE_CI_ROJO} archivos, pruebas incluidas: el arreglo de un rojo de CI llega hasta ahí; lo demás va por el camino corto de siempre o por una historia.`);
        process.exit(2);
      }
      const v = require('./ci-red-lane.js').validarApertura({ stateDir: STATE_DIR, sesion: destino, pedido: payload.ciRojo, control: payload.control, allowedFiles, tope: firmas.TOPE_CI_ROJO });
      if (v.problema) {
        // la negativa por riesgo alto queda entre las firmas, con su regla: no abrió y no anota ninguna apertura
        if (v.regla) appendLog('gates.log', { name: 'ci-red-lane', status: 'denied', reason: 'riesgo-alto', rule: v.regla, pedido: Number(payload.ciRojo), destino });
        console.error(`marker.js adhoc set: ${v.problema}.`);
        process.exit(2);
      }
      ciRojo = v.ciRojo;
      archivosDelRojo = v.archivos;
    } else if (actual && actual.ciRojo) {
      // agrandar el arreglo de un rojo con un pedido común le sacaría los revisores con otra firma: no se mezcla
      console.error(`marker.js adhoc set: esta sesión tiene abierto el arreglo del rojo de CI del pedido #${actual.ciRojo.pedido}, sin revisores; un arreglo común no se le suma. Cerralo (marker.js adhoc clear) y abrí el que necesites.`);
      process.exit(2);
    }
    // una sesión, una copia a la vez (T-836): abrir el camino corto en otra copia reemplaza el de la anterior y pierde lo
    // hecho allá. Se avisa antes de la firma; no frena, porque uno detrás del otro es el uso normal
    const copiasViejas = require('./adhoc-base.js').copiasQueSeReemplazan(actual, allowedFiles);
    if (copiasViejas) console.error(`⚠ ${avisoDeOtraCopia({ destino, copias: copiasViejas, carril: actual, tocados })}`);
    // el modo de trabajo de la rama, antes de la firma y de escribir el carril: si no se puede leer no abre, y nadie clickea
    // una firma que no va a servir. Sin registro, como hoy
    const modoDelCarril = modoParaAbrir({ ciRojo, actual, otraCopia: !!copiasViejas, leer: () => modoDeLaRama(carpetaDeLaLista) });
    if (modoDelCarril && modoDelCarril.ilegible) negarPorElModo({ reason: 'modo-ilegible', motivo: modoDelCarril.ilegible }, { destino });
    const enLaLista = `${allowedFiles.length} archivo${allowedFiles.length === 1 ? '' : 's'} (${relLista.slice(0, 2).join(', ')}${relLista.length > 2 ? ', …' : ''})`;
    const delRojo = ciRojo ? `arreglo del rojo de CI del pedido #${ciRojo.pedido} (${ciRojo.nombre}${ciRojo.etapa ? `, falló «${ciRojo.etapa}»` : ''}), control «${ciRojo.control}», sin plan ni revisores, de la sesión ${destino}` : null;
    // ampliar la lista firmada sin otra firma: con las condiciones de `ampliacionSinFirma` y el aviso a la persona
    // entregado. Si falta una de las dos, la firma de siempre
    if (LISTA.pedidoYaAbierto({ actual, nueva: allowedFiles, reason, maxFiles: cupoEscrito, datos: payload.datos, maqueta, ciRojo: payload.ciRojo,
      firmaVigente: !!(actual && io.adhocFirmado(STATE_DIR, destino, actual)) })) {
      // el modo elegido en el cuadro después de abrir: se registra con el click, que es su firma; el carril no pide otra
      const conModo = modoTrasLaFirma({ WMC: cargarWMC(), ciRojo: actual.ciRojo, yaElegido: modoDelCarril, repo: carpetaDeLaLista, propia: PROPIA, sid: estado.SID, destino,
        firma: null, leer: () => modoDeLaRama(carpetaDeLaLista), soloConClick: true, change: { files: allowedFiles, risk: clasificacion, reason } });
      if (conModo.texto) console.error(conModo.texto);
      if (conModo.negado) negarPorElModo(conModo.negado, { destino, abierto: true });
      const conElModo = llevaElModo(conModo.modoDelCarril) ? { ...actual, workMode: conModo.modoDelCarril.workMode } : actual;
      if (conElModo !== actual) io.writeAdhoc(STATE_DIR, CARRIL, conElModo);
      if (conElModo !== actual && !actual.workMode) {
        anotarLoQueCorre(conElModo);
        if (loQueCorreElModo(conElModo)) console.error(`marker.js adhoc set: ${loQueCorreElModo(conElModo)}`);
      }
      console.error(`marker.js adhoc set: el camino corto de la sesión ${destino} ya está abierto con esta lista y este motivo (firmado por ${actual.via}): no hace falta otra firma${conElModo !== actual ? '; le sumé el modo elegido' : ' y no cambié nada'}. Seguí con el trabajo; no lo pidas de nuevo.`);
      process.stdout.write(JSON.stringify(conElModo, null, 2) + '\n');
      process.exit(0);
    }
    let r = null;
    const ampliacion = LISTA.ampliacionSinFirma({ actual, nueva: allowedFiles, reason, maxFiles: payload.maxFiles, datos: payload.datos, maqueta,
      sobreCupo: firmaDelPedido === firmas.SOBRE_CUPO, otraSesion: deOtraSesion, firmaVigente: !!(actual && io.adhocFirmado(STATE_DIR, CARRIL, actual)),
      riesgo: () => riesgoDeLaLista, clasificar: () => clasificacion });
    if (ampliacion.ok) {
      const agregadosRel = ampliacion.agregados.map((f) => LISTA.relDeLaLista(f, carpetaDeLaLista, pedidaLista.hermanos));
      const notify = require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'notify.js'));
      const texto = enUnRenglon(`Arreglo rápido: la sesión ${destino} sumó a su lista firmada, sin otra firma: ${agregadosRel.join(', ')} («${reason}»).`);
      const a = soloAlRegistro() ? anotarSinAviso('sumo', texto)
        : require('./save-ok.js').avisar({ texto, canales: () => notify.canalesDeLaSesion(), mandar: (o) => notify.avisar(o) });
      if (a.ok) r = { codigo: 0, via: actual.via, sinFirma: true, agregados: agregadosRel };
      else console.error(`marker.js adhoc set: la ampliación cumple para ir sin firma, pero el aviso a la persona no salió (${a.motivo}): sigue la firma de siempre.`);
    }
    // el arreglo del rojo de CI de su propio pedido lo abre la sesión sin firma (T-949): validarApertura ya lo ató al pedido
    // que ESTA sesión vio en rojo, al control que falló y al tope, y la CI lo vuelve a juzgar. Queda su renglón en
    // gates.log, que el portón lee como la firma del carril. Para otra sesión, o desde la terminal, la firma de siempre
    const soloDelDueno = () => require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).delegacion.soloDelDueno(firmas.CI_ROJO);
    if (!r && ciRojo && !deOtraSesion && !process.argv.includes('--terminal') && !soloDelDueno()) {
      // en el chequeo antes de la ventana no se abre nada: sale como sale `exigir`
      if (process.env[ow.PRECHEQUEO] === '1') { process.stdout.write(`${ow.PRECHEQUEO_OK}\n`); process.exit(0); }
      // la constancia del freno (T-985): que el freno vio este comando, de esta sesión, en esta carpeta. Sin ella sigue la
      // firma de siempre, y se dice por qué
      const vio = ow.consumirRojoPropio({ dir: STATE_DIR, sesion: estado.SID, argv: process.argv.slice(1), cwd: process.cwd() });
      if (vio.ok) {
        try {
          anotarFirma({ name: 'adhoc-lane:ci-rojo-open', status: 'ok', via: 'propia', sesion: estado.SID, destino, pedido: ciRojo.pedido, control: ciRojo.control });
        } catch (e) { console.error(`marker.js adhoc set: ${e.message}`); process.exit(1); }
        r = { codigo: 0, via: 'propia', sesion: estado.SID };
      } else console.error(`marker.js adhoc set: el arreglo del rojo propio no se abre sin firma: ${vio.motivo}.`);
    }
    // lo que la lista ya cambió se mide antes de la firma (T-2136 §2 A), con el mismo control de datos y las bases que se
    // van a anotar. Va en la pregunta sólo si entra entera; el sí cubre esa huella sólo si lo da una persona (abajo)
    const alAbrir = ciRojo || r ? null : medirDatosAlAbrir({ allowedFiles, previo: io.carrilVigente(STATE_DIR, CARRIL) });
    const resumenSinDatos = `${conRiesgo}arreglo rápido de la sesión ${destino}${enRepos}${conMaqueta}: «${reason}» · ${enLaLista} · ${cupoPedido}`;
    const conDatos = alAbrir && alAbrir.medido.huella ? `${resumenSinDatos} · y los datos que ya midió el control: ${textoDeLosDatos(alAbrir.medido)}` : null;
    const datosEnLaPregunta = !!conDatos && enUnRenglon(conDatos).length <= TOPE_DE_LA_PREGUNTA;
    if (conDatos && !datosEnLaPregunta) console.error(`marker.js adhoc set: el control de datos ya encontró ${alAbrir.medido.hallazgos.length} hallazgo(s), y no entran enteros en la pregunta de abrir: el click de los datos queda para guardar, como siempre.`);
    if (alAbrir && alAbrir.medido.problema) console.error(`marker.js adhoc set: no pude medir los datos al abrir (${alAbrir.medido.problema}): el click de los datos, si hace falta, queda para guardar.`);
    if (!r) {
      r = ow.exigir({ firma: firmaDelPedido, argv: process.argv.slice(1), resumen: enUnRenglon(delRojo ? `${conRiesgo}${delRojo}: «${reason}» · ${enLaLista} · hasta ${firmas.TOPE_CI_ROJO} archivos, pruebas incluidas`
        : datosEnLaPregunta ? conDatos : resumenSinDatos),
        propia: PROPIA, anotar: anotarFirma, antes });
    }
    if (r.codigo !== 0) {
      // la forma con JSON sólo si hace falta: la maqueta no entra en la otra, y hay motivos que no se pueden citar en ella
      const screen = require('./adhoc-screen.js');
      const sinJson = screen.motivoSeCita(reason) && (porBanderas || (!maqueta && require('./runtime-waiver.js').esWindows()));
      const pedidoEnJson = porBanderas ? JSON.stringify(payload) : String(payloadJson);
      const conLista = relLista.map((f) => ` --file ${/^[\w./-]+$/.test(f) ? f : `"${f}"`}`).join('');
      // el arreglo de un rojo de CI va sólo con banderas: su pedido y su control, siempre
      const delRojoEnTerminal = ciRojo ? `--ci-red ${ciRojo.pedido} --check "${ciRojo.control.replace(/"/g, '')}" ` : '';
      const pedidoEnTerminal = sinJson || ciRojo ? `${delRojoEnTerminal}--reason "${reason}"${payload.maxFiles !== undefined ? ` --max-files ${payload.maxFiles}` : ''}${payload.datos ? ` --data ${payload.datos}` : ''}${conLista}` : `'${pedidoEnJson.replace(/'/g, "'\\''")}'`;
      console.error(`🔒 marker.js adhoc set: la persona no lo aprobó — ${r.motivo}`);
      console.error('   El arreglo rápido lo aprueba una persona, no el agente: en la ventana de permiso, corriendo este comando solo y en su forma');
      console.error('   exacta (la ventana le muestra el motivo y el cupo), o con un click en el cuadro. En Codex, que no tiene cuadro, en su terminal:');
      // con la carpeta en --repo: la lista va relativa a ella, y la terminal de la persona puede estar en otra (o en otro
      // repo). Sin `cd … &&`, que Windows PowerShell 5.1 no tiene, y con la ruta estable de marker.js (@story-8.319, AC 8)
      const repoEnTerminal = /["$`%\r\n]/.test(carpetaDeLaLista) ? citar(carpetaDeLaLista) : `"${carpetaDeLaLista}"`;
      console.error(`     ${require('./open-runs.js').markerEstable(os.homedir())} adhoc set ${pedidoEnTerminal} --terminal --for-session ${destino} --repo ${repoEnTerminal}`);
      console.error('   Si la persona no lo pidió, preguntale en castellano llano si lo quiere como ajuste puntual o con story.');
      process.exit(r.codigo === 2 ? 2 : 1);
    }
    // una vía que este guion no conoce no se cuenta como ventana: no se declara
    if (!['delegacion', 'avisado', 'terminal', 'ventana', 'click', 'mensaje', 'propia'].includes(r.via) || (r.via === 'propia' && !ciRojo)) {
      console.error(`🔒 marker.js adhoc set: la firma volvió por una vía que no conozco (${r.via}); no declaré nada.`);
      process.exit(1);
    }
    // pasar el tope lo elige el dueño, con su click o su terminal; la coordinadora por delegación, sólo con las dos mitades
    const faltaUnaMitad = pasaElTope() && r.via === 'delegacion' ? sobreCupoDeUnaPersona() : null;
    const delegadoConLasDosMitades = pasaElTope() && r.via === 'delegacion' && faltaUnaMitad === null;
    if (pasaElTope() && !['click', 'terminal'].includes(r.via) && !delegadoConLasDosMitades) {
      const porque = faltaUnaMitad ? ` (${faltaUnaMitad})` : '';
      console.error(`🔒 marker.js adhoc set: pasar el tope lo aprueba sólo el click de la persona, nunca la delegación (salvo la coordinadora en los repos del arnés, si el perfil la nombra), y volvió por ${r.via}${porque}; no declaré nada.`);
      process.exit(1);
    }
    // la carpeta de otra sesión se lee una vez para la lista; si después de la firma da otra, lo que se abriría no es lo
    // firmado (T-1629)
    const sigue = LISTA.carpetaQueSigue({ antes: carpetaDeLaLista, repo: repoPedido, forSession: pedida, sesion: PROPIA, cwd: process.cwd(), casa: os.homedir() });
    if (sigue.problema) {
      console.error(`🔒 marker.js adhoc set: ${sigue.problema}. No abrí nada: pedilo de nuevo.`);
      process.exit(1);
    }
    const via = r.via;
    const by = r.sesion || estado.SID;
    // el sí de abrir cubre los datos medidos sólo si la persona los vio: en su terminal la pregunta va entera (el cuadro
    // de la coordinadora y la ventana muestran el motivo y la lista, no los datos). Y sólo si después del sí miden igual:
    // un archivo que cambió entre la pregunta y el sí trae otra cosa
    const datosVistos = (() => {
      if (!datosEnLaPregunta || via !== 'terminal') return null;
      const otra = medirDatosAlAbrir({ allowedFiles, previo: io.carrilVigente(STATE_DIR, CARRIL) });
      if (!otra || otra.medido.huella !== alAbrir.medido.huella) {
        console.error('marker.js adhoc set: los datos cambiaron entre la pregunta y el sí: el click de los datos queda para guardar.');
        return null;
      }
      return { huella: alAbrir.medido.huella, hallazgos: alAbrir.medido.hallazgos.slice(0, 5), alAbrir: true, via, at: nowIso() };
    })();
    if (datosEnLaPregunta && via !== 'terminal') console.error('marker.js adhoc set: el sí llegó por un cuadro que no muestra los datos medidos: el click de los datos queda para guardar.');
    // el carril de esta copia, releído después de la firma con el número elegido: nunca el de otra copia
    const existing = io.carrilVigente(STATE_DIR, CARRIL);
    // el carril anterior de la sesión en otra copia (ninguno de sus repos está en la lista nueva): lo que mide una copia
    // (los archivos tocados, las rutas, las bases, la marca de riesgo, las constancias y la maqueta) no pasa a la otra
    const copiasReemplazadas = require('./adhoc-base.js').copiasQueSeReemplazan(existing, allowedFiles);
    const delMismoRepo = existing && !copiasReemplazadas ? existing : null;
    const identidadDeAntes = delMismoRepo ? require('./adhoc-base.js').idDelCarril(delMismoRepo) : null;
    // lo hecho en la otra copia queda guardado, y lo guardado de esta copia vuelve (T-1284): valen por su huella
    const deVuelta = !delMismoRepo ? require('./adhoc-base.js').recuperarDeLaCopia(STATE_DIR, CARRIL, allowedFiles) : {};
    const pedido = payload.maxFiles !== undefined ? payload.maxFiles : (existing ? existing.maxFiles : topes.maximo);
    const maxFiles = ciRojo ? firmas.TOPE_CI_ROJO : cupoAlDeclarar({ pedido: payload.maxFiles, existing, via, topes: topesDelCarril, sobreCupo: firmaDelPedido === firmas.SOBRE_CUPO });
    // la marca del sobre cupo: la pone la firma nueva y se conserva mientras el cupo siga por encima del tope. Un carril
    // anterior con más que el tope no la tiene: termina con su número, sin pedirla
    const sobreCupo = firmaDelPedido === firmas.SOBRE_CUPO ? { sobreCupo: true, cupoPedido: maxFiles, eligio: via === 'delegacion' ? 'coordinadora' : 'persona' }
      : existing && existing.sobreCupo && maxFiles > topes.maximo ? { sobreCupo: true, cupoPedido: existing.cupoPedido, eligio: existing.eligio } : {};
    // el modo de trabajo (scripts/lib/work-mode-choice.js, desde la fecha del grupo del repo, en modes-launch.js), con la
    // vía de la firma y antes de escribir el carril. La carpeta del cambio es la de la sesión destino (o la de --repo)
    const trasLaFirma = modoTrasLaFirma({ WMC: cargarWMC(), ciRojo, yaElegido: modoDelCarril, repo: carpetaDeLaLista, propia: PROPIA, sid: estado.SID, destino,
      firma: { via, automatica: !!r.automatica }, why: reason, leer: () => modoDeLaRama(carpetaDeLaLista), soloConClick: !!existing,
      change: { files: allowedFiles, risk: clasificacion, reason } });
    if (trasLaFirma.negado) {
      if (trasLaFirma.texto) console.error(trasLaFirma.texto);
      negarPorElModo(trasLaFirma.negado, { destino, via, abierto: !!existing });
    }
    const modoAbierto = trasLaFirma.modoDelCarril;
    const obj = {
      reason, maxFiles,
      // la lista cerrada de archivos: el portón y el freno de guardar no dejan pasar lo que no nombra
      allowedFiles,
      files: delMismoRepo ? (delMismoRepo.files || []) : (deVuelta.files || []),
      declaredAt: existing ? existing.declaredAt : nowIso(),
      // ampliar o achicar la lista en la misma copia es el mismo trabajo: conserva quién es el carril, y lo que ya guardó
      // sigue contando para sus revisores, su pase y su cupo (adhoc-base.js `idDelCarril`). Otra copia u otro carril, no
      ...(identidadDeAntes ? { identidad: identidadDeAntes } : {}),
      lastTouch: nowIso(),
      // la carpeta de la lista (la de --repo, o la de la sesión destino), no la de quien lo pidió: `adhoc test --repo` y la
      // base del carril la leen (T-756). Quién lo pidió queda en adhoc.log
      cwd: carpetaDeLaLista,
      // el trabajo del carril (@story-10.34): la sesión que lo sigue lo toma por esta clave. Y desde cuándo lo lleva esta
      // sesión: agrandarlo en la misma copia no lo cambia
      ...(trabajoDelCarril.clave ? { trabajo: { clave: trabajoDelCarril.clave, repo: trabajoDelCarril.repo, rama: trabajoDelCarril.rama } } : {}),
      llevaDesde: (delMismoRepo && (delMismoRepo.llevaDesde || delMismoRepo.adoptedAt || delMismoRepo.declaredAt)) || nowIso(),
      via, by,
      // la clasificación del riesgo, para auditar quién podía firmarlo (T-1026)
      riesgo: { nivel: clasificacion.nivel, motivo: clasificacion.motivo, ...(clasificacion.regla ? { regla: clasificacion.regla } : {}) },
      ...sobreCupo,
      // la hora de la firma: el portón acepta la declaración sólo con el renglón `-signed` de su firma, de esta hora.
      // Ampliada sin firma, la de la lista firmada, con lo que sumó
      ...LISTA.camposDeLaFirma({ existing, sinFirma: !!r.sinFirma, agregados: r.agregados, ahora: nowIso() }),
      // la hora de fin que declaró la sesión con `adhoc until` sigue valiendo al agrandar el carril
      ...(existing && existing.until ? { until: existing.until } : {}),
      // la maqueta aprobada y la captura también: el freno de guardar mide si siguen valiendo
      ...(maqueta ? { mockup: { ...maqueta, at: nowIso() } } : (delMismoRepo && delMismoRepo.mockup ? { mockup: delMismoRepo.mockup } : {})),
      ...(delMismoRepo && delMismoRepo.capture ? { capture: delMismoRepo.capture } : {}),
      // y la base: anotar la maqueta no achica lo que se mide de la rama
      ...(delMismoRepo && delMismoRepo.bases ? { bases: delMismoRepo.bases } : {}),
      // la respuesta sobre los datos, y lo que anotó el freno de los datos y el click del dueño que lo dejó pasar
      ...(payload.datos ? { datos: payload.datos } : existing && existing.datos ? { datos: existing.datos } : {}),
      ...(delMismoRepo && delMismoRepo.frenoDatos ? { frenoDatos: delMismoRepo.frenoDatos } : {}),
      ...(delMismoRepo && delMismoRepo.datosPermitido ? { datosPermitido: delMismoRepo.datosPermitido } : {}),
      // el sí de una persona (click o terminal) a una pregunta que mostró los datos medidos cubre esa huella, no los
      // archivos: si al guardar los hallazgos son otros, el freno pide su click (T-2136 §2 A). Abierto por delegación o
      // con aviso, el click de los datos sigue aparte
      ...(datosVistos ? { datosPermitido: datosVistos } : {}),
      ...(existing && existing.untilAt ? { untilAt: existing.untilAt } : {}),
      // el arreglo de un rojo de CI: el pedido, el control que falló y la punta desde la que se mide
      ...(ciRojo ? { ciRojo } : {}),
      // el modo que se eligió para este cambio: las pruebas y el guardado leen esta copia, no el registro
      ...(llevaElModo(modoAbierto) ? { workMode: modoAbierto.workMode } : {}),
      // las rutas anotadas, la marca de riesgo, las constancias y el pase en vuelo, con el motivo que sea: valen por su
      // huella, y declarar el carril de nuevo no las vence
      ...(delMismoRepo ? Object.fromEntries(['rutas', 'riesgoAlto', 'revisoresEsperados', 'revisores', 'pase', 'paseLanzado', 'enVivo', 'pruebas', 'pruebasPorRepo', 'horas']
        .filter((k) => delMismoRepo[k] !== undefined).map((k) => [k, delMismoRepo[k]])) : {}),
      ...(!delMismoRepo ? Object.fromEntries(Object.entries(deVuelta).filter(([k]) => k !== 'files')) : {}),
    };
    // abrir trae la base de cada repo de la lista, como el primer toque: sin red abre igual, con la base «sin traer» y el
    // aviso. Un repo que ya tiene la suya la conserva. La base se anota con la raíz de git, la misma con que la busca la
    // medida al guardar (la de la lista lleva la letra de unidad en mayúscula y git puede devolverla en minúscula)
    const adhocBase = require('./adhoc-base.js');
    // las bases con que se midieron los datos al abrir: el freno de guardar mide contra las mismas
    if (alAbrir && alAbrir.bases) obj.bases = { ...alAbrir.bases, ...(obj.bases || {}) };
    for (const m of (alAbrir && alAbrir.avisos) || []) console.error(`⚠ ${m}`);
    for (const repo of [...new Set(allowedFiles.map(adhocBase.raizDe).filter(Boolean))]) {
      const b = adhocBase.conBase(obj, repo);
      if (b.adhoc.bases) obj.bases = b.adhoc.bases;
      if (b.aviso) console.error(`⚠ ${b.aviso}`);
    }
    // el arreglo de un rojo de CI se anota en el registro de su pedido antes que el carril: los topes son del pedido y
    // sobreviven al cierre. Sin anotarlo no abre; si después falla el marcador, el intento queda contado
    if (ciRojo) {
      const anotado = require('./ci-red-lane.js').anotarApertura({ stateDir: STATE_DIR, ciRojo, archivos: archivosDelRojo });
      if (anotado.problema) { console.error(`marker.js adhoc set: ${anotado.problema}; el arreglo del rojo de CI no abrió.`); process.exit(1); }
    }
    if (copiasReemplazadas) require('./adhoc-base.js').guardarAlCambiarDeCopia(STATE_DIR, CARRIL, existing, copiasReemplazadas);
    io.writeAdhoc(STATE_DIR, CARRIL, obj);
    if (Object.keys(deVuelta).length) require('./adhoc-base.js').olvidarDeLaCopia(STATE_DIR, CARRIL, allowedFiles);
    // declarar el carril de nuevo no conserva el pedido ni el permiso de un guardado ajeno
    require('./adhoc-foreign-save.js').borrarPermiso(STATE_DIR, CARRIL);
    // el que sobraba de la misma copia que el primero se va: el primero es el que vale
    if (CARRIL === io.sesionDelNumero(destino)) borrarSobrantes(io, destino, 'set');
    syncSessionState(destino);
    avisarOficina(destino);
    // el portón de edición apagado no apaga la firma; queda igual en bypass.log, que la revisión de la noche cuenta
    const gateOn = String(process.env.TYCON_STORY_GATE || '').toLowerCase() !== 'off';
    const maquina = r.registro && r.registro.maquina ? r.registro.maquina : null;
    appendLog('adhoc.log', { kind: existing ? 'ADHOC_UPDATE' : 'ADHOC_SET', reason, maxFiles, prevMaxFiles: existing ? existing.maxFiles : null,
      files: obj.files.length, cwd: process.cwd(), via, by, destino, ...(CARRIL !== destino ? { carril: CARRIL } : {}), riesgo: obj.riesgo.nivel, ...sobreCupo, ...(r.sinFirma ? { sinFirma: true, agregados: r.agregados } : {}), ...(maquina ? { maquina } : {}), ...(gateOn ? {} : { gate: 'off' }),
      ...(maqueta ? { mockup: maqueta.file, mockupApproved: maqueta.approval } : {}), ...(obj.datos ? { datos: obj.datos } : {}), allowedFiles,
      ...(ciRojo ? { ciRojo: { pedido: ciRojo.pedido, control: ciRojo.control, repo: ciRojo.nombre } } : {}),
      ...(copiasReemplazadas ? { otraCopia: copiasReemplazadas } : {}),
      // abrió como hoy, sin modo, en una rama que tiene uno: cuál, quién lo eligió y si era el de su historia
      ...(modoAbierto && modoAbierto.comoHoy ? { abrioConHistoria: { modo: modoAbierto.workMode.id, como: modoAbierto.como,
        ...(modoAbierto.heredado ? { heredado: true } : {}) } } : {}) });
    // el pedido lo dice (work-mode-choice.js lineasDelNucleo): va con la raíz del repo y la rama, como lo demás que lee
    if (modoAbierto && modoAbierto.comoHoy && modoAbierto.heredado) {
      appendLog('gates.log', { name: 'adhoc-inherited', status: 'ok', repo: carpetaDeLaLista, rama: require('./run-mode.js').branchOf(carpetaDeLaLista), modo: modoAbierto.workMode.id, destino });
      console.error(`marker.js adhoc set: ${SIN_MODO_HEREDADO}`);
    }
    // el modo también entra al ampliar la lista después de su click, y otra copia arranca de cero
    if (!(delMismoRepo && delMismoRepo.workMode)) anotarLoQueCorre(obj);
    // el arreglo de un rojo de CI queda también entre las firmas, con su pedido, su control y sus archivos
    if (ciRojo) appendLog('gates.log', { name: 'ci-red-lane', status: 'open', pedido: ciRojo.pedido, control: ciRojo.control, repo: ciRojo.nombre, via, files: relLista });
    if (!gateOn) appendLog('bypass.log', { kind: 'STORY_GATE_OFF_ADHOC', reason, cwd: process.cwd() });
    // el cupo cuenta archivos de implementación: con más entradas que el cupo, se dice cuántas cuentan, para que nadie lea
    // el cupo contra el largo de la lista (T-1799)
    if (!ciRojo && allowedFiles.length > maxFiles) console.error(`marker.js adhoc set: cupo de ${maxFiles} archivos de implementación: la lista nombra ${deCodigo} de implementación de sus ${allowedFiles.length} archivos (las pruebas, los datos y las guías no cuentan para el cupo).`);
    if (maxFiles < pedido) {
      const antes = Number(payload.maxFiles) > 0 ? `pediste ${pedido}` : (existing ? `tenía ${pedido}` : `el de la organización es ${pedido}`);
      console.error(`⚠ marker.js adhoc set: por la delegación el cupo queda en hasta ${maxFiles} archivos (${antes}); uno mayor lo aprueba una persona en su ventana.`);
    }
    if (trasLaFirma.texto) console.error(trasLaFirma.texto);
    process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
    // el aviso de las pruebas, al abrir y no recién al guardar; por la salida de errores: el JSON queda igual (@story-8.319)
    console.error(`Si este camino corto cambia código, guardar pide una corrida en verde: ${require('./open-runs.js').markerEstable(os.homedir())} adhoc test -- <el comando de las pruebas>. Si cambiás código después, se vence.`);
    // y lo demás que va a pedir antes de guardar, todo junto al abrir y no de a uno al guardar (T-2136)
    if (!ciRojo) console.error(textoDeLoQuePide({ obj, riesgo: riesgoDeLaLista, relLista, cwd: carpetaDeLaLista }));
    // en el repo del arnés el comando es uno, las pruebas de lo tocado (save-brake.js `textoFaltanLasPruebas`). Se mira si
    // el comando está en la carpeta, no el criterio del arnés: leerlo avisa cuando el arnés no está instalado
    if (fs.existsSync(path.join(carpetaDeLaLista, 'scripts', 'tools', 'test-changed.js'))) console.error('En el repo del arnés, el comando es node scripts/tools/test-changed.js --lane: las pruebas de lo tocado; el resto de las pruebas lo corre la CI del pedido.');
    if (ciRojo) console.error(`Arreglo del rojo de CI del pedido #${ciRojo.pedido}: sin plan ni revisores. Antes de guardar corre el control «${ciRojo.control}»; después de empujar, ${require('./open-runs.js').markerEstable(os.homedir())} adhoc ci-wait espera la compilación y cierra el arreglo con el verde.`);
    process.exit(0);
  }
  console.error('marker.js adhoc: uso — adhoc set \'{"reason":"…","maxFiles":N,"mockup":"<ruta>","mockupApproved":"<quién y por qué vía>"}\' [--for-session <id>] [--terminal] | adhoc actions | adhoc capture <imagen> | adhoc allow-data-change --changed "…" --recommends pasar|historia|descartar --why "…" | adhoc allow-foreign-save | adhoc until HH:MM | adhoc get | adhoc clear [--repo <copia>] | adhoc clear-orphan <sessionId>[~<copia>] [--only]');
  process.exit(2);
}

/**
 * El aviso de abrir el camino corto en otra copia: qué copia deja y qué deja allá (los archivos tocados, las
 * constancias, la maqueta). La salida que propone es la de la regla: una sesión, una copia a la vez.
 */
function avisoDeOtraCopia({ destino, copias, carril, tocados }) {
  const pierde = [];
  if (tocados > 0) pierde.push(`${tocados} archivo${tocados === 1 ? '' : 's'} tocado${tocados === 1 ? '' : 's'}`);
  const constancias = [['revisores', 'los revisores'], ['pase', 'el pase'], ['pruebas', 'las pruebas']]
    .filter(([k]) => carril[k] !== undefined || (k === 'pruebas' && carril.pruebasPorRepo !== undefined)).map(([, t]) => t);
  if (constancias.length) pierde.push(`la constancia de ${constancias.join(', ')}`);
  if (carril.mockup) pierde.push('la maqueta aprobada');
  // las constancias y lo tocado quedan guardados para esa copia (T-1284); la maqueta no
  const loQue = pierde.length ? `; lo hecho allá (${pierde.join(', ')}) queda guardado y vuelve si la sesión vuelve a esa copia, valiendo sólo si no cambió` : '';
  // las rutas, en un renglón: un nombre de carpeta con saltos o escapes no arma renglones falsos en lo que lee quien firma
  const { enUnRenglon } = require('./adhoc-screen.js');
  return `marker.js adhoc set: cambiás de copia. El camino corto de la sesión ${destino} en ${copias.map(enUnRenglon).join(', ')} se reemplaza por éste${loQue}. `
    + 'Una sesión lleva una copia a la vez: guardá y cerrá aquel antes (adhoc clear), o pasale este arreglo a otra sesión.';
}

/** El registro del modo (scripts/lib/work-mode-choice.js), o null si no carga: sin él, el camino corto de hoy. */
function cargarWMC() {
  try { return require(path.join(SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'work-mode-choice.js')); } catch (e) {
    console.error(`marker.js adhoc set: modo de trabajo: no cargó el registro de modos (${e.message}): el camino corto abre como hoy, sin modo`);
    return null;
  }
}

const SIN_MODO_HEREDADO = 'sin modo: la rama ya tenía el de su historia';

/** El modo no deja abrir el camino corto, o no se pudo guardar el que eligió una persona: lo anota, dice cómo seguir y sale. */
function negarPorElModo({ reason, motivo }, { destino, via = null, abierto = false }) {
  appendLog('gates.log', { name: 'adhoc-mode', status: 'denied', reason, destino, ...(via ? { via } : {}) });
  const como = reason === 'delegado-sin-modo' ? 'esto lo abre una persona, o va con historia (`pipeline.js start`)'
    : `no pude ${reason === 'modo-ilegible' ? 'leer' : 'guardar'} el modo de trabajo elegido (${motivo}): volvé a elegirlo con \`work-mode-choice.js choose\` y repetí este comando`;
  console.error(`marker.js adhoc set: ${como}. ${abierto ? 'No cambié el camino corto que está abierto' : 'No abrí el camino corto'}.`);
  process.exit(2);
}

/**
 * El modo de trabajo del camino corto que se abre. El cuadro lo ve y lo contesta la sesión que corre el comando, también
 * con `--for-session`: el gancho anota el click con esa sesión, así que el registro se busca con ella y no con la destino.
 * Ofrece los mismos modos que una historia. `firma` es la vía de la firma de abrir (`{ via, automatica }`) y `why` el
 * motivo del arreglo, que queda de nota si nadie eligió: con una firma delegada y la persona ausente, el registro va en un
 * modo sin historia. `soloConClick`: no registra sin el click de una persona (un carril que ya estaba abierto: ampliarlo no
 * elige un modo por nadie). `change` (los archivos, su riesgo y el motivo) es de lo que sale el modo que el cuadro sugiere.
 */
function modoAlAbrir({ WMC, repo, quienLlama, destino, firma = null, why = null, soloConClick = false, change = null }) {
  if (!WMC) return null;
  // el click es de quien contestó el cuadro (quienLlama); la ficha de la prioridad, de la sesión que trabaja el cambio
  try {
    return WMC.atEntry({ repo, sesion: quienLlama, ...(destino && destino !== quienLlama ? { sesionDeTrabajo: destino } : {}),
      ...(change ? { change } : {}), ...(firma ? { firma, why } : {}), ...(soloConClick ? { presente: true, presencia: { causa: null } } : {}) });
  } catch (e) { return { ok: false, motivo: `no ofrezco el cuadro: ${e.message}; abro como hoy, sin modo` }; }
}

/**
 * El modo después de la firma y antes de escribir el carril: registra el de la rama si todavía no tiene uno y lo lee.
 * El arreglo de un rojo de CI no lo mira. Devuelve `{ modoDelCarril, texto?, negado? }`: con `negado` (`{ reason, motivo }`) el
 * carril no se escribe: la delegación no pudo poner uno, o una persona eligió y no quedó guardado o no se puede leer.
 */
function modoTrasLaFirma({ WMC, ciRojo, yaElegido, repo, propia, sid, destino, firma, why, leer, soloConClick = false, change = null }) {
  if (ciRojo) return { modoDelCarril: null };
  // la sesión que corre el comando; en la terminal de la persona, sin sesión propia, la del pedido
  const quienLlama = propia && propia !== '_nosession' ? propia : sid;
  const delegado = { reason: 'delegado-sin-modo' };
  if (yaElegido) {
    // al abrir por delegación, un modo con historia no baja: uno de historia corta no abre, y uno de historia completa
    // abre como hoy, sin modo
    const noBaja = WMC && firma && firma.via === 'delegacion' && !soloConClick ? WMC.delegacionNoBaja({ repo, sesion: quienLlama }) : null;
    if (noBaja && noBaja.historia !== 'full') return { modoDelCarril: null, negado: delegado, texto: `modo de trabajo: ${noBaja.motivo}` };
    return { modoDelCarril: noBaja && yaElegido.historia !== 'none' ? { ...yaElegido, comoHoy: true } : yaElegido };
  }
  const modo = modoAlAbrir({ WMC, repo, quienLlama, destino, firma, why, soloConClick, change });
  if (!modo) return { modoDelCarril: null };
  // lo delegado que no puede llevar un modo sin historia no abre, salvo sobre uno de historia completa: es el arnés de hoy
  if (!modo.ok) {
    const negado = modo.elegido ? { reason: 'modo-sin-guardar', motivo: modo.motivo } : modo.negado && modo.historia !== 'full' ? delegado : null;
    return { modoDelCarril: null, ...(negado ? { negado } : {}), texto: `modo de trabajo: ${modo.motivo}${modo.cuadro && modo.cuadro.questions ? ` — cuadro: ${JSON.stringify({ questions: modo.cuadro.questions })}` : ''}` };
  }
  const registrado = `modo de trabajo: registrado «${modo.registro.nombre}»${modo.motivo_ficha ? ` — ${modo.motivo_ficha}: este cambio no tiene prioridad en ningún lado` : ''}${modo.aviso ? ` — ${modo.aviso}` : ''}`;
  const leido = marcarComoHoy(leer());
  if (!leido || leido.ilegible) return { modoDelCarril: null, negado: { reason: 'modo-ilegible', motivo: leido ? leido.ilegible : 'el registro no aparece en la rama' }, texto: registrado };
  // sin historia, el plan lo aprueba siempre una persona: con ella ausente, el código queda esperando, y se sabe al abrir
  const espera = firma && firma.via === 'delegacion' && llevaElModo(leido) && require('./storyless-plan.js').pidePlan(leido.workMode)
    ? '; su plan va a esperar a que lo apruebe una persona' : '';
  // lo que queda en el carril, dicho: el registro solo no dice si el camino corto lleva el modo
  return { modoDelCarril: leido, texto: `${registrado} — ${!leido.comoHoy ? `el camino corto lo lleva${espera}` : leido.heredado ? SIN_MODO_HEREDADO : 'nadie lo eligió: el camino corto abre como hoy, sin modo, y queda anotado'}` };
}

/**
 * El modo de trabajo de la rama: `{ workMode, historia, como, heredado }`, `{ ilegible: <por qué> }`, o null sin registro
 * aceptado. `workMode` es el mismo que escribe la corrida con historia en su marcador (`run-mode.workModeOf`), y es lo que
 * queda en el carril; `heredado`: se eligió para la historia de la rama y no para este cambio.
 */
function modoDeLaRama(repo) {
  let ilegible = null;
  const log = (o) => { appendLog('gates.log', o); if (o && o.name === 'mode-read-failed') ilegible = o.error; };
  const RM = require('./run-mode.js');
  const reg = RM.modeOf({ repo, log, alAbrir: true });
  if (ilegible) return { ilegible };
  if (!reg || !reg.copia) return null;
  return { workMode: RM.workModeOf(reg, { log }), historia: reg.copia.story || 'full', como: reg.como || null, unico: reg.sin_persona_por === 'only-mode', heredado: Boolean(reg.historia) };
}

/**
 * El modo con que abre el camino corto. El arreglo de un rojo de CI no lo mira: es una casilla de «Guardar el cambio»,
 * no un camino corto aparte. Un carril ya abierto en esta copia conserva el suyo, también sin modo: lo escrito al abrir
 * es lo que leen las pruebas y el guardado, aunque después se saque la fecha de los modos. Si no, el de la rama (`leer`).
 */
function modoParaAbrir({ ciRojo, actual, otraCopia, leer }) {
  if (ciRojo) return null;
  if (actual && !otraCopia) return actual.workMode ? { workMode: actual.workMode } : null;
  return marcarComoHoy(leer());
}

/**
 * El camino corto abre como hoy, sin modo en el carril, y lo anota (`comoHoy`) si nadie eligió uno para este cambio: el de la
 * rama es de su historia, o es el predeterminado que quedó sin persona. Uno sin historia que puso una delegación lo lleva, y el
 * único modo activo también: no había otro que elegir.
 */
function marcarComoHoy(m) {
  return m && !m.ilegible && (m.heredado || (m.como === 'sin-persona' && m.historia !== 'none' && !m.unico)) ? { ...m, comoHoy: true } : m;
}
/** ¿El carril lleva el modo? */
const llevaElModo = (m) => !!m && !!m.workMode && m.comoHoy !== true;

module.exports = {
  cmdAdhocClearOrphan, cmdAdhocAllowDataChange, cmdAdhocAllowForeignSave, cmdAdhoc, tomarAlLeer, modoAlAbrir, textoDeLoQuePide,
  modoParaAbrir, modoTrasLaFirma, SIN_MODO_HEREDADO,
};
