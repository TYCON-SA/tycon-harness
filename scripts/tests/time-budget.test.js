#!/usr/bin/env node
'use strict';
// time-budget.test.js — el ayudante único de los tiempos de una prueba (scripts/tests/lib/time-budget.js).
//
// Por qué existe: las pruebas que esperaban un tope fijo de reloj o que medían milisegundos de pared salían rojas con
// la máquina cargada, sin que nada se hubiera roto (el GitHub de juguete del ensayo de Windows, T38b de
// bash-write-variables, T4l de production-connection-quotes). El ayudante espera por la condición, no por el reloj, y
// mide el tiempo de procesador de una función, que la carga de la máquina casi no mueve.
//
// Lo que no se puede perder:
//   · `esperarHasta` / `esperarHastaSync` vuelven apenas la condición se cumple, y si no se cumple en el tope salen
//     con un error «no medido» (no un rojo de aserción) que dice qué se esperaba y cuánto;
//   · el tope es uno solo, escrito en el ayudante, salvo que quien llama pase el suyo;
//   · `tiempoDeProcesador` mide procesador: una función que duerme da casi cero;
//   · el GitHub de juguete se espera hasta que deja su archivo de puertos o se muere, y cada caso se dice distinto.
//
// Correr: node --test scripts/tests/time-budget.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TB = require('./lib/time-budget.js');
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const carpeta = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'time-budget-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

test('T18 TimeBudget_EsperaPorCondicion_NoMedidoAlVencer @story-10.33 @ac-16', async () => {
  assert.ok(Number.isInteger(TB.TOPE_MS) && TB.TOPE_MS > 0, 'el tope por defecto es uno solo, escrito en el ayudante');
  // se cumple al tercer intento: vuelve sin esperar el tope (lo prueba la cuenta de intentos, no el reloj)
  let n = 0;
  const v = await TB.esperarHasta(() => (++n >= 3 ? 'listo' : null), { que: 'el tercer intento', tope: 60000, intervalo: 5 });
  assert.strictEqual(v, 'listo', 'devuelve lo que dio la condición');
  assert.strictEqual(n, 3, 'miró tres veces y paró');
  // nunca se cumple: «no medido» con el qué y el tope, no un AssertionError
  let m = 0;
  await assert.rejects(TB.esperarHasta(() => { m++; return false; }, { que: 'el archivo de puertos', tope: 100, intervalo: 10 }), (e) => {
    assert.strictEqual(e.name, 'NoMedido');
    assert.ok(!(e instanceof assert.AssertionError), 'no es un rojo de aserción');
    assert.match(e.message, /^no medido: el archivo de puertos no pasó en 100 ms/);
    return true;
  });
  assert.ok(m >= 10, `miró por intentos hasta el tope (${m})`);
  // la misma espera, sincrónica
  let s = 0;
  assert.strictEqual(TB.esperarHastaSync(() => (++s >= 2 ? 7 : 0), { que: 'dos', intervalo: 5 }), 7);
  assert.throws(() => TB.esperarHastaSync(() => false, { que: 'nunca', tope: 50, intervalo: 10 }), /^NoMedido: no medido: nunca no pasó en 50 ms/);
  // sin «que» no se sabe qué decir: es un error de quien llama
  await assert.rejects(TB.esperarHasta(() => true, {}), /que/);
});

test('T19 TimeBudget_TiempoDeProcesador @story-10.33 @ac-16', async () => {
  const duerme = TB.tiempoDeProcesador(() => dormir(200));
  let x = 0;
  const trabaja = TB.tiempoDeProcesador(() => { for (let i = 0; i < 3e7; i++) x = (x + i) % 9973; });
  assert.ok(duerme < 50, `dormir 200 ms casi no usa procesador (${duerme} ms)`);
  assert.ok(trabaja > duerme, `la que trabaja usa más procesador que la que duerme (${trabaja} > ${duerme})`);
  // con una función asíncrona devuelve una promesa
  const asinc = await TB.tiempoDeProcesador(async () => { dormir(50); });
  assert.ok(typeof asinc === 'number' && asinc < 50, `asíncrona: ${asinc}`);
});

test('T19b TimeBudget_VecesMas_TienePiso @story-10.33 @ac-16', () => {
  const { vecesMas } = TB;
  assert.strictEqual(vecesMas(800, 100), 8, 'con un corto medible, la proporción es la de siempre');
  // en Windows el tiempo de procesador avanza de a ~15 ms: un corto que sale 0 o 15 no convierte a lo lineal en cuadrático
  assert.ok(vecesMas(31, 0) < 1, 'un corto que salió 0');
  assert.ok(vecesMas(125, 15) < 8, 'un corto de un solo paso del reloj');
  assert.ok(vecesMas(700, 45) >= 8, 'lo cuadrático no se esconde detrás del piso');
});

// En Windows `os.loadavg()` da siempre 0: el factor quedaba en 1 con la máquina cargada, y el freno de la prueba se
// quedaba sin su reloj (BLANKS6 de bash-write-long-blanks, la noche de Windows). Ahí la carga sale de la espera medida.
// 🔴 mutación: leer `os.loadavg()` también en Windows: con una espera de 3 el factor no da 3.
test('T19c TimeBudget_FactorDeCarga_EnWindowsMideLaEspera', () => {
  const { factorDeCarga } = TB;
  const noSeMide = () => { throw new Error('con la carga a mano o fuera de Windows, la espera no se mide'); };
  assert.strictEqual(factorDeCarga({ plataforma: 'win32', nucleos: 8, espera: () => 3 }), 3, 'tres procesos por núcleo esperando turno: el plazo, por tres');
  assert.strictEqual(factorDeCarga({ plataforma: 'win32', nucleos: 8, espera: () => 1 }), 1, 'holgada: el plazo de siempre');
  assert.strictEqual(factorDeCarga({ plataforma: 'win32', nucleos: 8, espera: () => 10 }), 4, 'hasta 4 veces, como el tope del empuje');
  assert.strictEqual(factorDeCarga({ plataforma: 'win32', carga: 16, nucleos: 8, espera: noSeMide }), 2, 'con la carga dada, se usa ésa');
  assert.strictEqual(factorDeCarga({ plataforma: 'darwin', carga: 24, nucleos: 8, espera: noSeMide }), 3, 'fuera de Windows, la carga de un minuto');
  const e = TB.esperaPorNucleo({ cpuMs: 20, muestras: 1 });
  assert.ok(Number.isFinite(e) && e >= 1, `la espera medida es un número desde 1 (${e})`);
});

test('T22 ToyLab_ServidorLento_SeEspera @story-10.33 @ac-19', (t) => {
  const { startServer } = require('./windows/toy-lab.js');
  const dir = carpeta(t);
  const servidor = (nombre, cuerpo) => {
    const f = path.join(dir, `${nombre}.js`);
    fs.writeFileSync(f, `const file = process.argv[process.argv.indexOf('--port-file') + 1];\n${cuerpo}\n`);
    return f;
  };
  // lento: deja su archivo de puertos después de un rato, y sigue vivo
  const lento = servidor('lento', "setTimeout(() => require('fs').writeFileSync(file, 'API=http://127.0.0.1:1234\\n'), 1500); setInterval(() => {}, 1000);");
  const a = startServer({ script: lento, args: [], portFile: path.join(dir, 'lento.env'), key: 'API', env: process.env, what: 'el GitHub de juguete' });
  try {
    assert.ok(!a.problem, a.problem);
    assert.strictEqual(a.url, 'http://127.0.0.1:1234');
  } finally { if (a.stop) a.stop(); }
  // se muere sin dejarlo: el motivo, con lo que dijo (quien llama lo dice «no pude ensayar: <motivo>»), sin esperar el techo
  const muere = servidor('muere', "console.error('Error: no pude abrir el repo'); process.exit(3);");
  const b = startServer({ script: muere, args: [], portFile: path.join(dir, 'muere.env'), key: 'API', env: process.env, waitMs: 60000, what: 'el GitHub de juguete' });
  assert.match(String(b.problem), /^el GitHub de juguete no dejó su archivo de puertos: terminó a los \d+ s sin escribirlo/);
  assert.match(String(b.problem), /lo que dijo: .*no pude abrir el repo/);
  assert.doesNotMatch(String(b.problem), /no medido/, 'murió: no es un techo vencido');
  // vivo sin dejarlo, con un techo corto: «no medido» con el techo
  const mudo = servidor('mudo', 'setInterval(() => {}, 1000);');
  const c = startServer({ script: mudo, args: [], portFile: path.join(dir, 'mudo.env'), key: 'API', env: process.env, waitMs: 400, what: 'el GitHub de juguete' });
  assert.match(String(c.problem), /^no medido: que el GitHub de juguete deje su archivo de puertos no pasó en 400 ms — el GitHub de juguete no dejó su archivo de puertos: seguía vivo/);
  // y quien arma el ensayo los dice distinto: el que murió, «no pude ensayar»; el techo vencido, «no medido». Los dos
  // dejan el paso en error: con el estado «no medido» el ensayo entero saldría con un aviso y no en rojo
  const { notReady } = require('./windows/guided-install.js');
  const [murio, vencio] = [notReady(b.problem), notReady(c.problem)];
  assert.match(murio.reason, /^no pude ensayar: el GitHub de juguete/);
  assert.match(vencio.reason, /^no medido: que el GitHub de juguete deje su archivo de puertos no pasó en 400 ms/);
  assert.deepStrictEqual([murio.status, vencio.status], ['error', 'error']);
});
