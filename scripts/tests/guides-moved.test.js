'use strict';

/**
 * guides-moved.test.js — T49: la sección «Dónde vive cada cosa» de `guides/harness-pieces.md` —el árbol y sus cuatro
 * reglas—, enlazada desde «Qué contiene» del README sin que el README pase su tope.
 *
 * Correr: node --test scripts/tests/guides-moved.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');


// ── T49 · las guías de entrada citan la ruta nueva y explican dónde vive cada cosa ──────
const PIECES = path.join(ROOT, 'guides', 'harness-pieces.md');
const README = path.join(ROOT, 'INDEX.md');   // el índice de guías
const WHERE_TITLE = 'Dónde vive cada cosa';
// las carpetas que el árbol tiene que nombrar, como mínimo
const TREE_DIRS = ['scripts/setup/', 'scripts/hooks/', 'scripts/tools/', 'scripts/lib/', 'scripts/nightly/', 'scripts/instincts/',
  'inbox/', 'pipelines/', 'guides/integrations/', 'guides/maintaining/'];
// las cuatro reglas del árbol, por palabras clave (no por el texto exacto)
const RULES = [
  { name: 'ubicación, con el desempate a scripts/lib/', all: [/ubicaci[óo]n/i, /desempate|dos etapas o m[áa]s/i, /scripts\/lib\//] },
  { name: 'el orden fuera de las carpetas', all: [/\borden\b/i, /numerad|lista (?:can[óo]nica )?del instalador|mapa del arn[ée]s/i] },
  { name: 'el sufijo de rol', all: [/sufijo/i, /-guard\b/, /-notice\b/, /-meter\b/] },
  { name: 'el tipo derivado de la ruta', all: [/\btipo\b/i, /deriva/i, /\bruta\b/i] },
];

/** El texto de la sección `## <title>` (hasta el próximo `## `), o null. */
function section(md, title) {
  const lines = md.split('\n');
  const at = lines.findIndex((l) => /^## /.test(l) && l.replace(/^## /, '').replace(/\s*\{#[^}]*\}\s*$/, '').trim() === title);
  if (at < 0) return null;
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  return { heading: lines[at], text: lines.slice(at, end < 0 ? lines.length : end).join('\n') };
}
/** Los bloques de código cercados (```) de un texto. */
const codeBlocks = (text) => [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((m) => m[1]);

/**
 * ¿El árbol nombra la carpeta `dir`? Escrita entera (`scripts/setup/`), o como árbol: `scripts/` en el nivel de afuera
 * del bloque (o bajo una raíz envolvente sola, como `repo/`) y `setup/` como hijo directo suyo, en una línea más adentro
 * o en la lista de hijos que trae la línea del padre (`guides/   + bizuit/ y decisions/`). Lo que el comentario del padre
 * dice en prosa (`scripts/   (ya no hay setup/)`) no cuenta, y las filas sin nombre (una línea en blanco, un «│» solo)
 * no cortan el subárbol.
 */
function treeNames(block, dir) {
  const wordAt = (text, word) => new RegExp(`(?:^|[^\\w/.-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text);
  if (wordAt(block, dir)) return true;
  const segs = dir.replace(/\/$/, '').split('/');
  if (segs.length < 2) return false;
  const rows = block.split('\n').map((l) => {
    const lead = /^[\s│├└─┬┼|`'+\\-]*/.exec(l)[0];
    const rest = l.slice(lead.length);
    const token = (/^\S+/.exec(rest) || [''])[0];
    return { indent: lead.length, token, tail: rest.slice(token.length) };
  });
  // la lista de hijos al principio del comentario del padre: tokens `x/` separados por `+`, `·`, `,` o `y`; la primera
  // palabra que no es ni separador ni carpeta termina la lista (lo que sigue es prosa)
  const listed = (tail) => {
    const out = [];
    for (const w of tail.trim().split(/\s+/).filter(Boolean)) {
      if (/^(?:\+|·|,|y|and|\|)$/.test(w)) continue;
      const t = w.replace(/,$/, '');
      if (!/^[^\s/()]+\/$/.test(t)) break;
      out.push(t);
    }
    return out;
  };
  // el subárbol de la fila i: las filas más adentro, con las filas sin nombre del medio
  const subtreeEnd = (i) => {
    let end = i + 1;
    while (end < rows.length && (rows[end].indent > rows[i].indent || !rows[end].token)) end++;
    return end;
  };
  // el nivel de un tramo: la sangría más chica entre sus filas con nombre (las sin nombre no cuentan)
  const levelOf = (from, to) => Math.min(...rows.slice(from, to).filter((r) => r.token).map((r) => r.indent));
  const find = (from, to, depth) => {
    const level = levelOf(from, to);
    for (let i = from; i < to; i++) {
      const r = rows[i];
      if (!r.token || r.indent !== level || r.token !== `${segs[depth]}/`) continue;
      if (depth === segs.length - 1) return true;
      if (depth === segs.length - 2 && listed(r.tail).includes(`${segs[depth + 1]}/`)) return true;
      if (find(i + 1, subtreeEnd(i), depth + 1)) return true;
    }
    return false;
  };
  if (find(0, rows.length, 0)) return true;
  // una raíz envolvente sola en el nivel de afuera (`repo/`): el nivel de afuera pasa a ser el de sus hijos
  const top = levelOf(0, rows.length);
  const roots = rows.map((r, i) => i).filter((i) => rows[i].token && rows[i].indent === top);
  return roots.length === 1 && rows[roots[0]].token.endsWith('/') && find(roots[0] + 1, subtreeEnd(roots[0]), 0);
}
/** Las anclas que genera un título así: la de GitHub/Azure (minúsculas, sin puntuación, espacios a guiones), sin
 *  acentos, en %-encoding, o el `{#id}` explícito del encabezado. */
function anchorsOf(heading) {
  const explicit = /\{#([^}]+)\}\s*$/.exec(heading);
  const title = heading.replace(/^#+\s*/, '').replace(/\s*\{#[^}]*\}\s*$/, '').trim();
  const slug = title.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
  const ascii = slug.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return [...new Set([slug, ascii, encodeURI(slug), ...(explicit ? [explicit[1]] : [])])];
}

test('T49 Close_NoStaleMentions_Docs — harness-pieces.md tiene «Dónde vive cada cosa» con el árbol y las cuatro reglas', () => {
  const sec = section(fs.readFileSync(PIECES, 'utf8'), WHERE_TITLE);
  assert.ok(sec, `guides/harness-pieces.md no tiene la sección «## ${WHERE_TITLE}»`);
  const blocks = codeBlocks(sec.text);
  assert.ok(blocks.length > 0, `la sección «${WHERE_TITLE}» no tiene un bloque de código con el árbol`);
  const missing = TREE_DIRS.filter((d) => !blocks.some((b) => treeNames(b, d)));
  assert.deepStrictEqual(missing, [], `el árbol de «${WHERE_TITLE}» no nombra: ${missing.join(' ')}`);
  const prose = sec.text.replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');
  const rules = RULES.filter((r) => !r.all.every((re) => re.test(prose))).map((r) => r.name);
  assert.deepStrictEqual(rules, [], `a «${WHERE_TITLE}» le faltan reglas (fuera del árbol): ${rules.join(' · ')}`);
});

test('T49 Close_NoStaleMentions_Docs — el README enlaza «Dónde vive cada cosa» desde «Qué contiene» y no crece (T5 de readme-index)', () => {
  const sec = section(fs.readFileSync(PIECES, 'utf8'), WHERE_TITLE);
  assert.ok(sec, `guides/harness-pieces.md no tiene la sección «## ${WHERE_TITLE}»`);
  const readme = fs.readFileSync(README, 'utf8');
  const contains = section(readme, 'Qué contiene');
  assert.ok(contains, 'el README tiene «## Qué contiene»');
  const links = [...contains.text.matchAll(/\]\((?:\.\/)?guides\/harness-pieces\.md#([^)\s]+)\)/g)].map((m) => m[1]);
  const anchors = anchorsOf(sec.heading);
  assert.ok(links.some((a) => anchors.includes(a)),
    `«Qué contiene» del README no enlaza guides/harness-pieces.md#${anchors[0]} (anclas encontradas: ${links.join(', ') || 'ninguna'})`);
  // el tope es el de T5 de readme-index.test.js: acá sólo el tamaño, sin duplicar el resto de esa prueba
  const bytes = Buffer.byteLength(readme, 'utf8');
  assert.ok(bytes <= 25 * 1024, `el README pesa ${bytes} bytes (tope ${25 * 1024}, T5 de readme-index.test.js)`);
});

test('T49 Close_NoStaleMentions_Docs — laboratorio: el árbol se lee entero o anidado, y el ancla sale del título', () => {
  const nested = [
    'repo/',
    '├─ scripts/',
    '│  ├─ setup/            instalar',
    '│  └─ nightly/          dependencies/ · watcher/',
    '├─ guides/              + bizuit/ y decisions/',
    '├─ pipelines/',
    '│  └─ templates/',
    '└─ inbox/               notes/',
  ].join('\n');
  for (const d of ['scripts/setup/', 'scripts/nightly/', 'guides/bizuit/', 'guides/decisions/', 'pipelines/', 'inbox/', 'pipelines/templates/', 'inbox/notes/']) {
    assert.ok(treeNames(nested, d), `el árbol anidado nombra ${d}`);
  }
  for (const d of ['scripts/tools/', 'guides/setup/', 'scripts/templates/', 'scripts/bizuit/']) assert.ok(!treeNames(nested, d), `el árbol anidado no nombra ${d}`);
  assert.ok(treeNames('scripts/lib/   bibliotecas\n', 'scripts/lib/'), 'la ruta entera');
  assert.ok(!treeNames('otro/scripts/lib/\n', 'scripts/lib/'), 'pegada a otra ruta no cuenta');
  assert.ok(anchorsOf(`## ${WHERE_TITLE}`).includes('dónde-vive-cada-cosa'));
  assert.ok(anchorsOf(`## ${WHERE_TITLE}`).includes('donde-vive-cada-cosa'));
  assert.ok(anchorsOf(`## ${WHERE_TITLE} {#donde}`).includes('donde'));
  const md = `# G\n\n## ${WHERE_TITLE}\n\n\`\`\`\nscripts/lib/\n\`\`\`\n\nLa ubicación.\n\n## Otra\n`;
  assert.strictEqual(codeBlocks(section(md, WHERE_TITLE).text).length, 1);
  assert.strictEqual(section(md, 'Dónde vive'), null, 'el título entero, no un pedazo');
});

test('T49 Close_NoStaleMentions_Docs — laboratorio: una línea en blanco o un «│» solo dentro del subárbol no corta los hijos', () => {
  assert.ok(treeNames('scripts/\n  hooks/\n\n  setup/', 'scripts/setup/'), 'después de una línea en blanco');
  assert.ok(treeNames('repo/\n├─ scripts/\n│  ├─ hooks/\n│\n│  └─ setup/', 'scripts/setup/'), 'después de un «│» solo');
  assert.ok(treeNames('repo/\n├─ scripts/\n│  ├─ hooks/\n│\n│  └─ setup/\n└─ guides/', 'scripts/hooks/'), 'el de antes del separador sigue contando');
  assert.ok(!treeNames('repo/\n├─ scripts/\n│  └─ hooks/\n│\n└─ guides/\n   └─ setup/', 'scripts/setup/'), 'el separador no estira el subárbol hasta la carpeta de al lado');
});

test('T49 Close_NoStaleMentions_Docs — laboratorio: el primer segmento va en el nivel de afuera y el hijo es un token de ruta, no un comentario', () => {
  assert.ok(!treeNames('repo/\n├─ adapters/\n│  └─ scripts/\n│     └─ setup/\n└─ guides/', 'scripts/setup/'), 'un scripts/ anidado en otra carpeta no es el de la raíz');
  assert.ok(!treeNames('adapters/\n  scripts/\n    setup/\nguides/', 'scripts/setup/'), 'sin raíz envolvente, tampoco');
  assert.ok(!treeNames('scripts/   (ya no hay setup/)\n', 'scripts/setup/'), 'el hijo nombrado en el comentario del padre no cuenta');
  assert.ok(!treeNames('scripts/   lo de antes: setup/\n', 'scripts/setup/'), 'tampoco después de prosa');
  assert.ok(!treeNames('scripts/\n  lab/\n    setup/', 'scripts/setup/'), 'un nieto no es el hijo');
  assert.ok(treeNames('guides/   + bizuit/ y decisions/\n', 'guides/decisions/'), 'la lista de hijos en la línea del padre sí cuenta');
  assert.ok(treeNames('repo/\n├─ scripts/\n│  └─ setup/', 'scripts/setup/'), 'bajo una raíz envolvente sí cuenta');
});
