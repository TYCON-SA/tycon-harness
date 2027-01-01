'use strict';
/**
 * screen-change.js — ¿una pantalla cambió algo más que textos, colores o estilos? Si no, no pide maqueta.
 *
 * Parte el archivo de antes y el de después en piezas y las compara de a una. Todo tiene que ser igual, salvo:
 *   · un texto escrito en la etiqueta, si había uno y sigue habiendo uno que se ve. Otras palabras, sólo en un título, un
 *     párrafo o una celda (`FREE`), o en la ayuda de un campo o la descripción de una imagen, y si todo lo que lo envuelve es
 *     conocido y no hace nada al tocarlo. En lo demás (un botón, un enlace, un componente del proyecto, un renglón de lista,
 *     la etiqueta de un campo), sólo mayúsculas, acentos, espacios y puntuación. No mira qué dice: vale en cualquier idioma;
 *   · las clases de Tailwind de `LOOK_CLASS`, si el proyecto no las define en sus hojas de estilo;
 *   · las propiedades de `LOOK_STYLE` con un valor fijo, en `style={{…}}` o en un `.css`;
 *   · los comentarios y los espacios.
 * Lo que no conoce o no puede leer entero es un cambio de pantalla: ante la duda, la maqueta se pide.
 * Lo que no ve: una letra del color de su fondo, un texto que dice algo falso, un acento que cambia la palabra, y que algo se
 * toca por lo que está escrito en otro lado (un párrafo que otra parte mete adentro de un botón, o un clic puesto por su id).
 *
 *   changeOf(rel, antes, despues, definida)  `{ problem, line }` o `{ texts, styles }` (cuántos cambiaron)
 *   screenChange([{ repo, rel, base }])      los archivos del disco contra el commit `base`: `{ problem, texts, styles }`
 */
const fs = require('fs');
const path = require('path');
const { spawnGit } = require('./path-resolver.js');

const words = (s) => new Set(s.split(' '));
// las etiquetas de letra; la primera, vacía, es el fragmento `<>`
const INLINE = words(' span strong em b i small u mark code sub sup');
// donde otras palabras pasan, lo que los puede envolver, lo que se lee de un campo o una imagen, y dónde cambia sólo la forma
const FREE = words('p h1 h2 h3 h4 h5 h6 td th dt dd blockquote figcaption caption legend');
const AROUND = words('div section header footer main nav article aside form fieldset table thead tbody tfoot tr dl figure');
const FIELD = words('input textarea select img');
const SHAPED = words('button a summary li label');
const READ_ATTRS = words('placeholder title alt aria-label aria-description');
const COMPONENT = /^[A-Z]|\./;
// los atributos que no dicen que algo se toca; en un campo o una imagen se mira al revés: los que dicen que sí
const PLAIN = /^(?:class(?:Name)?|id|style|key|lang|dir|title|scope|colSpan|rowSpan|noValidate|onSubmit|data-testid|aria-(?:label|labelledby|description|describedby|live))$/;
const ACTS = /^(?:on(?:Click|DoubleClick|Press|Mouse|Pointer|Touch|Key|Select)|role$)/;
const TEXT_TYPE = /^(?:text|search|email|url|tel|number|password|date|time|month|week|datetime-local)$/;

const HUE = '(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)|white|black)';
const LOOK_CLASS = new RegExp(`^(?:(?:text|bg|border|ring|divide|placeholder)-${HUE}|text-(?:xs|sm|base|lg|[2-6]?xl)|font-(?:light|normal|medium|semibold|bold|extrabold)`
  + '|italic|not-italic|underline|no-underline|(?:p|m)[trblxy]?-(?:\\d|1[0-6])(?:\\.5)?|rounded(?:-(?:none|sm|md|lg|[23]?xl))?|border(?:-[trblxy])?(?:-[0248])?|shadow(?:-(?:none|sm|md|lg|xl))?)$');
const VARIANT = /^(?:(?:dark|hover|focus|active|disabled|sm|md|lg|xl|2xl):)*/;

// medidas de `min` a 64 px, contando 16 por cada rem o em
const px = (x) => (/^(?:\d*\.)?\d+(?:px|rem|em)?$/.test(x) ? parseFloat(x) * (x.endsWith('em') ? 16 : 1) : NaN);
const size = (min) => (v) => v.split(/\s+/).every((x) => px(x) >= min && px(x) <= 64);
const COLOR = '(?:#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\\(\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*\\d+\\s*\\))';
const oneOf = (re) => (v) => new RegExp(`^(?:${re})$`, 'i').test(v);
const LOOK_STYLE = [
  [/^(?:color|background-color|border(?:-(?:top|right|bottom|left))?-color)$/, oneOf(COLOR)],
  [/^border(?:-(?:top|right|bottom|left))?$/, oneOf(`\\dpx (?:solid|dashed|dotted) ${COLOR}`)],
  [/^font-size$/, size(8)],
  [/^font-(?:weight|style)$/, oneOf('[1-9]00|bold|normal|italic')],
  [/^(?:padding|margin)(?:-(?:top|right|bottom|left))?$|^border-radius$/, size(0)],
];

const unreadable = (why, at) => Object.assign(new Error(why), { at });
// después de una de estas palabras o de un signo empieza una expresión: ahí `<` abre una etiqueta y `/`, una regex
const BEFORE_EXPRESSION = words('return case default typeof else do in of void await yield delete throw new instanceof');
const NEWLINE_MATTERS = words('return throw break continue yield');
const CLOSES = { '(': ')', '[': ']', '{': '}' };
const LITERAL = /\{\s*(?:'([^'\\\n]*)'|"([^"\\\n]*)")\s*\}/y;
const STYLE = /\{\{((?:\s*(?:[A-Za-z]+|'[-\w]+')\s*:\s*(?:'[^'\\\n]*'|"[^"\\\n]*"|\d+(?:\.\d+)?|\.\d+)\s*(?:,|(?=\}\})))*)\s*\}\}/y;
const literalOf = (m) => (m[1] === undefined ? m[2] : m[1]);

/** Las declaraciones de estilo: las de aspecto van juntas en una pieza que puede cambiar; las demás, tal cual. */
function pushStyle(push, pairs, at) {
  const look = {};
  let mixed = false;
  for (const [prop, value] of pairs) {
    if (LOOK_STYLE.some(([re, ok]) => re.test(prop) && ok(value))) look[prop] = value;
    else { push(`${prop}: ${value}`, at); mixed = mixed || prop === 'font' || prop === 'all'; }
  }
  push('style', at, { style: JSON.stringify(look), mixed });
}

/** Las piezas de un archivo de React o de TypeScript. Tira si no lo puede leer entero. */
function readScript(src, push, jsx = true) {
  // la etiqueta abierta, con la que la envuelve en `parent`
  let top = null;
  let i = 0;
  const take = (re) => { re.lastIndex = i; const m = re.exec(src); if (m) i = re.lastIndex; return m; };
  const skipSpace = () => {
    while (take(/\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\//y));
    if (src.startsWith('/*', i)) throw unreadable('un comentario sin cerrar', i);
  };
  // un tramo de código entre llaves, con las llaves como piezas
  const braces = (open = '{') => { push(open, i++); code('}'); push('}', i++); };

  function template() {
    let from = i++;
    while (src[i] !== '`') {
      if (i >= src.length) throw unreadable('un texto sin cerrar', from);
      if (!src.startsWith('${', i)) { i += src[i] === '\\' ? 2 : 1; continue; }
      push(src.slice(from, i++), from); braces(); from = i;
    }
    push(src.slice(from, ++i), from);
  }

  /** El código hasta `end`, que queda sin leer; sin `end`, hasta el final. */
  function code(end) {
    const start = i;
    let prev = '';
    for (;;) {
      skipSpace();
      const at = i;
      const c = src[i];
      if (c === end) return;
      if (c === undefined) throw unreadable(`falta cerrar «${end}»`, start);
      const expression = !prev || BEFORE_EXPRESSION.has(prev) || /^(?:[([{,;=:?&|!+*%~^<>}-]|=>)$/.test(prev);
      if (CLOSES[c]) {
        push(c, at); i++; code(CLOSES[c]); push(CLOSES[c], i++); prev = c === '{' ? '}' : ')';
      } else if (')]}'.includes(c)) throw unreadable(`«${c}» de más`, at);
      else if (c === '`') { template(); prev = ')'; } else if (c === '"' || c === "'") {
        const m = take(/"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/y);
        if (!m) throw unreadable('un texto sin cerrar', at);
        push(m[0], at); prev = ')';
      } else if (jsx && c === '<' && expression && /^<(?:>|[A-Za-z][\w$.:-]*(?!\s+extends\b)[\s/>])/.test(src.slice(i, i + 200))) { element(); prev = ')'; } else {
        const regex = c === '/' && expression;
        const m = take(regex ? /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/[\\\n])+\/\w*/y : /[\p{L}\p{N}_$#@]+|=>|\+\+|--|[\s\S]/uy);
        if (!m) throw unreadable('una expresión sin cerrar', at);
        prev = m[0];
        push(NEWLINE_MATTERS.has(prev) && /^[^\S\n]*\n/.test(src.slice(i, i + 200)) ? `${prev}\n` : prev, at);
      }
    }
  }

  /** Los atributos de una etiqueta, hasta su `>`, que devuelve: `/>` si se cierra sola. */
  function attributes(el, start) {
    let classes = null;
    let style = false;
    for (;;) {
      skipSpace();
      const at = i;
      const closed = take(/\/?>/y);
      if (closed) {
        push('clases', start, { classes: classes || '' });
        if (!style) pushStyle(push, [], start);
        push(closed[0], at);
        return closed[0];
      }
      // lo que llega de afuera (`{...props}`) puede traer qué hace al tocarla
      if (src[i] === '{') { el.acts = true; braces(); continue; }
      const name = (take(/[A-Za-z_$][\w$.:-]*/y) || [])[0];
      if (!name) throw unreadable('una etiqueta que no entiendo', at);
      if (FIELD.has(el.tag) ? ACTS.test(name) : !PLAIN.test(name)) el.acts = true;
      if (!take(/\s*=\s*/y)) { push(`@${name}`, at); continue; }
      const quoted = take(/"([^"]*)"|'([^']*)'/y) || take(LITERAL);
      if (name === 'type' && !(quoted && TEXT_TYPE.test(literalOf(quoted)))) el.acts = true;
      const pairs = !quoted && name === 'style' && !style && take(STYLE);
      if (quoted && /^class(?:Name)?$/.test(name) && classes === null) classes = literalOf(quoted);
      else if (quoted && READ_ATTRS.has(name)) push(`@${name}`, at, { text: literalOf(quoted).trim(), el: top, attr: true });
      else if (quoted) push(`@${name}=${literalOf(quoted)}`, at);
      else if (pairs) {
        style = true;
        pushStyle(push, [...pairs[1].matchAll(/([A-Za-z]+|'[-\w]+')\s*:\s*('[^']*'|"[^"]*"|[\d.]+)/g)]
          .map((x) => [x[1].replace(/'/g, '').replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`), x[2].replace(/^['"]|['"]$/g, '').trim()]), start);
      } else if (src[i] === '{') braces(`@${name}={`);
      else throw unreadable('un atributo que no entiendo', at);
    }
  }

  function element() {
    const start = i++;
    const tag = (take(/[A-Za-z][\w$.:-]*/y) || [''])[0];
    push(`<${tag}`, start);
    top = { tag, acts: false, parent: top };
    for (let open = attributes(top, start) === '>'; open;) {
      const at = i;
      const raw = take(/[^<>{}]+/y);
      const text = raw && raw[0].replace(/\s+/g, ' ').trim();
      if (raw && (text || !raw[0].includes('\n'))) push('texto', at + raw[0].search(/\S|$/), { text, el: top });
      const here = i;
      const close = take(/<\/\s*(?:([\w$.:-]+)\s*)?>/y);
      if (close ? (close[1] || '') !== tag : !src[i] || '>}'.includes(src[i])) throw unreadable(`la etiqueta <${tag}> no cierra bien`, start);
      if (close) { push('</', here); open = false; } else if (src[i] === '<') element();
      else if (!take(/\{(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*\}/y)) {
        const said = take(LITERAL);
        if (said) push('texto', here, { text: literalOf(said).trim(), el: top }); else braces();
      }
    }
    top = top.parent;
  }

  code(undefined);
}

/** Las piezas de una hoja de estilos: cada selector y cada declaración que no es de aspecto, en su orden. */
function readCss(src, push) {
  const blocks = [[]];
  // adentro de un texto, de una dirección o después de una barra invertida, un `/*` no empieza un comentario, y una llave o un
  // punto y coma no cortan nada: se cambian por otro signo, el mismo antes y después
  const clean = src.replace(/"(?:\\[\s\S]|[^"\\\n\r\f])*"?|'(?:\\[\s\S]|[^'\\\n\r\f])*'?|url\(\s*(?!["'\s])(?:\\[\s\S]|[^)\\])*\)?|\\[\s\S]|\/\*[\s\S]*?(?:\*\/|$)/gi, (c, at) => {
    if (!c.startsWith('/*')) return c.replace(/[{};]/g, (x) => String.fromCharCode(0xe000 + x.charCodeAt(0)));
    if (c.length < 4 || !c.endsWith('*/')) throw unreadable('un comentario sin cerrar', at);
    return c.replace(/[^\n]/g, ' ');
  });
  for (const m of clean.matchAll(/([^{};]*)([{};]|$)/g)) {
    const at = m.index + m[1].search(/\S|$/);
    const head = m[1].trim().replace(/\s+/g, ' ');
    const decl = m[2] !== '{' && /^([-\w]+)\s*:\s*(.+)$/.exec(head);
    if (decl) blocks[blocks.length - 1].push([decl[1].toLowerCase(), decl[2]]); else if (head) push(head, at);
    if (m[2] === '{') { push('{', at); blocks.push([]); }
    if (m[2] !== '}') continue;
    if (blocks.length < 2) throw unreadable('«}» de más', at);
    pushStyle(push, blocks.pop(), at);
    push('}', at);
  }
  if (blocks.length !== 1) throw unreadable('falta cerrar «}»', src.length);
  pushStyle(push, blocks[0], 0);
}

const READERS = { '.tsx': readScript, '.jsx': readScript, '.js': readScript, '.ts': (src, push) => readScript(src, push, false), '.css': readCss };

/** ¿Esta etiqueta y todo lo que la envuelve es conocido y no hace nada al tocarlo? Queda anotado en cada una. */
const harmless = (e) => !e || (e.harmless ??= !e.acts && [FREE, AROUND, INLINE].some((s) => s.has(e.tag)) && harmless(e.parent));

/** ¿Qué puede cambiar de un texto? `any`: las palabras · `shape`: mayúsculas, acentos, espacios y puntuación · `none`: nada. */
function freedomOf({ el, attr }) {
  if (attr) return harmless(el) || (FIELD.has(el.tag) && !el.acts && harmless(el.parent)) ? 'any' : 'shape';
  let near = el;
  while (near && INLINE.has(near.tag)) near = near.parent;
  if (near && FREE.has(near.tag) && harmless(el)) return 'any';
  return !near || COMPONENT.test(near.tag) || [FREE, AROUND, SHAPED].some((s) => s.has(near.tag)) ? 'shape' : 'none';
}
const canBeSeen = (s) => /[\p{L}\p{N}]/u.test(s.replace(/&[#\w]+;/g, ''));
// sin la puntuación: una flecha, una marca o un dibujo dicen algo. Las dos marcas del japonés que quedan hacen otra letra
const shapeOf = (s) => s.toLowerCase().normalize('NFD').replace(/(?![\u3099\u309a])\p{Script=Inherited}/gu, '').replace(/[\s.,;:!?¡¿…"'«»“”‘’()。、，．：；！？「」『』（）]/g, '');

function textProblem(a, b) {
  const said = `el texto «${a.text}» pasó a «${b.text}»`;
  if (!canBeSeen(a.text) || !canBeSeen(b.text)) return `${said}: aparece o desaparece un texto`;
  const freedom = [freedomOf(a), freedomOf(b)];
  if (freedom.every((f) => f === 'any')) return null;
  if (!freedom.includes('none') && shapeOf(a.text) === shapeOf(b.text) && !/\p{N}/u.test(a.text + b.text)) return null;
  return `${said}, y es de un botón, de un enlace o de algo que no sé si se toca (sólo en un título, un párrafo o una celda sueltos puede cambiar de palabras)`;
}

function classProblem(a, b, defined) {
  const [x, y] = [a, b].map((p) => new Set(p.classes.split(/\s+/).filter(Boolean)));
  for (const c of new Set([...x, ...y])) {
    if (x.has(c) && y.has(c)) continue;
    const plain = c.replace(VARIANT, '');
    if (!LOOK_CLASS.test(plain)) return `la clase «${c}» no es sólo de color, letra, borde, sombra o espacio`;
    const where = defined(plain) || (c !== plain && defined(c));
    if (where) return `la clase «${c}» la define el proyecto (${where})`;
  }
  return null;
}

function changeOf(rel, before, after, defined = () => null) {
  if (before === null) return { problem: 'es un archivo nuevo, o no pude leer el de antes', line: 1 };
  if (after === null) return { problem: 'el archivo ya no está, o no lo pude leer', line: 1 };
  const read = READERS[path.extname(rel).toLowerCase()];
  if (!read) return { problem: `no sé leer un archivo ${path.extname(rel)}`, line: 1 };
  const [old, now] = [before, after].map((raw) => raw.replace(/^\p{Cf}/u, '').replace(/\r\n/g, '\n'));
  const lineOf = (at) => now.slice(0, at).split('\n').length;
  const partsOf = (src) => { const out = []; read(src, (v, at, soft) => out.push({ v, at, ...soft })); return out; };
  let a; let b;
  try { a = partsOf(old); b = partsOf(now); } catch (e) { return { problem: `no lo pude leer entero (${e.message})`, line: lineOf(e.at || 0) }; }
  // buscar una clase en las hojas del proyecto lanza git: una sola vez cada una
  const asked = new Map();
  const once = (name) => { if (!asked.has(name)) asked.set(name, defined(name)); return asked.get(name); };
  const total = { texts: 0, styles: 0 };
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    const [p, q] = [a[k], b[k]];
    let problem = !p || !q || p.v !== q.v ? 'cambió algo que no es un texto ni un estilo' : null;
    if (!problem && p.text !== q.text) { problem = textProblem(p, q); total.texts++; }
    if (!problem && p.classes !== q.classes) { problem = classProblem(p, q, once); total.styles++; }
    if (!problem && p.style !== q.style) { problem = p.mixed || q.mixed ? 'cambió un estilo al lado de otro que lo puede tapar (font o all)' : null; total.styles++; }
    if (problem) return { problem, line: lineOf(q ? q.at : now.length) };
  }
  return total;
}

/** La hoja de estilos del repo que define una clase, o null. No poder buscar cuenta como definida. */
function definedIn(repo, name) {
  const r = spawnGit(repo, ['grep', '-l', '--untracked', '-E', '-e', `\\.${name.replace(/[.:]/g, '\\\\?[$&]')}([^-_[:alnum:]]|$)`, '--', ...'css scss sass less pcss postcss styl stylus'.split(' ').map((x) => `*.${x}`)], { timeout: 5000 });
  return r.status === 1 ? null : (r.status === 0 && r.stdout.split('\n')[0]) || 'no pude buscar en sus hojas de estilo';
}

function screenChange(files) {
  const total = { problem: null, texts: 0, styles: 0 };
  for (const { repo, rel, base } of files) {
    const old = base ? spawnGit(repo, ['show', `${base}:${rel}`], { timeout: 5000 }) : {};
    let now = null;
    try { now = fs.readFileSync(path.join(repo, rel), 'utf8'); } catch { /* sin el archivo de ahora no hay qué comparar: lo dice changeOf */ }
    const c = changeOf(rel, old.status === 0 ? old.stdout : null, now, (name) => definedIn(repo, name));
    if (c.problem) return { ...total, problem: `${rel}, renglón ${c.line}: ${c.problem}` };
    total.texts += c.texts;
    total.styles += c.styles;
  }
  return total;
}

module.exports = { changeOf, screenChange };
