#!/usr/bin/env node
/**
 * production-notice-windows.test.js — en Windows, el aviso de arranque del freno de producción no manda a instalarlo
 * con el comando de Mac: dice que ahí no se instala y que producción se toca sólo desde una Mac con el freno.
 *
 * El caso (T-1164): en una máquina Windows con un repo que declara un servidor de producción, el aviso decía que faltaba
 * el freno y daba «open …/install-guard.command», que es de Mac. El freno no se instala en Windows: su instalador pide
 * la contraseña del Mac y escribe en /opt y en /Library.
 *
 * Cada caso corre el aviso en un proceso aparte, con la plataforma simulada, una casa de prueba y un repo de juguete
 * que declara producción. El aviso se juzga como módulo, así que no corre el arranque ni abre ninguna ventana.
 *
 * Correr: node --test scripts/tests/production-notice-windows.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require(path.join(__dirname, '..', 'lib', 'lab-home.js'));

const NOTICE = path.join(__dirname, '..', 'hooks', 'production-notice.js');
// con el freno instalado de verdad en esta máquina, el aviso mira /opt/tycon y no la raíz de prueba
const REAL_GUARD = fs.existsSync('/opt/tycon');

/** Una casa de prueba (que no ve la máquina), una raíz del sistema vacía y un repo que declara un servidor de producción. */
function lab(t) {
  const house = casaDePrueba('aviso-windows');
  t.after(() => house.limpiar());
  const sys = path.join(house.dir, 'sys');
  const repo = path.join(house.repos, 'backend-acme');
  fs.mkdirSync(sys, { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const init = spawnSync('git', ['init', '-q', repo], { encoding: 'utf8', env: house.env, windowsHide: true });
  assert.strictEqual(init.status, 0, init.stderr);
  // sin llavero declarado: el aviso no le pregunta nada al llavero, que en Linux y en Windows no existe
  const catalog = { servers: [{ host: 'acme-sql.database.windows.net', environment: 'produccion' }] };
  fs.writeFileSync(path.join(repo, '.tycon', ['production', 'json'].join('.')), JSON.stringify(catalog));
  return { env: house.env, sys };
}

/** El juicio del aviso con la plataforma simulada, y sus dos renglones de Windows. → { autorizada, avisos, windowsLines } */
function judge(t, platform, { readOnly = false } = {}) {
  const { env: houseEnv, sys } = lab(t);
  const code = [
    `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });`,
    `const m = require(${JSON.stringify(NOTICE)});`,
    `const r = m.juzgar({ soloLeer: ${readOnly} });`,
    'process.stdout.write(JSON.stringify({ autorizada: r.autorizada, avisos: r.avisos || r.imprimir || [], windowsLines: [m.TEXTO_WINDOWS, m.TEXTO_WINDOWS_DONDE] }));',
  ].join('\n');
  const env = { ...houseEnv, TYCON_PROD_ROOT: sys, TYCON_PRODUCTION_AUTOINSTALL: '0' };
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env, windowsHide: true, timeout: 30000 });
  assert.strictEqual(r.status, 0, `el aviso salió ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

// 🔴 Falla con el aviso de antes: en Windows decía «Instalalo (pide tu contraseña del Mac, una vez): open
// …/install-guard.command» y, al final, «instalá el freno con el comando de arriba».
test('T1 Windows_RepoConProduccion_NoDaElComandoDeMac: dice que no se instala y desde dónde se toca producción', (t) => {
  const r = judge(t, 'win32');
  assert.strictEqual(r.autorizada, true, JSON.stringify(r));
  for (const line of r.windowsLines) assert.ok(r.avisos.includes(line), r.avisos.join('\n'));
  assert.match(r.windowsLines[0], /no se instala en Windows/);
  assert.match(r.windowsLines[1], /sólo desde una Mac con el freno/);
  const text = r.avisos.join('\n');
  assert.doesNotMatch(text, /install-guard|contraseña del Mac|open \/|comando de arriba/);
  assert.doesNotMatch(text, /Reinstal|Actualizalo/);
});

test('T2 Windows_SinLlavero_ElAvisoDeUnaVezNoMandaAlComando', { skip: REAL_GUARD && 'el freno está instalado de verdad en esta máquina: el aviso no la juzga como «sólo por el repo»' }, (t) => {
  const r = judge(t, 'win32');
  const once = r.avisos.filter((a) => /sale una sola vez/.test(a));
  assert.deepStrictEqual(once, ['   Este aviso sale una sola vez.'], r.avisos.join('\n'));
});

// En la Mac nada cambia: sin el freno, el aviso sigue dando su instalador.
test('T3 Mac_RepoConProduccion_SigueDandoElInstalador', { skip: REAL_GUARD && 'el freno está instalado de verdad en esta máquina: no se puede simular una Mac sin freno' }, (t) => {
  const r = judge(t, 'darwin', { readOnly: true });
  const text = r.avisos.join('\n');
  assert.match(text, /FRENO DE PRODUCCIÓN no está instalado/);
  assert.match(text, /open .*install-guard\.command/);
  assert.ok(!r.avisos.includes(r.windowsLines[0]), text);
});
