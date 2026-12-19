#!/usr/bin/env node
'use strict';
/**
 * scripts/tools/ready-to-queue.js — «¿listo para encolar?»: un sí o un no, con cada motivo del no.
 *
 * POR QUÉ EXISTE. Encolar un pedido «porque todo se ve verde» dejó entrar a main pedidos con CodeQL sin correr, con un
 * hallazgo de calidad nuevo o con main en deuda (caso 45 de la auditoría del 8/12). Antes de encolar, una sesión corre
 * esto y encola sólo con «sí». Lee el pedido por la capa de plataforma (la misma lista de pedidos que la lectura de fondo
 * del aviso de arranque, `change-request.list`) y la calidad de main de su repo (`quality-findings.list`), y decide con
 * `veredicto` de scripts/lib/ready-to-queue.js. Si la CI de la punta está en rojo, pregunta por qué (`ci.why`) para decir
 * si es por la constancia del dueño. Si a la punta le falta esa constancia lo mide con el guion de la CI
 * (`medirConstancia`), aunque la CI esté en verde: con la exigencia en pausa, su verde no lo dice. Pide el clon del repo en
 * esta máquina; sin él, no sabe, y eso es «no».
 *
 * Uso: node scripts/tools/ready-to-queue.js --repo <org>/<repo> --number <n> [--json]
 *   --repo   la clave del repo como la muestra pr-keeper.js status (uno de los repos del arnés de team-repos.json)
 *   --json   imprime `{ listo, motivos: [{ codigo, texto }] }` (con «no medido»: `{ listo: false, noMedido: <motivo> }`)
 * Sale 0 con «sí», 1 con «no», 2 con argumentos mal escritos y 3 si no pudo leer el pedido («no medido», nunca «sí»).
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const RTQ = require(path.join(ROOT, 'scripts', 'lib', 'ready-to-queue.js'));
const claveDe = (repo) => [repo.org, repo.project, repo.repo].filter((v) => v != null && v !== '').join('/');
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);
// lo que se espera la lista de pedidos: la del aviso de arranque, sin apuro
const TOPE_MS = 90 * 1000;

function argumentos(argv) {
  const out = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--repo' || a === '--number') { if (i + 1 >= argv.length) return { error: `${a} va con un valor` }; out[a.slice(2)] = argv[++i]; }
    else return { error: `no conozco ${limpio(a, 40)}` };
  }
  if (!out.repo || !String(out.repo).includes('/')) return { error: '--repo va con la clave del repo (<org>/<repo>)' };
  const n = Number(out.number);
  if (!Number.isInteger(n) || n <= 0) return { error: '--number va con el número del pedido' };
  out.number = n;
  return out;
}

/** La constancia del dueño de la punta, medida con el clon de esta máquina. */
function medirAca(repo, p) {
  const { raizDeLosRepos } = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  return RTQ.medirConstancia(repo, p, { reposRoot: raizDeLosRepos() });
}

/**
 * El veredicto de un pedido: `{ code, listo, motivos }` o `{ code: 3, noMedido }`. `run(op, args, repo)` es la capa de
 * plataforma (en las pruebas, respuestas armadas), `repos` los repos del arnés declarados y `medir(repo, pedido)` quien
 * contesta por la constancia del dueño.
 */
async function decidir({ repo: pedida, number, repos, run, medir = medirAca }) {
  const baja = String(pedida).toLowerCase();
  let elegidos = repos.filter((r) => claveDe(r).toLowerCase() === baja);
  if (!elegidos.length) elegidos = repos.filter((r) => `${r.org}/${r.repo}`.toLowerCase() === baja);
  if (elegidos.length !== 1) return { code: 3, noMedido: elegidos.length ? `${limpio(pedida, 120)} nombra más de un repo del arnés` : `${limpio(pedida, 120)} no es uno de los repos del arnés que declara team-repos.json` };
  const repo = elegidos[0];
  const nombre = limpio(repo.repo, 60);
  let lista;
  try { lista = await run('change-request.list', { deadlineMs: Date.now() + TOPE_MS, checks: false, queue: true }, repo); } catch (e) { lista = { ok: false, detail: e.message }; }
  if (!lista || !lista.ok || !Array.isArray(lista.value)) return { code: 3, noMedido: `no pude leer los pedidos de ${nombre} (${limpio((lista && (lista.detail || lista.reason)) || 'sin respuesta', 160)})` };
  const p = lista.value.find((x) => x && Number(x.number) === number);
  if (!p) return { code: 3, noMedido: `el pedido ${number} no está entre los abiertos de ${nombre}` };
  if (p.codeScanning && p.codeScanning.sinTiempo) return { code: 3, noMedido: 'la lectura del análisis de seguridad se cortó por tiempo: volvé a preguntar' };
  let calidad;
  try { calidad = await run('quality-findings.list', {}, repo); } catch (e) { calidad = { ok: false, detail: e.message }; }
  let constancia;
  try { constancia = medir(repo, p); } catch (e) { constancia = { estado: 'no-se-pudo', punta: p.sourceCommit, motivo: e.message }; }
  const v = RTQ.veredicto({ ...p, constancia }, { calidad: calidad || null, nombre });
  const ci = v.motivos.find((x) => x.codigo === 'ci');
  if (ci && ['FAILURE', 'ERROR'].includes(String(p.ciState || '').toUpperCase()) && /^[0-9a-f]{40}$/i.test(String(p.sourceCommit || ''))) {
    let por;
    try { por = await run('ci.why', { commit: p.sourceCommit }, repo); } catch { por = null; }
    if (por && por.ok && por.value && por.value.kind === 'constancia') ci.texto = 'sus comprobaciones están en rojo porque falta la constancia del dueño en la punta: pedí la firma';
    else if (por && por.ok && por.value && por.value.text) ci.texto = `sus comprobaciones están en rojo: ${limpio(por.value.text, 200)}`;
  }
  // sin poder leer la calidad de main el veredicto es «no medido» (sale 3), aunque diga sus motivos: nunca «sí»
  const sinCalidad = !(calidad && (calidad.ok || calidad.reason === 'no_soportado'));
  return { code: v.listo ? 0 : sinCalidad ? 3 : 1, listo: v.listo, motivos: v.motivos };
}

function texto(r, number) {
  if (r.noMedido) return `¿listo para encolar el pedido ${number}? no medido: ${r.noMedido}. No medido no es «sí».`;
  if (r.listo) return `¿listo para encolar el pedido ${number}? sí.`;
  return [`¿listo para encolar el pedido ${number}? no:`, ...r.motivos.map((m) => `  · ${m.texto} [${m.codigo}]`)].join('\n');
}

async function main(argv, { run, repos, medir } = {}) {
  const a = argumentos(argv);
  if (a.error) return { code: 2, out: `ready-to-queue: ${a.error}. Uso: --repo <org>/<repo> --number <n> [--json]` };
  let declarados = repos;
  let correr = run;
  if (!declarados || !correr) {
    let tree;
    try {
      const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
      tree = platform.teamTree({ env: process.env });
      correr = correr || ((op, args, repo) => platform.run(op, args, { env: process.env, repo, tree }));
      const d = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js')).reposDelArnes(tree);
      if (d.problema) throw new Error(d.problema);
      declarados = declarados || d.repos;
    } catch (e) {
      const r = { code: 3, noMedido: `no pude leer qué repos tiene el arnés (${limpio(e.message, 160)})` };
      return { code: 3, out: a.json ? JSON.stringify({ listo: false, noMedido: r.noMedido }) : texto(r, a.number) };
    }
  }
  const r = await decidir({ repo: a.repo, number: a.number, repos: declarados, run: correr, ...(medir ? { medir } : {}) });
  const out = a.json ? JSON.stringify(r.noMedido ? { listo: false, noMedido: r.noMedido } : { listo: r.listo, motivos: r.motivos }) : texto(r, a.number);
  return { code: r.code, out };
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => { console.log(r.out); process.exit(r.code); }, (e) => { console.log(`¿listo para encolar? no medido: ${limpio(e.message, 200)}`); process.exit(3); });
}

module.exports = { main, decidir, argumentos };
