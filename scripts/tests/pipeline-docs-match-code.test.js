'use strict';
// pipeline-docs-match-code.test.js — las guías del pipeline dicen lo que el código hace.
//
// Lo que no se puede perder:
//   · el SKILL.md del pipeline y la guía de pruebas dicen que el chequeo de mutantes frena con cualquier receta, y el
//     SKILL.md las nombra;
//   · la plantilla de historia nace en borrador, y el freno de historia nueva la deja nacer en ese estado.
//
// Cubre sólo esas clases de afirmación: una frase nueva en otra guía sigue sin control.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const LIB = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { computeStorySkillGate } = require(path.join(LIB, 'story-skill-gate.js'));

/** El párrafo de una viñeta o sección: desde la línea que matchea `inicio` hasta antes de la que matchea `fin`. */
function tramo(texto, inicio, fin) {
  const lineas = texto.split('\n');
  const i = lineas.findIndex((l) => inicio.test(l));
  assert.ok(i >= 0, `no encontré ${inicio}`);
  let j = lineas.findIndex((l, k) => k > i && fin.test(l));
  if (j < 0) j = lineas.length;
  return lineas.slice(i, j).join('\n');
}

/** Que frena cuando ningún mutante murió, con cualquier receta, en la misma frase; y que ninguna receta «avisa hasta» un día. */
function frenaConCualquiera(texto, donde) {
  const plano = texto.replace(/\s+/g, ' ');
  assert.match(plano, /frena[^.;]*ningún mutante murió[^.;]*con cualquier receta/i, `${donde}: no dice que frena con cualquier receta`);
  assert.doesNotMatch(plano, /avisa[^.;]*hasta( el)? \d{4}-/, `${donde}: una receta que avisa hasta una fecha`);
}

const SOLO_NODE_TEST = /s[oó]lo\s+`?node --test/i;
const RECETAS = [/Jest/, /Vitest/, /\.NET/, /pytest/, /`node --test`/, /`?scoped`?/];

test('SkillMutantes_NombraLasRecetasYFrenaConTodas (T1) @story-8.261 @ac-1 @ac-4', () => {
  const skill = leer('skills/tycon-pipeline/SKILL.md');
  const v = tramo(skill, /^- \*\*I\.ii — mutantes\*\*/, /^- \*\*/);
  for (const r of RECETAS) assert.match(v, r, `la viñeta de mutantes no nombra ${r}`);
  frenaConCualquiera(v, 'la viñeta de mutantes');
  assert.match(v, /sobrevivientes/i);
  assert.doesNotMatch(skill, SOLO_NODE_TEST);
});

test('GuiaDePruebas_FrenaConTodas (T2) @story-8.261 @ac-2 @ac-4', () => {
  const guia = leer('guides/test-execution-discipline.md');
  const s = tramo(guia, /^## El chequeo de mutantes/, /^## /);
  frenaConCualquiera(s, 'la sección del chequeo de mutantes');
  assert.doesNotMatch(guia, SOLO_NODE_TEST);
});

/** El valor de `status:` del frontmatter de la plantilla. */
function estadoDeLaPlantilla(texto) {
  const fm = texto.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(fm, 'la plantilla no tiene frontmatter');
  const m = fm[1].match(/^status:\s*(\S+)/m);
  assert.ok(m, 'el frontmatter de la plantilla no tiene status:');
  return m[1];
}

test('Plantilla_NaceEnBorrador (T3) @story-8.261 @ac-3 @ac-4', () => {
  const t = leer('skills/tycon-create-story/template.md');
  assert.strictEqual(estadoDeLaPlantilla(t), 'draft');
  assert.match(t, /^Status: draft$/m);
  assert.doesNotMatch(t, /^Status: ready-for-dev$/m);
  const comentario = (t.match(/<!--[\s\S]*?-->/) || [''])[0];
  assert.match(comentario, /ready-for-dev/);
  assert.match(comentario, /paso 6/);
});

test('Plantilla_ElFrenoLaDejaNacer (T4) @story-8.261 @ac-4', () => {
  const estado = estadoDeLaPlantilla(leer('skills/tycon-create-story/template.md'));
  const r = computeStorySkillGate({
    filePath: '/repo/specs/story-1.1-nueva.md', existsOnDisk: false, status: estado, isStoryCandidate: true,
    isHarness: false, repoUnderHarness: true, idIsWork: true,
  });
  assert.strictEqual(r.action, 'pass');
  assert.strictEqual(r.kind, 'new-draft');
});

// Caso (T-859, R-14 de un cliente): el SKILL y step-07 decían que la foto de la vuelta «la toma el arnés sola al lanzar el último
// revisor». Lo que se compara es el sello del lanzamiento de la vuelta (pipeline.js smart-reloop o advisors,
// frozen-tree.js sealAndFreeze), y la foto del aviso lo copia con su hora recortada a la del sello. Con el texto viejo, un
// cambio hecho con la vuelta en curso parecía revisado, y el arreglo tentador era mover la foto (el defecto de T-788).
// 🔴 Falla con: un párrafo que atribuye la foto al último revisor sin nombrar el sello, o una guía que no nombra el sello
// de `smart-reloop`.
test('FotoDeLaVuelta_EsElSelloDelLanzamiento (T-859)', () => {
  for (const rel of ['skills/tycon-pipeline/SKILL.md', 'skills/tycon-pipeline/steps/step-07-reviewers.md']) {
    const t = leer(rel);
    const parrafos = t.split(/\n\s*\n|\n(?=\s*- \*\*)/);
    for (const p of parrafos) {
      const sinSello = /foto/i.test(p) && /(se toma|la toma|toma sola|toma SOLA)[^.]*al lanzar el último revisor/i.test(p) && !/sello/i.test(p);
      assert.ok(!sinSello, `${rel}: atribuye la foto al último revisor sin el sello:\n${p.slice(0, 300)}`);
    }
    assert.match(t, /sello del lanzamiento de la vuelta[^\n]{0,40}smart-reloop/, `${rel}: nombra el sello de smart-reloop`);
  }
  // el detalle vive en step-07 (el SKILL tiene un tope de tamaño y remite ahí): lo editado después va a la vuelta siguiente
  assert.match(leer('skills/tycon-pipeline/steps/step-07-reviewers.md'), /después de lanzar la vuelta[^.]*(siguiente|ESTE delta)/);
  assert.match(leer('skills/tycon-pipeline/SKILL.md'), /\*\*Foto\*\*: el sello del lanzamiento de la vuelta[^\n]*«Revisores»/);
  // el código dice lo mismo: la foto recorta su hora al sello de su vuelta
  assert.match(leer('skills/tycon-pipeline/scripts/lib/marker-steps.js'), /la hora de la foto no pasa de la del sello de su vuelta/);
});
