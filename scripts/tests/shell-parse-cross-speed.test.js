'use strict';
/**
 * shell-parse-cross-speed.test.js — el lector de comandos cruza lo escrito con lo corrido sin comparar cada par de nuevo
 * (T-1559).
 *
 * QUÉ CUIDA: un guion de pruebas grande que se lee entero (`bash scripts/tests/prod-access-guard.test.sh`) no terminaba
 * antes del reloj del freno de escrituras, y el comando no corría. Por cada cosa corrida se comparaba cada escritura
 * anterior, y cada comparación de un patrón armaba una expresión nueva. Ahora el patrón se arma una vez, y lo corrido
 * que se repite se compara una vez con cada escritura. Lo que se cruza no cambia: la última escritura de un archivo es lo
 * que corre, con `>>` también las de antes, y un patrón o unas llaves alcanzan a lo que nombran.
 *
 * stable-data: se mide el tiempo de procesador de la lectura; ninguna fecha entra en lo que se compara.
 *
 * Correr: node --test scripts/tests/shell-parse-cross-speed.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const sp = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));

const leer = (cmd) => sp.leerComando(cmd, { cwd: '/tmp', home: '/home/u', env: {} });
/** Cada cruce como [lo corrido, el número de la escritura]. */
const cruces = (r) => r.escritoYCorrido.map((x) => [x.corrido.ruta || x.corrido.nombre, r.escrituras.indexOf(x.escritura)]);

test('LoCorridoQueSeRepite_VeLasEscriturasQueVinieronDespues', () => {
  const r = leer('echo a > /tmp/x.sh; bash /tmp/x.sh; echo b >> /tmp/x.sh; bash /tmp/x.sh');
  assert.deepStrictEqual(cruces(r), [['/tmp/x.sh', 0], ['/tmp/x.sh', 0], ['/tmp/x.sh', 1]],
    'la segunda vez que corre, el archivo ya tiene las dos escrituras');
});

test('LlavesYComodines_AlcanzanLoQueNombran', () => {
  assert.deepStrictEqual(cruces(leer('echo a > /tmp/{p,q}.sh; bash /tmp/q.sh')), [['/tmp/q.sh', 0]]);
  assert.deepStrictEqual(cruces(leer('echo a > /tmp/q.sh; bash /tmp/*.sh; bash /tmp/[!q].sh')), [['/tmp/*.sh', 0]],
    'el comodín alcanza al archivo; la clase que lo excluye, no');
  assert.deepStrictEqual(cruces(leer('echo a > "$D/x.sh"; bash "$D/x.sh"; bash "$E/y.sh"; bash "$D/x.sh"')),
    [['"$D/x.sh"', 0], ['"$D/x.sh"', 0]], 'el mismo patrón, las dos veces; otro patrón, ninguna');
});

// ── la familia: el trabajo del lector no crece con escrituras × cosas corridas ──────────────────────────────────────────
// Cada forma de guion se lee con n y con 2n renglones: lo lineal tarda ~2×, lo cuadrático ~4×. El tope es 2,7×. Lo
// corrido es un archivo que nadie escribió: la lista de cruces queda vacía y sólo se mide el trabajo de comparar (antes,
// cada cosa corrida con cada escritura).
//
// Para que otro proceso de la máquina no dé una roja: se mide el tiempo de procesador, que no cuenta lo que la lectura
// esperó su turno; los dos largos se leen intercalados, así un rato malo cae en los dos; y si la mejor de tres pasa el
// tope, se suman hasta cuatro vueltas más. Lo ajeno sólo suma tiempo, así que con más lecturas la mejor se acerca a lo
// que cuesta leer, y lo que crece de más sigue pasado del tope en todas. Con 20 s de procesador gastados no se suman más:
// una lectura de varios segundos casi no la mueve el ruido, y una roja de verdad no tiene que tardar minutos de más.

const FORMAS = {
  conocida: (i) => [`echo ${i} > /tmp/c${i % 7}.sh`, `bash /tmp/d${i % 7}.sh`],
  patron: (i) => [`echo ${i} > "$T/s${i % 7}.sh"`, `bash "$T/z${i % 7}.sh"`],
  llaves: (i) => [`echo ${i} > "$T/s{a,b}${i % 7}.txt"`, `[ -s "$T/sa${i % 7}.txt" ] && bash "$T/sb${i % 7}.txt"`],
  // lo corrido que no se sabe qué archivo es puede ser cualquiera de lo escrito antes
  sinNombre: (i) => [`echo ${i} > "$T/s${i % 7}.txt"`, 'bash "$HOOK"'],
};

// Lo corrido que sí se escribió: cada vez que corre se cruza con todas las escrituras anteriores de su archivo.
const CRUZAN = {
  conocida: (i) => [`echo ${i} > /tmp/c${i % 7}.sh`, `bash /tmp/c${i % 7}.sh`],
  patron: (i) => [`echo ${i} > "$T/s${i % 7}.sh"`, `bash "$T/s${i % 7}.sh"`],
};

const TOPE = 2.7;
const GASTO_PARA_REPETIR = 20000;                            // ms de procesador

/**
 * Los ms de procesador que lleva `hacer`, sólo en el hilo que lee. Los hilos del recolector y del compilador gastan casi lo
 * mismo con n que con 2n: sumados, achican la relación. Un Node sin ese reloj (anterior al 23.9) mide el proceso entero.
 */
const gastado = (antes) => (process.threadCpuUsage ? process.threadCpuUsage(antes) : process.cpuUsage(antes));
function procesador(hacer) {
  const antes = gastado();
  hacer();
  const u = gastado(antes);
  return (u.user + u.system) / 1000;
}

/** Cuántas veces más cuesta leer 2n renglones que n. `deMas`: hasta cuántas vueltas se suman si pasa el tope. */
function crecimiento(forma, n, opciones, deMas = 4) {
  const guion = (k) => Array.from({ length: k }, (_, i) => forma(i)).flat().join('\n');
  const lee = (texto) => procesador(() => sp.leerComando(texto, { cwd: '/tmp', home: '/home/u', env: {}, ...opciones }));
  const corto = guion(n);
  const largo = guion(2 * n);
  let a = Infinity;
  let b = Infinity;
  let gasto = 0;
  for (let vuelta = 0; vuelta < 3 || (vuelta < 3 + deMas && b / a >= TOPE && gasto < GASTO_PARA_REPETIR); vuelta++) {
    const [x, y] = [lee(corto), lee(largo)];
    gasto += x + y;
    a = Math.min(a, x);
    b = Math.min(b, y);
  }
  return { a, b, veces: b / a };
}

for (const nombre of ['conocida', 'patron', 'llaves']) {
  test(`Familia_ElCruce_CreceLineal_${nombre}`, () => {
    const c = crecimiento(FORMAS[nombre], 2000, { seguirLoEscrito: false });
    assert.ok(c.veces < TOPE, `${nombre}: al duplicar el guion el cruce tarda ${c.veces.toFixed(2)}× (${c.a.toFixed(0)} → ${c.b.toFixed(0)} ms de procesador)`);
  });
}

// T-1566: lo corrido sin nombre se cruza con cada escritura anterior; lo corrido que se repite, con todas las escrituras
// anteriores de su archivo; y lo escrito y corrido por un shell se vuelve a leer por cada cruce, aunque sea la misma
// escritura. Las tres cosas crecen con escrituras × cosas corridas. Como se sabe que pasan el tope, van sin vueltas de más.
test('Familia_ElCruce_CreceLineal_sinNombre', { todo: 'T-1566: lo corrido sin nombre se cruza con cada escritura' }, () => {
  const c = crecimiento(FORMAS.sinNombre, 2000, { seguirLoEscrito: false }, 0);
  assert.ok(c.veces < TOPE, `sin nombre: ${c.veces.toFixed(2)}×`);
});

test('Familia_LaListaDeCruces_CreceLineal', { todo: 'T-1566: lo corrido que se repite se cruza con todas las escrituras de antes' }, () => {
  for (const nombre of Object.keys(CRUZAN)) {
    const c = crecimiento(CRUZAN[nombre], 2000, { seguirLoEscrito: false }, 0);
    assert.ok(c.veces < TOPE, `${nombre}: ${c.veces.toFixed(2)}×`);
  }
});

test('Familia_LoEscritoYCorrido_SeLeeUnaVez', { todo: 'T-1566: cada cruce vuelve a leer lo escrito' }, () => {
  for (const nombre of Object.keys(CRUZAN)) {
    const c = crecimiento(CRUZAN[nombre], 400, {}, 0);
    assert.ok(c.veces < TOPE, `${nombre}, leyendo lo escrito: ${c.veces.toFixed(2)}×`);
  }
});

test('PatronDemasiadoGrande_AnteLaDuda_Calza', () => {
  // el patrón se vuelve una expresión que el motor compila recién al usarla, y una tan grande falla ahí: ante la duda,
  // la escritura alcanza a lo corrido, como antes del arreglo
  const r = leer(`echo a > /tmp/${'*x'.repeat(20000)}.sh; bash /tmp/zx.sh`);
  assert.deepStrictEqual(cruces(r), [['/tmp/zx.sh', 0]]);
});

test('GuionGrande_ConMilesDeEscriturasYCosasCorridas_TerminaLejosDelReloj', () => {
  // 2.000 escrituras con llaves y 3.000 cosas corridas repetidas: antes, 44 s en una Mac cargada (el reloj es de 50 s)
  const renglones = [];
  for (let i = 0; i < 2000; i++) {
    renglones.push(`echo ${i} > "$T/s{a,b}${i % 7}.txt"`, `[ -s "$T/sa${i % 7}.txt" ] && bash "$T/sb${i % 7}.txt"`, 'grep -q x y || echo no');
  }
  // al final, un archivo que sí se escribe y se corre: el cruce lo sigue viendo después de miles de renglones
  renglones.push('echo x > /tmp/final.sh', 'bash /tmp/final.sh');
  let r;
  const ms = procesador(() => { r = leer(renglones.join('\n')); });
  assert.strictEqual(r.escrituras.length, 2001);
  assert.deepStrictEqual(cruces(r), [['/tmp/final.sh', 2000]], 'sólo cruza lo que se escribió y se corrió');
  assert.ok(ms < 10000, `el guion se lee en menos de 10 s de procesador: ${ms.toFixed(0)} ms`);
});
