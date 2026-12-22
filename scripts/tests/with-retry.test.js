#!/usr/bin/env node
'use strict';
// with-retry.test.js — el ayudante único de reintento de la CI (scripts/ci/with-retry.js) repite el comando que falla,
// dice cada intento y sale con el código del último; mal llamado, sale 2 sin correr nada.
//
// Corre el guion de verdad, con un comando de juguete (`node -e`) que cuenta sus intentos en un archivo de una carpeta
// propia (mkdtemp), que se borra al final. Sin red, sin pausas (--pause 0) y sin medir el reloj.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'ci', 'with-retry.js');

/** Una carpeta propia para la prueba, que se borra al terminar. */
function carpeta(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'with-retry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Un comando de juguete que suma uno al contador y sale 0 recién en el intento `andaEn` (0 = nunca, sale `codigo`). */
function contador(dir, andaEn, codigo = 1) {
  const archivo = path.join(dir, 'intentos');
  const js = `const fs=require('fs');const f=${JSON.stringify(archivo)};` +
    `const n=(fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0)+1;fs.writeFileSync(f,String(n));` +
    `process.exit(${andaEn} && n>=${andaEn}?0:${codigo});`;
  return { archivo, argv: [process.execPath, '-e', js] };
}

function correr(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 60000 });
}

const intentosDichos = (stderr) => (stderr.match(/^with-retry: intento \d+ de \d+:/gm) || []).length;

test('T25 WithRetry_ReintentaYPropaga @story-10.33 @ac-23', async (t) => {
  await t.test('un comando que falla dos veces y anda a la tercera: sale 0 con tres intentos dichos', (t) => {
    const dir = carpeta(t);
    const c = contador(dir, 3);
    const r = correr(['--tries', '3', '--pause', '0', '--', ...c.argv]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(c.archivo, 'utf8'), '3');
    assert.strictEqual(intentosDichos(r.stderr), 3, r.stderr);
  });

  await t.test('un comando que falla siempre: sale con el código del último después de n intentos', (t) => {
    const dir = carpeta(t);
    const c = contador(dir, 0, 3);
    const r = correr(['--tries', '2', '--pause', '0', '--', ...c.argv]);
    assert.strictEqual(r.status, 3, r.stderr);
    assert.strictEqual(fs.readFileSync(c.archivo, 'utf8'), '2');
    assert.strictEqual(intentosDichos(r.stderr), 2, r.stderr);
    assert.match(r.stderr, /falló en los 2 intentos/);
  });

  await t.test('--tries 0 y la falta de `--` salen 2 sin correr nada', (t) => {
    const dir = carpeta(t);
    for (const [nombre, args] of [
      ['--tries 0', (c) => ['--tries', '0', '--pause', '0', '--', ...c.argv]],
      ['sin --', (c) => ['--tries', '3', '--pause', '0', ...c.argv]],
      ['sin comando', () => ['--tries', '3', '--']],
      ['sin --tries', (c) => ['--pause', '0', '--', ...c.argv]],
      ['una opción que no conoce', (c) => ['--tries', '3', '--quiet', '--', ...c.argv]],
      ['--tries que no es un número', (c) => ['--tries', 'abc', '--pause', '0', '--', ...c.argv]],
      ['--pause sin valor', (c) => ['--tries', '3', '--pause', '--', ...c.argv]],
    ]) {
      const c = contador(dir, 1);
      const r = correr(args(c));
      assert.strictEqual(r.status, 2, `${nombre}: ${r.stderr}`);
      assert.ok(!fs.existsSync(c.archivo), `${nombre}: corrió el comando`);
      assert.match(r.stderr, /^uso: node scripts\/ci\/with-retry\.js/m, nombre);
    }
  });

  await t.test('un comando que no existe sale 127, lo dice y no se reintenta', () => {
    const r = correr(['--tries', '3', '--pause', '0', '--', 'comando-que-no-existe-de-prueba']);
    assert.strictEqual(r.status, 127, r.stderr);
    // en Windows lo dice con la causa más común allá: un npm, un npx o un .cmd que no se lanzan sin `cmd /c`
    assert.match(r.stderr, process.platform === 'win32'
      ? /no pude lanzar «comando-que-no-existe-de-prueba»: en Windows, npm, npx y los \.cmd o \.bat van con `cmd \/c`/
      : /no encontré «comando-que-no-existe-de-prueba»/);
    assert.strictEqual(intentosDichos(r.stderr), 1, r.stderr);
  });

  await t.test('un comando que no se puede lanzar (sin permiso) sale 126, dice la causa y no se reintenta', (t) => {
    if (process.platform === 'win32') return t.skip('el permiso de ejecución no existe en Windows');
    const dir = carpeta(t);
    const sinPermiso = path.join(dir, 'sin-permiso');
    fs.writeFileSync(sinPermiso, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
    const r = correr(['--tries', '3', '--pause', '0', '--', sinPermiso]);
    assert.strictEqual(r.status, 126, r.stderr);
    assert.match(r.stderr, /no pude lanzar «[^»]*sin-permiso»: EACCES/);
    assert.strictEqual(intentosDichos(r.stderr), 1, r.stderr);
  });

  await t.test('un comando cortado por una señal sale 128 + la señal y lo dice', () => {
    const { run } = require(SCRIPT);
    const dichos = [];
    const code = run({ tries: 2, pause: 0, cmd: 'x', args: [] },
      { spawn: () => ({ status: null, signal: 'SIGKILL' }), sleep: () => {}, err: (t) => dichos.push(t) });
    assert.strictEqual(code, 128 + os.constants.signals.SIGKILL);
    assert.ok(dichos.some((d) => /lo cortó la señal SIGKILL/.test(d)), dichos.join('\n'));
  });

  await t.test('un comando colgado pasa el tope, cuenta como intento fallido (124) y se reintenta', (t) => {
    const dir = carpeta(t);
    const archivo = path.join(dir, 'intentos');
    const js = `const fs=require('fs');const f=${JSON.stringify(archivo)};` +
      `const n=(fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0)+1;fs.writeFileSync(f,String(n));` +
      'if(n<2)setInterval(()=>{},1000);';
    const r = correr(['--tries', '2', '--pause', '0', '--timeout', '1', '--', process.execPath, '-e', js]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(archivo, 'utf8'), '2');
    assert.match(r.stderr, /el intento 1 pasó el tope de 1 s sin terminar/);
    const siempre = correr(['--tries', '1', '--pause', '0', '--timeout', '1', '--', process.execPath, '-e', 'setInterval(()=>{},1000)']);
    assert.strictEqual(siempre.status, 124, siempre.stderr);
    assert.strictEqual(correr(['--tries', '1', '--timeout', '0', '--', 'true']).status, 2);
  });

  await t.test('en Windows, un .cmd que no se puede lanzar lo dice (cmd /c)', () => {
    const { whyFailed } = require(SCRIPT);
    for (const code of ['ENOENT', 'EINVAL']) {
      assert.match(whyFailed({ error: { code } }, 'npm', 1, 600, 'win32'), /npm, npx y los \.cmd o \.bat van con `cmd \/c`/);
    }
    assert.match(whyFailed({ error: { code: 'ENOENT' } }, 'npm', 127, 600, 'linux'), /no encontré «npm»/);
  });

  await t.test('la pausa entre intentos es la pedida y no hay pausa después del último', () => {
    const { run } = require(SCRIPT);
    const pausas = [];
    const code = run({ tries: 3, pause: 20, cmd: 'x', args: [] },
      { spawn: () => ({ status: 7 }), sleep: (s) => pausas.push(s), err: () => {} });
    assert.strictEqual(code, 7);
    assert.deepStrictEqual(pausas, [20, 20]);
  });
});
