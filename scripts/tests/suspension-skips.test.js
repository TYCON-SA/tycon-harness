#!/usr/bin/env node
'use strict';
/**
 * suspension-skips.test.js — lo que mide la suspensión para decidir al vencer (T-1295): cada freno que deja pasar se
 * anota, y el informe cruza esas anotaciones con los rojos de la CI y mide el tiempo entre el último commit y el empuje.
 *
 *   T1 anotarSalteado escribe una fila por freno en la casa que se le da, con el repo, la rama y la punta; nunca tira
 *   T2 frenoDelTrabajo: los trabajos de pruebas van a la corrida local; el banco y los controles, a «Preparar»
 *   T3 armarInforme: el rojo con su freno salteado va a la tabla 1; los minutos por sesión, a la tabla 2
 *   T4 cubreElRiesgo: los controles y el instalador, sí; producción (también el freno de producción entre ellos), no
 *
 * stable-data: crea un repo y una casa en carpetas temporales; nunca toca la casa real ni la plataforma.
 * Correr: node --test scripts/tests/suspension-skips.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const S = require(path.join(__dirname, '..', 'lib', 'suspension.js'));

const tmp = (t, p) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* es temporal */ } });
  return d;
};

test('T1 Suspension_AnotarSalteado_UnaFilaPorFreno', (t) => {
  const home = tmp(t, 'susp-casa-');
  const repo = tmp(t, 'susp-repo-');
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  execFileSync('git', ['init', '-q', '-b', 'wt/Prueba-1', repo], { windowsHide: true });
  git('remote', 'add', 'origin', 'https://example.invalid/org/tycon-harness.git');
  git('-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-q', '--allow-empty', '-m', 'base');
  assert.strictEqual(S.anotarSalteado({ freno: 'turno-pesado', cwd: repo, home, sid: 's-1', ahora: new Date('2026-12-16T10:00:00Z') }), true);
  assert.strictEqual(S.anotarSalteado({ freno: 'preparar', cwd: repo, home, sid: 's-1', detalle: 'T-1' }), true);
  const { filas, rotas } = S.leerSalteados(home);
  assert.strictEqual(rotas, 0);
  assert.deepStrictEqual(filas.map((f) => [f.freno, f.repo, f.rama, f.sid]), [['turno-pesado', 'tycon-harness', 'wt/Prueba-1', 's-1'], ['preparar', 'tycon-harness', 'wt/Prueba-1', 's-1']]);
  assert.strictEqual(filas[0].cabeza, git('rev-parse', 'HEAD'));
  assert.strictEqual(filas[1].detalle, 'T-1');
  // una casa donde no se puede escribir no tira: dice false
  const archivo = path.join(home, 'no-es-carpeta');
  fs.writeFileSync(archivo, 'x');
  assert.strictEqual(S.anotarSalteado({ freno: 'preparar', cwd: repo, home: archivo }), false);
});

test('T2 Suspension_FrenoDelTrabajo', () => {
  assert.strictEqual(S.frenoDelTrabajo('Node 22 · suites portables'), 'pruebas-locales');
  assert.strictEqual(S.frenoDelTrabajo('Windows · frenos'), 'pruebas-locales');
  assert.strictEqual(S.frenoDelTrabajo('banco de controles'), 'preparar');
  assert.strictEqual(S.frenoDelTrabajo('Analyze (javascript)'), null);
});

test('T3 Suspension_ArmarInforme_RojosYMinutos', () => {
  const texto = S.armarInforme({
    desde: '2026-12-15', hasta: '2026-12-22',
    pedidos: [{ number: 10, headRefName: 'wt/Ana-1' }, { number: 11, headRefName: 'wt/Beto-2' }],
    corridas: [
      { pedido: 10, sha: 'a1', creada: '2026-12-16T10:30:00Z', conclusion: 'failure', rojos: ['banco de controles', 'Analyze (javascript)'] },
      { pedido: 11, sha: 'b1', creada: '2026-12-16T11:05:00Z', conclusion: 'success', rojos: [] },
    ],
    commits: { a1: '2026-12-16T10:00:00Z', b1: '2026-12-16T11:00:00Z' },
    salteados: [{ freno: 'preparar', rama: 'wt/Ana-1' }, { freno: 'turno-pesado', rama: 'wt/Beto-2' }],
  });
  assert.match(texto, /\| #10 \| wt\/Ana-1 \| banco de controles \| preparar \|/);
  assert.match(texto, /Otros rojos, sin un freno salteado que los atajara: #10 Analyze \(javascript\)/);
  assert.match(texto, /\| Ana-1 \| 1 \| 30 \| 30 \|/);
  assert.match(texto, /\| Beto-2 \| 1 \| 5 \| 5 \|/);
  assert.match(texto, /- preparar: 1\n- turno-pesado: 1/);
});

// 🔴 Falla con: la suspensión que deja de cubrir el riesgo del instalador, o que cubre lo de
// producción que vive entre los controles o el instalador (el freno de producción y su registro siguen con pase).
test('T4 Suspension_CubreElRiesgo_ControlesEInstaladorSinProduccion', () => {
  assert.deepStrictEqual([...S.REGLAS_SUSPENDIDAS], ['controles', 'porton-instalador-migracion']);
  assert.strictEqual(S.cubreElRiesgo('porton-instalador-migracion', ['scripts/setup/apply-hooks.js', 'scripts/setup/hooks-list.json']), true);
  assert.strictEqual(S.cubreElRiesgo('controles', ['skills/tycon-pipeline/scripts/lib/save-brake.js']), true);
  // las demás reglas, no
  for (const regla of ['produccion', 'rutas-sensibles', 'superficie-compartida', 'no-pude-saber']) assert.strictEqual(S.cubreElRiesgo(regla, []), false, regla);
  // el freno de producción y su registro siguen con pase, con la ruta relativa o absoluta
  assert.strictEqual(S.cubreElRiesgo('controles', ['scripts/hooks/prod-access-guard.js']), false);
  assert.strictEqual(S.cubreElRiesgo('porton-instalador-migracion', ['scripts/setup/apply-hooks.js', '/r/scripts/lib/guard-record.js']), false);
  assert.strictEqual(S.cubreElRiesgo('controles', [{ rel: 'scripts/hooks/prod-firewall-close.js' }]), false);
  // sus pruebas, no: son pruebas
  assert.strictEqual(S.cubreElRiesgo('controles', ['scripts/tests/prod-guard-origin.test.js']), true);
});
