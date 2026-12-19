'use strict';

/**
 * frontmatter-list.test.js — la lista de archivos de una historia se lee igual escrita de cualquiera de sus formas.
 *
 * Una historia declara sus archivos en `files_to_modify` y `files_to_create`. YAML deja escribir esa lista con sangría,
 * al margen (`- ruta` a la altura de la clave) o en línea (`[a, b]`). Cinco lectores del pipeline la leían cada uno a su
 * modo, y tres veían cero archivos con la lista al margen o en línea: entre ellos el que calcula el riesgo. Lo que no se
 * puede perder:
 *   - `frontmatterList` (`skills/tycon-pipeline/scripts/lib/frontmatter-list.js`: vive con el pipeline, que tiene que
 *     andar también con las skills en un clon aparte, sin el resto del arnés al lado) lee las tres formas y dice `ausente`, `lista` o `ilegible`;
 *   - una lista que no se puede leer no es una lista vacía: sale `ilegible`, con su motivo;
 *   - los cinco lectores dan las mismas rutas en las tres formas, y el riesgo de una historia no depende de cómo
 *     escribió la lista;
 *   - los frenos que leen por `test-scope.js` sin `allForms` siguen viendo sólo la lista con sangría: ahí leer más
 *     archivos declarados afloja lo que dejan pasar.
 *
 * Todo corre sobre textos y carpetas temporales.
 *
 * Correr: node --test scripts/tests/frontmatter-list.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PIPE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const LIB = path.join(PIPE, 'frontmatter-list.js');

const historia = (cuerpo) => `---\nstory: "1.1"\nstatus: draft\n${cuerpo}\nepic: 1\n---\n# Historia\n`;
const leer = (cuerpo, clave = 'files_to_modify') => require(LIB).frontmatterList(historia(cuerpo), clave);

test('FrontmatterList_ConSangria — la forma de siempre, con comentarios, comillas y renglones en blanco @story-10.32 @ac-19', () => {
  const r = leer('files_to_modify:\n  # público\n  - scripts/a.js            # tanda A\n\n  - "scripts/b c.js"\n  - \'scripts/d.js\'   # con comillas simples\n  - scripts/e#1.js');
  assert.strictEqual(r.estado, 'lista');
  assert.deepStrictEqual(r.rutas, ['scripts/a.js', 'scripts/b c.js', 'scripts/d.js', 'scripts/e#1.js'], 'sin comentario ni comillas; un `#` sin espacio antes es parte de la ruta');
  assert.deepStrictEqual(r.items.map((i) => i.forma), ['sangria', 'sangria', 'sangria', 'sangria']);
  assert.deepStrictEqual(r.items.map((i) => i.valor), r.rutas);
});

test('FrontmatterList_AlMargen — los ítems a la altura de la clave son de la lista @story-10.32 @ac-19', () => {
  const r = leer('files_to_modify:\n# público\n- scripts/a.js\n\n- guides/x.md   # la guía');
  assert.strictEqual(r.estado, 'lista');
  assert.deepStrictEqual(r.rutas, ['scripts/a.js', 'guides/x.md']);
  assert.deepStrictEqual(r.items.map((i) => i.forma), ['margen', 'margen']);
  // la clave siguiente corta la lista: `epic: 1` no es un ítem
  assert.ok(!r.rutas.some((x) => /epic/.test(x)));
});

test('FrontmatterList_EnLinea — en un renglón y en varios, con comillas y comentario @story-10.32 @ac-19', () => {
  const uno = leer('files_to_modify: [scripts/a.js, "guides/x, y.md", \'b.js\']   # todo junto');
  assert.strictEqual(uno.estado, 'lista');
  assert.deepStrictEqual(uno.rutas, ['scripts/a.js', 'guides/x, y.md', 'b.js'], 'una coma entre comillas no parte la ruta');
  assert.deepStrictEqual(uno.items.map((i) => i.forma), ['linea', 'linea', 'linea']);
  const varios = leer('files_to_modify: [scripts/a.js,   # el primero\n  guides/x.md,\n  b.js]');
  assert.strictEqual(varios.estado, 'lista');
  assert.deepStrictEqual(varios.rutas, ['scripts/a.js', 'guides/x.md', 'b.js']);
  const vacia = leer('files_to_modify: []');
  assert.strictEqual(vacia.estado, 'lista', '`[]` es una lista vacía, no una ilegible');
  assert.deepStrictEqual(vacia.rutas, []);
});

test('FrontmatterList_ComentarioTrasLaClave_YSaltosDeWindows @story-10.32 @ac-19', () => {
  const r = leer('files_to_modify:   # lo que toca\n  - scripts/a.js');
  assert.deepStrictEqual([r.estado, r.rutas], ['lista', ['scripts/a.js']]);
  const crlf = require(LIB).frontmatterList('---\r\nstatus: draft\r\nfiles_to_modify:\r\n  - scripts/a.js\r\n  - guides/x.md\r\nepic: 1\r\n---\r\n# h\r\n', 'files_to_modify');
  assert.deepStrictEqual([crlf.estado, crlf.rutas], ['lista', ['scripts/a.js', 'guides/x.md']], 'con saltos de Windows la lista no se corta en el primer renglón');
});

test('FrontmatterList_Ilegible — lo que no es una lista se dice, con su motivo, y no pasa por lista vacía @story-10.32 @ac-19', () => {
  const vacia = leer('files_to_modify:');
  assert.strictEqual(vacia.estado, 'ilegible', 'la clave vacía seguida de otra clave');
  assert.match(vacia.motivo, /vacía/);
  assert.deepStrictEqual(vacia.rutas, []);
  const suelto = leer('files_to_modify: scripts/a.js');
  assert.strictEqual(suelto.estado, 'ilegible', 'un texto suelto no es una lista');
  assert.match(suelto.motivo, /texto suelto/);
  assert.strictEqual(suelto.suelto, 'scripts/a.js', 'el texto queda a mano para el lector que hoy lo cuenta como archivo');
  assert.deepStrictEqual(suelto.rutas, []);
  const abierta = leer('files_to_modify: [scripts/a.js, guides/x.md');
  assert.strictEqual(abierta.estado, 'ilegible', 'un corchete que no cierra');
  assert.match(abierta.motivo, /corchete/);
  assert.deepStrictEqual(abierta.rutas, ['scripts/a.js', 'guides/x.md'], 'lo que se pudo leer no se pierde');
  const sinFrente = require(LIB).frontmatterList('status: draft\nfiles_to_modify:\n  - scripts/a.js\n', 'files_to_modify');
  assert.strictEqual(sinFrente.estado, 'ilegible');
  assert.match(sinFrente.motivo, /sin frontmatter/);
});

test('FrontmatterList_Ausente_YOtraClave — la clave que no está es ausente; cada clave lee su lista @story-10.32 @ac-19', () => {
  const r = leer('files_to_create:\n  - scripts/nuevo.js\nfiles_to_modify:\n- scripts/a.js');
  assert.deepStrictEqual(r.rutas, ['scripts/a.js']);
  assert.deepStrictEqual(leer('files_to_create:\n  - scripts/nuevo.js\nfiles_to_modify:\n- scripts/a.js', 'files_to_create').rutas, ['scripts/nuevo.js']);
  const ausente = leer('priority: P1');
  assert.deepStrictEqual([ausente.estado, ausente.rutas], ['ausente', []]);
  // una clave que sólo empieza igual no es la clave
  assert.strictEqual(leer('files_to_modify_extra:\n  - scripts/a.js').estado, 'ausente');
  // el cuerpo de la historia no es frontmatter
  assert.strictEqual(require(LIB).frontmatterList('---\nstatus: draft\n---\nfiles_to_modify:\n  - scripts/a.js\n', 'files_to_modify').estado, 'ausente');
});

test('FrontmatterList_FormasRaras — un corchete dentro de una ruta, comillas con cola, la clave repetida y la clave dentro de otra @story-10.32 @ac-19', () => {
  const corchete = leer('files_to_modify: [src/[id]/page.tsx, b.js]');
  assert.deepStrictEqual([corchete.estado, corchete.rutas], ['lista', ['src/[id]/page.tsx', 'b.js']], 'el corchete de una ruta no cierra la lista');
  const anidada = leer('files_to_modify: [[a.js], b.js]');
  assert.deepStrictEqual(anidada.rutas, ['[a.js]', 'b.js'], 'nada se pierde después de un corchete de adentro');
  const cola = leer('files_to_modify:\n  - "src/a.ts" (nuevo)\n  - "a.js",\n  - "b.js\n  - \'c.js\'   # nota');
  assert.deepStrictEqual(cola.rutas, ['src/a.ts', 'a.js', 'b.js', 'c.js'], 'lo que sigue a la comilla de cierre no es parte de la ruta; una comilla sin cerrar se saca');
  const repetida = leer('files_to_modify:\n  - a.js\nx: 1\nfiles_to_modify:\n  - b.js');
  assert.deepStrictEqual([repetida.estado, repetida.rutas], ['lista', ['a.js', 'b.js']], 'la clave repetida suma sus apariciones');
  const repetidaVacia = leer('files_to_modify:\nx: 1\nfiles_to_modify:\n  - b.js');
  assert.deepStrictEqual([repetidaVacia.estado, repetidaVacia.rutas], ['ilegible', ['b.js']], 'con una aparición ilegible el conjunto lo es, y lo leído no se pierde');
  const deOtra = leer('notes: |\n  files_to_modify: [zzz.js]\n  files_to_modify:\n    - yyy.js');
  assert.deepStrictEqual([deOtra.estado, deOtra.rutas], ['ausente', []], 'una clave con sangría es texto de otra clave, no la lista');
});

// Regresión del pase adversarial: en la lista en línea, unas comillas abren sólo al comienzo de un valor (como en
// YAML). Un apóstrofo en el medio de una ruta se tragaba las comas y el corchete de cierre.
test('FrontmatterList_ComillaEnMedioDeUnaRuta — no abre comillas ni funde las rutas que siguen @story-10.32 @ac-22', () => {
  const uno = leer("files_to_modify: [docs/it's.md, src/b.js]");
  assert.deepStrictEqual([uno.estado, uno.rutas], ['lista', ["docs/it's.md", 'src/b.js']]);
  const dos = leer("files_to_modify: [docs/it's.md, src/b.js, docs/don't.md, src/c.js]");
  assert.deepStrictEqual([dos.estado, dos.rutas], ['lista', ["docs/it's.md", 'src/b.js', "docs/don't.md", 'src/c.js']], 'dos apóstrofos en un renglón no encierran lo del medio');
  const varios = leer("files_to_modify: [docs/don't.md,\n  src/b.js,\n  src/c.js]");
  assert.deepStrictEqual([varios.estado, varios.rutas], ['lista', ["docs/don't.md", 'src/b.js', 'src/c.js']]);
  const comilla = leer('files_to_modify: [docs/a"b.md, src/b.js]');
  assert.deepStrictEqual(comilla.rutas, ['docs/a"b.md', 'src/b.js']);
  // y lo mismo que da la lista con sangría: las tres formas, las mismas rutas
  assert.deepStrictEqual(leer("files_to_modify:\n  - docs/it's.md\n  - src/b.js").rutas, uno.rutas);
});

// Regresión del pase adversarial: un `]` que no cierra el renglón no cierra la lista.
test('FrontmatterList_CorcheteDeCierreSuelto — la lista cierra en el corchete del final, no en uno de adentro @story-10.32 @ac-22', () => {
  const r = leer('files_to_modify: [src/id]/page.tsx, db/migrations/001_init.sql, src/a.js]');
  assert.deepStrictEqual([r.estado, r.rutas], ['lista', ['src/id]/page.tsx', 'db/migrations/001_init.sql', 'src/a.js']]);
  const conComentario = leer('files_to_modify: [a.js, b.js]   # dos');
  assert.deepStrictEqual([conComentario.estado, conComentario.rutas], ['lista', ['a.js', 'b.js']]);
  const conCola = leer('files_to_modify: [a.js, b.js] y algo más');
  assert.strictEqual(conCola.estado, 'ilegible', 'texto después del corchete: la lista no cerró');
  assert.deepStrictEqual(conCola.rutas, ['a.js', 'b.js'], 'lo leído no se pierde, y la última ruta no arrastra el resto del renglón');
});

// Una lista en línea ilegible se lee de la forma tolerante: partida por comas, cada ruta sin comillas sueltas y
// cortada en su corchete de cierre. Lo que llega a los lectores son rutas, no una ruta con un resto pegado.
test('FrontmatterList_IlegibleEnLinea_RutasLimpias — lo que se pudo leer son rutas, sin restos pegados @story-10.32 @ac-22', () => {
  const casos = [
    ['files_to_modify: [a.js, db/migrations/001.sql],', ['a.js', 'db/migrations/001.sql']],
    ['files_to_modify: [a.js, db/migrations/001.sql] (falta uno)', ['a.js', 'db/migrations/001.sql']],
    ['files_to_modify: ["db/migrations/001.sql, b.js]', ['db/migrations/001.sql', 'b.js']],
    ['files_to_modify: ["a.js,\n  b.js]', ['a.js', 'b.js']],
    ['files_to_modify: [src/[id]/page.tsx, b.js', ['src/[id]/page.tsx', 'b.js']],
    ['files_to_modify: [src/id]/page.tsx, b.js', ['src/id', 'b.js']],
    // el comentario de cada renglón no es parte de ninguna ruta
    ['files_to_modify: [a.js, b.js   # falta cerrar', ['a.js', 'b.js']],
    ['files_to_modify: [a.js,   # el primero\n  b.js   # y falta cerrar', ['a.js', 'b.js']],
  ];
  for (const [cuerpo, rutas] of casos) {
    const r = leer(cuerpo);
    assert.deepStrictEqual([r.estado, r.rutas], ['ilegible', rutas], cuerpo);
  }
  // unas comillas que no cierran en su renglón no cruzan al siguiente: la lista es ilegible, y lo dice
  assert.match(leer('files_to_modify: ["a.js,\n  b.js]').motivo, /comillas que no cierran/);
  assert.match(leer('files_to_modify: [a.js, b.js').motivo, /corchete que no cierra/);
  // y el riesgo ve la migración de una lista así
  const R = require(path.join(PIPE, 'pipeline-risk.js'));
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'frontmatter-list-'));
  try {
    const story = path.join(lab, 'story-1.1-ilegible.md');
    fs.writeFileSync(story, historia('files_to_modify: [a.js, database/migrations/001_tabla.sql] (falta uno)'));
    const rc = R.computeRiskClass({ story, repo: lab });
    assert.strictEqual(rc.criteria.find((c) => c.name === 'sin-migraciones-sql').pass, false);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// ── T25: los cinco lectores del pipeline ──────────────────────────────────────────────────────────────────────────

const ARCHIVOS = ['database/migrations/001_tabla.sql', 'scripts/production/a.js', 'src/b c.js', 'docs/guia.md'];
const NUEVOS = ['src/nuevo.js'];
const FORMAS = {
  sangria: `files_to_create:\n  - ${NUEVOS[0]}   # nuevo\nfiles_to_modify:\n  # lo que toca\n  - ${ARCHIVOS[0]}   # la migración\n  - ${ARCHIVOS[1]}\n  - "${ARCHIVOS[2]}"\n\n  - ${ARCHIVOS[3]}`,
  margen: `files_to_create:\n- ${NUEVOS[0]}   # nuevo\nfiles_to_modify:\n# lo que toca\n- ${ARCHIVOS[0]}   # la migración\n- ${ARCHIVOS[1]}\n- "${ARCHIVOS[2]}"\n\n- ${ARCHIVOS[3]}`,
  linea: `files_to_create: [${NUEVOS[0]}]   # nuevo\nfiles_to_modify: [${ARCHIVOS[0]}, ${ARCHIVOS[1]}, "${ARCHIVOS[2]}", ${ARCHIVOS[3]}]`,
  variosRenglones: `files_to_create: [${NUEVOS[0]}]\nfiles_to_modify: [${ARCHIVOS[0]},   # la migración\n  ${ARCHIVOS[1]},\n  "${ARCHIVOS[2]}", ${ARCHIVOS[3]}]`,
};

/** Lo que cada uno de los cinco lectores ve en una historia: `{ modify, create }`, o la lista junta si no las separa. */
const LECTORES = {
  'pipeline-risk.js parseFrontmatterList': (t) => { const L = require(path.join(PIPE, 'pipeline-risk.js')); return [...L.parseFrontmatterList(t, 'files_to_create'), ...L.parseFrontmatterList(t, 'files_to_modify')]; },
  'test-deps.js listaDelFrontmatter': (t) => { const L = require(path.join(PIPE, 'test-deps.js')); return [...L.listaDelFrontmatter(t, 'files_to_create'), ...L.listaDelFrontmatter(t, 'files_to_modify')]; },
  'deprecated.js entradasDelFrontmatter': (t) => { const L = require(path.join(PIPE, 'deprecated.js')); return [...L.entradasDelFrontmatter(t, 'files_to_create'), ...L.entradasDelFrontmatter(t, 'files_to_modify')].map((e) => e.ruta); },
  'run-size.js declaredFiles': (t) => require(path.join(PIPE, 'run-size.js')).declaredFiles(t),
  'test-scope.js parseDeclaredFiles (allForms)': (t) => require(path.join(PIPE, 'test-scope.js')).parseDeclaredFiles(t, { allForms: true }),
};

test('T25 ListasDelFrontmatter_LosCincoLectoresVenLoMismo — las mismas rutas con sangría, al margen y en línea @story-10.32 @ac-22', () => {
  const esperado = [...NUEVOS, ...ARCHIVOS];
  for (const [nombre, lector] of Object.entries(LECTORES)) {
    for (const [forma, cuerpo] of Object.entries(FORMAS)) {
      assert.deepStrictEqual(lector(historia(cuerpo)), esperado, `${nombre}, lista ${forma}`);
    }
  }
});

test('T25 ListasDelFrontmatter_ElRiesgoNoDependeDeLaForma — la migración y la ruta sensible se ven en las tres @story-10.32 @ac-22', () => {
  const R = require(path.join(PIPE, 'pipeline-risk.js'));
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'frontmatter-list-'));
  try {
    const vistos = {};
    for (const [forma, cuerpo] of Object.entries(FORMAS)) {
      const story = path.join(lab, `story-1.1-${forma}.md`);
      fs.writeFileSync(story, historia(cuerpo));
      const rc = R.computeRiskClass({ story, repo: lab });
      const criterio = (n) => rc.criteria.find((c) => c.name === n);
      assert.strictEqual(rc.risk, 'NORMAL', `lista ${forma}`);
      assert.strictEqual(criterio('sin-migraciones-sql').pass, false, `lista ${forma}: la migración declarada se ve`);
      assert.match(criterio('superficie-chica').detail, /^5 archivos/, `lista ${forma}: los cinco archivos cuentan, no «0 archivos»`);
      vistos[forma] = { criterios: rc.criteria.map((c) => [c.name, c.pass]), delicada: R.computeDelicate({ story, repo: lab }).value };
    }
    for (const forma of Object.keys(FORMAS)) assert.deepStrictEqual(vistos[forma], vistos.sangria, `lista ${forma}: el mismo riesgo que con sangría`);
    assert.strictEqual(vistos.sangria.delicada, true, 'la historia toca producción: es delicada, escrita como sea');
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

test('T25 ListasDelFrontmatter_LosFrenosLeenLaFormaDeSiempre — sin allForms, test-scope.js da sólo la lista con sangría @story-10.32 @ac-22', () => {
  const TS = require(path.join(PIPE, 'test-scope.js'));
  assert.deepStrictEqual(TS.parseDeclaredFiles(historia(FORMAS.sangria)), [...NUEVOS, ...ARCHIVOS]);
  for (const forma of ['margen', 'linea', 'variosRenglones']) {
    assert.deepStrictEqual(TS.parseDeclaredFiles(historia(FORMAS[forma])), [], `lista ${forma}: un freno no la lee (leer más declarado afloja lo que deja pasar)`);
  }
});

test('T25 ListasDelFrontmatter_LoQueCadaLectorHaceDespues_NoCambia — el prefijo de repo @story-10.32 @ac-22', () => {
  const D = require(path.join(PIPE, 'deprecated.js'));
  const t = historia('files_to_modify:\n- (otro-repo) "src\\a.js"   # del hermano\n- ./src/b.js');
  assert.deepStrictEqual(D.entradasDelFrontmatter(t, 'files_to_modify'), [{ ruta: 'src/a.js', repo: 'otro-repo' }, { ruta: 'src/b.js', repo: null }]);
});

// Una lista que no se pudo leer no llega como «sin archivos»: el texto suelto después de la clave cuenta como un
// archivo en los cinco lectores (antes, sólo en el del tamaño), y el riesgo lo ve.
test('T25 ListasDelFrontmatter_TextoSuelto_LosCincoLoCuentan — una lista ilegible no se clasifica sin archivos @story-10.32 @ac-22', () => {
  const t = historia('files_to_modify: database/migrations/001_tabla.sql   # sin guion');
  for (const [nombre, lector] of Object.entries(LECTORES)) {
    assert.deepStrictEqual(lector(t), ['database/migrations/001_tabla.sql'], nombre);
  }
  const R = require(path.join(PIPE, 'pipeline-risk.js'));
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'frontmatter-list-'));
  try {
    const story = path.join(lab, 'story-1.1-suelto.md');
    fs.writeFileSync(story, t);
    const rc = R.computeRiskClass({ story, repo: lab });
    assert.strictEqual(rc.criteria.find((c) => c.name === 'sin-migraciones-sql').pass, false, 'la migración escrita sin guion se ve');
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
  const { declaredPaths } = require(LIB);
  assert.deepStrictEqual(declaredPaths(t, 'files_to_modify'), ['database/migrations/001_tabla.sql']);
  assert.deepStrictEqual(declaredPaths(historia('files_to_modify: [a.js, b.js'), 'files_to_modify'), ['a.js', 'b.js'], 'de una lista a medias, lo que se pudo leer');
  assert.deepStrictEqual(declaredPaths(historia('priority: P1'), 'files_to_modify'), []);
});
