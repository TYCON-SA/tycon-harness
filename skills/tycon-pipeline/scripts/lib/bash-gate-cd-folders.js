'use strict';
/**
 * bash-gate-cd-folders.js — las carpetas de los `cd` de un comando que el freno de escrituras no sigue (T-1054).
 *
 * `resolverCd` sigue un solo `cd` (el del principio, el de la forma mínima, el del medio). Con otro (detrás de un
 * programa que escribe, adentro de un paréntesis o de un bucle, detrás de un `||`, un `pushd`), un destino relativo de
 * después puede caer en la carpeta de la sesión o en la de ese `cd`. `carpetasPosibles` las da todas, y
 * `protegidosEnOtrasCarpetas` da los destinos que desde alguna de ellas caen en una zona protegida (el estado, el árbol
 * instalado), para que el freno los juzgue aunque decida con una sola. Cada `cd` alcanza el paréntesis que lo contiene
 * (desde el `cd`, o entero si el comando tiene un bucle o una función, que corren después lo escrito antes), o el comando
 * entero: `(cd <arnés> && git log) > v.txt` escribe en la carpeta de la sesión. Con una función definida, el comando
 * entero. Ningún `cd` corta el alcance de otro: puede fallar, no correr o deshacerse (`cd -`, `popd`, `$OLDPWD`). `trasCdSinResolver` da, por cada `cd` a una carpeta que no se resuelve, cada destino relativo de
 * su alcance pegado a esa carpeta tal cual (`$T/$NOSE/a.txt`): el freno lo lee como un destino sin resolver, que frena si
 * nombra la casa o el arnés y si no pasa, como cualquier destino con una variable que no se sabe (límite aceptado, A215).
 *
 * Se leen `cd` y `pushd` con sus opciones (`-P`, `-L`, `--`), solos (van a la casa) y con la carpeta en un `$(…)` o entre
 * comillas invertidas; fuera de comillas, de comentarios y de los cuerpos de heredoc. Una carpeta relativa se resuelve
 * desde la sesión y desde la de cada `cd` anterior. `cd -` (la carpeta anterior) no se resuelve.
 */
const path = require('path');

const esRelativa = (v) => !path.isAbsolute(v) && !/^~/.test(v) && !/^[A-Za-z]:[\\/]/.test(v);
// tope de `cd` y de destinos armados por comando: un comando con miles no hace crecer la lectura sin fin
const TOPE = 200;
// tope de carpetas posibles: cada una se relee en los frenos que recorren las carpetas del comando
const TOPE_CARPETAS = 32;
// un bucle o una función corren después lo escrito antes de un `cd`
const REPITE = /(?<![\w-])(?:for|while|until|select)(?![\w-])/;
const FUNCION = /(?:^|[\s;&|(){}])(?:function[ \t]+[\w.:-]+|[\w.:-]+[ \t]*\(\s*\))[ \t\n]*[{(]/;
// una palabra del shell: comillas, un `$(…)` con un nivel de paréntesis adentro, o letras sueltas
const PALABRA = String.raw`(?:'[^']*'|"(?:[^"\\]|\\.)*"|\$\((?:[^()]|\([^()]*\))*\)|` + '`[^`]*`|[^\\s;&|()<>\'"`' + String.raw`])+`;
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
 * Los paréntesis de `s` (también los de `$(…)`), como `[abre, cierra]`, fuera de comillas y de comentarios: el `)` de un
 * patrón de `case` no cierra nada, y uno sin cerrar llega hasta el final.
 */
function grupos(s) {
  const out = [];
  const pila = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) break; i = j; continue; }
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; i = j; continue; }
    const enPalabra = i === 0 || /[\s;&|()]/.test(s[i - 1]);
    if (c === '#' && enPalabra) { const j = s.indexOf('\n', i); if (j < 0) break; i = j; continue; }
    const w = enPalabra && /^(case|esac)(?=[\s;&|)]|$)/.exec(s.slice(i, i + 5));
    if (w) {
      if (w[1] === 'case') pila.push('case');
      else { const k = pila.lastIndexOf('case'); if (k >= 0) pila.length = k; }
      i += 3;
      continue;
    }
    if (c === '(') pila.push(i);
    else if (c === ')' && typeof pila[pila.length - 1] === 'number') out.push([pila.pop(), i]);
  }
  for (const a of pila) if (typeof a === 'number') out.push([a, s.length]);
  return out;
}

/** Las palabras de una carpeta sin las comillas ni los escapes, como las lee el shell. */
const sinComillas = (w) => w.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/g, (m, a, b, c) => (a !== undefined ? a : b !== undefined ? b.replace(/\\([$`"\\])/g, '$1') : c));

/**
 * Los `cd` que corren en `s` (el comando con los cuerpos de heredoc en blanco, las posiciones de `raw`):
 * `[{ tok, literal, dirs, desde, hasta }]`. `dirs`, las carpetas adonde puede ir (una relativa, desde la sesión y desde
 * cada carpeta de un `cd` anterior), vacía si no se resuelve. `desde`…`hasta`, el tramo de `raw` que puede correr en
 * ella: el paréntesis que la contiene entero, o el comando entero (un bucle o una función corren después lo escrito
 * antes; ningún `cd` corta a otro, porque puede fallar, no correr o deshacerse).
 */
function cdsDe(raw, s, baseCwd) {
  if (!/(?:cd|pushd)/.test(s)) return [];
  const { expandirRuta } = require('./command-vars.js');
  const { partidorComun, resolveTarget } = require('./bash-gate-expansions.js');
  const p = partidorComun();
  const fuera = p && p.posicionesFueraDeComillas(s);
  const gs = grupos(s);
  const repite = REPITE.test(s);
  const funcion = FUNCION.test(s);
  const out = [];
  const vistas = [baseCwd];
  let previa = baseCwd;
  for (const m of s.matchAll(CD)) {
    if (out.length >= TOPE) break;
    if (fuera && (!fuera(m.index) || fuera.esComentario(m.index))) continue;
    const palabras = [...m[1].matchAll(new RegExp(PALABRA, 'g'))].map((x) => x[0]);
    while (palabras.length && /^-./.test(palabras[0])) if (palabras.shift() === '--') break;
    const fin = m.index + m[0].length;
    // un `cd` solo va a la casa
    let tok = palabras.length ? palabras[0] : '~';
    // (entre comillas simples no se expande nada: si toda la palabra lo está, la carpeta es ese texto)
    const literal = /^(?:'[^']*'|[^$`'"\\])+$/.test(tok) && tok.includes("'");
    tok = sinComillas(tok);
    const dirs = [];
    if (tok !== '-' && !/\$\(|`/.test(tok)) {
      // (`~` es la casa de `$HOME`, también si el comando lo asignó antes; sin `$HOME` en el ambiente, la del sistema)
      const antes = raw.slice(0, fin);
      const conHome = literal ? null : expandirRuta(antes, tok.replace(/^~(?=[\\/]|$)/, '$HOME'));
      const ex = literal ? { valor: tok, sinResolver: [] } : conHome.sinResolver.length ? expandirRuta(antes, tok) : conHome;
      if (!ex.sinResolver.length) {
        // primero la encadenada desde el `cd` anterior, que es la que corre si todos andan
        for (const d of [previa, ...vistas]) {
          const x = resolveTarget(ex.valor, d, process.platform, { homeVariable: true });
          if (!dirs.includes(x)) dirs.push(x);
        }
        previa = dirs[0];
      }
    }
    for (const d of dirs) if (!vistas.includes(d) && vistas.length < TOPE_CARPETAS) vistas.push(d);
    // el paréntesis más de adentro que lo contiene; con una función definida, el comando entero (se la puede llamar
    // desde adentro de cualquier paréntesis)
    const g = funcion ? null : gs.filter(([a, b]) => a < m.index && m.index < b).sort((x, y) => y[0] - x[0])[0];
    const inicioDelNivel = g ? g[0] + 1 : 0;
    out.push({ tok, literal, dirs, desde: repite || funcion ? inicioDelNivel : fin, hasta: g ? g[1] : raw.length });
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
  const sinSeguir = (r.forma === 'hoy' && inicial) || r.forma === 'minima' ? cds.slice(1) : cds;
  const conRelativos = (c) => { const x = relativosOnull(raw, raw.slice(c.desde, c.hasta)); return !x || x.length > 0; };
  if (r.forma !== 'ambiguo' && !sinSeguir.some(conRelativos)) return [r.dir];
  // la carpeta que `resolverCd` eligió va primero: el freno decide con ella (el `cd` del principio que siguió)
  const out = [r.dir, baseCwd];
  if (inicial) out.push(resolveTarget(inicial, baseCwd));
  for (const c of cds) out.push(...c.dirs);
  // (con la carpeta de la sesión al lado, para `protegidosEnOtrasCarpetas`)
  return Object.defineProperty([...new Set(out)].slice(0, TOPE_CARPETAS), 'sesion', { value: baseCwd });
}

/**
 * Los destinos relativos de `cmd` que caen donde `protegido` dice desde una carpeta de `carpetas` que no es de un `cd`
 * (la de la sesión) o desde la de un `cd` que los alcanza, cuando `carpetas` (de `carpetasPosibles`) trae más de una.
 * Rutas absolutas, sin repetir.
 */
function protegidosEnOtrasCarpetas(cmd, carpetas, cwd, protegido) {
  if (!carpetas || carpetas.length < 2) return [];
  const raw = String(cmd || '');
  const base = carpetas.sesion || carpetas[0];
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
  const cds = cdsDe(raw, resolverCd(raw, base).s, base);
  const deCd = new Set(cds.flatMap((c) => c.dirs));
  juzgar(raw, [...new Set([base, ...carpetas.filter((c) => !deCd.has(c))])]);
  for (const c of cds) if (c.dirs.length) juzgar(raw.slice(c.desde, c.hasta), c.dirs);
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
