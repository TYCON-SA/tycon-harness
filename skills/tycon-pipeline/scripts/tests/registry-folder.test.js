'use strict';
/**
 * registry-folder — una carpeta en lugar del registro del arnés (gates.log) o de la conversación de una sesión se avisa
 * como que no se pudo leer. En Windows una carpeta se abre sin error, mide 0 y se lee vacía: cada caso corre con las
 * reglas de la máquina y con las de Windows simuladas acá (la carpeta abierta mide 0 y se lee vacía).
 *
 * Los lectores: jsonl-lines.js (openRegularFile, la apertura común), critical-waivers.js (la designación),
 * story-gate-io.js (la firma del camino corto), run-lines.js (los renglones de una ejecución) y signature-list.js (los
 * mensajes de la conversación).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'lib');
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

// la casa de juguete antes de cargar nada: ningún lector mira la casa de la cuenta
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-folder-home-'));
const restoreHome = require(path.join(__dirname, 'lib', 'fake-home.js')).ponerCarpetaPersonal(HOME);
delete process.env.TYCON_HOME;
delete process.env.TYCON_STATE_DIR;

const { openRegularFile } = require(path.join(LIB, 'jsonl-lines.js'));
const waivers = require(path.join(LIB, 'critical-waivers.js'));
const gateIo = require(path.join(LIB, 'story-gate-io.js'));
const runLines = require(path.join(LIB, 'run-lines.js'));
const signatureList = require(path.join(ROOT, 'scripts', 'lib', 'signature-list.js'));

test.after(() => { restoreHome(); fs.rmSync(HOME, { recursive: true, force: true }); });

/** Una carpeta de estado nueva con `gates.log` como carpeta. */
function stateWithFolderLog(t) {
  const dir = fs.mkdtempSync(path.join(HOME, 'state-'));
  fs.mkdirSync(path.join(dir, 'gates.log'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Desde acá hasta el final del caso, una carpeta abierta mide 0 y se lee vacía, como en Windows. */
function likeWindows(t) {
  const realFstat = fs.fstatSync;
  const realRead = fs.readSync;
  const isFolder = (fd) => { try { return realFstat.call(fs, fd).isDirectory(); } catch (_e) { return false; } };
  t.mock.method(fs, 'fstatSync', function fstatLikeWindows(fd, ...rest) {
    const st = realFstat.call(fs, fd, ...rest);
    if (st.isDirectory()) st.size = 0;
    return st;
  });
  t.mock.method(fs, 'readSync', function readLikeWindows(fd, ...rest) {
    return isFolder(fd) ? 0 : realRead.call(fs, fd, ...rest);
  });
}

const MODES = [['la máquina', () => {}], ['Windows', likeWindows]];

test('OpenRegularFile_Folder_FailsWithEISDIR', (t) => {
  const dir = stateWithFolderLog(t);
  const file = path.join(dir, 'real.log');
  fs.writeFileSync(file, 'uno\n');
  for (const [mode, setup] of MODES) {
    t.mock.restoreAll();
    setup(t);
    assert.throws(() => openRegularFile(path.join(dir, 'gates.log')), (e) => e.code === 'EISDIR', mode);
    const { fd, st } = openRegularFile(file);
    try {
      assert.ok(st.isFile(), mode);
      assert.strictEqual(st.size, 4, mode);
    } finally { fs.closeSync(fd); }
    assert.throws(() => openRegularFile(path.join(dir, 'no-existe.log')), (e) => e.code === 'ENOENT', mode);
  }
});

test('Designation_LogIsAFolder_CouldNotRead', (t) => {
  for (const [mode, setup] of MODES) {
    t.mock.restoreAll();
    setup(t);
    const dir = stateWithFolderLog(t);
    const r = waivers.designacionVigente({ dir });
    assert.ok(r && typeof r.error === 'string', `${mode}: ${JSON.stringify(r)}`);
    assert.match(r.error, /no pude leer el registro del arnés \(EISDIR\)/, mode);
  }
});

test('AdhocSignature_LogIsAFolder_CouldNotRead', (t) => {
  for (const [mode, setup] of MODES) {
    t.mock.restoreAll();
    setup(t);
    const dir = stateWithFolderLog(t);
    const r = gateIo.__test.firmaDelAdhoc(dir, 'ses-carpeta', { firmadaEn: '2026-12-22T10:00:00.000Z' });
    assert.strictEqual(r.ok, false, mode);
    assert.match(r.motivo, /no pude leer el registro de firmas \(EISDIR\)/, mode);
  }
});

test('GatesSince_LogIsAFolder_NotMeasured', (t) => {
  for (const [mode, setup] of MODES) {
    t.mock.restoreAll();
    setup(t);
    const dir = stateWithFolderLog(t);
    assert.deepStrictEqual(runLines.gatesSince({ stateDir: dir, since: '2026-12-22T00:00:00.000Z' }), { lineas: [], completo: false }, mode);
    // sin registro, en cambio, no hay nada que medir: medido y vacío
    const empty = fs.mkdtempSync(path.join(HOME, 'state-'));
    assert.deepStrictEqual(runLines.gatesSince({ stateDir: empty, since: '2026-12-22T00:00:00.000Z' }), { lineas: [], completo: true }, mode);
  }
});

test('ConversationMessages_TranscriptIsAFolder_Null', (t) => {
  for (const [mode, setup] of MODES) {
    t.mock.restoreAll();
    setup(t);
    const dir = stateWithFolderLog(t);
    assert.strictEqual(signatureList.__test.mensajesDe(path.join(dir, 'gates.log')), null, mode);
  }
});
