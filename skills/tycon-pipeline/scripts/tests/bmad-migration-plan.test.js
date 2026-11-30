'use strict';

/**
 * bmad-migration-plan.test.js — el portón de escrituras niega el plan de la migración de BMAD 6 a 7
 * (`migration-v6-v7/migration-v6-v7.md`) en un repo con historias nuestras (on-bmad-migration-plan.js).
 *
 * La migración de la 7 escribe ese plan antes de mover nada y pide que la persona lo apruebe: sin el plan no avanza.
 * En un repo sin historias nuestras, pasa. Repos de juguete en una carpeta temporal; nunca la HOME real.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bmad-migration-plan.test.js
 */
// stable-data: no lee la fecha.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.resolve(__dirname, '..');
const LEAF = path.join(SCRIPTS, 'on-bmad-migration-plan.js');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bmad-plan-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let serial = 0;

function repo({ nuestro }) {
  const r = path.join(tmp, `r${++serial}`);
  fs.mkdirSync(path.join(r, '.git'), { recursive: true });
  if (nuestro) fs.mkdirSync(path.join(r, '.tycon'));
  return r;
}
const evento = (tool, file, cwd) => ({ tool_name: tool, tool_input: { file_path: file, content: '# plan' }, cwd, session_id: 's' });
const PLAN = path.join('migration-v6-v7', 'migration-v6-v7.md');

test('T1 Plan_EnRepoNuestro_ConWriteOEdit_Frena', () => {
  // 🔴 rojo si: la hoja no existe o deja pasar el plan
  const { handle } = require(LEAF);
  const r = repo({ nuestro: true });
  for (const tool of ['Write', 'Edit']) {
    const out = handle(evento(tool, path.join(r, PLAN), r));
    assert.ok(out && out.block, `${tool}: ${JSON.stringify(out)}`);
    assert.match(out.block, /migraci[oó]n/i);
  }
});

test('T2 Plan_ConRutaRelativaDesdeLaCarpetaDelRepo_Frena', () => {
  const { handle } = require(LEAF);
  const r = repo({ nuestro: true });
  assert.ok(handle(evento('Write', PLAN, r)), 'relativa a la carpeta de la sesión');
});

test('T3 Plan_EnRepoAjeno_Pasa', () => {
  const { handle } = require(LEAF);
  const r = repo({ nuestro: false });
  assert.strictEqual(handle(evento('Write', path.join(r, PLAN), r)), null);
});

test('T4 OtrosArchivosParecidos_Pasan', () => {
  const { handle } = require(LEAF);
  const r = repo({ nuestro: true });
  for (const f of ['docs/migration-v6-v7.md', 'migration-v6-v7/notas.md', 'specs/migration-v6-v7/otro.md']) {
    assert.strictEqual(handle(evento('Write', path.join(r, f), r)), null, f);
  }
});

test('T5 Plan_ConMayusculasOBarrasInvertidas_Frena', () => {
  const { handle } = require(LEAF);
  const r = repo({ nuestro: true });
  assert.ok(handle(evento('Write', path.join(r, 'Migration-V6-V7', 'MIGRATION-v6-v7.md'), r)), 'mayúsculas');
  assert.ok(handle(evento('Write', `${r}\\migration-v6-v7\\migration-v6-v7.md`, r)), 'barras invertidas');
});

test('T6 SinArchivo_Pasa', () => {
  const { handle } = require(LEAF);
  assert.strictEqual(handle({ tool_name: 'Write', tool_input: {}, cwd: tmp }), null);
});

test('T7 ElDespachador_CorreLaHojaAntesDeEditar_EnCualquierPaso_YFrenaSiFalla', () => {
  // 🔴 rojo si: la hoja no está en la cadena de antes de editar
  const { CHAINS } = require(path.join(SCRIPTS, 'dispatch.js'));
  const e = CHAINS['pre-edit'].find((x) => x.name === 'on-bmad-migration-plan');
  assert.ok(e, 'falta en la cadena pre-edit');
  assert.strictEqual(e.path, LEAF);
  assert.deepStrictEqual(e.steps, ['all']);
  assert.strictEqual(e.effect, 'blocks');
  assert.strictEqual(e.failMode, 'closed');
});
