'use strict';
/**
 * simulated-server.js — ¿este archivo de prueba simula el servidor de negocio?
 *
 * Una prueba de navegador que contesta el servidor con datos fabricados prueba la pantalla, no el servidor: no puede
 * contar como prueba en vivo. La matriz de verificación (`runtime-matrix.js`) usa esta detección sobre los specs que
 * corrió el portón E2E y sobre los guiones que corrió un humo.
 *
 * Las vías son las de las reglas REAL-C2 y REAL-C7 del control de realismo (`agents/tycon-e2e-realness-checker.md`):
 *   - `.route(` sobre un endpoint de negocio, con cualquier receptor (`page`, `context`, `page.context()`, un alias),
 *     cuyo manejador contesta (`fulfill`), corta (`abort`) o reescribe (`continue({ … })`). Sólo se salva un espía: un
 *     manejador que deja seguir la llamada sin cambios (`continue()`). Uno que delega en otra función o que no está
 *     escrito ahí cuenta: no se puede ver qué hace.
 *   - `routeFromHAR`, siempre.
 *   - importar `msw`, `@mswjs/…`, `nock`, `fetch-mock` o `jest-fetch-mock` (también con `import()` o `export … from`).
 * El patrón de la ruta pasa por la lista de endpoints de negocio; uno que no es un texto literal (una variable, una
 * función) cuenta como de negocio, salvo un nombre que el mismo archivo define una sola vez como un texto literal (se
 * lee ese texto) o un manejador que sólo sirve páginas HTML (`fulfill` con `contentType: 'text/html'` o un `.html`): la
 * página que contiene a la app no es un endpoint. Lo escrito dentro de un comentario o de una cadena no cuenta.
 *
 * La lista es copia exacta de la «Lista canónica de endpoint de negocio» del agente; una prueba compara las dos
 * (`tests/test-runtime-matrix.js`, T7). Las exclusiones se evalúan antes que la inclusión.
 *
 * Queda fuera lo que no pasa por esas vías (`addInitScript`, un `fetch` reemplazado a mano): no es una vía de REAL-C2 ni
 * de REAL-C7. La lectura es de texto, no un analizador de JavaScript.
 */
const fs = require('fs');
const path = require('path');

const SEGMENTOS = ['auth', 'login', 'logout', 'token', 'refresh', 'session', 'me', 'health', 'healthz', 'ping', 'ready',
  'metrics', 'telemetry', 'analytics'];
const PREFIJOS = ['/assets/', '/static/', '/_next/'];
const EXTENSIONES = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.avif', '.woff', '.woff2', '.ttf', '.otf',
  '.eot', '.css', '.map'];
const INCLUSION = /(api|graphql|rpc)/;

const LIBRERIAS_RE = /^(msw(\/.*)?|@mswjs\/.+|nock|fetch-mock|jest-fetch-mock)$/;
const EXT_GUION = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'];

/** ¿El patrón de una ruta interceptada es un endpoint de negocio? Primero las exclusiones, después la inclusión. */
function esDeNegocio(patron) {
  const p = String(patron);
  const sinConsulta = p.split(/[?#]/)[0];
  const segmentos = sinConsulta.split(/[\\/]+/).map((s) => s.toLowerCase());
  if (segmentos.some((s) => SEGMENTOS.includes(s))) return false;
  if (PREFIJOS.some((pre) => sinConsulta.includes(pre))) return false;
  const limpio = sinConsulta.replace(/[*$)\]]+$/, '');
  if (EXTENSIONES.some((ext) => limpio.toLowerCase().endsWith(ext))) return false;
  return INCLUSION.test(p);
}

/**
 * El texto con los comentarios y el contenido de las cadenas tapados por espacios (los saltos de línea quedan, así los
 * números de línea no cambian). Las comillas de las cadenas quedan: marcan dónde empieza el literal.
 */
function tapar(texto) {
  const s = String(texto);
  let out = '';
  let i = 0;
  const blanco = (c) => (c === '\n' ? '\n' : ' ');
  while (i < s.length) {
    const c = s[i];
    const d = s[i + 1];
    if (c === '\\') { out += s.slice(i, i + 2); i += 2; continue; }
    if (c === '/' && d === '/') {
      while (i < s.length && s[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) { out += blanco(s[i]); i++; }
      if (i < s.length) { out += '  '; i += 2; }
      continue;
    }
    // Un literal de regex (una `/` donde no puede haber una división): su contenido se tapa entero, para que una
    // comilla o un paréntesis de adentro no abran una cadena ni descuenten una llamada.
    if (c === '/' && empiezaRegex(out)) {
      out += c; i++;
      let enClase = false;
      while (i < s.length && s[i] !== '\n' && (enClase || s[i] !== '/')) {
        if (s[i] === '\\') { out += '  '; i += 2; continue; }
        if (s[i] === '[') enClase = true;
        else if (s[i] === ']') enClase = false;
        out += ' '; i++;
      }
      if (i < s.length && s[i] === '/') { out += '/'; i++; }
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      out += c; i++;
      while (i < s.length && s[i] !== c) {
        if (s[i] === '\\') { out += blanco(s[i]) + blanco(s[i + 1] || ''); i += 2; continue; }
        if (c !== '`' && s[i] === '\n') break;
        out += blanco(s[i]); i++;
      }
      if (i < s.length && s[i] === c) { out += c; i++; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

/**
 * ¿Una `/` en este punto empieza un literal de regex? Sí después de un operador, una apertura o una palabra clave.
 * Mira hacia atrás desde el final y sólo la cola: `tapar` la llama en cada `/` con todo lo leído, y una expresión sobre
 * el texto entero hace la cuenta cuadrática en un archivo grande.
 */
function empiezaRegex(previo) {
  let fin = previo.length;
  while (fin > 0 && /\s/.test(previo[fin - 1])) fin--;
  if (!fin) return true;
  // la palabra clave más larga tiene 6 letras: con 16 queda lugar para el límite de palabra de adelante
  const t = previo.slice(Math.max(0, fin - 16), fin);
  if (/[(,=:[!&|?{};+\-*%<>~^]$/.test(t)) return true;
  return /\b(return|typeof|case|do|else|in|of|new|delete|void|throw|await|yield)$/.test(t);
}

const lineaDe = (s, idx) => s.slice(0, idx).split('\n').length;

/** El índice del paréntesis que cierra el que abre en `abre` (en el texto tapado), o el final del texto. */
function cierre(tapado, abre) {
  let n = 0;
  for (let i = abre; i < tapado.length; i++) {
    if (tapado[i] === '(') n++;
    else if (tapado[i] === ')') { n--; if (n === 0) return i; }
  }
  return tapado.length;
}

/** El primer argumento de la llamada que abre en `abre`: { literal, valor } (valor null si no es un texto literal). */
function primerArgumento(original, tapado, abre) {
  let i = abre + 1;
  while (i < tapado.length && /\s/.test(tapado[i])) i++;
  const q = tapado[i];
  if (q === '"' || q === "'" || q === '`') {
    let j = i + 1;
    while (j < tapado.length && tapado[j] !== q) j++;
    const valor = original.slice(i + 1, j);
    if (q === '`' && valor.includes('${')) return { literal: false, valor: null };
    // un texto que sigue (`'**' + ENDPOINT`, `'http://x' + '/api/y'`) arma otro patrón: no es éste. Un tipo de
    // TypeScript (`'**/*.png' as any`, `as string`) no cambia el texto: sigue siendo éste
    if (!/^(?:\s+as\s+[A-Za-z_$][\w$]*)?\s*[,)]/.test(tapado.slice(j + 1))) return { literal: false, valor: null };
    return { literal: true, valor };
  }
  if (q === '/') {
    let j = i + 1;
    while (j < original.length && original[j] !== '/' && original[j] !== '\n') { if (original[j] === '\\') j++; j++; }
    return { literal: true, valor: original.slice(i + 1, j) };
  }
  return { literal: false, valor: null };
}

/**
 * Si el primer argumento de la llamada que abre en `abre` es un nombre suelto (`PORTAL`) que el mismo texto define una
 * sola vez, con `const`, fuera de toda función o bloque, como un texto literal entero
 * (`const PORTAL = 'http://localhost/portal.html';`), ese texto: { literal: true, valor }. Si no, null y cuenta como de
 * negocio. Para que nada lo pueda tapar (un parámetro, un `for`, una desestructuración, un `catch`, un `import`), el
 * nombre no puede aparecer en otro lado que en su definición y como el primer argumento de `route(` o de `goto(`.
 */
function constanteLiteral(original, tapado, abre) {
  const nombre = (tapado.slice(abre + 1).match(/^\s*([A-Za-z_$][\w$]*)\s*[,)]/) || [])[1];
  if (!nombre) return null;
  const n = nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const defs = [...tapado.matchAll(new RegExp(`(?:^|[^\\w$.])const\\s+${n}\\s*=\\s*`, 'g'))];
  if (defs.length !== 1) return null;
  const inicioDef = defs[0].index + defs[0][0].indexOf('const');
  if (profundidad(tapado, inicioDef) !== 0) return null;
  const i = defs[0].index + defs[0][0].length;
  const q = tapado[i];
  if (q !== '"' && q !== "'" && q !== '`') return null;
  const j = tapado.indexOf(q, i + 1);
  if (j < 0) return null;
  const valor = original.slice(i + 1, j);
  if (q === '`' && valor.includes('${')) return null;
  // lo que sigue al literal tiene que cerrar la definición: `'…' + x`, `'…'.replace(…)` o un `+` en el renglón de
  // abajo arman otro valor, aunque haya renglones en blanco o comentarios en el medio
  const sigue = tapado.slice(j + 1);
  if (!/^[ \t]*(;|\n|$)/.test(sigue)) return null;
  if (!/^[ \t]*;/.test(sigue) && /^[-+*/%.?:,|&[(`]/.test(sigue.trimStart())) return null;
  for (const u of tapado.matchAll(new RegExp(`(?<![\\w$.])${n}(?![\\w$])`, 'g'))) {
    const antes = tapado.slice(Math.max(0, u.index - 40), u.index);
    const despues = tapado.slice(u.index + nombre.length, u.index + nombre.length + 3);
    const esLaDefinicion = u.index > inicioDef && u.index < i;
    if (esLaDefinicion) continue;
    if (/\.\s*(?:route|goto)\s*\(\s*$/.test(antes) && /^\s*[,)]/.test(despues)) continue;
    return null;
  }
  return { literal: true, valor };
}

// cuántas llaves, paréntesis o corchetes abiertos hay antes de `pos` en el texto tapado
function profundidad(tapado, pos) {
  let d = 0;
  for (let k = 0; k < pos; k++) {
    const c = tapado[k];
    if (c === '{' || c === '(' || c === '[') d++;
    else if (c === '}' || c === ')' || c === ']') d--;
  }
  return d;
}

// el cuerpo de una página: un solo texto literal que empieza con una etiqueta (sin concatenar ni interpolar), o un
// nombre que es el de una página y nada más (`html`, `marco`, `portalHtml`; no `usersHtml` ni `apiPage`)
const NOMBRE_DE_PAGINA = /^(?:html|page|pagina|marco|frame|portal)(?:Html|Page)?$/i;
function cuerpoDePagina(o, t) {
  const m = t.match(/^\s*body\s*:\s*(['"`])([^'"`]*)\1\s*$/);
  if (m) {
    const i = t.indexOf(m[1]);
    const valor = o.slice(i + 1, i + 1 + m[2].length);
    return /^\s*</.test(valor) && !(m[1] === '`' && valor.includes('${'));
  }
  const n = t.match(/^\s*body\s*:\s*([A-Za-z_$][\w$]*)\s*$/);
  return !!n && NOMBRE_DE_PAGINA.test(n[1]);
}
// las únicas llamadas que puede tener un manejador que sólo sirve páginas: leer el pedido, leer la página del disco y
// contestar con `fulfill`
const LLAMADAS_DEL_MANEJADOR = new Set(['fulfill', 'request', 'url', 'isNavigationRequest', 'resourceType', 'method', 'readFileSync', 'readFile', 'async', 'function', 'if']);

/** Las propiedades de primer nivel de un objeto literal `{ … }` del texto tapado, como tramos del original. */
function propiedades(original, tapado, a, c) {
  const out = [];
  let d = 0;
  let desde = a + 1;
  for (let k = a + 1; k < c; k++) {
    const ch = tapado[k];
    if (ch === '{' || ch === '(' || ch === '[') d++;
    else if (ch === '}' || ch === ')' || ch === ']') d--;
    else if (ch === ',' && d === 0) { out.push({ o: original.slice(desde, k), t: tapado.slice(desde, k) }); desde = k + 1; }
  }
  const ultimo = { o: original.slice(desde, c), t: tapado.slice(desde, c) };
  if (ultimo.t.trim()) out.push(ultimo);
  return out;
}

/**
 * ¿Una llamada `fulfill(…)` (sus paréntesis en `a` y `c` del texto tapado) contesta una página HTML? Sí si su único
 * argumento es un objeto literal sin propagaciones, cuyas propiedades son sólo éstas: el estado 200, el tipo
 * `text/html` (con `contentType` o el encabezado `content-type`), y un cuerpo de página (un texto que empieza con una
 * etiqueta o un nombre de página), o `path` a un `.html`. Cualquier otra cosa puede ser datos: cuenta.
 */
function contestaUnaPagina(original, tapado, a, c) {
  const dentro = tapado.slice(a + 1, c).trim();
  if (!dentro.startsWith('{') || !dentro.endsWith('}')) return false;
  const oa = tapado.indexOf('{', a);
  const oc = tapado.lastIndexOf('}', c);
  let tipo = false;
  let cuerpo = false;
  for (const { o, t } of propiedades(original, tapado, oa, oc)) {
    const clave = (t.match(/^\s*(['"`]?)([\w$-]+)\1\s*:/) || [])[2];
    if (!clave) return false; // una propagación, un atajo `{ body }` o un método
    if (clave === 'status') { if (!/^\s*status\s*:\s*200\s*$/.test(o)) return false; }
    else if (clave === 'contentType') { if (!/^\s*contentType\s*:\s*(['"`])text\/html(;[^'"`]*)?\1\s*$/i.test(o)) return false; tipo = true; }
    else if (clave === 'headers') { if (!/^\s*headers\s*:\s*\{\s*(['"`])content-type\1\s*:\s*(['"`])text\/html(;[^'"`]*)?\2\s*,?\s*\}\s*$/i.test(o)) return false; tipo = true; }
    else if (clave === 'body') { if (!cuerpoDePagina(o, t)) return false; cuerpo = true; }
    else if (clave === 'path') { if (!/^\s*path\s*:\s*(['"`])[^'"`\n]*\.html?\1\s*$/i.test(o)) return false; tipo = true; cuerpo = true; }
    else return false;
  }
  return tipo && cuerpo;
}

/**
 * ¿El manejador de la ruta (entre `abre` y `fin` del texto tapado) sólo sirve páginas HTML? Sí si contesta con
 * `fulfill`, cada `fulfill` contesta una página (`contestaUnaPagina`) y no llama a nada más que a leer el pedido o la
 * página: ni corta, ni reescribe, ni delega en otra función.
 */
function soloSirvePaginas(original, tapado, abre, fin) {
  const cuerpo = tapado.slice(abre, fin + 1);
  if (/\.\s*(?:abort|continue)\b/.test(cuerpo)) return false;
  // una llamada escrita de otra forma (`r['abort']()`, `r.abort?.()`, `r.fulfill?.({ json })`) no se puede leer: cuenta.
  // Se mira desde la primera coma: el patrón no es del manejador
  const manejador = cuerpo.slice(Math.max(0, cuerpo.indexOf(',')));
  if (/\?\.|[\w$)\]]\s*\[/.test(manejador)) return false;
  const re = /\.\s*fulfill\s*\(/g;
  let m;
  let alguno = false;
  let resto = cuerpo;
  while ((m = re.exec(cuerpo))) {
    const a = abre + m.index + m[0].length - 1;
    const c = cierre(tapado, a);
    if (!contestaUnaPagina(original, tapado, a, c)) return false;
    resto = resto.slice(0, a - abre) + ' '.repeat(c - a + 1) + resto.slice(c - abre + 1);
    alguno = true;
  }
  if (!alguno) return false;
  // el primer argumento (el patrón) no es del manejador: se mira desde la primera coma de la llamada
  const coma = resto.indexOf(',');
  for (const llamada of (coma < 0 ? '' : resto.slice(coma)).matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!LLAMADAS_DEL_MANEJADOR.has(llamada[1])) return false;
  }
  return true;
}

/**
 * Las simulaciones del servidor de negocio en un texto: [{ linea, via }]. Las vías de arriba; lo que está en un
 * comentario o en una cadena no cuenta.
 */
function simulaServidor(texto) {
  const original = String(texto);
  const tapado = tapar(original);
  const hallazgos = [];
  // Cualquier receptor: `page`, `context`, `page.context()`, un alias, `page?.route`, `page['route']`.
  const rutaRe = /(?:\?\.|\.)\s*route\s*\(|\[\s*['"]route['"]\s*\]\s*\(/g;
  let m;
  while ((m = rutaRe.exec(tapado))) {
    const abre = m.index + m[0].length - 1;
    const fin = cierre(tapado, abre);
    const escrito = primerArgumento(original, tapado, abre);
    // un nombre suelto que el mismo archivo define como un texto literal se lee como ese texto
    const arg = escrito.literal ? escrito : constanteLiteral(original, tapado, abre) || escrito;
    if (arg.literal && !esDeNegocio(arg.valor)) continue;
    const cuerpo = tapado.slice(abre, fin + 1);
    let via;
    // con un patrón que es un nombre (una variable o un campo), un manejador que sólo sirve una página HTML (la página
    // que contiene a la app) no contesta un endpoint de negocio: no simula el servidor. Con un patrón escrito en la
    // llamada (un texto, una plantilla, una función o una regex), cuenta igual
    if (!arg.literal && /^\s*[A-Za-z_$][\w$.]*\s*,/.test(tapado.slice(abre + 1)) && soloSirvePaginas(original, tapado, abre, fin)) via = null;
    else if (/\.\s*fulfill\s*\(/.test(cuerpo)) via = 'route + fulfill';
    else if (/\.\s*abort\s*\(/.test(cuerpo)) via = 'route + abort';
    else if (/\.\s*continue\s*\(\s*[^)\s]/.test(cuerpo)) via = 'route + continue con cambios';
    // Sólo un espía se salva: un manejador que deja seguir la llamada sin cambios. Uno que delega en otra función, o
    // que no está escrito ahí, no se puede ver: cuenta.
    else if (/\.\s*continue\s*\(\s*\)/.test(cuerpo)) via = null;
    else via = 'route con un manejador que no se ve';
    if (via) hallazgos.push({ linea: lineaDe(original, m.index), via: arg.literal ? via : `${via} (patrón no literal)` });
  }
  const harRe = /\.\s*routeFromHAR\s*\(/g;
  while ((m = harRe.exec(tapado))) hallazgos.push({ linea: lineaDe(original, m.index), via: 'routeFromHAR' });
  for (const imp of importaciones(original, tapado)) {
    if (LIBRERIAS_RE.test(imp.de)) hallazgos.push({ linea: imp.linea, via: `importa ${imp.de}` });
  }
  return hallazgos.sort((a, b) => a.linea - b.linea);
}

/**
 * Lo que el texto importa (`import … from 'x'`, `import 'x'`, `import('x')`, `export … from 'x'`, `require('x')`),
 * fuera de comentarios: [{ de, linea }].
 */
function importaciones(original, tapado) {
  const out = [];
  const re = /\b(?:import\s*(?:\(\s*|[^'"`;()]*?\bfrom\s*)?|export\s[^'"`;()]*?\bfrom\s*|require\s*\(\s*)(['"])/g;
  let m;
  while ((m = re.exec(tapado))) {
    const abre = m.index + m[0].length - 1;
    const cierra = tapado.indexOf(m[1], abre + 1);
    if (cierra < 0) continue;
    out.push({ de: original.slice(abre + 1, cierra), linea: lineaDe(original, m.index) });
  }
  return out;
}

/** El archivo al que lleva un import relativo, probando las extensiones de guion y `/index.*`; null si no hay. */
function resolverRelativo(desde, de) {
  const base = path.resolve(path.dirname(desde), de);
  const candidatos = [base, ...EXT_GUION.map((e) => base + e), ...EXT_GUION.map((e) => path.join(base, 'index' + e))];
  for (const c of candidatos) {
    try { if (fs.statSync(c).isFile()) return c; } catch { /* no está: sigue con el próximo */ }
  }
  return null;
}

/**
 * Aplica `simulaServidor` a un archivo y a los que importa por ruta relativa (un nivel, como el control de realismo
 * con sus ayudantes). → { leido: true, hallazgos: [{ archivo, linea, via, importadoPor? }], omitidos: [{ de, motivo }] } o
 * { leido: false, motivo }. Un ayudante importado que no se encuentra o no se puede leer no frena (el spec se leyó),
 * pero queda en `omitidos`: quien llama avisa que no sabe si simuló.
 */
function deArchivo(ruta) {
  let texto;
  try { texto = fs.readFileSync(ruta, 'utf8'); } catch (e) { return { leido: false, motivo: e.code || e.message }; }
  const hallazgos = simulaServidor(texto).map((h) => ({ archivo: ruta, ...h }));
  const omitidos = [];
  const vistos = new Set([path.resolve(ruta)]);
  for (const imp of importaciones(texto, tapar(texto))) {
    if (!/^\.\.?\//.test(imp.de)) continue;
    const destino = resolverRelativo(ruta, imp.de);
    if (!destino) { omitidos.push({ de: imp.de, motivo: 'no está' }); continue; }
    if (vistos.has(destino)) continue;
    vistos.add(destino);
    let t2;
    try { t2 = fs.readFileSync(destino, 'utf8'); } catch (e) { omitidos.push({ de: imp.de, motivo: e.code || e.message }); continue; }
    // `importadoPor`: el spec que lo importa, para decir por qué ese spec cuenta como simulado
    for (const h of simulaServidor(t2)) hallazgos.push({ archivo: destino, importadoPor: ruta, ...h });
  }
  return { leido: true, hallazgos, omitidos };
}

module.exports = { SEGMENTOS, PREFIJOS, EXTENSIONES, INCLUSION, EXT_GUION, esDeNegocio, simulaServidor, deArchivo, tapar };
