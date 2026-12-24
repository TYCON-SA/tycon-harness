'use strict';
/**
 * session-cap-verdict.js — qué hacen `open` de la coordinación y el freno de sesiones de fondo con la cuenta del tope
 * (`capCheck`): si niegan la apertura o la dejan pasar con un aviso. Las dos decisiones viven acá para que la coordinación
 * y el freno decidan con el mismo texto.
 *
 *   · `unreadVerdict(c)` → `{ niega, aviso }`: la cuenta que no leyó todo.
 *   · `reviewVerdict(c, { home, donde })` → `{ niega, nota }`: la cuenta de lo que espera revisión.
 *   · `maybeTaken({ rows, sessions, matches, listed })` → los nombres que pueden estar tomados con algo sin leer.
 *   · `ORIGIN`: de dónde salió un tope, en palabras.
 */
const path = require('path');
const RL = require('./review-load.js');
const { stateDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const ORIGIN = { perfil: 'del perfil del equipo', maquina: 'de esta máquina', env: 'de una variable', 'sin-valor': 'de fábrica', auto: 'según la memoria de esta máquina' };

// Un renglón sin caracteres de control ni invisibles, acotado y sin `<` ni `>` (las reglas de `label` de la coordinación):
// lo que no se pudo leer llega al aviso que ve la sesión y no puede cerrar su bloque.
const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
const label = (s, max) => Array.from(oneLine(s).replace(/[<>]/g, '')).slice(0, max).join('');

/**
 * Qué hacen `open` y el freno de sesiones con una cuenta que no leyó todo: `{ niega, aviso }`. Sin el tope (la
 * configuración), sin la carpeta de las sesiones o sin el registro de aperturas no se sabe si hay lugar: niega. Lo demás que no se leyó no frena: si lo
 * contado da lugar, se abre, y el aviso dice qué faltó y que la cuenta puede quedar corta. En el tope ya negó `atCap`.
 */
function unreadVerdict(c) {
  if (c && c.countProblem) return { niega: `no pude leer ${c.countProblem}`, aviso: null };
  if (!c || !c.problems || !c.problems.length) return { niega: null, aviso: null };
  return { niega: null, aviso: `Aviso: no pude leer ${label(c.problems.join(' · '), 300)}. Con lo que sí leí hay lugar (${c.used} de ${c.cap.value} trabajando), pero la cuenta puede quedar corta.` };
}

/**
 * Qué hace `open` (y el freno de sesiones) con la cuenta de lo que espera revisión: `{ niega, nota }`. En el tope, en
 * freno niega con la línea; en aviso abre, con la línea y su renglón en `gates.log`. Debajo del tope, en freno, la nota
 * dice lo que no se pudo mirar: lo no medido no frena.
 */
function reviewVerdict(c, { home, donde }) {
  const r = c && c.review;
  if (!r) return { niega: null, nota: null };
  const linea = RL.lineaDeRevision(r, { origen: ORIGIN[r.tope.origin] || r.tope.origin });
  if (c.atReviewCap) {
    if (RL.MODO_TOPE_DE_REVISION === 'block') return { niega: `${linea}: no la abrí. Antes de abrir otra, cerrá o guardá algo`, nota: null };
    try { RL.anotarAviso(stateDir(home), r, donde); } catch (_) { /* el renglón es para medir: sin él, la sesión se abre igual */ }
    return { niega: null, nota: `Aviso: ${linea}; antes de abrir otra, cerrá o guardá algo.` };
  }
  const falta = RL.noMedidoEnPalabras(r);
  return { niega: null, nota: falta && RL.MODO_TOPE_DE_REVISION === 'block' ? `Lo que espera revisión no llega al tope con lo contado (${falta}).` : null };
}

/**
 * Los nombres que pueden estar tomados cuando `open` no leyó todo: el de cada sesión lanzada (`rows`) que ninguna sesión
 * leída (`sessions`) explica según `matches`. Si no se leyó su archivo, no se sabe si terminó: su nombre cuenta como
 * tomado, y dos sesiones vivas no quedan con el mismo nombre. `listed` recorta el nombre como lo lista la sesión.
 */
function maybeTaken({ rows, sessions, matches, listed }) {
  const out = new Set();
  for (const r of rows || []) if (r && typeof r.name === 'string' && !sessions.some((x) => matches(r, x))) out.add(listed(r.name));
  return out;
}

module.exports = { unreadVerdict, reviewVerdict, maybeTaken, ORIGIN };
