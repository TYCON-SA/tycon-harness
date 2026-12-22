'use strict';
/**
 * bash-gate-folders.js — la carpeta del comando nombrada de otra forma, y los bucles que recorren lo que lista un `find`,
 * para el freno de escrituras por consola (A50).
 *
 * `conCarpetasNombradas` y `conCarpetasPorTramo` escriben `$PWD`, `$(pwd)`, `~+`, `$OLDPWD` y la raíz de git como la
 * carpeta que nombran, para que el freno de historias lea el comando una vez más (`rm $PWD/specs/h.md` borra la historia
 * igual que `rm specs/h.md`). `ordenesDeBucles` arma lo que corre el cuerpo de un `for … in $(find …)` o de un
 * `find … | while read`, con la variable reemplazada por cada historia que alcanza el `find`. `ultimaPalabraDelShell` y
 * `destinoEnLaPapeleraConSubcomando` leen entero el destino de un `mv`/`cp` a la Papelera con una fecha (A477).
 */
const os = require('os');
const path = require('path');

/**
 * El comando con las formas que nombran la carpeta desde donde corre escritas como esa carpeta (A50): `$PWD` y `${PWD}`
 * (también con `:-`, `:=` o un recorte), `$(pwd)` con o sin `-P`/`-L` y por `command`, `builtin` o `/bin/pwd`, `` `pwd` ``,
 * `~+`, `$(realpath .)` y `$OLDPWD` (con `carpetaAnterior`). La raíz del repo (`$(git rev-parse --show-toplevel)`), con
 * `raiz`. Lo que no se nombra queda igual. Sirve para leer el comando una vez más: un `rm $PWD/specs/h.md` borra la
 * historia igual que `rm specs/h.md`.
 *
 * Una carpeta de Windows con unidad (`C:\…`) se escribe con `/` (`C:/…`): el comando se vuelve a leer como bash, y sin
 * comillas bash toma cada `\` como escape y la ruta queda otra. Con `/` la leen igual bash, node y el freno. Una carpeta
 * de Mac o Linux empieza con `/` y queda como está.
 */
const conBarrasDeConsola = (p) => (typeof p === 'string' && /^[A-Za-z]:\\/.test(p) ? p.replace(/\\/g, '/') : p);

function conCarpetasNombradas(cmd, carpetaNativa, { raiz: raizNativa = null, carpetaAnterior: anteriorNativa = null } = {}) {
  const carpeta = conBarrasDeConsola(carpetaNativa);
  const raiz = conBarrasDeConsola(raizNativa);
  const carpetaAnterior = conBarrasDeConsola(anteriorNativa);
  let s = String(cmd)
    // la forma sola entre comillas dobles y pegada a lo que sigue (`"$PWD"/docs`): sin las comillas, para que la palabra no
    // se parta en dos (la carpeta sola quedaría como la raíz de un `find`). Entre comillas salvo que la carpeta tenga sólo
    // caracteres que el shell no lee aparte: un `&`, un `;` o un paréntesis también partirían la palabra
    .replace(/"(\$\{?PWD\}?|\$\(\s*(?:command\s+|builtin\s+)?(?:\/bin\/)?pwd(?:\s+-[LP])?\s*\))"(?=[^\s;&|)])/g, () => (/^[\w@%+=:,./~-]+$/.test(carpeta) ? carpeta : `"${carpeta}"`))
    .replace(/\$\{PWD(?:(?::?[-=])[^}]*|%%?[^}]*)?\}|\$PWD(?!\w)/g, () => carpeta)
    .replace(/\$\(\s*(?:command\s+|builtin\s+)?(?:\/bin\/)?pwd(?:\s+-[LP])?\s*\)|`\s*(?:\/bin\/)?pwd(?:\s+-[LP])?\s*`/g, () => carpeta)
    .replace(/\$\(\s*realpath\s+\.\s*\)/g, () => carpeta)
    .replace(/(^|[\s=:"'(])~\+(?=[\/\s"';&|)]|$)/g, (m, a) => `${a}${carpeta}`);
  if (carpetaAnterior) s = s.replace(/\$\{OLDPWD\}|\$OLDPWD(?!\w)/g, () => carpetaAnterior);
  if (raiz) s = s.replace(/\$\(\s*git\s+(?:-C\s+\.\s+)?rev-parse\s+--show-toplevel(?:\s+2>\s*\/dev\/null)?\s*\)/g, () => raiz);
  return s;
}

/**
 * Como `conCarpetasNombradas`, tramo por tramo: después de cada `cd <carpeta>`, la carpeta del comando es ésa y
 * `$OLDPWD` la de antes (`cd /tmp && echo x >> $PWD/h.md` escribe en /tmp). La carpeta del `cd` se lee con la de antes.
 * Un `cd` que no se resuelve (una variable, un comodín) deja la carpeta como estaba.
 */
// un `cd` o un `pushd` con sus opciones (`-P`, `-L`, `-e`, `-@`, `--`) y la carpeta adonde va
const CD_DEL_TRAMO = /(?:^|[\s;&|('"])(?:cd|pushd)\s+(?:(?:-[LPe@]+|--)\s+)*(['"]?)([^\s'";&|)`]+)\1/g;

function conCarpetasPorTramo(cmd, carpeta, { raiz = null } = {}) {
  const texto = String(cmd);
  // los lugares donde cambia la carpeta: cada `cd`, cada paréntesis que abre (guarda la carpeta) y el que cierra (la
  // devuelve: `(cd /tmp && ls); rm $PWD/h.md` borra en la carpeta de antes). Los paréntesis entre comillas no cuentan
  const cambios = [...texto.matchAll(CD_DEL_TRAMO)].map((m) => ({ at: m.index + m[0].length, cd: m[2] }));
  // sólo los paréntesis de un grupo: los de una sustitución (`$(…)`) no mueven la carpeta de afuera, y cortar en ellos
  // partiría la sustitución que se escribe
  let q = null;
  const abiertos = [];
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (q) { if (ch === q && (q === "'" || texto[i - 1] !== '\\')) q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    if (ch === '(') {
      const grupo = texto[i - 1] !== '$';
      abiertos.push(grupo);
      if (grupo) cambios.push({ at: i + 1, abre: true });
    } else if (ch === ')' && abiertos.length && abiertos.pop()) cambios.push({ at: i, cierra: true });
  }
  cambios.sort((a, b) => a.at - b.at || (a.cierra ? -1 : 1));
  let actual = carpeta;
  let anterior = carpeta;
  const guardadas = [];
  let desde = 0;
  let out = '';
  for (const c of cambios) {
    out += conCarpetasNombradas(texto.slice(desde, c.at), actual, { raiz, carpetaAnterior: anterior });
    desde = c.at;
    if (c.abre) { guardadas.push([actual, anterior]); continue; }
    if (c.cierra) { if (guardadas.length) [actual, anterior] = guardadas.pop(); continue; }
    const destino = conCarpetasNombradas(c.cd, actual, { raiz, carpetaAnterior: anterior });
    if (/[$*?[{`]/.test(destino)) continue;
    const previa = actual;
    actual = destino === '-' ? anterior : path.resolve(actual, destino.replace(/^~(?=\/|$)/, os.homedir()));
    anterior = previa;
  }
  return out + conCarpetasNombradas(texto.slice(desde), actual, { raiz, carpetaAnterior: anterior });
}

/**
 * El cuerpo de un bucle que empieza en `desde` (justo después de su `do`): hasta su `done`, contando los `do`/`done`
 * de los bucles de adentro (`do for g in 1 2; do …; done; rm $f; done`). `{ cuerpo, fin }` o null sin `done`.
 */
function cuerpoHastaDone(s, desde) {
  // sólo donde va una orden (al principio, o tras `;`, `&`, `|`, un renglón o un paréntesis): `echo done` no cierra nada
  const re = /(^|[;&|\n(){}][ \t]*)(do|done)(?=$|[\s;&|(){}<>])/g;
  re.lastIndex = desde;
  let hondo = 1;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    hondo += m[2] === 'do' ? 1 : -1;
    if (hondo === 0) return { cuerpo: s.slice(desde, m.index + m[1].length), fin: m.index + m[0].length };
  }
  // sin cerrar así (`do` tras un `then`, por ejemplo): hasta el último `done`, que mirar de más no deja pasar nada
  const ultimo = s.lastIndexOf('done');
  return ultimo > desde ? { cuerpo: s.slice(desde, ultimo), fin: ultimo + 4 } : null;
}

/** El `do` que abre el bucle después de `desde`, salteando blancos, `;` y renglones: su final, o -1. */
function despuesDelDo(s, desde) {
  let i = desde;
  while (i < s.length && /[\s;]/.test(s[i])) i++;
  return s.startsWith('do', i) && (i + 2 === s.length || /[\s;]/.test(s[i + 2])) ? i + 2 : -1;
}

/**
 * Lo que corre el cuerpo de un bucle que recorre lo que lista un `find`: `for f in $(find …); do … $f …; done`,
 * `find … [| filtro] | while read f; do … $f …; done` y `while read f; do …; done < <(find …)` (también `<<< "$(find …)"`).
 * Cada orden del cuerpo, con la variable reemplazada por cada historia que alcanza el `find` (`alcanzadas(palabras del
 * find, recursivo)`, recursivo si el cuerpo borra carpetas enteras), escrita como la ve el comando (`ruta`). Sin
 * historias, nada. Se recorre el texto una vez, sin expresiones que se coman los mismos blancos (un `for … in` con miles
 * de espacios no tarda).
 */
function ordenesDeBucles(cmd, { palabras, alcanzadas, citar, ruta = (x) => x }) {
  // la continuación de renglón (`find specs \⏎ -name …`) es un renglón solo
  const s = String(cmd || '').replace(/\\\r?\n/g, ' ');
  if (!/\bfind\b/.test(s) || !/\bdone\b/.test(s)) return [];
  const out = [];
  // pasados doscientos bucles no se leen más: el tiempo crece con cada uno, y el reloj del freno frena lo que no llega
  let leidos = 0;
  const recursivoEn = (cuerpo) => /\brm\b[^;&|\n]*\s-[a-zA-Z]*[rR]|\brm\b[^;&|\n]*--recursive/.test(cuerpo);
  const deFind = (texto, cuerpo) => {
    const w = palabras(texto).filter((x) => x !== '');
    const i = w.findIndex((x) => /(?:^|\/)g?find$/.test(x));
    return i < 0 ? [] : alcanzadas(w.slice(i), recursivoEn(cuerpo));
  };
  const conCada = (cuerpo, variables, items) => {
    // sólo `$f`, `${f}` y `${f…}` (`${f:?}`, `${f%.md}.md`, del lado seguro: la ruta entera): las comillas de alrededor
    // quedan como estaban (`echo "Borrando $f"; rm "$f"`)
    const v = new RegExp(`\\$(?:\\{(?:${variables.join('|')})(?:[^}]*)\\}|(?:${variables.join('|')})(?!\\w))`, 'g');
    for (const item of items) {
      const r = ruta(item);
      out.push(cuerpo.replace(v, () => (/^[\w@%+=:,./~-]+$/.test(r) ? r : citar(r).replace(/^'|'$/g, ''))));
    }
  };
  // el `$(…)` que empieza en `i` (en el `$`), cerrado contando paréntesis y saltando lo citado: su contenido, o null
  const sustitucion = (i) => {
    let hondo = 0;
    for (let k = i + 1; k < s.length; k++) {
      const ch = s[k];
      if (ch === '\\') { k++; continue; }
      if (ch === "'" || ch === '"') { const cierre = s.indexOf(ch, k + 1); if (cierre < 0) return null; k = cierre; continue; }
      if (ch === '(') hondo++;
      else if (ch === ')' && --hondo === 0) return { texto: s.slice(i + 2, k), fin: k + 1 };
    }
    return null;
  };
  // el final del tramo que empieza en `desde`: el primer `;` o renglón fuera de comillas, de `$(…)` y de un `\;`
  const finDeTramo = (desde) => {
    for (let k = desde; k < s.length; k++) {
      const ch = s[k];
      if (ch === '\\') { k++; continue; }
      if (ch === "'" || ch === '"') { const cierre = s.indexOf(ch, k + 1); if (cierre < 0) return -1; k = cierre; continue; }
      if (ch === '$' && s[k + 1] === '(') { const x = sustitucion(k); if (!x) return -1; k = x.fin - 1; continue; }
      if (ch === '`') { const cierre = s.indexOf('`', k + 1); if (cierre < 0) return -1; k = cierre; continue; }
      if (ch === ';' || ch === '\n') return k;
    }
    return -1;
  };
  // el primer programa de una tubería: hasta el primer `|` fuera de comillas (`find … | awk '{ a | b }' | while`)
  const primerPrograma = (t) => {
    for (let k = 0; k < t.length; k++) {
      const ch = t[k];
      if (ch === '\\') { k++; continue; }
      if (ch === "'" || ch === '"') { const cierre = t.indexOf(ch, k + 1); if (cierre < 0) break; k = cierre; continue; }
      if (ch === '|') return t.slice(0, k);
    }
    return t;
  };
  // el comienzo del tramo que termina en `hasta` (para atrás, como mucho cuatro mil letras): después del último `;`,
  // renglón, `&&` o `||` que no está entre comillas ni es el `\;` de un `-exec`
  const inicioDeTramo = (hasta) => {
    const desde = Math.max(0, hasta - 4000);
    let inicio = desde;
    let previo = '';
    for (let k = desde; k < hasta; k++) {
      const ch = s[k];
      if (ch === '\\') { k++; continue; }
      if (ch === "'" || ch === '"') { const cierre = s.indexOf(ch, k + 1); if (cierre < 0 || cierre >= hasta) break; k = cierre; previo = ch; continue; }
      if (!/\s/.test(ch) || ch === '\n') { if (ch !== '\n') previo = ch; }
      // un renglón que sigue a un `|` (o a `&&`, `||`) sigue la misma tubería
      if (ch === ';' || (ch === '\n' && previo !== '|' && previo !== '&')) inicio = k + 1;
      else if ((ch === '&' || ch === '|') && s[k + 1] === ch) { inicio = k + 2; k++; }
    }
    return inicio;
  };

  // for f in <lista>; do …; done
  for (const m of s.matchAll(/(?:^|[\s;&|(){}'"`])for[ \t]+([A-Za-z_]\w*)[ \t]+in(?=[ \t])/g)) {
    if (++leidos > 200) break;
    const fl = finDeTramo(m.index + m[0].length);
    if (fl < 0) continue;
    const lista = s.slice(m.index + m[0].length, fl);
    const d = despuesDelDo(s, fl);
    if (d < 0) continue;
    const c = cuerpoHastaDone(s, d);
    if (!c) continue;
    // cada `$(…)` de la lista, cerrado contando paréntesis (`$(find … | awk '{ print $0; }')`), y cada `` `…` ``
    const textos = [...lista.matchAll(/`([^`]*)`/g)].map((x) => x[1]);
    for (let k = lista.indexOf('$('); k >= 0; k = lista.indexOf('$(', k + 2)) {
      const x = sustitucion(m.index + m[0].length + k);
      if (x) textos.push(x.texto);
    }
    const items = textos.flatMap((t) => deFind(t, c.cuerpo));
    if (items.length) conCada(c.cuerpo, [m[1]], items);
  }

  // [productor |] while [IFS=…] read [opciones] [variables]; do …; done [< <(find …) | <<< "$(find …)"]
  for (const m of s.matchAll(/(?:^|[\s;&|(){}'"`])while[ \t]+(?:IFS=\S*[ \t]+)?read\b/g)) {
    if (++leidos > 200) break;
    const fr = finDeTramo(m.index + m[0].length);
    if (fr < 0) continue;
    // las variables: las palabras que no son opciones ni su valor (`read size f`: las dos); sin ninguna, REPLY
    const resto = s.slice(m.index + m[0].length, fr).trim().split(/\s+/).filter(Boolean);
    const variables = [];
    for (let k = 0; k < resto.length; k++) {
      if (/^-[a-zA-Z]*[dpntu]$/.test(resto[k])) { k++; continue; }
      if (resto[k].startsWith('-')) continue;
      if (/^[A-Za-z_]\w*$/.test(resto[k])) variables.push(resto[k]);
    }
    if (!variables.length) variables.push('REPLY');
    const d = despuesDelDo(s, fr);
    if (d < 0) continue;
    const c = cuerpoHastaDone(s, d);
    if (!c) continue;
    // el productor: el primer programa de la tubería que llega al `while` (con filtros en el medio), o lo que entra por
    // `< <(…)` o `<<< "$(…)"` después del `done`
    const inicio = inicioDeTramo(m.index + 1);
    const antes = s.slice(inicio, m.index + 1);
    const tuberia = antes.replace(/[|&\s({]+$/, '');
    const productores = /\|&?\s*[({]?\s*$/.test(antes) ? [primerPrograma(tuberia)] : [];
    // lo que entra después del `done`, con otras redirecciones antes (`done 2>/dev/null < <(find …)`, `done 3< <(…)`)
    // Se recorre a mano, una redirección por vez (cada una, una palabra que empieza con `N>` y termina en blancos): una
    // expresión con la repetición adentro tenía más de una lectura y podía tardar exponencial con un texto armado.
    const despues = s.slice(c.fin, c.fin + 4000);
    const REDIRECCION = /\d*>\S*\s+/y;
    const ENTRADA = /\d*<\s*<\(|<<<\s*"?\$\(/y;
    let k = /^\s*/.exec(despues)[0].length;
    for (let n = 0; n < 50; n++) {
      REDIRECCION.lastIndex = k;
      const r = REDIRECCION.exec(despues);
      if (!r) break;
      k = REDIRECCION.lastIndex;
    }
    ENTRADA.lastIndex = k;
    const entrada = ENTRADA.exec(despues);
    if (entrada) {
      const x = sustitucion(c.fin + ENTRADA.lastIndex - 2);
      if (x) productores.push(x.texto);
    }
    const items = productores.flatMap((p) => deFind(p, c.cuerpo));
    if (items.length) conCada(c.cuerpo, variables, items);
  }
  return out;
}

/**
 * La última palabra del texto como la lee el shell: un blanco dentro de comillas, de un `$(…)` o de comillas invertidas
 * no la corta. La lectura de siempre (palabrasEnteras) parte un `$(…)` en sus blancos y le saca su `)`; ésta sirve sólo
 * para mirar el destino entero de un `mv`/`cp` (A477). Devuelve el texto crudo de la palabra, con sus comillas, o null.
 */
function ultimaPalabraDelShell(texto) {
  const t = String(texto || '').replace(/\s+$/, '');
  let q = null;
  let hondo = 0;
  let desde = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q === "'") { if (ch === "'") q = null; continue; }
    if (ch === '\\') { i++; continue; }
    if (q === '"') { if (ch === '"') q = null; else if (ch === '$' && t[i + 1] === '(') { hondo++; i++; } else if (ch === ')' && hondo) hondo--; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    if (ch === '`') { const k = t.indexOf('`', i + 1); if (k < 0) return null; i = k; continue; }
    if (ch === '$' && t[i + 1] === '(') { hondo++; i++; continue; }
    if (ch === ')' && hondo) { hondo--; continue; }
    if (!hondo && /\s/.test(ch)) desde = i + 1;
  }
  return q || hondo ? null : t.slice(desde) || null;
}

/**
 * El destino a la Papelera de un `mv`/`cp` con una fecha en su nombre, cuando no hay duda: una sola carpeta dentro de la
 * Papelera de la casa (`~/.Trash/x-$(date +%H%M%S)`, `$HOME/.Trash/…`, la ruta entera), sin `..` ni otra `/`, y cada
 * `$(…)` es un `date +FORMATO` cuyo resultado no trae blancos ni `/`: lo que imprime otro programa sin comillas el shell
 * lo parte en palabras (`$(echo viejo .)` mueve a `.`), y con comillas puede traer `/` o `..`. Devuelve el destino, o null.
 */
// (sin el punto: dos fechas que imprimen `.` arman un `..` que el texto no muestra)
const FECHA_SIN_BLANCOS = /\$\(date\s+\+(?:[A-Za-z0-9_:+-]|%[YmdHMSsyjFT%])+\)/g;
function destinoEnLaPapeleraConSubcomando(palabra) {
  if (!palabra || !/\$\(/.test(palabra) || /\.\./.test(palabra)) return null;
  const v = palabra.replace(/^(["']?)([\s\S]*)\1$/, '$2');
  // en Windows la casa es `C:\Users\x`, y en un comando se escribe con `/`
  const casa = require('./path-resolver.js').slashPath(os.homedir()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^(?:~|\\$HOME|\\$\\{HOME\\}|${casa})/(?:\\.Trash|\\.local/share/Trash/files)/([^/]+)$`).exec(v);
  if (!m) return null;
  // fuera de las fechas no queda ningún `$(`, comilla invertida, blanco ni comilla
  const resto = m[1].replace(FECHA_SIN_BLANCOS, 'F');
  return /[$`\s'"\\]/.test(resto) || resto === m[1] ? null : v;
}

/**
 * Las palabras del texto como las lee el shell, crudas (con sus comillas): un blanco dentro de comillas, de un `$(…)` o
 * de comillas invertidas no corta, y un `#` al principio de una palabra corta el resto (un comentario). null si queda
 * una comilla o un `$(…)` abierto.
 */
function palabrasEnterasDelShell(texto) {
  const t = String(texto || '');
  const out = [];
  let q = null;
  let hondo = 0;
  let w = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q === "'") { w += ch; if (ch === "'") q = null; continue; }
    if (ch === '\\') { w += ch + (t[i + 1] || ''); i++; continue; }
    if (q === '"') { w += ch; if (ch === '"') q = null; else if (ch === '$' && t[i + 1] === '(') { hondo++; w += '('; i++; } else if (ch === ')' && hondo) hondo--; continue; }
    if (!hondo && !w && ch === '#') break;
    if (ch === "'" || ch === '"') { q = ch; w += ch; continue; }
    if (ch === '`') { const k = t.indexOf('`', i + 1); if (k < 0) return null; w += t.slice(i, k + 1); i = k; continue; }
    if (ch === '$' && t[i + 1] === '(') { hondo++; w += '$('; i++; continue; }
    if (ch === ')' && hondo) { hondo--; w += ch; continue; }
    if (!hondo && /\s/.test(ch)) { if (w) out.push(w); w = ''; continue; }
    w += ch;
  }
  if (q || hondo) return null;
  if (w) out.push(w);
  return out;
}

/**
 * El destino de una copia (`cp`, `mv`, `install`, `rsync`…) leído con sus palabras enteras: con `conT` (cp, mv, install,
 * ln: en rsync y scp `-t` es otra cosa), el de `-t`/`--target-directory`, también pegado (`-tDIR`, `-vtDIR`); si no, la
 * última palabra que no es una opción. `argumentos` es la palabra ya sin el nombre del programa; `sueltosDe(args)`,
 * cuando el programa tiene opciones con valor, devuelve `{ sueltos, carpeta }` sin esos valores.
 */
function destinoEnteroDeCopia(argumentos, sueltosDe, conT) {
  if (!argumentos) return null;
  let carpeta = null;
  for (let i = 0; conT && i < argumentos.length; i++) {
    const largo = /^--target-directory=(.+)$/.exec(argumentos[i]);
    const pegado = /^-[A-Za-z]*t(.+)$/.exec(argumentos[i]);
    if (largo) carpeta = largo[1];
    else if (pegado && !argumentos[i].startsWith('--')) carpeta = pegado[1];
    else if ((/^-[A-Za-z]*t$/.test(argumentos[i]) || argumentos[i] === '--target-directory') && argumentos[i + 1]) carpeta = argumentos[i + 1];
  }
  if (carpeta) return carpeta;
  if (sueltosDe) { const { sueltos, carpeta: c } = sueltosDe(argumentos); return c || sueltos[sueltos.length - 1] || null; }
  const sueltos = argumentos.filter((w) => !w.startsWith('-'));
  return sueltos[sueltos.length - 1] || null;
}

/**
 * El comando simple que empieza en el texto, entero: hasta el primer `;`, `&`, `|` o salto de renglón que está fuera de
 * comillas, de un `$(…)` y de comillas invertidas. Así un `$(cd r && git rev-parse …)` queda adentro, aunque la lectura
 * de los tramos lo haya cortado.
 */
function comandoSimpleDesde(texto) {
  const t = String(texto || '');
  let q = null;
  let hondo = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q === "'") { if (ch === "'") q = null; continue; }
    if (ch === '\\') { i++; continue; }
    if (q === '"') { if (ch === '"') q = null; else if (ch === '$' && t[i + 1] === '(') { hondo++; i++; } else if (ch === ')' && hondo) hondo--; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    if (ch === '`') { const k = t.indexOf('`', i + 1); if (k < 0) return t; i = k; continue; }
    if (ch === '$' && t[i + 1] === '(') { hondo++; i++; continue; }
    if (ch === ')' && hondo) { hondo--; continue; }
    if (!hondo && /[;&|\n]/.test(ch) && !(ch === '&' && /[<>]/.test(t[i - 1] || ''))) return t.slice(0, i);
  }
  return t;
}

/**
 * Cada comando simple entero que empieza con el tramo, en cada uno de los textos (el comando y lo que corre otro shell):
 * todas las veces que aparece, no sólo la primera (`cp x a && cp x b` empiezan igual).
 */
function comandosSimplesDelTramo(textos, tramo) {
  const t = String(tramo || '').trim();
  const out = [];
  if (!t) return out;
  for (const x of textos) {
    const s = String(x);
    for (let i = s.indexOf(t); i >= 0 && out.length < 50; i = s.indexOf(t, i + 1)) out.push(comandoSimpleDesde(s.slice(i)));
  }
  return out;
}

/** Las palabras sin las redirecciones (`2>/dev/null`, `> x`, `<x`, `2>&1`), que no son argumentos. */
function sinRedireccionesEnteras(palabras) {
  const out = [];
  for (let i = 0; i < (palabras || []).length; i++) {
    const w = palabras[i];
    if (/^\d*(?:[<>]{1,2}|&>>?|>&)(?:&?\d+)?$/.test(w)) { i++; continue; }
    if (/^\d*(?:[<>]{1,2}|&>>?|>&)/.test(w)) continue;
    out.push(w);
  }
  return out;
}

// La carpeta de las constancias, el registro del arnés y las exenciones, como partes de una ruta (no dentro de otro nombre)
// (`control-changes.jsonl`, y un nombre que cierra un `$(…)`: `$(echo <repo>/control-changes)/n.json`)
const NOMBRA_UNA_CONSTANCIA = /(?:^|[/"'`(\s])(?:control-changes(?:\.jsonl)?|gates\.log|exemptions\.jsonl)(?:[/"'`)\s]|$)/i;

/**
 * ¿Una copia que trae constancias, puesta en `ruta` (absoluta), queda donde ningún repo las lee? En la Papelera de la casa
 * (`~/.Trash`, `~/.local/share/Trash`), o en una carpeta temporal (`/tmp`, el TMPDIR, la de un trabajo de Claude Code,
 * `jobs/<id>/tmp` en su carpeta, que da tycon-home.js) fuera de todo repo. La carpeta temporal la decidió el dueño el 4/12 (T-416: los
 * laboratorios copian el repo entero a /tmp); hasta entonces, sólo la Papelera (A358). Cualquier otro destino frena.
 * `armado`: el destino escrito con un `$(…)`, comillas invertidas o una variable. Su lectura puede caer en otra carpeta
 * que la del shell, así que la carpeta temporal se exime sólo con el destino escrito tal cual.
 * `despues`: los tramos que siguen en el mismo comando. Si uno copia o mueve desde la copia temporal, no se exime: la
 * copia sigue camino a otro lugar que el freno no ve (`cp -R repo /tmp/m && cp -R /tmp/m/. .`, la revisión de Fable).
 */
// las rutas de la casa salen de scripts/setup/harness/tycon-home.js; en un clon de skills aparte no está, y la carpeta de
// un trabajo de Claude Code no se exime
const TYCON_HOME = (() => {
  const lib = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js');
  return require('fs').existsSync(lib) ? require(lib) : null;
})();

function copiaFueraDeLosRepos(ruta, dentroDeUnRepo, armado = false, despues = []) {
  const casa = process.env.HOME || os.homedir();
  const r = path.resolve(String(ruta));
  const R = require('./path-resolver.js');
  const bajo = (p) => R.isInside(r, p);
  if ([path.join(casa, '.Trash'), path.join(casa, '.local', 'share', 'Trash')].some(bajo)) return true;
  if (armado) return false;
  const tmp = os.tmpdir();
  let real = tmp;
  try { real = require('fs').realpathSync(tmp); } catch (_) { /* sin ella, la de la variable */ }
  // la carpeta de un trabajo de Claude Code: `jobs/<id>/tmp` dentro de la carpeta de Claude Code de la casa
  const jobs = TYCON_HOME ? path.join(TYCON_HOME.claudeDir(casa), 'jobs') : null;
  const desdeJobs = jobs ? R.relativeInside(jobs, r) : null;
  const deUnTrabajo = !!desdeJobs && /^[^/]+\/tmp(?:\/|$)/.test(desdeJobs);
  // `/tmp` es una carpeta sólo fuera de Windows: ahí la regla común la leería como `\tmp` de la unidad actual
  const fijas = process.platform === 'win32' ? [] : ['/tmp', '/private/tmp'];
  const temporal = [...fijas, tmp, real].some(bajo) || deUnTrabajo;
  const sigue = despues.some((t) => /^\s*(?:(?:sudo|command|env|then|do)\s+)*(?:cp|mv|rsync|ditto|install|scp|tar|zip|ln)\b/.test(String(t))
    && String(t).includes(path.basename(r)));
  return temporal && !sigue && !dentroDeUnRepo(r);
}

module.exports = { copiaFueraDeLosRepos, conCarpetasNombradas, conCarpetasPorTramo, CD_DEL_TRAMO, ordenesDeBucles, ultimaPalabraDelShell, destinoEnLaPapeleraConSubcomando, palabrasEnterasDelShell, destinoEnteroDeCopia, NOMBRA_UNA_CONSTANCIA, comandoSimpleDesde, comandosSimplesDelTramo, sinRedireccionesEnteras };
