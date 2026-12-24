#!/usr/bin/env node
'use strict';
/*
 * run-report.js — EL INFORME DE UNA EJECUCIÓN LARGA O TRABADA (T-525)
 *
 * Contesta tres preguntas sobre una corrida del pipeline ya cerrada o abandonada:
 *   · dónde se trabó: los pasos que se llevaron la mayor parte del tiempo, con la espera de la persona aparte;
 *   · qué le faltó a la historia: cuántas veces se rechazó el plan, qué tipo de hallazgo se repitió y sobre qué
 *     archivos; y lo que la corrida anotó que cambió en la historia al volver a pensar (`rethink/iter-*.json`);
 *   · qué habría que cambiar: una recomendación por cada patrón medido (rechazos del plan, vueltas de revisores,
 *     un freno que frenó varias veces, una duración muy por encima de la estimada).
 *
 * De dónde sale cada dato:
 *   · el volcado de la corrida (`timing-dump-*.json` de su carpeta): los pasos, la estimación, las sesiones y los
 *     frenos (`gates` con `status: blocked`);
 *   · `gates.log` del estado: las revisiones del plan (`plan-review`), sólo de esta historia y esta corrida;
 *   · `plan-review/<revisora>/resultados/<sesión>.<sello>.*.resultado.json`: el contenido de cada revisión, sólo de las
 *     sesiones de la corrida y dentro de su ventana.
 * Lo que no se pudo leer se dice «no medido»: nunca un cero.
 *
 * Sólo lee: no escribe nada.
 *
 * Uso:  node scripts/metrics/run-report.js <carpeta de la corrida | volcado.json> [--json] [--state <dir>]
 * Salida: 0 con el informe · 2 sin carpeta, o sin volcado en ella.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const STEP_TIMES = require('./step-times.js');
const { readJson: leerJson } = require('../setup/harness/state.js');

// un paso que se llevó al menos esta parte del total cuenta como «donde se trabó»
const PARTE_TRABADA = 0.15;
// desde cuántos rechazos del plan, vueltas de revisores o frenos iguales hay un patrón
const RECHAZOS_PATRON = 3;
const VUELTAS_PATRON = 2;
const FRENOS_PATRON = 3;
// desde cuántas veces la duración estimada vale la pena decirlo
const FACTOR_ESTIMADO = 2;
const ESPERA_LARGA_MS = 4 * 3600 * 1000;

// el nombre de cada tipo de hallazgo de la revisión del plan, para la persona
const LENTES = {
  'suposicion-falsa': 'el plan supuso algo falso del código que ya existe',
  'demasiado-complicado': 'el plan era más grande que el problema',
  'cambio-de-historia': 'el plan cambió lo que pide la historia',
};
const lente = (l) => LENTES[l] || l;

const aMs = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };

function duracion(ms) {
  if (!Number.isFinite(ms)) return 'no medido';
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto ? `${h} h ${resto} min` : `${h} h`;
}

/** El texto libre de un hallazgo, saneado y corto: el de `run-lines.js` si carga; si no, sólo recortado. */
function recortar(s) {
  try { return require(path.join(LIB, 'run-lines.js')).recortar(s); } catch (_) { return String(s || '').slice(0, 120); }
}

/** El volcado de la corrida: el archivo dado, o el más nuevo de la carpeta. `{ archivo, dump }` o null. */
function volcadoDe(ruta) {
  let st;
  try { st = fs.statSync(ruta); } catch (_) { return null; }
  if (st.isFile()) { const dump = leerJson(ruta); return dump && dump.marker ? { archivo: ruta, dump } : null; }
  let nombres = [];
  try { nombres = fs.readdirSync(ruta).filter((f) => /^timing-dump-.*\.json$/.test(f)).sort(); } catch (_) { return null; }
  for (let i = nombres.length - 1; i >= 0; i -= 1) {
    const archivo = path.join(ruta, nombres[i]);
    const dump = leerJson(archivo);
    if (dump && dump.marker) return { archivo, dump };
  }
  return null;
}

/** Las revisiones del plan de esta corrida en `gates.log`: `{ medido, lineas }`. */
function revisionesDelPlan({ stateDir, marker, hasta }) {
  let gs;
  try { gs = require(path.join(LIB, 'run-lines.js')).gatesSince({ stateDir, since: marker.startedAt, until: hasta }); } catch (_) { return { medido: false, lineas: [] }; }
  const lineas = gs.lineas.filter((g) => g && g.name === 'plan-review' && String(g.story) === String(marker.storyId)
    && (!g.corrida || !g.corrida.startedAt || g.corrida.startedAt === marker.startedAt));
  // sin ninguna línea no se sabe si hubo revisión: una corrida sin revisión del plan y un registro sin ella se ven igual
  return { medido: gs.completo && lineas.length > 0, lineas };
}

/** El sello de un resultado («2026-12-05T10-54-26Z») en milisegundos, o null. */
function selloMs(sello) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z$/.exec(sello || '');
  return m ? aMs(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
}

/** Los resultados de la revisión del plan de las sesiones de la corrida, dentro de su ventana. */
function resultadosDelPlan({ stateDir, sesiones, desde, hasta }) {
  const base = path.join(stateDir, 'plan-review');
  const out = [];
  let revisoras = [];
  try { revisoras = fs.readdirSync(base); } catch (_) { return out; }
  for (const r of revisoras) {
    const dir = path.join(base, r, 'resultados');
    let nombres = [];
    try { nombres = fs.readdirSync(dir); } catch (_) { continue; }
    for (const f of nombres) {
      const m = /^([^.]+)\.([^.]+)\.[^.]+\.resultado\.json$/.exec(f);
      if (!m || !sesiones.has(m[1])) continue;
      const t = selloMs(m[2]);
      if (t === null || (desde !== null && t < desde) || (hasta !== null && t > hasta)) continue;
      const d = leerJson(path.join(dir, f));
      if (d && (!d.modo || d.modo === 'plan')) out.push({ t, d });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** La pausa más larga entre dos revisiones del plan seguidas: `{ ms, desde, hasta }` o null con menos de dos. */
function mayorPausa(lineas) {
  const ts = lineas.map((g) => aMs(g.ts)).filter((t) => t !== null).sort((a, b) => a - b);
  let out = null;
  for (let i = 1; i < ts.length; i += 1) {
    if (!out || ts[i] - ts[i - 1] > out.ms) out = { ms: ts[i] - ts[i - 1], desde: new Date(ts[i - 1]).toISOString(), hasta: new Date(ts[i]).toISOString() };
  }
  return out;
}

function contar(lista) {
  const c = new Map();
  for (const x of lista) if (x) c.set(x, (c.get(x) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

/** El informe como datos. */
function informe({ runDir, stateDir }) {
  const v = volcadoDe(runDir);
  if (!v) return null;
  const { dump } = v;
  const m = dump.marker;
  const inicio = aMs(m.startedAt);
  const finIso = dump.archivedAt || m.lastTouch || null;
  const fin = aMs(finIso);
  const total = inicio !== null && fin !== null ? fin - inicio : null;
  const estimado = Number.isFinite(m.estimate_min) ? m.estimate_min * 60000 : null;

  // dónde se trabó
  let pasos = [];
  try { pasos = STEP_TIMES.tiempos(m.stepTimings, { inicio: m.startedAt }).pasos || []; } catch (_) { pasos = []; }
  const trabado = pasos
    .filter((p) => Number.isFinite(p.ms) && total && p.ms / total >= PARTE_TRABADA)
    .sort((a, b) => b.ms - a.ms)
    .map((p) => ({ paso: p.paso, nombre: p.nombre, ms: p.ms, parte: Math.round((p.ms / total) * 100), espera: p.espera === true, medida: p.medida === true }));

  // la revisión del plan
  const rev = revisionesDelPlan({ stateDir, marker: m, hasta: finIso });
  const sesiones = new Set([m.sessionId, ...(m.sesiones || []).map((s) => s && s.id)].filter(Boolean));
  const res = resultadosDelPlan({ stateDir, sesiones, desde: inicio, hasta: fin });
  const hallazgos = res.flatMap((r) => (Array.isArray(r.d.confirmed) ? r.d.confirmed : []));
  const serios = hallazgos.filter((h) => (h.adjusted_severity || h.severity) !== 'nit');
  const lentes = contar(hallazgos.map((h) => h.lens));
  const plan = {
    medido: rev.medido,
    revisiones: rev.medido ? rev.lineas.filter((g) => g.cambio !== true).length : null,
    rechazos: rev.medido ? rev.lineas.filter((g) => g.veredicto === 'rechazado').length : null,
    aprobado: rev.medido ? rev.lineas.some((g) => /^aprobado/.test(g.veredicto || '')) : null,
    resultados_leidos: res.length,
    mayor_pausa: mayorPausa(rev.lineas),
    lente_principal: lentes.length ? lentes[0][0] : null,
    lentes: Object.fromEntries(lentes),
    archivos: contar(serios.map((h) => h.file).filter((f) => f && f !== 'plan')),
    ejemplos: serios.slice(0, 3).map((h) => recortar(h.summary)),
  };

  // lo que la corrida anotó que cambió en la historia al volver a pensar
  const cambiosDeHistoria = [];
  try {
    for (const f of fs.readdirSync(path.join(path.dirname(v.archivo), 'rethink')).filter((x) => /^iter-\d+\.json$/.test(x)).sort()) {
      const d = leerJson(path.join(path.dirname(v.archivo), 'rethink', f));
      if (d && d.story_change) cambiosDeHistoria.push(recortar(d.story_change));
    }
  } catch (_) { /* sin carpeta de volver a pensar: nada que decir */ }

  const vueltas = m.stepTimings && m.stepTimings.reviewers && Number.isInteger(m.stepTimings.reviewers.rounds) ? m.stepTimings.reviewers.rounds : null;
  const frenos = contar((dump.gates || []).filter((g) => g && g.status === 'blocked').map((g) => g.name))
    .map(([nombre, veces]) => ({ nombre, veces }));

  // qué le faltó a la historia
  const falto = [];
  if (!plan.medido) falto.push('la revisión del plan: no medida (no está en el registro de controles de esta máquina)');
  else if (plan.rechazos) {
    const arch = plan.archivos.slice(0, 4).map(([a, n]) => `${a} (${n})`).join(', ');
    falto.push(`el plan se rechazó ${plan.rechazos} de ${plan.revisiones} veces${plan.lente_principal ? `; lo que más se repitió: ${lente(plan.lente_principal)} (${plan.lentes[plan.lente_principal]} hallazgos)` : ''}`);
    if (arch) falto.push(`los archivos sobre los que el plan se equivocó: ${arch}`);
  } else falto.push(`el plan pasó a la ${plan.revisiones === 1 ? 'primera' : `${plan.revisiones}.ª`} revisión`);
  for (const c of cambiosDeHistoria) falto.push(`al volver a pensar, la historia cambió: ${c}`);

  // qué habría que cambiar
  const cambiar = [];
  if (plan.medido && plan.rechazos >= RECHAZOS_PATRON) {
    const arch = plan.archivos.slice(0, 4).map(([a]) => a).join(', ');
    if (plan.lente_principal === 'suposicion-falsa') {
      cambiar.push(`que la historia diga, antes del plan, cómo funciona hoy el código que toca${arch ? ` (${arch})` : ''}: qué devuelve, quién lo llama y qué no se puede romper. Los ${plan.rechazos} rechazos fueron el plan suponiendo mal eso`);
    } else if (plan.lente_principal === 'cambio-de-historia') {
      cambiar.push(`que la historia cierre su alcance: el plan la cambió ${plan.rechazos} veces`);
    } else {
      cambiar.push(`mirar los ${plan.rechazos} rechazos del plan${arch ? ` (${arch})` : ''} y llevar lo que se repite a la historia`);
    }
    cambiar.push(`a la ${RECHAZOS_PATRON}.ª revisión del plan con hallazgos nuevos, parar y completar o partir la historia en vez de otra vuelta`);
  }
  if (vueltas !== null && vueltas > VUELTAS_PATRON) cambiar.push(`${vueltas} vueltas de revisores: ver qué encontró cada una después de la primera y si la historia lo podía haber pedido`);
  for (const f of frenos.filter((x) => x.veces >= FRENOS_PATRON)) cambiar.push(`el freno ${f.nombre} frenó ${f.veces} veces: mirar si son falsos positivos o si el mensaje no decía cómo seguir`);
  const espera = trabado.find((p) => p.espera && p.ms >= ESPERA_LARGA_MS);
  if (espera) {
    const p = espera.paso === 'approve-plan' && plan.mayor_pausa ? `; la pausa más larga entre dos revisiones fue de ${duracion(plan.mayor_pausa.ms)}` : '';
    cambiar.push(`«${espera.nombre}» estuvo abierto ${duracion(espera.ms)}${p}: si la historia llega completa, el plan no espera a la persona entre vueltas`);
  }
  if (total !== null && estimado && total >= FACTOR_ESTIMADO * estimado) cambiar.push(`duró ${Math.round(total / estimado)} veces lo estimado (${duracion(total)} contra ${duracion(estimado)}): la estimación no vio el tamaño real`);

  return { historia: String(m.storyId), volcado: v.archivo, total_ms: total, estimado_ms: estimado, trabado, plan, vueltas_revisores: vueltas, frenos, falto, cambiar };
}

/** El informe en texto, para la persona. */
function texto(inf) {
  const r = [];
  r.push(`Informe de la ejecución de la ${inf.historia} — ${duracion(inf.total_ms)} en total${inf.estimado_ms ? `, estimada en ${duracion(inf.estimado_ms)}` : ''}`);
  r.push('', 'Dónde se trabó');
  if (!inf.trabado.length) r.push('  · ningún paso se llevó más del 15 % del tiempo, o los pasos no están medidos');
  for (const p of inf.trabado) r.push(`  · ${p.nombre}: ${duracion(p.ms)} (${p.parte} %)${p.espera ? ', espera de la persona' : ''}${p.medida ? '' : ', estimado'}`);
  r.push('', 'Qué le faltó a la historia');
  for (const f of inf.falto) r.push(`  · ${f}`);
  for (const e of inf.plan.ejemplos) r.push(`      p. ej.: ${e}`);
  r.push('', 'Qué habría que cambiar');
  if (!inf.cambiar.length) r.push('  · nada que se repita lo bastante para recomendarlo');
  for (const c of inf.cambiar) r.push(`  · ${c}`);
  return `${r.join('\n')}\n`;
}

function main(argv) {
  const pos = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--state');
  const i = argv.indexOf('--state');
  const stateDir = i >= 0 ? argv[i + 1] : (() => { try { return require(path.join(LIB, 'state-dir.js')).stateDir(os.homedir()); } catch (_) { return path.join(os.homedir(), '.tycon', 'state'); } })();
  if (!pos[0]) { process.stderr.write('uso: node scripts/metrics/run-report.js <carpeta de la ejecución | volcado.json> [--json] [--state <dir>]\n'); return 2; }
  const inf = informe({ runDir: pos[0], stateDir });
  if (!inf) { process.stderr.write(`run-report: no encontré el volcado de una ejecución (timing-dump-*.json) en ${pos[0]}\n`); return 2; }
  process.stdout.write(argv.includes('--json') ? `${JSON.stringify(inf, null, 2)}\n` : texto(inf));
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { informe, texto, volcadoDe };
