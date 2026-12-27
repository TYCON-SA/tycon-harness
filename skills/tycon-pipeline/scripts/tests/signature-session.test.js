'use strict';
/**
 * signature-session.test.js — los carteles de exención dan el comando para el cuadro, sin la terminal, y el comando
 * corrido en la terminal sin marcador dice cómo apuntar a la sesión.
 *
 * POR QUÉ. La terminal de la persona no tiene la sesión de la corrida en el ambiente: `waive-critical` corrido ahí da
 * «no hay marker activo para esta sesión», y ese error tiene que decir cómo apuntar a la sesión. Los carteles no le dan
 * la terminal a la persona: la firma va con un click en el cuadro.
 *
 * QUÉ MIDE. T1: los caminos para eximir un crítico no ofrecen la terminal (decisión 285): una vez ofrecida, la persona la
 * sigue usando aunque el click ande; dan el comando y el cuadro. T2: el cartel de un revisor sin reporte, igual. T3:
 * `waive-critical` corrido sin marcador (en la terminal de la persona) dice cómo apuntar a la sesión de la corrida.
 *
 * Correr:   node --test skills/tycon-pipeline/scripts/tests/signature-session.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const cw = () => require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
const rc = () => require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));

test('T1 los caminos para eximir un crítico no ofrecen la terminal, con o sin sesión', () => {
  // 🔴 mutación: volver a sumar el renglón «por la terminal» → la persona recibe el comando de terminal
  for (const sesion of ['ses-123', undefined]) {
    const txt = cw().caminos({ marker: 'marker.js', ruleId: 'SEC-C1', file: 'src/a.js', sesion }).join('\n');
    // la regla y el archivo van entre comillas simples (los escribe el agente)
    assert.match(txt, /waive-critical --rule 'SEC-C1' --file 'src\/a\.js' --reason '<por qué>'/);
    assert.match(txt, /click en el cuadro/);
    assert.doesNotMatch(txt, /terminal/, txt);
  }
});

test('T2 el cartel de un revisor sin reporte no ofrece la terminal', () => {
  const r = { problemas: [{ tipo: 'sin-reporte', advisor: 'tycon-plugin-security-basics', iter: 1, pedido: true, texto: 'no pude leer lo que reportó' }] };
  for (const sesion of ['ses-123', undefined]) {
    const txt = rc().renglones(r, { marker: 'marker.js', sesion }).join('\n');
    assert.match(txt, /waive-critical --rule SIN-REPORTE --file tycon-plugin-security-basics --reason '<por qué>'/);
    assert.doesNotMatch(txt, /terminal/, txt);
  }
});

test('T3 waive-critical sin marcador dice cómo apuntar a la sesión de la corrida', () => {
  // 🔴 mutación: «no hay marker activo para esta sesión» a secas
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'firma-sesion-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_THREAD_ID', 'NODE_TEST_CONTEXT']) delete env[k];
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'waive-critical', '--rule', 'SEC-C1', '--reason', 'prueba'],
    { encoding: 'utf8', env, cwd: home });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no hay marker activo/);
  assert.match(r.stderr, /--terminal --for-session <sesión>/);
});
