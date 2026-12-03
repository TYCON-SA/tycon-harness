'use strict';
/**
 * dod-windows-path.test.js — `mark-dod-runtime-checked` con una ruta de Windows con barras invertidas.
 *
 * En Windows la primera ruta que sale es «D:\Repos\...». Con una sola barra invertida el JSON no
 * se lee («Bad escaped character») y el mensaje no decía qué hacer. Ahora dice que use barras normales. Las invertidas
 * no se aceptan a ciegas: «D:\new» es JSON válido y se leería con un salto de línea en la ruta, sin aviso.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { fakeHomeEnv } = require('./lib/fake-home.js');

const MARKER = path.join(__dirname, '..', 'marker.js');

function conMarcador(fn) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'dod-barras-'));
  const sid = 'dod-barras';
  const carpeta = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, `${sid}.json`), JSON.stringify({
    storyId: 'A', storyPath: path.join(casa, 'no-existe.md'), repoPath: casa, sessionId: sid,
    startedAt: '2026-12-03T10:00:00.000Z', lastTouch: '2026-12-03T10:00:00.000Z',
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8], filesTouched: [], iterations: {}, fileEvents: [],
  }));
  const correr = (payload) => spawnSync(process.execPath, [MARKER, 'mark-dod-runtime-checked', payload],
    { env: { ...process.env, ...fakeHomeEnv(casa), CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf8' });
  try { fn(correr); } finally { fs.rmSync(casa, { recursive: true, force: true }); }
}

test('DodPayload_BarrasInvertidas_PideBarrasNormales', () => {
  conMarcador((correr) => {
    const r = correr('{"verdict":"FAIL","evidencePath":"D:\\Repos\\a\\.advisors\\dod.md"}');
    assert.equal(r.status, 2, 'el JSON roto sigue sin pasar');
    assert.match(r.stderr, /payload JSON invalido/, 'el error de siempre');
    assert.match(r.stderr, /barras normales/, 'y dice qué hacer');
    assert.match(r.stderr, /D:\/Repos\//, 'con el ejemplo de la ruta');
  });
});

// «D:\tmp\build» sí es JSON válido: «\t» y «\b» se leen como una tabulación y un retroceso. Una ruta con un carácter
// de control no es una ruta: se rechaza con el mismo consejo, en vez de guardarla rota sin aviso.
test('DodPayload_RutaConCaracterDeControl_PideBarrasNormales', () => {
  conMarcador((correr) => {
    const r = correr('{"verdict":"FAIL","evidencePath":"D:\\tmp\\build"}');
    assert.equal(r.status, 2, 'no se guarda una ruta con una tabulación adentro');
    assert.match(r.stderr, /barras normales/);
    assert.match(r.stderr, /D:\/Repos\//);
  });
});

test('DodPayload_SinBarraInvertida_ElMensajeQuedaIgual', () => {
  conMarcador((correr) => {
    const r = correr('{verdict}');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /payload JSON invalido/);
    assert.doesNotMatch(r.stderr, /barras normales/, 'el consejo no aparece donde no aplica');
  });
});

test('DodPayload_BarrasNormales_Pasa', () => {
  conMarcador((correr) => {
    const r = correr('{"verdict":"FAIL","evidencePath":"D:/Repos/a/.advisors/dod.md"}');
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /barras normales/);
  });
});
