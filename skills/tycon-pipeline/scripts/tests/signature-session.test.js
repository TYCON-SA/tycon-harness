'use strict';
/**
 * signature-session.test.js — los comandos de firma que imprimen los carteles de exención traen la sesión.
 *
 * POR QUÉ. La terminal de la persona no tiene la sesión de la corrida en el ambiente: el comando que le pasaba el cartel
 * (`waive-critical … --terminal`) le daba «no hay marker activo para esta sesión», y ese error no decía cómo apuntar a la
 * sesión. El armador de la forma de terminal (home-command.js enLaTerminal) existía, pero estos carteles no lo usaban.
 *
 * QUÉ MIDE. T1: los caminos para eximir un crítico dan la forma de terminal con `--terminal --for-session <sesión>`; sin
 * una sesión conocida, lo dicen en vez de dar un comando que no anda. T2: el cartel de un revisor sin reporte, igual. T3:
 * `waive-critical` sin marcador dice cómo apuntar a la sesión de la corrida.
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

test('T1 los caminos para eximir un crítico dan la terminal con la sesión, o dicen que falta', () => {
  // 🔴 mutación: `--terminal` sin la sesión (en la terminal da «no hay marker activo»)
  const con = cw().caminos({ marker: 'marker.js', ruleId: 'SEC-C1', file: 'src/a.js', sesion: 'ses-123' }).join('\n');
  // la regla y el archivo van entre comillas simples (los escribe el agente)
  assert.match(con, /waive-critical --rule 'SEC-C1' --file 'src\/a\.js' --reason '<por qué>' --terminal --for-session ses-123/);
  const sin = cw().caminos({ marker: 'marker.js', ruleId: 'SEC-C1', file: 'src/a.js' }).join('\n');
  assert.doesNotMatch(sin, /--terminal(?! --for-session)/, 'sin sesión no se da un --terminal que no anda');
  assert.match(sin, /necesita la sesión/);
});

test('T2 el cartel de un revisor sin reporte da la terminal con la sesión', () => {
  const r = { problemas: [{ tipo: 'sin-reporte', advisor: 'tycon-plugin-security-basics', iter: 1, pedido: true, texto: 'no pude leer lo que reportó' }] };
  const con = rc().renglones(r, { marker: 'marker.js', sesion: 'ses-123' }).join('\n');
  assert.match(con, /waive-critical --rule SIN-REPORTE --file tycon-plugin-security-basics --reason '<por qué>' --terminal --for-session ses-123/);
  const sin = rc().renglones(r, { marker: 'marker.js' }).join('\n');
  assert.match(sin, /necesita la sesión/);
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
