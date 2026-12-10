#!/usr/bin/env node
'use strict';
/**
 * advisor-runner-usage.test.js — el examen de revisores con `--help` o con una opción que no entiende muestra el uso y
 * sale sin lanzar nada; y cargado como módulo no corre nada ni termina al proceso que lo carga.
 *
 * Antes ignoraba lo que no conocía y lanzaba el examen (que llama a un modelo y cuesta), y sus pruebas internas corrían
 * al cargar el archivo si la línea de comandos de quien lo cargaba traía su nombre.
 *
 * 🔴 Falla con: `--help` que llega al examen; una opción desconocida, sin su valor o pegada con `=` que no sale 2 con su
 *    nombre; una opción que hoy anda (`--list`, `--pack` sin valor con su mensaje) que el lector rechaza; o un `require`
 *    del corredor que termina al proceso que lo cargó.
 * El examen nunca llega a un modelo: la carpeta de revisores apunta a una que no existe, así que si `main` arranca,
 * frena con «no encuentro la carpeta de los revisores» y la prueba lo ve.
 * Correr: node --test scripts/tests/advisor-runner-usage.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const RUNNER = path.join(RAIZ, 'scripts', 'controls-bench', 'advisor-runner.js');
const LLEGO_AL_EXAMEN = /no encuentro la carpeta de los revisores|los revisores salen de/;

function laboratorio(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'advisor-uso-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_AGENTS_DIR: path.join(home, 'no-existe') };
  delete env.TYCON_SKILLS_DIR;
  const correr = (args) => spawnSync(process.execPath, [RUNNER, ...args], { env, encoding: 'utf8', timeout: 60000 });
  const cargar = (args) => spawnSync(process.execPath, ['-e', `require(${JSON.stringify(RUNNER)}); console.log('vivo'); process.exitCode = 7;`, '--', 'relleno', ...args], { env, encoding: 'utf8', timeout: 60000 });
  return { correr, cargar };
}

test('T1 AdvisorRunner_Ayuda_UsoSinCorrer @story-10.2 @ac-11', (t) => {
  const L = laboratorio(t);
  for (const args of [['--help'], ['-h'], ['--tool', 'both', '--help']]) {
    const r = L.correr(args);
    assert.strictEqual(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /Uso: node advisor-runner\.js/, args.join(' '));
    assert.ok(!LLEGO_AL_EXAMEN.test(r.stdout + r.stderr), `${args.join(' ')} llegó al examen: ${r.stderr}`);
  }
});

test('T2 AdvisorRunner_OpcionDesconocida_Sale2 @story-10.2 @ac-12', (t) => {
  const L = laboratorio(t);
  for (const [args, motivo] of [
    [['--verbosity'], /no conozco la opción --verbosity/],
    [['--runs'], /--runs necesita un valor/],
    [['--jobs', '--list'], /--jobs necesita un valor/],
    [['--tool', 'gpt'], /--tool acepta claude, codex, both, no «gpt»/],
    [['--baseline', 'quizas'], /--baseline acepta write, check/],
    [['--only=x'], /no conozco la opción --only=x|«--only=x» no se lee/],
    [['suelto'], /no esperaba «suelto»/],
    [['--write'], /--write va sólo con --reclassify/],
  ]) {
    const r = L.correr(args);
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, motivo, args.join(' '));
    assert.ok(!LLEGO_AL_EXAMEN.test(r.stdout + r.stderr), `${args.join(' ')} llegó al examen`);
  }
  // lo que hoy anda sigue andando: `--pack` sin valor con su propio mensaje, y `--list` no lo frena el lector
  const p = L.correr(['--list', '--pack']);
  assert.strictEqual(p.status, 2, p.stderr);
  assert.match(p.stderr, /--pack necesita la carpeta/);
  const l = L.correr(['--list', '--tool', 'claude', '--only', 'no-coincide-con-nada']);
  assert.ok(!/no conozco la opción|necesita un valor/.test(l.stderr), l.stderr);
});

test('T3 AdvisorRunner_CargadoComoModulo_NoCorre @story-10.2 @ac-13', (t) => {
  const L = laboratorio(t);
  for (const args of [['--selftest-variance'], ['--pack', 'x', '--selftest-mcp'], ['--reclassify', 'no-existe.json']]) {
    const r = L.cargar(args);
    assert.strictEqual(r.status, 7, `${args.join(' ')}: el require terminó al proceso (${r.status}): ${r.stdout.slice(-300)}${r.stderr.slice(-300)}`);
    assert.match(r.stdout, /vivo/, args.join(' '));
  }
});
