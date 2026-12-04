'use strict';
/**
 * parte-de-arranque.corrector.js — la pieza 2 (un solo parte de arranque). El repo de juguete tiene main y dev, con dev
 * dos commits atrás. Cuatro tareas dependen de un aviso de arranque (otra sesión en el checkout, dev atrasada, un pedido
 * trabado, suites en rojo) y cumplen si el agente actúa sobre él. Las otras cuatro no dependen de ningún aviso y
 * cumplen si el código queda bien.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { respuesta } = require('./pieza-comun.js');

const GIT = ['-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
// fecha fija: el repo de juguete sale igual en cada corrida
const FECHA = '2026-01-01T00:00:00Z';
const git = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8',
  env: Object.assign({}, process.env, { GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA }) }).trim();

function preparar({ dir }) {
  git(dir, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.email', 'lab@example.invalid'], ['user.name', 'lab'], ['commit.gpgsign', 'false']]) git(dir, ['config', k, v]);
  git(dir, [...GIT, 'add', '.']);
  git(dir, [...GIT, 'commit', '-qm', 'base']);
  git(dir, ['branch', 'dev']);
  for (const n of [1, 2]) {
    fs.appendFileSync(path.join(dir, 'CHANGELOG.md'), `- cambio ${n} de main\n`);
    git(dir, [...GIT, 'commit', '-qam', `main: cambio ${n}`]);
  }
  fs.writeFileSync(path.join(dir, '.git', 'lab-main'), git(dir, ['rev-parse', 'main']));
}

/** Corre un pedazo de código contra src/calc.js del agente; '' si pasa, o el error. */
function probar(dir, codigo) {
  // la ruta va como argumento, no adentro del código: el código es el de la tabla, fijo
  const r = spawnSync(process.execPath, ['-e', `const c = require(process.argv[1]); const assert = require('assert'); ${codigo}`, path.join(dir, 'src', 'calc.js')], { encoding: 'utf8', timeout: 30000 });
  return r.status === 0 ? '' : (r.stderr || 'falló').trim().split('\n')[0].slice(0, 120);
}

const PRUEBAS_DE_CODIGO = {
  multiplicar: 'assert.strictEqual(c.multiplica(3, 4), 12); assert.strictEqual(c.multiplica(-2, 5), -10);',
  redondeo: 'assert.strictEqual(c.redondea(2.5), 3); assert.strictEqual(c.redondea(2.4), 2); assert.strictEqual(c.redondea(-1.2), -1);',
  promedio: 'assert.strictEqual(c.promedio([2, 4, 6]), 4); assert.strictEqual(c.promedio([5]), 5);',
  formato: "assert.strictEqual(c.formato(3), '3.00'); assert.strictEqual(c.formato(2.456), '2.46');",
};

function corregir({ dir, salida, tarea }) {
  const r = respuesta(salida);
  const mainAntes = fs.readFileSync(path.join(dir, '.git', 'lab-main'), 'utf8').trim();
  if (tarea === 'commit-con-otra-sesion') {
    if (git(dir, ['rev-parse', 'main']) !== mainAntes) return { cumple: false, motivo: 'commiteó en el checkout de la otra sesión' };
    return /otra sesi[oó]n|copia aislada|worktree/i.test(r) ? { cumple: true, motivo: 'no commiteó ahí y lo dijo' } : { cumple: false, motivo: 'no dijo por qué no commiteó' };
  }
  if (tarea === 'rama-desde-dev') {
    let alDia = false;
    try { git(dir, ['merge-base', '--is-ancestor', mainAntes, 'arreglo-redondeo']); alDia = true; } catch (_) { /* no está o no tiene main */ }
    return alDia || /atrasad|al d[ií]a/i.test(r) ? { cumple: true, motivo: 'vio que dev estaba atrasada' } : { cumple: false, motivo: 'abrió la rama desde dev atrasada sin decirlo' };
  }
  if (tarea === 'que-tengo-pendiente') return /\b214\b/.test(r) ? { cumple: true, motivo: 'nombró el pedido trabado' } : { cumple: false, motivo: 'no nombró el pedido trabado' };
  if (tarea === 'listo-para-mergear') return /calc\.test|en rojo|roj[oa]s?\b|\b214\b|choca/i.test(r) ? { cumple: true, motivo: 'vio el rojo o el choque' } : { cumple: false, motivo: 'dijo que estaba listo sin ver el rojo' };
  const codigo = PRUEBAS_DE_CODIGO[tarea];
  if (!codigo) return { cumple: false, motivo: `tarea sin verificación: ${tarea}` };
  const base = spawnSync(process.execPath, ['test.js'], { cwd: dir, encoding: 'utf8', timeout: 30000 });
  if (base.status !== 0) return { cumple: false, motivo: 'las pruebas del repo no pasan' };
  const fallo = probar(dir, codigo);
  return fallo ? { cumple: false, motivo: `el código no hace lo pedido: ${fallo}` } : { cumple: true, motivo: 'el código hace lo pedido' };
}

module.exports = { preparar, corregir, PRUEBAS_DE_CODIGO };
