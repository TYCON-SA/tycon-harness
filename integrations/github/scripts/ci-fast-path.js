#!/usr/bin/env node
'use strict';
/**
 * ci-fast-path.js — si una parte de la CI de un pedido puede heredar el verde de la ejecución de la punta anterior.
 * Casos: scripts/tests/ci-fast-path.test.js
 *
 * POR QUÉ EXISTE: un pedido que cambia un control sale rojo sólo porque le falta la firma del dueño. La firma llega en
 * un commit que agrega UN archivo de constancia, y ese commit volvía a correr la CI entera: las suites, el banco y los
 * escenarios de Windows, que no leen las constancias y ya habían salido verdes sobre el mismo código. Firmar antes no
 * sirve: si la CI encuentra algo y el código cambia, la firma vence. Acá cada parte que no lee las constancias pregunta
 * si puede quedarse con el verde que ya tenía. Las que las leen piden más (ENTERAS, abajo): `controls-bench-base` hereda,
 * porque una constancia sólo suma firmas y no puede ponerlo en rojo; `checks` no hereda, corre corto (sólo los pasos que
 * miran el rango y los commits, con la firma y el portón; scripts/ci/public-ci.sh, TYCON_PUBLIC_CI_SHORT).
 *
 * LA REGLA. Una parte hereda SÓLO si se cumple todo; cualquier otra cosa, o algo que no se pudo leer, es «corre entera»:
 *   1. el evento es un pedido (`pull_request`) con la acción `synchronize`, y su rama es de este repo: un pedido de un
 *      fork nunca hereda;
 *   2. la parte es heredable: `Node <n> · suites-<i>-of-<n>`, `Node <n> · controls-bench`,
 *      `Windows en cada pedido · <escenario>` o `Calidad del pedido` (HEREDABLES), o una de ENTERAS:
 *      `Node <n> · controls-bench-base` y `Node <n> · checks`;
 *   3. la punta anterior (`before` del evento) es ancestro de la nueva (`after`), entre las dos no hay merges, y lo que
 *      cambia entre las dos es EXACTAMENTE un archivo nuevo con el nombre de una constancia
 *      (`.github/control-changes/<64 hex>.json`), modo 100644, sin `\r`, de no más de MAX_BYTES, y un objeto JSON cuyo
 *      `hash` es el de su nombre;
 *   4. hay una ejecución de `ci.yml` de ESA punta anterior (mismo sha), del evento `pull_request`, de ESTE pedido: de la
 *      misma rama del mismo repo, y con el título terminado en `· pedido <n> → <base>` (el `run-name` del workflow; la
 *      API no dice de qué pedido es una ejecución), terminada, y no más vieja que MAX_AGE_H. Si hay varias, vale la
 *      última;
 *   5. en el último intento de esa ejecución, la parte con el mismo nombre que ésta salió `success`, y también cada otra
 *      parte heredable que tuvo: si algo heredable estaba rojo, la punta anterior no estaba «verde salvo la firma». Una
 *      parte es un trabajo o un paso con nombre de parte heredable: la calidad del pedido es el paso «Calidad del pedido»
 *      de `public-ci`, o un trabajo con ese nombre;
 *   6. para una parte de ENTERAS, además, esa ejecución salió entera en verde: su conclusión es `success` y cada uno de
 *      sus trabajos terminó en `success` o salteado (los que un pedido no corre), salvo la parte misma, que pide
 *      `success`: salteada no midió nada. Las de HEREDABLES no lo piden: heredan
 *      también con `checks` en rojo.
 * El verde que se hereda es el de la ejecución de esa punta anterior y de nadie más. La cola de merge corre todo siempre:
 * es la red de abajo.
 *
 * USO (lo llama el workflow con el guion sacado de la BASE, nunca el del pedido):
 *   node ci-fast-path.js --root <checkout> [--job "<nombre del trabajo>"]
 *   Sin --job, el nombre sale de TYCON_CI_JOB (así lo pasa el workflow: en Windows un argumento con «·» puede llegar
 *   cambiado; una variable, no). Lee además GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_API_URL y
 *   GH_TOKEN.
 * SALIDA: una línea `hereda <id de la ejecución>` y 0, o `corre entera: <por qué>` y 1. Un error inesperado: 2. Quien lo
 * llama hereda sólo con 0 y la palabra `hereda`. La línea nunca trae una ruta del pedido, y sin `:` ni `#` en el porqué:
 * lo que imprime un paso lo lee el corredor, y un nombre de archivo armado como una orden suya fijaría la salida.
 *
 * Los límites: el código que corre acá es git sobre el checkout (sin diff externo ni conversión de texto; el programa se
 * busca desde la carpeta de este guion, no desde la del pedido, donde en Windows un `git.exe` ganaría) y la API con el
 * token del paso. No corre nada del pedido.
 */

if (require.main === module) try { require('../../../scripts/lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const { execFileSync } = require('child_process');
const fs = require('fs');

const HEREDABLES = [
  /^Node \d+ · suites-\d+-of-\d+$/,
  /^Node \d+ · controls-bench$/,
  /^Windows en cada pedido · [a-z0-9-]+$/,
  /^Calidad del pedido$/,
];
// las partes que leen las constancias: heredan (`checks`, corre corto) sólo si la punta anterior salió entera en verde
const ENTERAS = [
  /^Node \d+ · controls-bench-base$/,
  /^Node \d+ · checks$/,
];
const CONSTANCIA = /^\.github\/control-changes\/[0-9a-f]{64}\.json$/;
const SHA = /^[0-9a-f]{40}$/;
const MAX_BYTES = 64 * 1024;
const MAX_AGE_H = 24;
const WORKFLOW = 'ci.yml';

const heredable = (job) => HEREDABLES.some((re) => re.test(job));
const entera = (job) => ENTERAS.some((re) => re.test(job));

/** El final del título de la ejecución de un pedido: lo arma el `run-name` de ci.yml igual. */
const tituloDelPedido = (numero, base) => `· pedido ${numero} → ${base}`;

function git(root, args) {
  return execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...args], { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
}

/** El porqué, sin lo que el corredor lee como una orden: ni `:`, ni `#`, ni saltos de línea u otros de control. */
const limpio = (texto) => String(texto).replace(/[\u0000-\u001f\u007f:#]/g, ' ').slice(0, 300);

/** 1 y 2: el evento y la parte. Devuelve el porqué de «corre entera», o null. */
function porElEvento({ eventName, event, repository, job }) {
  if (eventName !== 'pull_request') return `el evento es ${eventName || 'desconocido'}, no un pedido`;
  if (!event || event.action !== 'synchronize') return `la acción del pedido es ${(event && event.action) || 'desconocida'}, no synchronize`;
  const pr = event.pull_request;
  if (!pr || !pr.head || !pr.head.repo || pr.head.repo.full_name !== repository) return 'el pedido viene de otra copia del repo (un fork)';
  if (typeof pr.head.ref !== 'string' || !pr.head.ref) return 'el evento no trae la rama del pedido';
  if (!heredable(job) && !entera(job)) return `la parte «${job}» corre siempre`;
  if (!SHA.test(String(event.before || '')) || !SHA.test(String(event.after || ''))) return 'el evento no trae la punta anterior y la nueva';
  if (!Number.isInteger(pr.number) || !pr.base || !pr.base.ref) return 'el evento no trae el número del pedido o su base';
  return null;
}

/** 3: entre la punta anterior y la nueva, exactamente una constancia nueva y nada más. */
function porElCambio(root, before, after) {
  try {
    git(root, ['merge-base', '--is-ancestor', before, after]);
  } catch (_e) {
    return 'la punta anterior no es ancestro de la nueva (un empuje forzado, o no está en el checkout)';
  }
  if (git(root, ['rev-list', '--merges', `${before}..${after}`]).trim()) return 'entre las dos puntas hay un merge';
  const lineas = git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-status', '-z', before, after]).split('\0').filter(Boolean);
  if (lineas.length !== 2) return `entre las dos puntas cambia ${lineas.length / 2} archivo(s), no exactamente uno`;
  const [estado, ruta] = lineas;
  if (estado !== 'A') return `el archivo que cambia no es nuevo (${estado})`;
  if (!CONSTANCIA.test(ruta)) return 'el archivo nuevo no es una constancia';
  const arbol = git(root, ['ls-tree', '-z', after, '--', ruta]).split('\0').filter(Boolean);
  const m = arbol.length === 1 && /^(\d+) blob ([0-9a-f]{40})\t/.exec(arbol[0]);
  if (!m || m[1] !== '100644') return 'la constancia no es un archivo común (modo 100644)';
  const tam = Number(git(root, ['cat-file', '-s', m[2]]).trim());
  if (!(tam > 0 && tam <= MAX_BYTES)) return `la constancia mide ${tam} bytes (tope ${MAX_BYTES})`;
  const texto = git(root, ['cat-file', 'blob', m[2]]);
  if (texto.includes('\r')) return 'la constancia tiene retornos de carro';
  let dato;
  try {
    dato = JSON.parse(texto);
  } catch (_e) {
    return 'la constancia no es JSON válido';
  }
  if (!dato || typeof dato !== 'object' || Array.isArray(dato) || `.github/control-changes/${dato.hash}.json` !== ruta) {
    return 'la constancia no es un objeto con el hash de su nombre';
  }
  return null;
}

/**
 * Las partes de una ejecución: cada trabajo, y cada paso de un trabajo cuyo nombre es el de una parte heredable (la
 * calidad del pedido es un paso de `public-ci`; una ejecución que la tiene como trabajo propio vale igual). Un paso trae
 * su `status` y su `conclusion` como un trabajo.
 */
function partesDe(jobs) {
  const partes = [];
  for (const j of jobs) {
    if (!j) continue;
    partes.push(j);
    for (const s of Array.isArray(j.steps) ? j.steps : []) if (s && heredable(String(s.name))) partes.push(s);
  }
  return partes;
}

/** 4 y 5: la ejecución de la punta anterior, de este pedido, con lo heredable en verde. */
async function porLaEjecucion({ api, repository, before, numero, base, rama, job, ahora }) {
  const final = tituloDelPedido(numero, base);
  const runs = await api(`/repos/${repository}/actions/workflows/${WORKFLOW}/runs?head_sha=${before}&event=pull_request&per_page=100`);
  if (!runs || !Array.isArray(runs.workflow_runs)) return { porque: 'no pude leer las ejecuciones de la punta anterior' };
  const candidatas = runs.workflow_runs
    .filter((r) => r && r.head_sha === before && r.event === 'pull_request' && r.head_branch === rama
      && r.head_repository && r.head_repository.full_name === repository
      && typeof r.display_title === 'string' && r.display_title.endsWith(final))
    .sort((a, b) => b.run_number - a.run_number || b.id - a.id);
  if (!candidatas.length) return { porque: 'no hay una ejecución de este pedido para la punta anterior' };
  const run = candidatas[0];
  if (run.status !== 'completed') return { porque: `la última ejecución de la punta anterior (${run.id}) no terminó` };
  if (run.conclusion === 'cancelled') return { porque: `la última ejecución de la punta anterior (${run.id}) quedó cancelada` };
  const creada = Date.parse(run.created_at);
  if (!Number.isFinite(creada) || ahora - creada > MAX_AGE_H * 3600 * 1000 || creada > ahora + 5 * 60 * 1000) {
    return { porque: `la ejecución de la punta anterior (${run.id}) tiene más de ${MAX_AGE_H} h, o su fecha no se lee` };
  }
  const jobs = await api(`/repos/${repository}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  if (!jobs || !Array.isArray(jobs.jobs) || typeof jobs.total_count !== 'number' || jobs.total_count > jobs.jobs.length) {
    return { porque: `no pude leer todos los trabajos de la ejecución ${run.id}` };
  }
  const partes = partesDe(jobs.jobs);
  const propio = partes.filter((j) => j.name === job);
  if (propio.length !== 1) return { porque: `la ejecución ${run.id} no tiene un único trabajo «${job}»` };
  const rojos = partes.filter((j) => heredable(String(j.name)) && !(j.status === 'completed' && j.conclusion === 'success'));
  if (rojos.length) return { porque: `en la ejecución ${run.id} no salió verde: ${rojos.map((j) => j.name).join(', ')}` };
  if (entera(job)) {
    if (run.conclusion !== 'success') return { porque: `la ejecución ${run.id} no salió entera en verde (${run.conclusion || 'sin conclusión'})` };
    const otros = jobs.jobs.filter((j) => !j || j.status !== 'completed' || !['success', 'skipped'].includes(j.conclusion));
    if (otros.length) return { porque: `en la ejecución ${run.id} no salió verde: ${otros.map((j) => (j && j.name) || 'un trabajo sin nombre').join(', ')}` };
    // la parte misma corrió y salió verde: salteada no midió nada que se pueda heredar
    if (!(propio[0].status === 'completed' && propio[0].conclusion === 'success')) return { porque: `en la ejecución ${run.id} «${job}» no salió verde (${propio[0].conclusion || propio[0].status || 'sin conclusión'})` };
  }
  return { hereda: run.id };
}

async function decidir({ eventName, event, repository, job, root, api, ahora = Date.now() }) {
  const porque = porElEvento({ eventName, event, repository, job });
  if (porque) return { porque };
  let cambio;
  try {
    cambio = porElCambio(root, event.before, event.after);
  } catch (e) {
    return { porque: `no pude leer el cambio entre las dos puntas: ${String(e.message || e).split('\n')[0]}` };
  }
  if (cambio) return { porque: cambio };
  try {
    return await porLaEjecucion({ api, repository, before: event.before, numero: event.pull_request.number, base: event.pull_request.base.ref, rama: event.pull_request.head.ref, job, ahora });
  } catch (e) {
    return { porque: `no pude leer la ejecución anterior: ${String(e.message || e).split('\n')[0]}` };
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

async function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const job = arg('--job') || process.env.TYCON_CI_JOB;
  const root = arg('--root') || '.';
  if (!job) { console.log('corre entera: falta el nombre del trabajo (--job o TYCON_CI_JOB)'); return 2; }
  const token = process.env.GH_TOKEN;
  if (!token) { console.log('corre entera: el paso no tiene el token para leer la ejecución anterior'); return 1; }
  if (!process.env.GITHUB_API_URL) { console.log('corre entera: falta la dirección de la API (GITHUB_API_URL)'); return 1; }
  let event;
  try {
    event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  } catch (_e) {
    console.log('corre entera: no pude leer el evento');
    return 1;
  }
  const r = await decidir({
    eventName: process.env.GITHUB_EVENT_NAME, event, repository: process.env.GITHUB_REPOSITORY, job, root,
    api: apiDeGitHub(process.env.GITHUB_API_URL, token),
  });
  if (r.hereda) { console.log(`hereda ${Number(r.hereda)}`); return 0; }
  console.log(`corre entera: ${limpio(r.porque)}`);
  return 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.log(`corre entera: ${limpio(e && e.message || e)}`); process.exit(2); });
}

module.exports = { decidir, porElEvento, porElCambio, heredable, entera, tituloDelPedido, limpio, HEREDABLES, ENTERAS, CONSTANCIA, MAX_BYTES, MAX_AGE_H };
