#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * live-example.js — cómo se ve una página antes de un cambio y cómo se ve ahora, para quien lo tiene que aprobar.
 *
 *   live-example.js make --story <historia.md> --repo <repo del código> --page <página>[,<página>…] [--sample <ruta>=<json>]
 *   live-example.js show --story <historia.md> --repo <repo del código>      la tabla, para el texto del pull request
 *
 * «Antes» es el punto en común con la rama principal; «ahora», el código de la carpeta. Cada archivo sale de git y se lo
 * contesta a la página este programa: sin servidor, sin red y sin usuario, en el Chrome de la máquina
 * (scripts/lib/machine-chrome.js). Queda en `.advisors/dod-runtime/<clave>-live-example.json` del repo del código.
 *
 * No frena nada: lo que tarda, falla o no se puede armar (hay que compilarla, pide un ingreso o un servicio) queda
 * `not-made`, con su motivo, y sale 0. Sale 2 sólo si no pudo escribir el archivo.
 * Personas: sólo las inventadas de PEOPLE. `--sample` pone un JSON con ellas en esa ruta, sin tocar el código. Ante la duda
 * de que haya alguien de verdad es `real-data`, sin ejemplo. Lo que no se reconoce: un nombre solo, escrito a mano.
 */
const fs = require('fs');
const path = require('path');
const { isUtf8 } = require('buffer');
const ft = require('./frozen-tree.js');
const { evidenceKey, storyIdFrom } = require('./evidence-key.js');
const { gitOut } = require('./path-resolver.js');
const MACHINE_CHROME = require('../../../../scripts/lib/machine-chrome.js');

const ORIGIN = 'https://page.invalid';
const PEOPLE = ['Ana', 'Luis', 'Marta', 'Pedro', 'Julia', 'Diego'].map((name, i) => ({ name, phone: `11 5555-010${i + 1}` }));
const MAX = { blocks: 200, text: 200 };
const TYPES = { html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml' };
class NotMade extends Error { constructor(reason, detail) { super(detail); this.reason = reason; } }
const invented = (name) => PEOPLE.some((p) => p.name === name);
const digits = (t) => t.replace(/\D/g, '');
/** Los teléfonos, correos y documentos de un texto que no son de las personas inventadas. */
function contactsIn(text) {
  const phones = text.replace(/\d{4}-\d\d-\d\d(T[\d:.]+Z?)?|\b(?:0?[1-9]|[12]\d|3[01])-(?:0?[1-9]|1[0-2])-(?:19|20)\d\d\b/g, ' ').match(/\+?\d(?:[\s()-]*\d){7,}/g) || [];
  return [...phones.filter((x) => !PEOPLE.some((p) => digits(p.phone) === digits(x))), ...(text.match(/[\w.+-]+@[\w-]+\.[\w.-]+|\b(?:DNI|CUI[TL]|CBU|CVU)\W*\d/gi) || [])];
}
// dos palabras seguidas con mayúscula, como un nombre y un apellido («Pérez, Juan», «Juan Del Valle»). Con un artículo, no
const LINK_WORD = /^(?:el|la|los|las|una?|un[oa]s|nuestr[oa]s?|tus?|sus?|mis?|más|tod[oa]s?|del?|al|con|sin|para|por)$/i;
const fullNameIn = (text) => [...text.matchAll(/(?<!\p{L})(?=(\p{Lu}\p{L}+)[\s,]+(?:(?:De|Del|La|Las|Los)\s+)*(\p{Lu}\p{L}+))/gu)]
  .some(([, a, b]) => !LINK_WORD.test(a) && !LINK_WORD.test(b) && !(invented(a) && invented(b)));
const DATE = /^\d{4}-\d\d-\d\d(T[\d:.]+Z?)?$/;
const PERSON = /client|customer|person|contact|apellido|surname|titular|owner|user|usuario|guest|huesped|pa[ct]ient|alumn|student|^soci[oa]s?$|member|^(first|last|full)(_?name)?$/i;
/** Las personas que nombra un JSON y no son inventadas: el campo de una persona, lo que tiene adentro, o un nombre con su teléfono. */
function peopleIn(json) {
  const names = [];
  const look = (value, key, inside, beside) => {
    const person = PERSON.test(key) || (/^(nombre|name)$/i.test(key) && /tel|phone|cel|mail/i.test(beside));
    const named = inside && (/^\d+$|nombre|name|alias|label/i.test(key) || /\p{Lu}/u.test(value));
    if (typeof value === 'string' && value && !invented(value) && !DATE.test(value) && (person || named)) names.push(value);
    if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) look(v, k, inside || person, Object.keys(value).join(' '));
  };
  look(JSON.parse(json), '', false, '');
  return names;
}
/** Los datos inventados de `--sample`: `{ path, body, people }`. */
function readSample(arg) {
  const cut = arg.indexOf('=');
  const body = fs.readFileSync(arg.slice(cut + 1), 'utf8');
  const texts = [];
  JSON.parse(body, (key, value) => {
    if (/^\p{Lu}/u.test(key)) texts.push(key);
    if (typeof value === 'string' && !DATE.test(value)) texts.push(value);
    return value;
  });
  const strange = [...texts.join(' · ').match(/\p{Lu}\p{L}*/gu) || [], ...peopleIn(body)].filter((w) => !invented(w)).concat(contactsIn(body));
  if (strange.length) throw new NotMade('real-data', `los datos inventados traen «${strange[0]}»: las personas salen de ${PEOPLE.map((p) => `${p.name} (${p.phone})`).join(', ')}, y lo demás va en minúscula`);
  return { path: arg.slice(0, cut), body, people: PEOPLE.filter((p) => new RegExp(`\\b${p.name}\\b`).test(body)) };
}

// Corre en la página. Espera a que quede quieta y lee lo que se ve, en orden. Un bloque es un renglón de lista o de tabla,
// un párrafo o el elemento más chico que no es sólo formato; el título que tiene arriba va en `heading`, y uno sin nada
// abajo es su propio bloque. No lee imágenes, ni un texto puesto desde la hoja de estilo, ni lo de adentro de un marco.
async function readPage(max) {
  const { document, NodeFilter, MutationObserver, getComputedStyle, scrollX, scrollY } = globalThis;
  await new Promise((ok) => {
    let timer;
    const again = () => { clearTimeout(timer); timer = setTimeout(ok, 500); };
    new MutationObserver(again).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    again();
  });
  const FORMAT = /^(A|ABBR|B|BDI|CITE|CODE|DATA|DEL|EM|FONT|I|INPUT|INS|LABEL|MARK|Q|S|SELECT|SMALL|SPAN|STRONG|SUB|SUP|TEXTAREA|TIME|U)$/;
  const blocks = [];
  let [cut, heading, last] = [false, '', null];
  let alone = null; // el título que todavía no tiene nada abajo
  const clean = (t) => t.replace(/\s+/g, ' ').trim();
  const above = (el) => (el ? [el, ...above(el.parentElement)] : []);
  const seen = (el, rects) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && [...rects].some((r) => r.width > 1 && r.height > 1 && r.right + scrollX > 0 && r.bottom + scrollY > 0)
    && !above(el).some((e) => (e.offsetWidth <= 1 || e.offsetHeight <= 1) && /hidden|clip/.test(getComputedStyle(e).overflow));
  // el elemento al que va un texto. Un dato suelto en una fila (`display: flex`) va con los de al lado
  const boxOf = (el) => {
    const row = el.closest('li,tr');
    if (row) return row;
    const loose = (e) => FORMAT.test(e.tagName) || (!e.children.length && /flex row/.test(`${getComputedStyle(e.parentElement).display} ${getComputedStyle(e.parentElement).flexDirection}`));
    while (el !== document.body && loose(el)) el = el.parentElement;
    return el;
  };
  const add = (el, whole, rects) => {
    if (!whole || !seen(el, rects)) return;
    const text = whole.slice(0, max.text);
    if (text !== whole) cut = true;
    const title = el.closest('h1,h2,h3,h4,h5,h6');
    if (title && title === last) { heading += ` ${text}`; alone.texts.push(text); return; }
    if (title) {
      if (alone) blocks.push(alone);
      [alone, heading, last] = [{ heading, texts: [text] }, text, title];
      return;
    }
    // un título se dice en `heading` de lo que tiene abajo; el primero de la página no tiene dónde, y va solo
    if (alone && !alone.heading) blocks.push(alone);
    alone = null;
    const box = boxOf(el);
    if (last !== box) blocks.push({ heading, texts: [] });
    last = box;
    blocks[blocks.length - 1].texts.push(text);
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 3) {
      range.selectNodeContents(n);
      add(n.parentElement, clean(n.data), range.getClientRects());
    } else if (/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName) && !/^(password|hidden|checkbox|radio)$/.test(n.type)) {
      add(n, clean(n.tagName === 'SELECT' ? [...n.selectedOptions].map((o) => o.text).join(' ') : n.value), n.getClientRects());
    }
  }
  if (alone) blocks.push(alone);
  const textsOf = (selector) => [...document.querySelectorAll(selector)].map((e) => clean(e.textContent));
  return { own: [document.title, ...textsOf('h1')], apart: textsOf('th,label,button,nav a'), side: { exists: true, cut: cut || blocks.length > max.blocks, blocks: blocks.slice(0, max.blocks) } };
}

/** Lo que se ve en `page` con los archivos de `tree`: `{ side, own, apart }`; `own`, su título, y `apart`, los textos sueltos: columnas, botones, menú. */
async function look({ browser, repo, tree, page, sample }) {
  const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const [missing, real] = [[], []];
  const scripts = []; // de afuera: hacen falta sólo si sin ellos la página da error
  const read = (rel) => (sample && rel === sample.path ? Buffer.from(sample.body) : ft.contenidoDelSello(repo, tree, rel).buf);
  await tab.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const kind = route.request().resourceType();
    const isData = /^(fetch|xhr)$/.test(kind);
    if (url.origin !== ORIGIN) {
      if (isData || kind === 'script') (isData ? missing : scripts).push(url.origin);
      return route.abort();
    }
    const rel = decodeURIComponent(url.pathname).slice(1).replace(/(^|\/)$/, '$1index.html');
    // «/estilo.css» de una página que vive en una carpeta: esa carpeta puede ser la raíz de su sitio
    const body = route.request().method() === 'GET' ? read(rel) || read(path.posix.join(path.posix.dirname(page), rel)) : undefined;
    if (!body && (isData || kind === 'script')) missing.push(rel);
    if (body && isData) try { real.push(...peopleIn(body.toString('utf8'))); } catch { /* no es JSON: lo mira `doubt`, en lo que se ve */ }
    return route.fulfill(body ? { status: 200, contentType: `${TYPES[path.extname(rel).slice(1).toLowerCase()] || 'application/octet-stream'}${isUtf8(body) ? '; charset=utf-8' : ''}`, body } : { status: 404, contentType: 'text/plain', body: '' });
  });
  await tab.goto(`${ORIGIN}/${page.split('/').map(encodeURIComponent).join('/')}`);
  const seen = await tab.evaluate(readPage, MAX);
  if (real.length) throw new NotMade('real-data', `${page} lee del proyecto a alguien que no es inventado`);
  if (tab.errors.length) missing.push(...scripts);
  if (missing.length) throw new NotMade('failed', `${page} pide ${[...new Set(missing)].join(', ')}, y no está en el código o no se pudo leer: si son datos, pasalos inventados con --sample`);
  if (!seen.side.blocks.length) throw new NotMade('failed', `${page} se abre vacía: hay que compilarla, o necesita un servicio`);
  return seen;
}

const only = (a, b) => a.blocks.filter((x) => !b.blocks.some((y) => JSON.stringify(y) === JSON.stringify(x)));
/** ¿Lo que cambió puede nombrar a alguien de verdad? `known`: cómo se llama el negocio. Los textos de `apart` se miran de a uno. */
function doubt({ before, after }, known = [], apart = []) {
  const risky = (t) => !known.includes(t) && (fullNameIn(t) || contactsIn(t).length > 0);
  return [...only(before, after), ...only(after, before)].some(({ heading, texts }) => [heading, ...texts.filter((t) => apart.includes(t)),
    texts.map((t) => (apart.includes(t) ? '·' : t)).join(' ')].some(risky));
}

/** Los ejemplos de `pages`, o un NotMade con su motivo. `max` y `chrome` se pasan sólo en las pruebas. */
async function example({ repo, base, tree, pages, sampleArg, max = require('./compare-previous.js').topes(), chrome = MACHINE_CHROME.load() }) {
  const sample = sampleArg ? readSample(sampleArg) : null;
  const sides = { before: base, after: tree };
  const has = (side, page) => !!ft.entradaEnElArbol(repo, sides[side], page);
  const strange = pages.find((p) => !/\.html?$/i.test(p) || (!has('before', p) && !has('after', p)));
  if (!pages.length || strange) throw new NotMade('not-a-page', `${strange || 'nada'} no es una página .html del código`);
  if (!chrome) throw new NotMade('no-browser', 'en esta máquina no hay un Google Chrome que se pueda usar (en Windows todavía no se usa)');
  const end = Date.now() + max.totalMs;
  const home = String(ft.contenidoDelSello(repo, base, 'index.html').buf || '');
  const examples = [];
  for (const page of pages) {
    const one = { kind: 'page', page, as: 'stranger', invented: sample ? sample.people : [] };
    const [known, apart] = [[], []];
    for (const side of Object.keys(sides)) {
      if (!has(side, page)) { one[side] = { exists: false, cut: false, blocks: [] }; continue; }
      const start = Date.now();
      const ms = Math.max(1, Math.min(max.corridaMs, end - start));
      const browser = await chrome.chromium.launch({ timeout: ms });
      try {
        const seen = await look({ browser, repo, tree: sides[side], page, sample });
        one[side] = seen.side;
        // el título que ya se ve hoy en la página, o en la de entrada, es el nombre del negocio
        known.push(...seen.own.filter((name) => side === 'before' || home.includes(name)));
        apart.push(...seen.apart);
      } catch (e) { throw !e.reason && Date.now() - start >= ms ? new NotMade('timeout', e.message) : e; } finally { await browser.close(); }
    }
    if (doubt(one, known, apart)) throw new NotMade('real-data', `en lo que cambia de ${page} puede haber alguien de verdad`);
    examples.push(one);
  }
  return examples;
}

/** Lo que cambia, en una tabla para el texto del pull request. */
function table({ examples }) {
  // lo que en un pull request se leería como un enlace, una imagen, una mención o una fórmula va como texto
  const plain = (t) => t.replace(/[^\p{L}\p{N}\s.,:;%()·-]/gu, (c) => `&#${c.codePointAt(0)};`);
  const cell = (b) => (b ? plain(b.texts.join(' · ')) : '—');
  const rows = examples.flatMap(({ page, before, after }) => {
    const come = only(after, before);
    const pairs = only(before, after).map((b) => {
      const i = come.findIndex((x) => x.heading === b.heading && x.texts[0] === b.texts[0]);
      return [b, i < 0 ? null : come.splice(i, 1)[0]];
    });
    return [...pairs, ...come.map((b) => [null, b])].map((r) => `| ${plain(page)} | ${r.map(cell).join(' | ')} |`);
  });
  return rows.length ? ['| Página | Antes | Ahora |', '|---|---|---|', ...rows].join('\n') : 'La página se ve igual que antes.';
}

async function main([cmd, ...argv]) {
  const val = (k) => { const i = argv.indexOf(k); return i < 0 ? '' : argv[i + 1] || ''; };
  const story = val('--story');
  if (!/^(make|show)$/.test(cmd) || !story || !val('--repo')) throw new Error('uso: live-example.js make|show --story <historia.md> --repo <repo del código> [--page <página>,…] [--sample <ruta>=<json>]');
  const repo = path.resolve(val('--repo'));
  const file = path.join(repo, '.advisors', 'dod-runtime', `${evidenceKey(story).key}-live-example.json`);
  const seal = ft.seal(repo);
  // sin poder comparar, cuenta como cambiado
  const moved = (from) => !!seal.error || (ft.changed(repo, from, seal.tree).files || [1]).length > 0;
  if (cmd === 'show') {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log(data.status !== 'made' ? `No se pudo armar un ejemplo de antes y ahora (${data.reason}).`
      : moved(data.change.tree) ? 'El ejemplo de antes y ahora es de otra versión del código: hay que armarlo de nuevo.' : table(data));
    return;
  }
  const { base, sin_base: noBase } = ft.baseDelPase(repo);
  // con todo guardado, el árbol del último commit: el que cualquiera puede volver a pedirle a git
  const head = gitOut(repo, ['rev-parse', 'HEAD^{tree}']);
  const tree = head && !moved(head) ? head : seal.tree || null;
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(story, 'utf8')) || [];
  const made = { status: 'made', reason: null, examples: [] };
  let why = '';
  try {
    if (!base || !tree) throw new NotMade('failed', noBase || seal.error);
    const pages = val('--page').split(',').map((p) => p.trim().replace(/\\/g, '/').replace(/^\.?\//, '')).filter(Boolean);
    made.examples = await example({ repo, base, tree, pages, sampleArg: val('--sample') });
  } catch (e) {
    Object.assign(made, { status: 'not-made', reason: e.reason || 'failed' });
    why = `: ${e.message.split('\n')[0]}`;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ version: 1, story: storyIdFrom(frontmatter[1], story), at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), change: { base, tree }, ...made }, null, 2)}\n`);
  console.log(`live-example: ${made.status}${made.reason ? ` (${made.reason})${why}` : ''} → ${file}`);
}

module.exports = { doubt, example, peopleIn };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(`live-example.js: ${e.message}`); process.exitCode = 2; });
