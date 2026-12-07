'use strict';
// pr-wait-ci.test.js — `coordination.js pr-wait --ci` (T-600): la CI de un pedido con una sola lectura por máquina. Va
// aparte de coordination.test.js porque ése no se puede correr en una máquina con el freno de los guiones.
// stable-data: el reloj es de juguete (`relojDeJuguete`) y cada prueba usa su propia casa temporal.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
// Un reloj de juguete que avanza con cada espera: la lectura guardada vence con el intervalo, no con el reloj real.
const relojDeJuguete = (desde = Date.parse('2026-12-06T23:50:00Z')) => {
  let t = desde;
  return { ahora: () => t, sleep: async (ms) => { t += ms; }, mover: (ms) => { t += ms; } };
};
const abiertoEn = (rama) => async (number) => ({ ok: true, value: { number, state: 'open', sourceBranch: rama } });

test('T600 PrWaitCi_RunningThenGreen @T-600 — lee la rama del pedido una vez y la CI de esa rama hasta que termina', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-ciwait-'));
  const reloj = relojDeJuguete();
  const pedidas = [];
  const respuestas = [{ ok: true, value: { state: 'running', stages: [] } }, { ok: true, value: { state: 'succeeded', stages: [{ name: 'checks', result: 'success' }] } }];
  const leerCi = async (args) => { pedidas.push(args.branch); return respuestas.shift(); };
  let lecturas = 0;
  const leer = async (number) => { lecturas += 1; return abiertoEn('wt/x')(number); };
  const r = await C.prWait({ rest: [], repo: 'acme/portal', number: '9', ci: true, interval: '120' }, { leer, leerCi, home, ahora: reloj.ahora, sleep: reloj.sleep, codeChanged: () => false });
  assert.deepStrictEqual(r, { code: 0, text: 'ci verde' });
  assert.deepStrictEqual(pedidas, ['wt/x', 'wt/x']);
  assert.strictEqual(lecturas, 1, 'el pedido se lee una vez, para saber su rama');
});

test('T600b PrWaitCi_SecondWaiterReadsTheSharedReading @T-600 — otra espera del mismo pedido usa la lectura guardada; un verde o rojo de antes de arrancar, no', async () => {
  // 🔴 mutación: leer `leerCi` directo en prWaitCi, sin ciCompartida (cada espera sale a la red)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-ciwait-'));
  const reloj = relojDeJuguete();
  const clave = 'acme/portal#9@wt/x';
  // otra espera leyó hace 30 s: todavía corre
  await C.ciCompartida({ home, clave, intervaloMs: 120000, now: reloj.ahora, leer: async () => ({ verdict: 'corriendo', rojos: [], detalle: null }) });
  reloj.mover(30000);
  const pedidas = [];
  const leerCi = async (args) => { pedidas.push(args); return { ok: true, value: { state: 'failed', stages: [{ name: 'checks', result: 'failure' }, { name: 'suites-1', result: 'success' }] } }; };
  const opciones = { leer: abiertoEn('wt/x'), leerCi, home, ahora: reloj.ahora, sleep: reloj.sleep, codeChanged: () => false };
  const b = await C.prWait({ rest: [], repo: 'acme/portal', number: '9', ci: true }, opciones);
  assert.deepStrictEqual(b, { code: 1, text: 'ci rojo: checks' });
  assert.strictEqual(pedidas.length, 1, 'la primera vuelta usa la lectura de hace 30 s; la segunda lee');
  // con el número del pedido: en Azure DevOps la CI del pedido corre sobre su rama de merge
  assert.deepStrictEqual(pedidas[0], { pullRequest: 9, branch: 'wt/x' });
  // 🔴 mutación: servir el rojo guardado a una espera que arrancó después (pudo ser de la punta anterior)
  reloj.mover(10000);
  const verde = async (args) => { pedidas.push(args); return { ok: true, value: { state: 'succeeded', stages: [] } }; };
  const c = await C.prWait({ rest: [], repo: 'acme/portal', number: '9', ci: true }, { ...opciones, leerCi: verde });
  assert.deepStrictEqual(c, { code: 0, text: 'ci verde' });
  assert.strictEqual(pedidas.length, 2, 'el rojo de antes de arrancar no sirve: lee');
});

test('T600c CiCompartida_OneReaderAtATime @T-600 — con el candado de otra lectura viva no lee; uno de más de 5 minutos se toma', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-ciwait-'));
  const reloj = relojDeJuguete(Date.now());
  let pedidas = 0;
  const leer = async () => { pedidas += 1; return { verdict: 'corriendo', rojos: [], detalle: null }; };
  const clave = 'acme/portal#9@wt/x';
  const dir = path.join(stateDir(home), 'ci-wait');
  // la primera deja la lectura; con la lectura vencida y el candado de otra, devuelve la anterior sin leer
  await C.ciCompartida({ home, clave, intervaloMs: 60000, now: reloj.ahora, leer });
  const candado = path.join(dir, fs.readdirSync(dir).find((x) => x.endsWith('.json')).replace(/\.json$/, '.lock'));
  fs.writeFileSync(candado, '12345');
  reloj.mover(61000);
  const otra = await C.ciCompartida({ home, clave, intervaloMs: 60000, now: reloj.ahora, leer });
  assert.strictEqual(pedidas, 1, 'otra la está leyendo');
  assert.strictEqual(otra.verdict, 'corriendo');
  // sin lectura guardada de esa clave y con su candado tomado: null, sin leer; la espera sigue en la próxima vuelta
  const clave2 = 'acme/portal#10@wt/y';
  await C.ciCompartida({ home, clave: clave2, intervaloMs: 60000, now: reloj.ahora, leer });
  assert.strictEqual(pedidas, 2);
  const nombre2 = fs.readdirSync(dir).filter((x) => x.endsWith('.json')).find((x) => JSON.parse(fs.readFileSync(path.join(dir, x), 'utf8')).clave === clave2);
  fs.rmSync(path.join(dir, nombre2));
  fs.writeFileSync(path.join(dir, nombre2.replace(/\.json$/, '.lock')), '12345');
  assert.strictEqual(await C.ciCompartida({ home, clave: clave2, intervaloMs: 60000, now: reloj.ahora, leer }), null);
  assert.strictEqual(pedidas, 2, 'con el candado de otra y nada guardado, no lee');
  // un candado viejo es de una lectura que se cortó: se toma
  const viejo = (Date.now() - 6 * 60000) / 1000;
  fs.utimesSync(candado, viejo, viejo);
  await C.ciCompartida({ home, clave, intervaloMs: 60000, now: reloj.ahora, leer });
  assert.strictEqual(pedidas, 3);
  assert.strictEqual(fs.existsSync(candado), false, 'al terminar suelta el candado');
  // una lectura que tira error también suelta el candado
  reloj.mover(61000);
  await assert.rejects(C.ciCompartida({ home, clave, intervaloMs: 60000, now: reloj.ahora, leer: async () => { throw new Error('se cayó'); } }));
  assert.strictEqual(fs.existsSync(candado), false);
});

test('T600f PrWaitCi_NoneForever_AndMergedDuringTheWait @T-600 — sin ninguna CI corta con el motivo; si la CI falla, relee el pedido y ve que entró', async () => {
  // 🔴 mutación: no contar las lecturas sin CI (la espera de un pedido sin CI no termina nunca)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-ciwait-'));
  const reloj = relojDeJuguete();
  const sinCi = async () => ({ ok: true, value: { state: 'none', stages: [] } });
  const r = await C.prWait({ rest: [], repo: 'acme/portal', number: '12', ci: true }, { leer: abiertoEn('wt/doc'), leerCi: sinCi, home, ahora: reloj.ahora, sleep: reloj.sleep, codeChanged: () => false });
  assert.strictEqual(r.code, 2);
  assert.match(r.error, /no tiene ninguna CI después de 15 lecturas/);
  // 🔴 mutación: no volver a leer el pedido tras una lectura de la CI fallida (sale 2 en vez de merged)
  const estados = ['open', 'merged'];
  let lecturas = 0;
  const leer = async (number) => { lecturas += 1; return { ok: true, value: { number, state: estados.shift(), sourceBranch: 'wt/m' } }; };
  const r2 = await C.prWait({ rest: [], repo: 'acme/portal', number: '13', ci: true }, { leer, leerCi: async () => ({ ok: false, reason: 'no_encontrado', detail: 'la rama no está' }), home, ahora: reloj.ahora, sleep: reloj.sleep, codeChanged: () => false });
  assert.deepStrictEqual(r2, { code: 0, text: 'merged' });
  assert.strictEqual(lecturas, 2);
});

test('T600d PrWaitCi_Shapes @T-600 — --ci va con --number y de 60 s para arriba; un pedido cerrado termina sin leer la CI', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-ciwait-'));
  let pedidas = 0;
  const leerCi = async () => { pedidas += 1; return { ok: true, value: { state: 'running', stages: [] } }; };
  const conHistoria = await C.prWait({ rest: [], repo: 'acme/portal', story: '8.32', ci: true }, { leerCi, home });
  assert.strictEqual(conHistoria.code, 2);
  assert.match(conHistoria.error, /--ci va con --number/);
  const corto = await C.prWait({ rest: [], repo: 'acme/portal', number: '9', ci: true, interval: '30' }, { leerCi, home });
  assert.strictEqual(corto.code, 2);
  assert.match(corto.error, /de 60 segundos para arriba/);
  const cerrado = await C.prWait({ rest: [], repo: 'acme/portal', number: '9', ci: true }, { leer: async (number) => ({ ok: true, value: { number, state: 'merged' } }), leerCi, home, codeChanged: () => false });
  assert.deepStrictEqual(cerrado, { code: 0, text: 'merged' });
  assert.strictEqual(pedidas, 0);
  // la lectura de la CI que falla tres veces seguidas corta con el motivo
  const reloj = relojDeJuguete();
  const falla = async () => ({ ok: false, reason: 'red', detail: 'sin red' });
  const r = await C.prWait({ rest: [], repo: 'acme/portal', number: '11', ci: true, interval: '60' }, { leer: abiertoEn('wt/z'), leerCi: falla, home, ahora: reloj.ahora, sleep: reloj.sleep, codeChanged: () => false });
  assert.strictEqual(r.code, 2);
  assert.match(r.error, /la lectura de la CI del pedido 11 de acme\/portal falló 3 veces seguidas: sin red/);
});

test('T600e Vigilante_ConCi_EsDeSoloLectura @T-600 — el freno de las firmas reconoce `--ci` como vigilante de sólo lectura, en una sola forma', () => {
  // 🔴 mutación: no aceptar `--ci` en esVigilanteDeLectura (una espera de la CI de fondo le quita a la coordinadora la firma por delegación)
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const coord = path.join(ROOT, 'scripts', 'tools', 'coordination.js');
  for (const linea of [`node "${coord}" pr-wait --repo acme/arnes --number 6508 --ci`, `node "${coord}" pr-wait --repo acme/arnes --number 6508 --ci --interval 120`]) {
    assert.strictEqual(OW.esVigilanteDeLectura(linea), true, linea);
  }
  for (const linea of [
    `node "${coord}" pr-wait --repo acme/arnes --story 8.32 --ci`, // con historia no
    `node "${coord}" pr-wait --repo acme/arnes --number 6508 --interval 120 --ci`, // otro orden
    `node "${coord}" pr-wait --repo acme/arnes --number 6508 --ci --ci`, // repetido
    `node "${coord}" pr-wait --repo acme/arnes --number 6508 --ci && echo x`, // otro comando
  ]) {
    assert.strictEqual(OW.esVigilanteDeLectura(linea), false, linea);
  }
});
