#!/usr/bin/env node
/**
 * portable-suites-path.test.js — el corredor de las portables arma su PATH sin las cinco herramientas sin lanzar un
 * proceso por archivo (T-1770).
 *
 * Lo que no se puede perder: el PATH armado tiene un enlace a cada programa del PATH de verdad, menos az, engram,
 * codegraph, codex y claude; cuando un nombre se repite gana la carpeta que va primero, como en el shell. Y armarlo
 * no cuesta un `ln` por archivo: en la MacBook eran unos 2.000 procesos por arranque, y con la máquina cargada el
 * corredor tardaba más de un minuto antes de correr la primera suite.
 * En Windows el PATH no se arma con enlaces: es el de verdad, con cada carpeta que trae alguna de las cinco cambiada por
 * una copia sin ellas. Lo que se ve desde la suite tiene que ser lo mismo.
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
const WIN = process.platform === 'win32';

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const programa = (f, cuerpo) => { fs.writeFileSync(f, `#!/bin/sh\n${cuerpo}\n`); fs.chmodSync(f, 0o755); };

function juguete() {
  const root = tmp('portable-suites-path-');
  fs.mkdirSync(path.join(root, 'scripts', 'tests'), { recursive: true });
  fs.copyFileSync(PORTABLES, path.join(root, 'scripts', 'tests', 'portable-suites.test.sh'));
  fs.mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
  // git-bash.js: en Windows el corredor busca con ella el bash de Git
  for (const f of ['lab-home.js', 'git-bash.js']) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', f), path.join(root, 'scripts', 'lib', f));
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/mira.test.js', requiere: [] },
  ], semanales: [] }));
  const vio = path.join(root, 'vio.json');
  // la suite anota, de cada nombre, el primero que encuentra en su PATH (con las formas de Windows): adónde lleva y qué dice
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'mira.test.js'), `
    const fs = require('fs');
    const path = require('path');
    require('node:test').test('mira', () => {
      const dirs = process.env.PATH.split(path.delimiter);
      const vio = {};
      for (const n of ['repetido', 'solo-segunda', 'carpeta/pieza', 'az', 'engram', 'codegraph', 'codex', 'claude']) {
        const f = dirs.flatMap((d) => ['', '.exe', '.cmd', '.bat', '.ps1'].map((x) => path.join(d, n + x))).find((p) => fs.existsSync(p));
        vio[n] = f ? { lleva: fs.realpathSync(f), dice: fs.readFileSync(f, 'utf8').trim().split('\\n').pop() } : null;
      }
      fs.writeFileSync(${JSON.stringify(vio)}, JSON.stringify(vio));
    });
  `);
  // dos carpetas delante del PATH de verdad: la primera trae el `ln` que cuenta
  const primera = path.join(root, 'bin1');
  const segunda = path.join(root, 'bin2');
  fs.mkdirSync(primera); fs.mkdirSync(path.join(segunda, 'carpeta'), { recursive: true });
  const llamadas = path.join(root, 'ln-llamadas.txt');
  const lnReal = ['/bin/ln', '/usr/bin/ln'].find((f) => fs.existsSync(f));
  if (!WIN) programa(path.join(primera, 'ln'), `echo x >> ${JSON.stringify(llamadas)}\nexec ${lnReal} "$@"`);
  programa(path.join(primera, 'repetido'), 'echo primera');
  programa(path.join(segunda, 'repetido'), 'echo segunda');
  programa(path.join(segunda, 'solo-segunda'), 'echo segunda');
  programa(path.join(segunda, 'carpeta', 'pieza'), 'echo pieza');
  // las cinco, repartidas en las dos carpetas; en Windows, con las formas en que se instalan ahí
  programa(path.join(primera, 'claude'), 'echo claude');
  programa(path.join(primera, WIN ? 'codex.ps1' : 'codex'), 'echo codex');
  programa(path.join(segunda, WIN ? 'az.cmd' : 'az'), 'echo az');
  programa(path.join(segunda, WIN ? 'engram.exe' : 'engram'), 'echo engram');
  programa(path.join(segunda, WIN ? 'codegraph.bat' : 'codegraph'), 'echo codegraph');
  return { root, primera, segunda, vio, llamadas };
}

function correr(j) {
  const env = { ...process.env };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT']) delete env[k];
  const real = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  // en Windows la variable puede venir como «Path»: con las dos, el hijo se queda con una sola
  for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k];
  Object.assign(env, {
    HOME: path.join(j.root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(j.root, 'casa'), TYCON_SUITE_TIMES: 'off',
    PATH: [j.primera, j.segunda, ...real].join(path.delimiter),
  });
  fs.mkdirSync(env.HOME);
  return spawnSync('bash', [path.join(j.root, 'scripts', 'tests', 'portable-suites.test.sh')], { env, encoding: 'utf8', timeout: 600000 });
}

test('ArmarElPath_SinUnProcesoPorArchivo_YConElMismoPath — gana la primera carpeta y quedan afuera las cinco', (t) => {
  // 🔴 mutación: volver al `for f in "$d"/*; do … ln -s "$f" …; done` del corredor (una llamada a ln por archivo).
  // 🔴 mutación: recorrer las carpetas del PATH de atrás para adelante (gana la última: `repetido` lleva a bin2).
  // 🔴 mutación: sacar `az` de la lista de las que quedan afuera.
  // 🔴 mutación, en Windows: sacar una forma de FORMAS (`.cmd`: az se ve), sacar la carpeta entera en vez de cambiarla por
  //    la copia (`repetido` no aparece), o no pasar las subcarpetas a la copia (`carpeta/pieza` no aparece).
  const j = juguete();
  t.after(() => fs.rmSync(j.root, { recursive: true, force: true }));
  const r = correr(j);
  const salida = `${r.stdout}${r.stderr}`;
  assert.strictEqual(r.status, 0, `el corredor no salió verde:\n${salida.slice(-3000)}`);
  const vio = JSON.parse(fs.readFileSync(j.vio, 'utf8'));
  assert.deepStrictEqual(Object.fromEntries(Object.entries(vio).map(([n, v]) => [n, v && v.dice])), {
    repetido: 'echo primera', 'solo-segunda': 'echo segunda', 'carpeta/pieza': 'echo pieza',
    az: null, engram: null, codegraph: null, codex: null, claude: null,
  });
  // en Windows la copia trae enlaces duros, y no hay un `ln` que contar
  if (WIN) return;
  assert.strictEqual(vio.repetido.lleva, path.join(j.primera, 'repetido'), 'un enlace al programa, no una copia');
  assert.strictEqual(vio['solo-segunda'].lleva, path.join(j.segunda, 'solo-segunda'));
  const llamadas = fs.existsSync(j.llamadas) ? fs.readFileSync(j.llamadas, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  // las carpetas del PATH de verdad traen cientos de programas: a lo sumo un `ln` por carpeta, nunca uno por archivo
  const carpetas = String(process.env.PATH || '').split(':').length + 2;
  assert.ok(llamadas <= carpetas, `el corredor llamó a ln ${llamadas} veces para ${carpetas} carpetas`);
});
