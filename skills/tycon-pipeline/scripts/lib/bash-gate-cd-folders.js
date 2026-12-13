'use strict';
/**
 * bash-gate-cd-folders.js — las carpetas de los `cd` de un comando que el freno de escrituras no sigue (T-1054).
 *
 * `resolverCd` sigue un solo `cd` (el del principio, el de la forma mínima, el del medio). Con otro (detrás de un
 * programa que escribe, adentro de un paréntesis o de un bucle, detrás de un `||`, un `pushd`), un destino relativo de
 * después puede caer en la carpeta de la sesión o en la de ese `cd`. `carpetasPosibles` las da todas, y
 * `protegidosEnOtrasCarpetas` da los destinos que desde alguna de ellas caen en una zona protegida (el estado, el árbol
 * instalado), para que el freno los juzgue aunque decida con una sola. Cada `cd` alcanza hasta el `)` que cierra su
 * paréntesis o hasta el próximo `cd` de su mismo nivel que se resuelve: `(cd <arnés> && git log) > v.txt` escribe en la
 * carpeta de la sesión. `trasCdSinResolver` da, por cada `cd` a una carpeta que no se resuelve, cada destino relativo de
 * su alcance pegado a esa carpeta tal cual (`$T/$NOSE/a.txt`): el freno lo lee como un destino sin resolver, que frena si
 * nombra la casa o el arnés y si no pasa, como cualquier destino con una variable que no se sabe (límite aceptado, A215).
 *
 * Se leen `cd` y `pushd` con sus opciones (`-P`, `-L`, `--`), solos (van a la casa) y con la carpeta en un `$(…)`; fuera
 * de comillas, de comentarios y de los cuerpos de heredoc. `cd -` (la carpeta anterior) no se resuelve.
 */
const path = require('path');

const esRelativa = (v) => !path.isAbsolute(v) && !/^~/.test(v) && !/^[A-Za-z]:[\\/]/.test(v);
// tope de `cd` y de destinos armados por comando: un comando con miles no hace crecer la lectura sin fin
const TOPE = 200;
// una palabra del shell: comillas, un `$(…)` con un nivel de paréntesis adentro, o letras sueltas
const PALABRA = String.raw`(?:'[^']*'|"(?:[^"\\]|\\.)*"|\$\((?:[^()]|\([^()]*\))*\)|[^\s;&|()<>'"` + '`' + String.raw`])+`;
const CD = new RegExp(String.raw`(?<![\w./$-])(?:cd|pushd)(?=[\s;&|)]|$)((?:[ \t]+` + PALABRA + ')*)', 'g');

/** Los destinos relativos de `texto`, con las variables de `raw` (null si alguno no se lee). */
function relativosOnull(raw, texto) {
  return require('./bash-gate-commands.js').relativosDe(raw, texto);
}

/** Los destinos relativos de `texto`; si alguno no se lee, los que el lector sí ve. */
function relativos(raw, texto) {
  const r = relativosOnull(raw, texto);
  if (r) return r;
  const { expandirRuta } = require('./command-vars.js');
  const { extractWriteTargets } = require('./bash-gate-targets.js');
  return extractWriteTargets(texto, { keep: () => true }).filter((t) => esRelativa(String(expandirRuta(raw, t).valor)));
}

/**
 * Recorre `s` de `a` a `b` con la pila de paréntesis y de `case` (fuera de comillas y de comentarios): el `)` de un patrón
 * de `case` no cierra nada. `alCerrar(i)` recibe cada `)` que cierra un nivel abierto antes de `a`; si devuelve true, el
 * recorrido para. Devuelve la pila.
 */
function recorrer(s, a, b, alCerrar = null) {
  const pila = [];
  for (let i = a; i < b; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) return pila; i = j; continue; }
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; i = j; continue; }
    const enPalabra = i === 0 || /[\s;&|()]/.test(s[i - 1]);
    if (c === '#' && enPalabra) { const j = s.indexOf('\n', i); if (j < 0) return pila; i = j; continue; }
    const w = enPalabra && /^(case|esac)(?=[\s;&|)]|$)/.exec(s.slice(i, i + 5));
    if (w) {
      if (w[1] === 'case') pila.push('case');
      else { const k = pila.lastIndexOf('case'); if (k >= 0) pila.length = k; }
      i += 3;
      continue;
    }
    if (c === '(') pila.push('(');
    else if (c === ')') {
      if (pila[pila.length - 1] === '(') pila.pop();
      else if (pila[pila.length - 1] !== 'case' && alCerrar && alCerrar(i)) return pila;
    }
  }
  return pila;
}

/** Dónde termina lo que corre en la carpeta de un `cd` que termina en `desde`: el `)` que cierra su nivel, o el final. */
function finDelNivel(s, desde, inicio) {
  // afuera de todo paréntesis alcanza hasta el final
  if (!recorrer(s, 0, inicio).includes('(')) return s.length;
  let fin = s.length;
  recorrer(s, desde, s.length, (i) => { fin = i; return true; });
  return fin;
}

// lo que puede quedar entre dos `cd` de un nivel para que el segundo corra siempre (sin `&&`, `||`, condicionales ni
// bucles), y lo que puede seguir al segundo para que su carpeta quede (no en una tubería, no de fondo, sin `||`)
const CONDICIONAL = /&&|\|\||(?<![\w-])(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|select)(?![\w-])|[{}]/;
const CORRE_SIEMPRE_ANTES = /(?:^|[;\n])[ \t]*$/;
const QUEDA_DESPUES = /^[ \t]*(?:;|\n|&&|$)/;
// lo que vuelve a una carpeta de antes
const VUELVE = /(?<![\w./$-])(?:popd|cd[ \t]+-)(?=[\s;&|)]|$)/;

/** Las palabras de una carpeta sin las comillas ni los escapes, como las lee el shell. */
const sinComillas = (w) => w.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/g, (m, a, b, c) => (a !== undefined ? a : b !== undefined ? b.replace(/\\([$`"\\])/g, '$1') : c));

/**
 * Los `cd` que corren en `s` (el comando con los cuerpos de heredoc en blanco, las posiciones de `raw`):
 * `[{ tok, dirs, desde, hasta }]`. `dirs`, las carpetas adonde va (encadenada desde el `cd` anterior y desde la sesión),
 * vacía si no se resuelve; `desde`…`hasta`, el tramo de `raw` que corre en ella.
 */
function cdsDe(raw, s, baseCwd) {
  if (!/(?:cd|pushd)/.test(s)) return [];
  const { expandirRuta } = require('./command-vars.js');
  const { partidorComun, resolveTarget } = require('./bash-gate-expansions.js');
  const p = partidorComun();
  const fuera = p && p.posicionesFueraDeComillas(s);
  const out = [];
  let previa = baseCwd;
  for (const m of s.matchAll(CD)) {
    if (out.length >= TOPE) break;
    if (fuera && (!fuera(m.index) || fuera.esComentario(m.index))) continue;
    const palabras = [...m[1].matchAll(new RegExp(PALABRA, 'g'))].map((x) => x[0]);
    while (palabras.length && /^-./.test(palabras[0])) if (palabras.shift() === '--') break;
    const desde = m.index + m[0].length;
    // un `cd` solo va a la casa
    let tok = palabras.length ? palabras[0] : '~';
    // (entre comillas simples no se expande nada: si toda la palabra lo está, la carpeta es ese texto)
    const literal = /^(?:'[^']*'|[^$`'"\\])+$/.test(tok) && tok.includes("'");
    tok = sinComillas(tok);
    const dirs = [];
    if (tok !== '-' && !/\$\(|`/.test(tok)) {
      // (`~` es la casa de `$HOME`, también si el comando lo asignó antes; sin `$HOME` en el ambiente, la del sistema)
      const antes = raw.slice(0, desde);
      const conHome = literal ? null : expandirRuta(antes, tok.replace(/^~(?=[\\/]|$)/, '$HOME'));
      const ex = literal ? { valor: tok, sinResolver: [] } : conHome.sinResolver.length ? expandirRuta(antes, tok) : conHome;
      if (!ex.sinResolver.length) {
        previa = resolveTarget(ex.valor, previa, process.platform, { homeVariable: true });
        dirs.push(previa, resolveTarget(ex.valor, baseCwd, process.platform, { homeVariable: true }));
      }
    }
    out.push({ tok, literal, dirs, inicio: m.index, desde, hasta: finDelNivel(s, desde, m.index) });
  }
  // el próximo `cd` de su mismo nivel que se resuelve y corre siempre corta el alcance del anterior, salvo que después
  // algo vuelva a la carpeta de antes (`cd -`, `popd`)
  for (let i = 0; i < out.length; i++) {
    const otro = out.slice(i + 1).find((c) => c.hasta === out[i].hasta && c.dirs.length);
    if (!otro || /^pushd/.test(s.slice(otro.inicio))) continue;
    const entre = s.slice(out[i].desde, otro.inicio);
    if (CONDICIONAL.test(entre) || !CORRE_SIEMPRE_ANTES.test(entre) || !QUEDA_DESPUES.test(s.slice(otro.desde))) continue;
    if (VUELVE.test(s.slice(otro.desde, out[i].hasta))) continue;
    out[i].hasta = otro.desde;
  }
  return out;
}

/**
 * Las carpetas donde puede caer una escritura relativa de `raw`, con `r` la decisión de `resolverCd`: la de `r` sola,
 * salvo que un `cd` que no se sigue tenga un destino relativo en su alcance (o que `r` sea ambiguo). Ahí, la de la
 * sesión, la del `cd` del principio y la de cada `cd` que se resuelve.
 */
function carpetasPosibles(raw, r, baseCwd) {
  const { leadingCd } = require('./bash-gate-words.js');
  const { resolveTarget } = require('./bash-gate-expansions.js');
  const inicial = leadingCd(raw);
  const cds = cdsDe(raw, r.s, baseCwd);
  // el `cd` del principio que `resolverCd` siguió no cuenta
  const sinSeguir = r.forma === 'hoy' && inicial ? cds.slice(1) : cds;
  const conRelativos = (c) => { const x = relativosOnull(raw, raw.slice(c.desde, c.hasta)); return !x || x.length > 0; };
  if (r.forma !== 'ambiguo' && !sinSeguir.some(conRelativos)) return [r.dir];
  const out = [baseCwd];
  if (inicial) out.push(resolveTarget(inicial, baseCwd));
  for (const c of cds) out.push(...c.dirs);
  return [...new Set(out)];
}

/**
 * Los destinos relativos de `cmd` que caen donde `protegido` dice desde la carpeta de la sesión (`carpetas[0]`) o desde
 * la de un `cd` que los alcanza, cuando `carpetas` trae más de una. Rutas absolutas, sin repetir.
 */
function protegidosEnOtrasCarpetas(cmd, carpetas, cwd, protegido) {
  if (!carpetas || carpetas.length < 2) return [];
  const raw = String(cmd || '');
  const base = carpetas[0];
  const { expandirRuta } = require('./command-vars.js');
  const { resolveTarget } = require('./bash-gate-expansions.js');
  const { resolverCd } = require('./bash-gate-commands.js');
  const out = [];
  const juzgar = (texto, dirs) => {
    for (const t of relativos(raw, texto).slice(0, TOPE)) {
      const v = expandirRuta(raw, t).valor;
      for (const d of dirs) {
        const abs = resolveTarget(v, d, process.platform, { homeVariable: true });
        if (!out.includes(abs) && protegido(abs)) out.push(abs);
      }
    }
  };
  juzgar(raw, [base]);
  for (const c of cdsDe(raw, resolverCd(raw, base).s, base)) if (c.dirs.length) juzgar(raw.slice(c.desde, c.hasta), c.dirs);
  return out;
}

/** Por cada `cd` a una carpeta que no se resuelve, cada destino relativo de su alcance pegado a ella. */
function trasCdSinResolver(cmd) {
  const raw = String(cmd || '');
  if (!/(?:cd|pushd)/.test(raw) || !/[$`]/.test(raw)) return [];
  const { resolverCd } = require('./bash-gate-commands.js');
  const out = [];
  for (const c of cdsDe(raw, resolverCd(raw, process.cwd()).s, process.cwd())) {
    // (entre comillas simples no se expande nada, y `cd -` no nombra ninguna carpeta)
    if (c.dirs.length || c.literal || c.tok === '-') continue;
    for (const r of relativos(raw, raw.slice(c.desde, c.hasta))) {
      if (out.length >= TOPE) return out;
      out.push(`${c.tok.replace(/[\\/]+$/, '')}/${r}`);
    }
  }
  return out;
}

module.exports = { carpetasPosibles, protegidosEnOtrasCarpetas, trasCdSinResolver };
