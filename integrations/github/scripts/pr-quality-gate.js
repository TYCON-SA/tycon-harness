#!/usr/bin/env node
'use strict';
/**
 * pr-quality-gate.js — si el análisis de un pedido encontró hallazgos de calidad nuevos, o no los midió, el pedido no
 * entra. Casos: scripts/tests/pr-quality-gate.test.js
 *
 * POR QUÉ EXISTE: un hallazgo de calidad de CodeQL no es una alerta: el control del análisis sale en verde con él y la
 * regla de la rama no lo mira. El paso que lo busca en un pedido (scripts/ci/new-quality-findings.js) deja una anotación
 * de aviso y tampoco da rojo. El aviso de pedidos la lee, pero nada obliga a mirarlo antes de encolar: el pedido 2578
 * entró a main con un hallazgo que su análisis ya había anotado (T-862). Este guion lo vuelve un rojo del trabajo
 * `quality` de ci.yml, que el chequeo exigido (`public-ci`) pide en verde: vale desde cualquier máquina y desde la web.
 *
 * QUÉ MIRA: la ejecución del flujo `code-scanning` de la punta del pedido (mismo commit, misma rama, misma copia del
 * repo, y el mismo pedido contra la misma base, que dice el final de su título), la más nueva, y en ella el trabajo de JavaScript, el único que corre el paso de calidad. Se busca por su flujo y
 * no por su nombre: GitHub corre otro análisis con un trabajo que se llama igual y no anota nada.
 *
 * EN LA COLA (`merge_group`) mira el análisis del grupo, nunca el del pedido. GitHub le cambia la base a un pedido cuando
 * entra la rama de la que colgaba, no relanza nada, y el verde que trae es de la medición contra esa otra rama.
 *
 * CÓMO DECIDE:
 *   verde  el trabajo terminó bien, dejó escrito que midió con cuenta cero (TITULO_MEDIDA) y no hay hallazgos
 *   rojo   hay al menos un hallazgo; el paso dice que no pudo medir; el trabajo terminó en otra cosa que `success`;
 *          terminó bien y no dijo si midió; la cuenta no es cero y los avisos no están; no terminó a tiempo; o algo no se pudo leer
 * El silencio no es limpio. Mientras el análisis corre, espera (hasta ESPERA_MAX_MS) y vuelve a mirar. Una lectura que
 * falla se reintenta hasta ese mismo tope.
 *
 * CÓMO SEGUIR CON UN ROJO. Un hallazgo se arregla en su renglón y se empuja. Si no se midió, se vuelve a correr el
 * análisis y después este trabajo. Un hallazgo que no es tal se resuelve cambiando el renglón, o lo decide el dueño.
 *
 * USO (lo llama el workflow con el guion sacado de la BASE, nunca el del pedido): `node pr-quality-gate.js`
 *   Lee GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_API_URL y GH_TOKEN. Sale 0 en verde y 1 en todo lo demás. No corre
 *   nada del pedido, y lo que imprime va escapado: una ruta armada como una orden del corredor no sale como orden.
 */

const fs = require('fs');

const FLUJO = 'code-scanning.yml';
const RUTA_DEL_FLUJO = `.github/workflows/${FLUJO}`;
const TRABAJO = /^Analyze \(javascript/;
// los títulos que escribe scripts/ci/new-quality-findings.js; van escritos acá porque este guion corre suelto (la prueba T8
// los compara)
const TITULO_DE_CALIDAD = 'CodeQL calidad (';
const TITULO_MEDIDA = 'Calidad de CodeQL medida';
const TITULO_NO_MEDIDA = 'Calidad de CodeQL NO MEDIDA';
const SHA = /^[0-9a-f]{40}$/;
// cada mirada son dos lecturas, y el token de la CI tiene un tope por hora para todo el repo
const CADA_MS = 60 * 1000;
// menos que el tope del trabajo en ci.yml, para que el rojo diga por qué
const ESPERA_MAX_MS = 40 * 60 * 1000;
// las anotaciones pueden aparecer un momento después de que el trabajo termina
const MARGEN_MS = 2 * 60 * 1000;
const POR_PAGINA = 100;

/**
 * La ejecución del análisis de este pedido en esta punta: la más nueva de ese flujo, de esta rama y de esta copia del
 * repo, o null. Dos pedidos desde la misma rama comparten la punta, y cada análisis mide contra su base: se distinguen por
 * el final del título, que pone el flujo (`run-name`) después del título del pedido.
 */
function ejecucionDe(lista, { sha, rama, copia, evento, final }) {
  return lista
    .filter((r) => r && r.path === RUTA_DEL_FLUJO && r.event === evento && r.head_sha === sha && r.head_branch === rama
      && r.head_repository && r.head_repository.full_name === copia
      && (!final || (typeof r.display_title === 'string' && r.display_title.endsWith(final))))
    .sort((a, b) => b.run_number - a.run_number || b.id - a.id)[0] || null;
}

const enCola = (punta) => punta.evento === 'merge_group';
// en la cola el rojo deshace el grupo y borra su rama: repetir esa ejecución no sirve
const deNuevo = (punta) => (enCola(punta) ? 'Volvé a encolar el pedido' : 'Volvé a correr esa ejecución y después este trabajo');

/** Una mirada: `{ ok: true }`, `{ ok: false, porque }`, o `{ espera, corto }` si todavía no se puede decidir. */
async function mirar({ api, repository, punta }) {
  const runs = await api(`/repos/${repository}/actions/workflows/${FLUJO}/runs?head_sha=${punta.sha}&event=${punta.evento}&per_page=${POR_PAGINA}`);
  if (!runs || !Array.isArray(runs.workflow_runs)) throw new Error('GitHub contestó las ejecuciones del análisis sin forma');
  const run = ejecucionDe(runs.workflow_runs, punta);
  if (!run) return { espera: `no hay una ejecución del análisis para ${enCola(punta) ? 'este grupo de la cola' : 'la punta del pedido'}` };
  const jobs = await api(`/repos/${repository}/actions/runs/${Number(run.id)}/jobs?filter=latest&per_page=${POR_PAGINA}`);
  if (!jobs || !Array.isArray(jobs.jobs)) throw new Error('GitHub contestó los trabajos del análisis sin forma');
  const job = jobs.jobs.find((j) => j && TRABAJO.test(String(j.name)));
  const cual = `la ejecución ${Number(run.id)}`;
  if (!job) return { espera: `${cual} del análisis no tiene su trabajo de JavaScript` };
  if (job.status !== 'completed') return { espera: `el análisis de JavaScript no terminó (${cual})` };
  if (job.conclusion !== 'success') {
    return { ok: false, porque: `la calidad del pedido no se midió: el análisis de JavaScript terminó en ${job.conclusion || 'nada'} (${cual}). ${deNuevo(punta)}` };
  }
  const notas = await api(`/repos/${repository}/check-runs/${Number(job.id)}/annotations?per_page=${POR_PAGINA}`);
  if (!Array.isArray(notas)) throw new Error('GitHub contestó las anotaciones del análisis sin forma');
  const con = (prueba) => notas.filter((n) => n && prueba(String(n.title || '')));
  const nuevos = con((t) => t.startsWith(TITULO_DE_CALIDAD));
  if (nuevos.length) {
    const lista = nuevos.slice(0, 5).map((n) => `${String(n.title).slice(TITULO_DE_CALIDAD.length).replace(/\)$/, '')} en ${n.path}:${n.start_line}`);
    return { ok: false, porque: `${nuevos.length} hallazgo(s) de calidad nuevo(s) en los renglones del pedido: ${lista.join('; ')}. Arreglalo en su renglón y empujá${enCola(punta) ? ', y volvé a encolar el pedido' : ''}` };
  }
  if (con((t) => t === TITULO_NO_MEDIDA).length) return { ok: false, porque: `la calidad del pedido no se midió: lo dice el propio análisis (${cual}). ${deNuevo(punta)}` };
  // una página llena puede dejar afuera la que importa
  if (notas.length >= POR_PAGINA) return { ok: false, porque: `el análisis tiene ${POR_PAGINA} anotaciones o más y se leyó una página: no sé si hay hallazgos` };
  const medida = con((t) => t === TITULO_MEDIDA);
  if (!medida.length) return { corto: true, espera: `el análisis terminó y no dice si midió la calidad (${cual})` };
  // los avisos pueden no llegar (GitHub guarda unos pocos por paso): la cuenta del análisis manda sobre lo que se ve
  if (!medida.every((n) => /^0 hallazgo/.test(String(n.message || '')))) return { ok: false, porque: `la cuenta del análisis no es cero y sus avisos no están (${cual}): mirá el resumen de esa ejecución, arreglá el renglón y empujá${enCola(punta) ? ', y volvé a encolar el pedido' : ''}` };
  return { ok: true };
}

/** Lo que identifica el análisis de este evento: `{ sha, rama, copia, evento, final }`, o null si el evento no lo trae. */
function puntaDe(event, repository) {
  if (!event || !repository) return null;
  const g = event.merge_group;
  if (g) {
    const rama = String(g.head_ref || '').replace(/^refs\/heads\//, '');
    return SHA.test(String(g.head_sha || '')) && rama ? { sha: g.head_sha, rama, copia: repository, evento: 'merge_group', final: null } : null;
  }
  const pr = event.pull_request;
  const head = pr && pr.head;
  if (!head || !SHA.test(String(head.sha || '')) || !head.ref || !head.repo || !head.repo.full_name) return null;
  if (!Number.isInteger(pr.number) || !pr.base || !pr.base.ref) return null;
  return { sha: head.sha, rama: head.ref, copia: head.repo.full_name, evento: 'pull_request', final: ` · pedido ${pr.number} → ${pr.base.ref}` };
}

/** Mira hasta decidir o hasta el tope. `{ ok, porque }`. */
async function decidir({ event, repository, api, ahora = Date.now, dormir = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const punta = puntaDe(event, repository);
  if (!punta) return { ok: false, porque: 'el evento no trae la punta del pedido ni la del grupo de la cola' };
  const desde = ahora();
  let calladoDesde = null;
  for (;;) {
    let v;
    try { v = await mirar({ api, repository, punta }); } catch (e) { v = { espera: `no pude leer el análisis: ${String((e && e.message) || e).split('\n')[0]}` }; }
    if (typeof v.ok === 'boolean') return v;
    if (!v.corto) calladoDesde = null;
    else if (calladoDesde === null) calladoDesde = ahora();
    if (calladoDesde !== null && ahora() - calladoDesde >= MARGEN_MS) return { ok: false, porque: `${v.espera}. ${deNuevo(punta)}` };
    if (ahora() - desde >= ESPERA_MAX_MS) return { ok: false, porque: `${v.espera}, después de esperar ${Math.round(ESPERA_MAX_MS / 60000)} minutos. ${enCola(punta) ? deNuevo(punta) : 'Cuando termine, volvé a correr este trabajo'}` };
    await dormir(CADA_MS);
  }
}

function apiDeGitHub(base, token) {
  return async (ruta) => {
    const r = await fetch(`${base}${ruta}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error(`la API contestó ${r.status} en ${ruta.split('?')[0]}`);
    return r.json();
  };
}

// el corredor lee órdenes en la salida: los saltos de línea y `%` van escapados
const dato = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const rojo = (porque) => { console.log(`::error title=Calidad del pedido::${dato(porque)}`); return 1; };

async function main() {
  const { GH_TOKEN: token, GITHUB_API_URL: url, GITHUB_REPOSITORY: repository, GITHUB_EVENT_PATH: archivo } = process.env;
  if (!token || !url) return rojo('no pude mirar la calidad del pedido: falta el token o la dirección de la API');
  let event;
  try { event = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (_e) { return rojo('no pude mirar la calidad del pedido: el evento no se lee'); }
  const r = await decidir({ event, repository, api: apiDeGitHub(url, token) });
  if (!r.ok) return rojo(r.porque);
  console.log('el análisis midió la calidad del pedido y no encontró hallazgos nuevos');
  return 0;
}

if (require.main === module) main().then((c) => { process.exitCode = c; }, (e) => { process.exitCode = rojo(`no pude mirar la calidad del pedido: ${(e && e.message) || e}`); });

module.exports = { decidir, TITULO_DE_CALIDAD, TITULO_MEDIDA, TITULO_NO_MEDIDA, ESPERA_MAX_MS, MARGEN_MS, CADA_MS };
