'use strict';
// reader-growth-cases.js — las formas con miles de nombres distintos que T25 le da al lector de variables, y los lectores
// puestos a propósito que dicen qué caza T25 y qué no. Va aparte de la prueba porque la cuenta corre en otro proceso
// (scripts/tests/lib/step-count.js). Cada caso: `{ leer(entrada), armar(k) }`, con k nombres.
// tmp-de-la-maquina: los `/tmp/…` son texto de los comandos que el lector lee; ninguno se corre ni escribe ahí.
const path = require('path');
const { expandirRuta } = require(path.join(__dirname, '..', '..', 'lib', 'command-vars.js'));

const varias = (k, f) => Array.from({ length: k }, (_, i) => f(i)).join('; ');
const asignaciones = (k) => varias(k, (i) => `V${i}=/tmp/v${i}`);

const FORMAS = {
  'orden de cuenta': (k) => varias(k, (i) => `v${i}=0; (( v${i}++ ))`),
  'cuenta expandida': (k) => varias(k, (i) => `v${i}=0; echo $((v${i}++))`),
  'cuenta que usa otro nombre': (k) => varias(k, (i) => `a${i}=1; b${i}=$((a${i} + 1))`),
  asignaciones,
  'asignaciones leídas': (k) => varias(k, (i) => `V${i}=/tmp/v${i}; echo $V${i}`),
  subindices: (k) => varias(k, (i) => `curl -d u${i}[n]=b h`),
  'para cada nombre': (k) => varias(k, (i) => `for x${i} in a; do :; done`),
  'en cadena': (k) => varias(k, (i) => `true && V${i}=/tmp/v${i}`),
};

// cada vez, un texto distinto: el lector guarda la lectura del último comando, y repetirlo mediría esa memoria
let otra = 0;
const lector = (armar) => ({
  armar: (k) => `D=/tmp/x${++otra}; ${armar(k)}; cat > $D/f`,
  leer: (texto) => expandirRuta(texto, '$D/f', { env: {} }),
});

/** Por cada nombre, `vueltas(k)` vueltas de un bucle. */
const enBucle = (vueltas) => (texto) => {
  const nombres = texto.split('; ');
  let hechas = 0;
  for (let i = 0; i < nombres.length; i++) for (let j = 0; j < vueltas(nombres.length); j++) hechas++;
  return hechas;
};

const A_PROPOSITO = {
  // busca cada nombre en todo el comando con una función del lenguaje: se ve en las letras
  'cuadrático en letras': { armar: asignaciones, leer: (texto) => {
    let hallados = 0;
    for (const m of texto.matchAll(/\bV\d+(?==)/g)) if (texto.lastIndexOf(`${m[0]}=`) === m.index) hallados++;
    return hallados;
  } },
  // cruza cada nombre con todos los demás: se ve en los pasos
  'cuadrático en pasos': { armar: asignaciones, leer: enBucle((k) => k) },
  // copia la lista entera por cada nombre: un solo paso para el motor, y se ve en las letras
  'copia por nombre': { armar: asignaciones, leer: (texto) => {
    const nombres = texto.split('; ');
    let copiados = 0;
    for (let i = 0; i < nombres.length; i += 8) copiados += [...nombres].length;
    return copiados;
  } },
  // el lector de verdad, más tres copias baratas de la lista por cada nombre
  'lector con copias': { armar: (k) => `D=/tmp/x${++otra}; ${asignaciones(k)}; cat > $D/f`, leer: (texto) => {
    const nombres = texto.split('; ');
    let copiados = 0;
    for (let i = 0; i < nombres.length; i++) for (let j = 0; j < 3; j++) copiados += nombres.with(0, '').length;
    expandirRuta(texto, '$D/f', { env: {} });
    return copiados;
  } },
  'n por raíz de n': { armar: asignaciones, leer: enBucle((k) => Math.sqrt(k)) },
  'n por logaritmo de n': { armar: asignaciones, leer: enBucle((k) => Math.log2(k)) },
  // una expresión que reintenta desde cada letra: la cuenta la ve lineal, y la caza el tiempo
  'reintentos de una expresión': { armar: (k) => 'a'.repeat(2 * k), leer: (texto) => /a+b/.test(texto) },
};

const FORMAS_DEL_LECTOR = Object.keys(FORMAS);
const casos = { ...Object.fromEntries(Object.entries(FORMAS).map(([n, f]) => [n, lector(f)])), ...A_PROPOSITO };

module.exports = { casos, FORMAS_DEL_LECTOR };
