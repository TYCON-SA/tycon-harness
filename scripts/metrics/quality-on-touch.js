#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * quality-on-touch.js — el termómetro de la calidad al tocar: cuatro números del arnés, cada uno con su ficha.
 *
 *   T-1438  los renglones de scripts/tools/coordination.js
 *   T-1439  los renglones de scripts/setup/harness.js
 *   T-1440  los bloques de código de navegador escritos dentro de una cadena o una plantilla, en los cuatro archivos de
 *           su lista fija; el total de todos los `.js` sale aparte, sin meta
 *   T-1441  los nombres distintos de variables de entorno que leen los `.js` (`process.env.X`, `process.env['X']` y
 *           desestructurando `{ X } = process.env`)
 *
 * Mide los `.js` de `scripts/` y `skills/`, sin las carpetas de pruebas ni las de código de terceros (`vendor/`). Un
 * número que no se puede medir sale «no medido» con el motivo, nunca 0.
 *
 * Usos:
 *   measure [--json] [--root <dir>]                 los cuatro números (sale 0 si midió, aunque alguno no se mida)
 *   notice --range <base>...<punta> [--root <dir>]  los avisos de un pedido: un archivo de una ficha tocado sin nombrarla
 *                                                   en ningún commit, y un «Cierra:» de una ficha que no llegó a su meta.
 *                                                   Sale siempre 0 y no escribe «::»: el prefijo de la CI lo pone
 *                                                   scripts/ci/public-ci.sh.
 * Con un uso mal escrito sale 2. Ninguno de los dos escribe archivos.
 *
 * La línea de base (scripts/metrics/quality-on-touch.json) sólo baja: la prueba quality-on-touch.test.js da rojo si un
 * número con meta sube. Un número que baja, o uno sin meta que sube, no frena: el aviso del pedido lo dice, con el
 * número que hay que escribir en la base. Así un pedido ajeno que achica un archivo medido, o suma una variable de
 * entorno, no se cae en la cola por un número que otro pedido ya movió.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { LOG_FORMAT, closesOf, commitsOfLog } = require('../lib/pr-messages.js');
const { sinGitDelPadre } = require('../lib/clean-git-env.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const BASE = 'scripts/metrics/quality-on-touch.json';
const MANIFIESTO = '.tycon-release.json';
const AVISO = '⚠️ quality-notice: ';
const REGLA = 'sacá primero a una función o archivo con nombre el bloque que tocás, sin cambiar lo que hace, y nombrá la ficha en el commit';

const COORD = 'scripts/tools/coordination.js';
const HARNESS = 'scripts/setup/harness.js';
const LISTA_T1440 = ['scripts/nightly/dashboard/runs.js', 'scripts/nightly/dashboard/seal.js', 'scripts/site/tabs/findings.js', 'scripts/lib/org-config.js'];
const FICHAS = ['T-1438', 'T-1439', 'T-1440', 'T-1441'];
/** Los archivos que vigila cada ficha: tocarlos sin nombrarla da aviso. T-1441 mira todos los `.js` y no vigila uno. */
const VIGILADOS = new Map([[COORD, 'T-1438'], [HARNESS, 'T-1439'], ...LISTA_T1440.map((f) => [f, 'T-1440'])]);

const aBarras = (p) => String(p).split('\\').join('/');

// ---------------------------------------------------------------------------------------------------------------------
// El lector de JavaScript: separa el código de los comentarios, las expresiones regulares y los literales.

/** Marca el lugar de un `${…}` dentro del texto de una plantilla. */
const HUECO = '\u0000';
/** Marca un literal dentro del código: `\u0001<n>\u0001`, con n su lugar en la lista de literales. */
const marca = (n) => `\u0001${n}\u0001`;

// después de estas palabras o signos, una `/` abre una expresión regular; después de un nombre o un `)`, divide
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const regexAllowed = (prev) => prev === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || REGEX_AFTER_WORD.has(prev);

/**
 * `{ codigo, literales }`: el código sin comentarios ni expresiones regulares, con cada cadena o plantilla cambiada por
 * su marca; y el texto de cada literal. El texto de una plantilla son sus partes fijas con un HUECO por cada `${…}`: lo
 * de adentro del `${…}` es código, y una plantilla anidada ahí es un literal aparte. Es una lectura aproximada (sin
 * análisis completo del lenguaje): una `/` ambigua se resuelve como en scripts/publishing/internal-history.js.
 */
function lexico(src) {
  const literales = [];
  let codigo = '';
  let i = 0;
  let prev = '';
  const n = src.length;
  const pila = [];      // 'llave' por cada `{` abierto; 'hueco' por cada `${` de una plantilla
  const abiertas = [];  // las plantillas abiertas, la de adentro al final
  const nuevo = () => { const lit = { texto: '' }; literales.push(lit); codigo += marca(literales.length - 1); return lit; };
  const cadena = (q) => {
    const lit = nuevo();
    i++;
    while (i < n && src[i] !== q && src[i] !== '\n') {
      if (src[i] === '\\') { lit.texto += src[i + 1] || ''; i += 2; } else lit.texto += src[i++];
    }
    if (src[i] === q) i++;
  };
  const plantilla = () => {   // desde adentro de la plantilla de arriba hasta su cierre, o hasta un `${`
    const lit = abiertas[abiertas.length - 1];
    while (i < n) {
      const c = src[i];
      if (c === '\\') { lit.texto += src[i + 1] || ''; i += 2; continue; }
      if (c === '`') { i++; abiertas.pop(); return; }
      // un blanco en el código a cada lado de un `${…}`: el código de dos huecos seguidos no se pega en un nombre
      if (c === '$' && src[i + 1] === '{') { i += 2; lit.texto += HUECO; codigo += ' '; pila.push('hueco'); prev = '{'; return; }
      lit.texto += c;
      i++;
    }
    abiertas.pop();
  };
  const regex = () => {
    i++;
    let clase = false;
    while (i < n && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (clase) { if (c === ']') clase = false; } else if (c === '[') clase = true; else if (c === '/') { i++; break; }
      i++;
    }
    while (i < n && /[a-z]/i.test(src[i])) i++;
  };
  if (src.startsWith('#!')) while (i < n && src[i] !== '\n') i++;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r') { codigo += c; i++; continue; }
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; codigo += ' '; continue; }
    if (c === '/' && d === '*') {
      const fin = src.indexOf('*/', i + 2);
      i = fin < 0 ? n : fin + 2;
      codigo += ' ';
      continue;
    }
    if (c === '"' || c === "'") { cadena(c); prev = 'x'; continue; }
    // un acento grave sin otro que lo cierre no abre una plantilla (una `/` mal leída no se come el resto del archivo)
    if (c === '`') {
      i++;
      if (src.indexOf('`', i) !== -1) { abiertas.push(nuevo()); plantilla(); }
      prev = 'x';
      continue;
    }
    // `i++` y `i--` terminan un valor: la `/` que sigue divide
    if ((c === '+' || c === '-') && d === c) { codigo += c + d; i += 2; prev = 'x'; continue; }
    // después de `<`, una `/` cierra una etiqueta de JSX (`</p>`), no abre una expresión
    if (c === '/') {
      if (regexAllowed(prev) && prev !== '<') { regex(); codigo += ' '; prev = 'x'; } else { codigo += c; i++; prev = '/'; }
      continue;
    }
    if (c === '{') { pila.push('llave'); codigo += c; prev = '{'; i++; continue; }
    if (c === '}') {
      const arriba = pila.pop();
      i++;
      if (arriba === 'hueco' && abiertas.length) { codigo += ' '; plantilla(); prev = 'x'; } else { codigo += c; prev = '}'; }
      continue;
    }
    // después de un punto es el nombre de una propiedad (`x.delete / 2`), no una palabra clave
    if (/[\w$]/.test(c)) {
      const desde = i;
      while (i < n && /[\w$]/.test(src[i])) i++;
      const palabra = src.slice(desde, i);
      codigo += palabra;
      prev = prev === '.' ? 'x' : palabra;
      continue;
    }
    codigo += c;
    prev = c;
    i++;
  }
  return { codigo, literales: literales.map((l) => l.texto) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Lo que cuenta cada número.

// la etiqueta, no un nombre que empieza igual («<script.workflow.js>» en un texto de uso)
const SCRIPT_ABRE = /<script(?=[\s>/])([^>]*)>/gi;
const SCRIPT_CIERRA = /<\/script/i;
const SCRIPT_TIPO = /\btype\s*=\s*["']?([^"'\s>]*)/i;
const TIPO_JS = /^(?:|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript|module)$/i;
// `document.x` y `window.x` como nombres, no dentro de otro («owner-window.js») ni al final de una oración («la window.»)
const NAVEGADOR = /(?<![\w$.\-/])(?:document|window)\.[A-Za-z_$]|\baddEventListener\(/;

/**
 * Los bloques de código de navegador de un literal: cada `<script>…</script>` sin `src` de JavaScript cuyo cuerpo no
 * es sólo `${…}` (ése es un envoltorio: el código cuenta donde está escrito); y si no hay ninguno, 1 si el texto usa el
 * navegador.
 */
function bloquesDe(texto) {
  let guiones = 0;
  for (const m of texto.matchAll(SCRIPT_ABRE)) {
    const atributos = m[1];
    if (/\bsrc\s*=/i.test(atributos)) continue;
    const tipo = SCRIPT_TIPO.exec(atributos);
    if (tipo && !TIPO_JS.test(tipo[1])) continue;
    const resto = texto.slice(m.index + m[0].length);
    const fin = resto.search(SCRIPT_CIERRA);
    // sin su cierre en el mismo literal es una palabra de un texto («… <new> <script>» en una ayuda de uso), no código
    if (fin < 0) continue;
    const cuerpo = resto.slice(0, fin);
    if (cuerpo.includes(HUECO) && !cuerpo.split(HUECO).join('').trim()) continue;
    guiones++;
  }
  if (guiones) return guiones;
  return NAVEGADOR.test(texto.split(HUECO).join(' ')) ? 1 : 0;
}

const ENV_PUNTO = /\bprocess\.env\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g;
const ENV_CORCHETE = /\bprocess\.env\s*(?:\?\.)?\s*\[\s*\u0001(\d+)\u0001\s*\]/g;
const ENV_DESARMA = /\{([^{}]*)\}\s*=\s*process\.env\b(?!\s*(?:\?\.|\.|\[))/g;
const NOMBRE = /^[A-Za-z_$][\w$]*$/;

/** Los nombres de entorno que lee un código (de `lexico`), con un nombre fijo; uno armado al correr no se puede contar. */
function entornoDe({ codigo, literales }) {
  const out = new Set();
  const delLiteral = (s) => { const m = /^\u0001(\d+)\u0001$/.exec(s); return m ? literales[Number(m[1])] : s; };
  for (const m of codigo.matchAll(ENV_PUNTO)) out.add(m[1]);
  for (const m of codigo.matchAll(ENV_CORCHETE)) { const t = literales[Number(m[1])]; if (NOMBRE.test(t)) out.add(t); }
  for (const m of codigo.matchAll(ENV_DESARMA)) {
    for (const parte of m[1].split(',')) {
      const p = parte.trim();
      if (!p || p.startsWith('...')) continue;
      const nombre = delLiteral(p.split(/[:=]/)[0].trim());
      if (NOMBRE.test(nombre)) out.add(nombre);
    }
  }
  return out;
}

const renglonesDe = (texto) => (texto.match(/\n/g) || []).length;

// ---------------------------------------------------------------------------------------------------------------------
// Qué archivos se miden.

const ES_MEDIDO = (rel) => /^(?:scripts|skills)\//.test(rel) && rel.endsWith('.js') && !rel.endsWith('.test.js')
  && !rel.split('/').slice(0, -1).some((d) => d === 'tests' || d === 'test' || d === '__tests__' || d === 'vendor');

function gitTop(root) {
  try {
    const top = execFileSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: sinGitDelPadre(), windowsHide: true }).trim();
    return fs.realpathSync.native(top) === fs.realpathSync.native(root);
  } catch { return false; }
}
function recorrer(root) {
  const out = [];
  const ir = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) ir(r); else if (e.isFile()) out.push(r);
    }
  };
  for (const d of ['scripts', 'skills']) if (fs.existsSync(path.join(root, d))) ir(d);
  return out;
}

/**
 * `{ archivos, armado }`: los `.js` medidos. La lista sale del manifiesto del arnés instalado, de git (lo commiteado y lo
 * nuevo sin ignorar, sólo lo que viaja en un árbol armado del repo privado) o del recorrido de la carpeta. `armado` dice
 * que el filtro de lo que viaja dejó algo afuera. Tira con el motivo si no puede armar la lista.
 */
function archivosMedidos(root) {
  const manifiesto = path.join(root, MANIFIESTO);
  if (fs.existsSync(manifiesto)) {
    let d;
    try { d = JSON.parse(fs.readFileSync(manifiesto, 'utf8')); } catch (e) { throw new Error(`${MANIFIESTO} no se deja leer (${e.code || e.message})`); }
    if (!d || !Array.isArray(d.files)) throw new Error(`${MANIFIESTO} no trae «files»`);
    return { archivos: d.files.map((f) => aBarras(f && f.path)).filter(ES_MEDIDO), armado: false };
  }
  if (gitTop(root)) {
    let lista;
    try {
      lista = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: sinGitDelPadre(), windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
        .split('\0').filter(Boolean).map(aBarras);
    } catch (e) { throw new Error(`git ls-files falló (${String(e.stderr || e.message).trim().split('\n')[0]})`); }
    const medidos = [...new Set(lista)].filter(ES_MEDIDO);
    let viaja;
    try { viaja = require('../publishing/internal-history.js').travels(root); } catch (e) { throw new Error(`no pude saber qué viaja: ${e.message}`); }
    const archivos = medidos.filter(viaja);
    return { archivos, armado: archivos.length !== medidos.length };
  }
  return { archivos: recorrer(root).map(aBarras).filter(ES_MEDIDO), armado: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// La medida.

function leer(root, rel) {
  try { return { texto: fs.readFileSync(path.join(root, rel), 'utf8') }; } catch (e) {
    return { noMedido: e.code === 'ENOENT' ? `no está ${rel}` : `no se deja leer ${rel} (${e.code || e.message})`, falta: e.code === 'ENOENT' };
  }
}

/**
 * Los cuatro números del arnés en `root`: `{ 'T-1438', 'T-1439', 'T-1440', 'T-1441', total, armado }`. Cada uno es
 * `{ ficha, valor, … }` o `{ ficha, noMedido: motivo }`.
 */
function medir(root = RAIZ) {
  const out = {};
  for (const [ficha, rel] of [['T-1438', COORD], ['T-1439', HARNESS]]) {
    const r = leer(root, rel);
    out[ficha] = r.noMedido ? { ficha, noMedido: r.noMedido } : { ficha, valor: renglonesDe(r.texto), archivo: rel };
  }
  const lecturas = new Map();
  const lexicoDe = (rel) => {
    if (!lecturas.has(rel)) { const r = leer(root, rel); lecturas.set(rel, r.noMedido ? r : { lex: lexico(r.texto) }); }
    return lecturas.get(rel);
  };
  const bloques = (lex) => lex.literales.reduce((s, t) => s + bloquesDe(t), 0);

  const faltan = [];
  const porArchivo = {};
  for (const rel of LISTA_T1440) {
    const r = lexicoDe(rel);
    if (r.noMedido) faltan.push(r.noMedido); else { const b = bloques(r.lex); if (b) porArchivo[rel] = b; }
  }
  out['T-1440'] = faltan.length ? { ficha: 'T-1440', noMedido: faltan.join('; ') }
    : { ficha: 'T-1440', valor: Object.values(porArchivo).reduce((s, v) => s + v, 0), porArchivo };

  let lista;
  try { lista = archivosMedidos(root); } catch (e) {
    out['T-1441'] = { ficha: 'T-1441', noMedido: e.message };
    out.total = { noMedido: e.message };
    out.armado = false;
    return out;
  }
  const nombres = new Set();
  let total = 0;
  const totalPorArchivo = {};
  const ilegibles = [];
  for (const rel of lista.archivos) {
    const r = lexicoDe(rel);
    // en la lista y no en el disco (borrado sin commitear) no es parte del árbol: no se mide; uno que está y no se deja
    // leer deja los dos números sin medir, porque contarían de menos
    if (r.noMedido) { if (!r.falta) ilegibles.push(r.noMedido); continue; }
    for (const nombre of entornoDe(r.lex)) nombres.add(nombre);
    const b = bloques(r.lex);
    if (b) { total += b; totalPorArchivo[rel] = b; }
  }
  if (ilegibles.length) {
    out['T-1441'] = { ficha: 'T-1441', noMedido: ilegibles.join('; ') };
    out.total = { noMedido: ilegibles.join('; ') };
    out.armado = lista.armado;
    return out;
  }
  out['T-1441'] = { ficha: 'T-1441', valor: nombres.size, nombres: [...nombres].sort() };
  out.total = { valor: total, porArchivo: totalPorArchivo };
  out.armado = lista.armado;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// La línea de base y la comparación.

/** La línea de base de `root`: `{ fecha, medidas: { ficha → { base, meta } } }`; tira con el motivo si no se lee. */
function leerBase(root = RAIZ) {
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(root, BASE), 'utf8')); } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `falta ${BASE}` : `${BASE} no se deja leer (${e.code || e.message})`);
  }
  if (!d || typeof d.medidas !== 'object' || !d.medidas) throw new Error(`${BASE} no trae «medidas»`);
  return d;
}

/**
 * Cada ficha contra su base: `{ ficha, estado, valor, base, meta, sinMeta, diferencia, motivo }`, con `estado` uno de
 * igual | subio | bajo | noMedido | noComparado | sinBase. En el árbol armado, T-1441 no se compara: el filtro de lo que
 * viaja deja afuera también lo propio del privado y lo idéntico a él, y un nombre único ahí daría un «bajó» falso.
 */
function comparar(medida, base) {
  return FICHAS.map((ficha) => {
    const m = medida[ficha] || { noMedido: 'no se midió' };
    const b = base.medidas[ficha];
    const meta = b && b.meta !== undefined ? b.meta : null;
    const fila = { ficha, valor: m.valor, base: b ? b.base : undefined, meta, sinMeta: meta === null };
    if (m.noMedido) return { ...fila, estado: 'noMedido', motivo: m.noMedido };
    if (ficha === 'T-1441' && medida.armado) {
      return { ...fila, estado: 'noComparado', motivo: 'árbol armado: lo que viaja deja afuera lo propio del privado y lo idéntico a él' };
    }
    if (!b || typeof b.base !== 'number') return { ...fila, estado: 'sinBase' };
    const diferencia = m.valor - b.base;
    return { ...fila, diferencia, estado: diferencia === 0 ? 'igual' : diferencia > 0 ? 'subio' : 'bajo' };
  });
}

/**
 * Si una fila de `comparar` da rojo en la prueba del repo: un número con meta que sube, o uno que no se pudo medir o no
 * tiene base. Un número que baja y uno sin meta que sube sólo avisan (`avisosDeBase`).
 */
function frena(f) {
  if (f.estado === 'subio') return !f.sinMeta;
  return f.estado === 'noMedido' || f.estado === 'sinBase';
}

const conSigno = (n) => (n > 0 ? `+${n}` : String(n));

/** El renglón de una fila de `comparar`, para la prueba y para quien lee. */
function mensajeDe(f) {
  const sinMeta = f.sinMeta ? ' (sin meta)' : '';
  switch (f.estado) {
    case 'igual': return `${f.ficha}: ${f.valor}, igual a la base${sinMeta}`;
    case 'subio': return f.sinMeta
      ? `${f.ficha} subió: mide ${f.valor} y la base es ${f.base} (${conSigno(f.diferencia)})${sinMeta}. No frena hasta que tenga meta; subí la base en ${BASE} cuando quieras dejarlo anotado: "${f.ficha}": { "base": ${f.valor}, … }`
      : `${f.ficha} subió: mide ${f.valor} y la base es ${f.base} (${conSigno(f.diferencia)})${sinMeta}. La base sólo baja: sacá el bloque a otro archivo, o subí la base a mano en ${BASE} y decilo en el pedido`;
    case 'bajo': return `${f.ficha} bajó: mide ${f.valor} y la base es ${f.base} (${conSigno(f.diferencia)})${sinMeta}. No frena; para dejar fijada la mejora, bajá la base en ${BASE}: "${f.ficha}": { "base": ${f.valor}, … }`;
    case 'noMedido': return `${f.ficha}: no medido: ${f.motivo}`;
    case 'noComparado': return `${f.ficha}: no comparado: ${f.motivo}`;
    default: return `${f.ficha}: falta en ${BASE}; escribí "${f.ficha}": { "base": ${f.valor}, "meta": … }`;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// El aviso de un pedido.

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: sinGitDelPadre(), windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}
const primerRenglon = (e) => String((e && (e.stderr || e.message)) || e).trim().split('\n')[0];

/**
 * Los avisos de la línea de base que no frenan: un número que bajó (con el número que hay que escribir) y uno sin meta
 * que subió. Sin base que leer no avisa nada acá: lo que rompe la base lo dice la prueba del repo.
 */
function avisosDeBase(medida, base) {
  if (!base) return [];
  return comparar(medida, base)
    .filter((f) => (f.estado === 'bajo' || f.estado === 'subio') && !frena(f))
    .map((f) => `${AVISO}${mensajeDe(f)}`);
}

/** Los renglones de aviso del rango `<base>...<punta>` en `root` (sin el prefijo de la CI). */
function avisosDe(root, rango) {
  if (!/^[^-\s]\S*\.\.\.\S+$/.test(rango)) return [`${AVISO}no medido: --range pide <base>...<punta> y recibió «${rango}»`];
  let tocados;
  let mensajes;
  try {
    tocados = git(root, ['diff', '--name-only', rango]).split('\n').filter(Boolean).map(aBarras);
    mensajes = commitsOfLog(git(root, ['log', LOG_FORMAT, rango.replace('...', '..')])).map((c) => c.message);
  } catch (e) { return [`${AVISO}no medido: git no pudo leer el rango ${rango} (${primerRenglon(e)})`]; }

  const out = [];
  const nombra = (ficha) => mensajes.some((m) => new RegExp(`\\bT-0*${ficha.slice(2)}\\b`).test(m));
  for (const archivo of tocados) {
    const ficha = VIGILADOS.get(archivo);
    if (ficha && !nombra(ficha)) out.push(`${AVISO}${archivo} (${ficha}): ${REGLA}`);
  }

  const medida = medir(root);
  let metas = {};
  let sinBase = null;
  try { metas = leerBase(root).medidas; } catch (e) { sinBase = e.message; }
  out.push(...avisosDeBase(medida, sinBase ? null : { medidas: metas }));

  const cierra = closesOf(mensajes).filter((f) => FICHAS.includes(f));
  if (cierra.length) {
    for (const ficha of cierra) {
      const m = medida[ficha];
      const b = metas[ficha];
      let por = null;
      if (m.noMedido) por = `no medido: ${m.noMedido}`;
      else if (sinBase) por = `no medido: ${sinBase}`;
      else if (!b || b.meta === null || b.meta === undefined) por = 'no tiene meta';
      else if (m.valor > b.meta) por = `mide ${m.valor} y su meta es ${b.meta}`;
      if (por) out.push(`${AVISO}${ficha} se cierra cuando su número llega a la meta, no con este pedido (${por}); sacá «Cierra: ${ficha}» del mensaje`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// El comando.

function renglonesDeMedida(m) {
  const out = [];
  for (const ficha of FICHAS) {
    const x = m[ficha];
    if (x.noMedido) { out.push(`${ficha}: no medido: ${x.noMedido}`); continue; }
    if (ficha === 'T-1440') out.push(`${ficha}: ${x.valor} bloques de código de navegador en su lista (${Object.entries(x.porArchivo).map(([f, v]) => `${f} ${v}`).join(', ') || 'ninguno'})`);
    else if (ficha === 'T-1441') out.push(`${ficha}: ${x.valor} nombres de variables de entorno`);
    else out.push(`${ficha}: ${x.valor} renglones de ${x.archivo}`);
  }
  out.push(m.total.noMedido ? `total de bloques de navegador: no medido: ${m.total.noMedido}` : `total de bloques de navegador en todos los .js (sin meta): ${m.total.valor}`);
  if (m.armado) out.push('árbol armado: la lista es lo que viaja al público');
  return out;
}

function principal(argv) {
  const [uso, ...resto] = argv;
  let root = RAIZ;
  let json = false;
  let rango = null;
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a === '--root' && resto[i + 1]) root = path.resolve(resto[++i]);
    else if (a === '--json') json = true;
    else if (a === '--range' && resto[i + 1]) rango = resto[++i];
    else return { codigo: 2, error: `no conozco «${a}»` };
  }
  if (uso === 'measure') {
    const m = medir(root);
    return { codigo: 0, salida: json ? JSON.stringify(m, null, 2) : renglonesDeMedida(m).join('\n') };
  }
  if (uso === 'notice') {
    if (!rango) return { codigo: 2, error: 'notice pide --range <base>...<punta>' };
    let avisos;
    try { avisos = avisosDe(root, rango); } catch (e) { avisos = [`${AVISO}no medido: ${primerRenglon(e)}`]; }
    return { codigo: 0, salida: avisos.join('\n') };
  }
  return { codigo: 2, error: 'uso: quality-on-touch.js measure [--json] [--root <dir>] | notice --range <base>...<punta> [--root <dir>]' };
}

if (require.main === module) {
  const r = principal(process.argv.slice(2));
  if (r.error) process.stderr.write(`quality-on-touch: ${r.error}\n`);
  if (r.salida) process.stdout.write(`${r.salida}\n`);
  process.exitCode = r.codigo;
}

module.exports = { medir, leerBase, comparar, frena, mensajeDe, avisosDeBase, avisosDe, lexico, bloquesDe, entornoDe, archivosMedidos, FICHAS, LISTA_T1440, BASE };
