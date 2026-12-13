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
 *     (`.tycon/advisors.yaml`, lo commiteado: bajar el tope afloja y aflojar exige commit) › la organización
 *     (`review.max_rounds` de team-repos.json, que se edita en el sitio) › 3. Un valor fuera de 1 a 6 no se usa y lo dice.
 *     Vale para la revisión del plan y para la del código. No hay ajuste por máquina.
 *   · `clase(regla, { prefijos })`: 'seguridad' | 'datos' | null.
 *   · `abiertos(hallazgos, opts)`: los hallazgos abiertos o diferidos, con `bloquea` en los críticos de esas clases.
 *   · `vueltas(marker)`: cuántas vueltas lanzaron revisores.
 *   · `extras({ stateDir, story })`: las vueltas extra que autorizó una persona (`extra-round` en gates.log).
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
 * El tope: el del modo de trabajo de la corrida (`marker.workMode`, lib/run-mode.js), que es la única fuente cuando
 * está; si no, el repo › la organización › 3.
 */
function topeSinMaquina({ repo, env, home, marker = null }) {
  const delModo = require('./run-mode.js').capOf(marker, 'reviewers');
  if (delModo) return { ...delModo, problems: [] };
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
/** ¿La vuelta N llegó a lanzar revisores? */
function lanzada(marker, n) { return !!(marker && marker.iterations && marker.iterations[n]); }

/** Las vueltas extra que autorizó una persona para esta historia: `[{ iter, quien, cita, ts }]`. */
function extras({ stateDir, story }) {
  let txt = '';
  try { txt = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'); } catch (_) { return []; }
  const out = [];
  for (const l of txt.split('\n')) {
    if (!l.trim()) continue;
    let g; try { g = JSON.parse(l); } catch (_) { continue; }
    if (g && g.name === 'extra-round' && String(g.story) === String(story) && Number.isInteger(g.iter)) out.push(g);
  }
  return out;
}

/**
 * ¿La próxima vuelta extra sería la primera de la ejecución? Sin renglón `extra-round` de esta historia desde `desde` (la
 * hora en que arrancó la corrida; sin ella, ninguno de la historia): la primera sale sin firma, desde la segunda la firma
 * el dueño (T-1026). Un registro que no se lee no es «ninguna»: en duda, con firma.
 */
function primeraExtraDeLaCorrida({ stateDir, story, desde = null }) {
  try { fs.accessSync(path.join(stateDir, 'gates.log')); } catch (e) { if (e.code !== 'ENOENT') return false; }
  const corte = desde ? Date.parse(desde) : NaN;
  return !extras({ stateDir, story }).some((g) => Number.isNaN(corte) || !g.ts || !(Date.parse(g.ts) < corte));
}

/**
 * Las vueltas de main de esta historia (`main-merge-round` en gates.log): las que sólo revisaron lo que trajo una mezcla
 * limpia de main en archivos de la rama. No cuentan para el tope: `[n, …]`, sin repetidos. Con `desde` (la hora en que
 * arrancó la corrida), sólo las de esa corrida: una de una corrida anterior de la misma historia no cuenta.
 */
function vueltasDeMain({ stateDir, story, desde = null }) {
  const corte = desde ? Date.parse(desde) : NaN;
  let txt = '';
  try { txt = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'); } catch (_) { return []; }
  const out = new Set();
  for (const l of txt.split('\n')) {
    if (!l.trim()) continue;
    let g; try { g = JSON.parse(l); } catch (_) { continue; }
    if (!(g && g.name === 'main-merge-round' && g.status === 'ok' && String(g.story) === String(story) && Number.isInteger(g.iter))) continue;
    if (Number.isFinite(corte) && !(Date.parse(g.ts) >= corte)) continue;
    out.add(g.iter);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * ¿La vuelta `n` la vieron entera sus revisores? Sí sólo si el marcador tiene su foto con los mismos sellos que la última
 * vuelta sellada con su etiqueta (`rev-iter<n>`), y el registro de lanzamientos de la sesión (`advisor-runs/<sid>.jsonl`)
 * muestra cada revisor esperado de esa vuelta lanzado después de ese sello (lo mismo que pide la vuelta sin código). La
 * foto es la de la vuelta (`iterations`, la que toma el gancho al lanzar el último revisor) o, si ésa no quedó, la que
 * pipeline.js toma al sellarla (`fotosAlLanzar`, de esta historia): lleva los mismos sellos, y lo que prueba que la
 * vieron entera es el registro de lanzamientos. Una foto tomada a mano sobre una vuelta pedida y no lanzada, o lanzada a
 * medias, no cuenta. Cualquier duda es no.
 */
function fotoDeLaVuelta(marker, n) {
  const it = marker && marker.iterations && marker.iterations[String(n)];
  if (it && it.sellos) return it;
  const al = marker && marker.fotosAlLanzar && marker.fotosAlLanzar[String(n)];
  return al && al.sellos && String(al.story) === String(marker.storyId || null) ? al : null;
}
function rondaVistaEntera({ stateDir, sid, marker, n }) {
  try {
    const foto = fotoDeLaVuelta(marker, n);
    const sellos = foto && foto.sellos;
    if (!sellos || typeof sellos !== 'object') return false;
    const ft = require('./frozen-tree.js');
    const v = ft.vueltas(stateDir, sid).filter((x) => x.tipo === 'revisores' && x.etiqueta === `rev-iter${n}`).pop();
    if (!v || !(v.repos || []).length || !v.repos.every((r) => sellos[r.repo] === r.tree)) return false;
    const selloMs = Date.parse(v.ts);
    if (!Number.isFinite(selloMs)) return false;
    const ls = require('./late-snapshot.js');
    const lineas = fs.readFileSync(path.join(stateDir, 'advisor-runs', `${String(sid).replace(/[/\\]/g, '_')}.jsonl`), 'utf8').split('\n');
    const vista = ls.vistaPorRevisor(lineas, n);
    if (!vista.medible) return false;
    const deLaVuelta = [...vista.esperados].filter((a) => ls.esRevisor(a));
    return deLaVuelta.length > 0 && deLaVuelta.every((a) => { const t = vista.lanzamientos.get(a); return Number.isFinite(t) && t >= selloMs; });
  } catch (_) { return false; }
}

/**
 * El último aviso del tope que el arnés le mostró para esa vuelta de esa historia (`review-cap-shown`), o null. El tope
 * sin nada abierto (status `ok`) no mostró nada que decidir: no cuenta como aviso para una vuelta extra.
 */
function avisoDelTope({ stateDir, story, iter }) {
  let txt = '';
  try { txt = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'); } catch (_) { return null; }
  let ultimo = null;
  for (const l of txt.split('\n')) {
    if (!l.trim()) continue;
    let g; try { g = JSON.parse(l); } catch (_) { continue; }
    if (g && g.name === 'review-cap-shown' && g.status !== 'ok' && String(g.story) === String(story) && g.iter === iter) ultimo = g;
  }
  return ultimo;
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

/** La línea del cierre. Con `noMirado` (no se pudieron leer los hallazgos) no dice «nada»: dice que no se pudo mirar. */
function linea({ n, max, abiertos: ab, noMirado }) {
  if (noMirado) return `${n} ${n === 1 ? 'vuelta' : 'vueltas'} de revisores (tope ${max}); lo abierto no lo pude mirar: ${noMirado}.`;
  const lista = ab || [];
  const bloq = lista.filter((a) => a.bloquea);
  const deuda = lista.filter((a) => !a.bloquea);
  const partes = [];
  if (bloq.length) partes.push(`${bloq.length} crítico(s) de seguridad, de datos o preexistente(s) sin decidir (${bloq.map((a) => a.regla).join(', ')})`);
  if (deuda.length) partes.push(`${deuda.length} como deuda (${deuda.map((a) => a.regla).join(', ')})`);
  return `${n} ${n === 1 ? 'vuelta' : 'vueltas'} de revisores (tope ${max}); quedó abierto: ${partes.length ? partes.join('; ') : 'nada'}.`;
}

module.exports = { FABRICA, MINIMO, MAXIMO, PREFIJOS_FABRICA, delYaml, tope, topeSinMaquina, prefijos, clase, abiertos, hallazgosDe, vueltas, lanzada, extras, primeraExtraDeLaCorrida, vueltasDeMain, fotoDeLaVuelta, rondaVistaEntera, avisoDelTope, juezDeLaVuelta, resumen, linea };
