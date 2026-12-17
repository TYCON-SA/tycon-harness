'use strict';
// branch-rules.js — lo que la regla de una rama de un repo de GitHub exige para entrar (`branch-rules.read` con
// `{ checks: true }`): los controles requeridos, las herramientas de análisis de código cuyo resultado pide y si la rama
// tiene cola de merge. Lo compara con lo declarado scripts/ci/check-branch-rules.js (historia 10.9): si alguien cambia
// la regla y deja de exigir un control, nada lo decía.
//
// Lee las reglas que aplican a la rama (`GET repos/<repo>/rules/branches/<rama>`, que junta todos los conjuntos de reglas
// activos y pide sólo lectura) y la protección clásica de la rama, si la hay (ésa pide permiso de administración: sin él,
// la lectura dice «no medido», nunca «no exige nada»).
//
// SIN `checks: true` contesta no_soportado, como antes: la regla de aprobación mínima de GitHub (la forma de Azure DevOps
// que juzga scripts/tools/branch-approval.js) no se lee acá.

const { gh, no } = require('./gh-api.js');
const CR = require('./change-requests.js');

const RAMA = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]+$/;

function leerReglas(args, ctx, llamar = gh) {
  if (!args || args.checks !== true) return no('no_soportado', 'GitHub sólo lee los controles que exige la rama (checks: true); la regla de aprobación no');
  const repo = CR.repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  let rama = args.branch;
  if (rama != null && !(typeof rama === 'string' && RAMA.test(rama))) return no('rechazado', `branch tiene que ser el nombre de una rama (es ${JSON.stringify(rama)})`);
  if (!rama) {
    const r = llamar(ctx, 'GET', `repos/${repo}`);
    if (r.problem) return r.problem;
    rama = r.value && typeof r.value.default_branch === 'string' ? r.value.default_branch : '';
    if (!RAMA.test(rama)) return no('no_medido', 'GitHub no dijo cuál es la rama principal del repo');
  }
  const l = llamar(ctx, 'GET', `repos/${repo}/rules/branches/${encodeURIComponent(rama)}?per_page=100`);
  if (l.problem) return l.problem;
  if (!Array.isArray(l.value)) return no('no_medido', 'las reglas de la rama no vinieron como lista');
  if (l.value.length >= 100) return no('no_medido', 'la rama tiene 100 reglas o más y se leyó una página');
  const requiredChecks = new Set();
  const codeScanningTools = new Set();
  let mergeQueue = false;
  for (const r of l.value) {
    const p = (r && r.parameters) || {};
    if (r && r.type === 'merge_queue') mergeQueue = true;
    if (r && r.type === 'required_status_checks') for (const c of p.required_status_checks || []) if (c && c.context) requiredChecks.add(String(c.context));
    if (r && r.type === 'code_scanning') for (const t of p.code_scanning_tools || []) if (t && t.tool) codeScanningTools.add(String(t.tool));
  }
  // la protección clásica también exige controles; 404 es «la rama no tiene», cualquier otro problema es no medido
  const c = llamar(ctx, 'GET', `repos/${repo}/branches/${encodeURIComponent(rama)}/protection/required_status_checks`);
  if (c.problem) {
    if (c.problem.reason !== 'no_encontrado') return no('no_medido', `no pude leer la protección clásica de la rama (${String(c.problem.detail || c.problem.reason).slice(0, 160)})`);
  } else if (c.value && Array.isArray(c.value.contexts)) {
    for (const x of c.value.contexts) requiredChecks.add(String(x));
  }
  return { ok: true, value: { branch: rama, requiredChecks: [...requiredChecks].sort(), codeScanningTools: [...codeScanningTools].sort(), mergeQueue } };
}

module.exports = { 'branch-rules.read': (args, ctx) => leerReglas(args, ctx), leerReglas };
