'use strict';
// brakes-week.test.js — the brakes of the week across the team's machines, from the downloaded mailbox (T-1468).
// Every case builds a toy mailbox folder with a few machines and asks scripts/tools/brakes-week.js about it with --dir.
// Nothing here reads the real HOME or the real mailbox.
// stable-data: every row carries a fixed date and the runs pass a fixed --now.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require('../lib/lab-home.js');

const TOOL = path.join(__dirname, '..', 'tools', 'brakes-week.js');
const NOW = '2026-12-17T12:00:00.000Z';
const H = (n) => String(n).repeat(64).slice(0, 64);

/**
 * A toy mailbox: `{ <folder>: { platform, version, day, frenos: [rows] | null, huella? } }`. `machine_id` has the shape
 * upload-runs.js writes, `{ fingerprint }`: two folders of one machine share it.
 */
function buzon(t, maquinas) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [nombre, m] of Object.entries(maquinas)) {
    const reg = path.join(dir, nombre, 'registros');
    fs.mkdirSync(reg, { recursive: true });
    fs.writeFileSync(path.join(reg, 'place.json'), JSON.stringify({ schema: 1, day: m.day, platform: m.platform, machine_id: { fingerprint: m.huella || `huella-${nombre}` }, install: { version: m.version } }));
    fs.writeFileSync(path.join(reg, 'cobertura.json'), JSON.stringify({ esquema: 1, fecha: m.day, fuentes: { frenos: m.frenos ? { estado: 'medido' } : { estado: 'no_medido' } } }));
    if (m.frenos) fs.writeFileSync(path.join(reg, 'frenos.jsonl.gz'), zlib.gzipSync(m.frenos.map((r) => JSON.stringify(r)).join('\n') + '\n'));
  }
  // a folder with only runs (no registros) is not a machine with brakes
  fs.mkdirSync(path.join(dir, 'solo-corridas'));
  return dir;
}

const correr = (dir, ...args) => spawnSync(process.execPath, [TOOL, '--dir', dir, '--now', NOW, ...args], { encoding: 'utf8', timeout: 20000 });
const fila = (ts, freno, regla, veredicto, sha, extra = {}) => ({ ts, freno, regla, veredicto, sha256: sha, sesion: 's1', ...extra });

test('T1 BrakesWeek_CountsBlocksByRuleAndSystem @T-1468 — bloqueos, máquinas, comandos, insistidos y después con firma', (t) => {
  const frenosMac = [
    fila('2026-12-15T10:00:00Z', 'on-bash-write-gate', 'historia-por-consola', 'bloqueo', H(1)),
    fila('2026-12-15T10:01:00Z', 'on-bash-write-gate', 'historia-por-consola', 'bloqueo', H(1)),
    fila('2026-12-15T10:02:00Z', 'on-bash-write-gate', 'historia-por-consola', 'bloqueo', H(2)),
    fila('2026-12-15T10:03:00Z', 'safety-guard', 'ESC-C3', 'bloqueo', H(3), { motivo: 'firma-fuera-de-la-ventana' }),
    fila('2026-12-15T10:04:00Z', 'safety-guard', 'ESC-C3', 'escape', H(3), { via: 'click' }),
    fila('2026-12-15T10:05:00Z', 'on-bash-write-gate', 'escritura', 'paso', H(9)),
    // fuera de la ventana: no cuenta
    fila('2026-11-01T10:00:00Z', 'on-bash-write-gate', 'historia-por-consola', 'bloqueo', H(4)),
  ];
  const dir = buzon(t, {
    'mac-uno': { platform: 'darwin', version: '2026.12.17.1', day: '2026-12-17', frenos: frenosMac, huella: 'huella-mac-uno' },
    // la misma máquina con su nombre viejo trae las mismas líneas y la misma huella: cuentan una vez, y es una máquina
    'mac-uno-viejo': { platform: 'darwin', version: '2026.12.17.1', day: '2026-12-17', frenos: frenosMac, huella: 'huella-mac-uno' },
    // una carpeta sin noticias en un mes no entra en la cuenta de máquinas
    'mac-de-octubre': { platform: 'darwin', version: '2026.10.01.1', day: '2026-10-01', frenos: [] },
  });
  const r = correr(dir, '--json');
  assert.strictEqual(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.strictEqual(j.dias, 7);
  const consola = j.filas.find((f) => f.regla === 'historia-por-consola');
  assert.deepStrictEqual({ b: consola.bloqueos, c: consola.comandos, i: consola.repetidos, f: consola.conFirma }, { b: 3, c: 2, i: 1, f: 0 });
  const esc = j.filas.find((f) => f.regla === 'ESC-C3');
  assert.deepStrictEqual({ b: esc.bloqueos, f: esc.conFirma, m: esc.motivo, s: esc.sistema, v: esc.versiones }, { b: 1, f: 1, m: 'firma-fuera-de-la-ventana', s: 'darwin', v: ['2026.12.17.1'] });
  assert.ok(!j.filas.some((f) => f.regla === 'escritura'), 'lo que pasó no es un bloqueo');
  // en texto: la cabecera, la fila, y lo que el registro no puede decir
  const txt = correr(dir).stdout;
  assert.match(txt, /^Frenos de los últimos 7 días: 4 bloqueo\(s\) en 1 máquina\(s\) con su registro\./);
  assert.match(txt, /historia-por-consola \(on-bash-write-gate\) · macOS · 3 · 1 · 2 · 1 · 0 · 2026\.12\.17\.1/);
  assert.match(txt, /el registro no dice cuál/);
});

test('T2 BrakesWeek_FlagsARuleThatBlocksMuchMoreOnOneSystem @T-1468 — la forma de un freno que lee mal en Windows', (t) => {
  const muchas = (sistema, bloqueos, pasos) => [
    ...Array.from({ length: bloqueos }, (_, i) => fila(`2026-12-16T10:${String(i).padStart(2, '0')}:00Z`, 'on-bash-write-gate', 'carril', 'bloqueo', `${sistema}-b-${i}`)),
    ...Array.from({ length: pasos }, (_, i) => fila(`2026-12-16T11:${String(i % 60).padStart(2, '0')}:${String(Math.floor(i / 60)).padStart(2, '0')}Z`, 'on-bash-write-gate', 'escritura', 'paso', `${sistema}-p-${i}`)),
  ];
  const dir = buzon(t, {
    win: { platform: 'win32', version: '2026.12.17.2', day: '2026-12-17', frenos: muchas('w', 8, 12) },
    mac: { platform: 'darwin', version: '2026.12.17.1', day: '2026-12-17', frenos: muchas('m', 2, 98) },
  });
  const j = JSON.parse(correr(dir, '--json').stdout);
  const win = j.filas.find((f) => f.sistema === 'win32' && f.regla === 'carril');
  const mac = j.filas.find((f) => f.sistema === 'darwin' && f.regla === 'carril');
  assert.strictEqual(win.muchoMasEnEsteSistema, true, '8 de 20 en Windows contra 2 de 100 en macOS');
  assert.strictEqual(mac.muchoMasEnEsteSistema, false);
  assert.match(correr(dir).stdout, /carril \(on-bash-write-gate\) · Windows · 8 .*← mucho más en Windows/);
  // con pocas decisiones del otro lado no hay con qué comparar
  const poco = buzon(t, {
    win: { platform: 'win32', version: 'v', day: '2026-12-17', frenos: muchas('w', 8, 12) },
    mac: { platform: 'darwin', version: 'v', day: '2026-12-17', frenos: muchas('m', 0, 5) },
  });
  assert.strictEqual(JSON.parse(correr(poco, '--json').stdout).filas.find((f) => f.regla === 'carril').muchoMasEnEsteSistema, false);
});

test('T3 BrakesWeek_SaysWhatItDoesNotKnow @T-1468 — sin noticias, sin medir y carpetas viejas no son cero', (t) => {
  const dir = buzon(t, {
    callada: { platform: 'win32', version: 'v1', day: '2026-12-12', frenos: [fila('2026-12-12T10:00:00Z', 'safety-guard', 'ESC-C1', 'bloqueo', H(1))] },
    'sin-medir': { platform: 'darwin', version: 'v1', day: '2026-12-17', frenos: null },
    vieja: { platform: 'darwin', version: 'v0', day: '2026-10-01', frenos: [] },
  });
  const r = correr(dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Sin noticias en los últimos 2 días \(de éstas no se sabe\): callada \(2026-12-12\)\./);
  assert.match(r.stdout, /No midieron sus frenos: sin-medir \(no los midió\)\./);
  assert.match(r.stdout, /1 carpeta\(s\) sin noticias en 30 días/);
  // el bloqueo de la callada, dentro de la ventana, cuenta igual
  assert.match(r.stdout, /ESC-C1 \(safety-guard\) · Windows · 1 · 1 · 1 · 0 · 0 · v1/);
});

test('T4 BrakesWeek_NoBlocksAndBadUse @T-1468 — ningún bloqueo sale 0; sin buzón o con un argumento roto, 2', (t) => {
  const vacio = buzon(t, { mac: { platform: 'darwin', version: 'v', day: '2026-12-17', frenos: [fila('2026-12-17T10:00:00Z', 'on-bash-write-gate', 'escritura', 'paso', H(1))] } });
  const r = correr(vacio);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Frenos de los últimos 7 días: ningún bloqueo en 1 máquina\(s\)/);
  const sin = spawnSync(process.execPath, [TOOL, '--dir', path.join(vacio, 'no-esta'), '--now', NOW], { encoding: 'utf8' });
  assert.strictEqual(sin.status, 2);
  assert.match(sin.stderr, /no está el buzón bajado/);
  assert.strictEqual(correr(vacio, '--days', '0').status, 2);
  assert.strictEqual(correr(vacio, '--bogus').status, 2);
});

// One machine with two folders (an old name and the new one): the block in one, the same block and its signature five
// minutes later in the other. The signature counts whatever order the folders are read in.
// 🔴 Fails with: signatures gathered per folder while repeated rows are skipped across the machine's folders.
test('T5 BrakesWeek_SignatureCountsAcrossFoldersOfOneMachine @T-1468 — el orden de las carpetas no cambia «después con firma»', () => {
  const { contar } = require(TOOL);
  const bloqueo = fila('2026-12-16T10:00:00.000Z', 'safety-guard', 'GIT-C6', 'bloqueo', H(7));
  const firma = fila('2026-12-16T10:05:00.000Z', 'safety-guard', 'GIT-C6', 'escape', H(7));
  const maquina = (carpeta, filas) => ({ carpeta, id: 'huella-mbp', sistema: 'darwin', version: '1.0.0', dia: '2026-12-17', frenos: { filas } });
  const vieja = maquina('dev-mbp', [bloqueo]);
  const nueva = maquina('dev-mbp-a1b2', [bloqueo, firma]);
  const ventana = { desde: Date.parse('2026-12-10T12:00:00.000Z'), hasta: Date.parse(NOW) };
  for (const orden of [[vieja, nueva], [nueva, vieja]]) {
    const r = contar(orden, ventana);
    assert.strictEqual(r.filas.length, 1, JSON.stringify(r.filas));
    assert.strictEqual(r.filas[0].bloqueos, 1, 'la línea repetida en las dos carpetas cuenta una vez');
    assert.strictEqual(r.filas[0].conFirma, 1, `leídas ${orden.map((m) => m.carpeta).join(' y ')}: el bloqueo pasó después con firma`);
    assert.strictEqual(r.maquinas, 1);
  }
});

// What another machine wrote is data: the register is decompressed with a cap, a broken line is counted and said, a
// machine that does not say its day is listed with what is not known, and the summary has no control characters.
// 🔴 Fails with: gunzip without a cap, broken lines dropped silently, an undated machine hidden among the old folders, or
// a rule printed as it came.
test('T6 BrakesWeek_TreatsWhatOtherMachinesWroteAsData @T-1468 — tope, líneas rotas, sin fecha y texto limpio', (t) => {
  const { leerFrenos, contar, texto } = require(TOOL);
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw6-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const gz = path.join(dir, 'frenos.jsonl.gz');
  const buena = fila('2026-12-16T10:00:00.000Z', 'safety-guard', 'GIT-C6\u001b[2J\u202eregla', 'bloqueo', H(8), { motivo: 'x'.repeat(500) });
  fs.writeFileSync(gz, zlib.gzipSync(`${JSON.stringify(buena)}\n{rota\n"un texto"\n`));
  assert.deepStrictEqual(leerFrenos(gz, { maximo: 64 }), { filas: [], problema: 'el registro pasa el tope' });
  const leidas = leerFrenos(gz);
  assert.strictEqual(leidas.filas.length, 1);
  assert.strictEqual(leidas.rotas, 2, 'las dos líneas que no son un registro se cuentan');
  const ventana = { desde: Date.parse('2026-12-10T12:00:00.000Z'), hasta: Date.parse(NOW) };
  const r = contar([
    { carpeta: 'con-rotas', id: 'h1', sistema: 'darwin', version: '1.0.0\u0007', dia: '2026-12-17', frenos: leidas },
    { carpeta: 'sin-fecha', id: 'h2', sistema: 'linux', version: null, dia: null, frenos: { filas: [] } },
  ], ventana);
  assert.deepStrictEqual(r.noMedidas.map((m) => [m.maquina, m.motivo]), [['sin-fecha', 'no dice de qué día es']]);
  assert.strictEqual(r.viejas, 0, 'sin fecha no es vieja: no se sabe');
  assert.deepStrictEqual(r.conLineasRotas, [{ maquina: 'con-rotas', rotas: 2 }]);
  const out = texto(r, { dias: 7 });
  assert.doesNotMatch(out, /[\u0000-\u0009\u000b-\u001f\u007f\u202e]/, 'el resumen no lleva caracteres de control');
  assert.match(out, /GIT-C6 \[2J regla/);
  assert.doesNotMatch(out, /x{200}/, 'un texto largo de otra máquina se corta');
  assert.match(out, /Líneas del registro que no se pudieron leer \(no entran en la cuenta\): con-rotas \(2\)/);
  assert.match(out, /No midieron sus frenos: sin-fecha \(no dice de qué día es\)/);
  // ninguna máquina con su registro no es «ningún bloqueo»
  assert.match(texto(contar([], ventana), { dias: 7 }), /ninguna máquina con su registro en el buzón, así que de los frenos no se sabe nada/);
});

// 🔴 Fails with: the default folder fixed at the state folder, so with TYCON_MAILBOX_DIR set the download writes to one
// folder and this view reads a stale copy in another, without a word.
test('T7 BrakesWeek_ReadsTheFolderTheDownloadWrites @T-1595 — TYCON_MAILBOX_DIR', (t) => {
  const { carpetaPorOmision } = require(TOOL);
  const casa = casaDePrueba('bw7');
  t.after(() => casa.limpiar());
  const home = casa.home;
  const fresco = buzon(t, { 'mac-1': { platform: 'darwin', version: '1.0.0', day: '2026-12-17', frenos: [fila('2026-12-16T10:00:00.000Z', 'safety-guard', 'GIT-C6', 'bloqueo', H(1))] } });
  assert.strictEqual(carpetaPorOmision({ home, env: { TYCON_MAILBOX_DIR: fresco } }), fresco);
  assert.match(carpetaPorOmision({ home, env: {} }), /corridas-buzon$/, 'sin la variable, la de la carpeta del estado');
  // the stale copy in the state folder must not be what the run reads
  const viejo = carpetaPorOmision({ home, env: {} });
  fs.mkdirSync(viejo, { recursive: true });
  const env = { ...casa.env, TYCON_MAILBOX_DIR: fresco };
  const r = spawnSync(process.execPath, [TOOL, '--now', NOW, '--json'], { encoding: 'utf8', timeout: 20000, env });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.maquinas, 1, 'leyó la carpeta de la variable, no la copia vieja');
  assert.strictEqual(out.filas[0].bloqueos, 1);
});

// 🔴 Fails with: the folders in readdirSync order and tied rows sorted only by rule, so two machines (or two file
// systems) print the same week in a different order.
test('T8 BrakesWeek_SameOrderOnEveryMachine @T-1595 — carpetas y filas empatadas', (t) => {
  const { maquinasDe, contar } = require(TOOL);
  const dir = buzon(t, {
    'b-mac': { platform: 'darwin', version: '1.0.0', day: '2026-12-10', frenos: [fila('2026-12-09T10:00:00.000Z', 'safety-guard', 'GIT-C6', 'bloqueo', H(1))] },
    'a-lin': { platform: 'linux', version: '1.0.0', day: '2026-12-10', frenos: [fila('2026-12-09T10:00:00.000Z', 'write-gate', 'GIT-C6', 'bloqueo', H(2))] },
  });
  const original = fs.readdirSync;
  const alReves = (...a) => original(...a).reverse();
  t.mock.method(fs, 'readdirSync', alReves);
  const maquinas = maquinasDe(dir);
  t.mock.restoreAll();
  assert.deepStrictEqual(maquinas.map((m) => m.carpeta), ['a-lin', 'b-mac'], 'las carpetas en orden de nombre');
  const ventana = { desde: Date.parse('2026-12-01T00:00:00.000Z'), hasta: Date.parse(NOW) };
  const r1 = contar(maquinas, ventana);
  const r2 = contar([...maquinas].reverse(), ventana);
  assert.deepStrictEqual(r1.sinNoticias.map((m) => m.maquina), ['a-lin', 'b-mac']);
  assert.deepStrictEqual(r1.filas.map((f) => f.freno), ['safety-guard', 'write-gate'], 'empate en bloqueos y regla: desempata el freno');
  assert.deepStrictEqual(r2.filas, r1.filas, 'el orden de lectura no cambia las filas');
  const mismo = (sistema, motivo) => ({ carpeta: `${sistema}-${motivo}`, id: `${sistema}-${motivo}`, sistema, version: '1.0.0', dia: '2026-12-17', frenos: { filas: [fila('2026-12-16T10:00:00.000Z', 'safety-guard', 'GIT-C6', 'bloqueo', H(3), { motivo })] } });
  const r3 = contar([mismo('linux', 'b'), mismo('darwin', 'b'), mismo('darwin', 'a')], ventana);
  assert.deepStrictEqual(r3.filas.map((f) => `${f.sistema}/${f.motivo}`), ['darwin/a', 'darwin/b', 'linux/b'], 'después el sistema y el motivo');
});

// 🔴 Fails with: the key that joins repeated lines without the machine, so two machines with the same line at the same
// millisecond count one block.
test('T9 BrakesWeek_SameLineOnTwoMachinesCountsTwice @T-1595 — la clave lleva la máquina', () => {
  const { contar } = require(TOOL);
  const linea = fila('2026-12-16T10:00:00.000Z', 'safety-guard', 'GIT-C6', 'bloqueo', H(4));
  const maquina = (carpeta, id) => ({ carpeta, id, sistema: 'darwin', version: '1.0.0', dia: '2026-12-17', frenos: { filas: [linea] } });
  const ventana = { desde: Date.parse('2026-12-10T12:00:00.000Z'), hasta: Date.parse(NOW) };
  const dos = contar([maquina('mac-1', 'h1'), maquina('mac-2', 'h2')], ventana);
  assert.strictEqual(dos.filas[0].bloqueos, 2, 'dos máquinas, dos bloqueos');
  assert.strictEqual(dos.filas[0].maquinas, 2);
  const una = contar([maquina('mac-viejo', 'h1'), maquina('mac-1', 'h1')], ventana);
  assert.strictEqual(una.filas[0].bloqueos, 1, 'dos carpetas de la misma máquina siguen contando una');
});
