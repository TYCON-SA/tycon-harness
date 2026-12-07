'use strict';
/*
 * flow.js — los datos de la vista «Flujo» de la oficina: el recorrido de una historia en cinco cajas (Validar, Planear,
 * Programar, Revisar, Cerrar), cuántas historias de esta máquina hay en cada una y cuáles esperan una de las tres firmas
 * del dueño: aprobar el plan, decidir los hallazgos y dar el sí para abrir el pull request. Las preguntas y los permisos sueltos no
 * cuentan como firma. Aparte, «Por empezar»: las historias listas de los proyectos sin ninguna sesión trabajándolas.
 *
 * No lee nada: recibe las ejecuciones que ya armó la foto (office.js, `buildOffice`), cada una con su paso. Sólo muestra.
 * Casos: scripts/tests/office-flow.test.js
 */
const path = require('path');

const { STEPS, CLOSE_STEP } = require(path.join(__dirname, '..', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));

// Cada caja con los pasos del pipeline que junta, por su nombre de máquina. Entre todas, cada paso una sola vez.
const BOXES = Object.freeze([
  { id: 'validar', nombre: 'Validar', pasos: ['start', 'validate-story'] },
  { id: 'planear', nombre: 'Planear', pasos: ['plan', 'approve-plan'] },
  { id: 'programar', nombre: 'Programar', pasos: ['implement', 'run-tests'] },
  { id: 'revisar', nombre: 'Revisar', pasos: ['reviewers', 'adversarial-pass', 'findings', 'live-check'] },
  { id: 'cerrar', nombre: 'Cerrar', pasos: ['prepare-commit', CLOSE_STEP.id] },
]);
const ALL_STEPS = [...STEPS, CLOSE_STEP];
const STEP_NAME = new Map(ALL_STEPS.map((s) => [s.id, s.name]));
const STEP_OF_NAME = new Map(ALL_STEPS.map((s) => [s.name, s.id]));
const BOX_OF_STEP = new Map(BOXES.flatMap((b) => b.pasos.map((p) => [p, b.id])));
const STEP_ORDER = new Map(ALL_STEPS.map((s, i) => [s.id, i]));

// Las tres firmas, con lo que se le dice al dueño de cada una y cómo se cuentan arriba.
const SIGNATURES = Object.freeze({
  plan: { espera: 'que apruebes el plan', una: 'una para aprobar un plan', varias: (n) => `${n} para aprobar planes` },
  hallazgos: { espera: 'que decidas los hallazgos', una: 'una para decidir hallazgos', varias: (n) => `${n} para decidir hallazgos` },
  // la tercera es el sí para ABRIR el pull request: todavía no hay ninguno que aprobar (T-534)
  pedido: { espera: 'tu sí para abrir el pull request', una: 'una para abrir un pull request', varias: (n) => `${n} para abrir pull requests` },
});

/** El nombre de máquina de un paso dicho por su nombre llano (el archivo de una sesión de Codex lo guarda así), o null. */
const stepIdOfName = (name) => STEP_OF_NAME.get(String(name || '')) || null;

/** «una para aprobar un plan, 2 para decidir hallazgos y una para abrir un pull request»; sin firmas, vacío. */
function signaturesLine(byKind) {
  const parts = Object.entries(SIGNATURES).filter(([k]) => byKind[k] > 0).map(([k, s]) => (byKind[k] === 1 ? s.una : s.varias(byKind[k])));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}` : parts.join('');
}

/**
 * Las cajas del flujo. `runs`: una por historia en curso de esta máquina, `{ titulo, quien, paso, ahora, firma }`: `paso`
 * es el nombre de máquina del paso en que va (sin paso, terminó la ejecución y va a «Cerrar»); `ahora`, lo que se dice en
 * lugar del paso cuando no hay uno; `firma`, una de las tres (`plan`, `hallazgos`, `pedido`) o nada. `porEmpezar`: las
 * tarjetas de historia sin sesión (`{ titulo, nota }`) y el aviso de su lectura; null si no se leyeron. `enKanban`: lo
 * que el kanban tiene en sus columnas, partido en lo que cuenta Flujo y lo que no (`flowTally` de office.js), para que la
 * vista diga que los números cierran: suma la caja «Sin pipeline» (el trabajo en curso sin ejecución del pipeline) y el
 * renglón de cada columna.
 */
function buildFlow({ runs = [], porEmpezar = null, enKanban = null } = {}) {
  const byKind = { plan: 0, hallazgos: 0, pedido: 0 };
  const cajas = BOXES.map((b) => ({ id: b.id, nombre: b.nombre, pasos: b.pasos.map((p) => STEP_NAME.get(p)), cantidad: 0, firmas: 0, historias: [] }));
  const order = new Map();
  for (const r of runs) {
    const boxId = r.paso ? BOX_OF_STEP.get(r.paso) : 'cerrar';
    const c = cajas.find((x) => x.id === boxId);
    if (!c) continue;
    const firma = r.firma && SIGNATURES[r.firma] ? r.firma : null;
    const h = { titulo: r.titulo || 'Sin título', quien: r.quien || '', paso: r.paso ? STEP_NAME.get(r.paso) : r.ahora || 'Terminó la ejecución' };
    if (firma) { h.firma = SIGNATURES[firma].espera; byKind[firma] += 1; c.firmas += 1; }
    order.set(h, r.paso ? STEP_ORDER.get(r.paso) : ALL_STEPS.length);
    c.historias.push(h);
    c.cantidad += 1;
  }
  // primero lo que espera tu firma; después, por el paso (el más avanzado arriba) y por quién la tiene
  for (const c of cajas) c.historias.sort((p, q) => Number(Boolean(q.firma)) - Number(Boolean(p.firma)) || order.get(q) - order.get(p) || p.quien.localeCompare(q.quien, 'es'));
  const firmas = byKind.plan + byKind.hallazgos + byKind.pedido;
  const flujo = { cajas, firmas, firmasLinea: signaturesLine(byKind) };
  if (porEmpezar) {
    const historias = (porEmpezar.cards || []).map((t) => ({ titulo: t.titulo, ...(t.nota ? { nota: t.nota } : {}) }));
    flujo.porEmpezar = { cantidad: historias.length, historias, ...(porEmpezar.nota ? { nota: porEmpezar.nota } : {}) };
  }
  if (enKanban) {
    const curso = enKanban.columnas.find((c) => c.id === 'curso');
    flujo.sinPipeline = { cantidad: enKanban.sinPipelineCuenta, trabajos: enKanban.sinPipeline.map((t) => ({ titulo: t.titulo, quien: t.quien })) };
    flujo.enCurso = { total: curso.total, conPipeline: curso.total - enKanban.sinPipelineCuenta };
    flujo.cierre = enKanban.columnas.map((c) => ({ id: c.id, nombre: c.nombre, total: c.total, delFlujo: c.delFlujo }));
  }
  return flujo;
}

module.exports = { BOXES, SIGNATURES, buildFlow, stepIdOfName, signaturesLine };
