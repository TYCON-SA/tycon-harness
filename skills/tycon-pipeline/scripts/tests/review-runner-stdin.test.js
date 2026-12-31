'use strict';
// review-runner-stdin.test.js — el revisor de la terminal de OpenAI recibe el pedido por la entrada estándar.
//
// Lo que no se puede perder:
//   · el pedido de la revisión del plan pesa 74-81 KB y la línea de comando de Windows topa en unos 32.000 caracteres:
//     un corredor que lo recibe como argumento no se puede lanzar en Windows y la revisión queda sin medir;
//   · el corredor de fábrica `codex` lo recibe por la entrada estándar (`exec … -`): el pedido no va en ningún
//     argumento, y el `-` va al final, después de las banderas;
//   · el corredor de juguete corre en Mac, Linux y Windows (en Windows, por un atajo `.cmd` como el que deja npm), y la
//     prueba nunca lanza el programa de verdad: el PATH de la corrida sólo trae al de juguete y a Node.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const LITE = path.join(SCRIPTS, 'workflow-lite.js');
const RR = require('../lib/review-runner.js');
const WINDOWS = process.platform === 'win32';
// más que el tope de la línea de comando de Windows, como la revisión del plan
const MARCA = 'PLAN-DE-PRUEBA-R206';
const PEDIDO = `${MARCA}\n${'una línea del plan con "comillas", & y %VARIABLE%\n'.repeat(1600)}`;

function carpeta(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/**
 * Un `codex` de juguete en `<lab>/bin`: anota en `<lab>/llamadas.jsonl` los argumentos y lo que leyó de la entrada
 * estándar, y deja la respuesta en el archivo de `-o`. En Windows va por un atajo `.cmd` con el formato de npm.
 */
function codexDeJuguete(lab) {
  const bin = path.join(lab, 'bin');
  const js = path.join(bin, 'toy', 'codex.js');
  fs.mkdirSync(path.dirname(js), { recursive: true });
  fs.writeFileSync(js, `
const fs = require('fs');
const argv = process.argv.slice(2);
let entrada = '';
try { entrada = fs.readFileSync(0, 'utf8'); } catch (_) { entrada = ''; }
fs.appendFileSync(${JSON.stringify(path.join(lab, 'llamadas.jsonl'))}, JSON.stringify({ argv, entrada, porAmbiente: 'TYCON_WFLITE_PROMPT' in process.env }) + '\\n');
const i = argv.indexOf('-o');
if (i >= 0) fs.writeFileSync(argv[i + 1], JSON.stringify({ eco: 'ok' }));
`);
  if (WINDOWS) {
    fs.writeFileSync(path.join(bin, 'codex.cmd'), ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL',
      'CALL :find_dp0', '', 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"',
      '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '', 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\toy\\codex.js" %*', ''].join('\r\n'));
  } else {
    const sh = path.join(bin, 'codex');
    fs.writeFileSync(sh, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)} "$@"\n`);
    fs.chmodSync(sh, 0o755);
  }
  return bin;
}

/** La casa de prueba: HOME temporal, sin barrido ni freno de producción, y un PATH con el de juguete y Node nada más. */
function entorno(lab, bin) {
  const home = path.join(lab, 'home');
  fs.mkdirSync(home);
  const sistema = WINDOWS ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'];
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    TYCON_TEMP_SWEEP: '0',
    TYCON_PRODUCTION_AUTOINSTALL: '0',
    TYCON_GUIDES_DIR: RAIZ,
    PATH: [bin, path.dirname(process.execPath), ...sistema].join(path.delimiter),
  };
  if (WINDOWS) env.PATHEXT = '.COM;.EXE;.BAT;.CMD';
  for (const k of ['Path', 'TYCON_WFLITE_AGENT_CMD', 'TYCON_REVIEW_RUNNER_FILE', 'TYCON_WFLITE_MODEL_MAP']) delete env[k];
  return env;
}

// 🔴 Falla con: el corredor `codex` de fábrica que recibe el pedido como argumento (`"prompt": "arg"`).
test('T1 ReviewRunner_CodexRecibeElPedidoPorLaEntradaEstandar — la línea lleva «-» al final y ningún argumento trae el pedido', () => {
  const codex = RR.loadIntegration({ env: {} }).runners.codex;
  const c = RR.commandFor('codex', codex, { model: 'm-1', schema: { required: ['eco'] }, schemaFile: '/tmp/esquema.json', outFile: '/tmp/salida.txt', prompt: PEDIDO });
  assert.strictEqual(c.input, 'stdin');
  assert.deepStrictEqual(c.args.slice(0, 4), ['exec', '--sandbox', 'workspace-write', '--skip-git-repo-check']);
  assert.strictEqual(c.args[c.args.length - 1], '-', 'el «-» va al final, después de las banderas');
  assert.ok(c.args.includes('-o') && c.args.includes('--output-schema') && c.args.includes('-m'));
  assert.ok(!c.args.some((a) => a.includes(MARCA)), 'el pedido no va en la línea de comando');
  assert.ok(c.args.join(' ').length < 32000, 'la línea entra en Windows');
});

// 🔴 Falla con: el mismo corredor; el de juguete recibe el pedido entero como último argumento y nada por la entrada.
test('T2 WorkflowLite_CodexLeeElPedidoDeLaEntrada — un pedido más largo que la línea de Windows llega entero por la entrada y la revisión contesta', (t) => {
  const lab = carpeta(t, 'rr-stdin-');
  const bin = codexDeJuguete(lab);
  const wf = path.join(lab, 'toy.workflow.js');
  fs.writeFileSync(wf, "const a = await agent(args.pedido, { label: 'a', phase: 'Hunt', schema: { required: ['eco'] } })\nreturn { medido: a !== null, a }\n");
  const argsFile = path.join(lab, 'args.json');
  fs.writeFileSync(argsFile, JSON.stringify({ pedido: PEDIDO }));
  const out = path.join(lab, 'resultado.json');
  const r = spawnSync(process.execPath, [LITE, wf, '--args-file', argsFile, '--out', out, '--runners', 'codex'],
    // como adentro de otra corrida, que deja puesta la suya
    { cwd: lab, env: { ...entorno(lab, bin), TYCON_WFLITE_PROMPT: 'el pedido de la corrida de afuera' }, encoding: 'utf8', timeout: 60000 });
  let llamadas = [];
  try { llamadas = fs.readFileSync(path.join(lab, 'llamadas.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch (_) { llamadas = []; }
  assert.ok(llamadas.length >= 1, `el codex de juguete no se lanzó: ${r.stderr}`);
  const { argv, entrada, porAmbiente } = llamadas[0];
  // Windows topa cada variable de ambiente en unos 32.000 caracteres: el mismo pedido repetido ahí no se podría lanzar
  assert.strictEqual(porAmbiente, false, 'el que lo lee de la entrada no lo recibe además por una variable');
  assert.strictEqual(argv[0], 'exec');
  assert.strictEqual(argv[argv.length - 1], '-', `los argumentos: ${JSON.stringify(argv).slice(0, 300)}`);
  assert.ok(!argv.some((a) => a.includes(MARCA)), 'el pedido no llegó como argumento');
  assert.ok(entrada.includes(PEDIDO), 'el pedido llegó entero por la entrada estándar');
  assert.strictEqual(r.status, 0, r.stderr);
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepStrictEqual(res.a, { eco: 'ok' });
  assert.strictEqual(res.corredor.usado.a, 'codex');
});
