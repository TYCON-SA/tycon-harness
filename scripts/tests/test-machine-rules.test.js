#!/usr/bin/env node
'use strict';
// test-machine-rules.test.js — una prueba no depende de la máquina donde corre: ni de un puerto que eligió antes de
// abrirlo, ni de la carpeta temporal de la máquina, ni del reloj de pared.
// puerto-fijo: este archivo escribe las formas de abrir un puerto en sus textos de laboratorio, a propósito.
// tmp-de-la-maquina: este archivo escribe las formas de usar la carpeta temporal en sus textos, a propósito.
// reloj: este archivo escribe las formas de leer el reloj en sus textos de laboratorio, a propósito.
// stable-data: este archivo nombra el reloj en sus textos de laboratorio; no lo lee.
//
// Por qué existe: las pruebas que salían rojas de a ratos en la cola tenían tres formas de depender de la máquina. T17
// de install-third-party elegía un puerto, lo cerraba y lo abría otro proceso: en el medio, otro lo tomaba (T-1593).
// Muchas escribían en /tmp o en una carpeta de nombre fijo de la temporal, y chocaban con lo que dejaba otra (T-1542,
// T-1569). Y las que medían milisegundos de reloj salían rojas con la máquina cargada (T-1608, T-1614).
//
// Lo que no se puede perder:
//   · la regla vive en un solo módulo (scripts/lib/test-machine-rules.js), que usan esta prueba y el freno del commit
//     (scripts/ci/check-staged-ci-rules.js, la séptima regla);
//   · una prueba NUEVA que rompe una de las tres reglas no entra; las que ya existían están en
//     scripts/tests/fixtures/test-machine-baseline.json, con su regla, en una lista que sólo se achica;
//   · cada regla se exime sólo con su comentario al principio de un renglón de comentario, con motivo;
//   · nunca verde sin mirar: si encontró pocas pruebas, es rojo.
//
// Correr: node --test scripts/tests/test-machine-rules.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const REGLA = path.join(RAIZ, 'scripts', 'lib', 'test-machine-rules.js');
const regla = () => require(REGLA);
const relativa = (f) => path.relative(RAIZ, f).split(path.sep).join('/');

/** Qué reglas da un texto, como lista ordenada de nombres. */
const da = (texto, ruta = 'lab.test.js') => {
  const f = regla().faltas(texto, ruta);
  return ['puerto', 'tmp', 'reloj'].filter((k) => f[k]);
};

test('T13 Reglas_PuertoNoCero_Frena @story-10.33 @ac-12', () => {
  for (const [texto, ruta] of [
    ["server.listen(8080, '127.0.0.1');", 'lab.test.js'],
    ['srv.listen(+port, "127.0.0.1")', 'lab.test.js'],
    ["const puerto = await puertoLibre();\nsitio.server.listen(puerto, '127.0.0.1', r);", 'lab.test.js'],
    ['const s = http.createServer(h).listen({ port: 3000 });', 'lab.test.js'],
    ['srv.listen(PORT);', 'lab.test.js'],
    ['const p = await libre();\nsrv.listen(p, "127.0.0.1");', 'lab.test.js'],          // elegido antes, con cualquier nombre
    ['srv.listen(opciones.n);', 'lab.test.js'],
    ['srv.listen({ port: n });', 'lab.test.js'],
    ["srv.listen(\n  8080,\n  '127.0.0.1',\n);", 'lab.test.js'],                       // el puerto, en el renglón de abajo
    ["node -e 'require(\"net\").createServer(()=>{}).listen(+process.argv[1],\"127.0.0.1\")' \"$PORT\" &", 'lab.test.sh'],
  ]) {
    assert.deepStrictEqual(da(texto, ruta), ['puerto'], `no vio: ${texto}`);
  }
  // el renglón: el de la llamada que abre
  assert.strictEqual(regla().faltas("const a = 1;\nconst b = 2;\nserver.listen(8080);", 'lab.test.js').puertoLine, 3);
  for (const [texto, ruta] of [
    ["server.listen(0, '127.0.0.1', () => res(server.address().port));", 'lab.test.js'],
    ['server.listen();', 'lab.test.js'],
    ['server.listen(sockPath);', 'lab.test.js'],
    ["server.listen(path.join(dir, 's.sock'));", 'lab.test.js'],
    ["server.listen('/var/run/x.sock');", 'lab.test.js'],
    ['server.listen(ruta, r);', 'lab.test.js'],
    ['server.listen(() => listo());', 'lab.test.js'],
    ["server.listen(\n  0,\n  '127.0.0.1',\n);", 'lab.test.js'],
    ['server.listen({ port: 0, host: "127.0.0.1" });', 'lab.test.js'],
    ['const port = srv.address().port; http.get({ port, path: "/" });', 'lab.test.js'],
    ['// antes hacía server.listen(8080)', 'lab.test.js'],
    ['# server.listen(8080) en un comentario', 'lab.test.sh'],
    ['// puerto-fijo: el puerto 9 de descarte, que nunca contesta\nconst dead = "http://127.0.0.1:9"; s.listen(9);', 'lab.test.js'],
  ]) {
    assert.deepStrictEqual(da(texto, ruta), [], `vio de más: ${texto}`);
  }
});

test('T14 Reglas_TmpDeLaMaquina_Frena @story-10.33 @ac-13', () => {
  for (const [texto, ruta] of [
    ["fs.writeFileSync('/tmp/x', 'hola');", 'lab.test.js'],
    ['cd /tmp && ls', 'lab.test.sh'],
    ["const dir = path.join(os.tmpdir(), 'fijo');", 'lab.test.js'],
    ['BASE="$(mktemp -d /tmp/tycon-terceros.XXXXXX)"', 'lab.test.sh'],
    ["const d = os.tmpdir() + '/fijo';", 'lab.test.js'],
    ['const d = `${os.tmpdir()}/fijo`;', 'lab.test.js'],
  ]) {
    assert.deepStrictEqual(da(texto, ruta), ['tmp'], `no vio: ${texto}`);
  }
  assert.strictEqual(regla().faltas("const a = 1;\nconst d = path.join(os.tmpdir(), 'fijo');", 'lab.test.js').tmpLine, 2);
  for (const [texto, ruta] of [
    ["const d = fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));", 'lab.test.js'],
    ["const d = await fsp.mkdtemp(path.join(os.tmpdir(), 'x-'));", 'lab.test.js'],
    ['// tmp-de-la-maquina: la prueba mira que el guion rechace /tmp\nconst r = guion("/tmp/x");', 'lab.test.js'],
    ['// antes escribía en /tmp/x', 'lab.test.js'],
    ['# un /tmp en un comentario', 'lab.test.sh'],
    ['BASE="$(mktemp -d "${TMPDIR:-/tmp}/lab.XXXXXX")"', 'lab.test.sh'],
    ['const d = fs.mkdtempSync(path.join(os.tmpdir(), `x-${process.pid}-`));', 'lab.test.js'],
  ]) {
    assert.deepStrictEqual(da(texto, ruta), [], `vio de más: ${texto}`);
  }
});

test('T15 Reglas_RelojDePared_Frena @story-10.33 @ac-14', () => {
  for (const [texto, ruta] of [
    ['const t0 = performance.now(); corre(); assert.ok(performance.now() - t0 < 3000);', 'lab.test.js'],
    ['const t0 = Date.now(); corre(); const ms = Date.now() - t0;', 'lab.test.js'],
    ['const t = process.hrtime.bigint();', 'lab.test.js'],
    ['inicio=$SECONDS; corre; [ $((SECONDS - inicio)) -lt 3 ]', 'lab.test.sh'],
    ['const hasta = Date.now() + 5000; while (Date.now() < hasta) mirar();', 'lab.test.js'],
    ['t0=$(date +%s)', 'lab.test.sh'],
    ["ms() { node -e 'console.log(Date.now())'; }", 'lab.test.sh'],
  ]) {
    assert.deepStrictEqual(da(texto, ruta), ['reloj'], `no vio: ${texto}`);
  }
  assert.strictEqual(regla().faltas('const a = 1;\nconst b = 2;\nconst t0 = performance.now();', 'lab.test.js').relojLine, 3);
  for (const [texto, ruta] of [
    ["const { tiempoDeProcesador } = require('./lib/time-budget.js');\nconst ms = tiempoDeProcesador(() => corre());", 'lab.test.js'],
    ['// reloj: mide que el tope de reloj del instalador corte\nconst t0 = Date.now(); corre(); const ms = Date.now() - t0;', 'lab.test.js'],
    ['const hoy = Date.now();', 'lab.test.js'],
    ['const marca = { at: Date.now() };', 'lab.test.js'],
    ['const f = () => Date.now();', 'lab.test.js'],
    ['const hace = (ms) => new Date(Date.now() - ms).toISOString();', 'lab.test.js'],
    ['// antes medía performance.now() - t0', 'lab.test.js'],
  ]) {
    assert.deepStrictEqual(da(texto, ruta), [], `vio de más: ${texto}`);
  }
});

test('T15b Reglas_Declaracion_SoloAlPrincipioDeUnComentarioYConMotivo @story-10.33 @ac-12 @ac-13 @ac-14', () => {
  // un comentario cualquiera que dice «el reloj: …» no exime
  assert.deepStrictEqual(da('// el reloj: lo mide la máquina\nconst t0 = performance.now();'), ['reloj']);
  // sin motivo no vale
  assert.deepStrictEqual(da('// reloj:\nconst t0 = performance.now();'), ['reloj']);
  // en un texto del código no vale
  assert.deepStrictEqual(da("const n = 'puerto-fijo: no';\nserver.listen(8080);"), ['puerto']);
  // cada declaración exime sólo su regla
  assert.deepStrictEqual(da("// puerto-fijo: el 9 de descarte\nserver.listen(9);\nconst t0 = performance.now();"), ['reloj']);
  // en shell, con #
  assert.deepStrictEqual(da('# tmp-de-la-maquina: el guion rechaza /tmp\ncd /tmp && ls', 'lab.test.sh'), []);
});

/** Las pruebas del repo: los .js y .sh que la regla mira, en `scripts/` y `skills/`. */
function pruebas(dir, esPrueba, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) pruebas(p, esPrueba, out);
    else if (esPrueba(relativa(p))) out.push(p);
  }
  return out;
}
const delRepo = () => ['scripts', 'skills'].filter((c) => fs.existsSync(path.join(RAIZ, c)))
  .flatMap((c) => pruebas(path.join(RAIZ, c), regla().isTestFile))
  .map((f) => ({ rel: relativa(f), text: fs.readFileSync(f, 'utf8') }));

test('T16 Reglas_LineaDeBase_SoloBaja @story-10.33 @ac-15', () => {
  const r = regla();
  assert.ok(fs.existsSync(path.join(RAIZ, r.BASELINES[0])), `falta ${r.BASELINES[0]}`);
  const listas = r.readBaselinesFromDisk(RAIZ);
  for (const l of listas) {
    for (const k of r.REGLAS) assert.deepStrictEqual(l[k], [...new Set(l[k])].sort(), `${l.file}: «${k}» va ordenada y sin repetidos`);
  }
  // el repo real: ninguna prueba nueva rompe una regla, y ninguna de la lista ya cumple
  const archivos = delRepo();
  assert.ok(archivos.length > 100, `pocas pruebas (${archivos.length}): no miré lo que debía`);
  const real = r.revisarRepo(archivos, listas, (rel) => fs.existsSync(path.join(RAIZ, rel)));
  assert.deepStrictEqual(real.nuevas, [], `rompen una regla y no están en la lista:\n  ${real.nuevas.join('\n  ')}`);
  assert.deepStrictEqual(real.sobran, [], `sacalas de la lista, que sólo guarda las que no cumplen:\n  ${real.sobran.join('\n  ')}`);
  // una copia: una prueba nueva que abre un puerto fijo da rojo; una de la lista que ya cumple pide salir
  const lista = [{ file: 'base.json', puerto: ['vieja.test.js'], tmp: [], reloj: [] }];
  const copia = r.revisarRepo([
    { rel: 'scripts/tests/nueva.test.js', text: 'server.listen(8080);' },
    { rel: 'vieja.test.js', text: 'server.listen(0);' },
  ], lista, () => true);
  assert.deepStrictEqual(copia.nuevas, ['scripts/tests/nueva.test.js:1: puerto']);
  assert.deepStrictEqual(copia.sobran, ['vieja.test.js: ya cumple «puerto» y sigue en base.json']);
  // una de la lista que ya no existe también pide salir
  const ida = r.revisarRepo([], lista, () => false);
  assert.deepStrictEqual(ida.sobran, ['vieja.test.js: ya no existe y sigue en base.json («puerto»)']);
});

test('T24 Reglas_ArchivosDeLasFichas_FueraDeLaBase @story-10.33 @ac-15 @ac-17 @ac-18 @ac-20', () => {
  const r = regla();
  const nombradas = r.readBaselinesFromDisk(RAIZ).flatMap((l) => r.REGLAS.flatMap((k) => l[k]));
  for (const f of ['scripts/tests/install-third-party.test.sh', 'skills/tycon-pipeline/scripts/tests/hunter-lab.test.js',
    'scripts/tests/npm-package.test.js']) {
    assert.ok(!nombradas.includes(f), `${f} sigue en la línea de base: sus pruebas tienen la forma única`);
    assert.deepStrictEqual(da(fs.readFileSync(path.join(RAIZ, f), 'utf8'), f), [], `${f} rompe una regla`);
  }
});
