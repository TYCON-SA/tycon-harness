'use strict';
/**
 * review-rounds — el tope de vueltas de revisores de una historia y lo que pasa al llegar.
 *
 * Una vuelta es un número de iteración que llegó a lanzar revisores: la foto que el arnés toma al lanzar el último
 * (`marker.iterations[N]`). Al llegar al tope con algo abierto, un crítico de seguridad o de datos lo decide una persona
 * (una vuelta extra con la firma del dueño, o eximirlo); lo demás queda como deuda visible y el recorrido sigue. La
 * vuelta extra no es trámite ni se delega.
 *
 *   · `tope({ repo, env, home, stateDir })`: `{ value, source, problems }`. `review.max_rounds` del repo
 *     (`.tycon/advisors.yaml`, lo commiteado: bajar el tope afloja y aflojar exige commit) › el modo de trabajo de la
 *     corrida › la organización (`review.max_rounds` de team-repos.json, que se edita en el sitio) › 3. Un valor fuera de
 *     1 a 6 no se usa y lo dice. `topeSinMaquina({ …, paso: 'plan-review' })` da el mismo orden para la revisión del
 *     plan. No hay ajuste por máquina.
 *   · `clase(regla, { prefijos })`: 'seguridad' | 'datos' | null.
 *   · `abiertos(hallazgos, opts)`: los hallazgos abiertos o diferidos, con `bloquea` en los críticos de esas clases.
 *   · `vueltas(marker)`: cuántas vueltas lanzaron revisores, por sus fotos. Con ésta se decide el tope.
 *   · `vueltasMedidas(marker, { stateDir, sid, hasta })`: la misma cuenta para mostrar, o null («no medido») si a una vuelta
 *     lanzada le falta la foto. No se usa para decidir: un null sumaría como 0.
 *   · `extras({ stateDir, story, sesiones, desde })`: las vueltas extra que autorizó una persona (`extra-round` en gates.log).
 *   · `deLaCorrida(marker, sid)`: `{ sesiones, desde }`, lo que separa los renglones de una corrida de los de otra corrida
 *     de la misma historia. Lo lleva todo el que lee el registro de las vueltas.
 *   · `linea(...)`: «N vueltas de revisores (tope M); quedó abierto: …», la del cierre.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const FABRICA = 3;
const MINIMO = 1;
const MAXIMO = 6;
// lo que frena al tope sin la decisión de una persona (aprobado por la coordinadora, por delegación del dueño)
const PREFIJOS_FABRICA = Object.freeze({
  seguridad: Object.freeze(['SEC', 'TENANT', 'AUTH', 'NEXTSEC', 'SIGNALR-C']),
  datos: Object.freeze(['MIGRATION', 'DRIZZLE']),
});

const entero = (v) => {
  const n = typeof v === 'number' ? v : (/^\s*\d+\s*$/.test(String(v ?? '')) ? Number(String(v).trim()) : NaN);
  return Number.isInteger(n) ? n : null;
};
const enRango = (n) => n !== null && n >= MINIMO && n <= MAXIMO;

/** `review.max_rounds` de un texto de `.tycon/advisors.yaml` (el bloque `review:` de primer nivel), o undefined. */
function delYaml(txt) {
  if (!txt) return undefined;
  let enBloque = false;
  for (const linea of String(txt).split(/\r?\n/)) {
    if (/^\s*#/.test(linea) || !linea.trim()) continue;
    const sangria = linea.length - linea.trimStart().length;
    if (sangria === 0) { enBloque = /^review\s*:\s*(#.*)?$/.test(linea.trim()); continue; }
    if (!enBloque) continue;
    const m = linea.trim().match(/^max_rounds\s*:\s*([^#]*?)\s*(#.*)?$/);
    if (m) return m[1].replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

/** La sección `review` de la organización (team-repos.json del árbol del arnés), o null, con sus problemas. */
function deLaOrganizacion({ env = process.env, home = os.homedir() } = {}) {
  const problems = [];
  try {
    const tree = require('./harness-path.js').rutaArnesHook({ env, home }).dir;
    const file = tree ? path.join(tree, 'team-repos.json') : null;
    const reader = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'team-repos.js');
    if (!file || !fs.existsSync(file) || !fs.existsSync(reader)) return { review: null, problems };
    const r = require(reader).parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    const sec = r.sectionProblems && r.sectionProblems.review;
    if (!r.ok) problems.push(`${file}: no se pudo usar (${r.problems.map((p) => `${p.path || '(archivo)'}: ${p.message}`).join('; ').slice(0, 200)})`);
    else if (sec && sec.length) {
      // una clave mala cae sola: las demás de la sección siguen (cada lector valida la suya)
      problems.push(...sec.map((p) => `${p.path}: ${p.message}; esa clave no se usa`));
      let crudo = null;
      try { crudo = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (_) { crudo = null; }
      // la clave es el primer tramo de la ruta: un elemento malo de una lista (review.blocking_prefixes.1) tira la lista
      const malas = new Set(sec.map((p) => String(p.path).replace(/^review\./, '').split('.')[0]));
      if (crudo && crudo.review && typeof crudo.review === 'object' && !Array.isArray(crudo.review)) {
        const review = {};
        for (const [k, v] of Object.entries(crudo.review)) if (!malas.has(k)) review[k] = v;
        return { review, problems };
      }
    } else if (r.data && r.data.review && typeof r.data.review === 'object') return { review: r.data.review, problems };
  } catch (e) {
    problems.push(`no pude leer la configuración de la organización (${e && e.message ? e.message : e})`);
  }
  return { review: null, problems };
}

function tope({ repo, env = process.env, home = os.homedir(), stateDir, marker = null } = {}) {
  const r = topeSinMaquina({ repo, env, home, marker });
  const viejo = ajusteViejoDeLaMaquina({ home, stateDir });
  return viejo ? { ...r, problems: [viejo, ...r.problems] } : r;
}
// El ajuste por máquina ya no existe: el tope lo fijan la organización (en el sitio) y el repo (por commit). Si el archivo
// viejo sigue en la carpeta de estado, se ignora y se dice una vez por máquina (un renglón en gates.log lo recuerda).
const ARCHIVO_MAQUINA = 'review-max-rounds.json';
function ajusteViejoDeLaMaquina({ home, stateDir }) {
  const dir = stateDir || require('./state-dir.js').stateDir(home);
  if (!fs.existsSync(path.join(dir, ARCHIVO_MAQUINA))) return null;
  const log = path.join(dir, 'gates.log');
  let dicho = false;
  try { dicho = fs.readFileSync(log, 'utf8').includes('"name":"review-cap-machine-ignored"'); } catch (_) { dicho = false; }
  if (dicho) return null;
  try { fs.appendFileSync(log, `${JSON.stringify({ ts: new Date().toISOString(), name: 'review-cap-machine-ignored', status: 'ok', file: ARCHIVO_MAQUINA })}\n`); } catch (_) { /* se vuelve a decir */ }
  return `${path.join(dir, ARCHIVO_MAQUINA)}: el ajuste del tope por máquina ya no existe y se ignora; el tope lo fijan la organización (review.max_rounds en el sitio) y el repo (.tycon/advisors.yaml). Podés borrar el archivo`;
}
/**
 * El tope de `paso` ('reviewers' o 'plan-review'): el repo › el modo de trabajo de la corrida (`marker.workMode`,
 * lib/run-mode.js) › la organización › 3. Lo que el dev puso en su repo, commiteado, le gana al modo; la organización
 * no, porque su valor ya lo llevan los modos (lo pasa el programa que convierte a modos). Con modo y sin ajuste del
 * repo, el del modo; sin modo, el de la organización.
 */
function topeSinMaquina({ repo, env, home, marker = null, paso = 'reviewers' }) {
  const problems = [];
  if (repo) {
    let txt = null;
    try {
      const cs = require('./config-source.js');
      txt = cs.leerCommiteado(repo);
    } catch (e) { problems.push(`no pude leer .tycon/advisors.yaml commiteado (${e && e.message ? e.message : e}): no sé si el repo ajusta el tope`); }
    const v = delYaml(txt);
    if (v !== undefined) {
      const n = entero(v);
      if (enRango(n)) return { value: n, source: 'repo', problems };
      problems.push(`review.max_rounds de .tycon/advisors.yaml: tiene que ser un entero de ${MINIMO} a ${MAXIMO} (es ${JSON.stringify(v)}); no se usa`);
    }
  }
  const delModo = require('./run-mode.js').capOf(marker, paso);
  if (delModo) return { ...delModo, problems };
  const org = deLaOrganizacion({ env, home });
  problems.push(...org.problems);
  if (org.review && org.review.max_rounds !== undefined) {
    const n = entero(org.review.max_rounds);
    if (enRango(n)) return { value: n, source: 'organizacion', problems };
    problems.push(`review.max_rounds de la organización: tiene que ser un entero de ${MINIMO} a ${MAXIMO} (es ${JSON.stringify(org.review.max_rounds)}); no se usa`);
  }
  return { value: FABRICA, source: 'fabrica', problems };
}

/** Los prefijos que frenan: los de fábrica más los que suma la organización (`review.blocking_prefixes`, a seguridad). */
function prefijos(opts = {}) {
  const org = opts.review !== undefined ? { review: opts.review, problems: [] } : deLaOrganizacion(opts);
  const extra = org.review && Array.isArray(org.review.blocking_prefixes)
    ? org.review.blocking_prefixes.map((p) => String(p).trim().toUpperCase()).filter(Boolean) : [];
  // si no se pudo leer la configuración de la organización, frenan sólo los de fábrica, y se dice
  return { seguridad: [...PREFIJOS_FABRICA.seguridad, ...extra], datos: [...PREFIJOS_FABRICA.datos], problems: org.problems || [] };
}

const reglaDe = (f) => String((f && (f.rule_id || f.ruleId || f.rule)) || '').trim().toUpperCase();
const coincide = (regla, p) => (/-[CW]$/.test(p) ? regla.startsWith(p) : regla === p || regla.startsWith(`${p}-`));

function clase(regla, { prefijos: pre } = {}) {
  const r = String(regla || '').trim().toUpperCase();
  const lista = pre || prefijos();
  if (lista.seguridad.some((p) => coincide(r, p))) return 'seguridad';
  if (lista.datos.some((p) => coincide(r, p))) return 'datos';
  return null;
}

const ABIERTO = new Set(['open', 'deferred']);

/** Los hallazgos abiertos o diferidos; `bloquea` en un crítico de seguridad o de datos (venga del revisor o del pase adversarial) y en un crítico preexistente. */
function abiertos(hallazgos, opts = {}) {
  const pre = opts.prefijos || prefijos(opts);
  return (hallazgos || [])
    .filter((f) => f && ABIERTO.has(String(f.disposition || 'open').trim().toLowerCase()))
    .map((f) => {
      const regla = reglaDe(f);
      const cl = clase(regla, { prefijos: pre });
      const critico = String(f.severity || '').trim().toUpperCase() === 'CRITICAL';
      // un crítico que el revisor marcó preexistente va a seguimiento sin otra vuelta, pero lo decide una persona al cerrar
      const preexistente = f.deuda === 'preexistente';
      return { regla: regla || '(sin regla)', file: f.file || '', severidad: critico ? 'CRITICAL' : 'WARNING', clase: cl, bloquea: critico && (!!cl || preexistente),
        deuda: f.deuda || null, resumen: String(f.reason || f.summary || '').replace(/\s+/g, ' ').slice(0, 120) };
    });
}

/** Los hallazgos de `findings.json` de la corrida: `{ lista, existe, error? }`. */
function hallazgosDe(runDir) {
  if (!runDir) return { lista: [], existe: false };
  try {
    const data = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'));
    const lista = Array.isArray(data) ? data : (data && Array.isArray(data.findings) ? data.findings : null);
    return lista ? { lista, existe: true } : { lista: [], existe: true, error: 'findings.json no es una lista de hallazgos' };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { lista: [], existe: false };
    return { lista: [], existe: true, error: `findings.json no se lee (${e.message || e})` };
  }
}

/** Cuántas vueltas lanzaron revisores: las fotos del marcador (una por iteración, la toma el arnés). */
function vueltas(marker) {
  return Object.keys((marker && marker.iterations) || {}).filter((k) => Number.isInteger(Number(k)) && Number(k) >= 1).length;
}
/**
 * La cuenta de `vueltas` para mostrar. null si una vuelta de esta corrida no tiene su foto y todos sus revisores se
 * lanzaron (la foto sigue tomándose, se rechazó o se cayó), o si no se puede saber: no medido no es 0. Una vuelta pedida y
 * sin lanzar entera no es una vuelta sin foto. Que se lanzó entera lo dice el renglón `auto-snapshot` que deja el gancho
 * al completarla: vale también si la vuelta no guardó su foto al lanzarla, o si se volvió a pedir con el código cambiado
 * y sus sellos son otros. Si el gancho no llegó a dejarlo, lo dice el registro de lanzamientos. `hasta`: la hora del
 * cierre, para una corrida ya archivada (lo que la misma sesión lanzó después es de otra).
 */
function vueltasMedidas(marker, { stateDir = require('./state-dir.js').stateDir(os.homedir()), sid = (marker && marker.sessionId) || '', hasta = null } = {}) {
  if (!marker) return vueltas(marker);
  const story = String(marker.storyId || null);
  const alLanzar = marker.fotosAlLanzar || {};
  try {
    const reg = require('./advisor-round.js').lineasDeLaEjecucion({ marker, sid: String(sid).replace(/[/\\]/g, '_'), dir: path.join(stateDir, 'advisor-runs') });
    if (reg.problemas.length) return null;
    const desde = Date.parse(marker.startedAt);
    const fin = Date.parse(hasta);
    const completadas = reg.lineas.filter((d) => d.event === 'auto-snapshot' && Number.isInteger(d.iter) && String(d.story) === story
      && !(Date.parse(d.ts) < desde) && !(Date.parse(d.ts) > fin)).map((d) => d.iter);
    if (completadas.some((n) => !lanzada(marker, n))) return null;
    const { vueltaSelladaDelMarcador } = require('./frozen-tree.js');
    const pedidas = Object.keys(alLanzar).filter((n) => !lanzada(marker, n) && String(alLanzar[n] && alLanzar[n].story) === story);
    if (pedidas.some((n) => !vueltaSelladaDelMarcador(stateDir, marker, sid, `rev-iter${n}`) || rondaVistaEntera({ stateDir, sid, marker, n: Number(n) }))) return null;
  } catch (_) { return null; }
  return vueltas(marker);
}
/** ¿La vuelta N llegó a lanzar revisores? */
function lanzada(marker, n) { return !!(marker && marker.iterations && marker.iterations[n]); }

/**
 * Lo que identifica a la corrida en el registro: las sesiones por las que pasó (la de ahora, y las de antes si la adoptó
 * o la relanzaron con otro id) y la hora en que arrancó. Dos tandas de una historia corren a la vez con el mismo número
 * de vuelta, así que la historia y la vuelta no alcanzan.
 */
function deLaCorrida(marker, sid) {
  // «sin sesión» es el mismo nombre para todas las que no tienen una: no separa una corrida de otra (esDeLaCorrida)
  const sesiones = require('./advisor-round.js').sesionesDeLaEjecucion(marker, sid).filter((s) => s !== '_nosession');
  return { sesiones, desde: (marker && marker.startedAt) || null };
}

/**
 * Los renglones con uno de esos `nombres`, de esta historia, en orden: los de gates.log y, si se pide una firma, las del
 * registro común en su lugar entre ellos. La firma de una vuelta extra dice de qué sesión es: perderla le quitaría la
 * vuelta a esa sesión, y la próxima le saldría sin firma; por eso va con `cualquiera` (signature-log.js `firmas`) y, con
 * el común ilegible, quedan las que gates.log tenga de antes. Sin el registro, ninguno.
 */
function renglonesDe({ stateDir, story, nombres }) {
  const log = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-log.js'));
  const filtro = (texto) => nombres.some((n) => texto.includes(n));
  const deGates = () => log.leerConPosicion(path.join(stateDir, 'gates.log'), filtro).map((x) => x.renglon);
  let todos;
  try {
    todos = nombres.some((n) => /-signed$/.test(n)) ? log.bitacoraConSucesos(stateDir, { tipos: ['signature'], cualquiera: true, filtro }).renglones : deGates();
  } catch (_) { try { todos = deGates(); } catch (_e) { return []; } }
  return todos.filter((g) => g && nombres.includes(g.name) && String(g.story) === String(story));
}

/**
 * ¿El renglón es de la corrida? Por la sesión para la que se anotó (`destino`) y por su hora: la misma sesión pudo correr
 * antes otra corrida de la misma historia, y lo que se le autorizó en ésa no es de ésta. Con la hora de arranque, uno
 * con `destino` vale si es de una de sus sesiones y de después de que arrancó (adoptar o restaurar la conserva); sin
 * ella, por la sesión sola. Uno sin `destino`, de antes de que se anotara, vale para toda corrida que ya estaba abierta a
 * su hora: no se sabe de cuál es, y una corrida viva no pierde lo que ya tenía autorizado. Uno anotado «sin sesión»
 * tampoco dice de qué corrida es (es el mismo nombre para todas las que no tienen sesión) y vale igual, por su hora. Sin
 * la hora de arranque o la del renglón, no vale: no se sabe si es de esta corrida. Sin `sesiones` ni `desde` no hay
 * corrida que acote, y vale el de cualquiera.
 */
function esDeLaCorrida(g, { sesiones = null, desde = null } = {}) {
  if (!sesiones && !desde) return true;
  const destino = g.destino && g.destino !== '_nosession' ? g.destino : null;
  const t = Date.parse(g.ts);
  const d = Date.parse(desde);
  if (destino) return !!sesiones && sesiones.includes(destino) && (!desde || (Number.isFinite(t) && Number.isFinite(d) && t >= d));
  return Number.isFinite(t) && Number.isFinite(d) && t >= d;
}

/**
 * Las vueltas extra autorizadas para esta corrida: `[{ iter, quien, via, destino, ts }]`. Una firmada antes de que el
 * renglón llevara `destino` lo toma del de su firma (`extra-round-signed`), que se escribe justo antes.
 */
function extras({ stateDir, story, sesiones = null, desde = null }) {
  const out = [];
  const firmada = new Map();
  for (const g of renglonesDe({ stateDir, story, nombres: ['extra-round', 'extra-round-signed'] })) {
    if (!Number.isInteger(g.iter)) continue;
    if (g.name === 'extra-round-signed') { firmada.set(g.iter, g.destino); continue; }
    const destino = g.destino || (g.via !== 'primera-sin-firma' && firmada.get(g.iter)) || null;
    firmada.delete(g.iter);
    const suya = destino ? { ...g, destino } : g;
    if (esDeLaCorrida(suya, { sesiones, desde })) out.push(suya);
  }
  return out;
}

/**
 * ¿La próxima vuelta extra sería la primera de la ejecución? Sin renglón `extra-round` de esta corrida desde `desde` (la
 * hora en que arrancó; sin ella, ninguno de sus sesiones): la primera sale sin firma, desde la segunda la firma
 * el dueño (T-1026). Un registro que no se lee no es «ninguna»: en duda, con firma.
 */
function primeraExtraDeLaCorrida({ stateDir, story, sesiones = null, desde = null }) {
  try { fs.accessSync(path.join(stateDir, 'gates.log')); } catch (e) { if (e.code !== 'ENOENT') return false; }
  const corte = desde ? Date.parse(desde) : NaN;
  // sin la hora de arranque no se puede separar lo de esta corrida: cuenta cualquiera de la historia
  if (Number.isNaN(corte)) return !extras({ stateDir, story }).length;
  return !extras({ stateDir, story, sesiones, desde }).some((g) => Number.isNaN(corte) || !g.ts || !(Date.parse(g.ts) < corte));
}

/**
 * Las vueltas de main de esta corrida (`main-merge-round` en gates.log): las que sólo revisaron lo que trajo una mezcla
 * limpia de main en archivos de la rama. No cuentan para el tope: `[n, …]`, sin repetidos. Con `desde` (la hora en que
 * arrancó la corrida), sólo las de esa corrida: una de una corrida anterior de la misma historia no cuenta.
 */
function vueltasDeMain({ stateDir, story, sesiones = null, desde = null }) {
  const corte = desde ? Date.parse(desde) : NaN;
  const out = new Set();
  for (const g of renglonesDe({ stateDir, story, nombres: ['main-merge-round'] })) {
    if (g.status !== 'ok' || !Number.isInteger(g.iter) || !esDeLaCorrida(g, { sesiones, desde })) continue;
    if (Number.isFinite(corte) && !(Date.parse(g.ts) >= corte)) continue;
    out.add(g.iter);
  }
  return [...out].sort((a, b) => a - b);
}

const { fotoDeLaVuelta, rondaVistaEntera } = require('./round-seen.js');

/**
 * El último aviso del tope que el arnés le mostró a esta corrida para esa vuelta (`review-cap-shown`), o null. El tope
 * sin nada abierto (status `ok`) no mostró nada que decidir: no cuenta como aviso para una vuelta extra.
 */
function avisoDelTope({ stateDir, story, iter, sesiones = null, desde = null }) {
  return renglonesDe({ stateDir, story, nombres: ['review-cap-shown'] })
    .filter((g) => g.status !== 'ok' && g.iter === iter && esDeLaCorrida(g, { sesiones, desde })).pop() || null;
}

// el sí a otra vuelta: nombra la vuelta («otra vuelta», «una vuelta más», «vuelta extra», «tercera vuelta», «3ra vuelta»)
// sin negarla ni preguntar
const ORDINAL = String.raw`(?:segunda|tercera|cuarta|quinta|sexta|s[eé]ptima|octava|\d+\s*(?:ra|da|ta|na|ma|va|a|ª|°|º))`;
const RE_VUELTA = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:otra\s+vuelta|una\s+vuelta\s+m[aá]s|vuelta\s+(?:extra|m[aá]s|adicional)|${ORDINAL}\s+vuelta)(?![\p{L}\p{N}])`, 'iu');
const RE_NO_VUELTA = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:no|ni|nunca|sin)\s+(?:(?:quiero|hagas|hace\s+falta|va|vamos\s+a\s+hacer)\s+)?(?:(?:otra|una|la|m[aá]s)\s+)?(?:${ORDINAL}\s+)?vuelta`, 'iu');
/** ¿El mensaje autoriza otra vuelta, sin negarla ni preguntar? `(texto) => null | motivo`. */
function juezDeLaVuelta() {
  const f = (texto) => {
    const t = String(texto || '');
    if (RE_NO_VUELTA.test(t)) return 'el mensaje dice que no a otra vuelta';
    if (/[¿?]/.test(t)) return 'el mensaje pregunta: una pregunta no es un ok';
    if (!RE_VUELTA.test(t)) return 'el mensaje no autoriza otra vuelta: tiene que decirlo, por ejemplo «dale, una vuelta más»';
    return null;
  };
  f.retracta = (texto) => RE_NO_VUELTA.test(String(texto || ''));
  return f;
}

function resumen(lista) {
  return lista.map((a) => `${a.regla}${a.file ? ` en ${a.file}` : ''}${a.deuda === 'preexistente' ? ' (preexistente)' : ''}${a.resumen ? ` — ${a.resumen}` : ''}`);
}

/** La línea del cierre. Con `n` null, las vueltas no se midieron. Con `noMirado` (no se pudieron leer los hallazgos) no dice «nada»: dice que no se pudo mirar. */
function linea({ n, max, abiertos: ab, noMirado }) {
  const cuantas = n === null ? `Vueltas de revisores: no medido, falta la foto de una (tope ${max})` : `${n} ${n === 1 ? 'vuelta' : 'vueltas'} de revisores (tope ${max})`;
  if (noMirado) return `${cuantas}; lo abierto no lo pude mirar: ${noMirado}.`;
  const lista = ab || [];
  const bloq = lista.filter((a) => a.bloquea);
  const deuda = lista.filter((a) => !a.bloquea);
  const partes = [];
  if (bloq.length) partes.push(`${bloq.length} crítico(s) de seguridad, de datos o preexistente(s) sin decidir (${bloq.map((a) => a.regla).join(', ')})`);
  if (deuda.length) partes.push(`${deuda.length} como deuda (${deuda.map((a) => a.regla).join(', ')})`);
  return `${cuantas}; quedó abierto: ${partes.length ? partes.join('; ') : 'nada'}.`;
}

module.exports = { FABRICA, MINIMO, MAXIMO, PREFIJOS_FABRICA, delYaml, tope, topeSinMaquina, prefijos, clase, abiertos, hallazgosDe, vueltas, vueltasMedidas, lanzada, deLaCorrida, extras, primeraExtraDeLaCorrida, vueltasDeMain, fotoDeLaVuelta, rondaVistaEntera, avisoDelTope, juezDeLaVuelta, resumen, linea };
