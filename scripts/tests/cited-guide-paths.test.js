'use strict';

/**
 * cited-guide-paths.test.js — toda ruta de guía que cita el código existe y no es el reemplazo de una guía renombrada.
 *
 * Al renombrar una guía quedan citas a la ruta vieja en los avisos que imprime el código, en los revisores y sus copias,
 * en los controles del commit y en las listas de archivos de las historias. Una cita a una guía que no existe manda a
 * nada; una cita al reemplazo de dos líneas sigue andando hasta que el reemplazo se retira, y ahí se rompe sin aviso.
 * `guide-links.test.js` mira las guías, el índice y las portadas; ésta mira el resto: el código, los revisores, las
 * skills, los comandos, los bloques del CLAUDE.md, los paquetes y las integraciones (sin sus pruebas ni sus datos de
 * prueba, que nombran guías inventadas a propósito).
 *
 * Dónde se busca cada ruta: en este árbol y, si está, en el del repo de mantenimiento, que tiene guías que la copia
 * pública no lleva. El de mantenimiento está si este árbol es el armado (`.tycon/internal-forms.json`) o si
 * TYCON_PRIVATE_TREE apunta a su clon; con él también se miran las historias abiertas (`specs/story-*.md` que no están
 * cerradas), su `files_to_modify`. Sin él, una cita que la copia pública no encuentra no se puede decidir: esa parte
 * dice NO MEDIDO y nombra cuántas quedaron sin mirar.
 *
 * La lista de una historia la lee `frontmatter-list.js` del pipeline, la misma función que usa el pipeline: con sangría,
 * al margen o en línea. Una historia cuya lista no se puede leer sale nombrada, nunca como «sin citas», y un árbol de
 * mantenimiento sin historias da rojo.
 *
 * Lo que no se mide, con su motivo: la copia propia del freno de producción (`scripts/production/guard-libs/`), que se
 * actualiza sólo al reinstalar el freno y cuya diferencia con la compartida decide `guard-libs-check.js`; y, del mapa de
 * renombres (`scripts/lib/renames.json`), la ruta vieja de cada entrada («"old":»), que a propósito es una guía que ya no
 * existe. Su ruta nueva sí se mira. Tampoco la lista de denegación ni la tabla de reemplazos de `scripts/publishing/`,
 * que nunca se publican y nombran rutas viejas a propósito.
 *
 * Correr: node --test scripts/tests/cited-guide-paths.test.js
 *         TYCON_PRIVATE_TREE=<clon del repo de mantenimiento> node --test scripts/tests/cited-guide-paths.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const { frontmatterList } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'frontmatter-list.js'));
const FOLDERS = ['scripts', 'agents', 'skills', 'commands', 'claude-md-blocks', 'adapters', 'packs', 'integrations', 'pipelines', 'build', 'mods', '.githooks'];
const EXTENSIONS = /\.(c|m)?js$|\.sh$|\.ps1$|\.md$|\.json$|\.ya?ml$|^pre-commit|^pre-push|^commit-msg/;
const SKIPPED = [
  { prefix: 'scripts/production/guard-libs/', reason: 'copia propia del freno de producción: cambia al reinstalarlo y la compara guard-libs-check.js' },
  // nunca se publican (check-publishable-tree.js, ALWAYS_EXCLUDED): sólo están en una copia propia del árbol, y nombran
  // rutas viejas a propósito, para reconocerlas y reemplazarlas
  { match: /^scripts\/publishing\/denylist[^/]*\.json$/, reason: 'la lista de denegación: nombra rutas viejas a propósito y no se publica' },
  { match: /^scripts\/publishing\/replacements[^/]*\.json$/, reason: 'la tabla de reemplazos: nombra rutas viejas a propósito y no se publica' },
];
const skipped = (rel) => SKIPPED.some((s) => (s.match ? s.match.test(rel) : rel.startsWith(s.prefix)));
/** Historias que citan los reemplazos a propósito: los modifican para retirarlos. */
const SHIM_STORIES = [
  { story: 'specs/story-8.15-el-retiro-de-los-nombres-viejos.md', reason: 'retira los nombres viejos: su lista son los reemplazos que borra' },
];
/**
 * Citas a un reemplazo que ya estaban en `main` cuando entró esta prueba. Cada una con su archivo, la guía vieja y la
 * ficha que la arregla; una que ya no está en su archivo se saca de acá (lo exige la prueba de abajo).
 */
const KNOWN_SHIM_CITATIONS = [
  { file: 'scripts/lib/tycon-config.js', mention: 'guides/firmas-del-arnes.md', reason: 'T-680: el arreglo cambia un archivo que el freno de producción copia' },
];
const GUIDE_MENTION = /(?<![\w./-])guides\/[\w./-]+?\.md\b/g;
// el mapa de renombres: el renglón de la ruta vieja de una entrada nombra, a propósito, una guía que ya no existe
const RENAMES = 'scripts/lib/renames.json';
const OLD_NAME = /^\s*"old"\s*:/;
const SHIM_MARK = /<!--\s*tycon-legacy-shim:\s*(\S+?)\s*-->/;
const CLOSED = /^status:\s*["']?(done|cancelled|canceled|superseded|abandoned)\b/m;

/** ¿Es una carpeta o un archivo de pruebas, o de sus datos? */
function isTestPath(rel) {
  return /(^|\/)(tests?|__tests__|fixtures|controls-bench)\//.test(rel) || /\.test\.(js|sh)$/.test(rel);
}

/** Los archivos que se miran, relativos a `root`. Una carpeta que no se puede listar falla: no es «sin citas». */
function citingFiles(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    for (const e of entries) {
      if (['node_modules', '.git'].includes(e.name)) continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (isTestPath(rel + (e.isDirectory() ? '/' : '')) || skipped(rel)) continue;
      if (e.isDirectory()) walk(abs);
      else if (EXTENSIONS.test(e.name)) out.push(rel);
    }
  };
  for (const f of FOLDERS) walk(path.join(root, f));
  return out.sort();
}

/** El árbol del repo de mantenimiento, si se puede mirar: el mismo `root` si es el armado, o TYCON_PRIVATE_TREE. */
function privateTree(root, env = process.env) {
  if (fs.existsSync(path.join(root, '.tycon', 'internal-forms.json'))) return root;
  const given = env.TYCON_PRIVATE_TREE;
  if (!given) return null;
  if (!fs.existsSync(path.join(given, 'guides'))) throw new Error(`TYCON_PRIVATE_TREE=${given} no tiene guides/: no es el clon del repo de mantenimiento`);
  return given;
}

/** Qué es la ruta: 'ok', 'missing', 'unknown' (sin el privado no se sabe) o { shim: <la nueva> }. */
function resolveGuide(mention, trees) {
  for (const t of trees.filter(Boolean)) {
    const abs = path.join(t, mention);
    if (!fs.existsSync(abs)) continue;
    const shim = SHIM_MARK.exec(fs.readFileSync(abs, 'utf8'));
    return shim ? { shim: shim[1] } : 'ok';
  }
  return trees[1] ? 'missing' : 'unknown';
}

/**
 * Las guías del `files_to_modify` de las historias abiertas del árbol de mantenimiento:
 * `{ mentions, unreadable, looked }`. Sin `specs/`, o sin ninguna historia, falla: un árbol de mantenimiento sin
 * historias no es «sin citas». Una historia cuya lista no se puede leer sale en `unreadable` con su motivo.
 */
function openStoryMentions(tree) {
  const specs = path.join(tree, 'specs');
  const stories = fs.readdirSync(specs).filter((n) => /^story-.+\.md$/.test(n) && !n.endsWith('.intent.md')).sort();
  // Cero historias no es «sin citas»: un renombre de los archivos o de la carpeta dejaría la prueba sin mirar nada.
  if (!stories.length) throw new Error(`${specs}: ninguna historia (story-*.md); sin historias no se mide nada`);
  const mentions = [];
  const unreadable = [];
  let looked = 0;
  for (const name of stories) {
    const where = `specs/${name}`;
    const text = fs.readFileSync(path.join(specs, name), 'utf8');
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!front) { unreadable.push(`${where} → sin frontmatter legible: sus citas no se pueden mirar`); continue; }
    if (CLOSED.test(front[1])) continue;
    looked += 1;
    const list = frontmatterList(text, 'files_to_modify');
    if (list.estado === 'ilegible') unreadable.push(`${where} → files_to_modify no se puede leer (${list.motivo}): sus citas no se pueden mirar`);
    // lo que se pudo leer de una lista ilegible se mira igual
    for (const ruta of list.rutas) for (const mention of guidesOfItem(ruta)) mentions.push({ where, mention });
  }
  // Ninguna abierta tampoco es «sin citas»: un cambio en cómo se escribe el estado las daría a todas por cerradas.
  if (!looked) throw new Error(`${specs}: ninguna historia abierta entre ${stories.length}; sin historias abiertas no se mide nada`);
  return { mentions, unreadable, looked };
}

/**
 * Las guías que nombra un ítem de `files_to_modify`. Un ítem es una ruta, y se escribe también con `./` o con la raíz
 * de su repo adelante (`<repo>/guides/x.md`, `(<repo>) guides/x.md`): ésas son citas. La guía de una skill o de un
 * paquete (`skills/x/guides/…`) no: vive en otra carpeta.
 */
function guidesOfItem(item) {
  let text = item.replace(/^\.\//, '');
  const rooted = /^([^/\s]+)\/(guides\/.+)$/.exec(text);
  if (rooted && !FOLDERS.includes(rooted[1])) text = rooted[2];
  return [...text.matchAll(GUIDE_MENTION)].map((m) => m[0]);
}

/** El aviso de lo que no se midió, o null: las citas sin decidir y, sin el repo de mantenimiento, las historias. */
function notMeasured({ unknown, stories }) {
  const parts = [];
  if (unknown.length) parts.push(`${unknown.length} cita(s) a guías que la copia pública no lleva`);
  if (stories === null) parts.push('las historias abiertas no se miraron');
  return parts.length ? `NO MEDIDO: ${parts.join('; ')}; con el repo de mantenimiento (TYCON_PRIVATE_TREE) se miden` : null;
}

/** `{ broken, shims, known, unknown, scanned, stories }`: cada lista `archivo:renglón → ruta` (los reemplazos, con la
 *  ruta nueva); `known`, las citas a un reemplazo que KNOWN_SHIM_CITATIONS declara; `scanned`, cuántos archivos del
 *  código se miraron; `stories`, cuántas historias abiertas (null sin el árbol de mantenimiento). */
function checkCitations(root, env = process.env, known = KNOWN_SHIM_CITATIONS) {
  const priv = privateTree(root, env);
  const trees = [root, priv];
  const out = { broken: [], shims: [], known: [], unknown: [], scanned: 0, stories: null };
  const judge = (where, mention, file) => {
    const r = resolveGuide(mention, trees);
    if (r === 'missing') out.broken.push(`${where} → ${mention}`);
    else if (r === 'unknown') out.unknown.push(`${where} → ${mention}`);
    else if (r !== 'ok') {
      if (SHIM_STORIES.some((x) => x.story === where)) return;
      const line = `${where} → ${mention} (citá ${r.shim})`;
      if (known.some((k) => k.file === file && k.mention === mention)) out.known.push(line); else out.shims.push(line);
    }
  };
  const files = citingFiles(root);
  out.scanned = files.length;
  for (const rel of files) {
    fs.readFileSync(path.join(root, rel), 'utf8').split('\n').forEach((line, i) => {
      if (rel === RENAMES && OLD_NAME.test(line)) return;
      for (const m of line.matchAll(GUIDE_MENTION)) judge(`${rel}:${i + 1}`, m[0], rel);
    });
  }
  if (priv) {
    const stories = openStoryMentions(priv);
    out.stories = stories.looked;
    for (const s of stories.mentions) judge(s.where, s.mention, s.where);
    out.broken.push(...stories.unreadable);
  }
  return out;
}

test('T-680 GuiasCitadas_Existen — cada ruta de guía que cita el código lleva a una guía que existe', (t) => {
  const result = checkCitations(ROOT);
  const { broken, scanned, stories } = result;
  assert.ok(scanned > 100, `se miraron ${scanned} archivos: con menos de 100, la búsqueda no encontró el código (¿cambió una carpeta de FOLDERS?)`);
  assert.deepStrictEqual(broken, [], `citas a guías que no existen (al renombrar una guía, se cita la nueva):\n${broken.join('\n')}`);
  if (stories !== null) assert.ok(stories > 0, 'con el repo de mantenimiento se mira al menos una historia abierta: con cero, la búsqueda no encontró las historias');
  const aviso = notMeasured(result);
  if (aviso) t.diagnostic(aviso);
});

test('T-680 GuiasCitadas_SinReemplazos — ninguna cita lleva al reemplazo de una guía renombrada', (t) => {
  const { shims, known } = checkCitations(ROOT);
  assert.deepStrictEqual(shims, [], `citas al reemplazo de una guía renombrada: el reemplazo se retira y la cita queda rota:\n${shims.join('\n')}`);
  if (known.length) t.diagnostic(`${known.length} cita(s) a un reemplazo declaradas en KNOWN_SHIM_CITATIONS, con su ficha`);
});

test('T-680 Excepciones_SiguenVigentes — cada cita declarada todavía está en su archivo (una que ya no está sale de la lista)', () => {
  for (const k of KNOWN_SHIM_CITATIONS) {
    const text = fs.readFileSync(path.join(ROOT, k.file), 'utf8');
    assert.ok(text.includes(k.mention), `${k.file} ya no cita ${k.mention}: sacala de KNOWN_SHIM_CITATIONS`);
    assert.ok(k.reason, `${k.file}: la excepción no dice su motivo`);
  }
});

/** Un árbol de juguete: `w(ruta, texto)` escribe, y se borra al terminar. */
function conLaboratorio(fn) {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'cited-guide-paths-'));
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(lab, rel)), { recursive: true }); fs.writeFileSync(path.join(lab, rel), text); };
  try { return fn(lab, w); } finally { fs.rmSync(lab, { recursive: true, force: true }); }
}

test('T-680 laboratorio — una cita rota, una a un reemplazo y una de una historia abierta fallan; la de una prueba, una historia cerrada y la copia del freno no', () => {
  conLaboratorio((lab, w) => {
    w('.tycon/internal-forms.json', '{}\n');
    w('guides/nueva.md', '# nueva\n');
    w('guides/vieja.md', 'Movida a [`guides/nueva.md`](nueva.md).\n<!-- tycon-legacy-shim: guides/nueva.md -->\n');
    w('scripts/lib/a.js', "console.log('ver guides/nueva.md');\nconsole.log('ver guides/vieja.md');\nconsole.log('ver guides/borrada.md');\n");
    w('scripts/lib/conocida.js', "console.log('ver guides/vieja.md');\n");
    w('scripts/tests/a.test.js', '// guides/inventada.md\n');
    w('scripts/production/guard-libs/lib/a.js', '// guides/vieja.md\n');
    w('agents/revisor.md', 'Leé guides/borrada-2.md\n');
    w('specs/story-1.1-abierta.md', '---\nstatus: in-progress\nfiles_to_modify:\n  - guides/vieja.md\n  - scripts/x.js\n---\n# h\n');
    w('specs/story-1.2-cerrada.md', '---\nstatus: done\nfiles_to_modify:\n  - guides/borrada.md\n---\n# h\n');
    w('specs/story-1.3-crlf.md', '---\r\nstatus: draft\r\nfiles_to_modify:\r\n  - scripts/x.js\r\n  - guides/vieja.md\r\n  - guides/borrada-3.md\r\n---\r\n# h\r\n');
    w(`${SHIM_STORIES[0].story}`, '---\nstatus: in-progress\nfiles_to_modify:\n  - guides/vieja.md\n---\n# h\n');
    const r = checkCitations(lab, {}, [{ file: 'scripts/lib/conocida.js', mention: 'guides/vieja.md', reason: 'de prueba' }]);
    assert.deepStrictEqual(r.broken, ['agents/revisor.md:1 → guides/borrada-2.md', 'scripts/lib/a.js:3 → guides/borrada.md', 'specs/story-1.3-crlf.md → guides/borrada-3.md']);
    assert.deepStrictEqual(r.shims, ['scripts/lib/a.js:2 → guides/vieja.md (citá guides/nueva.md)', 'specs/story-1.1-abierta.md → guides/vieja.md (citá guides/nueva.md)', 'specs/story-1.3-crlf.md → guides/vieja.md (citá guides/nueva.md)']);
    assert.deepStrictEqual(r.known, ['scripts/lib/conocida.js:1 → guides/vieja.md (citá guides/nueva.md)'], 'una cita declarada no frena, y se cuenta aparte');
    assert.strictEqual(r.scanned, 3);
    assert.strictEqual(r.stories, 3, 'tres historias abiertas miradas; la cerrada no cuenta');
    assert.deepStrictEqual(r.unknown, []);
  });
});

test('T21 GuiasCitadas_ListaSinSangriaOEnLinea — la lista al margen y en línea se leen como la de sangría @story-10.32 @ac-19', () => {
  conLaboratorio((lab, w) => {
    w('.tycon/internal-forms.json', '{}\n');
    w('guides/nueva.md', '# nueva\n');
    w('guides/vieja.md', '<!-- tycon-legacy-shim: guides/nueva.md -->\n');
    w('specs/story-1.5-al-margen.md', '---\nstatus: draft\nfiles_to_modify:\n# público\n- scripts/x.js\n\n- guides/borrada-5.md   # la guía\n---\n# h\n');
    w('specs/story-1.6-en-linea.md', '---\nstatus: draft\nfiles_to_modify: [scripts/x.js, guides/vieja.md]\n---\n# h\n');
    w('specs/story-1.7-varios-renglones.md', '---\nstatus: draft\nfiles_to_modify: [scripts/x.js,\n  guides/borrada-7.md]\n---\n# h\n');
    w('specs/story-1.8-vacia.md', '---\nstatus: draft\nfiles_to_modify: []\n---\n# h\n');
    w('specs/story-1.9-sin-la-clave.md', '---\nstatus: draft\n---\n# h\n');
    const r = checkCitations(lab, {});
    assert.deepStrictEqual(r.broken, ['specs/story-1.5-al-margen.md → guides/borrada-5.md', 'specs/story-1.7-varios-renglones.md → guides/borrada-7.md'], '`[]` y una historia sin la clave no son ilegibles');
    assert.deepStrictEqual(r.shims, ['specs/story-1.6-en-linea.md → guides/vieja.md (citá guides/nueva.md)']);
    assert.strictEqual(r.stories, 5);
  });
});

test('T21 GuiasCitadas_HistoriaIlegible_SeNombra — cada una con su ruta y su motivo, nunca como «sin citas» @story-10.32 @ac-19', () => {
  conLaboratorio((lab, w) => {
    w('.tycon/internal-forms.json', '{}\n');
    w('guides/nueva.md', '# nueva\n');
    w('specs/story-2.1-clave-vacia.md', '---\nstatus: draft\nfiles_to_modify:\nepic: 1\n---\n# h\n');
    w('specs/story-2.2-texto-suelto.md', '---\nstatus: draft\nfiles_to_modify: guides/nueva.md\n---\n# h\n');
    w('specs/story-2.3-corchete-abierto.md', '---\nstatus: draft\nfiles_to_modify: [scripts/x.js, guides/borrada.md\n---\n# h\n');
    w('specs/story-2.4-sin-frontmatter.md', 'status: draft\nfiles_to_modify:\n  - guides/borrada.md\n');
    w('specs/story-2.5-sana.md', '---\nstatus: draft\nfiles_to_modify:\n  - guides/nueva.md\n---\n# h\n');
    const r = checkCitations(lab, {});
    assert.strictEqual(r.broken.length, 5, r.broken.join('\n'));
    assert.match(r.broken[0], /^specs\/story-2\.3-corchete-abierto\.md → guides\/borrada\.md$/, 'lo que se pudo leer de una lista ilegible se mira igual');
    assert.match(r.broken[1], /^specs\/story-2\.1-clave-vacia\.md → files_to_modify no se puede leer \(.*vacía.*\)/);
    assert.match(r.broken[2], /^specs\/story-2\.2-texto-suelto\.md → files_to_modify no se puede leer \(.*texto suelto.*\)/);
    assert.match(r.broken[3], /^specs\/story-2\.3-corchete-abierto\.md → files_to_modify no se puede leer \(.*corchete.*\)/);
    assert.match(r.broken[4], /^specs\/story-2\.4-sin-frontmatter\.md → sin frontmatter legible/);
    assert.strictEqual(r.stories, 4, 'la que no tiene frontmatter no cuenta como mirada');
  });
});

test('T21 GuiasCitadas_CeroHistorias_DaRojo — un árbol de mantenimiento sin specs/, sin historias o sin ninguna abierta falla @story-10.32 @ac-19', () => {
  conLaboratorio((lab, w) => {
    fs.mkdirSync(path.join(lab, 'guides'), { recursive: true });
    assert.throws(() => checkCitations(lab, { TYCON_PRIVATE_TREE: lab }), /ENOENT/);
    fs.mkdirSync(path.join(lab, 'specs'));
    fs.writeFileSync(path.join(lab, 'specs', 'otra-cosa.md'), '# no es una historia\n');
    assert.throws(() => checkCitations(lab, { TYCON_PRIVATE_TREE: lab }), /ninguna historia/);
    // todas cerradas: tampoco se miró ninguna (un cambio en cómo se escribe el estado dejaría la prueba sin mirar nada)
    w('specs/story-3.1-cerrada.md', '---\nstatus: done\nfiles_to_modify:\n  - guides/borrada.md\n---\n# h\n');
    w('specs/story-3.2-cancelada.md', '---\nstatus: cancelled\n---\n# h\n');
    assert.throws(() => checkCitations(lab, { TYCON_PRIVATE_TREE: lab }), /ninguna historia abierta/);
    w('specs/story-3.3-abierta.md', '---\nstatus: draft\n---\n# h\n');
    assert.strictEqual(checkCitations(lab, { TYCON_PRIVATE_TREE: lab }).stories, 1);
  });
});

// Regresión del pase adversarial: un ítem de la lista escrito con `./` o con la raíz del repo adelante también es
// una cita a una guía; la guía de una skill (`skills/x/guides/…`) no lo es.
test('T21 GuiasCitadas_ItemConAlgoAdelante — `./guides/x.md` y `<repo>/guides/x.md` se miran; la guía de una skill, no @story-10.32 @ac-19', () => {
  conLaboratorio((lab, w) => {
    w('.tycon/internal-forms.json', '{}\n');
    w('guides/nueva.md', '# nueva\n');
    w('specs/story-4.1-con-punto.md', '---\nstatus: draft\nfiles_to_modify:\n  - ./guides/borrada-1.md\n  - ./guides/nueva.md\n---\n# h\n');
    w('specs/story-4.2-con-raiz.md', '---\nstatus: draft\nfiles_to_modify:\n  - el-repo/guides/borrada-2.md\n  - (el-repo) guides/borrada-3.md\n---\n# h\n');
    w('specs/story-4.3-de-una-skill.md', '---\nstatus: draft\nfiles_to_modify:\n  - skills/demo/guides/propia.md\n  - packs/demo/guides/propia.md\n---\n# h\n');
    const r = checkCitations(lab, {});
    assert.deepStrictEqual(r.broken, ['specs/story-4.1-con-punto.md → guides/borrada-1.md', 'specs/story-4.2-con-raiz.md → guides/borrada-2.md', 'specs/story-4.2-con-raiz.md → guides/borrada-3.md']);
  });
});

test('T21 GuiasCitadas_SinElRepoDeMantenimiento_LoDice — las historias sin mirar se nombran aunque no haya citas sin decidir @story-10.32 @ac-19', () => {
  conLaboratorio((lab, w) => {
    w('guides/nueva.md', '# nueva\n');
    w('scripts/a.js', '// guides/nueva.md\n');
    const r = checkCitations(lab, {});
    assert.deepStrictEqual([r.unknown, r.stories], [[], null]);
    assert.match(notMeasured(r), /NO MEDIDO: las historias abiertas no se miraron/);
    assert.strictEqual(notMeasured({ ...r, stories: 3 }), null, 'con el repo de mantenimiento y sin citas sin decidir, no hay nada que avisar');
    assert.match(notMeasured({ ...r, unknown: ['x → guides/y.md'] }), /1 cita\(s\).*las historias abiertas no se miraron/);
  });
});

test('T-680 laboratorio — sin el repo de mantenimiento, lo que la copia no encuentra es no medido, no verde ni rojo', () => {
  conLaboratorio((lab, w) => {
    w('scripts/a.js', '// guides/solo-en-el-privado.md\n');
    const r = checkCitations(lab, {});
    assert.deepStrictEqual(r, { broken: [], shims: [], known: [], unknown: ['scripts/a.js:1 → guides/solo-en-el-privado.md'], scanned: 1, stories: null });
  });
});

test('T-680 laboratorio — un TYCON_PRIVATE_TREE que no es el clon falla, no mide en silencio contra nada', () => {
  conLaboratorio((lab) => {
    assert.throws(() => checkCitations(lab, { TYCON_PRIVATE_TREE: path.join(lab, 'no-existe') }), /no tiene guides\//);
  });
});
