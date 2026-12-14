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
// tope de destinos armados por comando: un comando con miles no hace crecer la lectura sin fin. Los `cd` se leen todos:
// uno que quedara afuera de un tope dejaría sin juzgar los relativos de su alcance (cada uno cuesta poco: se lee una vez)
const TOPE = 200;
// tope de carpetas posibles: cada una se relee en los frenos que recorren las carpetas del comando
const TOPE_CARPETAS = 32;
// carpetas que se juzgan enteras por destino: de ahí en más, sólo las que están en una zona protegida o la contienen
// (juzgar cada una cuesta mirar el disco; ninguna queda afuera por estar después del tope)
const TOPE_POR_DESTINO = 64;
// un bucle o una función corren después lo escrito antes de un `cd`
const REPITE = /(?<![\w-])(?:for|while|until|select)(?![\w-])/;
const FUNCION = /(?:^|[\s;&|(){}])(?:function[ \t]+[\w.:-]+|[\w.:-]+[ \t]*\(\s*\))[ \t\n]*[{(]/;
// una palabra del shell: comillas, un `$(…)` con un nivel de paréntesis adentro, un carácter escapado (`/a\\ b`) o letras
// sueltas
const PALABRA = String.raw`(?:'[^']*'|"(?:[^"\\]|\\.)*"|\$\((?:[^()]|\([^()]*\))*\)|` + '`[^`]*`|' + String.raw`\\.|[^\s;&|()<>'"\\` + '`])+';
// una redirección del `cd` (`>/dev/null`, `2>&1`, `> x`): no es su carpeta
const REDIRECCION = String.raw`(?:\d*|&)[<>]+&?[ \t]*(?:` + PALABRA + ')?';
// el nombre también escrito `\cd`, `"cd"` o `'cd'`: el shell lo lee igual (y saltea un alias)
const CD = new RegExp(String.raw`(?<![\w./$\\-])(?:\\?(?:cd|pushd)|"(?:cd|pushd)"|'(?:cd|pushd)')(?=[\s;&|)<>]|$)((?:[ \t]*` + REDIRECCION + String.raw`|[ \t]+` + PALABRA + ')*)', 'g');
const ARGUMENTO = new RegExp(REDIRECCION + '|' + PALABRA, 'g');

// lo último leído: varios frenos piden las carpetas del mismo comando, y leerlo de nuevo por cada uno cuesta
const MEMO = new Map();
const TOPE_MEMO = 16;

/**
 * `raw` sin comillas ni barras de escape, como lo lee el shell (`"a".txt` es `a.txt`), con la posición en `raw` de cada
 * carácter: `{ texto, en }`.
 */
function sinComillasConPosiciones(raw) {
  let texto = '';
  const en = [];
  let q = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q === "'") { if (c === "'") q = null; else { texto += c; en.push(i); } continue; }
    if (c === '\\' && i + 1 < raw.length) { texto += raw[i + 1]; en.push(i + 1); i++; continue; }
    if (q === '"') { if (c === '"') q = null; else { texto += c; en.push(i); } continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    texto += c;
    en.push(i);
  }
  return { texto, en };
}

/**
 * Lo que `raw` escribe con una ruta relativa, leído una vez para el comando entero, cada destino con dónde aparece:
 * `{ escritos: [{ t, en }], borrados: [{ t, en }], desconocido }`. `escritos`, lo que el freno juzga escrito
 * (redirecciones, copias, `touch`, las rutas armadas que se leen); `borrados`, lo que borra o deshace (sólo dice que hay
 * algo relativo); `desconocido`, una ruta armada que no se lee (puede ser relativa). `en`, las posiciones del texto en
 * `raw` (con tope): un destino está en el alcance de un `cd` si su texto aparece ahí.
 */
function destinosDe(raw) {
  const { expandirRuta } = require('./command-vars.js');
  const { extractWriteTargets, destinosArmados } = require('./bash-gate-targets.js');
  const { destinosBorrados } = require('./bash-gate-commands.js');
  const armados = destinosArmados(raw);
  // (sin tope: uno que quedara afuera, o una aparición que no se contara, no se juzgaría en el alcance de su `cd`)
  const plano = sinComillasConPosiciones(raw);
  const conEn = (ts) => [...new Set(ts)].filter((t) => t && esRelativa(String(expandirRuta(raw, t).valor))).map((t) => {
    const en = new Set();
    for (let k = raw.indexOf(t); k >= 0; k = raw.indexOf(t, k + 1)) en.add(k);
    for (let k = plano.texto.indexOf(t); k >= 0; k = plano.texto.indexOf(t, k + 1)) en.add(plano.en[k]);
    return { t, en: [...en].sort((a, b) => a - b) };
  });
  return {
    escritos: conEn([...extractWriteTargets(raw, { keep: () => true, vacios: 1 }), ...armados.flatMap((a) => (a.literal ? [a.literal] : a.literales || []))]),
    borrados: conEn(destinosBorrados(raw).map((d) => d.raw)),
    desconocido: armados.some((a) => !a.literal && !a.literales),
  };
}

/** Lo leído de `raw` desde `baseCwd`: `{ cds, destinos }`, guardado para la próxima vez. `s()` da el texto de `resolverCd`. */
function lectura(raw, baseCwd, s) {
  const clave = `${baseCwd}\u0000${raw}`;
  if (MEMO.has(clave)) return MEMO.get(clave);
  const texto = s();
  const v = { cds: cdsDe(raw, texto, baseCwd), destinos: null };
  v.destinos = v.cds.length ? destinosDe(raw) : { escritos: [], borrados: [], desconocido: false };
  MEMO.set(clave, v);
  if (MEMO.size > TOPE_MEMO) MEMO.delete(MEMO.keys().next().value);
  return v;
}

/** Si `d` aparece en el tramo de `c`: la primera aparición desde su comienzo (`d.en` va en orden), por búsqueda binaria. */
function enAlcance(d, c) {
  let lo = 0;
  let hi = d.en.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (d.en[m] < c.desde) lo = m + 1; else hi = m; }
  for (let k = lo; k < d.en.length && d.en[k] < c.hasta; k++) if (!(c.salvo || []).some(([a, b]) => d.en[k] >= a && d.en[k] < b)) return true;
  return false;
}

/**
 * Para cada posición de `s`, la del último carácter antes de ella que no es un espacio ni un tabulador (-1 si no hay):
 * lo que queda de lo anterior sin los blancos del final, sin recortarlo de nuevo en cada carácter.
 */
function anteriores(s) {
  const a = new Int32Array(s.length + 1);
  let u = -1;
  for (let i = 0; i <= s.length; i++) { a[i] = u; if (i < s.length && s[i] !== ' ' && s[i] !== '\t') u = i; }
  return a;
}

/** Si lo que hay antes (hasta la posición `p`, la de `anteriores`) deja empezar un comando: nada, un separador o una de `palabras`. */
function empiezaComando(s, p, palabras) {
  if (p < 0 || /[;&|({\n]/.test(s[p])) return true;
  for (const w of palabras) {
    const d = p - w.length + 1;
    if (d >= 0 && s.startsWith(w, d) && (d === 0 || !/[\w-]/.test(s[d - 1]))) return true;
  }
  return false;
}

/**
 * Los paréntesis de `s` (también los de `$(…)`), como `[abre, cierra]`, fuera de comillas y de comentarios: el `)` de un
 * patrón de `case` no cierra nada, y uno sin cerrar llega hasta el final.
 */
function grupos(s) {
  const out = [];
  const pila = [];
  const prev = anteriores(s);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) break; i = j; continue; }
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; i = j; continue; }
    const enPalabra = i === 0 || /[\s;&|()]/.test(s[i - 1]);
    if (c === '#' && enPalabra) { const j = s.indexOf('\n', i); if (j < 0) break; i = j; continue; }
    const enComando = empiezaComando(s, prev[i], ['then', 'do', 'else']);
    const w = enPalabra && enComando && /^(case|esac)(?=[\s;&|)]|$)/.exec(s.slice(i, i + 5));
    if (w) {
      if (w[1] === 'case') pila.push('case');
      else { const k = pila.lastIndexOf('case'); if (k >= 0) pila.length = k; }
      i += 3;
      continue;
    }
    if (c === '`') {
      // (las comillas invertidas son un grupo, como `$(…)`: un `cd` de adentro no sale)
      const k = pila.findIndex((x) => x && typeof x === 'object');
      if (k >= 0) { out.push([pila[k].abre, i]); pila.length = k; } else pila.push({ abre: i });
      continue;
    }
    if (c === '(') pila.push(i);
    else if (c === ')' && typeof pila[pila.length - 1] === 'number') out.push([pila.pop(), i]);
  }
  for (const a of pila) if (typeof a === 'number') out.push([a, s.length]); else if (a && typeof a === 'object') out.push([a.abre, s.length]);
  return out;
}

const ABRE_BLOQUE = { '{': '}', do: 'done', if: 'fi' };

/**
 * La redirección que sigue al cierre de cada bloque de `s` (`{ … } > v.txt`, `done > x`, `fi 2>&1`), como
 * `[abre, cierra, [desde, hasta]]`: se abre antes de que el bloque corra, en la carpeta de antes. Fuera de comillas y de
 * comentarios, con las palabras donde empieza un comando.
 */
function redireccionesDeBloques(s) {
  const out = [];
  const pila = [];
  // (el freno pasa el comando con un `;` después del cierre del bloque: `{ …; };> v.txt`)
  const redir = new RegExp(String.raw`^;?(?:[ \t]*(?:\d*|&)[<>]+&?[ \t]*(?:` + PALABRA + '))+');
  const prev = anteriores(s);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) break; i = j; continue; }
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; i = j; continue; }
    const enComando = empiezaComando(s, prev[i], ['then', 'do', 'else', 'in']);
    if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) { const j = s.indexOf('\n', i); if (j < 0) break; i = j; continue; }
    if (!enComando) continue;
    const w = /^(\{|do|if|\}|done|fi)(?=[\s;&|)<>]|$)/.exec(s.slice(i, i + 5));
    if (!w) continue;
    if (ABRE_BLOQUE[w[1]]) pila.push({ abre: i, cierre: ABRE_BLOQUE[w[1]] });
    else {
      const k = pila.map((x) => x.cierre).lastIndexOf(w[1]);
      if (k >= 0) {
        const fin = i + w[1].length;
        const r = redir.exec(s.slice(fin));
        if (r) out.push([pila[k].abre, i, [fin, fin + r[0].length]]);
        pila.length = k;
      }
    }
    i += w[1].length - 1;
  }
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
  const bloques = /[{}]|\b(?:done|fi)\b/.test(s) ? redireccionesDeBloques(s) : [];
  const repite = REPITE.test(s);
  const funcion = FUNCION.test(s);
  const out = [];
  const vistas = [baseCwd];
  let previa = baseCwd;
  for (const m of s.matchAll(CD)) {
    // (`"cd"` empieza con su comilla, que el lector cuenta adentro: se mira lo de antes)
    const pos = /^["']/.test(m[0]) ? m.index - 1 : m.index;
    if (fuera && pos >= 0 && (!fuera(pos) || fuera.esComentario(pos))) continue;
    const palabras = [...m[1].matchAll(ARGUMENTO)].map((x) => x[0]).filter((w) => !/^(?:\d*|&)[<>]/.test(w));
    while (palabras.length && /^-./.test(palabras[0])) if (palabras.shift() === '--') break;
    const fin = m.index + m[0].length;
    // un `cd` solo va a la casa
    let tok = palabras.length ? palabras[0] : '~';
    // (entre comillas simples no se expande nada: si toda la palabra lo está, la carpeta es ese texto)
    const literal = /^(?:'[^']*'|[^$`'"\\])+$/.test(tok) && tok.includes("'");
    tok = sinComillas(tok);
    const dirs = [];
    if (tok !== '-' && !/\$\(|`/.test(tok)) {
      // (`~` es la casa de `$HOME`, también si el comando lo asignó antes; sin `$HOME` en el ambiente, la del sistema. Sin
      // variables ni `~`, la carpeta es el texto: no se lee el comando de nuevo)
      const antes = raw.slice(0, fin);
      const tal = literal || (!tok.includes('$') && !tok.startsWith('~'));
      const conHome = tal ? null : expandirRuta(antes, tok.replace(/^~(?=[\\/]|$)/, '$HOME'));
      const ex = tal ? { valor: tok, sinResolver: [] } : conHome.sinResolver.length ? expandirRuta(antes, tok) : conHome;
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
    const salvo = bloques.filter(([a, b]) => a < m.index && m.index < b).map((x) => x[2]);
    out.push({ tok, literal, dirs, desde: repite || funcion ? inicioDelNivel : fin, hasta: g ? g[1] : raw.length, salvo });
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
  const { cds, destinos } = lectura(raw, baseCwd, () => r.s);
  // el `cd` del principio que `resolverCd` siguió no cuenta
  const sinSeguir = (r.forma === 'hoy' && inicial) || r.forma === 'minima' ? cds.slice(1) : cds;
  const conRelativos = (c) => destinos.desconocido || [...destinos.escritos, ...destinos.borrados].some((d) => enAlcance(d, c));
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
  const { cds, destinos } = lectura(raw, base, () => resolverCd(raw, base).s);
  // las zonas que `protegido` mira (el estado, el árbol instalado), para saltear las carpetas que no tocan ninguna
  const zonas = typeof protegido.zonas === 'function' ? protegido.zonas().filter(Boolean) : null;
  const { isInside } = require('./atdd-preedit.js');
  const { realPath } = require('./installed-tree.js');
  const memo = new Map();
  const tocaZona = (dir) => {
    if (!zonas) return true;
    if (!memo.has(dir)) {
      const real = realPath(dir);
      memo.set(dir, zonas.some((z) => isInside(z, dir) || isInside(dir, z) || isInside(z, real) || isInside(real, z)));
    }
    return memo.get(dir);
  };
  const deCd = new Set(cds.flatMap((c) => c.dirs));
  const deLaSesion = [base, ...carpetas.filter((c) => !deCd.has(c))];
  // (lo que borra no: el freno no lo juzga escrito, tampoco sin `cd`)
  for (const d of destinos.escritos) {
    const dirs = new Set(deLaSesion);
    for (const c of cds) if (c.dirs.length && enAlcance(d, c)) for (const x of c.dirs) dirs.add(x);
    const v = expandirRuta(raw, d.t).valor;
    // (con `..` el destino sale de su carpeta: se juzgan todas)
    const sube = /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(String(v));
    let i = 0;
    for (const dir of dirs) {
      if (i++ >= TOPE_POR_DESTINO && !sube && !tocaZona(dir)) continue;
      const abs = resolveTarget(v, dir, process.platform, { homeVariable: true });
      if (!out.includes(abs) && protegido(abs)) out.push(abs);
    }
  }
  return out;
}

/** Por cada `cd` a una carpeta que no se resuelve, cada destino relativo de su alcance pegado a ella. */
function trasCdSinResolver(cmd) {
  const raw = String(cmd || '');
  if (!/(?:cd|pushd)/.test(raw) || !/[$`]/.test(raw)) return [];
  const { resolverCd } = require('./bash-gate-commands.js');
  const out = [];
  const { cds, destinos } = lectura(raw, process.cwd(), () => resolverCd(raw, process.cwd()).s);
  for (const c of cds) {
    // (entre comillas simples no se expande nada, y `cd -` no nombra ninguna carpeta)
    if (c.dirs.length || c.literal || c.tok === '-') continue;
    for (const d of destinos.escritos) {
      if (!enAlcance(d, c)) continue;
      if (out.length >= TOPE) return out;
      out.push(`${c.tok.replace(/[\\/]+$/, '')}/${d.t}`);
    }
  }
  return out;
}

module.exports = { carpetasPosibles, protegidosEnOtrasCarpetas, trasCdSinResolver };
