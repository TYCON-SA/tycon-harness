'use strict';
// runs-header-commit-range.test.js — la cabecera de la vista de Ejecuciones nombra el commit del árbol que la arma, y el
// filtro de fechas llega hasta el día actual.
//
// 🔴 Falla con: tomar el commit sólo de `git rev-parse`. La copia instalada del arnés es una versión bajada sin git: la
// cabecera diría «commit desconocido». El commit está en su manifiesto (.tycon-release.json).
// 🔴 Falla con: terminar el filtro en el día de la última ejecución. Un día sin ejecuciones, la página no llegaría a hoy.
// Sin red: el árbol de la versión bajada es una carpeta temporal fuera de todo repo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUNS = require(path.join(__dirname, '..', 'nightly', 'dashboard', 'runs.js'));
const RAN_WITH = require(path.join(__dirname, '..', 'lib', 'ran-with.js'));

const COMMIT = 'abcdef1234567890abcdef1234567890abcdef12';

function versionBajada(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'version-bajada-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, '.tycon-release.json'), JSON.stringify({ schema: 1, commit: COMMIT, version: '2026.12.10.24' }));
  return d;
}

const MODELO = { corridas: [], generado: '2026-12-10T18:00:00.000Z', multi: false, registro: { estado: 'no_aplica' }, pasos: { fuente: 'skill', motivo: '' } };

test('C1 Cabecera_VersionBajadaSinGit_DiceElCommitDeSuManifiesto', (t) => {
  const arbol = versionBajada(t);
  const html = RUNS.cabecera(MODELO, { idioma: 'es', arbol });
  assert.match(html, /commit abcdef1/, 'la cabecera nombra el commit del manifiesto');
  assert.doesNotMatch(html, /commit desconocido/);
});

test('C2 CommitQueCorre_ManifiestoPrimero_ClonDespues_NadaEsNull', (t) => {
  assert.strictEqual(RAN_WITH.commitQueCorre(versionBajada(t)), 'abcdef1');
  // un clon de git (este mismo repo) da su commit
  assert.match(String(RAN_WITH.commitQueCorre(path.join(__dirname, '..', '..'))), /^[0-9a-f]{7}$/);
  // ni manifiesto ni git: null, y la cabecera dice «desconocido» (no inventa)
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-version-'));
  t.after(() => fs.rmSync(vacia, { recursive: true, force: true }));
  assert.strictEqual(RAN_WITH.commitQueCorre(vacia), null);
  assert.match(RUNS.cabecera(MODELO, { idioma: 'es', arbol: vacia }), /commit desconocido/);
});

test('R1 FinDelRango_ElMasNuevoEntreLaUltimaEjecucionYHoy', () => {
  assert.strictEqual(RUNS.finDelRango(['2026-12-01', '2026-12-09'], ['2026-12-10', '2026-12-10']), '2026-12-10', 'llega hasta el día actual');
  assert.strictEqual(RUNS.finDelRango(['2026-12-01', '2026-12-11'], ['2026-12-10']), '2026-12-11', 'una ejecución más nueva que hoy no se corta');
  assert.strictEqual(RUNS.finDelRango([], ['', '2026-12-10']), '2026-12-10', 'sin ejecuciones, hoy');
  assert.strictEqual(RUNS.finDelRango([], ['']), '', 'sin nada, vacío');
});

test('R2 Cliente_ElFiltroUsaElFinDelRango', () => {
  const c = RUNS.CLIENTE;
  assert.ok(c.includes('function finDelRango('), 'el guion del navegador trae la función');
  assert.match(c, /var FIN = finDelRango\(fechas, \[ymd\(new Date\(\)\)\]\);\s*var RANGO = \[fechas\[0\] \|\| FIN, FIN\];/, 'el fin del filtro llega hasta el día actual');
  assert.doesNotThrow(() => new Function(c), 'el guion sigue siendo JavaScript válido');
});
