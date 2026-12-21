#!/usr/bin/env node
/**
 * portable-suites-path.test.js — el corredor de las portables arma su PATH sin las cinco herramientas sin lanzar un
 * proceso por archivo (T-1770).
 *
 * Lo que no se puede perder: el PATH armado tiene un enlace a cada programa del PATH de verdad, menos az, engram,
 * codegraph, codex y claude; cuando un nombre se repite gana la carpeta que va primero, como en el shell. Y armarlo
 * no cuesta un `ln` por archivo: en la MacBook eran unos 2.000 procesos por arranque, y con la máquina cargada el
 * corredor tardaba más de un minuto antes de correr la primera suite.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * stable-data: una raíz de juguete en la carpeta temporal con la copia del corredor, una suite que anota lo que ve, y
 * un `ln` falso delante en el PATH que anota cada llamada y llama al de verdad. No lee fechas.
 */
// casa-de-prueba: el corredor de las portables arma la casa vacía de cada suite; la HOME de afuera es una carpeta vacía
// de la raíz de juguete, como en las demás pruebas del corredor.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PORTABLES = path.join(ROOT, 'scripts', 'tests', 'portable-suites.test.sh');
const EN_WINDOWS = process.platform === 'win32' && 'en Windows el PATH no se arma con enlaces';

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const programa = (f, cuerpo) => { fs.writeFileSync(f, `#!/bin/sh\n${cuerpo}\n`); fs.chmodSync(f, 0o755); };

function juguete() {
  const root = tmp('portable-suites-path-');
  fs.mkdirSync(path.join(root, 'scripts', 'tests'), { recursive: true });
  fs.copyFileSync(PORTABLES, path.join(root, 'scripts', 'tests', 'portable-suites.test.sh'));
  fs.mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
  for (const f of ['lab-home.js']) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', f), path.join(root, 'scripts', 'lib', f));
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/mira.test.sh', requiere: [] },
  ], semanales: [] }));
  const vio = path.join(root, 'vio.txt');
  // la suite anota adónde lleva cada nombre en su PATH
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'mira.test.sh'), [
    `for n in repetido solo-segunda az claude; do`,
    `  p="$(command -v "$n" 2>/dev/null)" && echo "$n $(readlink "$p")" >> ${JSON.stringify(vio)} || echo "$n -" >> ${JSON.stringify(vio)}`,
    'done',
    'echo ok',
  ].join('\n'));
  // dos carpetas delante del PATH de verdad: la primera trae el `ln` que cuenta
  const primera = path.join(root, 'bin1');
  const segunda = path.join(root, 'bin2');
  fs.mkdirSync(primera); fs.mkdirSync(segunda);
  const llamadas = path.join(root, 'ln-llamadas.txt');
  const lnReal = ['/bin/ln', '/usr/bin/ln'].find((f) => fs.existsSync(f));
  programa(path.join(primera, 'ln'), `echo x >> ${JSON.stringify(llamadas)}\nexec ${lnReal} "$@"`);
  programa(path.join(primera, 'repetido'), 'echo primera');
  programa(path.join(segunda, 'repetido'), 'echo segunda');
  programa(path.join(segunda, 'solo-segunda'), 'echo segunda');
  programa(path.join(segunda, 'az'), 'echo az');
  programa(path.join(primera, 'claude'), 'echo claude');
  return { root, primera, segunda, vio, llamadas };
}

function correr(j) {
  const env = { ...process.env };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT']) delete env[k];
  const real = String(process.env.PATH || '').split(':').filter(Boolean);
  Object.assign(env, {
    HOME: path.join(j.root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(j.root, 'casa'), TYCON_SUITE_TIMES: 'off',
    PATH: [j.primera, j.segunda, ...real].join(':'),
  });
  fs.mkdirSync(env.HOME);
  return spawnSync('bash', [path.join(j.root, 'scripts', 'tests', 'portable-suites.test.sh')], { env, encoding: 'utf8', timeout: 600000 });
}

test('ArmarElPath_SinUnProcesoPorArchivo_YConElMismoPath — gana la primera carpeta y quedan afuera las cinco', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: volver al `for f in "$d"/*; do … ln -s "$f" …; done` del corredor (una llamada a ln por archivo).
  // 🔴 mutación: recorrer las carpetas del PATH de atrás para adelante (gana la última: `repetido` lleva a bin2).
  // 🔴 mutación: sacar `az` de la lista de las que quedan afuera.
  const j = juguete();
  t.after(() => fs.rmSync(j.root, { recursive: true, force: true }));
  const r = correr(j);
  const salida = `${r.stdout}${r.stderr}`;
  assert.strictEqual(r.status, 0, `el corredor no salió verde:\n${salida.slice(-3000)}`);
  const vio = Object.fromEntries(fs.readFileSync(j.vio, 'utf8').trim().split('\n').map((l) => l.split(' ')));
  assert.deepStrictEqual(vio, {
    repetido: path.join(j.primera, 'repetido'),
    'solo-segunda': path.join(j.segunda, 'solo-segunda'),
    az: '-',
    claude: '-',
  });
  const llamadas = fs.existsSync(j.llamadas) ? fs.readFileSync(j.llamadas, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  // las carpetas del PATH de verdad traen cientos de programas: a lo sumo un `ln` por carpeta, nunca uno por archivo
  const carpetas = String(process.env.PATH || '').split(':').length + 2;
  assert.ok(llamadas <= carpetas, `el corredor llamó a ln ${llamadas} veces para ${carpetas} carpetas`);
});
