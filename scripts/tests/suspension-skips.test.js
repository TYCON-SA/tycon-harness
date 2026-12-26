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
 *   T5 nombreDelRepo: el origin del repo en los tres sistemas; nunca el de la configuración global ni el del ambiente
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
const { fakeHomeEnv } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

// un gancho de git deja GIT_DIR puesta: sin esto, los `git init` y `git remote` de abajo irían al repo de verdad
for (const k of Object.keys(process.env)) if (/^GIT_/i.test(k)) delete process.env[k];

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

// 🔴 Falla con: la lista de lo que guarda sin revisión y sin fecha que suma producción, seguridad o lo que no se midió, o que
// deja pasar el freno de producción por ser un control. Si van los controles y el instalador lo decide el dueño.
test('T4b SinRevision_LaListaNoLlegaAProduccion', () => {
  for (const regla of S.REGLAS_SIN_REVISION) assert.ok(['controles', 'porton-instalador-migracion'].includes(regla), regla);
  for (const regla of ['controles', 'porton-instalador-migracion', 'produccion', 'rutas-sensibles', 'no-pude-saber']) {
    assert.strictEqual(S.guardaSinRevision(regla, ['scripts/ci/x.js']), S.REGLAS_SIN_REVISION.includes(regla), regla);
    for (const f of ['scripts/hooks/prod-access-guard.js', 'team-repos.json', 'scripts/ci/deploy-plugin.sh']) assert.strictEqual(S.guardaSinRevision(regla, [f]), false, f);
  }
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

// 🔴 Falla con: una configuración global vacía que el git del sistema no abre (en Windows, la de os.devNull: el repo queda
// sin nombre y la suspensión no rige), o con un repo que toma el origin de la configuración global o de las variables del ambiente.
test('T5 Suspension_NombreDelRepo_SoloElOriginDelRepo', (t) => {
  const home = tmp(t, 'susp-casa-');
  const ajena = '[remote "origin"]\n\turl = https://example.invalid/org/tycon-harness.git\n';
  const xdg = path.join(home, 'xdg');
  fs.mkdirSync(path.join(xdg, 'git'), { recursive: true });
  fs.writeFileSync(path.join(xdg, 'git', 'config'), ajena);
  fs.writeFileSync(path.join(home, '.gitconfig'), ajena);
  const deSistema = path.join(home, 'gitconfig-del-sistema');
  fs.writeFileSync(deSistema, ajena);
  const repoCon = (origin) => {
    const repo = tmp(t, 'susp-repo-');
    execFileSync('git', ['init', '-q', repo], { windowsHide: true });
    if (origin) execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://example.invalid/org/${origin}.git`], { windowsHide: true });
    return repo;
  };
  const sinOrigin = repoCon(null);
  const arnes = repoCon('tycon-harness');
  const producto = repoCon('acme-product');

  const antes = { ...process.env };
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k]; Object.assign(process.env, antes); });
  Object.assign(process.env, fakeHomeEnv(home), { XDG_CONFIG_HOME: xdg });
  const susp = { activa: true, hasta: '2026-12-22', repos: ['tycon-harness'] };
  const revisar = (caso) => {
    // sin esto, los casos de abajo pasarían aunque git nunca leyera la configuración ajena
    const loQueLeeGit = execFileSync('git', ['-C', sinOrigin, 'config', 'remote.origin.url'], { encoding: 'utf8', windowsHide: true }).trim();
    assert.strictEqual(loQueLeeGit, 'https://example.invalid/org/tycon-harness.git', `${caso}: el git suelto lee la ajena`);
    assert.strictEqual(S.nombreDelRepo(arnes), 'tycon-harness', caso);
    assert.strictEqual(S.nombreDelRepo(producto), 'acme-product', caso);
    assert.strictEqual(S.nombreDelRepo(sinOrigin), null, caso);
    assert.strictEqual(S.rigeEn(susp, arnes), true, caso);
    assert.strictEqual(S.rigeEn(susp, producto), false, caso);
    assert.strictEqual(S.rigeEn(susp, sinOrigin), false, caso);
  };
  revisar('la global de la casa');
  fs.rmSync(path.join(home, '.gitconfig'));
  revisar('la global de XDG');
  fs.rmSync(path.join(xdg, 'git', 'config'));
  process.env.GIT_CONFIG_GLOBAL = deSistema;
  revisar('la global puesta por el ambiente');
  delete process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_SYSTEM = deSistema;
  revisar('la del sistema puesta por el ambiente');
  delete process.env.GIT_CONFIG_SYSTEM;
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'remote.origin.url', GIT_CONFIG_VALUE_0: 'https://example.invalid/org/tycon-harness.git' });
  revisar('el origin puesto por el ambiente');
});
