'use strict';
// pr-fixes.js — lo que el cuidador de pedidos (scripts/tools/pr-keeper.js) arregla solo en GitHub, más los archivos de
// un pedido, que mira antes de arreglar:
//   change-request.update   trae la destino a la rama del pedido en el servidor (`update-branch`), sólo si la punta sigue
//                           siendo `expectedHead`: con otra punta, o con choque, GitHub contesta 422 y es `rechazado`
//   change-request.files    los archivos que cambia el pedido: `[ruta]`
//   ci.rerun                relanza los trabajos que fallaron en las ejecuciones `runs` de una punta (`commit`): las que
//                           clasificó `ci.why`, y sólo si siguen siendo la más nueva de su flujo y salieron en rojo; sin
//                           ninguna así, `no_encontrado`. Una cancelada no se relanza nunca: alguien la cortó a propósito.
//                           Antes lee la punta del pedido (`number`): si ya no es `commit`, no relanza (`rechazado`). La
//                           ejecución vieja comparte el grupo de concurrencia con la de la punta nueva y la cancelaría
//   ci.why                  por qué salió en rojo la CI de una punta (`commit`), del registro de sus trabajos en rojo, con
//                           el mismo lector que la caída de la cola: `{ kind, text, jobs }`. `kind` es `constancia` (falta
//                           la del dueño), `controles`, `calidad`, `suites` o `paso` (un rojo que el informe de la CI explica), o
//                           `azar` si ningún trabajo en rojo dice por qué (se cayó la máquina, se cortó, la red): ése es
//                           el que se puede relanzar. `cancelado` si las únicas en rojo son canceladas: no es azar. Sin
//                           corrida fallada, `no_encontrado`. De cada flujo cuenta sólo la ejecución más nueva, y
//                           `runs` dice cuáles clasificó
// Ni `ci.why` ni `ci.rerun` cuentan una ejecución lanzada a mano (`workflow_dispatch`, como una parcial de Windows sobre la
// rama): no es la CI del pedido, como en la lectura de sus controles (change-requests.js, `sinLasDeMano`). La parcial de
// Windows tampoco cuenta si no vino a mano: se la reconoce por su flujo, con la misma función que esa lectura (T-2101)

const { gh, no, esRepoGithub } = require('./gh-api.js');
const { MALOS, motivoDelRegistro, esParcialDeWindows } = require('./change-requests.js');

const SHA = /^[0-9a-f]{40}$/i;

/**
 * Las ejecuciones de una punta que cuentan: de cada flujo, sólo la más nueva (una vieja ya la reemplazó otra). `{value}`
 * con la lista, o `{problem}`.
 */
function vigentesDe(ctx, repo, sha) {
  const g = gh(ctx, 'GET', `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`);
  if (g.problem) return g;
  const todas = g.value && Array.isArray(g.value.workflow_runs) ? g.value.workflow_runs.filter(Boolean) : null;
  if (!todas) return { problem: no('no_medido', 'GitHub contestó las ejecuciones sin forma') };
  const porFlujo = new Map();
  for (const r of todas.filter((x) => x.event !== 'workflow_dispatch' && !esParcialDeWindows(x.path, x.event))) {
    const k = r.workflow_id != null ? `w${r.workflow_id}` : `r${r.id}`;
    const antes = porFlujo.get(k);
    const masNueva = !antes || String(r.created_at || '') > String(antes.created_at || '') || (String(r.created_at || '') === String(antes.created_at || '') && Number(r.id) > Number(antes.id));
    if (masNueva) porFlujo.set(k, r);
  }
  return { value: [...porFlujo.values()] };
}
const MAX_PAGINAS = 10;

function repoDe(ctx) {
  const r = ctx.repo || {};
  const id = `${r.org || ''}/${r.repo || ''}`;
  return esRepoGithub(id) ? id : null;
}
const numeroDe = (args) => { const n = Number(args && args.number); return Number.isInteger(n) && n > 0 ? n : null; };

function traerDestino(args, ctx) {
  const repo = repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  const n = numeroDe(args);
  if (!n) return no('rechazado', `el número del pedido no se puede leer: ${JSON.stringify(args && args.number)}`);
  if (!SHA.test(String(args.expectedHead || ''))) return no('rechazado', 'falta la punta esperada (expectedHead): sin ella se pisaría un empuje de otro');
  const g = gh(ctx, 'PUT', `repos/${repo}/pulls/${n}/update-branch`, { expected_head_sha: String(args.expectedHead).toLowerCase() });
  if (g.problem) return g.problem;
  return { ok: true, value: { updated: true } };
}

function archivos(args, ctx) {
  const repo = repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  const n = numeroDe(args);
  if (!n) return no('rechazado', `el número del pedido no se puede leer: ${JSON.stringify(args && args.number)}`);
  const out = [];
  for (let page = 1; page <= MAX_PAGINAS; page++) {
    const g = gh(ctx, 'GET', `repos/${repo}/pulls/${n}/files?per_page=100&page=${page}`);
    if (g.problem) return g.problem;
    if (!Array.isArray(g.value)) return no('no_medido', 'GitHub contestó los archivos del pedido sin forma');
    for (const f of g.value) if (f && typeof f.filename === 'string') out.push(f.filename);
    if (g.value.length < 100) return { ok: true, value: out };
  }
  return no('no_medido', `tope de ${MAX_PAGINAS} páginas: los archivos del pedido no se leyeron enteros`);
}

function relanzar(args, ctx) {
  const repo = repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  const sha = String((args && args.commit) || '').toLowerCase();
  if (!SHA.test(sha)) return no('rechazado', 'falta la punta (commit) cuyas corridas se relanzan');
  const pedidas = Array.isArray(args.runs) ? args.runs.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  if (!pedidas.length) return no('rechazado', 'faltan las ejecuciones a relanzar (runs): se relanza sólo lo que se clasificó');
  const n = numeroDe(args);
  if (!n) return no('rechazado', `falta el número del pedido (number): sin él no sé si ${sha.slice(0, 9)} sigue siendo su punta`);
  // la punta de ahora, justo antes de relanzar: un empuje de recién deja vieja la que se clasificó
  const p = gh(ctx, 'GET', `repos/${repo}/pulls/${n}`);
  if (p.problem) return p.problem;
  const ahora = String((p.value && p.value.head && p.value.head.sha) || '').toLowerCase();
  if (!SHA.test(ahora)) return no('no_medido', `GitHub contestó el pedido #${n} sin su punta`);
  if (ahora !== sha) return no('rechazado', `la punta del pedido #${n} cambió (${sha.slice(0, 9)} → ${ahora.slice(0, 9)}): no relanzo la vieja`);
  const g = vigentesDe(ctx, repo, sha);
  if (g.problem) return g.problem;
  const falladas = g.value.filter((r) => pedidas.includes(Number(r.id)) && r.status === 'completed' && ['failure', 'timed_out'].includes(r.conclusion));
  if (!falladas.length) return no('no_encontrado', 'ninguna corrida de Actions fallada en esa punta');
  const relanzadas = [];
  for (const r of falladas) {
    const x = gh(ctx, 'POST', `repos/${repo}/actions/runs/${Number(r.id)}/rerun-failed-jobs`);
    if (x.problem) return relanzadas.length ? { ok: true, value: { rerun: relanzadas, failed: x.problem.detail } } : x.problem;
    relanzadas.push(Number(r.id));
  }
  return { ok: true, value: { rerun: relanzadas } };
}

function porQue(args, ctx) {
  const repo = repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  const sha = String((args && args.commit) || '').toLowerCase();
  if (!SHA.test(sha)) return no('rechazado', 'falta la punta (commit) cuya CI se lee');
  const g = vigentesDe(ctx, repo, sha);
  if (g.problem) return g.problem;
  const enRojo = g.value.filter((r) => r.status === 'completed' && MALOS.has(r.conclusion));
  if (!enRojo.length) return no('no_encontrado', 'ninguna corrida de Actions en rojo en esa punta');
  // una cancelada la cortó alguien: no es un rojo por azar ni del pedido
  const corridas = enRojo.filter((r) => r.conclusion !== 'cancelled');
  if (!corridas.length) return { ok: true, value: { kind: 'cancelado', text: 'las ejecuciones en rojo de esa punta se cancelaron', jobs: [] } };
  const nombres = [];
  for (const c of corridas) {
    const j = gh(ctx, 'GET', `repos/${repo}/actions/runs/${Number(c.id)}/jobs?filter=latest&per_page=100`);
    if (j.problem) return j.problem;
    const trabajos = j.value && Array.isArray(j.value.jobs) ? j.value.jobs : null;
    if (!trabajos) return no('no_medido', 'GitHub contestó los trabajos sin forma');
    // el que sólo junta a los demás va al final: su rojo es el de otro
    const rojos = trabajos.filter((x) => x && MALOS.has(x.conclusion) && x.conclusion !== 'cancelled').sort((a, b) => (a.name === 'public-ci') - (b.name === 'public-ci'));
    for (const t of rojos) {
      nombres.push(String(t.name || ''));
      const l = gh(ctx, 'GET', `repos/${repo}/actions/jobs/${Number(t.id)}/logs`, null, { texto: true });
      if (l.problem) return l.problem;
      const m = motivoDelRegistro(l.value);
      if (m) return { ok: true, value: { kind: m.kind, text: m.text, jobs: nombres, runs: [Number(c.id)] } };
    }
  }
  return { ok: true, value: { kind: 'azar', text: `ningún trabajo en rojo dice por qué (${nombres.filter((n) => n && n !== 'public-ci').slice(0, 3).join(', ') || 'sin nombre'})`, jobs: nombres, runs: corridas.map((c) => Number(c.id)) } };
}

module.exports = { 'change-request.update': traerDestino, 'change-request.files': archivos, 'ci.rerun': relanzar, 'ci.why': porQue };
