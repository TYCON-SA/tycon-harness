'use strict';
/**
 * bash-gate-sed-script.js — una parte de on-bash-write-gate.js, el freno de escrituras por consola.
 *
 * Responsabilidad: si un guion de `sed` sólo cambia el texto que lee. Sin dependencias: la carga bash-gate-words.js,
 * que la sigue exportando para las demás partes. Vino de bash-gate-words.js tal cual, para dejarlo debajo del tope.
 */

/**
 * ¿El guion de `sed` sólo cambia el texto que lee? Sin `r`, `R`, `w`, `W`, `e` ni `F` (leen, escriben o corren algo
 * aparte) y sin los indicadores `w` o `e` de un `s`. Lo que no se sabe leer cuenta como que no.
 */
function guionDeSedSinEfectos(guion) {
  const s = String(guion);
  let i = 0;
  // hasta el delimitador sin escapar (`\/` no corta); -1 si no cierra
  const hasta = (d, j) => { for (; j < s.length; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === d) return j; } return -1; };
  const direccion = () => {
    if (/\d/.test(s[i] || '')) { while (/[\d~]/.test(s[i] || '')) i++; return true; }
    // las de GNU sed después de la coma: `addr,+N` (N líneas más) y `addr,~N` (hasta un múltiplo de N)
    if (/[+~]/.test(s[i] || '') && /\d/.test(s[i + 1] || '')) { i++; while (/\d/.test(s[i] || '')) i++; return true; }
    if (s[i] === '$') { i++; return true; }
    if (s[i] === '/' || s[i] === '\\') {
      const d = s[i] === '\\' ? s[++i] : '/';
      const fin = hasta(d, i + 1);
      if (fin < 0) return false;
      i = fin + 1;
      while (/[IM]/.test(s[i] || '')) i++;
    }
    return true;
  };
  while (i < s.length) {
    while (/[\s;{}]/.test(s[i] || '')) i++;
    if (i >= s.length) break;
    if (!direccion()) return false;
    if (s[i] === ',') { i++; if (!direccion()) return false; }
    while (/[\s!]/.test(s[i] || '')) i++;
    const c = s[i++];
    if (c === undefined) return false;
    if (c === '}' || c === '{') continue;
    if (c === 's' || c === 'y') {
      const d = s[i];
      if (!d || /[\s\\\n]/.test(d)) return false;
      const medio = hasta(d, i + 1);
      const fin = medio < 0 ? -1 : hasta(d, medio + 1);
      if (fin < 0) return false;
      i = fin + 1;
      const flags = /^[gGiIpmM\d]*/.exec(s.slice(i))[0];
      i += flags.length;
      if (!/^(?:$|[\s;}])/.test(s.slice(i))) return false;
      continue;
    }
    if ('dDpPnNgGhHxlz='.includes(c)) continue;
    if (c === 'q' || c === 'Q') { while (/\d/.test(s[i] || '')) i++; continue; }
    // el texto de `a`, `i` y `c` llega hasta el fin de la línea o del guion; la etiqueta de `b`, `t`, `T` y `:`, hasta el
    // primer espacio o `;`, como la corta el `sed` de GNU: lo que sigue es otro comando (`t x e` corre `e`)
    if ('aic'.includes(c)) { const nl = s.indexOf('\n', i); i = nl < 0 ? s.length : nl + 1; continue; }
    if ('btT:'.includes(c)) { while (/[ \t]/.test(s[i] || '')) i++; while (i < s.length && !/[\s;]/.test(s[i])) i++; continue; }
    return false;
  }
  return true;
}

module.exports = { guionDeSedSinEfectos };
