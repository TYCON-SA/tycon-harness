#!/usr/bin/env node
'use strict';
// spanish-names.js — el freno de nombres NUEVOS en castellano en lo que ejecuta la máquina 
//
// POR QUÉ EXISTE: el núcleo público mezcla inglés y castellano en lo que alguien de afuera tiene que ESCRIBIR para usarlo
// —archivos, opciones, subcomandos, variables, claves de configuración—. Los renombres a inglés se hacen por tandas; sin este
// freno, lo que una tanda renombra lo vuelve a ensuciar el commit siguiente. La prosa, los mensajes, el contenido de las
// guías, los comentarios y los ids de los casos siguen en castellano: la convención está en
// guides/maintaining/english-names.md.
//
// QUÉ MIRA: lo que sale en alguna copia pública (la clasificación del exportador, reusada de new-names.js) y, de eso, sólo
// ejecutables, configuración, pruebas y el nombre de archivo de las guías de `guides/` (sin el sufijo de idioma; de un `.md`
// nunca el contenido, ni las guías de los paquetes, ni los casos del banco). El termómetro no cuenta las guías. Frena un nombre en castellano que NO EXISTE en
// ninguna parte de lo que sale ANTES del cambio (los dos repos; en un merge, en ningún padre): una ruta, una opción `--x`,
// un subcomando, una variable de entorno leída o una clave de un archivo de
// `schemaFiles`. Usar un nombre castellano que ya existe pasa: todavía no tiene reemplazo. Qué es castellano lo decide
// scripts/lib/spanish-words.json más el diccionario inglés del sistema (/usr/share/dict/words).
//
// MODOS: en el arnés del equipo (tiene team-profile.json, o perfil-equipo.json) lo que sale lo dice la lista blanca; en la copia pública (sin
// perfil) todo lo del repo sale, con las mismas reglas, y nunca sale 2 por no tener la configuración privada.
//
// CÓMO FALLA: 0 = pasa · 1 = hallazgos (el commit no se crea) · 2 = no pude mirar (tampoco se crea). Sin el otro repo,
// avisa fuerte y deja pasar. `TYCON_SPANISH_NAMES=0` lo apaga, lo dice en cada commit y deja constancia.
//
// EN EL REPO UNIDO (el arnés con agent-skills adentro) no hay «otro repo» en ningún modo: las dos fuentes
// son las dos mitades del mismo árbol, partidas por ruta (new-names.js → sourceOfPath). El freno y --count
// las arman así; cada hallazgo sale una vez, y un rango cuya base es de antes de la unión compara
// la mitad que esa base no trae con su propia historia.
//
// A mano:
//   node scripts/publishing/spanish-names.js [--repo <dir>] [--source arnes|agent-skills]      (lo stageado)
//   node scripts/publishing/spanish-names.js --range <base>...<punta>
//   node scripts/publishing/spanish-names.js --count [--json] [--repo <dir>] [--words <lista>]   (el termómetro)
// Guía: guides/maintaining/english-names.md

const fs = require('fs');
const path = require('path');
const nn = require('./new-names.js');
const exporter = require('../publishing/export.js');

const { CouldNotLook } = nn;
const WORDS_PATH = 'scripts/lib/spanish-words.json';
const CEILING_PATH = 'scripts/publishing/spanish-names-ceiling.json';
// el perfil del equipo con su nombre actual o el anterior (los dos dicen «este árbol es del equipo»)
const PROFILES = ['team-profile.json', 'perfil-equipo.json'];
const hasProfile = (dir) => PROFILES.some((n) => fs.existsSync(path.join(dir, n)));
const DEFAULT_DICT = '/usr/share/dict/words';
const LABEL = { path: 'ruta', option: 'opción', subcommand: 'subcomando', value: 'valor', env: 'variable', key: 'clave' };
const CEILING_FIELDS = ['files', 'folders', 'options', 'subcommands', 'values', 'env', 'keys', 'total'];
// Lo que puede cambiar qué sale o qué cuenta aunque no sea un ejecutable.
const TRIGGERS = [WORDS_PATH, CEILING_PATH, nn.CONFIG.list, nn.CONFIG.exporter];
const PACK = /^packs\/[^/]+\/pack\.json$/;

const say = (s) => process.stderr.write(`${s}\n`);

// ── la lista de palabras ─────────────────────────────────────────────────────────────────────────────────────────
/** Valida y arma la lista. Cualquier problema es «no pude mirar»: una lista rota no puede dar un verde. */
function loadWords(text, what) {
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new CouldNotLook(`${what} no es JSON válido (${e.message})`);
  }
  const problems = [];
  const list = (k) => {
    if (!Array.isArray(j[k]) || j[k].some((w) => typeof w !== 'string' || !w)) { problems.push(`«${k}» tiene que ser una lista de palabras`); return []; }
    return j[k].map((w) => w.toLowerCase());
  };
  const words = list('words');
  const ambiguous = list('ambiguous');
  const allowedWords = [];
  const allowedPaths = [];
  if (!Array.isArray(j.allowed)) problems.push('«allowed» tiene que ser una lista');
  for (const [i, a] of (Array.isArray(j.allowed) ? j.allowed : []).entries()) {
    if (!a || typeof a.reason !== 'string' || !a.reason.trim()) { problems.push(`allowed[${i}] no tiene reason: toda excepción dice por qué`); continue; }
    if (typeof a.word === 'string') allowedWords.push(a.word.toLowerCase());
    else if (Array.isArray(a.words)) allowedWords.push(...a.words.map((w) => String(w).toLowerCase()));
    else if (typeof a.path === 'string') allowedPaths.push({ path: a.path, reason: a.reason });
    else problems.push(`allowed[${i}] no dice qué permite (word, words o path)`);
  }
  const glossary = j.glossary && typeof j.glossary === 'object' && !Array.isArray(j.glossary) ? j.glossary : null;
  if (!glossary) problems.push('«glossary» tiene que ser un objeto castellano → inglés');
  const schemaFiles = Array.isArray(j.schemaFiles) ? j.schemaFiles.filter((x) => typeof x === 'string') : (problems.push('«schemaFiles» tiene que ser una lista de rutas'), []);
  // una palabra en dos listas: el freno no sabría qué hacer con ella
  const seen = new Map();
  for (const [name, arr] of [['words', words], ['ambiguous', ambiguous], ['allowed', allowedWords]]) {
    for (const w of new Set(arr)) {
      if (seen.has(w)) problems.push(`«${w}» está en dos listas (${seen.get(w)} y ${name})`);
      else seen.set(w, name);
    }
  }
  if (glossary) {
    const back = new Map();
    for (const [es, en] of Object.entries(glossary)) {
      if (typeof en !== 'string' || !en) { problems.push(`glossary.${es} no tiene la palabra en inglés`); continue; }
      if (back.has(en.toLowerCase())) problems.push(`el glosario no es inyectivo: «${back.get(en.toLowerCase())}» y «${es}» van a «${en}»`);
      else back.set(en.toLowerCase(), es);
      if (allowedWords.includes(es.toLowerCase())) problems.push(`«${es}» está en el glosario y en allowed`);
    }
  }
  if (problems.length) throw new CouldNotLook(`${what}: ${problems.join(' · ')}`);
  return {
    glossary: Object.fromEntries(Object.entries(glossary).map(([k, v]) => [k.toLowerCase(), v])),
    words: new Set(words), ambiguous: new Set(ambiguous), allowed: new Set(allowedWords), allowedPaths, schemaFiles,
  };
}

// ── qué es castellano ────────────────────────────────────────────────────────────────────────────────────────────
const ACCENT = /[À-ÿ]/;
const plain = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Las palabras de un nombre: guiones, guiones bajos, puntos, dígitos y mayúsculas internas las separan. */
function tokens(name) {
  return String(name)
    // un sha no es una palabra: de 7 a 40 (git) o 64 (sha256, como las firmas del dueño, `<hash>.json`)
    .replace(/(^|[^0-9A-Za-z])([0-9a-f]{7,40}|[0-9a-f]{64})(?=$|[^0-9A-Za-z])/g, (m, pre, hex) => (/\d/.test(hex) && /[a-f]/.test(hex) ? `${pre} ` : m))
    .replace(/([A-Z]+)([A-Z][a-zß-ÿ])/g, '$1 $2')   // una sigla pegada a una palabra: `HTMLParser` → HTML Parser
    .replace(/([a-zß-ÿ])([A-Z])/g, '$1 $2').split(/[^A-Za-zÀ-ÿ]+/).filter(Boolean);
}
const variants = (t) => {
  const v = [t];
  if (t.length > 4 && t.endsWith('es')) v.push(t.slice(0, -2));
  if (t.length > 3 && t.endsWith('s')) v.push(t.slice(0, -1));
  return v;
};
// El diccionario del sistema trae la palabra, no sus formas: `navigated`, `toggled`, `updated`, `running`, `entries`
// no están. Para decidir «es inglés» se prueban también las raíces; para «es castellano», nunca (sólo el plural simple).
// El plural INGLÉS: `-s`, y `-es` sólo después de s/x/z/ch/sh (`boxes`, `matches`). Con la regla castellana (`-es` suelto)
// `errores` o `versiones` caerían en `error`/`version` del diccionario y pasarían por inglesas.
const englishStems = (t) => {
  const v = [t];
  const add = (x) => { if (x.length >= 3) v.push(x); };
  if (t.length > 3 && t.endsWith('s')) add(t.slice(0, -1));
  if (/(s|x|z|ch|sh)es$/.test(t)) add(t.slice(0, -2));
  if (t.endsWith('ies')) add(`${t.slice(0, -3)}y`);
  if (t.endsWith('ied')) add(`${t.slice(0, -3)}y`);
  // sin `-er`: los infinitivos castellanos (`comer`, `tener`) caerían en una raíz inglesa (`come`, `ten`)
  for (const suf of ['ed', 'ing', 'ly']) {
    if (!t.endsWith(suf) || t.length - suf.length < 3) continue;
    const stem = t.slice(0, -suf.length);
    add(stem);
    add(`${stem}e`);
    if (/([bcdfgklmnprstvz])\1$/.test(stem)) add(stem.slice(0, -1));
  }
  if (t.endsWith('d')) add(t.slice(0, -1));
  return v;
};

const dictionaries = new Map();
/** El diccionario inglés y, si está al lado, el de nombres propios (`propernames` en macOS). null = no hay. */
function loadDictionary(p) {
  if (!dictionaries.has(p)) {
    let set = null;
    try {
      set = new Set(fs.readFileSync(p, 'utf8').split('\n').map((w) => w.trim().toLowerCase()).filter(Boolean));
      try { for (const w of fs.readFileSync(path.join(path.dirname(p), 'propernames'), 'utf8').split('\n')) if (w.trim()) set.add(w.trim().toLowerCase()); } catch { /* opcional */ }
    } catch { set = null; }
    dictionaries.set(p, set);
  }
  return dictionaries.get(p);
}

function makeDetector(words, { dictPath = DEFAULT_DICT } = {}) {
  const dict = loadDictionary(dictPath);
  const inSet = (set, t) => variants(t).some((x) => set.has(x));
  // 'word' = cuenta · 'ambiguous' = cuenta si hay otra · 'english' = no cuenta
  const classify = (raw) => {
    if (ACCENT.test(raw)) return 'word';
    const t = raw.toLowerCase();
    if (inSet(words.allowed, t)) return 'english';
    if (words.words.has(t)) return 'word';
    if (words.ambiguous.has(t)) return 'ambiguous';
    // una palabra inglesa EXACTA del diccionario no pasa a castellana por su singular (`indices`, `loss`, `tapas`)
    if (dict && t.length >= 3 && dict.has(t)) return 'english';
    if (inSet(words.words, t)) return 'word';
    if (inSet(words.ambiguous, t)) return 'ambiguous';
    if (t.length < 3 || !dict) return 'english';
    return englishStems(t).some((x) => dict.has(x)) ? 'english' : 'word';
  };
  function isSpanish(name) {
    const toks = tokens(name);
    const cls = toks.map(classify);
    const sure = toks.filter((_, i) => cls[i] === 'word');
    const amb = toks.filter((_, i) => cls[i] === 'ambiguous');
    const spanish = sure.length > 0 || amb.length > 1;
    return { spanish, words: spanish ? [...new Set([...sure, ...amb].map((w) => plain(w.toLowerCase())))] : [] };
  }
  return { isSpanish, dictionary: !!dict, dictPath };
}

/** La propuesta en inglés: sólo si el glosario tiene TODAS las palabras castellanas del nombre. */
function propose(name, det, words) {
  const { spanish, words: es } = det.isSpanish(name);
  if (!spanish) return null;
  const upper = name === name.toUpperCase() && /[A-Z]/.test(name);
  let missing = false;
  const out = String(name).replace(/[A-Za-zÀ-ÿ]+/g, (chunk) => chunk.replace(/([a-zß-ÿ])(?=[A-Z])/g, '$1\u0000').split('\u0000').map((part) => {
    const low = plain(part.toLowerCase());
    if (!es.includes(low)) return part;
    const en = words.glossary[low] || variants(low).map((v) => words.glossary[v]).find(Boolean);
    if (!en) { missing = true; return part; }
    if (upper) return en.toUpperCase();
    return part[0] === part[0].toUpperCase() ? en[0].toUpperCase() + en.slice(1) : en;
  }).join(''));
  return missing ? null : out;
}

// ── qué se mira de cada archivo ──────────────────────────────────────────────────────────────────────────────────
const CASES = /^scripts\/controls-bench\/cases\//;
const TEST = /(^|\/)(tests?|__tests__|fixtures?)\//;
const EXEC_EXT = /\.(js|mjs|cjs|sh|bash|ps1|psm1|py|command)$/;
// las guías del arnés: de un `.md` sólo se mira su nombre de archivo, nunca su contenido (es prosa). Las de los paquetes
// (`packs/*/guides/`) viajan en la capa del equipo, que tiene otro dueño y otro calendario: no se miran.
const GUIDE = /^guides\/(?:[^/]+\/)*[^/]+\.md$/i;
const isMd = (rel) => /\.md$/i.test(rel);
function kindOf(rel, text) {
  if (CASES.test(rel) || (isMd(rel) && !GUIDE.test(rel))) return null;
  if (isMd(rel)) return 'guide';
  const exec = EXEC_EXT.test(rel) || /(^|\/)\.githooks\//.test(rel) || /^#!/.test(text || '');
  const cfg = /\.json$/.test(rel);
  if (!exec && !cfg) return null;
  if (TEST.test(rel)) return 'test';
  return exec ? 'executable' : 'config';
}
const isExecutable = (rel, text) => EXEC_EXT.test(rel) || /(^|\/)\.githooks\//.test(rel) || /^#!/.test(text || '');
const isShell = (rel, text) => /\.(sh|bash|command)$/.test(rel) || /(^|\/)\.githooks\//.test(rel) || /^#!.*\b(ba|z)?sh\b/.test((text || '').split('\n', 1)[0]);

/**
 * Los segmentos de una ruta que son nombres: las carpetas y el archivo sin su extensión (ni `.test`/`.spec`). En un `.md`,
 * tampoco el sufijo de idioma (`organization-site.en.md`): dice en qué idioma está, no es parte del nombre.
 */
function pathNames(rel) {
  const segs = rel.split('/');
  let base = segs.pop().replace(/(\.(test|spec))?\.[A-Za-z0-9]+$/, '');
  if (isMd(rel)) base = base.replace(/\.(es|en)$/i, '');
  return [...segs, base].filter(Boolean);
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const SUBVAR = '(?:cmd|command|sub|subcmd|subcommand|subcomando|accion|action|verb|verbo|op|modo|mode)';
// también sobre una propiedad: `switch (a.cmd)`, `switch (args?.cmd)`
const SWITCH = new RegExp(`switch\\s*\\(\\s*(?:(?:[\\w$]+\\??\\.)*${SUBVAR}|process\\.argv\\[2\\]|argv\\[0\\]|args\\[0\\]|args\\._\\[0\\])\\s*\\)\\s*\\{`, 'g');

/**
 * El texto con los comentarios en blanco (mismo largo y mismos saltos de línea: las líneas no se mueven). Una opción o
 * una variable que sólo aparece en un comentario es prosa, no un nombre que la máquina lea. `js`: `//` y `/* *\/`, sin
 * tocar lo que está entre comillas (una URL no abre un comentario). `hash`: `#` al principio o después de un espacio,
 * fuera de comillas (`${#x}` y `$#` no son comentarios).
 */
function blankComments(text, style) {
  const out = text.split('');
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      // en shell, dentro de comillas simples la barra no escapa nada
      if (c === '\\' && !(style === 'hash' && quote === "'")) { i++; continue; }
      if (c === quote) quote = null;
      else if (c === '\n' && quote !== '`' && style === 'js') quote = null;
      continue;
    }
    if (style === 'js') {
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); const end = e < 0 ? text.length : e; blank(i, end); i = end - 1; continue; }
      if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? text.length : e + 2; blank(i, end); i = end - 1; continue; }
    } else {
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) { const e = text.indexOf('\n', i); const end = e < 0 ? text.length : e; blank(i, end); i = end - 1; }
    }
  }
  return out.join('');
}

/** Las etiquetas `case '…':` del bloque de un `switch` que abre en `open` (la `{`), contando sólo llaves de código. */
function switchCases(code, open) {
  const found = [];
  let depth = 0;
  let quote = null;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (depth === 1 && c === 'c' && !/[\w$.]/.test(code[i - 1] || '')) {
      const cm = /^case\s+(['"])([a-z][a-z0-9-]*)\1\s*:/.exec(code.slice(i, i + 80));
      if (cm) found.push({ name: cm[2], index: i });
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return found;
}
// Una opción que va en el arreglo de argumentos de uno de estos programas, o detrás de él en un guion de shell, es de
// ese programa, no del arnés: no es un nombre. Un intérprete (`node`, `bash`, `python3`) no está: corre guiones que
// pueden ser del arnés.
const FOREIGN_PROGRAMS = ['git', 'npm', 'gh', 'az', 'docker', 'tar'];
const FOREIGN_LITERAL = `(['"\`])(?:${FOREIGN_PROGRAMS.join('|')})\\1`;
const FOREIGN_CALL = new RegExp(`\\b(?:spawn|spawnSync|execFile|execFileSync)\\s*\\(\\s*${FOREIGN_LITERAL}\\s*,\\s*\\[`, 'g');
const FOREIGN_ARRAY = new RegExp(`\\[\\s*${FOREIGN_LITERAL}\\s*,`, 'g');

/**
 * El índice del `]` que cierra el `[` de `open`, o -1 si el arreglo no se lee entero. Se lee sólo un arreglo de argumentos
 * simple: textos entre comillas (sin salto de línea; uno con `${` no), nombres, puntos, comas, `+`, llamadas y arreglos
 * de adentro. Cualquier otra cosa (una expresión regular, una llave, un texto que no cierra, el final del archivo) da -1:
 * sin un cierre seguro, el tramo no se esconde.
 */
function closingBracket(code, open) {
  let depth = 0;
  let parens = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') j++;
        else if (code[j] === '\n' && c !== '`') return -1;
        else if (c === '`' && code[j] === '$' && code[j + 1] === '{') return -1;
        j++;
      }
      if (j >= code.length) return -1;
      i = j;
      continue;
    }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return parens === 0 ? i : -1; }
    else if (c === '(') parens++;
    else if (c === ')') { parens--; if (parens < 0) return -1; }
    else if (!/[\w$.,+\s-]/.test(c)) return -1;
  }
  return -1;
}

/**
 * Las posiciones del código que están dentro de un texto entre comillas: un `['git', …` escrito dentro de un texto no es
 * un arreglo de argumentos. Las comillas simples y dobles cierran en el salto de línea, como en `blankComments`.
 */
function quotedMask(code) {
  const inside = new Uint8Array(code.length);
  let quote = null;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      inside[i] = 1;
      if (c === '\\') { inside[i + 1] = 1; i++; continue; }
      if (c === quote || (c === '\n' && quote !== '`')) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
  }
  return inside;
}

/**
 * Los tramos `[desde, hasta]` de los arreglos de argumentos de un programa ajeno con nombre literal: el arreglo que sigue
 * a `spawn('git', [`, `spawnSync`, `execFile` o `execFileSync`, y el arreglo cuyo primer elemento es el programa
 * (`['git', …]`). Con el programa en una variable no hay tramo: no se sabe qué programa es. Tampoco lo hay si el arreglo
 * empieza dentro de un texto o no se lee entero: ahí las opciones se miden como siempre.
 */
function foreignArgRanges(code) {
  const ranges = [];
  const inside = quotedMask(code);
  const add = (start, open) => {
    if (inside[start]) return;
    const close = closingBracket(code, open);
    if (close >= 0) ranges.push([open, close]);
  };
  for (const m of code.matchAll(FOREIGN_CALL)) add(m.index, m.index + m[0].length - 1);
  for (const m of code.matchAll(FOREIGN_ARRAY)) add(m.index, m.index);
  return ranges;
}

// En un guion de shell, el programa ajeno en el lugar del comando: al principio de la línea o después de `;`, `&`, `|`,
// `(`, `{`, `!` o de una palabra que abre un comando (`then`, `do`, …), con asignaciones `X=1` delante.
const SHELL_FOREIGN = new RegExp(`(?:^|[;&|({!]|\\b(?:then|do|else|elif|if|while|until|time|exec|command|env)\\b)[ \\t]*(?:[A-Za-z_][A-Za-z0-9_]*=\\S*[ \\t]+)*(${FOREIGN_PROGRAMS.join('|')})(?=[ \\t])`, 'gm');

/**
 * El final del comando de shell que empieza en `from`: el `;`, `&`, `|`, `)`, `<` o `>` fuera de comillas, o el salto de
 * línea sin `\` delante. Un `--` suelto, un `$(`, `<(` o una comilla invertida también lo cortan, y una comilla que no
 * cierra en el renglón: lo que sigue puede ser otro comando, y ahí las opciones se miden como siempre.
 */
function shellCommandEnd(code, from) {
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (c === '\\') { if (code[i + 1] === '\n') { i++; continue; } i++; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== c && code[j] !== '\n') {
        if (c === '"' && code[j] === '\\') j++;
        else if (c === '"' && ((code[j] === '$' && code[j + 1] === '(') || code[j] === '`')) return j;
        j++;
      }
      if (code[j] !== c) return i;
      i = j;
      continue;
    }
    if (c === '$' && code[i + 1] === '(') return i;
    // un `--` suelto: lo que sigue ya no es del programa (`npm run x -- --y` se lo pasa a un guion que puede ser nuestro)
    if (c === '-' && code[i + 1] === '-' && /\s/.test(code[i - 1]) && /\s|^$/.test(code[i + 2] || '')) return i;
    if ('\n;&|)<>`'.includes(c)) return i;
  }
  return code.length;
}

/**
 * Los tramos `[desde, hasta]` de los comandos de un programa ajeno en un guion de shell (`git update-index --chmod=+x f`):
 * desde el programa hasta el final de su comando. Con el programa en una variable o detrás de una función propia no hay
 * tramo, ni si el programa está dentro de un texto: ahí las opciones se miden como siempre.
 */
function shellForeignRanges(code) {
  const ranges = [];
  const inside = quotedMask(code);
  for (const m of code.matchAll(SHELL_FOREIGN)) {
    const start = m.index + m[0].length - m[1].length;
    if (inside[start]) continue;
    ranges.push([start, shellCommandEnd(code, start + m[1].length)]);
  }
  return ranges;
}
const BASH_CASE = /case\s+"?\$\{?(?:1|cmd|CMD|sub|SUB|accion|ACCION|modo|MODO|comando|COMANDO|command|COMMAND|action|ACTION)(?::-[^}"]*)?\}?"?\s+in\b/g;

/** Los nombres de un archivo, por categoría: `[{ category, name, line }]`. */
function extract(rel, text, { schemaFiles = [] } = {}) {
  const kind = kindOf(rel, text);
  if (!kind || kind === 'guide' || text === null || text === undefined) return [];
  const out = [];
  const add = (category, name, index) => out.push({ category, name, line: lineAt(text, index) });
  if (isExecutable(rel, text)) {
    const shell = isShell(rel, text);
    const code = blankComments(text, /\.(js|mjs|cjs)$/.test(rel) || /^#!.*\bnode\b/.test(text.split('\n', 1)[0]) ? 'js' : 'hash');
    const foreign = shell ? shellForeignRanges(code) : foreignArgRanges(code);
    for (const m of code.matchAll(/(?:^|[\s'"`(\[|,])--([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?=[\s'"`=)\]|,;:]|$)/gm)) {
      const at = m.index + m[0].indexOf('--');
      const next = code[at + 2 + m[1].length] || '';
      // `--x;` o `((--x))` es un pre-decremento, no una opción
      if (next === ';' || (code[at - 1] === '(' && next === ')')) continue;
      if (foreign.some(([from, to]) => at > from && at < to)) continue;
      add('option', m[1], at);
    }
    for (const re of [/process\.env(?:\?\.|\.|\[\s*['"`])([A-Za-z_][A-Za-z0-9_]*)/g, /['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s+in\s+process\.env\b/g,
      /os\.environ(?:\.get\(|\[)\s*['"]([A-Za-z_][A-Za-z0-9_]*)/g, /os\.getenv\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)/g, /\$env:([A-Za-z_][A-Za-z0-9_]*)/g,
      /\b(TYCON_[A-Z0-9_]*[A-Z0-9])\b/g]) {
      for (const m of code.matchAll(re)) add('env', m[1], m.index);
    }
    // `const { A, B: b = 1 } = process.env`
    for (const m of code.matchAll(/\{([^{}]*)\}\s*=\s*process\.env\b/g)) {
      for (const item of m[1].split(',')) {
        const name = item.trim().split(/[:=\s]/)[0];
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) add('env', name, m.index);
      }
    }
    // en shell: `export A=1`, `export A B`, `export A` en su propia línea
    if (shell) {
      for (const m of code.matchAll(/^[ \t]*export[ \t]+([A-Za-z_][^;&|\n]*)/gm)) {
        for (const part of m[1].trim().split(/\s+/)) {
          const name = part.split('=')[0];
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) add('env', name, m.index);
          if (part.includes('=') && /^["']/.test(part.split('=')[1] || '')) break;   // el valor entre comillas puede tener espacios
        }
      }
    }
    // subcomandos: el despacho sobre el argumento de subcomando
    for (const m of code.matchAll(new RegExp(`\\b${SUBVAR}\\s*===?\\s*['"]([a-z][a-z0-9-]*)['"]`, 'g'))) add('subcommand', m[1], m.index);
    for (const m of code.matchAll(new RegExp(`['"]([a-z][a-z0-9-]*)['"]\\s*===?\\s*${SUBVAR}\\b`, 'g'))) add('subcommand', m[1], m.index);
    for (const m of code.matchAll(SWITCH)) for (const c of switchCases(code, m.index + m[0].length - 1)) add('subcommand', c.name, c.index);
    if (shell) {
      for (const m of code.matchAll(BASH_CASE)) {
        let at = m.index + m[0].length;
        let depth = 0;   // un `case … in` anidado dentro de una alternativa no corta el despacho, y sus etiquetas no son subcomandos
        for (const line of code.slice(at).split('\n')) {
          const opens = (line.match(/(?:^|[\s;(])case\s+\S.*?\s+in\b/g) || []).length;
          const closes = (line.match(/(?:^|[\s;])esac\b/g) || []).length;
          if (depth === 0 && closes > opens) break;
          const lm = depth === 0 && !opens ? /^\s*\(?\s*([^()\s#][^()]*?)\s*\)/.exec(line) : null;
          if (lm && !/^\s*[;]/.test(line)) {
            for (const alt of lm[1].split('|').map((x) => x.trim().replace(/^['"]|['"]$/g, ''))) {
              if (/^[a-z][a-z0-9-]*$/.test(alt)) add('subcommand', alt, at + line.indexOf(alt));
            }
          } else if (depth === 0 && opens) {
            // la alternativa puede abrir el case en la misma línea: `run) case "$2" in`
            const head = /^\s*\(?\s*([^()\s#][^()]*?)\s*\)\s*case\b/.exec(line);
            if (head) for (const alt of head[1].split('|').map((x) => x.trim())) if (/^[a-z][a-z0-9-]*$/.test(alt)) add('subcommand', alt, at + line.indexOf(alt));
          }
          depth += opens - closes;
          if (depth < 0) break;
          at += line.length + 1;
        }
      }
    }
  }
  if (kind === 'config' && schemaFiles.includes(rel)) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw new CouldNotLook(`${rel} está en schemaFiles y no es JSON válido (${e.message})`); }
    const keys = new Set();
    (function walk(o) {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (!k.includes('/')) keys.add(k); walk(v); }
    }(parsed));
    for (const k of keys) {
      const i = text.indexOf(JSON.stringify(k));
      add('key', k, i < 0 ? 0 : i);
    }
  }
  return out;
}

/** Una excepción por ruta (`allowed` con `path`, un glob de la raíz del repo): lo de esos archivos no es nuestro. */
const pathAllowed = (words, rel) => (words.allowedPaths || []).some((a) => exporter.coincide(a.path, rel));

// ── el conteo (el termómetro y --count) ──────────────────────────────────────────────────────────────────────────
/** Cuenta los nombres en castellano de un conjunto de archivos `[{ source, rel, text }]`: los distintos por categoría. */
function countFiles(files, words, det) {
  const detail = { executables: 0, tests: 0, config: 0, optionsOutsideTests: 0 };
  const folders = new Set();
  const sets = { option: new Set(), subcommand: new Set(), value: new Set(), env: new Set(), key: new Set() };
  const optionsOutside = new Set();
  let nFiles = 0;
  const yes = (name) => det.isSpanish(name).spanish;
  for (const f of files) {
    if (f.text === null || f.text === undefined || pathAllowed(words, f.rel)) continue;
    const kind = kindOf(f.rel, f.text);
    // las guías no cuentan: las que faltan renombrar las sigue su medición, no el techo
    if (!kind || kind === 'guide') continue;
    const names = pathNames(f.rel);
    const base = names[names.length - 1];
    if (yes(base)) {
      nFiles++;
      detail[kind === 'executable' ? 'executables' : kind === 'test' ? 'tests' : 'config']++;
    }
    names.slice(0, -1).forEach((seg, i) => { if (yes(seg)) folders.add(`${f.source}/${names.slice(0, i + 1).join('/')}`); });
    for (const x of extract(f.rel, f.text, { schemaFiles: words.schemaFiles })) {
      if (!yes(x.name)) continue;
      if (x.category === 'subcommand') sets.subcommand.add(`${path.posix.basename(f.rel)} ${x.name}`);
      else sets[x.category].add(x.name);
      if (x.category === 'option' && kind !== 'test') optionsOutside.add(x.name);
    }
  }
  detail.optionsOutsideTests = optionsOutside.size;
  const c = {
    files: nFiles, folders: folders.size, options: sets.option.size, subcommands: sets.subcommand.size, values: sets.value.size,
    env: sets.env.size, keys: sets.key.size,
  };
  c.total = c.files + c.folders + c.options + c.subcommands + c.values + c.env + c.keys;
  return { ...c, detail };
}

/** Para el exportador: el conteo de una copia ya armada (`final`: `{ fuente, ruta, datos }`). */
function countCopy(entries, harnessDir) {
  const words = loadWords(fs.readFileSync(path.join(harnessDir, WORDS_PATH), 'utf8'), WORDS_PATH);
  const det = makeDetector(words, { dictPath: process.env.TYCON_SPANISH_NAMES_DICTIONARY || DEFAULT_DICT });
  const files = entries.map((a) => ({ source: a.fuente, rel: a.ruta, text: textOf(a.datos) }));
  return { ...countFiles(files, words, det), dictionary: det.dictionary };
}

const textOf = (buf) => {
  if (buf === null || buf === undefined) return null;
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf));
  return b.includes(0) ? null : b.toString('utf8');
};

// ── argumentos ───────────────────────────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { mode: 'staged', source: 'arnes', json: false };
  const value = (i, flag) => {
    if (i >= argv.length || argv[i] === '' || argv[i].startsWith('--')) throw new CouldNotLook(`${flag} necesita un valor`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--repo') a.repo = value(++i, x);
    else if (x === '--source') a.source = value(++i, x);
    else if (x === '--staged') a.mode = 'staged';
    else if (x === '--range') { a.mode = 'range'; a.range = value(++i, x); } else if (x === '--count') a.mode = 'count';
    else if (x === '--words') a.words = value(++i, x);
    else if (x === '--json') a.json = true;
    else if (x === '--preview') a.preview = true;   // el aviso al escribir (on-publish-write.js): mira igual y no anota
    else throw new CouldNotLook(`opción desconocida: ${x}`);
  }
  if (!nn.SOURCES.includes(a.source)) throw new CouldNotLook(`--source es arnes o agent-skills (no «${a.source}»)`);
  return a;
}

// ── las fotos ────────────────────────────────────────────────────────────────────────────────────────────────────
const blobText = (read, source, entry) => (entry && entry.tipo === 'blob' ? textOf(read(source, entry.obj)) : null);

/**
 * Lo que sale en una foto: `files` (clave `source\0rel` → `{ source, rel, text() }`). En modo equipo, la clasificación
 * del exportador con la configuración de esa foto; en modo público, todo el árbol del repo propio.
 */
function shippedOf(snap) {
  const files = new Map();
  if (snap.public) {
    for (const e of snap.trees[snap.source]) {
      if (e.tipo !== 'blob') continue;
      files.set(`${snap.source}\0${e.ruta}`, { source: snap.source, rel: e.ruta, obj: e.obj, text: () => blobText(snap.read, snap.source, e) });
    }
    // leerlos todos en una tanda (`prefetch`): de a uno son dos procesos de git por archivo, minutos en el árbol entero
    if (typeof snap.read.prefetch === 'function') files.prefetch = (objs) => snap.read.prefetch(snap.source, objs);
    return files;
  }
  for (const pk of snap.ships.packages) {
    for (const [, a] of pk.files) {
      if (a.kind === 'translation') continue;
      const k = `${a.fuente}\0${a.ruta}`;
      if (files.has(k)) continue;
      files.set(k, {
        source: a.fuente,
        rel: a.ruta,
        text: () => {
          const pieces = snap.ships.ofFile(a.fuente, a.ruta).filter((p) => p.text !== null);
          return pieces.length ? pieces.map((p) => p.text).join('\n') : null;
        },
      });
    }
  }
  return files;
}

function teamSnapshot(name, trees, ctxBase, strict) {
  const snap = nn.snapshot(name, trees, { ...ctxBase, disk: false, allowMissing: !strict });
  if (snap.missingConfig) return null;
  const lista = nn.parseJson(snap.listText, `${nn.CONFIG.list} (${name})`);
  const table = nn.parseJson(snap.tableText, `${nn.CONFIG.table} (${name})`);
  const ctx = nn.contextFor(snap, { lista, table, strict });
  return nn.ships(snap, ctx);
}

// ── la corrida ───────────────────────────────────────────────────────────────────────────────────────────────────
function run(args) {
  const t0 = Date.now();
  const source = args.source;
  const other = source === 'arnes' ? 'agent-skills' : 'arnes';
  const startDir = args.repo ? path.resolve(args.repo) : process.cwd();
  if (!fs.existsSync(startDir)) throw new CouldNotLook(`--repo ${startDir} no existe`);
  const repo = nn.realOr(nn.hookGit(startDir, ['rev-parse', '--show-toplevel']).trim());

  // 1 · qué cambia, contra cada padre
  let parents;
  let afterTree;
  let range = null;
  if (args.mode === 'range') {
    const m = /^(.+?)(\.{2,3})(.+)$/.exec(args.range);
    if (!m) throw new CouldNotLook(`--range ${args.range}: tiene que ser <base>...<punta> o <base>..<punta>`);
    const rev = (ref) => {
      const r = nn.isolated(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { tolerate: true });
      if (r.status !== 0) throw new CouldNotLook(`no encuentro el commit «${ref}» en ${repo}`);
      return r.stdout.trim();
    };
    const tip = rev(m[3]);
    const base = m[2] === '...' ? nn.isolated(repo, ['merge-base', rev(m[1]), tip]).stdout.trim() : rev(m[1]);
    const commits = Number(nn.isolated(repo, ['rev-list', '--count', `${base}..${tip}`]).stdout.trim());
    if (!commits) return { outcome: 'not-measured', message: `nombres en castellano: no medido: el rango no trae commits (${args.range}) — la red de esta ejecución es el termómetro nocturno` };
    parents = [{ sha: base, changes: nn.parseChanges(nn.isolated(repo, ['diff', '-M', '-z', '--name-status', base, tip]).stdout) }];
    afterTree = () => nn.commitTree(repo, tip);
    range = { base, tip };
  } else {
    const { spawnGit } = require('../lib/clean-git-env.js');
    const head = spawnGit(repo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { env: process.env, timeout: 'none' });
    const shas = head.status === 0 ? [head.stdout.trim()] : [null];
    const mergeAbs = path.resolve(repo, nn.hookGit(repo, ['rev-parse', '--git-path', 'MERGE_HEAD']).trim());
    if (shas[0] && fs.existsSync(mergeAbs)) shas.push(...fs.readFileSync(mergeAbs, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean));
    parents = shas.map((sha) => ({ sha, changes: nn.parseChanges(nn.hookGit(repo, ['diff-index', '--cached', '-M', '-z', '--name-status', sha || nn.EMPTY_TREE])) }));
    afterTree = () => nn.indexTree(repo);
  }
  // en el repo unido (el arnés con agent-skills adentro) esta corrida mira sólo los cambios de su fuente
  // lógica, y la otra fuente es la otra mitad del mismo árbol: no se lee ningún otro clon (ver new-names.js). En un
  // rango que cruza la unión, la mitad que la base no trae se compara con su historia.
  let afterMemo = null;
  const afterOnce = () => (afterMemo || (afterMemo = afterTree()));
  const unified = nn.unifiedCheckout(repo) && (args.mode !== 'range' || nn.unifiedTree(afterOnce()));
  if (unified) parents = nn.unifiedParents(repo, parents, source, range);

  // 2 · si nada de lo tocado es un ejecutable, configuración, prueba o disparador, no se carga nada
  const touched = parents.flatMap((p) => p.changes);
  const trigger = (rel) => (source === 'arnes' && TRIGGERS.includes(rel)) || (source === 'agent-skills' && PACK.test(rel));
  // Por la ruta sola no se sabe: un `.zsh` o un `.template` con `#!` es un ejecutable (kindOf mira el texto). Acá sólo
  // se descarta lo que seguro no se mira; el resto lo decide kindOf con el contenido.
  const maybe = (rel) => !!rel && (trigger(rel) || ((!isMd(rel) || GUIDE.test(rel)) && !CASES.test(rel)));
  if (!touched.some((c) => (c.status !== 'D' && maybe(c.path)) || maybe(c.oldPath))) return { outcome: 'quiet' };

  // 3 · el modo: el arnés del equipo tiene perfil; la copia pública, no
  const otherInfo = unified ? { dir: repo } : nn.otherRepo(source);
  const harnessDisk = source === 'arnes' ? repo : otherInfo.dir;
  if (source === 'agent-skills' && otherInfo.missing) return { outcome: 'other-repo-missing', otherDir: otherInfo.dir, other };
  const isPublic = !hasProfile(harnessDisk);
  if (!isPublic && otherInfo.missing) return { outcome: 'other-repo-missing', otherDir: otherInfo.dir, other };

  const dirs = { [source]: repo, [other]: otherInfo.dir };
  const read = nn.blobReader(dirs);
  const trees = unified ? nn.splitTree(afterOnce()) : { [source]: afterOnce() };
  if (!isPublic && !unified) trees[other] = nn.commitTree(otherInfo.dir, otherInfo.head);
  // la copia de un solo repo: el arnés y agent-skills viven en la MISMA raíz, así que el árbol del
  // otro es el mismo índice (y en cada antes, el mismo commit) — sin eso, el lado agent-skills no encuentra la lista
  const mismaRaiz = isPublic && !otherInfo.missing && path.resolve(otherInfo.dir || '') === path.resolve(repo);
  if (mismaRaiz) trees[other] = trees[source];
  const beforeTrees = parents.map((p) => {
    if (unified) return nn.beforeHalves(repo, p);   // el antes de las dos fuentes: del mismo padre, o de su historia
    const t = { [source]: nn.commitTree(repo, p.sha) };
    if (!isPublic) t[other] = trees[other];
    else if (mismaRaiz) t[other] = t[source];
    return t;
  });
  const harnessTree = (t) => (unified || source === 'arnes' ? t.arnes : trees.arnes || []);
  const harnessText = (t, rel) => {
    const e = (harnessTree(t) || []).find((x) => x.ruta === rel);
    return blobText(read, 'arnes', e);
  };

  // 4 · la lista: la del después (sus palabras nuevas cuentan); las excepciones, sólo las que ya estaban (una excepción
  //     que llega en el mismo commit que el nombre que la necesita no vale: va aparte y la decide una persona)
  const afterWordsText = harnessText(trees, WORDS_PATH);
  if (afterWordsText === null) throw new CouldNotLook(`no está ${WORDS_PATH} — sin la lista de palabras no sé qué es castellano`);
  const afterWords = loadWords(afterWordsText, WORDS_PATH);
  let beforeWords = null;
  const beforeWordsText = parents[0].sha ? harnessText(beforeTrees[0], WORDS_PATH) : null;
  if (beforeWordsText !== null) {
    try { beforeWords = loadWords(beforeWordsText, `${WORDS_PATH} (antes)`); } catch (e) {
      say(`⚠️  nombres en castellano: la lista de antes no se deja leer (${e.message}) — las excepciones de este commit cuentan como si ya estuvieran`);
    }
  }
  const words = {
    ...afterWords,
    words: new Set([...afterWords.words, ...(beforeWords ? beforeWords.words : [])]),
    allowed: beforeWords ? new Set([...afterWords.allowed].filter((w) => beforeWords.allowed.has(w))) : afterWords.allowed,
    allowedPaths: beforeWords ? afterWords.allowedPaths.filter((a) => beforeWords.allowedPaths.some((b) => b.path === a.path)) : afterWords.allowedPaths,
    schemaFiles: [...new Set([...afterWords.schemaFiles, ...(beforeWords ? beforeWords.schemaFiles : [])])],
  };
  // una ambigua nueva también es una excepción (baja la palabra a «cuenta sólo con otra»): vale recién en el commit siguiente
  words.ambiguous = new Set([...afterWords.ambiguous].filter((w) => !words.words.has(w) && (!beforeWords || beforeWords.ambiguous.has(w))));
  const det = makeDetector(words, { dictPath: process.env.TYCON_SPANISH_NAMES_DICTIONARY || DEFAULT_DICT });
  if (!det.dictionary) say(`⚠️  nombres en castellano: sin diccionario inglés (${det.dictPath}) — uso sólo la lista de palabras`);
  const opts = { schemaFiles: words.schemaFiles };

  // 5 · lo que sale, después y antes
  const ctxBase = { dirs, read, harnessDisk };
  let afterShip;
  let beforeShips;
  if (isPublic) {
    afterShip = shippedOf({ public: true, source, trees, read });
    beforeShips = beforeTrees.map((t) => shippedOf({ public: true, source, trees: t, read }));
  } else {
    afterShip = shippedOf({ ships: teamSnapshot('el después', trees, ctxBase, true) });
    beforeShips = beforeTrees.map((t, i) => {
      const sh = parents[i].sha ? teamSnapshot(`el antes (${parents[i].sha.slice(0, 12)})`, t, ctxBase, false) : null;
      return sh ? shippedOf({ ships: sh }) : new Map();
    });
  }

  // 6 · qué se mira: lo cambiado (contra todos los padres) que sale, y lo que empieza a salir
  const changedIn = parents.map((p) => new Map(p.changes.map((c) => [c.path, c])));
  // ¿empieza a salir? (no salía antes: en un merge, en alguno de los padres)
  const startsShipping = (k) => !beforeShips.every((b) => b.has(k)) && !(beforeShips.some((b) => b.has(k)) && parents.length === 1);
  const looked = new Map();   // key → { source, rel, newPath }
  for (const c of parents[0].changes) {
    if (c.status === 'D') continue;
    if (!changedIn.every((m) => m.has(c.path) && m.get(c.path).status !== 'D')) continue;
    const k = `${source}\0${c.path}`;
    if (!afterShip.has(k)) continue;
    // la ruta es nueva para la copia si el archivo es nuevo, o si empieza a salir aunque el commit además lo modifique
    // (un modificado que empieza a salir por la lista blanca se juzga por su ruta, y en el repo unido el reparto del
    // doble aviso se lo deja a esta corrida, la de su fuente)
    const newPath = changedIn.every((m) => ['A', 'R', 'C'].includes(m.get(c.path).status)) || startsShipping(k);
    looked.set(k, { source, rel: c.path, newPath });
  }
  // en el repo unido, cada archivo que empieza a salir lo mira una sola de las dos corridas, para no avisar dos veces
  const mine = unified ? nn.startsHere(source, parents) : () => true;
  for (const [k, f] of afterShip) {
    if (looked.has(k)) continue;
    if (!startsShipping(k)) continue;
    if (!mine(f.source, f.rel)) continue;
    looked.set(k, { source: f.source, rel: f.rel, newPath: true });
  }

  // 7 · los candidatos: nombres en castellano de lo que se mira
  const candidates = [];
  for (const x of looked.values()) {
    const f = afterShip.get(`${x.source}\0${x.rel}`);
    if (pathAllowed(words, x.rel)) continue;
    const text = f.text();
    if (!kindOf(x.rel, text)) continue;
    if (x.newPath) {
      for (const seg of pathNames(x.rel)) {
        const s = det.isSpanish(seg);
        if (s.spanish) candidates.push({ category: 'path', name: seg, words: s.words, source: x.source, rel: x.rel });
      }
    }
    const seen = new Set();
    for (const n of extract(x.rel, text, opts)) {
      const key = `${n.category}\0${n.name}`;
      if (seen.has(key)) continue;
      const s = det.isSpanish(n.name);
      if (!s.spanish) continue;
      seen.add(key);
      candidates.push({ ...n, words: s.words, source: x.source, rel: x.rel });
    }
  }

  // 8 · ¿ya existía en lo que salía antes? (en algún padre; los dos repos)
  const findings = [];
  if (candidates.length) {
    // un nombre que ya estaba excusa sólo a un archivo de su mismo tipo: los de las guías, a una guía (mudarla de carpeta
    // con su nombre pasa); los del resto, al resto. Juntos, una guía castellana excusaría a un script nuevo con su nombre,
    // y una carpeta (la de las capturas de una guía) a una guía nueva que se llame como ella
    const pathSets = beforeShips.map((b) => {
      const s = { guide: new Set(), other: new Set() };
      for (const f of b.values()) {
        if (CASES.test(f.rel) || (isMd(f.rel) && !GUIDE.test(f.rel))) continue;
        const into = isMd(f.rel) ? s.guide : s.other;
        for (const seg of pathNames(f.rel)) into.add(seg.toLowerCase());
      }
      return s;
    });
    const contentNames = candidates.filter((c) => c.category !== 'path');
    const existing = beforeShips.map((b) => {
      const found = new Set();
      if (!contentNames.length) return found;
      if (b.prefetch) {
        // si la tanda falla, cada archivo se lee solo, como siempre (y ahí sale el error de ese archivo)
        try { b.prefetch([...b.values()].filter((f) => f.obj && maybe(f.rel)).map((f) => f.obj)); } catch { /* de a uno */ }
      }
      for (const f of b.values()) {
        if (!maybe(f.rel)) continue;
        const want = contentNames.filter((c) => !found.has(`${c.category}\0${c.name}`));
        if (!want.length) break;
        const text = f.text();
        if (text === null || !want.some((c) => text.includes(c.name))) continue;
        for (const n of extract(f.rel, text, opts)) found.add(`${n.category}\0${n.name}`);
      }
      return found;
    });
    const reported = new Set();
    for (const c of candidates) {
      const exists = c.category === 'path'
        ? pathSets.some((s) => s[isMd(c.rel) ? 'guide' : 'other'].has(c.name.toLowerCase()))
        : existing.some((s) => s.has(`${c.category}\0${c.name}`));
      const id = `${c.category}\0${c.name}\0${c.rel}`;
      if (exists || reported.has(id)) continue;
      reported.add(id);
      findings.push({ ...c, proposal: propose(c.name, det, words) });
    }
  }

  // 9 · el techo sólo sube en el commit que suma palabras a words
  if (source === 'arnes' && touched.some((c) => c.path === CEILING_PATH || c.oldPath === CEILING_PATH)) {
    const b = parents[0].sha ? harnessText(beforeTrees[0], CEILING_PATH) : null;
    const a = harnessText(trees, CEILING_PATH);
    if (b !== null && a !== null) {
      const before = nn.parseJson(b, `${CEILING_PATH} (antes)`);
      const after = nn.parseJson(a, CEILING_PATH);
      const raised = [];
      for (const [pkg, nums] of Object.entries(before)) {
        if (pkg.startsWith('__') || !nums || typeof nums !== 'object') continue;
        for (const [k, was] of Object.entries(nums)) {
          if (typeof was !== 'number') continue;
          const now = after[pkg] && typeof after[pkg] === 'object' ? after[pkg][k] : undefined;
          if (typeof now !== 'number') raised.push(`${pkg}.${k} pasa de ${was} a ${now === undefined ? 'sin cifra' : JSON.stringify(now)}`);
          else if (now > was) raised.push(`${pkg}.${k} sube de ${was} a ${now}`);
        }
      }
      const newWords = beforeWords ? [...afterWords.words].filter((w) => !beforeWords.words.has(w)) : [];
      if (raised.length && !newWords.length) findings.push({ category: 'ceiling', raised });
    } else if (a !== null) nn.parseJson(a, CEILING_PATH);
  }

  return { outcome: findings.length ? 'blocked' : 'clean', findings, files: looked.size, isPublic, ms: Date.now() - t0, source };
}

// ── el mensaje ───────────────────────────────────────────────────────────────────────────────────────────────────
function report(result) {
  const l = [`🛑 nombres nuevos en castellano en lo que ejecuta la máquina — el commit no se crea (${result.findings.length} hallazgo(s)):`, ''];
  let names = 0;
  for (const f of result.findings) {
    if (f.category === 'ceiling') {
      l.push(`  ${CEILING_PATH}: ${f.raised.join(' · ')} sin que el commit sume palabras a ${WORDS_PATH} — el techo sólo baja, salvo en el commit que le enseña palabras a la lista`);
      continue;
    }
    names++;
    const where = `${f.source === result.source ? '' : `${f.source}: `}${f.rel}${f.category === 'path' ? '' : `:${f.line}`}`;
    const shown = f.category === 'option' ? `--${f.name}` : f.name;
    const prop = f.proposal ? ` → en inglés: ${f.category === 'option' ? `--${f.proposal}` : f.proposal}` : ' → el glosario no tiene todas sus palabras: elegí el nombre en inglés';
    l.push(`  ${where}  [${LABEL[f.category]}]  ${shown} — en castellano: ${f.words.join(', ')}${prop}`);
  }
  if (names) {
    l.push('', 'Cómo salir, en este orden:',
      '  (a) El nombre en inglés (la propuesta al lado de cada hallazgo; el glosario está en guides/maintaining/english-names.md).',
      '  (b) Si la palabra es inglés técnico, un nombre propio o un slug ajeno: un «allowed» con su reason en',
      `      ${WORDS_PATH}, en un commit aparte y decidido por una persona.`);
  }
  l.push('', 'Guía: guides/maintaining/english-names.md.');
  return l.join('\n');
}

function record(args, { outcome, verdict, rule, findings = [] }) {
  if (args.mode !== 'staged' || args.preview) return;   // el aviso al escribir no es un commit
  const print = JSON.stringify([args.source, findings.map((f) => [f.category, f.source || '', f.rel || '', f.line || 0])]);
  try {
    require('../lib/guard-record.js').anotar({ freno: 'spanish-names', regla: rule, veredicto: verdict, cmd: print });
  } catch { /* la constancia es ayuda, no evidencia: nunca rompe el commit */ }
  void outcome;
}

// ── --count ──────────────────────────────────────────────────────────────────────────────────────────────────────
function count(args) {
  const startDir = args.repo ? path.resolve(args.repo) : process.cwd();
  const repo = nn.realOr(nn.hookGit(startDir, ['rev-parse', '--show-toplevel']).trim());
  const wordsFile = args.words ? path.resolve(args.words)
    : [path.join(repo, WORDS_PATH), path.resolve(__dirname, '..', '..', WORDS_PATH)].find((p) => fs.existsSync(p));
  if (!wordsFile || !fs.existsSync(wordsFile)) throw new CouldNotLook(`no está ${WORDS_PATH} — sin la lista de palabras no sé qué es castellano`);
  const words = loadWords(fs.readFileSync(wordsFile, 'utf8'), WORDS_PATH);
  const det = makeDetector(words, { dictPath: process.env.TYCON_SPANISH_NAMES_DICTIONARY || DEFAULT_DICT });
  if (!det.dictionary) say(`⚠️  nombres en castellano: sin diccionario inglés (${det.dictPath}) — uso sólo la lista de palabras`);
  const isPublic = !hasProfile(repo);
  const packages = {};
  if (isPublic) {
    const tree = nn.commitTree(repo, 'HEAD');
    const read = nn.blobReader({ arnes: repo, 'agent-skills': repo });
    packages.copy = countFiles(tree.filter((e) => e.tipo === 'blob').map((e) => ({ source: 'arnes', rel: e.ruta, text: blobText(read, 'arnes', e) })), words, det);
  } else {
    // en el repo unido las dos fuentes son las dos mitades del mismo HEAD, partidas por ruta
    const unified = nn.unifiedCheckout(repo);
    const otherInfo = unified ? { dir: repo } : nn.otherRepo('arnes');
    if (otherInfo.missing) throw new CouldNotLook(`no encontré agent-skills (${otherInfo.dir}): sin la segunda fuente no hay copia que contar`);
    const dirs = { arnes: repo, 'agent-skills': otherInfo.dir };
    const read = nn.blobReader(dirs);
    const trees = unified ? nn.splitTree(nn.commitTree(repo, 'HEAD'))
      : { arnes: nn.commitTree(repo, 'HEAD'), 'agent-skills': nn.commitTree(otherInfo.dir, otherInfo.head) };
    const ships = teamSnapshot('HEAD', trees, { dirs, read, harnessDisk: repo }, false);
    if (!ships) throw new CouldNotLook(`HEAD no tiene ${nn.CONFIG.list} ni ${nn.CONFIG.table}: sin la lista blanca no sé qué sale`);
    for (const pk of ships.packages) {
      const files = [];
      for (const [clave, a] of pk.files) if (a.kind !== 'translation') files.push({ source: a.fuente, rel: a.ruta, text: textOf(pk.content(clave)) });
      packages[pk.pkg] = countFiles(files, words, det);
    }
  }
  return { mode: isPublic ? 'public' : 'team', dictionary: det.dictionary, packages };
}

// ── cómo se nombra un nombre viejo en un archivo ──
// 🔴 Los que todavía LEEN, PROTEGEN o LIMPIAN un nombre viejo a propósito, cada uno con su motivo. No hay forma de
// hacerlo sin escribir el nombre viejo, y en una plantilla JSON no hay comentario donde declararlo. Cuando el motivo se
// va, el archivo sale de la lista: desde ahí, un nombre viejo en él vuelve a ser una mención de más.
const LEGACY_READERS = new Set([
  // el catálogo de producción de los productos, con su nombre y sus claves de antes: lo siguen leyendo, protegiendo y
  // revisando hasta que los productos lo migren (tiene su propia fecha en el mapa). production-index.js, además, pasa
  // una sola vez la memoria y el índice de antes a los nuevos y los borra
  'scripts/production/production-index.js', 'scripts/production/node-shim.sh', 'scripts/production/lint-production-json.js',
  'scripts/production/managed-settings.tycon-production.json.template', 'scripts/hooks/git-pre-commit-global.sh',
  // el catálogo de antes, y el reemplazo del aviso que el repo del equipo deja en su ruta vieja (lo reconoce como pieza
  // propia del freno hasta que se borren los reemplazos)
  'scripts/hooks/prod-access-guard.js',
  // el instalador borra los estados de antes (índice, memoria, registro) y traduce sus opciones de antes
  'scripts/production/install-guard.sh',
  // la puerta: un campo del registro que anota conserva su nombre de antes (es el formato del registro), y sus
  // comentarios nombran las claves del catálogo de antes, que los productos todavía usan
  'scripts/production/tycon-prod-sql',
  // la copia propia del freno: su vocabulario interno conserva el nombre de antes de las secciones (como la biblioteca
  // de la que sale), aunque del archivo de la máquina lee sólo `paths` e `integrations`
  'scripts/production/guard-libs/lib/tycon-config.js',
  // el aviso de arranque exige la regla del catálogo de antes en la configuración administrada
  'scripts/hooks/production-notice.js',
  // las claves de antes del archivo de la máquina, hasta el retiro (la copia del freno, en cambio, ya no las lee)
  'scripts/lib/tycon-config.js',
  // los controles del commit: la copia propia del repo privado busca los guiones de las skills también en la carpeta de
  // antes del renombre, para un arnés atrasado; sale con el retiro de los nombres viejos
  '.githooks/pre-commit-checks',
  // el termómetro mide también los commits de la medición (T5), donde el archivo de esquema del intérprete tenía su
  // nombre viejo: `schemaFiles` lista los dos (cada árbol tiene uno solo). Sale con el retiro, no con la escritura doble.
  'scripts/lib/spanish-words.json',
]);
// Los kinds de ruta y de clave: cómo se nombra el viejo en un archivo. Una ruta, entera y no como pedazo de
// otra (`x-viejo.js` no está dentro de `mi-x-viejo.js`); un archivo o un estado también por su nombre solo; una clave,
// sólo como clave de un JSON (`"clave":`), en `«…»` o entre acentos graves, y sólo en los archivos que nombran el
// archivo donde vive (con cualquiera de sus dos nombres): la misma palabra suelta es prosa.
// antes, cualquier cosa que no sea parte de un nombre (una `/` sí: la ruta vieja puede venir al final de una absoluta).
// `inside`: las carpetas que la ruta nueva agrega delante de la vieja (`pipelines/` en `x.yml` → `pipelines/x.yml`); ahí
// la vieja está dentro de la nueva y no es una mención. Detrás de otra cosa, sigue contando.
// `onlyAsPath`: una carpeta vieja de UN solo pedazo es también una palabra común (la de los instintos: «propone
// …», «Revisar y accionar …»); cuenta sólo escrita como ruta, con una barra detrás (`<vieja>/pending/`, `<vieja>\pending\`).
// La palabra suelta es prosa. El exportador decide igual (`rutaViejaRe`, que lee PATH_SEP_AHEAD de acá).
// Qué es «una barra detrás»: una `/`, o una `\` que NO abre una secuencia de escape de
// un string o de una expresión regular. `<vieja>\n`, `<vieja>\t`, `/<vieja>\b/` (también `\r`, `\f`, `\v`, `\0`, `\x`,
// `\u`, una comilla o un acento grave detrás de la `\`) no son una ruta. `\\` (la barra de Windows escrita dentro de un
// string: `"<vieja>\\pending"`) y `\/` (la barra escapada de un JSON o de una expresión regular) sí lo son. Borde elegido:
// una ruta de Windows cuyo pedazo siguiente empieza con una de esas letras (`<vieja>\notas`) no cuenta — se lee igual que
// un escape y no hay forma de distinguirlos mirando el texto; las subcarpetas de la carpeta mudada no empiezan así.
const PATH_SEP_AHEAD = '(?=/|\\\\(?![nrtbfv0xu\'"`]))';
const pathRe = (p, folder, inside, onlyAsPath) => new RegExp(`(?<![\\w.~-])${inside ? `(?<!(?:^|[^\\w.~-])${esc(inside)})` : ''}${esc(p)}${onlyAsPath ? PATH_SEP_AHEAD : folder ? '(?![\\w.@+~-])' : '(?![\\w.@+~/-])'}`);
/** Lo que la ruta nueva agrega delante de la vieja, si la nueva es `<carpetas>/<vieja>`; si no, nada. */
const addedPrefix = (oldRel, newRel) => {
  const o = oldRel.replace(/\/+$/, '');
  const n = String(newRel || '').replace(/^~\//, '').replace(/\/+$/, '');
  return n.length > o.length && n.endsWith(`/${o}`) ? n.slice(0, n.length - o.length) : '';
};
// El nombre suelto de un archivo renombrado: solo, detrás de `./` o detrás de SU carpeta. Detrás de otra carpeta es otro
// archivo con el mismo nombre (`lib/x.js` de agent-skills no es el `scripts/ci/x.js` renombrado).
const baseRe = (p, folder) => {
  const parent = path.posix.basename(path.posix.dirname(p));
  const where = parent && parent !== '.' ? `(?:(?<=(?:^|[^\\w.~-])${esc(parent)}/)|(?<=(?:^|[^\\w.~-])\\./)|(?<!/))` : '';
  return new RegExp(`(?<![\\w.~-])${where}${esc(path.posix.basename(p))}${folder ? '(?![\\w.@+~-])' : '(?![\\w.@+~/-])'}`);
};
function esc(x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// La misma ruta escrita a la Windows (`scripts\x.ps1`, o bajo la carpeta de la persona, `~\…\scripts\x.ps1`): las guías y las cabeceras de los
// .ps1 la usan de verdad, y el instalador ya la reescribe (`machineRewrites`); sin esta variante, una mención vieja así
// pasaría el control en verde.
const winRes = (p, folder, inside) => (p.includes('/') ? [pathRe(p.split('/').join('\\'), folder, inside ? inside.split('/').join('\\') : inside)] : []);
// Una ruta vieja detrás de una barra sigue contando —puede ser el final de una absoluta, `/…/tycon-claude-guides/<vieja>/`—,
// salvo que lo de delante de la barra arme con ella OTRA ruta del repo que existe:
// la carpeta de la raíz que se mudó a `inbox/instincts/` se llama igual que el último pedazo de `scripts/instincts/`, otra
// carpeta de verdad. `inside` resuelve sólo el caso de la ruta NUEVA; éste es el de una ruta ajena. Se prueban los pedazos
// de delante de a uno (`scripts/<vieja>`, `x/scripts/<vieja>`, …) contra el repo: en una absoluta a la vieja ninguno existe
// (`<raíz>/<vieja>` ya se mudó y la raíz no es una carpeta del repo), y un `$TCG`, un `~`, un `.` o un `..` cortan la
// cuenta, porque no son carpetas del repo. La ruta vieja misma (`scripts/ci/x.js` armada detrás de `ci/`) no exime aunque
// en su lugar quede el reemplazo.
const PATH_BEFORE = /[\w.~$@+\\/-]*$/;
function completesOtherRealPath(line, at, hit, dir, oldRel) {
  if (!dir || (line[at - 1] !== '/' && line[at - 1] !== '\\')) return false;
  const segs = line.slice(0, at - 1).match(PATH_BEFORE)[0].split(/[\\/]/);
  // `.dashboard/` es la salida de los procesos de la noche: no está en el repo, y lo de adentro es de ahí, no una carpeta mudada
  if (segs.filter(Boolean).pop() === '.dashboard') return true;
  const old = oldRel.replace(/\/+$/, '');
  const root = path.resolve(dir);
  let rel = hit.split('\\').join('/').replace(/\/+$/, '');
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    // un pedazo vacío es una barra doble o la barra escapada de una expresión regular (`inbox\/<vieja>`): una sola barra
    if (!s) continue;
    if (s === '.' || s === '..' || /[$~]/.test(s)) return false;
    rel = `${s}/${rel}`;
    if (path.posix.normalize(rel) === old) continue;
    const abs = path.resolve(root, rel);
    if (abs.startsWith(root + path.sep) && fs.existsSync(abs)) return true;
  }
  return false;
}
// `test(line, rel, dir)`: la línea nombra la ruta vieja en alguna aparición que no completa otra ruta real de `dir`.
const pathTest = (res, oldRel) => {
  const all = res.map((r) => new RegExp(r.source, 'g'));
  return (line, rel, dir) => all.some((g) => [...line.matchAll(g)].some((m) => !completesOtherRealPath(line, m.index, m[0], dir, oldRel)));
};
function pathMatchers(entries) {
  const out = [];
  for (const e of entries) {
    if (!e || typeof e.old !== 'string' || !e.old || typeof e.new !== 'string') continue;
    // un estado vive en la HOME, no en un repo: lo nombran los dos (la carpeta de la consola la escribe
    // agent-skills y la lee el arnés). `*` = se mira en las dos fuentes.
    const repo = e.repo || (e.kind === 'state-file' ? '*' : 'arnes');
    const old = e.old.replace(/^~\//, '');
    if (e.kind === 'folder') {
      const dir = old.replace(/\/+$/, '');
      const res = [pathRe(dir, true, addedPrefix(old, e.new), !dir.includes('/')), ...winRes(dir, true, addedPrefix(old, e.new))];
      out.push({ e, repo, res, test: pathTest(res, dir) });
    }
    // el nombre suelto sólo si cambia: un archivo que nada más cambia de carpeta sigue nombrándose igual en su ruta nueva
    else if (e.kind === 'file' || e.kind === 'state-file') {
      const renamed = path.posix.basename(old) !== path.posix.basename(e.new.replace(/^~\//, ''));
      // un estado puede ser una carpeta (`console-writes/<sesión>.jsonl`): ahí la barra después del nombre
      // también es una mención. En un archivo de estado nunca viene una barra detrás, así que no cuesta nada.
      const dirLike = e.kind === 'state-file';
      const inside = e.kind === 'file' ? addedPrefix(old, e.new) : '';
      const win = e.kind === 'file' ? winRes(old, dirLike, inside) : [];
      const res = renamed ? [pathRe(old, dirLike), baseRe(old, dirLike), ...win] : [pathRe(old, dirLike, inside), ...win];
      out.push({ e, repo, res, ...(e.kind === 'file' ? { test: pathTest(res, old) } : {}) });
    }
    else if (e.kind === 'config-file') out.push({ e, repo, res: [pathRe(old, false)] });
  }
  return out;
}
// Los esquemas AJENOS que se escriben con una clave vieja de un archivo del mapa y no son ese archivo: cada uno se reconoce por una clave propia en la misma línea (`marker`) y exime sólo SUS claves (`keys`).
// Una lista declarada, no «cualquier clave que el .json no tenga»: eso tomaría por clave datos, textos y ternarios, y dejaría
// pasar menciones viejas reales. Uno nuevo se suma acá, con su caso en spanish-names.test.js.
const FOREIGN_SCHEMAS = Object.freeze([
  { what: 'una entrada de scripts/tests/suites.json', marker: 'requiere', keys: ['raiz', 'ruta'] },
  { what: 'la tabla de reemplazos (replacements.json, privada)', marker: 'pares', keys: ['afuera'] },
]);
// el archivo de configuración de cada máquina y su lector: las claves del primero se nombran también por el segundo. El
// archivo, como lo nombra el mapa de nombres (`where`), lo dice su lector.
const MACHINE_CONFIG = require('../lib/tycon-config.js').DONDE_CLAVES;
const CONFIG_READER = 'tycon-config.js';
const quotedKeyRe = (k) => new RegExp(`(?<![\\w-])\\\\?["']${esc(k)}\\\\?["']\\s*:`);
/**
 * Las menciones de una clave vieja: como clave JSON (`"x":`) o en prosa («x», `x`), en un archivo que nombra el .json de
 * la clave. Lo que NO es esa clave aunque se escriba igual (cada una, una regla precisa):
 *   · `"x":` dentro de OTRO .json es una clave de ese otro archivo (la de un fixture no es la de budget.json);
 *   · `"x":` en una línea de un esquema ajeno DECLARADO (FOREIGN_SCHEMAS), si `x` es una clave de ese esquema;
 *   · en prosa, «x»/`x` seguido de «privado» es la clave de la tabla PRIVADA (replacements.json), que no cambia;
 *   · en prosa, un viejo que es el nombre de una transformación del exportador es ese id (`opts.ids`), que no cambia:
 *     la clave se busca, en ese caso, sólo en su forma JSON.
 * `test(line, rel)` dice si la línea la nombra; `res` es el filtro grueso por archivo.
 */
function keyMatchers(entries, opts = {}) {
  const out = [];
  const files = entries.filter((x) => x && x.kind === 'config-file');
  const ids = new Set(opts.ids || []);
  for (const e of entries) {
    if (!e || e.kind !== 'key' || typeof e.old !== 'string' || !e.old || typeof e.where !== 'string') continue;
    // el archivo donde vive la clave, con sus dos nombres (el where nombra el nuevo; el mapa dice el viejo)
    const names = new Set([path.posix.basename(e.where)]);
    for (const f of files) if (f.new === e.where || f.old === e.where) { names.add(path.posix.basename(f.new)); names.add(path.posix.basename(f.old)); }
    const k = esc(e.old);
    const json = new RegExp(`\\\\?["']${k}\\\\?["']\\s*:`);
    const notPrivate = '(?![ \\t]+(?:privad|PRIVAD))';
    const prose = ids.has(e.old) ? [] : [new RegExp(`«${k}»${notPrivate}`), new RegExp(`\`${k}\`${notPrivate}`)];
    const foreign = FOREIGN_SCHEMAS.filter((s) => s.keys.includes(e.old)).map((s) => quotedKeyRe(s.marker));
    // las claves del archivo de la máquina se escriben también con punto (`integrations.<vieja>`) y como argumento del
    // lector (`tycon-config.js key <vieja>`, `get <sección>.<vieja>`) El prefijo es
    // cualquier otra clave del mismo archivo (las secciones están en el mapa con sus dos nombres).
    const config = [];
    if (e.where === MACHINE_CONFIG) {
      const sections = [...new Set(entries.filter((x) => x && x.kind === 'key' && x.where === e.where && x !== e).flatMap((x) => [x.old, x.new]))].map(esc);
      if (sections.length) config.push(new RegExp(`(?<![A-Za-z0-9_.-])(?:${sections.join('|')})\\.${k}(?![A-Za-z0-9_-])`));
      config.push(new RegExp(`${esc(CONFIG_READER)}["'\`]?\\s+(?:key|get)(?:\\s+--?[A-Za-z-]+)*\\s+["']?(?:[A-Za-z_]+\\.)?${k}(?![A-Za-z0-9_-])`));
      names.add(CONFIG_READER);
    }
    const test = (line, rel) => {
      if (prose.some((r) => r.test(line)) || config.some((r) => r.test(line))) return true;
      if (!json.test(line)) return false;
      if (rel && /\.json$/i.test(rel) && !names.has(path.posix.basename(rel))) return false;
      return !foreign.some((r) => r.test(line));
    };
    out.push({ e, repo: e.repo || 'arnes', names: [...names], res: [json, ...prose, ...config], test });
  }
  return out;
}
function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    say(`⛔ nombres en castellano: no pude mirar — ${e.message}`);
    return 2;
  }
  if (args.mode === 'count') {
    try {
      const out = count(args);
      if (args.json) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      else for (const [pkg, c] of Object.entries(out.packages)) process.stdout.write(`${pkg}: ${CEILING_FIELDS.map((k) => `${k} ${c[k]}`).join(' · ')}\n`);
      return 0;
    } catch (e) {
      const known = e instanceof CouldNotLook || e instanceof exporter.NoPudo;
      say(`⛔ nombres en castellano: no pude contar — ${known ? e.message : (e && e.stack) || e}`);
      return 2;
    }
  }
  if (process.env.TYCON_SPANISH_NAMES === '0') {
    say('⚠️  nombres en castellano: APAGADO (TYCON_SPANISH_NAMES=0) — no se miró si entran nombres nuevos en castellano en lo que se publica. Lo que entre así lo cuenta el termómetro esa noche.');
    record(args, { outcome: 'disabled', verdict: 'escape', rule: 'disabled' });
    return 0;
  }
  let result;
  try {
    result = run(args);
  } catch (e) {
    const known = e instanceof CouldNotLook || e instanceof exporter.NoPudo;
    say(`⛔ nombres en castellano: no pude mirar — ${known ? e.message : (e && e.stack) || e}. No poder mirar no es verde: el commit no se crea.`);
    record(args, { outcome: 'could-not-look', verdict: 'bloqueo', rule: 'could-not-look' });
    return 2;
  }
  if (result.outcome === 'not-measured') {
    say(`${/^true$/i.test(process.env.TF_BUILD || '') ? '##vso[task.logissue type=warning]' : '⚠️  '}${result.message}`);
    return 0;
  }
  if (result.outcome === 'quiet') return 0;
  if (result.outcome === 'other-repo-missing') {
    say(`⚠️⚠️ nombres en castellano: no encontré ${result.other} (${result.otherDir}) — no se miró si entran nombres nuevos en castellano en lo que se publica. `
      + `Cloná o ubicá ${result.other}${result.other === 'agent-skills' ? ' o seteá TYCON_SKILLS_DIR' : ' o seteá TYCON_GUIDES_DIR'}.`);
    record(args, { outcome: 'other-repo-missing', verdict: 'paso', rule: 'other-repo-missing' });
    return 0;
  }
  const blocked = result.findings.length > 0;
  const rule = !blocked ? 'clean' : result.findings.some((f) => f.category !== 'ceiling') ? 'new-spanish-name' : 'ceiling-raised';
  record(args, { outcome: result.outcome, verdict: blocked ? 'bloqueo' : 'paso', rule, findings: result.findings });
  if (args.json) process.stdout.write(`${JSON.stringify({ outcome: result.outcome, blocked, files: result.files, findings: result.findings.length, ms: result.ms })}\n`);
  if (blocked) say(report(result));
  return blocked ? 1 : 0;
}

if (require.main === module) process.exitCode = main();

module.exports = {
  CouldNotLook, WORDS_PATH, CEILING_PATH, loadWords, makeDetector, tokens, propose, kindOf, extract, pathNames, countFiles, countCopy,
  pathMatchers, keyMatchers, FOREIGN_SCHEMAS, LEGACY_READERS,
};
