'use strict';
// step-count.js — cuánto trabaja una función, contado y no cronometrado: la misma cuenta en una máquina libre o cargada.
//
// Por qué existe: una prueba que vigila un recorrido cuadrático con el reloj de procesador comparte máquina con el
// recolector de memoria y con otros trabajos, y da rojo sin que nada se haya roto (T-1736). Acá se cuentan dos cosas, sin
// poner ningún contador en el código que se mide:
//   · pasos: cuántas veces corrió cada bloque de código (cada vuelta de un bucle, cada llamada). Los cuenta el motor, con
//     la misma medición que usa la cobertura.
//   · letras: lo que recorren por dentro las funciones del lenguaje que buscan o copian (`indexOf`, `lastIndexOf`,
//     `includes`, una expresión regular, `split`, `join`…), que para el motor son un solo paso. Cada elemento de una lista,
//     un mapa o un texto que se recorre o se copia entero (`[...x]`, `new Set(x)`, `Array.from`) suma uno.
// Lo que NO ve: lo que una expresión regular recorre de más (los reintentos de `/a+b/`, una mirada adelante, una pegajosa
// que avanza y falla), el código propio de node (`path`, `Buffer`), una función del lenguaje que no esté en la lista de
// `contarLetras`, y el recolector. Quien la usa cubre eso con tiempo, entre dos largos bien separados.
//
// Corre siempre en un proceso propio (`contarEnHijo`): cambia funciones del lenguaje y prende la medición del motor, que
// en el proceso de la prueba se pisaría con la cobertura de la puerta.
const { spawnSync } = require('child_process');

// Sin esto la cuenta no es siempre la misma: el motor no cuenta las llamadas que metió adentro de otra al optimizar, y
// cuándo optimiza cambia de una corrida a otra.
const MOTOR = ['--max-opt=1'];

const largo = (x) => (x && x.length) || 0;

/** Cambia las funciones del lenguaje por otras que hacen lo mismo y suman en `cuenta.letras` lo que recorren. */
function contarLetras(cuenta) {
  const envolver = (objeto, nombre, letras) => {
    const original = objeto[nombre];
    Object.defineProperty(objeto, nombre, { configurable: true, writable: true, value: function (...a) {
      const desde = this instanceof RegExp && (this.global || this.sticky) ? this.lastIndex : 0;
      const r = Reflect.apply(original, this, a);
      if (!cuenta.prendida) return r;
      // la propia cuenta usa funciones envueltas: mientras suma, no se cuenta a sí misma
      cuenta.prendida = false;
      cuenta.letras += letras(this, a, r, desde);
      cuenta.prendida = true;
      return r;
    } });
  };
  const texto = String.prototype;
  const lista = Array.prototype;
  // lo que se busca hacia adelante: hasta donde apareció, o hasta el final
  const adelante = (s, a, r) => Math.max(0, (r < 0 ? s.length : r) - (a[1] || 0)) + 1;
  const atras = (s, a, r) => Math.min(a[1] === undefined ? s.length : a[1], s.length) - Math.max(r, 0) + 1;
  const buscar = texto.indexOf;
  envolver(texto, 'includes', (s, a) => adelante(s, a, Reflect.apply(buscar, s, a)));
  envolver(texto, 'indexOf', adelante);
  envolver(texto, 'lastIndexOf', atras);
  // un pedazo de 13 letras o más apunta al texto de origen y no lo copia
  for (const n of ['slice', 'substring', 'substr', 'trim', 'trimStart', 'trimEnd']) envolver(texto, n, (s, a, r) => Math.min(largo(r), 13));
  for (const n of ['split', 'replace', 'replaceAll']) envolver(texto, n, (s) => s.length);
  for (const n of ['toLowerCase', 'toUpperCase', 'repeat', 'padStart', 'padEnd', 'normalize']) envolver(texto, n, (s, a, r) => r.length);
  // `test`, `match`, `matchAll`, `search`, `split` y `replace` con una expresión pasan todos por `exec`
  envolver(RegExp.prototype, 'exec', (re, a, r, desde) => {
    if (r) return Math.max(0, r.index - desde) + r[0].length + 1;
    return re.sticky ? 1 : Math.max(0, String(a[0]).length - desde) + 1;
  });
  const buscarEnLista = lista.indexOf;
  envolver(lista, 'includes', (s, a) => adelante(s, a, Reflect.apply(buscarEnLista, s, a)));
  envolver(lista, 'indexOf', adelante);
  envolver(lista, 'lastIndexOf', atras);
  for (const n of ['slice', 'concat', 'join', 'flat', 'with', 'toSorted', 'toSpliced', 'toReversed']) envolver(lista, n, (s, a, r) => largo(r));
  for (const n of ['splice', 'shift', 'unshift', 'sort', 'reverse', 'fill', 'copyWithin']) envolver(lista, n, largo);
  for (const n of ['keys', 'values', 'entries', 'getOwnPropertyNames']) envolver(Object, n, (s, a, r) => r.length);
  const claves = Object.keys;
  envolver(Object, 'assign', (s, a) => a.slice(1).reduce((n, x) => n + (x ? claves(x).length : 0), 0));
  envolver(Object, 'fromEntries', (s, a, r) => claves(r).length);
  for (const x of [[], '', new Map(), new Set()]) envolver(Object.getPrototypeOf(x[Symbol.iterator]()), 'next', () => 1);
}

/** En el proceso propio: `{ <caso>: [{ k, pasos, letras }, …] }` para cada caso de `casos` y cada largo de `largos`. */
function contar(casos, largos) {
  const inspector = require('inspector');
  const sesion = new inspector.Session();
  sesion.connect();
  const pedir = (que, con) => {
    let dado;
    sesion.post(que, con, (e, r) => { if (e) throw new Error(`${que}: ${e.message}`); dado = r; });
    return dado;
  };
  const cuenta = { prendida: false, letras: 0 };
  contarLetras(cuenta);
  pedir('Profiler.enable');
  pedir('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  const salida = {};
  for (const [nombre, { leer, armar }] of Object.entries(casos)) {
    // una lectura antes, sin contar: lo que se arma una sola vez no entra en la cuenta
    leer(armar(100));
    salida[nombre] = largos.map((k) => {
      const entrada = armar(k);
      pedir('Profiler.takePreciseCoverage');
      cuenta.letras = 0;
      cuenta.prendida = true;
      try { leer(entrada); } finally { cuenta.prendida = false; }
      let pasos = 0;
      for (const guion of pedir('Profiler.takePreciseCoverage').result) {
        if (guion.url.startsWith('node:') || guion.url.endsWith('/step-count.js')) continue;
        for (const f of guion.functions) for (const tramo of f.ranges) pasos += tramo.count;
      }
      return { k, pasos, letras: cuenta.letras };
    });
  }
  return salida;
}

/**
 * Lo mismo que `contar`, en un proceso propio y sin la cobertura de la puerta.
 * @param {string} archivo un módulo que exporta `casos`: `{ <nombre>: { leer(entrada), armar(k) } }`
 * @param {string[]} nombres cuáles de sus casos
 * @param {number[]} largos
 * El tope de diez minutos es sólo para un proceso colgado: contar tarda unos 25 s.
 */
function contarEnHijo(archivo, nombres, largos) {
  const r = spawnSync(process.execPath, [...MOTOR, __filename, archivo, JSON.stringify(nombres), JSON.stringify(largos)],
    { encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 1 << 24, env: { ...process.env, NODE_V8_COVERAGE: '' } });
  if (r.status !== 0) throw new Error(`no se pudo contar (salida ${r.status} ${r.signal || ''}): ${(r.stderr || String(r.error || '')).slice(0, 600)}`);
  return JSON.parse(r.stdout);
}

module.exports = { contarEnHijo };

if (require.main === module) {
  const [archivo, nombres, largos] = process.argv.slice(2);
  const { casos } = require(archivo);
  const pedidos = Object.fromEntries(JSON.parse(nombres).map((n) => [n, casos[n]]));
  process.stdout.write(JSON.stringify(contar(pedidos, JSON.parse(largos))));
}
