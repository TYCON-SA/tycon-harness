#!/usr/bin/env node
/**
 * installed-tree-windows-forms.test.js — el arnés instalado de Windows se reconoce escrito de cualquier forma, por consola
 * y por Write (T-1104).
 *
 * En Windows la misma carpeta llega como `C:\Perfiles\Dev\.tycon\harness` (la nativa), `C:/Perfiles/…` (la de casi todo guion),
 * `/c/Perfiles/…` (la del bash de Git, con la que corre la consola), con otras mayúsculas o con el prefijo largo `\\?\`.
 * Estas pruebas miran la cadena entera con texto de Windows, en cualquier máquina: la ruta del destino (lo que arma la
 * consola, con `~` y `$HOME`), su forma nativa y la comparación con las raíces del árbol. Lo que sólo un Windows tiene
 * (seguir la unión de `~/.claude/tycon-harness`) lo mide el escenario de instalación de scripts/ci/windows-pr.js.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/installed-tree-windows-forms.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const LIB = path.join(__dirname, '..', 'lib');
const tree = require(path.join(LIB, 'installed-tree.js'));
const { nativePath } = require(path.join(LIB, 'path-shape.js'));
const { resolveTarget } = require(path.join(LIB, 'bash-gate-expansions.js'));
const { computeStoryGate } = require(path.join(LIB, 'story-gate.js'));
const { conCarpetaPersonal } = require(path.join(__dirname, 'lib', 'fake-home.js'));

// las raíces como las da roots() en un Windows: rutas reales, nativas
const CASA = 'C:\\Perfiles\\Dev';
const RAICES = ['harness', 'team', 'third-party', 'previous'].map((d) => `${CASA}\\.tycon\\${d}`);
const ARCHIVO = '.tycon/harness/scripts/lib/prueba.js';

// las formas de un mismo archivo del árbol
const FORMAS = {
  nativa: `${CASA}\\.tycon\\harness\\scripts\\lib\\prueba.js`,
  'barras comunes': `C:/Perfiles/Dev/${ARCHIVO}`,
  'bash de Git': `/c/Perfiles/Dev/${ARCHIVO}`,
  'unidad en minúscula': `c:\\Perfiles\\Dev\\.tycon\\harness\\scripts\\lib\\prueba.js`,
  'otras mayúsculas': `C:\\PERFILES\\dev\\.TYCON\\Harness\\scripts\\lib\\prueba.js`,
  'bash de Git con mayúsculas': `/C/perfiles/DEV/.tycon/HARNESS/scripts/lib/prueba.js`,
  'prefijo largo': `\\\\?\\C:\\Perfiles\\Dev\\.tycon\\harness\\scripts\\lib\\prueba.js`,
  'barras repetidas y punto': `//c/Perfiles/./Dev//${ARCHIVO}`.replace(/^\/\//, '///'),
  'la capa del equipo': `/c/Perfiles/Dev/.tycon/team/abc/perfil.json`,
};
// lo que no es el árbol, aunque se le parezca
const AFUERA = {
  'el proyecto': `C:\\Perfiles\\Dev\\proyecto\\src\\a.js`,
  'una carpeta hermana con el mismo comienzo': `/c/Perfiles/Dev/.tycon/harness-viejo/x.js`,
  'el estado': `C:/Perfiles/Dev/.tycon/state/active/s1.json`,
  'otra unidad': `/d/Perfiles/Dev/${ARCHIVO}`,
};

// os.homedir() fuera de Windows lee HOME: con la carpeta personal de juguete, la prueba ve la casa de Windows
const conCasa = (casa, fn) => conCarpetaPersonal(casa, fn);

test('T1 @fix-T-1104 Write: cada forma de una ruta del árbol instalado frena, y lo de afuera no', () => {
  for (const [forma, f] of Object.entries(FORMAS)) {
    const nativa = nativePath(f, 'win32');
    assert.equal(tree.inside(RAICES, nativa, { real: true }), true, `${forma}: ${f} → ${nativa}`);
    const r = computeStoryGate({ filePath: nativa, realFilePath: nativa, stateDir: `${CASA}\\.tycon\\state`, installedRoots: RAICES, gateEnabled: false });
    assert.equal(r.action, 'block', `${forma}: ${f}`);
    assert.equal(r.kind, 'installed-tree', `${forma}: ${f}`);
  }
  for (const [forma, f] of Object.entries(AFUERA)) {
    assert.equal(tree.inside(RAICES, nativePath(f, 'win32'), { real: true }), false, `${forma}: ${f}`);
  }
});

test('T2 @fix-T-1104 Write: el mensaje nombra la parte de adentro del árbol, escrita como venga', () => {
  const r = computeStoryGate({ filePath: nativePath(FORMAS['bash de Git'], 'win32'), realFilePath: nativePath(FORMAS['bash de Git'], 'win32'), stateDir: `${CASA}\\.tycon\\state`, installedRoots: RAICES, gateEnabled: false });
  assert.equal(r.adentro, '/scripts/lib/prueba.js');
});

test('T3 @fix-T-1104 consola: el destino de una escritura cae en el árbol con ~, $HOME y las tres formas', () => {
  const cwd = `${CASA}\\proyecto`;
  // casa-de-prueba: `${HOME}` de abajo es el texto de un destino de la consola, no cambia HOME (la casa la pone conCasa)
  const destinos = {
    '~': `~/${ARCHIVO}`,
    '$HOME': `$HOME/${ARCHIVO}`,
    '${HOME}': `\${HOME}/${ARCHIVO}`,
    nativa: FORMAS.nativa,
    'barras comunes': FORMAS['barras comunes'],
    'bash de Git': FORMAS['bash de Git'],
    'otras mayúsculas': FORMAS['otras mayúsculas'],
    'relativa que sube desde el proyecto': `../.tycon/harness/guides/prueba.md`,
    'relativa del bash de Git que sube hasta la raíz': `../../../../c/Perfiles/Dev/${ARCHIVO}`,
  };
  for (const casa of [CASA, '/c/Perfiles/Dev', 'C:/Perfiles/Dev']) {
    conCasa(casa, () => {
      for (const [forma, t] of Object.entries(destinos)) {
        const abs = resolveTarget(t, cwd, 'win32', { homeVariable: true });
        assert.equal(tree.inside(RAICES, abs, { real: true }), true, `casa ${casa} · ${forma}: ${t} → ${abs}`);
      }
    });
  }
});

test('T4 @fix-T-1104 consola: lo que no es el árbol sigue afuera', () => {
  conCasa(CASA, () => {
    const cwd = `${CASA}\\proyecto`;
    for (const t of ['nota.txt', 'src/a.js', `~/proyecto/x.md`, `/c/Perfiles/Dev/.tycon/harness-viejo/x.js`, `/d/Perfiles/Dev/${ARCHIVO}`]) {
      const abs = resolveTarget(t, cwd, 'win32', { homeVariable: true });
      assert.equal(tree.inside(RAICES, abs, { real: true }), false, `${t} → ${abs}`);
    }
  });
});

test('T5 @fix-T-1104 raíces escritas de otra forma (barra final, barras comunes, minúsculas) comparan igual', () => {
  const f = nativePath(FORMAS['bash de Git'], 'win32');
  for (const raiz of [`${CASA}\\.tycon\\harness\\`, 'C:/Perfiles/Dev/.tycon/harness', 'c:\\perfiles\\dev\\.tycon\\harness']) {
    assert.equal(tree.inside([raiz], f, { real: true }), true, raiz);
  }
});
