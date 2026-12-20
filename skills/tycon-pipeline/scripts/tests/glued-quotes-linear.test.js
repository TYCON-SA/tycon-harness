'use strict';
// `sinComillasPegadas` (lib/command-vars.js) resuelve las comillas pegadas de un comando antes de que el freno de
// escrituras lo juzgue. Por cada comilla decide si la palabra que se está armando es una opción (`-x''`). Si lo decide
// recorriendo todo lo leído hasta ahí, un comando con muchas comillas cuesta el cuadrado de su largo. Esta prueba fija
// que el costo crece con el largo, sin reloj: cuenta las letras que la función le pasa a las expresiones regulares (lo
// que recorren), con un comando de k unidades y otro de 8k. Lineal da 8×; el cuadrado, 64×. El tope es 2,5³, el mismo
// de scripts/tests/brakes-growth.test.js.
// Los comandos de esta prueba son texto que la función lee: no corren.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { sinComillasPegadas } = require(path.join(__dirname, '..', 'lib', 'command-vars.js'));

const TOPE = 2.5 ** 3;

/** Las letras que reciben las expresiones regulares mientras corre `fn`: la llamada de afuera, no la que hace por dentro. */
function letrasDeExpresiones(fn) {
  const { test: probar, exec: ejecutar } = RegExp.prototype;
  let letras = 0;
  let adentro = 0;
  const contar = (original) => function (texto) {
    if (adentro === 0) letras += String(texto).length;
    adentro++;
    try { return original.call(this, texto); } finally { adentro--; }
  };
  RegExp.prototype.test = contar(probar);
  RegExp.prototype.exec = contar(ejecutar);
  try { fn(); } finally { RegExp.prototype.test = probar; RegExp.prototype.exec = ejecutar; }
  return letras;
}

// Cada forma arma un comando de k unidades: comillas sueltas, pegadas a una palabra, pegadas a una opción y cadenas `$'…'`.
const FORMAS = {
  comillasSueltas: (k) => 'echo ' + Array.from({ length: k }, (_, i) => `"a ${i}" 'b ${i}'`).join(' '),
  pegadasAPalabras: (k) => 'cat ' + Array.from({ length: k }, (_, i) => `sp""ecs/h${i}.md d'i'r/${i}`).join(' '),
  pegadasAOpciones: (k) => 'sed ' + Array.from({ length: k }, (_, i) => `-i'' -e"s/${i}/x/" --x=''`).join(' '),
  cadenasAnsiC: (k) => 'ls ' + Array.from({ length: k }, (_, i) => `sp$'\\x65'cs/${i} $'\\n' -o$'a'`).join(' '),
};

for (const [forma, armar] of Object.entries(FORMAS)) {
  for (const zsh of [false, true]) {
    test(`SinComillasPegadas_${forma}${zsh ? '_Zsh' : ''}_CreceConElLargo`, () => {
      const k = 500;
      const chico = letrasDeExpresiones(() => sinComillasPegadas(armar(k), { zsh }));
      const grande = letrasDeExpresiones(() => sinComillasPegadas(armar(8 * k), { zsh }));
      assert.ok(chico > 0, `${forma}: la cuenta midió algo (${chico} letras)`);
      const veces = grande / chico;
      assert.ok(veces <= TOPE, `${forma}: con ${k} unidades recorre ${chico} letras y con ${8 * k}, ${grande} (${veces.toFixed(1)}×, tope ${TOPE.toFixed(1)}×)`);
    });
  }
}

// La cuenta tiene que ver el cuadrado: una función que recorre todo lo leído en cada comilla no pasa el tope.
test('LetrasDeExpresiones_VeUnaFuncionCuadratica', () => {
  const cuadratica = (cmd) => { let out = ''; for (const ch of cmd) { out += ch; if (ch === '"') /-\S*$/.test(out); } return out; };
  const armar = FORMAS.comillasSueltas;
  const veces = letrasDeExpresiones(() => cuadratica(armar(4000))) / letrasDeExpresiones(() => cuadratica(armar(500)));
  assert.ok(veces > TOPE, `la cuenta ve el cuadrado (${veces.toFixed(1)}×)`);
});

// Lo que decide sigue igual: las comillas pegadas a una opción quedan como están, las de una palabra se quitan.
test('SinComillasPegadas_DecideLaOpcionPorLaPalabraEnCurso', () => {
  assert.strictEqual(sinComillasPegadas(`cat sp""ecs/h.md specs/"h".md`), 'cat specs/h.md specs/h.md');
  assert.strictEqual(sinComillasPegadas(`sed -i'' -e"s/a/b/" f`), `sed -i'' -e"s/a/b/" f`);
  assert.strictEqual(sinComillasPegadas(`x;-a"b" y|z"c"`), `x;-a"b" y|zc`);
  assert.strictEqual(sinComillasPegadas(`a-b"c" -"d"e`), `a-bc -"d"e`);
  assert.strictEqual(sinComillasPegadas(`ls sp$'\\x65'cs/h.md -o$'a'`), `ls specs/h.md -o$'a'`);
  assert.strictEqual(sinComillasPegadas(`echo "a b" ''`), `echo "a b" ''`);
});
