'use strict';
/**
 * validator-verdict.js — el renglón `Veredicto:` con que el validador de stories cierra cada informe.
 *
 * Por qué existe: qué encontró cada lanzamiento de `tycon-story-validator` sólo se sabe leyendo su
 * informe con un modelo. Sin un renglón legible
 * por una máquina, lo que encuentra en cada fase no deja rastro, y el pipeline no puede saber en el
 * momento si sus dos últimas validaciones salieron limpias.
 *
 * Contrato del renglón (lo escribe el agente; `agents/tycon-story-validator.md`):
 *   Veredicto: limpio
 *   Veredicto: hallazgos (VAL-C8, VAL-W15) · bloquea: sí
 *
 * 🔴 Nunca se infiere «limpio» de la prosa: sin renglón es `sin_veredicto`, y eso no es limpio.
 * 🔴 Gana el ÚLTIMO renglón: un informe puede citar el formato más arriba.
 * 🔴 `limpio` con un identificador de regla es `inconsistente`: el informe dice dos cosas.
 *
 * Los revisores de código cierran con el mismo renglón (`agents/tycon-plugin-security-basics.md`, «el último renglón
 * es SIEMPRE el veredicto»), con reglas de cualquier revisor, una vez por hallazgo, y una parte `resueltos (…)` que no
 * son hallazgos de hoy: `veredictoDeRevisor`. Cada corrida guarda los dos por lanzamiento, para medir cuánto se pisan
 * los revisores entre sí y con el pase adversarial.
 *
 * Consumidores: `scripts/metrics/reviewers-cost.js` (constancia por lanzamiento y por fase, y la
 * decisión de los re-loops en `pipeline.js` de agent-skills) y `scripts/controls-bench/advisor-runner.js`
 * (`expect_veredicto`). Un solo parse: dos copias se separan solas.
 */

const RENGLON = /^[\s>]*[*_`]*\s*veredicto\s*[*_`]*\s*:\s*[*_`]*\s*(.*)$/i;
// las del validador y las del revisor de historias (`agents/tycon-story-adversarial-reviewer.md`), que cierra igual
const REGLA = /\b(?:VAL|SADV)-[CW]\d+\b/gi;

/** Minúsculas y sin tildes, para comparar palabras sin depender de cómo se tipearon. */
function plano(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Lee el veredicto de un informe.
 * @param {string} texto
 * @returns {{ estado: 'limpio'|'hallazgos'|'inconsistente'|'sin_veredicto', reglas: string[], bloquea: boolean|null }}
 */
function veredictoDe(texto) {
  if (typeof texto !== 'string' || !texto) return { estado: 'sin_veredicto', reglas: [], bloquea: null };
  let ultimo = null;
  for (const renglon of texto.split(/\r?\n/)) {
    const m = renglon.match(RENGLON);
    if (m) ultimo = m[1];
  }
  if (ultimo === null) return { estado: 'sin_veredicto', reglas: [], bloquea: null };
  const reglas = [...new Set((ultimo.match(REGLA) || []).map((r) => r.toUpperCase()))];
  const valor = plano(ultimo).replace(/[*_`]/g, '').trim();
  if (/^limpio\b/.test(valor)) {
    return reglas.length
      ? { estado: 'inconsistente', reglas, bloquea: null }
      : { estado: 'limpio', reglas: [], bloquea: false };
  }
  if (/^hallazgos\b/.test(valor)) {
    const b = valor.match(/bloquea\s*:\s*(si|no)\b/);
    return { estado: 'hallazgos', reglas, bloquea: b ? b[1] === 'si' : null };
  }
  return { estado: 'inconsistente', reglas, bloquea: null };
}

// una regla de cualquier revisor, crítica o de aviso, con su número de sección y su sufijo de letra: SEC-C1, SEC-W2,
// DODRT-C5.1, TEST-C1b. El sufijo se deja como viene: TEST-C1b y TEST-C1B no son la misma regla del catálogo.
const REGLA_REVISOR = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[CW]\d+(?:\.\d+)?[a-z]?(?![\w.-]*\w)/g;
const RESUELTOS = /·?\s*resueltos\s*\(([^)]*)\)/i;

/**
 * Lee el veredicto con que cierra un revisor de código.
 * `reglas`: las de los hallazgos de hoy, sin repetir; `hallazgos`: cuántos, contando cada regla las veces que el
 * renglón la nombra; `resueltos`: las de la vuelta anterior que confirma arregladas, que no cuentan como hallazgos.
 * Las mismas reglas que `veredictoDe`: gana el último renglón, sin renglón es `sin_veredicto`, y «limpio» con una
 * regla de hoy es `inconsistente`. Además, «hallazgos» sin ninguna regla de hoy también es `inconsistente`: dice que
 * encontró algo y no dice qué.
 * 🔴 `hallazgos` es una cuenta medida sólo con un renglón válido (limpio, o hallazgos con sus reglas). Sin renglón, o
 * con uno inconsistente, es null: nunca 0, que se sumaría como «no encontró nada».
 * @param {string} texto
 * @returns {{ estado: 'limpio'|'hallazgos'|'inconsistente'|'sin_veredicto', reglas: string[], hallazgos: number|null, bloquea: boolean|null, resueltos: string[] }}
 */
function veredictoDeRevisor(texto) {
  const vacio = { estado: 'sin_veredicto', reglas: [], hallazgos: null, bloquea: null, resueltos: [] };
  if (typeof texto !== 'string' || !texto) return vacio;
  let ultimo = null;
  for (const renglon of texto.split(/\r?\n/)) {
    const m = renglon.match(RENGLON);
    if (m) ultimo = m[1];
  }
  if (ultimo === null) return vacio;
  const r = ultimo.match(RESUELTOS);
  const resueltos = r ? [...new Set(r[1].match(REGLA_REVISOR) || [])] : [];
  const hoy = r ? ultimo.replace(RESUELTOS, '') : ultimo;
  const todas = hoy.match(REGLA_REVISOR) || [];
  const reglas = [...new Set(todas)];
  const valor = plano(hoy).replace(/[*_`]/g, '').trim();
  if (/^limpio\b/.test(valor)) {
    return todas.length
      ? { estado: 'inconsistente', reglas, hallazgos: null, bloquea: null, resueltos }
      : { estado: 'limpio', reglas: [], hallazgos: 0, bloquea: false, resueltos };
  }
  if (/^hallazgos\b/.test(valor) && todas.length) {
    const b = valor.match(/bloquea\s*:\s*(si|no)\b/);
    return { estado: 'hallazgos', reglas, hallazgos: todas.length, bloquea: b ? b[1] === 'si' : null, resueltos };
  }
  return { estado: 'inconsistente', reglas, hallazgos: null, bloquea: null, resueltos };
}

module.exports = { veredictoDe, veredictoDeRevisor };
