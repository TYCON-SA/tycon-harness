'use strict';
/**
 * bash-gate-cd-folders.js — los destinos relativos de un comando con un `cd` que el freno de escrituras no sigue
 * (T-1054).
 *
 * Con un `cd` que el lector no sigue (lo de antes no es sólo de programas que leen, adentro de un paréntesis o de un
 * bucle, detrás de un `||`), un destino relativo puede caer en la carpeta de la sesión o en la del `cd`, y
 * `carpetasDelComando` las da todas. El freno decide con una sola: `protegidosEnOtrasCarpetas` da los destinos que caen
 * en una zona protegida (el estado, el árbol instalado) desde cualquiera de las otras, para que también se juzguen.
 * `trasCdSinResolver` da, por cada `cd` a una carpeta que no se resuelve, cada destino relativo de después pegado a esa
 * carpeta tal cual (`$T/$NOSE/a.txt`): el freno lo lee como un destino sin resolver, que frena si nombra la casa o el
 * arnés y si no pasa, como cualquier destino con una variable que no se sabe (límite aceptado, A215).
 */
const path = require('path');

const esRelativa = (v) => !path.isAbsolute(v) && !/^~/.test(v) && !/^[A-Za-z]:[\\/]/.test(v);
// tope de destinos armados por comando: un comando con miles de `cd` no hace crecer la lectura sin fin
const TOPE = 200;

/** Los destinos relativos de `texto`, con las variables de `raw`; si alguno no se lee, los que el lector sí ve. */
function relativos(raw, texto) {
  const { relativosDe } = require('./bash-gate-commands.js');
  const r = relativosDe(raw, texto);
  if (r) return r;
  const { expandirRuta } = require('./command-vars.js');
  const { extractWriteTargets } = require('./bash-gate-targets.js');
  return extractWriteTargets(texto, { keep: () => true }).filter((t) => esRelativa(String(expandirRuta(raw, t).valor)));
}

/**
 * Los destinos relativos de `cmd` que, resueltos desde alguna de `carpetas` que no es `cwd`, caen donde `protegido` dice
 * (rutas absolutas, sin repetir). Con una sola carpeta, ninguno.
 */
function protegidosEnOtrasCarpetas(cmd, carpetas, cwd, protegido) {
  const otras = (carpetas || []).filter((c) => c && c !== cwd);
  if (!otras.length) return [];
  const { expandirRuta } = require('./command-vars.js');
  const { resolveTarget } = require('./bash-gate-expansions.js');
  const out = [];
  for (const t of relativos(cmd, cmd).slice(0, TOPE)) {
    const v = expandirRuta(cmd, t).valor;
    for (const c of otras) {
      const abs = resolveTarget(v, c, process.platform, { homeVariable: true });
      if (!out.includes(abs) && protegido(abs)) out.push(abs);
    }
  }
  return out;
}

/** Por cada `cd` a una carpeta que no se resuelve, cada destino relativo de después pegado a ella: `<carpeta>/<destino>`. */
function trasCdSinResolver(cmd) {
  const s = String(cmd || '');
  if (!/\bcd\b/.test(s) || !/[$`]/.test(s)) return [];
  const { expandirRuta } = require('./command-vars.js');
  const out = [];
  for (const m of s.matchAll(/\bcd[ \t]+(?:'([^']*)'|"([^"]*)"|([^\s;&|()<>'"`]+))/g)) {
    const tok = m[1] ?? m[2] ?? m[3];
    // (entre comillas simples no se expande nada: la carpeta es ese texto)
    if (!tok || tok.startsWith('-') || m[1] !== undefined) continue;
    const fin = m.index + m[0].length;
    if (!expandirRuta(s.slice(0, fin), tok).sinResolver.length && !/\$\(|`/.test(tok)) continue;
    for (const r of relativos(s, s.slice(fin))) {
      if (out.length >= TOPE) return out;
      out.push(`${tok.replace(/[\\/]+$/, '')}/${r}`);
    }
  }
  return out;
}

module.exports = { protegidosEnOtrasCarpetas, trasCdSinResolver };
