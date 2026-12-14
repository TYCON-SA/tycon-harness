'use strict';
// console-paths.test.js — el ayudante que escribe las rutas de laboratorio de un comando como en el bash de Git para
// Windows (lib/console-paths.js, T-1112). Se prueba la forma de Windows en cualquier sistema, pasándole la plataforma.
const test = require('node:test');
const assert = require('node:assert');
const { comoEnLaConsola } = require('./lib/console-paths.js');

const RAIZ = 'D:\\lab\\Temp';

// T1 RutaDeLaboratorio_ConBarrasHaciaAdelante
// 🔴 Falla con: dejar la `\` de la ruta (bash la deshace), o tocar lo que no está debajo de una raíz.
test('T1 RutaDeLaboratorio_ConBarrasHaciaAdelante — sólo lo que está debajo de una raíz', () => {
  const c = `node ${RAIZ}\\solo-lee-1\\instalado\\pipeline.js advisors > /tmp/x.json; find specs -execdir truncate -s 0 {} \\;`;
  assert.strictEqual(comoEnLaConsola(c, [RAIZ], 'win32'),
    'node D:/lab/Temp/solo-lee-1/instalado/pipeline.js advisors > /tmp/x.json; find specs -execdir truncate -s 0 {} \\;');
  // la ruta termina donde el shell la corta: comillas, `;`, `|`, `&`, redirecciones y paréntesis
  assert.strictEqual(comoEnLaConsola(`cd ${RAIZ}\\a&&ls "${RAIZ}\\b c"|cat`, [RAIZ], 'win32'),
    'cd D:/lab/Temp/a&&ls "D:/lab/Temp/b c"|cat');
  // la raíz en otra caja de letras también (el disco de Windows no las distingue)
  assert.strictEqual(comoEnLaConsola(`cat d:\\LAB\\temp\\x`, [RAIZ], 'win32'), 'cat d:/LAB/temp/x');
});

// T2 FueraDeWindows_NoCambiaNada
// 🔴 Falla con: tocar el comando en la Mac o en Linux, donde una `\` es un escape que el comando quiso escribir.
test('T2 FueraDeWindows_NoCambiaNada', () => {
  const c = `printf 'a\\nb' > ${RAIZ}\\x`;
  assert.strictEqual(comoEnLaConsola(c, [RAIZ], 'darwin'), c);
  assert.strictEqual(comoEnLaConsola(c, [RAIZ], 'linux'), c);
});
