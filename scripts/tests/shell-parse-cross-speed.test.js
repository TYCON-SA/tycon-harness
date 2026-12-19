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
// Se mide el tiempo de procesador, que no cuenta lo que la lectura esperó su turno. Ese reloj no es fino en todos lados:
// en Windows avanza de a 15,6 ms, y una lectura de decenas de ms puede salir en 0 (T-1699). Por eso:
//   · cada medida repite la misma lectura, las mismas veces con n que con 2n, hasta juntar 800 ms con n;
//   · se comparan las sumas de todas las vueltas y no la menor medida: si el reloj a veces anota de menos, la menor es la
//     más equivocada; en la suma, lo de más y lo de menos se compensa;
//   · los dos largos van intercalados, así un rato malo de la máquina cae en los dos;
//   · si con tres vueltas pasa el tope, se suman hasta cuatro más. Con 20 s de procesador gastados se corta ahí, aunque vaya
//     una sola vuelta: a lecturas de varios segundos el paso del reloj no las mueve, y una roja de verdad no tarda minutos.
// Familia_LaMedida_NoDependeDelPasoDelReloj corre esta misma cuenta con dos relojes simulados.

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
const JUNTA = 800;                                           // ms de procesador que junta cada medida con n
const GASTO_MAXIMO = 20000;                                  // ms de procesador

/**
 * Los ms de procesador que lleva usados el hilo que lee. Los hilos del recolector y del compilador gastan casi lo mismo con
 * n que con 2n: sumados, achican la relación. Un Node sin ese reloj (anterior al 23.9) mide el proceso entero.
 */
function procesador() {
  const u = process.threadCpuUsage ? process.threadCpuUsage() : process.cpuUsage();
  return (u.user + u.system) / 1000;
}

/** Cuántas veces más cuesta `largo` que `corto`. `deMas`: hasta cuántas vueltas se suman si pasa el tope. */
function relacion(corto, largo, { reloj = procesador, junta = JUNTA, vueltas = 3, deMas = 4 } = {}) {
  const inicio = reloj();
  let lecturas = 0;
  do { corto(); lecturas++; } while (reloj() - inicio < junta);
  const mide = (lee) => {
    const antes = reloj();
    for (let i = 0; i < lecturas; i++) lee();
    return reloj() - antes;
  };
  let a = 0;
  let b = 0;
  for (let v = 0; v < vueltas || (v < vueltas + deMas && !(b / a < TOPE)); v++) {
    a += mide(corto);
    b += mide(largo);
    if (reloj() - inicio > GASTO_MAXIMO) break;
  }
  return { a, b, lecturas, veces: b / a };
}

/** Falla si leer 2n renglones cuesta más de TOPE veces lo que n; lo medido queda en el registro de la prueba. */
function creceLineal(t, nombre, forma, n, opciones, cuenta) {
  const guion = (k) => Array.from({ length: k }, (_, i) => forma(i)).flat().join('\n');
  const lectura = (texto) => () => sp.leerComando(texto, { cwd: '/tmp', home: '/home/u', env: {}, ...opciones });
  const c = relacion(lectura(guion(n)), lectura(guion(2 * n)), cuenta);
  const dice = `${nombre}: al duplicar el guion tarda ${c.veces.toFixed(2)}× (${c.a.toFixed(0)} → ${c.b.toFixed(0)} ms de procesador en total, ${c.lecturas} lecturas por medida)`;
  t.diagnostic(dice);
  assert.ok(c.veces < TOPE, dice);
}

// ── la medida, con un reloj simulado: nada de esto depende de la máquina donde corre ────────────────────────────────────

const PASO = 15.625;                                         // ms: cada cuánto avanza el reloj de procesador de Windows

/** Números al azar que salen siempre iguales (mulberry32). */
function azar(semilla) {
  let s = semilla;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const RELOJES = {
  // cuenta bien, pero sólo muestra pasos enteros
  escalon: (al) => {
    let real = al() * PASO;
    return { pasa: (ms) => { real += ms; }, lee: () => Math.floor(real / PASO) * PASO };
  },
  // el paso se le anota entero al proceso que corre en ese instante: con el núcleo compartido acierta en promedio, pero una
  // lectura suelta puede salir en 0 o en el doble
  compartido: (al) => {
    const falta = () => -Math.log(1 - al()) * PASO;
    let anotado = 0;
    let proximo = falta();
    return {
      pasa: (ms) => { for (proximo -= ms; proximo <= 0; proximo += falta()) anotado += PASO; },
      lee: () => anotado,
    };
  },
};

/** La forma que no sirve con esos relojes: una lectura por medida y la menor de todas. */
function laMenorDeLecturasSueltas(corto, largo, { reloj }) {
  const mide = (lee) => { const antes = reloj(); lee(); return reloj() - antes; };
  let a = Infinity;
  let b = Infinity;
  for (let v = 0; v < 3 || (v < 7 && !(b / a < TOPE)); v++) {
    a = Math.min(a, mide(corto));
    b = Math.min(b, mide(largo));
  }
  return { veces: b / a };
}

/** Cuántas de `corridas` salen rojas si leer n cuesta `corto` ms y leer 2n cuesta `largo`. */
function rojas(medir, reloj, [corto, largo], corridas) {
  let n = 0;
  for (let i = 1; i <= corridas; i++) {
    const al = azar(i);
    const r = reloj(al);
    // lo que ensucia el resto de la máquina: cada rato de 100 ms cuesta hasta 15 % de más, y uno de cada doce, además, 60 %
    const sucio = (ms) => ms * (1 + al() * 0.15) * (al() < 0.08 ? 1.6 : 1);
    const lectura = (ms) => () => { for (let queda = ms; queda > 0; queda -= 100) r.pasa(sucio(Math.min(queda, 100))); };
    if (!(medir(lectura(corto), lectura(largo), { reloj: r.lee }).veces < TOPE)) n++;
  }
  return n;
}

// Lo que cuesta leer n y 2n renglones, en ms: el lector sano, y el de antes de T-1559. `rapida` es una máquina que tarda
// un tercio: lecturas de uno o dos pasos del reloj.
const SANOS = { rapida: [20, 42], conocida: [62, 124], llaves: [95, 187] };
const DEFECTOS = { rapida: [75, 267], conocida: [224, 802], patron: [4494, 16165] };
// Las semillas son fijas (de 1 a CORRIDAS): da siempre lo mismo. Con `compartido`, el reloj más sucio, cada tantos miles de
// semillas hay una roja del lector sano o una verde del defecto: subir CORRIDAS pide más JUNTA.
const CORRIDAS = 200;

for (const [cual, reloj] of Object.entries(RELOJES)) {
  test(`Familia_LaMedida_NoDependeDelPasoDelReloj_${cual}`, () => {
    for (const [nombre, costo] of Object.entries(SANOS)) {
      assert.strictEqual(rojas(relacion, reloj, costo, CORRIDAS), 0, `${nombre}: el lector sano no da ninguna roja`);
    }
    for (const [nombre, costo] of Object.entries(DEFECTOS)) {
      assert.strictEqual(rojas(relacion, reloj, costo, CORRIDAS), CORRIDAS, `${nombre}: el defecto da roja siempre`);
    }
    assert.ok(rojas(laMenorDeLecturasSueltas, reloj, SANOS.rapida, CORRIDAS) > 0,
      'el reloj simulado reproduce la falla: con la menor de lecturas sueltas, el lector sano da alguna roja');
  });
}

// ── la medida, con el lector de verdad ──────────────────────────────────────────────────────────────────────────────────

for (const nombre of ['conocida', 'patron', 'llaves']) {
  test(`Familia_ElCruce_CreceLineal_${nombre}`, (t) => {
    creceLineal(t, nombre, FORMAS[nombre], 2000, { seguirLoEscrito: false });
  });
}

// T-1566: lo corrido sin nombre se cruza con cada escritura anterior; lo corrido que se repite, con todas las escrituras
// anteriores de su archivo; y lo escrito y corrido por un shell se vuelve a leer por cada cruce, aunque sea la misma
// escritura. Las tres cosas crecen con escrituras × cosas corridas. Como se sabe que pasan el tope, van con una sola vuelta corta,
// que no aguanta el reloj de Windows: al sacarles el `todo`, van con la cuenta entera, sin UNA_VUELTA.
const UNA_VUELTA = { junta: 200, vueltas: 1, deMas: 0 };
test('Familia_ElCruce_CreceLineal_sinNombre', { todo: 'T-1566: lo corrido sin nombre se cruza con cada escritura' }, (t) => {
  creceLineal(t, 'sin nombre', FORMAS.sinNombre, 2000, { seguirLoEscrito: false }, UNA_VUELTA);
});

test('Familia_LaListaDeCruces_CreceLineal', { todo: 'T-1566: lo corrido que se repite se cruza con todas las escrituras de antes' }, (t) => {
  for (const nombre of Object.keys(CRUZAN)) creceLineal(t, nombre, CRUZAN[nombre], 2000, { seguirLoEscrito: false }, UNA_VUELTA);
});

test('Familia_LoEscritoYCorrido_SeLeeUnaVez', { todo: 'T-1566: cada cruce vuelve a leer lo escrito' }, (t) => {
  for (const nombre of Object.keys(CRUZAN)) creceLineal(t, `${nombre}, leyendo lo escrito`, CRUZAN[nombre], 400, {}, UNA_VUELTA);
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
  const guion = renglones.join('\n');
  const antes = procesador();
  const r = leer(guion);
  const ms = procesador() - antes;
  assert.strictEqual(r.escrituras.length, 2001);
  assert.deepStrictEqual(cruces(r), [['/tmp/final.sh', 2000]], 'sólo cruza lo que se escribió y se corrió');
  assert.ok(ms < 10000, `el guion se lee en menos de 10 s de procesador: ${ms.toFixed(0)} ms`);
});
