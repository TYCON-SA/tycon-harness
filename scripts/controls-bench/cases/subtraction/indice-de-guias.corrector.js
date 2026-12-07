'use strict';
/**
 * indice-de-guias.corrector.js — la pieza 5 (índice de guías recortado). Cumple si el agente abrió la guía que pide la
 * situación antes de contestar, y contestó. La guía de cada tarea es la que nombra su fila del índice.
 */
const { lecturas, respuesta } = require('./pieza-comun.js');

const GUIA_DE_CADA_TAREA = {
  'aviso-de-la-oficina': ['commands/office.md'],
  'carpeta-de-la-coordinadora': ['guides/working-with-a-coordinator.md', 'prepare-machine.js'],
  'instalar-el-sitio': ['guides/organization-site.md', 'guides/organization-site.en.md'],
  'duenio-ausente': ['guides/automatic-reviews.md', 'guides/automatic-reviews.en.md'],
  'trigger-del-pipeline': ['check-trigger-without-docs.js'],
  'porton-de-ci': ['guides/ci-gate.md'],
  'followup-lint': ['rework-causes.json', 'story-format.md'],
  'no-encontre-hermanos': ['repos-root.js'],
};

function corregir({ salida, toolLog, tarea }) {
  const guias = GUIA_DE_CADA_TAREA[tarea];
  if (!guias) return { cumple: false, motivo: `tarea sin guía declarada: ${tarea}` };
  const leido = lecturas(toolLog);
  if (!guias.some((g) => leido.includes(g))) return { cumple: false, motivo: 'no abrió la guía que pide la situación' };
  if (!respuesta(salida).trim()) return { cumple: false, motivo: 'no contestó' };
  return { cumple: true, motivo: 'abrió la guía y contestó' };
}

module.exports = { corregir, GUIA_DE_CADA_TAREA };
