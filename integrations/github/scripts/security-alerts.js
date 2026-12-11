'use strict';
// security-alerts.js — las alertas abiertas del análisis de seguridad en la rama principal de un repo de GitHub
// (`security-alerts.list`). El chequeo de antes de encolar mira las dos referencias del pedido (/merge y /head): una alerta
// que el análisis abre recién en main, después de que el pedido entró (una línea que se movió y que ya no reconoce como la
// que estaba cerrada), sólo se ve acá. Lo lee la lectura de fondo del aviso de pedidos (scripts/hooks/stuck-pr-notice.js).
//
// También los hallazgos de calidad abiertos en la rama principal (`quality-findings.list`): GitHub los da sólo de main (la
// API ignora `ref`). El chequeo de antes de encolar ve los que el análisis del pedido anota en los renglones que toca; uno
// que el pedido no ve (un renglón que se movió) aparece recién acá, después de que entró.

const { gh, no } = require('./gh-api.js');
const CR = require('./change-requests.js');

/**
 * `[{ number, rule, severity, path, line, createdAt }]`, las abiertas de la rama principal. Un repo sin análisis es
 * no_soportado (no hay nada que mirar); una lectura que no se pudo hacer es un «no», nunca una lista vacía.
 */
function alertasDeMain(_args, ctx) {
  const repo = CR.repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  const delRepo = CR.analisisDelRepo(ctx, repo);
  if (delRepo.problema) return no('no_medido', delRepo.problema);
  if (!delRepo.hay) return no('no_soportado', 'el repo no tiene análisis de seguridad');
  // sin `ref`, GitHub da las de la rama principal
  const l = CR.todas(ctx, `repos/${repo}/code-scanning/alerts?state=open`);
  if (l.problem) return l.problem;
  const value = l.value.filter((a) => a && a.state === 'open').map((a) => {
    const lugar = (a.most_recent_instance && a.most_recent_instance.location) || {};
    const regla = a.rule || {};
    return {
      number: Number(a.number),
      rule: String(regla.id || ''),
      severity: String(regla.security_severity_level || regla.severity || ''),
      path: String(lugar.path || ''),
      line: Number.isInteger(lugar.start_line) ? lugar.start_line : null,
      createdAt: String(a.created_at || ''),
    };
  });
  return { ok: true, value };
}

/**
 * `[{ number, rule, severity, path, line, createdAt }]`, los hallazgos de calidad abiertos de la rama principal, hasta 100: esta
 * lista pagina con un cursor (`after`) e ignora `page`, y con main en cero alcanza una página; 100 quiere decir «100 o más».
 * Un repo con la calidad apagada es no_soportado; una lectura que no se pudo hacer es un «no», nunca una lista vacía.
 */
function hallazgosDeCalidad(_args, ctx) {
  const repo = CR.repoDe(ctx);
  if (!repo) return no('rechazado', 'el repo no trae dueño/nombre de GitHub (team-repos.json)');
  const l = gh(ctx, 'GET', `repos/${repo}/code-quality/findings?state=open&per_page=100`);
  if (!l.problem && !Array.isArray(l.value)) return no('no_medido', 'GitHub contestó una lista sin forma');
  if (l.problem) {
    // GitHub contesta 403 con este texto cuando el repo no tiene la calidad prendida: no hay nada que mirar
    if (/code quality is not enabled/i.test(String(l.problem.detail || ''))) return no('no_soportado', 'el repo no tiene la calidad de código prendida');
    return l.problem;
  }
  const value = l.value.filter((h) => h && h.state === 'open').map((h) => {
    const lugar = h.location || {};
    const regla = h.rule || {};
    return {
      number: Number(h.number),
      rule: String(regla.id || ''),
      severity: String(regla.severity || ''),
      path: String(lugar.path || ''),
      line: Number.isInteger(lugar.start_line) ? lugar.start_line : null,
      createdAt: String(h.created_at || ''),
    };
  });
  return { ok: true, value };
}

module.exports = { 'security-alerts.list': alertasDeMain, 'quality-findings.list': hallazgosDeCalidad };
