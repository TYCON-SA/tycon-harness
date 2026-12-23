#!/usr/bin/env node
'use strict';
// safety-guard-processes.test.js — los programas que lanza el freno de seguridad en una llamada común (A362).
//
// El freno corre antes de cada comando de cada sesión, y cada proceso que lanza cuesta: 1-3 ms en una máquina quieta,
// 4-10 veces más en una cargada, y con muchos procesos una llamada se acerca al segundo. La prueba pone delante
// del PATH envoltorios que anotan cada ejecución de los programas que el freno puede lanzar y después corren el real.
// Mira lo que se puede contar sin depender de la máquina: qué programas corrieron y cuántas veces. Lo que decide el
// freno lo cuidan sus casos del banco (scripts/controls-bench/cases/hooks/01-frenos-duros.json y los demás).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUARD = path.join(__dirname, '..', 'hooks', 'safety-guard-pre.sh');
// el usuario de verdad: el freno busca los pedidos de la ventana en su casa, y con un usuario que no existe los consulta
// siempre (con un node). Sólo mira si hay archivos; no escribe en ella
const USER = os.userInfo().username;
const PROGRAMAS = ['cat', 'dirname', 'rm', 'mkdir', 'tr', 'jq', 'node', 'ps', 'grep', 'sed', 'awk', 'head', 'id'];

/** Una casa de prueba y una carpeta de envoltorios que anotan cada programa en un registro y corren el real. */
function lab(t, { conJq = true } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-procesos-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const bin = path.join(raiz, 'bin');
  const registro = path.join(raiz, 'programas.log');
  fs.mkdirSync(casa); fs.mkdirSync(bin);
  for (const p of PROGRAMAS) {
    const real = spawnSync('bash', ['-c', `command -v ${p}`], { encoding: 'utf8' }).stdout.trim();
    if (!real || (p === 'jq' && !conJq)) continue;
    fs.writeFileSync(path.join(bin, p), `#!/bin/sh\necho ${p} >> "${registro}"\nexec "${real}" "$@"\n`);
    fs.chmodSync(path.join(bin, p), 0o755);
  }
  // sin jq: cada carpeta del PATH que trae jq se cambia por una copia de enlaces sin él. Sacar la carpeta entera no
  // sirve: en Linux jq vive en /usr/bin, junto con bash y lo básico. En Windows se llama jq.exe, y bash lo encuentra
  // igual como `jq`: se saca con cualquiera de los dos nombres
  const esJq = (e) => e === 'jq' || e.toLowerCase() === 'jq.exe';
  const sinJq = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d, i) => {
    let entradas;
    try { entradas = fs.readdirSync(d); } catch { return d; }
    if (!entradas.some(esJq)) return d;
    const espejo = path.join(raiz, `sin-jq-${i}`);
    fs.mkdirSync(espejo);
    for (const e of entradas) if (!esJq(e)) { try { fs.symlinkSync(path.join(d, e), path.join(espejo, e)); } catch { /* una entrada que no se enlaza no hace falta */ } }
    return espejo;
  });
  // si quedó un jq a mano, la prueba no mide lo que dice: se dice, en vez de dar por bueno un node que no se pidió
  if (!conJq) {
    const queda = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8', env: { ...process.env, PATH: sinJq.join(path.delimiter) } }).stdout.trim();
    assert.strictEqual(queda, '', `el PATH sin jq todavía trae ${queda}`);
  }
  const PATH = [bin, ...(conJq ? (process.env.PATH || '').split(path.delimiter) : sinJq)].join(path.delimiter);
  return { casa, registro, PATH };
}

/** Una llamada al freno con la entrada de la herramienta; devuelve la salida y cuántas veces corrió cada programa. */
function llamar({ casa, registro, PATH }, herramienta, command) {
  fs.rmSync(registro, { force: true });
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'sg-procesos', tool_name: herramienta, cwd: casa, tool_input: { command } });
  const r = spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: { PATH, HOME: casa, USERPROFILE: casa, USER } });
  const veces = {};
  for (const p of (fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8') : '').split('\n').filter(Boolean)) veces[p] = (veces[p] || 0) + 1;
  return { code: r.status, err: String(r.stderr), veces };
}

const COMUNES = [['Bash', 'ls -la'], ['Bash', 'npm test -- foo'], ['PowerShell', 'Get-ChildItem; Remove-Item -Recurse -Force build']];

// 🔴 Falla con: la entrada leída de a un campo (un jq por campo) y los dirname, cat, rm, mkdir y tr de cada llamada.
test('T1 SafetyGuard_CommonCall_OneJqAndNoHelperPrograms @fila-A362 — una llamada común lee la entrada con un solo jq y no lanza dirname, cat, rm, mkdir ni tr', (t) => {
  const L = lab(t);
  for (const [h, c] of COMUNES) {
    const r = llamar(L, h, c);
    assert.equal(r.code, 0, `${c}: ${r.err}`);
    assert.equal(r.veces.jq || 0, 1, `${c}: un solo jq para toda la entrada (${JSON.stringify(r.veces)})`);
    for (const p of ['dirname', 'cat', 'rm', 'mkdir', 'tr', 'node']) assert.equal(r.veces[p] || 0, 0, `${c}: ${p} (${JSON.stringify(r.veces)})`);
  }
});

// 🔴 Falla con: sin jq, un node por campo (cada uno cuesta 30-200 ms).
test('T2 SafetyGuard_CommonCallWithoutJq_OneNode @fila-A362 — sin jq, la entrada se lee con un solo node', (t) => {
  const L = lab(t, { conJq: false });
  for (const [h, c] of COMUNES) {
    const r = llamar(L, h, c);
    assert.equal(r.code, 0, `${c}: ${r.err}`);
    assert.equal(r.veces.node || 0, 1, `${c}: un solo node (${JSON.stringify(r.veces)})`);
  }
});

// de guardia: lo que el freno frena sigue frenado, con la lectura nueva
test('T3 SafetyGuard_StillBlocks @fila-A362 — lo que frena sigue frenado, con jq y sin jq', (t) => {
  for (const conJq of [true, false]) {
    const L = lab(t, { conJq });
    const r = llamar(L, 'Bash', 'rm -rf /');
    assert.equal(r.code, 2, `rm -rf / (jq: ${conJq}): ${r.err}`);
    const p = llamar(L, 'PowerShell', 'Remove-Item -Recurse -Force C:\\');
    assert.equal(p.code, 2, `Remove-Item C:\\ (jq: ${conJq}): ${p.err}`);
  }
});

// de guardia: la entrada que no se puede leer sigue frenando, y los campos raros se leen como antes
test('T4 SafetyGuard_OddInput_SameAsBefore @fila-A362 — entrada vacía, rota o con campos raros: lo mismo que antes', (t) => {
  const L = lab(t);
  const crudo = (input) => spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: { PATH: L.PATH, HOME: L.casa, USERPROFILE: L.casa, USER } });
  assert.equal(crudo('').status, 2, 'vacía: frena');
  assert.equal(crudo('{"tool_input":').status, 2, 'rota: frena');
  assert.equal(crudo('{"a":1}{"b":2}').status, 2, 'dos documentos: frena');
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', tool_input: 'rm -rf /' })).status, 2, 'tool_input que no es un objeto: frena (no se puede leer el comando)');
  // un comando que no es texto se lee como su JSON, igual que antes: el rm de adentro sigue a la vista
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: ['rm', '-rf', '/'] } })).status, 0, 'un comando que no es texto: lo mismo que antes');
  // saltos de línea al final y un NUL escapado: se leen como antes (los saltos del final se van; el NUL, también)
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: 'rm -rf /\n\n' } })).status, 2, 'rm -rf / con saltos al final: frena');
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: 'rm -rf \u0000/' } })).status, 2, 'rm -rf con un NUL escapado en el medio: frena');
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: '' } })).status, 0, 'comando vacío: pasa callado');
});
