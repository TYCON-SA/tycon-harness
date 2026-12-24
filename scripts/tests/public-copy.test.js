'use strict';

/**
 * public-copy.test.js — las funciones puras con que el exportador clasifica lo que sale en la copia pública.
 *
 * Lo que no se puede perder:
 *   · `internalBlocks`: el bloque interno sale entero con sus marcadores; el sólo-público queda visible sin sus dos
 *     líneas; un marcador sin par, anidado, dentro de un cerco o entre dos filas de tabla es un error con archivo y
 *     línea. `markerLines` encuentra el marcador que quedó fuera de un `.md`.
 *   · `renameSkill`: el identificador viejo se reemplaza en todo texto salvo la lista cerrada de excepciones.
 *   · `publicThirdParty`: quedan sólo las `download` usadas (cierre transitivo) con licencia MIT o Apache-2.0; el resto
 *     del manifiesto, byte a byte.
 *
 * Funciones puras: la prueba no toca disco ni git. Los marcadores se arman por partes, para que ninguna línea de este
 * archivo sea exactamente un marcador (el exportador frena un marcador solo en su línea fuera de un `.md`).
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const pc = require(path.join(__dirname, '..', 'publishing', 'public-copy.js'));

const IS = '<!-- ' + 'tycon:internal-start -->';
const IE = '<!-- ' + 'tycon:internal-end -->';
const PS = '<!-- ' + 'tycon:public-only';
const PE = '-' + '->';
const FENCE = '`'.repeat(3);
const lines = (...l) => l.join('\n');

// ── internalBlocks ────────────────────────────────────────────────────────────────────────────────────────────────

test('InternalBlocks_InternalBlockRemovedWithMarkers', () => {
  const r = pc.internalBlocks(lines('# Título', IS, 'secreto del equipo', IE, 'público'), 'README.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.text, lines('# Título', 'público'));
});

test('InternalBlocks_PublicOnlyShownWithoutMarkers', () => {
  const r = pc.internalBlocks(lines('antes', PS, 'sólo afuera', PE, 'después'), 'INSTALL.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.text, lines('antes', 'sólo afuera', 'después'));
});

test('InternalBlocks_FenceAndTableInsideInternal_RemovedWhole', () => {
  const src = lines('a', IS, FENCE + 'bash', 'git clone uno', 'git clone dos', FENCE, '| x | y |', '|---|---|', '| 1 | 2 |', IE, 'b');
  const r = pc.internalBlocks(src, 'INSTALL.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.text, lines('a', 'b'));
});

test('InternalBlocks_BothKindsAndTrailingNewline_Kept', () => {
  const src = lines('x', IS, 'i', IE, PS, 'p', PE, 'y', '');
  const r = pc.internalBlocks(src, 'README.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.text, lines('x', 'p', 'y', ''));
});

test('InternalBlocks_IndentedOrCrlfMarker_Recognized', () => {
  const r = pc.internalBlocks(['a', `  ${IS}\r`, 'i', `${IE}  `, 'b'].join('\n'), 'README.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.text, lines('a', 'b'));
});

test('InternalBlocks_NoMarkers_Unchanged', () => {
  const src = lines('# Nada', 'texto con un <!-- comentario --> en línea', PE, 'fin');
  const r = pc.internalBlocks(src, 'guides/x.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.changed, false);
  assert.strictEqual(r.text, src);
});

// Un marcador con texto en la misma línea no es «texto»: es un marcador casi bien escrito y FRENA. Si pasara callado,
// con la apertura y el cierre escritos igual el bloque entero saldría en la copia. Para nombrarlo en la prosa: sin el comentario (`tycon:internal-start`).
test('InternalBlocks_MarkerNotAloneOnLine_Brakes', () => {
  const src = lines('se escribe así: ' + IS, 'fin');
  const r = pc.internalBlocks(src, 'guides/x.md');
  assert.strictEqual(r.errors.length, 1);
  assert.match(r.errors[0].why, /casi/);
  assert.strictEqual(r.errors[0].line, 1);
  assert.strictEqual(r.text, src, 'con errores el texto vuelve como estaba');
  assert.strictEqual(r.changed, false);
  // nombrado sin el comentario no es un marcador
  const named = lines('se escribe con `tycon:internal-start` y `tycon:internal-end`', 'fin');
  assert.deepStrictEqual(pc.internalBlocks(named, 'guides/x.md').errors, []);
});

test('InternalBlocks_UnpairedMarker_Fails', () => {
  const r1 = pc.internalBlocks(lines('a', IS, 'b'), 'README.md');
  assert.strictEqual(r1.errors.length, 1);
  assert.deepStrictEqual({ file: r1.errors[0].file, line: r1.errors[0].line }, { file: 'README.md', line: 2 });
  assert.match(r1.errors[0].why, /sin su cierre/);
  assert.strictEqual(r1.text, lines('a', IS, 'b'), 'con errores el texto vuelve como estaba');
  assert.strictEqual(r1.changed, false);

  const r2 = pc.internalBlocks(lines('a', IE), 'README.md');
  assert.deepStrictEqual(r2.errors.map((e) => e.line), [2]);
  assert.match(r2.errors[0].why, /sin su apertura/);

  const r3 = pc.internalBlocks(lines(PS, 'p'), 'INSTALL.md');
  assert.deepStrictEqual(r3.errors.map((e) => [e.file, e.line]), [['INSTALL.md', 1]]);
});

test('InternalBlocks_EndClosingPublicOnly_Fails', () => {
  const r = pc.internalBlocks(lines(PS, 'p', IE), 'README.md');
  assert.ok(r.errors.some((e) => e.line === 3), JSON.stringify(r.errors));
});

test('InternalBlocks_NestedMarker_Fails', () => {
  const r1 = pc.internalBlocks(lines(IS, 'a', IS, 'b', IE), 'README.md');
  assert.ok(r1.errors.some((e) => e.line === 3 && /anidado/.test(e.why)), JSON.stringify(r1.errors));
  const r2 = pc.internalBlocks(lines(IS, PS, 'x', PE, IE), 'README.md');
  assert.ok(r2.errors.some((e) => e.line === 2 && /anidado/.test(e.why)), JSON.stringify(r2.errors));
});

test('InternalBlocks_HtmlCommentInsidePublicOnly_Fails', () => {
  // En el interno el bloque sólo-público es un comentario: un «-->» adentro lo cerraría antes de tiempo.
  const r = pc.internalBlocks(lines(PS, 'texto <!-- requirements --> más', PE), 'README.md');
  assert.ok(r.errors.some((e) => e.line === 2 && /anidado/.test(e.why)), JSON.stringify(r.errors));
});

test('InternalBlocks_MarkerInsideFence_Fails', () => {
  const r = pc.internalBlocks(lines('a', FENCE, IS, 'x', IE, FENCE), 'guides/x.md');
  assert.deepStrictEqual(r.errors.map((e) => e.line), [3, 5]);
  assert.match(r.errors[0].why, /cerco/);
  // un cerco que abre adentro del bloque y no cierra antes del final: el cierre queda en el cerco
  const r2 = pc.internalBlocks(lines(IS, FENCE, 'x', IE, FENCE), 'guides/x.md');
  assert.ok(r2.errors.some((e) => e.line === 4 && /cerco/.test(e.why)), JSON.stringify(r2.errors));
});

test('InternalBlocks_MarkerBetweenTableRows_Fails', () => {
  const r = pc.internalBlocks(lines('| a | b |', '|---|---|', IS, '| c | d |', IE, '| e | f |'), 'README.md');
  assert.deepStrictEqual(r.errors.map((e) => e.line), [3, 5]);
  assert.match(r.errors[0].why, /tabla/);
});

test('InternalBlocks_TableEntirelyInside_NotBetweenRows', () => {
  const r = pc.internalBlocks(lines('texto', IS, '| a |', '|---|', IE, 'texto'), 'README.md');
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.text, lines('texto', 'texto'));
});

// ── markerLines ───────────────────────────────────────────────────────────────────────────────────────────────────

test('MarkerLines_FindsEachMarkerLine', () => {
  const r = pc.markerLines(lines('// código', IS, 'x', `  ${PS}`, PE, IE));
  assert.deepStrictEqual(r.map((m) => m.line), [2, 4, 6]);
  assert.ok(r.every((m) => typeof m.marker === 'string' && m.marker.includes('tycon:')));
});

// Fuera de un .md: el marcador ENTERO dentro de una línea de código también se ve —el exportador
// frena: los bloques internos van sólo en los .md—. Lo que no es un marcador: el cierre suelto, y el marcador armado
// por partes (como lo arma el propio código, para que ninguna línea suya lo sea).
test('MarkerLines_WholeMarkerInCodeIsSeen_PartsAndBareCloserAreNot', () => {
  assert.deepStrictEqual(pc.markerLines(lines(`const M = '${IS}';`, PE, 'nada')).map((m) => m.line), [1]);
  const byParts = "const M = '<!-- tycon:' + 'internal-start -->';";
  assert.deepStrictEqual(pc.markerLines(lines(byParts, "const E = '<!-- tycon:' + 'internal-end -->';", "const P = '<!-- tycon:' + 'public-only';", PE, 'nada')), []);
});

// ── renameSkill ───────────────────────────────────────────────────────────────────────────────────────────────────

const RULE = {
  source: 'agent-skills',
  from: 'skills/acme-make-story',
  to: 'skills/acme-made-story',
  why: 'publicada como `acme-made-story`: la política de marca de BMad pide otro nombre para una versión propia',
};

const MANIFEST = [
  '{',
  '  "__doc": "manifiesto de mentira «con» comillas",',
  '  "derived": [',
  '    {',
  '      "target": "skills/acme-make-story",',
  '      "repo": "agent-skills",',
  '      "based_on": { "origin": "https://github.com/x/BMAD", "path": "src/acme-make-story" },',
  '      "license": "MIT",',
  '      "license_source": "LICENSE de acme-make-story",',
  '      "used_by": ["tycon-pipeline"],',
  '      "why": "BMAD con cambios; acme-make-story conserva el nombre"',
  '    },',
  '    { "target": "scripts/x.js", "why": "nombra a acme-make-story" }',
  '  ],',
  '  "third_party": [',
  '    { "target": "skills/bmad-init", "used_by": ["acme-make-story"],   "why": "la carga acme-make-story" }',
  '  ]',
  '}',
  '',
].join('\n');

test('RenameSkill_RenamesIdentifierInText', () => {
  const r = pc.renameSkill(lines('---', 'name: acme-make-story', '---', 'usa `acme-make-story` y skills/acme-make-story/SKILL.md'), 'skills/acme-make-story/SKILL.md', RULE);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.text, lines('---', 'name: acme-made-story', '---', 'usa `acme-made-story` y skills/acme-made-story/SKILL.md'));
  const js = pc.renameSkill("const S = 'acme-make-story';\n", 'skills/tycon-pipeline/scripts/lib/x.js', RULE);
  assert.strictEqual(js.text, "const S = 'acme-made-story';\n");
});

test('RenameSkill_NoMention_Unchanged', () => {
  const r = pc.renameSkill('nada que ver con bmad-dev-story\n', 'a.md', RULE);
  assert.deepStrictEqual(r, { text: 'nada que ver con bmad-dev-story\n', changed: false });
});

test('RenameSkill_SecondPass_NoChange', () => {
  const once = pc.renameSkill('acme-make-story', 'a.md', RULE).text;
  assert.deepStrictEqual(pc.renameSkill(once, 'a.md', RULE), { text: once, changed: false });
});

test('RenameSkill_NoticeExceptions_Untouched', () => {
  const t = 'basada en acme-make-story de BMad Method\n';
  for (const f of ['NOTICE', 'skills/acme-make-story/NOTICE.md', 'skills/acme-make-story/LICENSE', 'skills/acme-made-story/NOTICE.md', 'skills/acme-made-story/LICENSE', 'agent-skills/skills/acme-make-story/NOTICE.md', 'arnes/NOTICE']) {
    assert.deepStrictEqual(pc.renameSkill(t, f, RULE), { text: t, changed: false }, f);
  }
  // un NOTICE.md de otra carpeta no es excepción
  assert.strictEqual(pc.renameSkill(t, 'skills/otra/NOTICE.md', RULE).changed, true);
});

test('RenameSkill_Manifest_KeepsBasedOnAndLicenseSource_FixedWhy', () => {
  const r = pc.renameSkill(MANIFEST, 'scripts/publishing/third-party-skills.json', RULE);
  assert.strictEqual(r.changed, true);
  const expected = MANIFEST
    .replace('"target": "skills/acme-make-story"', '"target": "skills/acme-made-story"')
    .replace('"why": "BMAD con cambios; acme-make-story conserva el nombre"', `"why": ${JSON.stringify(RULE.why)}`)
    .replace('"why": "nombra a acme-make-story"', '"why": "nombra a acme-made-story"')
    .replace('"used_by": ["acme-make-story"],   "why": "la carga acme-make-story"', '"used_by": ["acme-made-story"],   "why": "la carga acme-made-story"');
  assert.strictEqual(r.text, expected);
  const j = JSON.parse(r.text);
  assert.deepStrictEqual(j.derived[0].based_on, { origin: 'https://github.com/x/BMAD', path: 'src/acme-make-story' });
  assert.strictEqual(j.derived[0].license_source, 'LICENSE de acme-make-story');
  // el mismo manifiesto bajo la carpeta del arnés en la copia de dos repos
  assert.strictEqual(pc.renameSkill(MANIFEST, 'arnes/scripts/publishing/third-party-skills.json', RULE).text, expected);
});

test('RenameSkill_InvalidManifest_Throws', () => {
  assert.throws(() => pc.renameSkill('{ "derived": [', 'scripts/publishing/third-party-skills.json', RULE), /third-party-skills\.json/);
});

// ── publicThirdParty ──────────────────────────────────────────────────────────────────────────────────────────────

const TP = [
  '{',
  '  "__doc": "terceros de mentira",',
  '  "own": [ { "glob": "skills/tycon-*", "why": "del equipo" } ],',
  '  "derived": [',
  '    { "target": "scripts/a.js", "license": "MIT" }',
  '  ],',
  '  "origins": {',
  '    "libre@1": { "origin": "https://example.com/libre", "license": "MIT" },',
  '    "apache@1": { "origin": "https://example.com/apache", "license": "Apache-2.0" },',
  '    "cerrado@1": { "origin": "https://example.com/cerrado", "license": "LicenseRef-Proprietary" }',
  '  },',
  '  "third_party": [',
  '    {',
  '      "target": "skills/usada", "from": "libre@1", "install": "download",',
  '      "used_by": ["tycon-pipeline"]',
  '    },',
  '    { "target": "skills/de-la-usada", "from": "apache@1", "install": "download", "used_by": ["usada"] },',
  '    { "target": "skills/nieta", "from": "libre@1", "install": "download", "used_by": ["de-la-usada"] },',
  '    { "target": "skills/no-libre", "from": "cerrado@1", "install": "download", "used_by": ["tycon-pipeline"] },',
  '    { "target": "skills/de-la-no-libre", "from": "libre@1", "install": "download", "used_by": ["no-libre"] },',
  '    { "target": "skills/sin-uso", "from": "libre@1", "install": "download", "used_by": [] },',
  '    { "target": "skills/de-otra", "from": "libre@1", "install": "download", "used_by": ["skill-que-no-sale"] },',
  '    { "target": ".claude/plugins/x", "from": "libre@1", "install": "official-plugin", "used_by": ["tycon-pipeline"] },',
  '    { "target": ".agents/skills/viejo", "from": "libre@1", "install": "retire", "used_by": ["tycon-pipeline"] },',
  '    { "target": "skills/pisa-licencia", "from": "cerrado@1", "license": "MIT", "install": "download", "used_by": ["tycon-pipeline"] },',
  '    { "target": "skills/pisa-al-reves", "from": "libre@1", "license": "NOASSERTION", "install": "download", "used_by": ["tycon-pipeline"] }',
  '  ],',
  '  "retirement": "fin"',
  '}',
  '',
].join('\n');

const KEPT = ['skills/usada', 'skills/de-la-usada', 'skills/nieta', 'skills/pisa-licencia'];

test('PublicThirdParty_UsedFreeAndTransitive_Kept', () => {
  const r = pc.publicThirdParty(TP, ['tycon-pipeline', 'tycon-ado-story-wi']);
  assert.deepStrictEqual(r.kept, KEPT);
  assert.deepStrictEqual(JSON.parse(r.text).third_party.map((e) => e.target), KEPT);
});

test('PublicThirdParty_NonFreeUnusedPluginRetire_Removed', () => {
  const r = pc.publicThirdParty(TP, new Set(['tycon-pipeline']));
  assert.deepStrictEqual(r.removed, [
    'skills/no-libre', 'skills/de-la-no-libre', 'skills/sin-uso', 'skills/de-otra', '.claude/plugins/x', '.agents/skills/viejo', 'skills/pisa-al-reves',
  ]);
});

test('PublicThirdParty_RestByteForByte', () => {
  const r = pc.publicThirdParty(TP, ['skills/tycon-pipeline']);
  const tl = TP.split('\n');
  const s = tl.indexOf('  "third_party": [');
  // lo esperado, a mano: las líneas de las cuatro que quedan (la última sin su coma) y todo lo demás intacto
  const expected = [
    ...tl.slice(0, s + 1),
    tl[s + 1], tl[s + 2], tl[s + 3], tl[s + 4], // usada, en cuatro líneas
    tl[s + 5], tl[s + 6], // de-la-usada, nieta
    tl[s + 13].replace(/,$/, ''), // pisa-licencia, ahora la última
    ...tl.slice(s + 15), // «  ],» y el resto
  ].join('\n');
  assert.strictEqual(tl[s + 15], '  ],');
  assert.strictEqual(r.text, expected);
});

test('PublicThirdParty_NothingRemoved_TextIdentical', () => {
  const t = '{\n  "own": [],\n  "third_party": [ { "target": "skills/a", "from": "o", "install": "download", "used_by": ["s"] } ],\n  "origins": { "o": { "license": "MIT" } }\n}\n';
  const r = pc.publicThirdParty(t, ['s']);
  assert.strictEqual(r.text, t);
  assert.deepStrictEqual(r.removed, []);
});

test('PublicThirdParty_AllRemoved_EmptyArray', () => {
  const t = '{\n  "third_party": [\n    { "target": "skills/a", "install": "retire", "used_by": [] }\n  ],\n  "x": 1\n}\n';
  const r = pc.publicThirdParty(t, []);
  assert.strictEqual(r.text, '{\n  "third_party": [],\n  "x": 1\n}\n');
  assert.deepStrictEqual(JSON.parse(r.text).third_party, []);
});

// `publish: true` hace que la copia baje una skill libre aunque
// nada de lo que sale la nombre en `used_by` —el README promete BMAD completo y las de .NET/React—; su cierre transitivo
// entra con ella. Sin licencia libre, o si no se baja, la marca no alcanza.
test('PublicThirdParty_PublishFlag_KeptOnlyIfFreeDownload', () => {
  const t = [
    '{',
    '  "origins": { "libre@1": { "license": "MIT" }, "dudosa@1": { "license": "NOASSERTION" } },',
    '  "third_party": [',
    '    { "target": "skills/marcada", "from": "libre@1", "install": "download", "used_by": [], "publish": true },',
    '    { "target": "skills/de-la-marcada", "from": "libre@1", "install": "download", "used_by": ["marcada"] },',
    '    { "target": "skills/marcada-dudosa", "from": "dudosa@1", "install": "download", "used_by": [], "publish": true },',
    '    { "target": "skills/marcada-retirada", "from": "libre@1", "install": "retire", "used_by": [], "publish": true },',
    '    { "target": "skills/marcada-falso", "from": "libre@1", "install": "download", "used_by": [], "publish": false }',
    '  ]',
    '}',
    '',
  ].join('\n');
  const r = pc.publicThirdParty(t, []);
  assert.deepStrictEqual(r.kept, ['skills/marcada', 'skills/de-la-marcada']);
  assert.deepStrictEqual(r.removed, ['skills/marcada-dudosa', 'skills/marcada-retirada', 'skills/marcada-falso']);
});

test('PublicThirdParty_InvalidJson_Throws', () => {
  assert.throws(() => pc.publicThirdParty('{ "third_party": [', []), /third-party-skills\.json/);
});

// Esta prueba viaja en la copia, y el renombre real de la skill (skillRenames de la lista
// blanca) reescribe en la copia todo texto que la nombre. Por eso sus casos usan nombres inventados: si uno nombra la
// skill real, la copia le cambia los datos y la prueba falla afuera y no adentro.
test('PublicCopyTest_DoesNotNameTheRealRenamedSkill', () => {
  const fuente = require('fs').readFileSync(__filename, 'utf8');
  for (const real of ['bmad-' + 'create-story', 'tycon-' + 'create-story']) assert.ok(!fuente.includes(real), `la prueba no nombra ${real}`);
});
