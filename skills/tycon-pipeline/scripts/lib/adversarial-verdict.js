'use strict';
/**
 * adversarial-verdict.js — ¿el pase adversarial está atendido? Y qué hacer con uno de otra sesión.
 * Lo usan `marker.js` (el freno de «Preparar el pull request») y `pipeline.js` (`next`): una sola copia del criterio.
 *
 * `veredictoPaseAdversarial` vive acá y no en `marker.js` (que no exporta nada) para que `next` lo use: sin
 * él, `next` pediría relanzar siempre un pase de otra sesión —también uno ya cerrado, y relanzar un pase cerrado bloquea «Preparar el pull request».
 */

// las instrucciones lo mandan correr (`comprobar`): con un Node viejo, el piso lo dice antes de que el resto no se pueda leer
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * ¿El pase adversarial quedó atendido? Pura: lee el marker y devuelve
 * `{ veredicto: 'paso'|'bloqueo', motivo, runId, launchedAt }`.
 *
 * Lanzado → pasa con un resultado `tipo: '5b'` anotado en o después del ÚLTIMO lanzamiento (`resultado`), o con
 * el abandono de ESE lanzamiento (`abandonado`); si los resultados que hay son de un lanzamiento anterior —el
 * pase se relanzó— bloquea (`resultado-de-otro-lanzamiento`); sin nada, `sin-resultado`.
 * No lanzado → pasa con el salteo que decidió el portón (`salteado` / `salteado-forzado`), o con un resultado del pase
 * anotado aunque nadie haya registrado el lanzamiento (`resultado-sin-lanzamiento`), y si no, `no-atendido`:
 * la bandera `deepReviewDone` de una corrida vieja NO cuenta, porque es justo lo que cualquiera escribía a mano.
 * «No lo pude leer» no es «está»: un registro que no es lista o un lanzamiento sin fecha bloquean con su nombre.
 * Un último resultado `no-medido` (alguna lente sin medir o algún hallazgo sin veredicto) bloquea como
 * `pase-no-medido`: el pase que no revisó todo es un pase que falta.
 */
function veredictoPaseAdversarial(marker) {
  const m = marker || {};
  const adv = m.adversarial || null;
  const runId = adv && typeof adv === 'object' ? (adv.runId || null) : null;
  const launchedAt = adv && typeof adv === 'object' && adv.launchedAt !== undefined && adv.launchedAt !== null ? adv.launchedAt : null;
  const res = (veredicto, motivo, extra) => ({ veredicto, motivo, runId, launchedAt, ...(extra || {}) });
  if (m.adversarialPasses !== undefined && m.adversarialPasses !== null && !Array.isArray(m.adversarialPasses)) {
    return res('bloqueo', 'registro-ilegible', { campo: 'adversarialPasses' });
  }
  const pases = Array.isArray(m.adversarialPasses) ? m.adversarialPasses : [];
  const skip = m.adversarialSkip && typeof m.adversarialSkip === 'object' ? m.adversarialSkip : null;
  if (adv) {
    const desde = Date.parse(launchedAt);
    if (!Number.isFinite(desde)) return res('bloqueo', 'lanzamiento-sin-fecha', { campo: 'adversarial.launchedAt' });
    const del5b = pases.filter((p) => p && p.tipo === '5b');
    const vigentes = del5b.filter((p) => Date.parse(p.ts) >= desde);
    // El abandono de ESTE lanzamiento con el interruptor es la decisión del dev y gana: es la salida que el propio
    // freno del pase no medido ofrece (con el orden al revés, no destrabaría). Casos: tests/adversarial-unmeasured.test.js.
    if (skip && skip.abandonado === true && skip.runId === runId) return res('paso', 'abandonado');
    // Un pase que no revisó todo es un pase que falta: cuenta el ÚLTIMO resultado del lanzamiento.
    if (vigentes.length && vigentes[vigentes.length - 1].veredicto === 'no-medido') return res('bloqueo', 'pase-no-medido', { pase: vigentes[vigentes.length - 1] });
    if (vigentes.length) return res('paso', 'resultado');
    if (del5b.length) return res('bloqueo', 'resultado-de-otro-lanzamiento');
    return res('bloqueo', 'sin-resultado');
  }
  if (skip) return res('paso', skip.forzado === true || skip.abandonado === true ? 'salteado-forzado' : 'salteado');
  // Resultado del pase anotado sin lanzamiento registrado:
  // el resultado ES la constancia que el paso pide; queda con su propio motivo, visible en el registro.
  const del5b = pases.filter((p) => p && p.tipo === '5b');
  if (del5b.length && del5b[del5b.length - 1].veredicto === 'no-medido') return res('bloqueo', 'pase-no-medido', { pase: del5b[del5b.length - 1] });
  if (del5b.length) return res('paso', 'resultado-sin-lanzamiento');
  return res('bloqueo', 'no-atendido');
}

/**
 * Para `next`: «atendido» es `paso`, y también un `bloqueo` por `resultado-de-otro-lanzamiento`
 * —ése lo frena «Preparar el pull request», y pedir otro lanzamiento desde `next` lo empeora—.
 */
function paseAtendido(v) {
  return !!v && (v.veredicto === 'paso' || v.motivo === 'resultado-de-otro-lanzamiento');
}

// La regla para un pase lanzado por otra sesión y sin resultado (sin preguntarle a
// nadie). Preguntar sería una espera humana nueva justo donde se quieren ganar minutos; relanzar siempre
// tiraría 20 a 40 minutos cuando la otra sesión sigue viva y entrega sola.
const ESPERA_MAX_MIN = 45;
const HILO_VIVO_MIN = 10;
const REGLA_PASE_AJENO =
  `se espera si el lanzamiento tiene menos de ${ESPERA_MAX_MIN} min y la sesión que lo lanzó sigue viva ` +
  `(su conversación cambió hace menos de ${HILO_VIVO_MIN} min); si no, se relanza en el paso del pase adversarial`;

/** HH:MM en la hora de la máquina (la que ve quien usa la máquina). */
function horaCorta(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '??:??';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Hace cuántos minutos cambió la conversación de una sesión, o null si no se encuentra. Mismo criterio que
 * `scripts/hooks/session-collision-guard.js`: la fecha de modificación de `~/.claude/projects/<carpeta>/<sid>.jsonl`.
 */
function minutosDesdeElHilo(sid, { home = os.homedir(), ahora = Date.now() } = {}) {
  if (!sid) return null;
  const base = path.join(home, '.claude', 'projects');
  let carpetas = [];
  try { carpetas = fs.readdirSync(base); } catch { return null; }
  let mejor = null;
  for (const c of carpetas) {
    try {
      const st = fs.statSync(path.join(base, c, `${sid}.jsonl`));
      const min = (ahora - st.mtimeMs) / 60000;
      if (mejor === null || min < mejor) mejor = min;
    } catch { /* no está en esta carpeta */ }
  }
  return mejor;
}

/**
 * Qué hacer con un lanzamiento de otra sesión sin resultado. Devuelve la acción pendiente de `next`:
 * `{ kind: 'esperar-pase-ajeno' | 'relanzar-pase-ajeno', message, rule, why }`.
 */
function reglaPaseAjeno(adv, opts = {}) {
  const ahora = opts.ahora || Date.now();
  const sid = String(adv.sessionId || '?');
  const desde = Date.parse(adv.launchedAt);
  const edadMin = Number.isFinite(desde) ? (ahora - desde) / 60000 : null;
  const hiloMin = minutosDesdeElHilo(adv.sessionId, { home: opts.home, ahora });
  const reciente = edadMin !== null && edadMin < ESPERA_MAX_MIN;
  const viva = hiloMin !== null && hiloMin < HILO_VIVO_MIN;
  const cuando = `pase lanzado por otra sesión (${sid.slice(0, 8)}) a las ${horaCorta(adv.launchedAt)}, sin resultado`;
  const edad = edadMin === null ? 'sin hora de lanzamiento legible' : `lanzado hace ${Math.round(edadMin)} min`;
  const hilo = hiloMin === null ? 'su conversación no está en esta máquina' : `su conversación cambió hace ${Math.round(hiloMin)} min`;
  if (reciente && viva) {
    return {
      kind: 'esperar-pase-ajeno',
      message: `${cuando}: se ESPERA su resultado (lo anota esa sesión con mark-adversarial-result). Seguí con los revisores; no lo relances.`,
      rule: REGLA_PASE_AJENO,
      why: `${edad} y ${hilo}`,
    };
  }
  return {
    kind: 'relanzar-pase-ajeno',
    message: `${cuando}: se RELANZA en el paso del pase adversarial (§JOIN de step-08-adversarial-pass.md).`,
    rule: REGLA_PASE_AJENO,
    why: !reciente ? `${edad} (tope ${ESPERA_MAX_MIN} min)` : `${edad}, pero ${hilo} (tope ${HILO_VIVO_MIN} min)`,
  };
}

// La salida aprobada cuando Codex no contesta y la sesión no tiene la herramienta Workflow.
// 🔴 El guion del pase lleva una copia LITERAL (corre en una caja sin `require`):
// `tests/adversarial-unmeasured.test.js` T9 compara las dos.
const SALIDA_APROBADA = 'la salida aprobada: un pase propio con agentes de Claude — cazadores con Sonnet, un verificador aparte por hallazgo que corre el código, juicio con Opus, nunca Fable (workflow-lite.js --agents-dir, step-08-adversarial-pass.md §«Sin Codex ni Workflow»)';

// Sin la hora del lanzamiento, la prueba de una lente limpia no puede ser más vieja que esto respecto del resultado.
const VENTANA_SIN_LANZAMIENTO_MS = 12 * 60 * 60 * 1000;

const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };

// Las miradas del pase, por nombre exacto: el cierre exige que el resultado traiga cada una. 🔴 Es una copia de la lista
// `LENSES` de adversarial-verify.workflow.js, que corre en una caja sin `require` y no se puede importar:
// tests/adversarial-write-check.test.js T10 compara las dos.
const LENTES_DEL_PASE = Object.freeze(['traversal-completeness', 'determinism-ordering', 'false-negative-classification',
  'false-positive-edge', 'algorithmic-correctness', 'integration-contracts']);

// Lo mínimo que ocupa una constancia con su comando y lo que mostró, contada sin blancos (16 saltos de línea no son una
// constancia): debajo, falta una de las dos cosas. Medido sobre 414 constancias reales de cazadores: la más chica tiene
// 86, y el 1 % más chico, 113.
const CONSTANCIA_MINIMA_BYTES = 64;
// Lo que se lee de una constancia para contarla: alcanza con saber si pasa el piso.
const CONSTANCIA_LECTURA_BYTES = 64 * 1024;
/** Los bytes de la constancia sin contar blancos, o null si no se pudo leer. */
function bytesSinBlancos(archivo) {
  let fd = null;
  try {
    fd = fs.openSync(archivo, 'r');
    const buf = Buffer.alloc(CONSTANCIA_LECTURA_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return Buffer.byteLength(buf.subarray(0, n).toString('utf8').replace(/\s+/g, ''), 'utf8');
  } catch (_) {
    return null;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ya se leyó lo que se pudo */ } }
  }
}

/**
 * Por qué una lente que el guion dio por medida no cuenta, o null si cuenta. Toda lente medida, con hallazgos o sin
 * ellos, tiene su prueba en `<carpeta del resultado>/step-05b-probes/caza-<lente>`, con un `COMO-SE-CORRIO.txt` de al
 * menos CONSTANCIA_MINIMA_BYTES y no anterior a `desde`: un hallazgo, refutado o confirmado, no reemplaza la búsqueda.
 * Una con hallazgos además trae en `detalle` exactamente esos hallazgos. Una limpia necesita además algo corrido en este
 * pase (`corrioAlgo`): la nota sola es la palabra del cazador. Se garantiza
 * que la prueba exista, sea de este pase, tenga algo escrito y se pueda abrir; qué dice no se juzga.
 */
function motivoDeLente(l, { detalle, resultado, repo, desde }) {
  const n = l.count;
  if (!Number.isInteger(n) || n < 0) return 'conteo ilegible';
  if (n > 0 && detalle.filter((d) => d && d.lens === l.lens).length !== n) return 'el conteo no coincide con el detalle';
  if (!resultado) return 'sin la ruta del resultado no se puede mirar la prueba guardada';
  // el nombre de la lente es un nombre, no una ruta: con «/» o «..» dos lentes podrían caer en la misma carpeta
  if (typeof l.lens !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(l.lens) || l.lens.includes('..')) return 'nombre de lente ilegible';
  const propia = path.join(real(path.join(path.dirname(resultado), 'step-05b-probes')), `caza-${l.lens}`);
  // un enlace a la carpeta (o al archivo) de otra lente es repartir una prueba entre dos nombres: no cuenta
  let carpeta;
  try { carpeta = fs.lstatSync(propia); } catch (_) { carpeta = null; }
  if (carpeta && !carpeta.isDirectory()) return 'la carpeta de la lente es un enlace, no una carpeta propia';
  const esperada = real(propia);
  if (typeof l.probe_dir !== 'string' || !l.probe_dir || real(path.resolve(repo || process.cwd(), l.probe_dir)) !== esperada) {
    return 'la prueba no está en la carpeta de la lente';
  }
  let st;
  try { st = fs.lstatSync(path.join(esperada, 'COMO-SE-CORRIO.txt')); } catch (_) { return 'sin prueba guardada en disco'; }
  if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) return 'la prueba es un enlace a otro archivo, no una propia';
  if (!st.isFile() || st.size === 0) return 'sin prueba guardada en disco';
  const escritos = bytesSinBlancos(path.join(esperada, 'COMO-SE-CORRIO.txt'));
  if (escritos === null) return 'sin prueba guardada en disco';
  if (escritos < CONSTANCIA_MINIMA_BYTES) {
    return `constancia sin el comando o sin lo que mostró (${escritos} bytes sin contar blancos; escribí el comando, desde qué carpeta y lo que mostró)`;
  }
  const piso = pisoDelPase(resultado, desde);
  if (Number.isFinite(piso) && st.mtimeMs < piso) return 'la prueba es de un pase anterior';
  // una lente repetida (juntarRepeticion) comparte el lanzamiento con su primer intento: su prueba tiene que ser
  // posterior al resultado de ese intento, o vale la que dejó el cazador que se cortó
  const repetida = Date.parse(l.prueba_desde);
  if (Number.isFinite(repetida) && st.mtimeMs < repetida) return 'la prueba es del primer intento, no de la repetición';
  // sólo la lente limpia: una con hallazgos los trae en `detalle`, cada uno con su verificador, y decir qué no cubrió no
  // la baja (si no, el que avisa pierde y el que calla gana). Con `corridas: 0` el cazador dice que no corrió nada: vale
  // sólo lo que registró el laboratorio, no un archivo que dejó guardado (prueba que se escribió, no que corrió)
  if (n === 0 && !corrioAlgo(esperada, pisoDeLaLente(l, piso), { soloRegistro: l.corridas === 0 })) {
    return 'en la carpeta hay sólo su nota: ninguna corrida del laboratorio de este pase ni una sonda guardada';
  }
  return null;
}

/** Desde cuándo vale una prueba de este pase, en ms: el lanzamiento o, sin él, una ventana antes del resultado; NaN si no se sabe. */
function pisoDelPase(resultado, desde) {
  if (Number.isFinite(desde)) return desde;
  try { return fs.statSync(resultado).mtimeMs - VENTANA_SIN_LANZAMIENTO_MS; } catch (_) { return NaN; }
}
/** El piso de una lente: en una repetida, además, el resultado de su primer intento. */
function pisoDeLaLente(l, piso) {
  const pisos = [piso, Date.parse(l.prueba_desde)].filter(Number.isFinite);
  return pisos.length ? Math.max(...pisos) : NaN;
}
const desdeElPiso = (ms, piso) => Number.isFinite(ms) && (!Number.isFinite(piso) || ms >= piso);

// Las tandas apartadas que quedan en `step-05b-probes-anteriores/`: alcanza para mirar por qué salió el pase anterior.
const APARTADAS_QUE_QUEDAN = 3;
const NOMBRE_DE_LENTE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** La hora más nueva de lo que hay en una carpeta (ella incluida), recorrida entera sin seguir enlaces; NaN si no se lee. */
function ultimoCambio(dir) {
  let max = NaN;
  const ver = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch (_) { return; }
    if (!(max >= st.mtimeMs)) max = st.mtimeMs;
    if (!st.isDirectory()) return;
    let hijos = [];
    try { hijos = fs.readdirSync(p); } catch (_) { return; }
    for (const h of hijos) ver(path.join(p, h));
  };
  ver(dir);
  return max;
}

/**
 * Aparta las pruebas de un pase para que el que sigue arranque en carpetas limpias. Las de cada lente tienen nombre fijo
 * (`caza-<lente>` la del cazador, `<lente>-<n>` la de cada verificador) y la carpeta del pase de un camino corto es
 * siempre la misma, así que sin esto el cazador siguiente encuentra la constancia del anterior: la herramienta de
 * escribir del agente no pisa un archivo que no leyó, y si el cazador no reintenta queda la vieja y su lente sale «de un
 * pase anterior» aunque haya corrido sus pruebas. Lo hace el arnés, no el cazador.
 *
 * `lentes`: null aparta todo `step-05b-probes` (un pase nuevo); una lista, sólo la carpeta del cazador de esas lentes
 * («todas» es todo). Las de sus verificadores quedan: son la prueba de hallazgos que la repetición conserva y que
 * `promote-probe` lleva a la suite. `anterioresA`: aparta sólo una carpeta sin nada cambiado desde esa hora (ms): la que escribió la repetición
 * después del resultado que se juzga queda. Se mueven a `<RUN_DIR>/step-05b-probes-anteriores/<hora>/`, no se borran;
 * quedan las últimas APARTADAS_QUE_QUEDAN tandas. Devuelve `{ apartadas, destino, falla }`; nunca tira.
 */
function apartarPruebas(runDir, { lentes = null, anterioresA = NaN, ahora = Date.now() } = {}) {
  const res = { apartadas: [], destino: null, falla: null };
  if (!runDir) return res;
  // sólo carpetas propias: un enlace en el lugar de una de las dos haría mover, y después borrar, lo de otra carpeta
  const tipo = (p) => { try { const st = fs.lstatSync(p); return st.isSymbolicLink() ? 'enlace' : st.isDirectory() ? 'carpeta' : 'otro'; } catch (_) { return null; } };
  const probes = path.join(runDir, 'step-05b-probes');
  const anteriores = path.join(runDir, 'step-05b-probes-anteriores');
  const tipoProbes = tipo(probes);
  if (tipoProbes === null) return res;
  if (tipoProbes !== 'carpeta') { res.falla = `${probes} no es una carpeta propia (${tipoProbes}): no aparté nada`; return res; }
  const tipoAnteriores = tipo(anteriores);
  if (tipoAnteriores !== null && tipoAnteriores !== 'carpeta') { res.falla = `${anteriores} no es una carpeta propia (${tipoAnteriores}): no aparté nada`; return res; }
  let nombres;
  try { nombres = fs.readdirSync(probes); } catch (e) { res.falla = `no pude leer ${probes} (${e.code || e.message})`; return res; }
  const todas = lentes === null || (Array.isArray(lentes) && lentes.includes('todas'));
  const pedidas = todas ? [] : (Array.isArray(lentes) ? lentes : []).filter((k) => typeof k === 'string' && NOMBRE_DE_LENTE.test(k) && !k.includes('..'));
  const deLasPedidas = (n) => pedidas.some((k) => n === `caza-${k}`);
  const mover = nombres.filter((n) => (todas || deLasPedidas(n))
    && (!Number.isFinite(anterioresA) || !(ultimoCambio(path.join(probes, n)) >= anterioresA)));
  if (!mover.length) return res;
  const destino = path.join(anteriores, new Date(ahora).toISOString().replace(/[:.]/g, '-'));
  try { fs.mkdirSync(destino, { recursive: true }); } catch (e) { res.falla = `no pude armar ${destino} (${e.code || e.message}): quedaron sin apartar ${mover.join(', ')}`; return res; }
  const quedaron = [];
  let motivo = null;
  for (const n of mover) {
    try { fs.renameSync(path.join(probes, n), path.join(destino, n)); res.apartadas.push(n); } catch (e) { quedaron.push(n); motivo = motivo || e.code || e.message; }
  }
  if (quedaron.length) res.falla = `no pude apartar ${quedaron.join(', ')} de ${probes} (${motivo})`;
  res.destino = res.apartadas.length ? destino : null;
  // se borran sólo tandas con nombre de hora y que son carpetas propias
  const TANDA = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
  try {
    const tandas = fs.readdirSync(anteriores).filter((t) => TANDA.test(t) && tipo(path.join(anteriores, t)) === 'carpeta').sort();
    for (const t of tandas.slice(0, Math.max(0, tandas.length - APARTADAS_QUE_QUEDAN))) fs.rmSync(path.join(anteriores, t), { recursive: true, force: true });
  } catch (_) { /* las tandas viejas quedan: ocupan poco y no cuentan para ningún pase */ }
  return res;
}

/**
 * Al congelar un pase nuevo de una corrida: aparta todas sus pruebas (`apartarPruebas`), salvo que haya un pase en
 * curso (`paseEnCurso`), cuyas carpetas pueden ser las de sus cazadores en marcha: ahí devuelve `{ enVuelo: true }`
 * sin tocar nada.
 */
function apartarAlCongelar(marker, runDir, opts = {}) {
  if (paseEnCurso(marker)) return { enVuelo: true, apartadas: [], destino: null, falla: null };
  return apartarPruebas(runDir, opts);
}

/**
 * ¿Hay un pase lanzado en la corrida que todavía no tiene resultado? El último lanzamiento (también un relanzamiento con
 * resultados del anterior) sin un resultado del pase anotado desde su hora y sin su abandono firmado. Un lanzamiento sin
 * fecha legible cuenta como en curso: no se sabe, y apartar lo de un pase vivo es peor que dejar lo viejo.
 */
function paseEnCurso(marker) {
  const adv = marker && marker.adversarial;
  if (!adv || typeof adv !== 'object') return false;
  const skip = marker.adversarialSkip;
  if (skip && typeof skip === 'object' && skip.abandonado === true && skip.runId === adv.runId) return false;
  const desde = Date.parse(adv.launchedAt);
  if (!Number.isFinite(desde)) return true;
  const pases = Array.isArray(marker.adversarialPasses) ? marker.adversarialPasses : [];
  return !pases.some((p) => p && p.tipo === '5b' && Date.parse(p.ts) >= desde);
}

// Un relleno es un campo vacío: el corredor estricto obliga a contestar todos los campos, y el cazador que no tiene qué
// decir escribe «nada». 🔴 El guion del pase lleva una copia LITERAL (corre en una caja sin `require`):
// tests/adversarial-verdict.test.js compara las dos.
const RELLENO = /^(?:nada(?: m[aá]s)?|ning[uú]n[oa]?|no aplica|no corresponde|n\/?a|none|nothing|null|undefined|no|(?:todo )?cubierto|cubr[ií] todo|[-–—.·\s]*)[.!]?$/i;
/** Un texto del cazador en un renglón y hasta 600 caracteres, o null si está vacío o es un relleno. */
function textoDelCazador(t) {
  const s = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
  return s && !RELLENO.test(s) ? s : null;
}
/** Lo que la lente dice que no cubrió, o null. */
const textoNoCubierto = (l) => textoDelCazador(l && l.no_cubierto);

// Lo mínimo que ocupa una sonda guardada, sin contar blancos: un archivo vacío o con «nada» no es una sonda; una
// aserción de una línea (`assert(f([]))`) sí.
const SONDA_MINIMA_BYTES = 8;
const NOMBRE_DEL_LABORATORIO = (() => {
  try { const h = require('../hunter-lab.js'); return { conteo: h.CONTEO, salida: h.SALIDA, runs: h.RUNS, corridas: h.corridasGuardadas }; } catch (_) { return null; }
})();

/**
 * ¿Una corrida del registro prueba que se corrió algo? Entera, de este pase, con una prueba o más, o una sonda que mostró
 * algo. Una de `test` cuyo conteo no se reconoce (`pruebas: null`, una suite de shell) vale si salió 0 y mostró algo: en
 * rojo puede no haber corrido nada («Cannot find module»). La de cero pruebas, no. El 127 es «el comando no existe».
 */
function corridaQueCuenta(c, piso) {
  if (c.cortado || !desdeElPiso(Date.parse(c.at), piso)) return false;
  if (c.kind === 'test') return Number.isInteger(c.pruebas) ? c.pruebas >= 1 : !!c.mostro && c.codigo === 0;
  return !!c.mostro && c.codigo !== 127;
}

/** ¿El archivo es propio de la carpeta (no un enlace ni otro nombre de un archivo de otra lente)? */
function propio(f) {
  try { const st = fs.lstatSync(f); return st.isFile() && st.nlink === 1; } catch (_) { return false; }
}
// la forma de una sonda guardada, como la pide el pedido del cazador: el nombre del archivo con `.txt` agregado
// (`probe.js.txt`), sin el punto adelante de los ocultos (`.DS_Store`)
const FORMA_DE_SONDA = /^[^.][^/\\]*\.[A-Za-z0-9]+\.txt$/;

/**
 * ¿Quedó en la carpeta de la lente algo corrido en este pase? Una corrida del laboratorio (runs.jsonl o, de una versión
 * anterior, su conteo), o una sonda guardada: un archivo propio, con algo escrito y de este pase, que no sea la nota ni
 * lo que escribe el laboratorio, con la forma de una sonda (`probe.js.txt`). La sonda guardada alcanza porque un cazador
 * puede correrla sin el laboratorio. `soloRegistro`: el cazador dijo que no corrió nada, y vale sólo lo que registró el
 * laboratorio. El registro y el conteo tienen que ser archivos propios: el de otra lente, enlazado, no cuenta.
 */
function corrioAlgo(carpeta, piso, { soloRegistro = false } = {}) {
  const lab = NOMBRE_DEL_LABORATORIO;
  if (lab) {
    if (propio(path.join(carpeta, lab.runs)) && lab.corridas(carpeta).some((c) => corridaQueCuenta(c, piso))) return true;
    let conteo = null;
    try { conteo = propio(path.join(carpeta, lab.conteo)) ? JSON.parse(fs.readFileSync(path.join(carpeta, lab.conteo), 'utf8')) : null; } catch (_) { conteo = null; }
    if (conteo && typeof conteo === 'object' && corridaQueCuenta({ ...conteo, kind: 'test' }, piso)) return true;
  }
  if (soloRegistro) return false;
  let nombres = [];
  try { nombres = fs.readdirSync(carpeta); } catch (_) { return false; }
  const deLaHerramienta = lab ? [lab.conteo, lab.salida, lab.runs] : [];
  return nombres.some((n) => {
    if (n === 'COMO-SE-CORRIO.txt' || deLaHerramienta.includes(n) || !FORMA_DE_SONDA.test(n)) return false;
    const f = path.join(carpeta, n);
    let st;
    try { st = fs.lstatSync(f); } catch (_) { return false; }
    if (!st.isFile() || st.nlink > 1 || !desdeElPiso(st.mtimeMs, piso)) return false;
    return (bytesSinBlancos(f) || 0) >= SONDA_MINIMA_BYTES;
  });
}

/**
 * La lente como cuenta de verdad. Una que el guion dejó sin medir sólo porque su cazador lo dijo (`dijo_sin_medir`) pasa a
 * medida si en su carpeta quedó algo corrido en este pase: su motivo va a `no_cubierto`. Cualquier otro motivo (no
 * contestó, otra base, git rechazado) no se toca, y una que no corrió nada sigue sin medir con lo que dijo.
 */
function lenteSegunLoCorrido(l, ctx) {
  const dijo = l && l.estado === 'sin-medir' ? textoDelCazador(l.dijo_sin_medir) : null;
  if (!dijo) return l;
  // la decisión A sube sólo con algo corrido en este pase, con hallazgos o sin ellos: `motivoDeLente` lo pide nada más
  // a la lente limpia, así que acá se mira aparte
  if (!ctx.resultado || typeof l.lens !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(l.lens) || l.lens.includes('..')) return l;
  const carpeta = path.join(path.dirname(ctx.resultado), 'step-05b-probes', `caza-${l.lens}`);
  if (!corrioAlgo(carpeta, pisoDeLaLente(l, pisoDelPase(ctx.resultado, ctx.desde)), { soloRegistro: l.corridas === 0 })) return l;
  const otra = textoNoCubierto(l);
  const medida = { ...l, estado: 'medida', no_cubierto: textoDelCazador(otra && otra !== dijo ? `${dijo}; ${otra}` : dijo) };
  delete medida.motivo;
  delete medida.dijo_sin_medir;
  return motivoDeLente(medida, ctx) ? l : medida;
}

/**
 * El conteo de pruebas que dejó el laboratorio en la carpeta de la lente: `{ n, codigo, cortado, comando }` o null si no hay
 * (el cazador no corrió pruebas con la herramienta, o el nombre de la lente no es un nombre). Con registro
 * (`runs.jsonl`), `n` suma las corridas enteras de este pase y `corridas` dice cuántas fueron; sin él, la última.
 */
function conteoDeLaLente(lens, resultado, piso = NaN) {
  if (typeof lens !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(lens) || lens.includes('..')) return null;
  const carpeta = path.join(path.dirname(resultado), 'step-05b-probes', `caza-${lens}`);
  let c;
  try {
    const lab = require('../hunter-lab.js');
    const valen = lab.corridasGuardadas(carpeta).filter((x) => x.kind === 'test' && Number.isInteger(x.pruebas) && corridaQueCuenta(x, piso));
    if (valen.length) {
      const ultima = valen[valen.length - 1];
      return { n: valen.reduce((s, x) => s + x.pruebas, 0), codigo: ultima.codigo, cortado: false, comando: ultima.comando, corridas: valen.length };
    }
    c = lab.conteoGuardado(carpeta);
  } catch (_) { return null; }
  return c ? { n: c.pruebas, codigo: c.codigo, cortado: c.cortado, comando: c.comando } : null;
}

/**
 * Las lentes del resultado, comprobadas en disco al ESCRIBIRLO, no recién al cerrar: una lente `medida`, con hallazgos
 * o sin ellos, vale sólo con su carpeta `caza-<lente>` y su `COMO-SE-CORRIO.txt` (la misma regla de `motivoDeLente`, que
 * usa el cierre). La que no los tiene pasa a `sin-medir`, con el motivo «dijo que corrió y no dejó constancia», y el
 * pase queda no medido. Cada lente del pase (LENTES_DEL_PASE) que el resultado no trae entra como `sin-medir`, con el
 * motivo «el resultado no la trae». Al revés, la que quedó sin medir sólo porque su cazador lo dijo, y corrió algo, pasa
 * a medida (`lenteSegunLoCorrido`). `no_cubierto` del resultado sale de las lentes que quedan medidas.
 * Devuelve `{ obj, cambiadas: [{ lens, motivo }] }` (el objeto nuevo; el de entrada no se modifica). Un resultado sin
 * `lentes` (otro guion, o la revisión del plan) vuelve igual. Lo usan workflow-lite.js antes de escribir `--out` y el
 * control de antes de editar (`on-adversarial-result-write.js`).
 */
function comprobarLentes(obj, { resultado, repo, desde } = {}) {
  // la revisión del plan (`modo: 'plan'`) lee y no corre nada: sus lentes no dejan carpeta, y no se tocan
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Array.isArray(obj.lentes) || obj.modo === 'plan') return { obj, cambiadas: [] };
  const cambiadas = [];
  const detalle = Array.isArray(obj.detalle) ? obj.detalle : [];
  const piso = resultado ? pisoDelPase(resultado, desde) : NaN;
  const subieron = [];
  const lentes = obj.lentes.map((l0) => {
    // cuántas pruebas corrió el cazador lo dice la evidencia que dejó la herramienta del laboratorio (hunter-lab.js test)
    // en la carpeta de su lente, no lo que él vio en la consola: un `| tail` suyo recorta la línea del conteo
    const evidencia = l0 && typeof l0 === 'object' && resultado ? conteoDeLaLente(l0.lens, resultado, pisoDeLaLente(l0, piso)) : null;
    const l1 = evidencia ? { ...l0, pruebas: evidencia } : l0;
    const l = lenteSegunLoCorrido(l1, { detalle, resultado, repo, desde });
    if (l !== l1) subieron.push(l.lens);
    if (!l || typeof l !== 'object' || l.estado !== 'medida') return l;
    const m = motivoDeLente(l, { detalle, resultado, repo, desde });
    if (!m) return l;
    const motivo = `dijo que corrió y no dejó constancia (${m})`;
    cambiadas.push({ lens: l.lens, motivo });
    return { ...l, estado: 'sin-medir', motivo };
  });
  // sin lentes (un pase sin archivos de código o sin base) no hay nada que completar: el guion ya lo dejó no medido, con
  // su motivo, y el cierre lo dice así
  for (const k of obj.lentes.length ? LENTES_DEL_PASE : []) {
    if (obj.lentes.some((l) => l && l.lens === k)) continue;
    const motivo = 'el resultado no la trae';
    cambiadas.push({ lens: k, motivo });
    lentes.push({ lens: k, estado: 'sin-medir', count: 0, motivo });
  }
  const nc = noCubiertoDe(lentes);
  const nuevo = { ...obj, lentes };
  delete nuevo.no_cubierto;
  if (nc) nuevo.no_cubierto = nc;
  const bajaron = cambiadas.map((c) => c.lens);
  if (Array.isArray(obj.all_lenses)) {
    nuevo.all_lenses = [...obj.all_lenses.filter((x) => !bajaron.includes(x && x.lens)),
      ...lentes.filter((l) => l && subieron.includes(l.lens) && l.estado === 'medida' && !obj.all_lenses.some((x) => x && x.lens === l.lens)).map((l) => ({ lens: l.lens, count: l.count }))];
  }
  if (subieron.length) {
    // el resultado se vuelve a decidir: el aviso de antes nombra lentes que ahora cuentan
    const sinMedir = lentes.filter((l) => !l || l.estado !== 'medida');
    const sinVeredicto = Math.max(Number(obj.hallazgos_sin_veredicto) || 0, detalle.filter((d) => d && d.estado === 'sin-veredicto').length);
    const partes = [];
    if (sinMedir.length) partes.push(`${sinMedir.length} lente(s) sin medir (${sinMedir.map((l) => `${(l && l.lens) || '?'}: ${(l && l.motivo) || 'su cazador no contestó'}`).join('; ')})`);
    if (sinVeredicto) partes.push(`${sinVeredicto} hallazgo(s) sin veredicto: su verificador no contestó`);
    return { obj: { ...nuevo, lentes_sin_medir: sinMedir.map((l) => (l && l.lens) || '?'), medido: !partes.length, aviso: partes.length ? `pase NO MEDIDO: ${partes.join('; ')}` : null }, cambiadas };
  }
  if (!cambiadas.length) return { obj: nuevo, cambiadas };
  const sinMedir = [...new Set([...(Array.isArray(obj.lentes_sin_medir) ? obj.lentes_sin_medir : []), ...bajaron])];
  const aviso = `pase NO MEDIDO: ${cambiadas.length} lente(s) sin constancia en disco — ${cambiadas.map((c) => `${c.lens}: ${c.motivo}`).join('; ')}`;
  return { obj: { ...nuevo, lentes_sin_medir: sinMedir, medido: false, aviso: obj.aviso ? `${obj.aviso} · ${aviso}` : aviso }, cambiadas };
}

/** Lo no cubierto de las lentes medidas, `{ <lente>: texto }`, o null si ninguna dice nada. */
function noCubiertoDe(lentes) {
  const pares = lentes.filter((l) => l && l.estado === 'medida' && textoNoCubierto(l)).map((l) => [l.lens, textoNoCubierto(l)]);
  return pares.length ? Object.fromEntries(pares) : null;
}

// ── Lo que la revisión no probó: arriba de todo en el resultado y al anotarlo. Sale de lo que quedó en disco (las pruebas
// guardadas, los registros de los agentes), no de lo que cada uno dice de sí mismo. Sólo informa: no cambia `medido`.
const enCarpeta = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return []; } };
const archivosDe = (d) => enCarpeta(d).flatMap((e) => (e.isDirectory() ? archivosDe(path.join(d, e.name)) : [path.join(d, e.name)]));
// una sonda guardada; no la salida de una, que nombra archivos que nadie ejercitó
const esSonda = (f) => FORMA_DE_SONDA.test(path.basename(f)) && !/\.(?:out|log)\.txt$/i.test(f);

/**
 * De los archivos del cambio, el nombre de los que están escritos en las pruebas, enteros y tal cual. Es un hecho del texto, no
 * un juicio: no dice que ésos se probaron ni que los demás no corrieron. Sale el nombre solo, sin su carpeta ni el `(<repo>) `
 * de una revisión de varios: puede ir a un texto público.
 */
function nombrados(texto, archivos) {
  const escritos = new Set(texto.split(/[^\p{L}\p{N}_.-]/u));
  return archivos.map((f) => require('./path-resolver.js').slashPath(f.replace(/^\([^)]*\) /, '')).split('/').pop()).filter((n) => n && escritos.has(n));
}

const NOMBRE_DE_ARCHIVO = /(?:^|[\s/\\'"`=:>(])([\w@+-][\w.@+-]*\.[A-Za-z][A-Za-z0-9]{0,5})(?=$|[\s'"`;:,)|&<>])/g;
const archivosEn = (t) => [...String(t).matchAll(NOMBRE_DE_ARCHIVO)].map((m) => m[1]).filter((n) => !/^(?:tycon-lab\.|probe\.X+$|hunter-lab\.js$)/.test(n));

/**
 * Las negativas que recibieron los agentes de la revisión, de sus registros (`<sesión>/subagents/`): los que tienen en su
 * pedido la carpeta de las pruebas y cambiaron desde el lanzamiento. `{ leidos, negativas: [{ agente, regla, vuelta }] }`; `vuelta`:
 * en los pasos que siguieron, con qué herramienta volvió sobre un archivo del comando negado, o null.
 */
function negativasDelPase({ sid, probes, desde, home = os.homedir() }) {
  const T = require('../../../../scripts/lib/session-transcript.js');
  const marca = JSON.stringify(String(probes)).slice(1, -1);
  const r = { leidos: 0, negativas: [] };
  if (!/^[\w-]+$/.test(String(sid))) return r;
  const base = path.join(home, '.claude', 'projects');
  const registros = enCarpeta(base).flatMap((c) => archivosDe(path.join(base, c.name, String(sid), 'subagents')));
  for (const f of registros.filter((x) => /^agent-.*\.jsonl$/.test(path.basename(x)))) {
    try {
      if (!desdeElPiso(fs.statSync(f).mtimeMs, desde)) continue;
      // el pedido es su primer mensaje: otro ayudante de la sesión que leyó la carpeta no es un agente de la revisión
      const hilo = T.readRecords(f, { strict: true });
      if (!JSON.stringify(hilo.find((x) => x && x.type === 'user') || '').includes(marca)) continue;
      let agente = path.basename(f, '.jsonl');
      try { agente = JSON.parse(fs.readFileSync(f.replace(/\.jsonl$/, '.meta.json'), 'utf8')).description || agente; } catch (_) { /* queda su número */ }
      for (const b of T.brakesOf(hilo, { denials: true })) {
        const negados = archivosEn(b.command);
        const vuelta = b.next.filter((x) => /^(?:Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell)$/.test(x.tool))
          .map((x) => ({ con: x.tool, archivo: archivosEn(x.command).find((n) => negados.includes(n)) })).find((x) => x.archivo) || null;
        r.negativas.push({ agente, regla: T.coverSecrets(b.message.split('\n')[0]).trim().slice(0, 80), vuelta });
      }
      r.leidos += 1;
    } catch (_) { /* uno que no se pudo leer entero no suma a los leídos: con él, la cuenta es «no sé» */ }
  }
  return r;
}

/**
 * Lo que la revisión probó y lo que no: `{ local, pedido }`. `local`, los renglones del resultado: lo pedido punto por punto,
 * los archivos del cambio que nombran las pruebas guardadas, las negativas de los frenos y lo que cada mirada dice que no
 * cubrió. `pedido`, un renglón para el texto del pedido, que puede ser público: números y nombres de archivos del cambio,
 * nunca lo que se pidió mirar ni el comando de un agente. Nunca tira.
 */
function loNoProbado(obj, opts) {
  try { return armarLoNoProbado(obj, opts); } catch (e) {
    const pedido = `no sé qué quedó sin probar (${e.code || e.name})`;
    return { local: [`${pedido}: ${e.message}`], pedido };
  }
}
const cuantos = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
// el nombre arma una carpeta: uno que no es un nombre no se abre
const esNombreDeLente = (k) => typeof k === 'string' && NOMBRE_DE_LENTE.test(k) && !k.includes('..');
function armarLoNoProbado(obj, { resultado, desde, sid = require('./session-id.js').sessionIdFileKey(), home }) {
  if (!obj.lentes.length) return { local: ['Esta revisión no miró nada.'], pedido: 'no miró nada' };
  const carpeta = path.join(path.dirname(resultado), 'step-05b-probes');
  const lentes = obj.lentes.filter((l) => l && esNombreDeLente(l.lens));
  const local = obj.medido === false ? [`· No quedó medida: ${obj.aviso || 'falta una mirada o un veredicto'}`] : [];
  const pedido = local.length ? ['no quedó medida'] : [];
  // un punto dado por probado vale con su prueba en la carpeta de su mirada: una sonda propia o una corrida del laboratorio
  const corridas = (dir) => (NOMBRE_DEL_LABORATORIO ? NOMBRE_DEL_LABORATORIO.corridas(dir) : []).map((c) => c.comando).filter(Boolean);
  const laPrueba = (dir, con) => [...enCarpeta(dir).map((e) => e.name).filter((n) => esSonda(n) && propio(path.join(dir, n))), ...corridas(dir)].find((n) => con.includes(n));
  // el número va al texto del pedido: uno que no es un número, el resultado lo pudo traer de cualquier lado, sale como «?»
  const puntos = lentes.flatMap((l) => (Array.isArray(l.puntos) ? l.puntos : []).filter((p) => p && typeof p === 'object')
    .map((p) => ({ ...p, n: Number.isInteger(p.n) ? p.n : '?', lens: l.lens, prueba: p.probado === true && laPrueba(path.join(carpeta, `caza-${l.lens}`), String(p.con)) })))
    .sort((a, b) => (Number(a.n) || 0) - (Number(b.n) || 0));
  for (const p of puntos) {
    local.push(`· Punto ${p.n}, «${p.punto}»: ${p.prueba ? `probado con ${p.prueba}` : `no probado: ${p.probado === true ? `su mirada dice que sí («${p.con}») y no hay una prueba guardada` : p.con}`} (${p.lens})`);
  }
  const faltan = puntos.filter((p) => !p.prueba).map((p) => p.n);
  if (puntos.length) pedido.push(faltan.length ? `sin probar ${faltan.length} de ${cuantos(puntos.length, 'punto pedido', 'puntos pedidos')} (${faltan.join(', ')})` : `probado lo pedido (${cuantos(puntos.length, 'punto', 'puntos')})`);
  const { isTestPath } = require('./atdd-order.js');
  const archivos = Array.isArray(obj.archivos) ? obj.archivos.filter((f) => typeof f === 'string' && !isTestPath(f)) : null;
  // lo que se corrió: las sondas guardadas y los comandos del laboratorio, menos los que sólo miran archivos
  const comandos = enCarpeta(carpeta).flatMap((e) => corridas(path.join(carpeta, e.name))).filter((c) => !/^(?:cd \S+ && )?(?:git|ls|cat|head|tail|grep|rg|sed|wc|find)\b/.test(c));
  const texto = [...archivosDe(carpeta).filter(esSonda).map((f) => fs.readFileSync(f, 'utf8')), ...comandos].join('\n');
  const si = nombrados(texto, archivos || []);
  const nombres = [...new Set(si)];
  const t =!archivos ? 'no sé cuáles nombran las pruebas: el resultado no trae la lista del cambio'
    : archivos.length ? `las pruebas guardadas nombran ${si.length} de ${cuantos(archivos.length, 'archivo', 'archivos')} del cambio${si.length ? ` (${nombres.slice(0, 8).join(', ')}${nombres.length > 8 ? ` y ${nombres.length - 8} más` : ''})` : ''}`
      : 'el cambio no trae código fuera de sus pruebas';
  local.push(`· Archivos: ${t}`);
  pedido.push(`archivos: ${t}`);
  const { leidos, negativas } = negativasDelPase({ sid, probes: obj.probes_dir || carpeta, desde, home });
  // «ninguna negativa» se dice sólo sabiendo cuántos agentes hubo, con el registro de todos y sin los de otra revisión
  const agentes = Number.isInteger(obj.agentes) ? obj.agentes : 0;
  const falta = !agentes ? `el resultado no dice cuántos agentes se lanzaron (leí ${leidos})`
    : !Number.isFinite(desde) ? `sin la hora del lanzamiento no separo los de otra revisión (leí ${leidos} de ${agentes} agentes)`
      : leidos < agentes ? `leí el registro de ${leidos} de ${agentes} agentes` : null;
  const cuenta = negativas.length ? `${cuantos(negativas.length, 'negativa', 'negativas')}; en ${negativas.filter((n) => n.vuelta).length} el agente volvió enseguida sobre un archivo del comando negado` : '';
  const frenos = falta ? `no sé cuántas negativas hubo: ${falta}${cuenta ? `, con ${cuenta}` : ''}` : cuenta || `ninguno negó nada (${agentes} agentes)`;
  local.push(`· Frenos: ${frenos}`, ...negativas.map((n) => `    ${n.agente}: ${n.regla}${n.vuelta ? ` → siguió con ${n.vuelta.con} sobre ${n.vuelta.archivo}` : ''}`));
  pedido.push(`frenos: ${frenos}`);
  const dicen = Object.entries(noCubiertoDe(lentes) || {});
  if (dicen.length) pedido.push(`${cuantos(dicen.length, 'mirada dejó', 'miradas dejaron')} algo sin cubrir`);
  return { local: ['Lo que esta revisión probó y lo que no:', ...local, ...dicen.map(([k, x]) => `· ${k} dice que no cubrió: ${x}`)], pedido: pedido.join('; ') };
}

/** Los comandos para relanzar el pase y anotar su resultado: los dan los rechazos del cierre. */
function comandosDeRelanzar(marker) {
  return [
    'si el pase midió algunas lentes y lo congelado no cambió, NO lo relances entero: corré el mismo pase, sin relanzarlo, con `solo_lentes: [<las sin medir>]` en sus args y `--out <RUN_DIR>/repeticion-del-pase.json`, y juntalo: node <arnés>/skills/tycon-pipeline/scripts/lib/adversarial-verdict.js juntar <RUN_DIR>/step-05b-adversarial.json <RUN_DIR>/repeticion-del-pase.json --out <RUN_DIR>/step-05b-adversarial.json',
    'si no, relanzalo entero:',
    `${marker} freeze-adversarial > <RUN_DIR>/congelado.json   (sella y copia lo que va a mirar el pase)`,
    `${marker} mark-adversarial-launched <runId nuevo> 5b --relaunch`,
    'el pase, con los `sellos` de congelado.json en sus args (step-08-adversarial-pass.md §Acción), escribe <RUN_DIR>/step-05b-adversarial.json',
    `${marker} mark-adversarial-result <N> --type 5b --result <RUN_DIR>/step-05b-adversarial.json --run <runId nuevo> --model <modelo> …`,
  ];
}

/**
 * El motivo de una lente que quedó sin medir porque su cazador dijo que la base no está en el repo, con lo que dice git
 * en ese repo: la palabra del cazador no decide. Que esté quiere decir que el cazador miró en otra carpeta; que no esté,
 * que la base del pase está mal. Si git no se puede correr, el motivo queda como vino.
 */
function motivoSinBase(l, desde, pase = []) {
  const motivo = l.motivo || 'su cazador no contestó';
  const s = l.sin_base;
  // con la lista del pase, el repo donde el cazador no vio la base tiene que ser uno de los del pase: si no, ni se mira
  if (s && typeof s.repo === 'string' && s.repo && pase.length && !pase.some((b) => mismoRepo(b.repo, s.repo, desde))) {
    return `${motivo} — ${s.repo} no es un repo del pase: el cazador miró en otra carpeta; relanzá el pase`;
  }
  const esta = baseEnElRepo(s, desde);
  if (esta === null) return motivo;
  if (esta) return `${motivo} — git sí la encuentra en ${s.repo}: el cazador miró en otra carpeta; relanzá el pase`;
  // con varios repos, la base de cada uno sale de su rama principal, que puede ser `master`
  return pase.length > 1
    ? `${motivo} — git tampoco la encuentra en ${s.repo}: relanzá con la base de la rama principal de ${s.repo} (la da marker.js freeze-adversarial)`
    : `${motivo} — git tampoco la encuentra en ${s.repo}: relanzá con la base de git merge-base HEAD origin/main`;
}

/**
 * La base del pase como lista `[{ repo, base }]` (historia 8.330): un pase de varios repos la trae así; uno de un solo
 * repo, o uno de antes, trae un objeto, que es una lista de uno.
 */
function basesDelPase(b) {
  if (Array.isArray(b)) return b.filter((x) => x && typeof x === 'object');
  return b && typeof b === 'object' ? [b] : [];
}

const mismoRepo = (a, b, desde) => typeof a === 'string' && typeof b === 'string'
  && real(path.resolve(desde || process.cwd(), a)) === real(path.resolve(desde || process.cwd(), b));

// Las variables de git que llevan sus comandos a otro repo: la comprobación mira el repo del pase y nada más.
const GIT_QUE_DESVIA = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE'];

/**
 * ¿Está la base `{ repo, base }` en ese repo, según git? `true` o `false`; `null` si no se puede saber: sin los datos,
 * una base que no es un hash, una carpeta que no es un repo de git o git que no corre. Un repo relativo (el guion usa «.»
 * si no le pasan uno) se resuelve contra `desde`; sin él, no se puede saber.
 */
function baseEnElRepo(s, desde) {
  if (!s || typeof s.repo !== 'string' || !s.repo || !/^[0-9a-f]{7,40}$/i.test(String(s.base || ''))) return null;
  if (!path.isAbsolute(s.repo) && !(typeof desde === 'string' && path.isAbsolute(desde))) return null;
  const repoAbs = path.resolve(desde || '/', s.repo);
  const env = { ...process.env };
  for (const k of GIT_QUE_DESVIA) delete env[k];
  const correr = (...a) => require('./path-resolver.js').runGit(repoAbs, a, { env, timeout: 10000 });
  const repo = correr('rev-parse', '--git-dir');
  if (repo.error || repo.status !== 0) return null;
  const r = correr('cat-file', '-e', `${s.base}^{commit}`);
  if (r.error || r.status === null) return null;
  return r.status === 0;
}

/**
 * ¿El resultado del pase revisó todo? Recibe el objeto que devolvió el guion y devuelve
 * `{ medido, confirmados, lentes_sin_medir, hallazgos_sin_veredicto, motivo, no_cubierto? }`. Medido = todas las lentes con su
 * cazador contestado y ningún hallazgo sin veredicto. Un resultado sin el campo `lentes` o con la lista vacía
 * (sin archivos que auditar) no está medido: «no revisé nada» nunca es «limpio».
 * Con `opts` (`resultado`: la ruta absoluta del archivo; `repo`: contra qué se resuelve un `probe_dir` relativo;
 * `desde`: la hora del lanzamiento en ms) mira además en disco lo que pide `motivoDeLente`.
 */
function medicionDelResultado(obj, opts = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('el resultado no es un objeto JSON');
  // Sin la lista de confirmados no se sabe cuántos hubo: no se cuenta 0 (un `<N>` de 0 pasaría como `listo`).
  if (!Array.isArray(obj.confirmed)) throw new Error('el resultado no trae la lista `confirmed`: no se sabe cuántos hallazgos confirmó');
  const confirmados = obj.confirmed.length;
  // el corredor de prueba de workflow-lite.js (TYCON_WFLITE_AGENT_CMD) contesta lo que le escriban: no revisó nada
  if (obj.corredor && obj.corredor.de_prueba) {
    return { medido: false, confirmados, lentes_sin_medir: [], hallazgos_sin_veredicto: 0,
      motivo: 'el pase corrió con el corredor de prueba (TYCON_WFLITE_AGENT_CMD): no es una revisión' };
  }
  if (!Array.isArray(obj.lentes)) {
    return { medido: false, confirmados, lentes_sin_medir: [], hallazgos_sin_veredicto: 0,
      motivo: 'el resultado no trae el estado de cada lente (un formato anterior): no se sabe qué se revisó' };
  }
  if (!obj.lentes.length) {
    return { medido: false, confirmados, lentes_sin_medir: [], hallazgos_sin_veredicto: 0, motivo: 'el pase no revisó ninguna lente (sin archivos de código)' };
  }
  // la base del pase, comprobada con git en su repo (con varios repos, cada una en el suyo): si una no está, ninguna lente
  // pudo comparar contra ella, diga lo que diga su cazador (uno al que se le insistió puede darla por buena sin verla)
  const pase = basesDelPase(obj.base_del_pase);
  const comprobadas = pase.map((b) => ({ b, esta: baseEnElRepo(b, opts.repo) }));
  const falta = comprobadas.find((c) => c.esta === false);
  if (falta) {
    return { medido: false, confirmados, lentes_sin_medir: obj.lentes.map((l) => (l && l.lens) || '?'), hallazgos_sin_veredicto: 0,
      motivo: `la base ${falta.b.base} no está en ${falta.b.repo} (lo dice git): ninguna lente pudo comparar contra ella; ` +
        (pase.length > 1 ? 'relanzá con la base de la rama principal de ese repo (la da marker.js freeze-adversarial)' : 'relanzá con la base de git merge-base HEAD origin/main') };
  }
  const basesConfirmadas = comprobadas.length > 0 && comprobadas.every((c) => c.esta === true);
  const detalle = Array.isArray(obj.detalle) ? obj.detalle : [];
  const motivos = {};
  // como cuentan de verdad: un resultado escrito sin pasar por `comprobarLentes` (el de la herramienta Workflow) trae
  // todavía «sin medir» la lente que corrió algo y lo dijo
  const ctx = { detalle, resultado: opts.resultado, repo: opts.repo, desde: opts.desde };
  const lentes = obj.lentes.map((l) => lenteSegunLoCorrido(l, ctx));
  for (const l of lentes) {
    if (!l || l.estado !== 'medida') { motivos[(l && l.lens) || '?'] = l ? motivoSinBase(l, opts.repo, pase) : 'su cazador no contestó'; continue; }
    // una lente cuyo cazador dijo primero que la base no estaba cuenta sólo si git confirma que está (con varios repos,
    // todas): la segunda vuelta no vuelve verde una base que falta (sin el dato, en una carpeta sin git o con git que no
    // corre, no cuenta)
    if (l.otra_vez && !basesConfirmadas) {
      motivos[l.lens || '?'] = 'su cazador dijo primero que la base no estaba y git no pudo confirmar que está: la segunda vuelta no alcanza';
      continue;
    }
    const m = motivoDeLente(l, ctx);
    if (m) motivos[l.lens || '?'] = m;
  }
  // cada mirada del pase, por nombre exacto: un resultado con menos no revisó todo, aunque las que trae estén en regla
  for (const k of LENTES_DEL_PASE) if (!obj.lentes.some((l) => l && l.lens === k)) motivos[k] = 'el resultado no la trae';
  const sinMedir = Object.keys(motivos);
  const sinVeredicto = detalle.filter((d) => d && d.estado === 'sin-veredicto').length;
  const partes = [];
  if (sinMedir.length) partes.push(`${sinMedir.length} lente(s) sin medir (${sinMedir.map((k) => `${k}: ${motivos[k]}`).join('; ')})`);
  if (sinVeredicto) partes.push(`${sinVeredicto} hallazgo(s) sin veredicto: su verificador no contestó`);
  // las lentes que cuentan y dicen qué no cubrieron: el registro del pase y su cierre lo muestran
  const noCubierto = noCubiertoDe(lentes.filter((l) => l && !motivos[l.lens || '?']));
  return { medido: partes.length === 0, confirmados, lentes_sin_medir: sinMedir, hallazgos_sin_veredicto: sinVeredicto, motivo: partes.join('; ') || null,
    ...(noCubierto ? { no_cubierto: noCubierto } : {}) };
}

const mismo = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
// la huella del carril es el texto que da adhoc-base.js huellaDelCarril; una incompleta (git no contestó) no sirve
const huellaValida = (h) => (typeof h === 'string' && /^[0-9a-f]{16,}$/.test(h) ? h : null);

// Los nombres del resultado del pase y del de su repetición, como los da el paso del pase: sólo esas escrituras anotan
const NOMBRES_DEL_RESULTADO = ['step-05b-adversarial.json', 'repeticion-del-pase.json'];
const esResultadoDelPase = (ruta) => NOMBRES_DEL_RESULTADO.includes(path.basename(String(ruta || '')).toLowerCase());
// El registro de cuándo escribió el arnés cada resultado, en su carpeta del estado: una línea `{ sha, at }` por texto
const ESCRITOS = 'pase-escrito.jsonl';
const ESCRITOS_TOPE_BYTES = 256 * 1024;
// sin el bloque `sin_probar`: se vuelve a sacar del disco en cada escritura, y con él el mismo resultado parecería otro
const shaDelTexto = (texto) => require('crypto').createHash('sha256').update(String(texto).replace(/^\{\n "sin_probar": \[\n[\s\S]*?\n \],\n/, '{\n')).digest('hex');
const casaDelEstado = (stateDir) => stateDir || require('./story-gate-io.js').DEFAULT_STATE_DIR;
function lineasEscritas(archivo) {
  try { return fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean); } catch (_) { return []; }
}

/**
 * Anota cuándo escribió el arnés el texto de un resultado del pase, por la huella de ese texto y en la carpeta de su
 * estado: la fecha del archivo cambia con cualquier retoque, y una hora dentro del resultado la puede escribir la
 * sesión. Un texto ya anotado conserva su primera hora (comprobar otra vez el mismo resultado no lo hace nuevo). Lo
 * anotan los que escriben el resultado: workflow-lite.js `--out`, `comprobar` y `juntar`. Nunca falla hacia afuera.
 */
function anotarEscrito(texto, { stateDir, ahora = new Date().toISOString() } = {}) {
  try {
    const archivo = path.join(casaDelEstado(stateDir), ESCRITOS);
    const sha = shaDelTexto(texto);
    let lineas = lineasEscritas(archivo);
    if (lineas.some((l) => l.includes(sha))) return;
    lineas.push(JSON.stringify({ sha, at: ahora }));
    // el registro no crece sin fin: pasado el tope se queda con la mitad más nueva
    if (Buffer.byteLength(lineas.join('\n'), 'utf8') > ESCRITOS_TOPE_BYTES) lineas = lineas.slice(Math.floor(lineas.length / 2));
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    const tmp = `${archivo}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${lineas.join('\n')}\n`);
    fs.renameSync(tmp, archivo);
  } catch (_) { /* sin registro, `juntar` usa la fecha del archivo: falla cerrado */ }
}

/** Cuándo escribió el arnés este texto de resultado (ms), o NaN si no lo anotó (escrito a mano, o retocado después). */
function horaDeEscrito(texto, { stateDir } = {}) {
  const sha = shaDelTexto(texto);
  for (const l of lineasEscritas(path.join(casaDelEstado(stateDir), ESCRITOS))) {
    let o;
    try { o = JSON.parse(l); } catch (_) { continue; }
    if (o && o.sha === sha) return Date.parse(o.at);
  }
  return NaN;
}

/**
 * Escribe el resultado como texto y, si es el del pase o el de su repetición, anota cuándo y le pone primero lo que no
 * probó (`loNoProbado`). Devuelve el texto.
 */
function escribirResultado(ruta, crudo, { stateDir } = {}) {
  let obj = crudo;
  if (esResultadoDelPase(ruta) && crudo && Array.isArray(crudo.lentes) && crudo.modo !== 'plan') {
    const resultado = path.resolve(ruta);
    const { desde } = lanzamientoDelPase({ stateDir, cwd: path.dirname(resultado) });
    obj = { sin_probar: null, ...crudo };
    obj.sin_probar = loNoProbado(crudo, { resultado, desde }).local;
  }
  const texto = `${JSON.stringify(obj, null, 1)}\n`;
  fs.writeFileSync(ruta, texto);
  if (esResultadoDelPase(ruta)) anotarEscrito(texto, { stateDir });
  return texto;
}

/**
 * Lo que anotó el arnés al lanzar el pase de la sesión que junta: `{ de, desde, huella, actual }`. En una corrida del
 * pipeline (`de: 'corrida'`), `desde` es la hora de su lanzamiento (`marker.adversarial.launchedAt`) y no hay huella
 * (manda el sello); en un camino corto firmado (`de: 'camino-corto'`), la hora y la huella de `paseLanzado`, y `actual`,
 * la huella del código de ahora (null si git no contestó), o la del lanzamiento si su constancia cubre lo de ahora. Sin nada anotado, o si no se pudo leer, `de: null`.
 * Con dos caminos cortos en la sesión, el de la copia de `cwd` (por defecto, la carpeta del proceso).
 */
function lanzamientoDelPase({ stateDir, sessionId, cwd = process.cwd() } = {}) {
  const nada = { de: null, desde: NaN, huella: null };
  try {
    const io = require('./story-gate-io.js');
    const casa = casaDelEstado(stateDir);
    const sid = sessionId || require('./session-id.js').sessionIdFileKey();
    const m = io.readMarker(casa, sid);
    const deLaCorrida = { de: 'corrida', desde: m && m.adversarial && m.adversarial.launchedAt ? Date.parse(m.adversarial.launchedAt) : NaN, huella: null };
    // con dos caminos cortos en la sesión, el de la copia de `cwd` (@story-10.34 B4); sin uno claro, nada anotado
    const el = io.carrilDeLaSesion(casa, sid, { cwd });
    if (!el || !el.numero || el.problema) return m ? deLaCorrida : nada;
    const a = io.adhocFirmado(casa, el.numero, el.carril);
    // con la corrida abierta, el pase es del carril sólo si la regla común lo dice (story-gate-io.js `quienManda`, T-1785)
    if (m && io.quienManda(m, a).manda === 'corrida') return deLaCorrida;
    const p = a && a.paseLanzado;
    if (!p) return nada;
    const ab = require('./adhoc-base.js');
    let actual = null;
    // lo de ahora que la constancia del lanzamiento perdona (un comentario, una prueba, main juntado limpio) es el código
    // del pase: cuenta como su huella (T-947)
    try {
      const h = ab.huellaDelCarril(a);
      actual = !ab.huellaCompleta(h) ? null : ab.constanciaVigente(p, a, undefined, { huella: h }) ? p.huella : h;
    } catch (_) { actual = null; }
    return { de: 'camino-corto', desde: Date.parse(p.at), huella: huellaValida(p.huella), actual };
  } catch (_) { return nada; }
}
const sumar = (a, b, k) => (Number(a[k]) || 0) + (Number(b[k]) || 0);

/**
 * Junta un pase con la vuelta que repitió sólo sus lentes sin medir (`solo_lentes`): `{ obj }` o `{ error }`. Las lentes
 * que la vuelta no repitió se quedan con lo que midió el pase; las repetidas, con lo de la vuelta. Exige lo mismo
 * congelado (los mismos `sellos` y la misma base): una lente medida sobre otro árbol no vale para éste. Una lente que el
 * pase ya había medido no se repite: sería pagarla dos veces, y no se sabría cuál vale. Después se comprueba en disco
 * como cualquier resultado (comprobarLentes), con la ruta del resultado juntado.
 * La repetición no relanza el pase, así que el piso del lanzamiento (`desde`) no separa las dos vueltas: cada lente
 * repetida lleva `prueba_desde` con `previoEscrito` (ms), cuándo se escribió el resultado del pase, y su prueba tiene que
 * ser posterior. Si no, valdría el `COMO-SE-CORRIO.txt` que dejó el cazador cortado del primer intento. La orden `juntar`
 * la toma del registro del arnés (`horaDeEscrito`), que un retoque al archivo no mueve; sólo de un resultado que el
 * arnés no escribió (o que se editó después), de la fecha del archivo, que falla cerrado.
 * `lanzamiento`: lo que anotó el arnés al lanzar el pase (`lanzamientoDelPase`). Sin sellos, la huella que vale es la
 * anotada: la que trae un resultado la puede haber escrito la sesión; y si trae `actual`, tiene que ser la del código de
 * ahora. Su hora es el piso del pase cuando no viene `desde`; sin ninguna de las dos, 12 h antes de `previoEscrito`.
 */
function juntarRepeticion(previo, parte, { resultado, repo, desde, previoEscrito, lanzamiento } = {}) {
  const esObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  if (!esObj(previo) || !Array.isArray(previo.lentes)) return { error: 'el pase anterior no trae `lentes`' };
  if (!esObj(parte) || !Array.isArray(parte.lentes)) return { error: 'la repetición no trae `lentes`' };
  const solo = Array.isArray(parte.solo_lentes) ? parte.solo_lentes.filter((k) => LENTES_DEL_PASE.includes(k)) : [];
  if (!solo.length) return { error: 'la repetición no dice qué lentes repitió (`solo_lentes`): es un pase entero, se anota solo' };
  // el camino corto no congela: sin sellos en ninguno de los dos, la huella del carril (los archivos de código del cambio
  // con su contenido) dice que es el mismo cambio. Vale la que anotó el arnés al lanzar el pase (`freeze-adversarial
  // --adhoc` o workflow-lite.js), no la que trae el resultado: ésa la puede haber escrito la sesión. Un resultado sin
  // huella (el de la herramienta Workflow con args armados a mano) toma la anotada; uno con otra es de otro cambio
  const sinSellos = !previo.sellos && !parte.sellos;
  const anotada = sinSellos ? huellaValida(lanzamiento && lanzamiento.huella) : null;
  if (sinSellos) {
    if (!anotada && lanzamiento && lanzamiento.de === 'corrida') return { error: 'en una corrida del pipeline el pase va congelado, con `sellos` (marker.js freeze-adversarial): el pase o la repetición no los trae; relanzá el pase entero con los args del congelado' };
    if (!anotada) return { error: 'el arnés no anotó el lanzamiento de este pase sobre el cambio del carril (lo anotan `marker.js freeze-adversarial --adhoc` y workflow-lite.js al lanzarlo): una huella escrita en el resultado no alcanza; relanzá el pase entero con los args de `freeze-adversarial --adhoc`' };
    if (lanzamiento && 'actual' in lanzamiento) {
      if (!lanzamiento.actual) return { error: 'git no contestó al medir el carril: no se sabe si el código es el del pase; reintentá' };
      if (lanzamiento.actual !== anotada) return { error: 'el código del carril cambió después del lanzamiento anotado (otra huella): pedí los args otra vez con `marker.js freeze-adversarial --adhoc` y relanzá el pase entero' };
    }
    for (const [quien, o] of [['el pase', previo], ['la repetición', parte]]) {
      if (o.huella_del_carril !== undefined && o.huella_del_carril !== anotada) return { error: `${quien} es de otro cambio (otra huella del carril que la del lanzamiento anotado): relanzá el pase entero` };
    }
  } else if (!previo.sellos || !mismo(previo.sellos, parte.sellos)) return { error: 'la repetición no es sobre lo mismo congelado (otros `sellos`): relanzá el pase entero' };
  if (!mismo(previo.base_del_pase, parte.base_del_pase)) return { error: 'la repetición no es contra la misma base: relanzá el pase entero' };
  const yaMedidas = solo.filter((k) => previo.lentes.some((l) => l && l.lens === k && l.estado === 'medida'));
  if (yaMedidas.length) return { error: `el pase ya había medido ${yaMedidas.join(', ')}: se repite sólo lo que quedó sin medir` };
  const piso = Number.isFinite(previoEscrito) ? new Date(previoEscrito).toISOString() : null;
  const deLaParte = (k) => {
    const l = parte.lentes.find((x) => x && x.lens === k) || { lens: k, estado: 'sin-medir', count: 0, motivo: 'la repetición no la trae' };
    // los puntos que se le pidieron no se pierden si la repetición se lanzó sin ellos
    const { puntos } = previo.lentes.find((x) => x && x.lens === k) || {};
    return { ...(puntos ? { puntos } : {}), ...l, ...(piso ? { prueba_desde: piso } : {}) };
  };
  const lentes = [
    ...previo.lentes.filter((l) => l && !solo.includes(l.lens)),
    ...solo.map(deLaParte),
  ];
  const repetida = (x) => x && solo.includes(x.lens);
  const lista = (o, k) => (Array.isArray(o[k]) ? o[k] : []);
  const sinVeredicto = sumar(previo, parte, 'hallazgos_sin_veredicto');
  const sinMedir = lentes.filter((l) => l.estado !== 'medida').map((l) => l.lens);
  const faltan = LENTES_DEL_PASE.filter((k) => !lentes.some((l) => l.lens === k));
  const medido = !sinMedir.length && !faltan.length && sinVeredicto === 0;
  const obj = {
    ...previo,
    confirmed: [...lista(previo, 'confirmed'), ...lista(parte, 'confirmed')],
    all_lenses: [...lista(previo, 'all_lenses').filter((x) => !repetida(x)), ...lista(parte, 'all_lenses').filter(repetida)],
    hallazgos: sumar(previo, parte, 'hallazgos'),
    clases: sumar(previo, parte, 'clases'),
    sin_veredicto: sumar(previo, parte, 'sin_veredicto'),
    ...(Number.isInteger(previo.agentes) ? { agentes: sumar(previo, parte, 'agentes') } : {}),
    hallazgos_sin_veredicto: sinVeredicto,
    detalle: [...lista(previo, 'detalle').filter((d) => !repetida(d)), ...lista(parte, 'detalle').filter(repetida)],
    lentes,
    lentes_sin_medir: sinMedir,
    medido,
    aviso: medido ? null : `pase NO MEDIDO después de repetir ${solo.join(', ')}: ${sinMedir.length ? `sin medir ${sinMedir.join(', ')}` : ''}${sinVeredicto ? ` · ${sinVeredicto} hallazgo(s) sin veredicto` : ''}`.trim(),
    repeticion: { lentes: solo },
    ...(anotada ? { huella_del_carril: anotada } : {}),
  };
  delete obj.solo_lentes;
  return { obj: comprobarLentes(obj, { resultado, repo, desde: pisoDelPaseJuntado(desde, lanzamiento, previoEscrito) }).obj };
}

/** El piso del pase al juntar, en ms: `desde`, el lanzamiento anotado o 12 h antes del resultado del pase; o undefined. */
function pisoDelPaseJuntado(desde, lanzamiento, previoEscrito) {
  if (Number.isFinite(desde)) return desde;
  if (lanzamiento && Number.isFinite(lanzamiento.desde)) return lanzamiento.desde;
  return Number.isFinite(previoEscrito) ? previoEscrito - VENTANA_SIN_LANZAMIENTO_MS : undefined;
}

module.exports = {
  SALIDA_APROBADA, LENTES_DEL_PASE, RELLENO, loNoProbado, medicionDelResultado, comprobarLentes, comandosDeRelanzar, juntarRepeticion, apartarPruebas, apartarAlCongelar,
  lanzamientoDelPase, anotarEscrito, horaDeEscrito, escribirResultado, esResultadoDelPase, veredictoPaseAdversarial, paseAtendido, reglaPaseAjeno, minutosDesdeElHilo, horaCorta,
  ESPERA_MAX_MIN, HILO_VIVO_MIN, REGLA_PASE_AJENO,
};

// `node adversarial-verdict.js comprobar <entrada.json> --out <RUN_DIR>/step-05b-adversarial.json`: escribe el resultado
// del pase con las lentes limpias comprobadas en disco (comprobarLentes), y dice cuáles pasaron a sin-medir. Es la forma
// de escribir el archivo cuando el control de antes de editar frenó un resultado que declaraba limpias sin constancia.
// Sale 0 si quedó medido, 3 si quedó no medido (el archivo se escribe igual) y 2 si no lo pudo leer o escribir.
// `node adversarial-verdict.js juntar <resultado del pase> <resultado de la repetición> --out <RUN_DIR>/step-05b-adversarial.json [--repo <copia>]`:
// junta el pase con la vuelta que repitió sólo sus lentes sin medir (juntarRepeticion). Mismas salidas que `comprobar`.
// Las dos dicen primero lo que la revisión no probó: el bloque que lleva el resultado escrito.
const decirloPrimero = (texto) => ((JSON.parse(texto) || {}).sin_probar || []).map((l) => `${l}\n`).join('');
if (require.main === module && process.argv[2] === 'juntar') {
  const argv = process.argv.slice(2);
  const io = argv.indexOf('--out');
  if (!argv[1] || !argv[2] || io < 0 || !argv[io + 1]) {
    process.stderr.write('uso: adversarial-verdict.js juntar <resultado del pase> <resultado de la repetición> --out <RUN_DIR>/step-05b-adversarial.json\n');
    process.exit(2);
  }
  const textoDe = (f) => { try { return fs.readFileSync(path.resolve(f), 'utf8'); } catch (e) { process.stderr.write(`adversarial-verdict: no pude leer ${f} (${e.code || e.message})\n`); return process.exit(2); } };
  const leer = (f, texto) => { try { return JSON.parse(texto); } catch (e) { process.stderr.write(`adversarial-verdict: no pude leer ${f} como JSON (${String(e.message).split('\n')[0]})\n`); return process.exit(2); } };
  const out = path.resolve(argv[io + 1]);
  // cuándo se escribió el resultado del pase, antes de escribir encima (`--out` suele ser el mismo archivo): la hora
  // que anotó el arnés al escribir ese texto; si no la anotó (escrito a mano o editado después), la fecha del archivo
  const textoPrevio = textoDe(argv[1]);
  let previoEscrito = horaDeEscrito(textoPrevio);
  if (!Number.isFinite(previoEscrito)) { try { previoEscrito = fs.statSync(path.resolve(argv[1])).mtimeMs; } catch (_) { previoEscrito = undefined; } }
  // con dos caminos cortos en la sesión, el lanzamiento es el del carril del pase: el de `--repo <copia>` si viene, si no
  // el de la copia donde vive el resultado (su carpeta de la ejecución es de esa copia), y sin uno ahí, el de la carpeta
  // del proceso, como siempre (@story-10.34 B4)
  const ir = argv.indexOf('--repo');
  const repoPedido = ir >= 0 && argv[ir + 1] && !argv[ir + 1].startsWith('--') ? path.resolve(argv[ir + 1]) : null;
  let lanzamiento = lanzamientoDelPase({ cwd: repoPedido || path.dirname(out) });
  if (!lanzamiento.de && !repoPedido) lanzamiento = lanzamientoDelPase();
  const r = juntarRepeticion(leer(argv[1], textoPrevio), leer(argv[2], textoDe(argv[2])), { resultado: out, repo: process.cwd(), previoEscrito, lanzamiento });
  if (r.error) { process.stderr.write(`adversarial-verdict: ${r.error} — no escribí nada\n`); process.exit(2); }
  // el juntado es un resultado nuevo: queda anotado con la hora de ahora, y la siguiente repetición se mide contra ella
  let primero = '';
  try { primero = decirloPrimero(escribirResultado(out, r.obj)); } catch (e) {
    process.stderr.write(`adversarial-verdict: no pude escribir ${out} (${e.code || e.message})\n`);
    process.exit(2);
  }
  process.stdout.write(`${primero}adversarial-verdict: pase juntado → ${out}${r.obj.medido === false ? ' (NO MEDIDO)' : ''}\n`);
  process.exit(r.obj.medido === false ? 3 : 0);
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const io = argv.indexOf('--out');
  if (argv[0] !== 'comprobar' || !argv[1] || io < 0 || !argv[io + 1]) {
    process.stderr.write('uso: adversarial-verdict.js comprobar <entrada.json> --out <RUN_DIR>/step-05b-adversarial.json\n');
    process.exit(2);
  }
  const out = path.resolve(argv[io + 1]);
  let obj;
  try { obj = JSON.parse(fs.readFileSync(path.resolve(argv[1]), 'utf8')); } catch (e) {
    process.stderr.write(`adversarial-verdict: no pude leer ${argv[1]} como JSON (${String(e.message).split('\n')[0]})\n`);
    process.exit(2);
  }
  const r = comprobarLentes(obj, { resultado: out, repo: process.cwd() });
  // el arnés anota cuándo escribió el resultado; comprobar otra vez el mismo texto conserva la primera hora
  let primero = '';
  try { primero = decirloPrimero(escribirResultado(out, r.obj)); } catch (e) {
    process.stderr.write(`adversarial-verdict: no pude escribir ${out} (${e.code || e.message})\n`);
    process.exit(2);
  }
  for (const c of r.cambiadas) process.stderr.write(`adversarial-verdict: ${c.lens} → sin-medir: ${c.motivo}\n`);
  process.stdout.write(`${primero}adversarial-verdict: resultado → ${out}${r.obj && r.obj.medido === false ? ' (NO MEDIDO)' : ''}\n`);
  process.exit(r.obj && r.obj.medido === false ? 3 : 0);
}
