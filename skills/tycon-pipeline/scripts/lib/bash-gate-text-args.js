'use strict';
/**
 * bash-gate-text-args.js — el comando como lo mira el freno de las constancias para decidir si algo en él puede correr
 * un texto (parte de bash-gate-records.js).
 *
 * POR QUÉ EXISTE. Si el comando puede correr un texto, el freno lee cada texto entre comillas como un comando más. El
 * lector común contesta que sí ante cualquier sustitución, también la que está entre comillas simples, donde no corre,
 * y ante cualquier programa que no sabe que no corre texto. Dos lecturas falsas salían de ahí (T-1021):
 *   · `printf '… `git archive … | tar -x …` …' >> notas.md`: entre comillas simples, ni las comillas invertidas ni
 *     `$( … )` corren;
 *   · `node <arnés>/scripts/tools/pending.js create --detail "…"`: la herramienta de pendientes del arnés guarda el
 *     texto de sus argumentos (en un archivo o en el sitio), no lo corre.
 * Esto sólo cambia el texto que se le pregunta al lector común; lo demás del freno mira el comando original.
 *
 * FALLA CERRADO. Las comillas simples se tapan sólo si cada programa del comando sólo imprime (`echo`, `printf` con el
 * formato primero, sin opciones, y `cd`, sin asignaciones). Con un `$'…'`, un `${…}` (que puede volver a expandir un valor), un heredoc o una comilla que no cierra, o si el lector común no ve lo mismo que esta
 * lectura (un apóstrofo en un comentario), el comando queda como está. La herramienta de pendientes cuenta sólo la del
 * arnés que corre este freno o la de un arnés instalado, nombrada con su ruta entera (o desde la casa), sin opciones de
 * `node` delante y sin ninguna variable asignada en el comando.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Las herramientas del arnés que guardan el texto de sus argumentos y no lo corren, como rutas reales. */
function herramientasDeTexto() {
  const raices = [path.join(__dirname, '..', '..', '..', '..')];
  try { raices.push(...require('./story-gate-io.js').defaultInstalledRoots()); } catch (_) { /* sin raíces instaladas */ }
  const out = new Set();
  for (const r of raices) {
    try { out.add(fs.realpathSync(path.join(r, 'scripts', 'tools', 'pending.js'))); } catch (_) { /* no está */ }
  }
  return out;
}

/**
 * La ruta real que nombra la palabra, escrita entera o desde la casa; null si es relativa o lleva otra cosa. Desde la
 * casa (`~`, `$HOME`) vale sólo si el comando no toca `HOME` en otro lado (`HOME=/otra;` antes, `printf -v HOME`): el
 * shell usa la casa de ese momento, no la del freno (lo encontró el pase adversarial).
 */
function rutaReal(palabra, casaConfiable) {
  const casa = os.homedir();
  if (!casaConfiable && /^(?:~|\$HOME|\$\{HOME\})/.test(String(palabra))) return null;
  const p = String(palabra).replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, casa);
  if (!path.isAbsolute(p) || /[$`*?[\]{}~]/.test(p)) return null;
  try { return fs.realpathSync(p); } catch (_) { return null; }
}

/**
 * El comando con lo que no corre tapado: las sustituciones de adentro de comillas simples, y `node <herramienta de
 * texto>` cambiado por `echo`. Si no se puede leer con seguridad, el comando tal cual.
 * @param {string} cmd
 * @param {{ posicionesFueraDeComillas?: Function }} [lector] el lector común (sin él, el comando tal cual)
 */
function paraVerSiCorreTexto(cmd, lector) {
  const s = String(cmd);
  if (!lector || typeof lector.posicionesFueraDeComillas !== 'function') return s;
  // con `${…}` un valor guardado entre comillas simples se puede volver a expandir y correr (`${x@P}` en bash,
  // `${(e)x}` en zsh): ahí lo de adentro de las comillas simples no es texto seguro (lo encontró el pase adversarial)
  if (s.includes("$'") || s.includes('<<') || s.includes('${')) return s;
  const f = lector.posicionesFueraDeComillas(s);
  const out = soloImprime(s, f) ? taparSimples(s, f) : s;
  if (out === null) return s;
  const confiables = herramientasDeTexto();
  // una asignación antes en el comando (`PATH=/otra:$PATH;`, `NODE_OPTIONS=…;`) cambia qué `node` corre o qué carga, y
  // el lector común no la cuenta como programa: con una, la herramienta no se reconoce (lo encontró el pase adversarial)
  if (!confiables.size || conAsignacion(s, f)) return out;
  const g = lector.posicionesFueraDeComillas(out);
  const casaConfiable = !/\bHOME\b/.test(s.replace(/\$\{HOME\}|\$HOME\b/g, ''));
  return out.replace(/(^|[;&|\n(){}`]|\$\()([ \t]*)node[ \t]+([^\s;&|<>()`'"]+)(?=[ \t]|$)/g, (m, antes, blancos, ruta, en) => {
    const donde = en + antes.length + blancos.length;
    if (!g(donde) || (g.esComentario && g.esComentario(donde))) return m;
    const real = rutaReal(ruta, casaConfiable);
    return real && confiables.has(real) ? `${antes}${blancos}echo` : m;
  });
}

/** El comando con lo citado en `"` y los comentarios en blanco, sin las redirecciones a un descriptor. */
function fueraDeComillas(s, f) {
  let afuera = '';
  for (let i = 0; i < s.length; i++) afuera += f(i) ? s[i] : (f.esComentario && f.esComentario(i)) ? ' ' : '"';
  return afuera.replace(/\d*[<>]&(?:\d+|-)?|&>>?/g, (m) => ' '.repeat(m.length));
}
const TRAMOS = /\$\(|<\(|>\(|[;&|\n(){}`]/;

/** ¿Algún tramo del comando empieza con una asignación (`NOMBRE=…`)? */
function conAsignacion(s, f) {
  return fueraDeComillas(s, f).split(TRAMOS).some((t) => /^[A-Za-z_]\w*=/.test(t.trim()));
}

/**
 * ¿Cada programa del comando sólo imprime su texto? `echo`, `printf` sin `-v` y `cd`, sin asignaciones: con ellos, lo
 * que va entre comillas simples no vuelve a leerse como código. Otros lo pueden volver a evaluar aunque estén en la lista
 * de los que no corren texto (`printf -v 'a[$(…)]'`, `test -v`, `[ -v ]` evalúan el subíndice; una asignación guarda el
 * valor para después): lo encontró el pase adversarial.
 */
function soloImprime(s, f) {
  const afuera = fueraDeComillas(s, f);
  const corte = new RegExp(TRAMOS.source, 'g');
  let desde = 0;
  const piezas = [];
  for (const m of afuera.matchAll(corte)) { piezas.push([desde, m.index]); desde = m.index + m[0].length; }
  piezas.push([desde, afuera.length]);
  for (const [a, b] of piezas) {
    const w = afuera.slice(a, b).trim().split(/\s+/).filter(Boolean);
    if (!w.length) continue;
    const programa = /^[^<>]*/.exec(w[0])[0];
    if (!['echo', 'printf', 'cd'].includes(programa)) return false;
    if (programa !== 'printf') continue;
    // y una primera palabra que el shell expande al correr (`$V`, `-[v]`, `~`) puede terminar en la opción
    if (w[1] !== undefined && /[$`*?[\]{}~]/.test(w[1])) return false;
    // printf toma opciones sólo antes del formato: su primera palabra, ya sin comillas ni barras (`'-v'`, `\-v`,
    // `-'v'`), no puede tener forma de opción, un guion seguido de una letra o de otro guion (lo encontró el pase
    // adversarial). Un formato que empieza con «- » (una viñeta) no es una opción
    const reales = require('./bash-gate-expansions.js').palabrasEnteras(s.slice(a, b).trim());
    if (!Array.isArray(reales) || reales[1] === undefined || /^-[A-Za-z-]/.test(String(reales[1]))) return false;
  }
  return true;
}

/** El comando con `$`, `(`, `)` y las comillas invertidas de adentro de comillas simples en blanco, o null si no se puede. */
function taparSimples(s, f) {
  let out = '';
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") {
      if (ch === "'") { q = null; out += ch; continue; }
      // el lector común tiene que ver esta posición también entre comillas: si no, las dos lecturas no coinciden
      if (f(i) || (f.esComentario && f.esComentario(i))) return null;
      out += ch === '`' || ch === '$' || ch === '(' || ch === ')' ? ' ' : ch;
      continue;
    }
    if (ch === '\\') { out += ch + (s[i + 1] || ''); i++; continue; }
    if (ch === '"') q = q === '"' ? null : '"';
    else if (ch === "'" && q !== '"') q = "'";
    out += ch;
  }
  return q ? null : out;
}

// `echo` o `printf` al principio de un tramo, con sus palabras: las comillas sin `$(` ni comillas invertidas adentro
const ARGS_DE_ECHO = /((?:^|[;&|(\n{]|[\s;](?:do|then|else))[ \t]*)((?:echo|printf)(?:[ \t]+(?:'[^'\n]*'|"(?:[^"\\$`\n]|\\.|\$(?!\())*"|[^\s;&|<>'"`$()]+|\$\{?\w+\}?))+)/g;

/** Por cada posición del texto, si está afuera de comillas (con `\` que escapa afuera, en las dobles y en `$'…'`). */
function posicionesAfuera(s) {
  const out = [];
  let q = null;
  for (let i = 0; i < s.length; i++) {
    out[i] = q === null;
    const ch = s[i];
    if (q !== "'" && ch === '\\') { out[++i] = q === null; continue; }
    if (q === null && ch === '$' && s[i + 1] === "'") { q = '$'; out[++i] = false; continue; }
    if (q === null && (ch === '"' || ch === "'")) q = ch;
    else if (q === '$' ? ch === "'" : ch === q) q = null;
  }
  return out;
}

/**
 * El comando con los `<` y `>` de adentro de las comillas de un `echo` o un `printf` en blanco: son texto que se imprime
 * (`echo "$p => $d"`), no una redirección. Sólo el que corre como comando (al principio de un tramo, afuera de comillas y
 * de paréntesis) y cuya salida no va a otro programa (`|`); los `<` y `>` de afuera de las comillas quedan como están.
 */
function sinMayoresDeEcho(cmd) {
  const s = String(cmd);
  const fuera = posicionesAfuera(s);
  // con un heredoc, comillas invertidas, un comentario, un `$(` entre comillas, un `eval`, un `alias` o una función, el
  // texto puede correr como comando: queda como está
  const dudoso = (m) => (m[0].startsWith('$') ? !fuera[m.index] : fuera[m.index + m[1].length]);
  if (/<<|`|\b(?:eval|alias|function)\b|\(\s*\)/.test(s) || [...s.matchAll(/(^|\s)#|\$\(/g)].some(dudoso)) return s;
  const adentro = (pos) => { let d = 0; for (let i = 0; i < pos; i++) if (fuera[i]) d += s[i] === '(' ? 1 : s[i] === ')' ? -1 : 0; return d > 0; };
  return s.replace(ARGS_DE_ECHO, (m, antes, resto, en) => (fuera[en + antes.length] && !adentro(en + antes.length)
    && !/^[ \t]*\|(?!\|)/.test(s.slice(en + m.length))
    ? antes + resto.replace(/'[^']*'|"[^"]*"/g, (q) => q.replace(/[<>]/g, ' ')) : m));
}

/**
 * Las palabras de Set-Content, Out-File y Add-Content que no son opciones, hasta el fin de la instrucción: la ruta puede
 * ir después de una opción con valor (`-Encoding utf8 notas.md`), y el valor cuenta también. Con `soloVariables`, sólo
 * las que empiezan con `$` o `(`. Una expresión entre paréntesis (`(Join-Path $HOME "x")`, `$("…")`) es una sola palabra:
 * cuenta por su comienzo, y lo de adentro no es una ruta aparte. Cada aparición del cmdlet se lee desde ella, también la
 * que va adentro del paréntesis o de las comillas de otra.
 */
function rutasDePowerShell(texto, soloVariables) {
  const out = [];
  for (const p of String(texto).matchAll(/\b(?:Set-Content|Out-File|Add-Content)\b(?=([^\n;|&]*))/gi)) {
    for (const palabra of palabrasDePowerShell(p[1])) {
      // `-Path:<ruta>`: el valor pegado a la opción con dos puntos cuenta como una palabra más
      const w = /^-\w+:(?!$)/.test(palabra) ? palabra.slice(palabra.indexOf(':') + 1) : palabra;
      const m = soloVariables ? /^[$(][^\s'"]*/.exec(w) : /^(['"]?)([^\s'"-][^\s'"]*)\1(?=\s|$)/.exec(w) || /^(['"]?)([^\s'"-][^\s'"]*)/.exec(w);
      if (m) out.push(soloVariables ? m[0] : m[2]);
    }
  }
  return out;
}

/** Las palabras de un renglón de PowerShell, con cada `( … )` y cada texto entre comillas adentro de la suya. */
function palabrasDePowerShell(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    const desde = i;
    let hondo = 0;
    let q = null;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") q = ch;
      else if (ch === '(') hondo++;
      else if (ch === ')' && hondo > 0) hondo--;
      else if (/\s/.test(ch) && hondo === 0) break;
    }
    if (i > desde) out.push(s.slice(desde, i));
  }
  return out;
}

// los programas que pueden ir en el renglón de un `sed` que sólo imprime: leen y no escriben
const SOLO_LEEN = /^(?:cat|head|tail|grep|egrep|fgrep|wc|nl|cut|ls|diff|cmp|file|stat|tr|column)$/;

/**
 * Las palabras de los `sed` del comando, cuando son los únicos editores y cada uno sólo imprime un rango: `sed -n
 * "$A,$Bp" a.txt`, al principio de su tramo, con el guion como un rango que imprime (números o variables que el
 * comando no nombra en otro lado) y archivos escritos, y los otros tramos son programas que sólo leen. Uno así no
 * escribe nada, y las palabras de los otros comandos del renglón no son suyas. null en cualquier otro caso (un `-i` o
 * `-I`, otro editor, algo anidado, un `for`, `read`, `set --`, una función, una asignación, una redirección, un `$` en
 * las opciones o en los archivos): entonces cuentan todas.
 */
function palabrasDeSedsSinI(cmd, { tramos, palabras, editaEnSitio, anidados }) {
  const c = String(cmd);
  if (anidados || /\b(?:for|while|until|read|mapfile|readarray|getopts|eval|source|declare|typeset|let|set|function)\b|\(\)/.test(c)) return null;
  // sin asignaciones, redirecciones a un archivo ni paréntesis afuera de comillas (`2>&1` y `>/dev/null` no escriben)
  const fuera = posicionesAfuera(c);
  const sinNulos = c.replace(/\d?>&\d|\d?>\s*\/dev\/null/g, (m) => ' '.repeat(m.length));
  for (let i = 0; i < sinNulos.length; i++) if (fuera[i] && /[=<>()]/.test(sinNulos[i])) return null;
  const veces = (texto, nombre) => (String(texto).match(new RegExp(`(?<!\\w)${nombre}(?!\\w)`, 'g')) || []).length;
  const VALOR = String.raw`(?:\d+|\$|\$\{?[A-Za-z_]\w*\}?)`;
  const RANGO = new RegExp(`^${VALOR}(?:,${VALOR})?p$`);
  const out = [];
  for (const t of tramos(c)) {
    const w = palabras(t).filter(Boolean);
    if (!w.length) continue;
    // los otros tramos del renglón, sólo programas que leen
    // por su nombre solo, sin ruta: un `./cat` es otro programa
    if (!editaEnSitio(t)) { if (!SOLO_LEEN.test(w[0])) return null; continue; }
    if (!/^g?sed$/.test(w[0])) return null;
    let j = 1;
    while (/^(?:-[nErsuz]+|--(?:quiet|silent|regexp-extended))$/.test(w[j] || '')) j++;
    const guion = String(w[j] || '').replace(/["']/g, '');
    const archivos = w.slice(j + 1);
    if (!RANGO.test(guion) || archivos.some((x) => /^-|[$`]/.test(x))) return null;
    // una variable del guion que el comando nombra en otro lado puede recibir un `w` (`A="1w h.md"`)
    for (const m of guion.matchAll(/\$\{?([A-Za-z_]\w*)/g)) if (veces(c, m[1]) > veces(t, m[1])) return null;
    out.push(...w);
  }
  return out.length ? out : null;
}

module.exports = { paraVerSiCorreTexto, sinMayoresDeEcho, palabrasDeSedsSinI, rutasDePowerShell };
