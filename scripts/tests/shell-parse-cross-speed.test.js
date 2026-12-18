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
 * stable-data: el reloj sólo mide cuánto tarda la lectura; ninguna fecha entra en lo que se compara.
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
// Cada forma de guion se lee con n y con 2n renglones: lo lineal tarda ~2×, lo cuadrático ~4×. El tope es 2,7×. Se toma
// la mejor de tres lecturas, para que la carga de la máquina no lo mueva. Lo corrido es un archivo que nadie escribió: la
// lista de cruces queda vacía y sólo se mide el trabajo de comparar (antes, cada cosa corrida con cada escritura).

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

function crecimiento(forma, n, opciones) {
  const tarda = (k) => {
    const renglones = [];
    for (let i = 0; i < k; i++) renglones.push(...forma(i));
    let mejor = Infinity;
    for (let vez = 0; vez < 3; vez++) {
      const t0 = process.hrtime.bigint();
      sp.leerComando(renglones.join('\n'), { cwd: '/tmp', home: '/home/u', env: {}, ...opciones });
      mejor = Math.min(mejor, Number(process.hrtime.bigint() - t0) / 1e6);
    }
    return mejor;
  };
  const a = tarda(n);
  const b = tarda(2 * n);
  return { a, b, veces: b / a };
}

for (const nombre of ['conocida', 'patron', 'llaves']) {
  test(`Familia_ElCruce_CreceLineal_${nombre}`, () => {
    const c = crecimiento(FORMAS[nombre], 2000, { seguirLoEscrito: false });
    assert.ok(c.veces < 2.7, `${nombre}: al duplicar el guion el cruce tarda ${c.veces.toFixed(2)}× (${c.a.toFixed(0)} → ${c.b.toFixed(0)} ms)`);
  });
}

// T-1566: lo corrido sin nombre se cruza con cada escritura anterior; lo corrido que se repite, con todas las escrituras
// anteriores de su archivo; y lo escrito y corrido por un shell se vuelve a leer por cada cruce, aunque sea la misma
// escritura. Las tres cosas crecen con escrituras × cosas corridas.
test('Familia_ElCruce_CreceLineal_sinNombre', { todo: 'T-1566: lo corrido sin nombre se cruza con cada escritura' }, () => {
  const c = crecimiento(FORMAS.sinNombre, 2000, { seguirLoEscrito: false });
  assert.ok(c.veces < 2.7, `sin nombre: ${c.veces.toFixed(2)}×`);
});

test('Familia_LaListaDeCruces_CreceLineal', { todo: 'T-1566: lo corrido que se repite se cruza con todas las escrituras de antes' }, () => {
  for (const nombre of Object.keys(CRUZAN)) {
    const c = crecimiento(CRUZAN[nombre], 2000, { seguirLoEscrito: false });
    assert.ok(c.veces < 2.7, `${nombre}: ${c.veces.toFixed(2)}×`);
  }
});

test('Familia_LoEscritoYCorrido_SeLeeUnaVez', { todo: 'T-1566: cada cruce vuelve a leer lo escrito' }, () => {
  for (const nombre of Object.keys(CRUZAN)) {
    const c = crecimiento(CRUZAN[nombre], 400);
    assert.ok(c.veces < 2.7, `${nombre}, leyendo lo escrito: ${c.veces.toFixed(2)}×`);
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
  const t0 = Date.now();
  const r = leer(renglones.join('\n'));
  const ms = Date.now() - t0;
  assert.strictEqual(r.escrituras.length, 2001);
  assert.deepStrictEqual(cruces(r), [['/tmp/final.sh', 2000]], 'sólo cruza lo que se escribió y se corrió');
  assert.ok(ms < 10000, `el guion se lee en menos de 10 s: ${ms} ms`);
});
