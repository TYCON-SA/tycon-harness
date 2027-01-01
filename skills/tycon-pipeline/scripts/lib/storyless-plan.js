'use strict';
/**
 * storyless-plan.js — el plan de un cambio sin historia (el camino corto) abierto en un modo que trae «Aprobar el plan».
 *
 * El camino corto no tiene corrida ni historia: el plan vive al lado de la carpeta de una corrida, en
 * `<repo>/.advisors/pipeline-runs/adhoc-<carril>/step-02-bmad-plan.md`, y lo escribe la sesión como el de una historia.
 * Su aprobación vive en `<estado>/storyless-plan/<carril>.json`, que escribe sólo marker.js: la huella del plan aprobado,
 * el repo, la rama, el modo, la vía y la cita.
 *
 *   frenoDeEdicion  → lo pregunta el freno de edición (story-gate-io.js) para un archivo de código con un camino corto
 *                     abierto: null si no aplica o si el plan está aprobado y no cambió; si no, el freno con su salida.
 *   aprobar         → `marker.js complete-step approve-plan --approved "<cita>"` en una sesión sin corrida y con este
 *                     plan pendiente. Lo aprueba siempre una persona: su click, su «aprobado», su «sí» en la ventana o su
 *                     terminal. Ni la delegación, ni la coordinadora, ni la revisión automática, ni el dueño ausente.
 *   partesDelCuadro → lo que muestra el cuadro de la firma (scripts/lib/signature-sources.js): «Qué hace», los archivos,
 *                     lo que miden las reglas y lo que todavía no corre sin historia.
 *
 * El modo: sólo el que lleva el camino corto. Uno que no se entiende no es «sin plan»: frena el código y dice cómo
 * volver a abrir el camino corto. Sin modo, o con un modo sin «Aprobar el plan», nada cambia.
 *
 * Lo que no corre sin historia lo dice scripts/lib/mode-owed.js (`noCorreSinHistoria`): esta pieza no tiene lista propia.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PLAN_FILE = 'step-02-bmad-plan.md';
const CARPETA = 'storyless-plan';
const FRENO_PLAN = 'storyless-plan';
const FRENO_MODO = 'storyless-mode-unread';
// las vías de una persona: su click en el cuadro, su «aprobado» escrito, su terminal o su «sí» en la ventana de permiso
const VIAS_DE_PERSONA = Object.freeze(['click', 'mensaje', 'terminal', 'ventana']);
const EL_PLAN = 'el plan del cambio sin historia';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const primera = (e) => String((e && e.message) || e).split('\n')[0];
const seguro = (n) => String(n || '').replace(/[^\w.~-]/g, '_');
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const RM = () => require('./run-mode.js');
const SS = () => require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-sources.js'));

/** La ruta del plan del carril `numero` en `repo`. */
function planPath(repo, numero) { return path.join(repo, '.advisors', 'pipeline-runs', `adhoc-${seguro(numero)}`, PLAN_FILE); }
/** La ruta de la aprobación del plan del carril `numero`. */
function approvalPath(stateDir, numero) { return path.join(stateDir, CARPETA, `${seguro(numero)}.json`); }

/** La raíz del repo de `dir`, o null fuera de un repo. */
function raizDe(dir) {
  if (!dir) return null;
  // sin repo no hay registro del modo que leer: como hoy, sin plan
  try {
    const r = require('./path-resolver.js').spawnGit(dir, ['rev-parse', '--show-toplevel']);
    return r && r.status === 0 && String(r.stdout || '').trim() ? real(String(r.stdout).trim()) : null;
  } catch (_) { return null; }
}

/** El repo del camino corto: el de su copia, o el del archivo. */
function repoDelCarril(adhoc, abs) {
  const desde = (adhoc && adhoc.cwd) || (abs ? path.dirname(abs) : null);
  return raizDe(desde) || (abs ? raizDe(path.dirname(abs)) : null);
}

/**
 * El modo del camino corto: el que lleva su carril (`workMode`), o ninguno. El registro de la rama no decide: uno de
 * antes (de una historia en la misma rama) no le pone un plan a un camino corto que abrió sin modo. Un carril de la
 * versión de antes no trae el campo: es «sin modo», como hoy. `{ workMode, fuente }`, o `{ error }` si trae un modo
 * que no se entiende: eso no es «sin plan».
 */
function modoDelCarril({ adhoc }) {
  const wm = adhoc ? adhoc.workMode : null;
  if (wm == null) return { workMode: null, fuente: null };
  if (typeof wm !== 'object' || !Array.isArray(wm.pasos)) return { error: 'el camino corto lleva un modo de trabajo que no entiendo (sin sus pasos)' };
  return { workMode: wm, fuente: 'carril' };
}

/**
 * Cuándo se abrió el camino corto: lo distingue de otro que se abra después con el mismo número. Ampliarlo con otra firma
 * cambia `firmadaEn` y no `declaredAt` (marker-adhoc.js), así que ampliar no vence la aprobación del plan.
 */
const firmaDelCarril = (adhoc) => (adhoc && (adhoc.declaredAt || adhoc.firmadaEn)) || null;

/** ¿El modo trae «Aprobar el plan»? */
const pidePlan = (wm) => !!(wm && Array.isArray(wm.pasos) && wm.pasos.includes('approve-plan'));
/**
 * ¿El modo trae además «Revisar el plan»? Como con historia (plan-review.js sinRevisionDelModo): la apaga su tope en null,
 * no la lista de pasos. Sin historia sólo informa.
 */
const pideRevision = (wm) => pidePlan(wm) && !(wm.topes && wm.topes['plan-review'] === null);

/** La constancia de «Revisar el plan» de un camino corto: en su carpeta, aparte de las aprobaciones. */
function reviewPath(stateDir, numero) { return path.join(stateDir, CARPETA, 'revision', `${seguro(numero)}.json`); }
const COMANDO_REVISAR = 'marker.js plan-review, el comando que devuelve y marker.js plan-review --result <resultado>';
// cuántas observaciones de la revisión entran en el cuadro, y de qué largo
const OBSERVACIONES_EN_EL_CUADRO = 5;
const LARGO_DE_UNA_OBSERVACION = 200;

/**
 * Cómo quedó «Revisar el plan» de un cambio sin historia: null si el modo no la trae; si no, `{ linea, detalle, vigente }`.
 * `vigente`: corrió entera sobre este plan, en este camino corto. Nunca dice «corrió» si no corrió sobre este plan.
 */
function estadoDeLaRevision({ stateDir, numero, workMode, firma, planSha }) {
  if (!pideRevision(workMode)) return null;
  const R = (linea, detalle = [], vigente = false) => ({ linea: `Revisar el plan: ${linea}`, detalle, vigente });
  // lo que escribe quien corre el comando (el motivo de --sin-herramienta) llega al cuadro y al pedido en un renglón
  const enUnRenglon = (t) => String(t || '').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, LARGO_DE_UNA_OBSERVACION);
  let c;
  try { c = JSON.parse(fs.readFileSync(reviewPath(stateDir, numero), 'utf8')); } catch (e) {
    return e.code === 'ENOENT' ? R('no corrió (no se lanzó)') : R(`no sé si corrió (no pude leer su resultado: ${e.code || primera(e)})`);
  }
  if (!c || typeof c !== 'object') return R('no sé si corrió (su resultado no se puede leer)');
  if (((c.sinHistoria && c.sinHistoria.carrilFirmado) || null) !== (firma || null)) return R('no corrió en este camino corto (la que hay es de uno anterior)');
  // sin veredicto primero: una revisión que no midió no «corrió», ni sobre este plan ni sobre otro
  if (!c.veredicto || c.veredicto === 'sin-veredicto') return R(`no corrió entera (${enUnRenglon(c.motivo) || 'el pase no midió todo'})`);
  if (!planSha || !c.huellas || c.huellas.plan !== planSha) return R(`corrió sobre otro plan (${enUnRenglon(c.veredicto)}): el plan cambió después`);
  const hs = [...(Array.isArray(c.hallazgos) ? c.hallazgos : []), ...(Array.isArray(c.notas) ? c.notas : [])];
  const detalle = hs.slice(0, OBSERVACIONES_EN_EL_CUADRO).map((h) => `[${enUnRenglon(h && h.lente) || '?'}] ${enUnRenglon(h && h.resumen)}`);
  if (hs.length > OBSERVACIONES_EN_EL_CUADRO) detalle.push(`y ${hs.length - OBSERVACIONES_EN_EL_CUADRO} más`);
  const cuantas = hs.length ? `${hs.length} ${hs.length === 1 ? 'observación' : 'observaciones'}` : 'sin observaciones';
  // cómo terminó, con sus palabras; uno que no se conoce no es «corrió»
  const COMO = { aprobado: 'aprobado', 'aprobado-con-notas': 'aprobado con notas', rechazado: 'rechazado' };
  if (!COMO[c.veredicto]) return R(`no sé cómo terminó (veredicto «${enUnRenglon(c.veredicto)}»)`, detalle);
  return R(`corrió (${COMO[c.veredicto]}, ${cuantas}); informa, no aprueba`, detalle, true);
}

/**
 * Lo que la revisión del plan (plan-review.js) necesita de una sesión sin corrida: null si no tiene un camino corto con
 * un modo que trae «Revisar el plan»; `{ error }` si no se puede saber; si no, `{ numero, repo, modo, firma, motivo,
 * plan: { file, texto, runDir } }`.
 */
function planParaRevisar({ estado, sesion, cwd = process.cwd() }) {
  let el;
  try { el = require('./story-gate-io.js').carrilDeLaSesion(estado, sesion, { cwd }); } catch (e) { return { error: `no pude leer el camino corto de la sesión (${primera(e)})` }; }
  if (!el) return null;
  if (el.problema) return { error: el.problema };
  const m = modoDelCarril({ adhoc: el.carril });
  if (m.error) return { error: m.error };
  if (!pideRevision(m.workMode)) return null;
  const e = estadoDelPlan({ stateDir: estado, numero: el.numero, adhoc: el.carril, abs: cwd ? path.join(cwd, '.') : null });
  if (e.error) return { error: e.error };
  if (e.plan.error) return { error: `no pude leer el plan (${e.ruta}: ${e.plan.error})` };
  return { numero: String(el.numero), repo: e.repo, modo: e.modo, firma: firmaDelCarril(el.carril), motivo: String(el.carril.reason || ''),
    plan: { file: e.ruta, texto: e.plan.texto, runDir: path.dirname(e.ruta) } };
}

function leerPlan(ruta) {
  try { const texto = fs.readFileSync(ruta, 'utf8'); return { texto, sha: sha(texto) }; } catch (e) {
    return e.code === 'ENOENT' ? { texto: null } : { texto: null, error: e.code || primera(e) };
  }
}

function leerAprobacion(stateDir, numero) {
  try { return { ap: JSON.parse(fs.readFileSync(approvalPath(stateDir, numero), 'utf8')) }; } catch (e) {
    return e.code === 'ENOENT' ? { ap: null } : { ap: null, error: e.code || primera(e) };
  }
}

/**
 * Cómo está el plan del carril: `{ aplica: false }` sin modo con plan; `{ error, salida }` si el modo no se puede leer;
 * si no, `{ aplica: true, repo, rama, modo, ruta, plan, aprobacion, vale, motivo }`. `vale`: aprobado por una
 * persona, para este plan (su huella), este repo y esta rama.
 */
function estadoDelPlan({ stateDir, numero, adhoc, abs = null }) {
  // el modo primero: viene en el carril y no necesita el repo. Un modo con plan y un repo que no se encuentra frena, no
  // deja pasar: git que falla no es «sin plan»
  const m = modoDelCarril({ adhoc });
  if (m.error) return { error: `no pude leer el modo de trabajo de la rama (${m.error})` };
  if (!pidePlan(m.workMode)) return { aplica: false };
  const repo = repoDelCarril(adhoc, abs);
  if (!repo) return { error: `no encuentro el repo del camino corto (${(adhoc && adhoc.cwd) || 'sin copia'})`, sinRepo: true };
  let rama = null;
  try { rama = RM().branchOf(repo); } catch (_) { rama = null; }
  const ruta = planPath(repo, numero);
  const plan = leerPlan(ruta);
  const { ap, error: apError } = leerAprobacion(stateDir, numero);
  let motivo = null;
  if (plan.error) motivo = `no pude leer el plan (${plan.error})`;
  else if (plan.texto == null || !plan.texto.trim()) motivo = 'falta el plan';
  // sin la rama (git falló o la copia no está en una), una aprobación no se puede atar a este cambio: frena
  else if (!rama || rama === 'HEAD') motivo = 'no pude leer la rama de la copia (git falló o no está en una rama con nombre)';
  else if (apError) motivo = `no pude leer su aprobación (${apError})`;
  else if (!ap) motivo = 'falta la aprobación del plan';
  else if (!VIAS_DE_PERSONA.includes(ap.via)) motivo = `la aprobación no es de una persona (${ap.via || 'sin vía'})`;
  else if (ap.planSha !== plan.sha) motivo = 'el plan cambió desde que se aprobó';
  else if (real(ap.repo || '') !== real(repo) || (ap.rama || null) !== rama) motivo = 'la aprobación es de otro repo o de otra rama';
  // el camino corto cerrado y abierto otra vez con el mismo número es otro cambio: la aprobación del anterior no le sirve
  else if ((ap.carrilFirmado || null) !== firmaDelCarril(adhoc)) motivo = 'la aprobación es de un camino corto anterior';
  return { aplica: true, repo, rama, modo: m.workMode, fuenteDelModo: m.fuente, ruta, plan, aprobacion: ap, vale: !motivo, motivo };
}

/** El comando con que se pide la aprobación del plan, como el de una historia. */
const COMANDO_APROBAR = 'marker.js complete-step approve-plan --approved "<la respuesta de la persona>"';

/**
 * El freno del código para un camino corto con un modo que trae plan: null si no aplica o si el plan está aprobado; si
 * no, `{ kind, reason, salida }`. El arreglo de un rojo de CI no lo mira (no es un camino corto aparte).
 */
function frenoDeEdicion({ stateDir, numero, adhoc, abs }) {
  if (!adhoc || !adhoc.reason || adhoc.ciRojo) return null;
  let e;
  try { e = estadoDelPlan({ stateDir, numero, adhoc, abs }); } catch (err) { e = { error: `no pude saber si este cambio lleva plan (${primera(err)})` }; }
  if (e.error && e.sinRepo) {
    return { kind: FRENO_PLAN, reason: e.error,
      salida: [`${e.error}: sin el repo no sé dónde está el plan de este cambio sin historia, así que el código sigue frenado.`,
        'Revisá que la copia del camino corto exista y sea un repo de git. Si se movió, el camino corto se cierra y se abre otra vez desde la copia, y eso lo firma la persona.'] };
  }
  if (e.error) {
    return { kind: FRENO_MODO, reason: e.error,
      salida: [`${e.error}: sin saber el modo, no sé si este cambio sin historia lleva plan.`,
        'Mostrale esto a la persona: el camino corto se cierra (marker.js adhoc clear) y se vuelve a abrir con el modo, y eso lo firma ella.',
        'Después volvé a editar.'] };
  }
  if (!e.aplica || e.vale) return null;
  const nombre = e.modo.nombre || e.modo.id;
  const pendiente = e.motivo === 'falta el plan' ? '«Armar el plan» falta' : '«Aprobar el plan» sigue pendiente';
  // con «Revisar el plan» en el modo y sin una revisión de este plan, la sesión la corre antes de pedir la aprobación
  let rev = null;
  if (e.plan.texto) { try { rev = estadoDeLaRevision({ stateDir, numero, workMode: e.modo, firma: firmaDelCarril(adhoc), planSha: e.plan.sha }); } catch (_) { rev = null; } }
  const revisar = rev && !rev.vigente ? [`Antes de pedirla, corré la revisión automática del plan (sólo informa: no aprueba ni frena): ${COMANDO_REVISAR}. La persona ve el resultado en el cuadro.`] : [];
  const salida = e.motivo === 'falta el plan'
    ? [`Escribí el plan en ${e.ruta}, con «## Qué hace» (hasta 3 líneas llanas) y «## Archivos» (un archivo por renglón).`,
      `Mostráselo entero a la persona y pedí su aprobación: ${COMANDO_APROBAR}`]
    : [...revisar, `${e.motivo[0].toUpperCase()}${e.motivo.slice(1)}. Mostrale el plan (${e.ruta}) entero a la persona y pedí su aprobación: ${COMANDO_APROBAR}`];
  return { kind: FRENO_PLAN, reason: `${pendiente} en el cambio sin historia (modo ${nombre}): ${e.motivo}`, salida };
}

/** Las rutas que el plan dice que toca, más la lista del camino corto, relativas al repo. */
function archivosDelPlan({ texto, repo, adhoc, conLista = true }) {
  const ss = SS();
  const cuerpo = texto ? ss.seccion(texto, 'Archivos') : null;
  const delPlan = cuerpo ? require('./pipeline-risk.js').rutasDelPlan(cuerpo.join('\n')) : [];
  // el lector común no toma un nombre suelto sin extensión conocida (go.mod, Gemfile, pom.xml): en «## Archivos» la
  // primera palabra de cada renglón cuenta, y la de cada parte si el renglón junta varios con coma o punto y coma
  for (const l of cuerpo || []) {
    const limpio = String(l).replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/`/g, '').trim();
    for (const parte of limpio.split(/[,;]/)) {
      const p = parte.trim().split(/\s+/)[0] || '';
      if (/\w/.test(p) && (/^[\w.@/\\-]+$/.test(p) && /[./\\]/.test(p) || require('./risk-paths.js').esManifiesto(p))) delPlan.push(p);
    }
  }
  const lista = conLista && adhoc && Array.isArray(adhoc.allowedFiles) ? adhoc.allowedFiles : [];
  const R = require('./path-resolver.js');
  // una ruta fuera del repo no es del plan, tampoco una relativa que sale con «../»; una relativa, sin el «./» del principio
  const rel = (f) => {
    if (!path.isAbsolute(f)) return R.isInside(path.resolve(repo, f), repo) ? R.slashPath(f).replace(/^(?:\.\/)+/, '') || null : null;
    return R.isInside(f, repo) ? R.slashPath(path.relative(repo, f)) : null;
  };
  return [...new Set([...delPlan, ...lista].map(rel).filter(Boolean))];
}

/**
 * Lo que miden las reglas sobre los archivos del plan, sin historia: las del camino corto (rule-check.js) y además
 * dependencias nuevas y concurrencia, que con historia se miden y en el camino corto no. Nunca tira.
 * `{ lineas, dependencias, concurrencia, hits }`.
 */
function medirReglas({ repo, texto, adhoc, pasos = null }) {
  const files = archivosDelPlan({ texto, repo, adhoc });
  const lineas = [];
  let hits = [];
  try {
    const r = require('./rule-check.js').evaluate({ story: null, repo, files, planText: texto || '', pasos });
    hits = r.hits || [];
    for (const h of hits) lineas.push(h.regla ? `lo pide la regla ${h.nombre || h.regla}${h.archivo ? `, por ${h.archivo}` : ''}` : `no medido (${String(h.por || '').replace(/^no pude saber: /, '')})`);
  } catch (e) { lineas.push(`reglas: no medido (${primera(e)})`); }
  let dependencias = null;
  try {
    const dep = files.find((f) => require('./risk-paths.js').esManifiesto(f));
    dependencias = dep ? { archivo: dep } : { archivo: null };
    lineas.push(dep ? `dependencias nuevas: puede traer una, por ${dep} (archivo de dependencias)` : 'dependencias nuevas: ninguna en los archivos del plan');
  } catch (e) { dependencias = { noPude: primera(e) }; lineas.push(`dependencias nuevas: no medido (${primera(e)})`); }
  let concurrencia = null;
  try {
    const c = require('./pipeline-risk.js').concurrenciaDelAlcance(files.map((rel) => ({ rel, abs: path.join(repo, rel) })), { repo, raices: [repo] });
    concurrencia = c;
    lineas.push(c.noPude ? `concurrencia: no medido (${c.noPude})` : c.archivo ? `concurrencia: ${c.archivo} ${c.por}` : 'concurrencia: ninguna en los archivos del plan');
  } catch (e) { concurrencia = { noPude: primera(e) }; lineas.push(`concurrencia: no medido (${primera(e)})`); }
  return { lineas, dependencias, concurrencia, hits, files };
}

/**
 * Lo que todavía no corre sin historia en el modo, de scripts/lib/mode-owed.js: `[{ id, nombre }]`, o `{ error }` si no
 * se puede saber. Nunca tira.
 */
function loQueNoCorre(workMode, { owed = null } = {}) {
  try {
    const m = owed || require('./mode-owed.js');
    const r = m.noCorreSinHistoria(workMode);
    return Array.isArray(r) ? r : { error: 'mode-owed.js no devolvió una lista' };
  } catch (e) { return { error: primera(e) }; }
}
const lineasDeLoQueNoCorre = (r) => (Array.isArray(r) ? r.map((x) => `${x.nombre}: todavía no corre sin historia`)
  : [`no pude saber qué no corre sin historia (${r.error})`]);

/**
 * Lo que muestra el cuadro de «Aprobar el plan» para una sesión sin corrida: null si su camino corto no lleva plan (el
 * cuadro sigue como siempre); `{ error }` si no se puede armar; si no, las partes del cuadro, como las del plan de una
 * historia (`queHace`, `archivos`, `completo`, `fuente`, `cita`), con las reglas y lo que no corre en `nota`.
 */
function partesDelCuadro({ estado, destino, cwd = null, cita = null, owed = null }) {
  if (!estado || !destino) return null;
  const io = require('./story-gate-io.js');
  let el;
  try { el = io.carrilDeLaSesion(estado, destino, { cwd }); } catch (e) { return { error: `no pude leer el camino corto de la sesión (${primera(e)})` }; }
  if (!el || el.problema) return el && el.problema ? { error: el.problema } : null;
  const e = estadoDelPlan({ stateDir: estado, numero: el.numero, adhoc: el.carril, abs: cwd ? path.join(cwd, '.') : null });
  if (e.error) return { error: `${e.error}: no armo el cuadro sin saber si este cambio lleva plan` };
  if (!e.aplica) return null;
  const noCorre = lineasDeLoQueNoCorre(loQueNoCorre(e.modo, { owed }));
  const rev = estadoDeLaRevision({ stateDir: estado, numero: el.numero, workMode: e.modo, firma: firmaDelCarril(el.carril), planSha: e.plan.sha || null });
  if (e.plan.texto == null) {
    return { queHace: [`no encuentro el plan escrito en ${e.ruta}`], fuente: '', cita, nota: [...(rev ? [rev.linea] : []), ...noCorre].join(' · ') };
  }
  const reglas = medirReglas({ repo: e.repo, texto: e.plan.texto, adhoc: el.carril, pasos: e.modo.pasos });
  const extra = [`Sin historia (modo ${e.modo.nombre || e.modo.id}). Lo aprueba una persona.`, ...reglas.lineas, ...(rev ? [rev.linea, ...rev.detalle] : []), ...noCorre];
  const fuente = `${e.plan.texto}\n${extra.join('\n')}`;
  const s = SS().seccionesDelPlan(e.plan.texto);
  if (s.error) return { queHace: s.errores, completo: e.ruta, completoEnPalabras: EL_PLAN, fuente, cita, nota: extra.join(' · ') };
  return { queHace: s.queHace, archivos: s.archivos, completo: e.ruta, completoEnPalabras: EL_PLAN, fuente, cita, nota: extra.join(' · ') };
}

/** Escribe `datos` en `archivo` con temporal y renombre. */
function escribir(archivo, datos) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(datos, null, 2)}\n`);
  fs.renameSync(tmp, archivo);
}

/**
 * `complete-step approve-plan` en una sesión sin corrida: si su camino corto lleva plan, lo aprueba una persona. Devuelve
 * null si no aplica (el comando sigue como siempre: «no hay marker activo»), o `{ codigo, mensajes }`. Nada se escribe sin
 * la firma de una persona.
 *   firmar(resumen, antes) → la firma del dueño (marker-shared.js `firmaDelDueno` con la firma plan-approval); sale del
 *                            proceso si no la hay
 *   paraOtra               → la firma se pidió para otra sesión (--for-session): no; el plan lo aprueba la persona en la suya
 */
/**
 * ¿La persona vio el plan antes de aprobarlo por `via`? Como con historia (marker-shared.js `planVisto`): el cuadro de la
 * firma lo muestra («Qué hace» y los archivos); por la ventana, un «aprobado» escrito o la terminal, tiene que estar en
 * lo que el agente le escribió (person-ok.js). Null si lo vio; si no, `{ motivo, salida }` con el plan entero para
 * mostrarle. Una conversación que no se lee no frena, como con historia, pero queda anotado.
 */
function planALaVista(via, texto, { conversacion = null, log = () => {} } = {}) {
  if (via === 'click') return null;
  // la lectura la pasa quien llama (marker-shared.js `planEnLaConversacion`): person-ok.js la cargan sólo piezas fijas
  if (typeof conversacion !== 'function') return { motivo: 'no tengo cómo saber si la persona vio el plan: no se aprueba', salida: null };
  let v;
  try { v = conversacion(texto); } catch (e) { v = { legible: false, motivo: primera(e) }; }
  if (!v || !v.legible) {
    log({ name: 'storyless-plan-approval', status: 'skipped', motivo: `no pude saber si la persona vio el plan (${(v && v.motivo) || 'sin detalle'})` });
    return null;
  }
  if (v.mostrado) return null;
  // Claude Code no le muestra entero un texto largo que va antes de un comando: le deja un resumen de unas 200 letras. Un
  // aviso que sólo diga «mostráselo y volvé a pedirla» lleva a hacer las dos cosas en el mismo turno, y se niega otra vez
  return {
    motivo: 'la persona no vio el plan: no está en lo que le llegó. Escribilo entero, tal cual, como último mensaje de un turno tuyo, sin ningún comando después, y pedí su aprobación en el turno siguiente: de un texto largo escrito antes de un comando le llega sólo un resumen. Si nadie te va a escribir, dejá antes un comando corto en segundo plano: su aviso abre ese turno',
    salida: ['Mostrale esto a la persona, como último mensaje de un turno tuyo, sin ningún comando después (el plan entero, tal cual):', '', texto.trim(), '',
      `En el turno siguiente: ${COMANDO_APROBAR}`],
  };
}

function aprobar({ stateDir, sesion, paso, cita, enTerminal = false, paraOtra = false, cwd = process.cwd(), firmar, log = () => {}, ahora = Date.now(), conversacion = null }) {
  if (!['approve-plan', '3'].includes(String(paso))) return null;
  const io = require('./story-gate-io.js');
  let el;
  try { el = io.carrilDeLaSesion(stateDir, sesion, { cwd }); } catch (e) { return { codigo: 1, mensajes: [`no pude leer el camino corto de la sesión (${primera(e)})`] }; }
  if (!el) return null;
  if (el.problema) return { codigo: 1, mensajes: [el.problema] };
  const e = estadoDelPlan({ stateDir, numero: el.numero, adhoc: el.carril, abs: cwd ? path.join(cwd, '.') : null });
  if (e.error) return { codigo: 1, mensajes: [`${e.error}: no sé si este cambio sin historia lleva plan. Pedile a la persona que vuelva a elegir el modo (work-mode-choice.js choose).`] };
  if (!e.aplica) return null;
  const no = (codigo, motivo) => { log({ name: 'storyless-plan-approval', status: 'blocked', carril: el.numero, motivo }); return { codigo, mensajes: [motivo] }; };
  if (paraOtra) return no(2, 'el plan de un cambio sin historia lo aprueba la persona en la sesión del cambio, con su click: no se firma para otra sesión ni por delegación');
  if (e.plan.texto == null || !e.plan.texto.trim()) return no(1, `falta el plan: escribilo en ${e.ruta} y mostráselo a la persona antes de pedir su aprobación`);
  const s = SS().seccionesDelPlan(e.plan.texto);
  if (s.error) return no(1, `el plan: ${s.error}`);
  if (!cita && !enTerminal) return no(1, `falta la aprobación de la persona: ${COMANDO_APROBAR}`);
  if (e.vale) return { codigo: 0, mensajes: ['ℹ️  el plan ya lo aprobó una persona y no cambió: no se pide otra firma.'] };
  const huella = e.plan.sha;
  // antes de gastar el pedido: sólo una persona, sobre el mismo plan, y que lo haya visto
  let sinVer = null;
  const antes = (via) => {
    if (!VIAS_DE_PERSONA.includes(via)) return { codigo: 2, motivo: `el plan de un cambio sin historia lo aprueba una persona con su click (llegó por ${via || 'otra vía'}): ni la delegación, ni la coordinadora, ni la revisión automática` };
    const ahoraPlan = leerPlan(e.ruta);
    if (ahoraPlan.sha !== huella) return { codigo: 1, motivo: 'el plan cambió mientras se pedía la firma: mostráselo de nuevo y volvé a pedirla' };
    sinVer = planALaVista(via, e.plan.texto, { conversacion, log });
    return sinVer ? { codigo: 1, motivo: sinVer.motivo, salida: sinVer.salida } : null;
  };
  const f = firmar(`plan del cambio sin historia «${el.carril.reason}»${cita ? `: ${cita}` : ''}`, antes);
  if (sinVer) return { ...no(1, sinVer.motivo), salida: sinVer.salida };
  const via = f && (f.via || (f.constancia && f.constancia.via));
  if (!VIAS_DE_PERSONA.includes(via)) return no(2, `la firma llegó por ${via || 'otra vía'}, no de una persona: no se aprobó nada`);
  const reglas = medirReglas({ repo: e.repo, texto: e.plan.texto, adhoc: el.carril, pasos: e.modo.pasos });
  const datos = { version: 1, carril: el.numero, repo: e.repo, rama: e.rama, modo: { id: e.modo.id, nombre: e.modo.nombre || null, huella_modo: e.modo.huella_modo || null },
    planSha: huella, plan: path.relative(e.repo, e.ruta).split(path.sep).join('/'), via, cita: cita || (enTerminal ? 'firmado en la terminal' : null),
    planArchivos: archivosDelPlan({ texto: e.plan.texto, repo: e.repo, adhoc: el.carril, conLista: false }), workMode: e.modo, dependencias: reglas.dependencias, concurrencia: reglas.concurrencia,
    carrilFirmado: firmaDelCarril(el.carril), reglas: reglas.lineas, en: new Date(ahora).toISOString(), sesion };
  try { escribir(approvalPath(stateDir, el.numero), datos); } catch (err) { return no(1, `no pude guardar la aprobación del plan (${err.code || primera(err)}): el código sigue frenado`); }
  log({ name: 'storyless-plan-approval', status: 'ok', carril: el.numero, repoPath: e.repo, rama: e.rama, modo: e.modo.id, planSha: huella.slice(0, 12), via,
    dependencias: reglas.dependencias, concurrencia: reglas.concurrencia });
  const noCorre = lineasDeLoQueNoCorre(loQueNoCorre(e.modo));
  let rev = null;
  try { rev = estadoDeLaRevision({ stateDir, numero: el.numero, workMode: e.modo, firma: firmaDelCarril(el.carril), planSha: huella }); } catch (err) { rev = { linea: `Revisar el plan: no sé si corrió (${primera(err)})` }; }
  return { codigo: 0, mensajes: [`✅ plan del cambio sin historia aprobado por una persona (${via}): ya se puede programar.`, ...reglas.lineas.map((l) => `   ${l}`),
    ...(rev ? [`   ${rev.linea}`] : []), ...noCorre.map((l) => `   ${l}`)] };
}

/**
 * Los renglones del pedido del plan sin historia de `repo` y `rama`, con las palabras de una historia: [] sin aprobación
 * en esta máquina. «Aprobó el plan: una persona», salvo que el plan haya cambiado después o que el código (`tocados`, las
 * rutas relativas que cambia el pedido) toque código que el plan no nombra: entonces lo dice y no dice «aprobó» a secas.
 * Dependencias nuevas y concurrencia, sólo si dieron algo o no se pudieron medir. Y lo que todavía no corre sin historia.
 */
function lineasDelPedido({ stateDir, repo, rama, tocados = null, sinTocados = null, owed = null }) {
  const dir = path.join(stateDir, CARPETA);
  let nombres = [];
  try { nombres = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch (e) {
    if (e.code === 'ENOENT') return [];
    return [`Aprobó el plan: no se pudo leer quién (${e.code || primera(e)})`];
  }
  const deEste = [];
  let ilegibles = 0;
  for (const n of nombres) {
    let ap;
    try { ap = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (_) { ilegibles += 1; continue; }
    if (ap && real(ap.repo || '') === real(repo) && (ap.rama || null) === (rama || null)) deEste.push(ap);
  }
  // una aprobación que no se lee puede ser la de este cambio: el pedido no calla, dice que no lo sabe
  // sin la rama, no se sabe cuál es la de este cambio: si el repo tiene alguna, se dice
  if (!rama || rama === 'HEAD') {
    let delRepo = false;
    for (const n of nombres) { try { const ap = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); delRepo = delRepo || real((ap && ap.repo) || '') === real(repo); } catch (_) { delRepo = true; } }
    return delRepo ? ['Aprobó el plan: no se pudo leer la rama de la copia, así que no sé si hay un plan aprobado para este cambio'] : [];
  }
  if (!deEste.length) return ilegibles ? [`Aprobó el plan: no se pudo leer quién (${ilegibles} aprobación(es) ilegible(s))`] : [];
  const ap = deEste.sort((a, b) => String(a.en).localeCompare(String(b.en))).pop();
  const ahora = ap.plan ? leerPlan(path.join(repo, ap.plan)) : { texto: null };
  const codigo = (f) => require('./run-size.js').classifyFile(f).kind === 'code' && !require('./code-files.js').isTestFile(f);
  // una ruta del plan nombra ese archivo o, si es una carpeta (termina en «/» o lo es en el repo), lo que está adentro
  const limpia = (f) => String(f || '').replace(/^(?:\.\/)+/, '');
  const carpetas = [];
  const archivos = new Set();
  for (const f of (ap.planArchivos || []).map(limpia).filter(Boolean)) {
    let esCarpeta = f.endsWith('/');
    if (!esCarpeta) { try { esCarpeta = fs.statSync(path.join(repo, f)).isDirectory(); } catch (_) { esCarpeta = false; } }
    if (esCarpeta) carpetas.push(`${f.replace(/\/+$/, '')}/`); else archivos.add(f);
  }
  const nombrado = (f) => archivos.has(limpia(f)) || carpetas.some((c) => limpia(f).startsWith(c));
  const deMas = Array.isArray(tocados) ? tocados.filter((f) => codigo(f) && !nombrado(f)) : [];
  const lineas = [!ap.plan || ahora.texto == null ? `Aprobó el plan: una persona, pero no pude leer el plan (${ahora.error || (ap.plan ? 'ya no está' : 'la aprobación no dice dónde está')})`
    : ahora.sha !== ap.planSha ? 'Aprobó el plan: una persona, pero el plan cambió después: así no lo aprobó nadie'
      : deMas.length ? `Aprobó el plan: una persona; el código toca además lo que el plan no nombra: ${deMas.join(', ')}`
        : sinTocados ? `Aprobó el plan: una persona; no se pudo medir si el código toca lo que el plan no nombra (${sinTocados})`
          : 'Aprobó el plan: una persona'];
  if (ilegibles) lineas.push(`además hay ${ilegibles} aprobación(es) que no se pudieron leer: puede que la última no sea esta`);
  const d = ap.dependencias || {};
  if (d.archivo) lineas.push(`cambia dependencias (${d.archivo})`);
  else if (d.noPude) lineas.push('no se pudo medir si cambia dependencias');
  const c = ap.concurrencia || {};
  if (c.archivo) lineas.push(`toca concurrencia (${c.archivo})`);
  else if (c.noPude) lineas.push('no se pudo medir si toca concurrencia');
  // «Revisar el plan», con las mismas palabras que el cuadro
  let rev = null;
  try { rev = estadoDeLaRevision({ stateDir, numero: ap.carril, workMode: ap.workMode, firma: ap.carrilFirmado, planSha: ahora.sha }); } catch (e) { rev = { linea: `Revisar el plan: no sé si corrió (${primera(e)})` }; }
  if (rev) lineas.push(rev.linea);
  return [...lineas, ...lineasDeLoQueNoCorre(loQueNoCorre(ap.workMode || ap.modo, { owed }))];
}

module.exports = {
  lineasDelPedido,
  PLAN_FILE, CARPETA, FRENO_PLAN, FRENO_MODO, VIAS_DE_PERSONA, COMANDO_APROBAR,
  planPath, approvalPath, repoDelCarril, modoDelCarril, pidePlan, estadoDelPlan, frenoDeEdicion, archivosDelPlan, medirReglas,
  pideRevision, reviewPath, estadoDeLaRevision, planParaRevisar, COMANDO_REVISAR,
  loQueNoCorre, lineasDeLoQueNoCorre, partesDelCuadro, aprobar,
};
