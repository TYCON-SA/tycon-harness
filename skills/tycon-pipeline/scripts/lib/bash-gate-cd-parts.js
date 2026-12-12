'use strict';
// Las partes de un comando que empieza con un `cd` (las usa bash-gate-records.js) y las carpetas donde puede correr lo que
// el comando nombra después de cambiar de carpeta de un modo que no se sigue (las usa el lector de guiones de
// bash-gate-scripts.js). Vive aparte para que esos módulos queden debajo del tope de tamaño.
const path = require('path');
const { quitarCuerposDeHeredoc } = require('./bash-gate-targets.js');
const { resolveTarget } = require('./bash-gate-expansions.js');

/**
 * Las dos partes de un comando que empieza con un `cd` (o `pushd`, `chdir`) encadenado con `&&`: `antes`, lo que va
 * encadenado con `&&` o `|` desde el `cd`, y `despues`, desde el primer separador que puede correr algo en la carpeta de
 * partida (un `;`, un salto de línea, `||`, un `&` suelto, un paréntesis, llaves o una comilla invertida fuera de
 * comillas). Lo de `antes` corre sólo en la carpeta del `cd`, porque si el `cd` falla el `&&` corta; lo de `despues`
 * puede correr en la de partida. `despues` vacío: todo corre después del `cd`. null si no empieza así.
 */
function partesDelCd(cmd) {
  const s = quitarCuerposDeHeredoc(String(cmd));
  if (!/^\s*(?:builtin\s+)?(?:cd|pushd|chdir)\s/.test(s)) return null;
  let q = null;
  let encadenado = false;
  const corte = (i) => (encadenado ? { antes: s.slice(0, i), despues: s.slice(i) } : null);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && q !== "'") { i++; continue; }
    if (q) { if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '&' && s[i + 1] === '&') { encadenado = true; i++; continue; }
    if (c === '|' && s[i + 1] === '|') return corte(i);
    // el primer separador es el `&&` del cd: `cd d | x` corre el cd en otro proceso
    if (c === '|') { if (!encadenado) return null; continue; }
    if (c === ';' || c === '\n' || c === '\r' || c === '(' || c === ')' || c === '{' || c === '}' || c === '`') return corte(i);
    // `2>&1`, `>&2`, `&>archivo` y `|&` son redirecciones, no un `&` que manda al fondo
    if (c === '&' && !/[>&|]/.test(s[i - 1] || '') && s[i + 1] !== '>') return corte(i);
  }
  return encadenado ? { antes: s, despues: '' } : null;
}

// un cambio de carpeta: `cd`, `pushd`, `popd`, `chdir` (con su carpeta o sin ella), la carpeta de `env -C`, `sudo -D`
// o `--chdir`, y el `-execdir` de `find`, que corre en la carpeta de cada cosa que encuentra
// una palabra del shell, con sus comillas: `"my dir"` es una sola
const PALABRA = String.raw`(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s;&|()<>'"\\])+`;
// un cambio de carpeta: `cd`, `pushd`, `popd`, `chdir` (con su carpeta o sin ella), la carpeta de `env -C`, `sudo -D`
// o `--chdir`, y el `-execdir` de `find`, que corre en la carpeta de cada cosa que encuentra
const CAMBIO_DE_CARPETA = new RegExp(String.raw`(?:^|[\s;&|({])(?:(cd|pushd|popd|chdir)(?=[\s;&|)}]|$)(?:[ \t]+(${PALABRA}))?|(env|sudo)\b[^;&|\n]*?[ \t](?:-C|-D|--chdir)(?:=|[ \t]+)(${PALABRA})|find\b((?:[ \t]+(?!-)${PALABRA})*)[^;&|\n]*?[ \t]-execdir\b)`, 'g');
// lo que el shell ve como un cambio de carpeta aunque lo escriba raro (`c\d`, `c''d`)
const NOMBRA_UN_CAMBIO = /(?:^|[^\w$-])(?:cd|pushd|popd|chdir)(?![\w-])/g;
// una carpeta que se lee tal cual: sin variables, comodines, llaves, barras invertidas ni las formas de la pila (`~-`,
// `-2`, `+1`); `--`, `-L` o `-P` delante no dejan saber cuál es
const RUTA_LISA = /^(?:~(?=\/|$))?[^$`*?[\]{}\\~]*$/;

/**
 * Las carpetas donde puede correr un guion nombrado por su ruta relativa en `textos` (el comando y lo que corre adentro),
 * partiendo de `base`. `dudoso` cuando el comando cambia de carpeta de un modo que el lector no sigue: dos cambios o más
 * en un mismo texto (`cd sub && cd .. && node ./y.js`, `cd -`), un shell hijo que arranca en otra carpeta (`env -C`,
 * `sudo -D`) o un `find -execdir`. Ahí el guion se lee en cada una de `carpetas`, no sólo en la primera donde aparece: uno
 * inocente en una no tapa al que corre en otra. Leer de más sólo puede frenar de más. `sinResolver`: alguna carpeta no
 * se pudo leer (una variable, un comodín, `cd` solo, `cd --`, `c\d`…) y la lista puede estar incompleta. Una función del
 * perfil que cambia de carpeta sin nombrarla no se ve (`take sub`).
 */
function carpetasPosibles(textos, base) {
  const carpetas = new Set([base]);
  let cambios = 0;
  let siempre = false;
  let sinResolver = false;
  const a = (crudo, desde) => {
    const dir = String(crudo || '').replace(/'([^']*)'|"([^"]*)"/g, (m, x, y) => (x ?? y));
    if (!dir || /^-./.test(dir) || /^[+-]\d+$/.test(dir) || !RUTA_LISA.test(dir) || /['"]/.test(dir)) { sinResolver = true; return null; }
    return resolveTarget(dir, desde, process.platform, { homeVariable: true });
  };
  for (const crudo of textos) {
    const t = quitarCuerposDeHeredoc(String(crudo));
    let previa = base;
    let enEste = 0;
    for (const m of t.matchAll(CAMBIO_DE_CARPETA)) {
      enEste++;
      if (m[1]) {
        // `cd -` y `popd` vuelven a una carpeta ya nombrada (la de partida es la más probable); `cd` solo va a la casa,
        // que no está en la lista
        if (!m[2] && m[1] !== 'popd') sinResolver = true;
        if (!m[2] || m[2] === '-' || m[1] === 'popd') { siempre = true; previa = base; continue; }
        const d = a(m[2], previa);
        if (d) { carpetas.add(d); const desdeBase = a(m[2], base); if (desdeBase) carpetas.add(desdeBase); }
        previa = d || previa;
      } else if (m[3]) {
        siempre = true;
        for (const d of [a(m[4], previa), a(m[4], base)]) if (d) carpetas.add(d);
      } else {
        // `-execdir` corre en la carpeta de lo que encuentra: la de partida de `find`, su carpeta de arriba y la base
        siempre = true;
        for (const w of String(m[5] || '').match(new RegExp(PALABRA, 'g')) || []) {
          const d = a(w, previa);
          if (d) { carpetas.add(d); carpetas.add(path.dirname(d)); }
        }
      }
    }
    // un cambio escrito de un modo que la expresión no lee (`c\d sub`, `c''d sub`): el shell lo junta, y la lista no está
    // completa
    const contar = (x) => (x.match(NOMBRA_UN_CAMBIO) || []).length;
    if (contar(t.replace(/['"\\]/g, '')) > contar(t.replace(/['"\\]/g, ' '))) { sinResolver = true; siempre = true; }
    // y una redirección entre el cambio y su carpeta (`cd 2>/dev/null otra`, `cd>/dev/null otra`): la carpeta no es la
    // palabra que sigue
    if (/(?:^|[^\w$-])(?:cd|pushd|popd|chdir)[ \t]*(?:\d*|&)[<>]/.test(t)) { sinResolver = true; siempre = true; }
    cambios = Math.max(cambios, enEste);
  }
  return { dudoso: siempre || cambios > 1, carpetas: [...carpetas], sinResolver };
}

module.exports = { partesDelCd, carpetasPosibles };
