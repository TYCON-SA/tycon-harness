#!/usr/bin/env node
'use strict';
// resumed-sessions.test.js — el registro de retomadas: qué sesión retomó a cuál (@story-10.34).
//
// `coordination.js relaunch` relanza una sesión parada; retomada con otro modelo vuelve con otro número. El registro
// anota esa cadena (S1 → S2 → S3) para que la retomada se quede con el trabajo de la vieja sin adoptar nada a mano. Un
// registro ambiguo (una sesión retomada por dos) no lo sigue nadie: la toma queda para la clave del trabajo.
//
// Correr: node --test scripts/tests/resumed-sessions.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const R = require(path.join(__dirname, '..', 'lib', 'resumed-sessions.js'));

const estado = () => fs.mkdtempSync(path.join(os.tmpdir(), 'resumed-'));

test('Retomadas_SeAnotanYSeLeenEnCadena (@story-10.34)', () => {
  const dir = estado();
  try {
    assert.deepStrictEqual(R.vigenteDe(dir, 'S1'), { vigente: 'S1' }, 'sin registro, la vigente es ella misma');
    assert.strictEqual(R.retomadaDe(dir, 'S2'), null);
    assert.strictEqual(R.anotarRetomada(dir, { de: 'S1', a: 'S2', por: 'COORD', cwd: '/x' }).ok, true);
    assert.strictEqual(R.anotarRetomada(dir, { de: 'S2', a: 'S3', por: 'COORD', cwd: '/x' }).ok, true);
    assert.strictEqual(R.retomadaDe(dir, 'S3'), 'S2');
    assert.strictEqual(R.retomadaDe(dir, 'S2'), 'S1');
    assert.deepStrictEqual(R.anteriores(dir, 'S3'), ['S2', 'S1']);
    assert.deepStrictEqual(R.vigenteDe(dir, 'S1'), { vigente: 'S3' });
    assert.deepStrictEqual(R.vigenteDe(dir, 'S2'), { vigente: 'S3' });
    const fila = fs.readFileSync(path.join(dir, 'coordination', 'resumed.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))[0];
    assert.deepStrictEqual([fila.de, fila.a, fila.por, fila.cwd], ['S1', 'S2', 'COORD', '/x']);
    assert.ok(fila.ts);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Retomadas_AmbiguaOCiclo_NoSeSiguen (@story-10.34)', () => {
  const dir = estado();
  try {
    R.anotarRetomada(dir, { de: 'S1', a: 'S2', por: 'C', cwd: '/x' });
    R.anotarRetomada(dir, { de: 'S1', a: 'S9', por: 'C', cwd: '/x' });
    const v = R.vigenteDe(dir, 'S1');
    assert.strictEqual(v.vigente, null);
    assert.match(v.ambigua, /S2.*S9|S9.*S2/);
    // un ciclo no cuelga ni inventa una vigente
    const dir2 = estado();
    R.anotarRetomada(dir2, { de: 'A', a: 'B', por: 'C', cwd: '/x' });
    R.anotarRetomada(dir2, { de: 'B', a: 'A', por: 'C', cwd: '/x' });
    assert.strictEqual(R.vigenteDe(dir2, 'A').vigente, null);
    assert.ok(R.anteriores(dir2, 'A').length <= 2);
    fs.rmSync(dir2, { recursive: true, force: true });
    // una fila rota no tumba el lector
    fs.appendFileSync(path.join(dir, 'coordination', 'resumed.jsonl'), '{ roto\n');
    assert.strictEqual(R.retomadaDe(dir, 'S2'), 'S1');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Retomadas_DatosQueFaltan_NoSeAnotan (@story-10.34)', () => {
  const dir = estado();
  try {
    assert.strictEqual(R.anotarRetomada(dir, { de: 'S1', a: '', por: 'C' }).ok, false);
    assert.strictEqual(R.anotarRetomada(dir, { de: 'S1', a: 'S1', por: 'C' }).ok, false, 'una sesión no se retoma a sí misma');
    // sin poder escribir, lo dice
    const archivo = path.join(dir, 'coordination');
    fs.writeFileSync(archivo, 'no soy una carpeta');
    const r = R.anotarRetomada(dir, { de: 'S1', a: 'S2', por: 'C', cwd: '/x' });
    assert.strictEqual(r.ok, false);
    assert.ok(r.motivo);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 🔴 Falla con: un registro que está y no se puede leer se tomaba como «no hubo retomadas», sin rastro: la reserva
// quedaba a nombre de la sesión parada y la retomada sin su camino corto
test('Retomadas_RegistroIlegible_NoEsQueNoHuboYSeDice (@story-10.34)', () => {
  const dir = estado();
  try {
    assert.deepStrictEqual([...R.leer(dir)], [], 'sin archivo, ninguna');
    assert.strictEqual(R.leer(dir).problema, undefined, 'sin archivo no hay problema');
    // el registro es una carpeta: está, y no se lee
    fs.mkdirSync(path.join(dir, 'coordination', 'resumed.jsonl'), { recursive: true });
    const filas = R.leer(dir);
    assert.strictEqual(filas.length, 0);
    assert.match(String(filas.problema), /no pude leer el registro de retomadas/);
    // la toma por la cadena lo dice en lugar de callar
    const toma = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-take.js'));
    assert.match(String((toma.tomarPorLaCadena(dir, 'S2') || {}).motivo), /no pude leer el registro de retomadas/);
    // el portón, que lee con la toma, no lo puede mostrar: queda anotado, una vez aunque lea dos
    const IO = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js'));
    assert.strictEqual(IO.readAdhoc(dir, 'S2', { tomar: true }), null);
    assert.strictEqual(IO.readAdhoc(dir, 'S2', { tomar: true }), null);
    assert.match(JSON.parse(fs.readFileSync(path.join(dir, 'adhoc', 'S2.json.toma-negada'), 'utf8')).motivo, /no pude leer el registro de retomadas/);
    const negadas = fs.readFileSync(path.join(dir, 'adhoc.log'), 'utf8').split('\n').filter((l) => l.includes('ADHOC_TAKE_REFUSED'));
    assert.strictEqual(negadas.length, 1, 'una vez, no en cada lectura');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
