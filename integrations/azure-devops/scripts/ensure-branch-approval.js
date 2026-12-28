#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../../../scripts/lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * ensure-branch-approval.js — la regla de aprobación mínima en la rama principal de TODOS los repos de un proyecto de
 * Azure DevOps, para el alta de un producto: la pone donde falta, la relee y dice repo por repo cómo quedó.
 *
 * POR QUÉ EXISTE. El alta crea varios repos y cada uno necesita la regla: sin ella, un pedido con auto-completar entra
 * apenas la compilación da verde, lo apruebe alguien o no. Ponerla a mano repo por repo depende de acordarse, y un alta
 * terminó con un repo sin la regla. Este comando la pone en todos y no sale 0 mientras falte en uno.
 *
 * QUÉ HACE, POR REPO (los repos los lista Azure DevOps: ninguna lista a mano):
 *   · sin ninguna rama todavía: no medido, no crea nada (se repite después del primer empuje);
 *   · la regla está y sirve: no toca nada (repetirlo no duplica);
 *   · está y no sirve (apagada, opcional, sin contar el voto de quien abre…): lo dice y NO la cambia; la arregla una
 *     persona, porque cambiar o borrar una regla de la rama afloja lo que otro decidió;
 *   · falta: la crea con los valores de la skill del alta (1 aprobación, cuenta el voto de quien abre el pedido, un
 *     empuje nuevo la borra, frena y está prendida) y la vuelve a leer;
 *   · no se pudo leer: no medido, y no se crea a ciegas.
 * La lectura y el juicio son los de scripts/tools/branch-approval.js (`branch-rules.read` de la capa de plataforma).
 * Las dos llamadas propias:
 *   az repos list --project <proyecto> --org <org> -o json
 *   az repos policy approver-count create --repository-id <id> --branch <rama> --minimum-approver-count 1
 *     --creator-vote-counts true --reset-on-source-push true --allow-downvotes false --blocking true --enabled true
 *     --project <proyecto> --org <org> -o json
 *
 * USO
 *   node ensure-branch-approval.js --project <org>/<proyecto> [--json]
 * Salida: 0 todos los repos con la regla que sirve · 1 alguno sin ella o con una que no sirve (lo nombra) · 2 alguno no
 * se pudo medir, el proyecto no lista repos o se usó mal. «No medido» no es verde.
 *
 * Casos: scripts/tests/branch-approval.test.js (los «Alta_»).
 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const BA = require(path.join(ROOT, 'scripts', 'tools', 'branch-approval.js'));
const { correrAz, orgDe } = require('./change-requests.js');

const USO = 'uso: ensure-branch-approval.js --project <org>/<proyecto> [--json]\n';
const NO_LA_CAMBIO = 'no la cambio: la arregla una persona en las políticas de la rama';

function opciones(argv) {
  const o = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--project' && i + 1 < argv.length && !String(argv[i + 1]).startsWith('--')) o.project = argv[++i];
    else return { error: `opción desconocida o sin valor: ${a}` };
  }
  const corte = String(o.project || '').indexOf('/');
  if (corte < 1) return { error: '--project tiene que ser <org>/<proyecto>' };
  o.org = o.project.slice(0, corte);
  o.project = o.project.slice(corte + 1);
  // la misma validación que la de los pedidos: una organización por su nombre, y nada que az tome por una opción
  const v = orgDe({ org: o.org, project: o.project, repo: o.project });
  if (v.problem) return { error: v.problem.detail };
  o.orgUrl = v.value;
  return o;
}

/** La regla de un repo: `{ ...juicio de branch-approval, created }`. */
async function unRepo(o, entrada, env) {
  const r = { platform: 'azure', org: o.org, project: o.project, repo: entrada.name };
  if (!entrada.defaultBranch) {
    return { ...BA.juzgar(r, { ok: false, reason: 'no_medido', detail: 'el repo no tiene ninguna rama todavía: empujá el primer commit y repetí' }), created: false };
  }
  const j = await BA.check(r, { env });
  if (j.result !== 'falta') return { ...j, created: false };
  if (typeof entrada.id !== 'string' || !entrada.id) return { ...j, created: false, detail: 'no pude ponerla: Azure DevOps no dijo el id del repo' };
  const c = correrAz({ env }, ['repos', 'policy', 'approver-count', 'create', '--repository-id', entrada.id, '--branch', j.branch,
    '--minimum-approver-count', '1', '--creator-vote-counts', 'true', '--reset-on-source-push', 'true', '--allow-downvotes', 'false',
    '--blocking', 'true', '--enabled', 'true', '--project', o.project, '--org', o.orgUrl, '-o', 'json']);
  if (c.problem) return { ...j, created: false, detail: `no pude ponerla (${c.problem.detail})` };
  return { ...(await BA.check(r, { env })), created: true };
}

/** El renglón de branch-approval, con lo que hizo este comando. */
function renglon(j) {
  const base = BA.renglon(j);
  if (j.created && j.result === 'sirve') return `${base} (la puse ahora)`;
  if (j.result === 'no_sirve') return `${base} — ${NO_LA_CAMBIO}`;
  if (j.result === 'falta' && j.detail) return `${base} — ${j.detail}`;
  return base;
}

const codigoDe = (js) => (js.some((j) => j.result === 'no_medido') ? 2 : js.some((j) => j.result !== 'sirve') ? 1 : 0);

async function main(argv, { env = process.env, out = (t) => process.stdout.write(t), err = (t) => process.stderr.write(t) } = {}) {
  const o = opciones(argv);
  if (o.error) { err(`${o.error}\n${USO}`); return 2; }
  const nombre = `${o.org}/${o.project}`;
  const noMedido = (motivo) => {
    out(o.json ? `${JSON.stringify({ project: nombre, repos: null, reason: motivo })}\n` : `? ${nombre}: no medido — ${motivo}\n`);
    return 2;
  };
  const l = correrAz({ env }, ['repos', 'list', '--project', o.project, '--org', o.orgUrl, '-o', 'json']);
  if (l.problem) return noMedido(l.problem.detail || 'Azure DevOps no contestó la lista de repos');
  if (!Array.isArray(l.value)) return noMedido('la lista de repos de Azure DevOps no es una lista');
  const entradas = l.value.filter((x) => x && typeof x.name === 'string' && x.name);
  if (!entradas.length) return noMedido(`Azure DevOps no lista ningún repo en ${nombre}`);
  const repos = [];
  for (const e of entradas) repos.push(await unRepo(o, e, env));
  out(o.json ? `${JSON.stringify({ project: nombre, repos })}\n` : repos.map((j) => `${renglon(j)}\n`).join(''));
  return codigoDe(repos);
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });

module.exports = { main };
