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
const NA = require('./lib/no-access.js');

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

// 🔴 Falla con: con el registro de más de 256 KB, si el corte de la cola caía justo al principio de un renglón, ese
// renglón entero se descartaba como cortado, y la retomada que anotaba no existía (pase adversarial, orden)
test('Retomadas_ColaCortadaEnElBorde_NoPierdeUnRenglonEntero (@story-10.34)', () => {
  const dir = estado();
  try {
    const f = path.join(dir, 'coordination', 'resumed.jsonl');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const fila = (de, a) => {
      const base = JSON.stringify({ de, a, por: 'C', cwd: '/x', ts: '2026-12-19T00:00:00Z', r: '' });
      return `${JSON.stringify({ de, a, por: 'C', cwd: '/x', ts: '2026-12-19T00:00:00Z', r: 'x'.repeat(127 - base.length) })}\n`;
    };
    const una = fila('A000', 'B000');
    assert.strictEqual(Buffer.byteLength(una), 128);
    // 2053 renglones de 128 bytes: la cola de 256 KB empieza justo en el renglón 6, que es el que importa
    const filas = [];
    for (let i = 0; i < 2053; i += 1) filas.push(i === 5 ? fila('VIEJA000', 'NUEVA000') : fila(`R${String(i).padStart(4, '0')}`, `S${String(i).padStart(4, '0')}`));
    fs.writeFileSync(f, filas.join(''));
    assert.strictEqual(R.leer(dir).length, 2048);
    assert.strictEqual(R.retomadaDe(dir, 'NUEVA000'), 'VIEJA000');
    // cortada a mitad de un renglón (el último, un byte más largo, corre el corte), ése sí se descarta
    fs.writeFileSync(f, `${filas.join('')}${fila('ULTI0000', 'ULTI0001').replace('"}\n', 'x"}\n')}`);
    assert.strictEqual(R.leer(dir).length, 2047);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 🔴 Falla con: un registro que está y no se puede leer se tomaba como «no hubo retomadas», sin rastro: la reserva
// quedaba a nombre de la sesión parada y la retomada sin su camino corto
// El registro está y no se deja leer. En Mac y Linux pasa a ser una carpeta con su nombre (leerla da EISDIR), también
// como root. En Windows una carpeta se abre y se lee vacía: ahí se niega con los permisos, que no frenan como
// administrador con el privilegio de respaldo.
const REGISTRO_POR_PERMISO = process.platform === 'win32';
test('Retomadas_RegistroIlegible_NoEsQueNoHuboYSeDice (@story-10.34)', { skip: REGISTRO_POR_PERMISO && !NA.frenan() && NA.SIN_FRENO }, () => {
  const dir = estado();
  try {
    assert.deepStrictEqual([...R.leer(dir)], [], 'sin archivo, ninguna');
    assert.strictEqual(R.leer(dir).problema, undefined, 'sin archivo no hay problema');
    const registro = path.join(dir, 'coordination', 'resumed.jsonl');
    fs.mkdirSync(path.dirname(registro), { recursive: true });
    fs.writeFileSync(registro, `${JSON.stringify({ de: 'S1', a: 'S2' })}\n`);
    if (REGISTRO_POR_PERMISO) NA.sinLecturaPorPermiso(registro); else NA.sinLectura(registro);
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
  } finally {
    NA.devolver(path.join(dir, 'coordination', 'resumed.jsonl'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Retomadas_LecturaEntera_VeLaPrimeraRetomadaDeUnRegistroLargo @story-10.34 @ac-10', (t) => {
  // el click heredado lee el registro entero: una retomada vieja que la cola ya no ve no puede esconder a otra sesión
  // que también retomó a S1, ni dejar sin cadena a la que la retomó
  const st = estado();
  t.after(() => fs.rmSync(st, { recursive: true, force: true }));
  R.anotarRetomada(st, { de: 'S1', a: 'S2' });
  const relleno = `${JSON.stringify({ ts: '2026-12-19T12:00:00.000Z', de: 'X0', a: 'Y0', por: 'c', cwd: null, nota: 'x'.repeat(200) })}\n`;
  fs.appendFileSync(R.archivoDe(st), relleno.repeat(Math.ceil((300 * 1024) / relleno.length)));
  R.anotarRetomada(st, { de: 'S1', a: 'S4' });
  // con la cola, S1 → S2 quedó afuera: S4 parece la única
  assert.deepStrictEqual(R.vigenteDe(st, 'S1'), { vigente: 'S4' });
  const entero = R.leer(st, { entero: true });
  assert.ok(!entero.problema);
  assert.ok(R.vigenteDe(st, 'S1', entero).ambigua, 'con el registro entero se ve que S1 tiene dos retomadas');
  assert.deepStrictEqual(R.anteriores(st, 'S2', entero), ['S1']);
});

test('Retomadas_LecturaEntera_UnRenglonRotoNoSeSigue @story-10.34 @ac-10', (t) => {
  // un renglón cortado puede ser una retomada que no se ve: quien decide con el registro entero no lo sigue
  const st = estado();
  t.after(() => fs.rmSync(st, { recursive: true, force: true }));
  R.anotarRetomada(st, { de: 'S1', a: 'S2' });
  fs.appendFileSync(R.archivoDe(st), '{"ts":"2026-12-19T12:00:00.000Z","de":"S1","a":"S4"\n');
  const entero = R.leer(st, { entero: true });
  assert.match(String(entero.problema), /no se entienden/);
  assert.strictEqual(entero.length, 0);
  // la cola de siempre lo saltea, como antes
  assert.deepStrictEqual(R.leer(st).map((r) => [r.de, r.a]), [['S1', 'S2']]);
});
