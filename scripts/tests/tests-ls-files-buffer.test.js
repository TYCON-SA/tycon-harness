'use strict';
// tests-ls-files-buffer.test.js — una prueba que lista el árbol entero con `git ls-files` lo hace con un tope de salida
// propio (`maxBuffer`).
//
// Por qué: `spawnSync` y `execFileSync` cortan la salida en 1 MiB y dan ENOBUFS. En el árbol que arma la noche (el
// privado con el público encima) la lista ya pasa ese tamaño: la prueba falla sin medir nada, y se lee como un rojo.
// Una lista acotada (una carpeta, un patrón, `--`) es chica y no entra acá.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

// Las llamadas a `git ls-files` sobre la raíz del árbol, sólo con banderas: las que listan el árbol entero.
const WHOLE_TREE = /(?:spawnSync|execFileSync)\(\s*'git'\s*,\s*\[([^\]]*)'ls-files'([^\]]*)\]/;
const HELPER = /\bgit\(\s*(?:\[\s*'-C'\s*,\s*)?(RAIZ|ROOT|root|raiz)\b[^)]*'ls-files'([^)]*)\)/;
// sólo banderas: cada argumento entre comillas empieza con «-» y no es «--», y no hay variables ni «...»
const onlyFlags = (rest) => {
  const sinComillas = rest.replace(/'[^']*'/g, '');
  if (/[\w.]/.test(sinComillas.replace(/\{[^}]*\}/g, ''))) return false;
  return [...rest.matchAll(/'([^']*)'/g)].every((m) => m[1].startsWith('-') && m[1] !== '--');
};
const namesRoot = (s) => /\b(RAIZ|ROOT|root|raiz)\b/.test(s);

// el ayudante `git` del archivo, hasta la próxima declaración de nivel superior
function helperHasBuffer(text) {
  const i = text.search(/^(?:const git = |function git\()/m);
  if (i < 0) return false;
  const resto = text.slice(i + 1);
  const fin = resto.search(/\n(?:const |let |function |test\(|\/\/ )/);
  return /maxBuffer/.test(fin < 0 ? resto : resto.slice(0, fin));
}

test('LsFilesDelArbol_ConTopeDeSalida: toda prueba que lista el árbol entero pasa maxBuffer', () => {
  const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', 'scripts/tests/*.test.js', 'skills/*/scripts/tests/*.test.js'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean).filter((f) => !f.endsWith('tests-ls-files-buffer.test.js'));
  const sinTope = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    text.split('\n').forEach((line, i) => {
      const direct = WHOLE_TREE.exec(line);
      if (direct && onlyFlags(direct[2]) && (namesRoot(direct[1]) || /cwd:\s*(RAIZ|ROOT|root|raiz)\b/.test(line)) && !/maxBuffer/.test(line)) sinTope.push(`${f}:${i + 1}`);
      const viaHelper = !direct && HELPER.exec(line);
      if (viaHelper && onlyFlags(viaHelper[2]) && !helperHasBuffer(text)) sinTope.push(`${f}:${i + 1}`);
    });
  }
  assert.ok(files.length > 50, `la prueba no encontró las suites: ${files.length}`);
  assert.deepStrictEqual(sinTope, []);
});
