'use strict';
/*
 * story-trail.js — LA HISTORIA DE UNA EJECUCIÓN, PARA EL VOLCADO (T-520)
 *
 * Responsabilidad: juntar, al archivar una ejecución, lo que el sitio necesita para mostrar la historia de punta a
 * punta y que sólo vive en la máquina: qué pedía la historia (su título y sus criterios), qué decía el plan aprobado
 * (sus títulos) y quién la implementó y quién la revisó, con los hallazgos contados por revisor. Los commits y las
 * pruebas no se juntan acá: ya viajan en el volcado (`cambio`, `marker.checks`, `marker.prs`).
 *
 * Qué NO viaja: el texto del plan, el motivo de cada hallazgo y los archivos que nombra. Del plan van sus títulos; de
 * los hallazgos, la cuenta y el código de la regla. Cada texto va recortado.
 *
 * Nunca rompe el archivado: lo que no se pudo leer queda `no_medido` con su motivo, nunca vacío ni cero.
 */
const fs = require('fs');
const path = require('path');

const TOPE_TITULO = 200;
const TOPE_CRITERIO = 200;
const MAX_CRITERIOS = 40;
const MAX_TITULOS_PLAN = 20;
const PLAN = 'step-02-plan-aprobado.md';

const corto = (s, n) => { const c = Array.from(String(s || '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim()); return c.length > n ? `${c.slice(0, n - 1).join('')}…` : c.join(''); };
const noMedido = (motivo) => ({ estado: 'no_medido', motivo });
const leerJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function rutaDeHistoria(m) {
  const sp = m.storyPath;
  if (!sp) return null;
  return !path.isAbsolute(sp) && m.repoPath ? path.join(m.repoPath, sp) : sp;
}

function requisitoDe(m) {
  const sp = rutaDeHistoria(m);
  if (!sp) return noMedido('la ejecución no anotó su historia');
  let texto;
  try { texto = fs.readFileSync(sp, 'utf8'); } catch (e) { return noMedido(`no pude leer la historia (${e.code || e.message})`); }
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  const t = fm && /^title:\s*["']?(.*?)["']?\s*$/m.exec(fm[1]);
  let acs = [];
  try { acs = require('../qa-guide.js').parseAcsWithText(texto) || []; } catch (e) { return { estado: 'parcial', motivo: `no pude leer los criterios (${e.message})`, titulo: t ? corto(t[1], TOPE_TITULO) : null, criterios: [] }; }
  return {
    estado: 'leido',
    titulo: t ? corto(t[1], TOPE_TITULO) : null,
    criterios: acs.slice(0, MAX_CRITERIOS).map((a) => ({ n: a.n, texto: corto(a.text, TOPE_CRITERIO) })),
    ...(acs.length > MAX_CRITERIOS ? { recortados: acs.length - MAX_CRITERIOS } : {}),
  };
}

function planDe(m) {
  if (!m.runDir) return noMedido('la ejecución no anotó su carpeta');
  let texto;
  try { texto = fs.readFileSync(path.join(m.runDir, PLAN), 'utf8'); } catch (e) {
    return noMedido(e.code === 'ENOENT' ? 'la ejecución no dejó el plan aprobado' : `no pude leer el plan aprobado (${e.code || e.message})`);
  }
  const titulos = [];
  let enCodigo = false;
  for (const linea of texto.split(/\r?\n/)) {
    if (/^\s*```/.test(linea)) { enCodigo = !enCodigo; continue; }
    const h = !enCodigo && /^#{1,3}\s+(.+?)\s*#*\s*$/.exec(linea);
    if (h) titulos.push(corto(h[1], 120));
  }
  return { estado: 'leido', titulos: titulos.slice(0, MAX_TITULOS_PLAN), lineas: texto.split('\n').length, ...(titulos.length > MAX_TITULOS_PLAN ? { recortados: titulos.length - MAX_TITULOS_PLAN } : {}) };
}

function revisoresDe(m) {
  if (!m.runDir) return noMedido('la ejecución no anotó su carpeta');
  let roster;
  try { roster = leerJson(path.join(m.runDir, 'review-roster.json')); } catch (e) {
    return noMedido(e.code === 'ENOENT' ? 'la ejecución no dejó el registro de revisores' : `no pude leer el registro de revisores (${e.code || e.message})`);
  }
  const imp = roster && roster.implementer;
  const porAgente = new Map();
  for (const r of Array.isArray(roster && roster.reviewers) ? roster.reviewers : []) {
    if (!r || typeof r.agent !== 'string') continue;
    const x = porAgente.get(r.agent) || { agente: corto(r.agent, 80), modelo: r.model ? corto(r.model, 40) : null, vueltas: 0 };
    x.vueltas += 1;
    porAgente.set(r.agent, x);
  }
  let hallazgos;
  try {
    const lista = leerJson(path.join(m.runDir, 'findings.json'));
    const por = {};
    for (const f of Array.isArray(lista) ? lista : []) {
      if (!f || typeof f !== 'object') continue;
      const a = corto(f.advisor || 'sin revisor', 80);
      const x = por[a] || (por[a] = { total: 0, criticos: 0, arreglados: 0, diferidos: 0, otros: 0, reglas: [] });
      x.total += 1;
      if (String(f.severity || '').toUpperCase() === 'CRITICAL') x.criticos += 1;
      const d = String(f.disposition || '');
      if (d === 'fixed') x.arreglados += 1; else if (d === 'deferred') x.diferidos += 1; else x.otros += 1;
      const regla = f.rule_id ? corto(f.rule_id, 40) : null;
      if (regla && !x.reglas.includes(regla) && x.reglas.length < 12) x.reglas.push(regla);
    }
    hallazgos = { estado: 'leido', total: Object.values(por).reduce((s, x) => s + x.total, 0), por_revisor: por };
  } catch (e) {
    hallazgos = noMedido(e.code === 'ENOENT' ? 'la ejecución no dejó hallazgos' : `no pude leer los hallazgos (${e.code || e.message})`);
  }
  return {
    estado: 'leido',
    implementa: imp ? { tipo: corto(imp.kind || 'sin dato', 40), modelo: imp.model ? corto(imp.model, 40) : null } : null,
    revisaron: [...porAgente.values()],
    hallazgos,
  };
}

/** La historia de la ejecución para el volcado. Nunca lanza. */
function historiaDelVolcado(marker) {
  const m = marker && typeof marker === 'object' ? marker : {};
  const seguro = (f) => { try { return f(m); } catch (e) { return noMedido(`no pude armarlo (${e.message})`); } };
  return { requisito: seguro(requisitoDe), plan: seguro(planDe), revisores: seguro(revisoresDe) };
}

module.exports = { historiaDelVolcado };
