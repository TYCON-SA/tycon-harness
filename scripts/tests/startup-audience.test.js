'use strict';
// startup-audience.test.js — a quién y cuántas veces se dice un aviso de arranque (T-1028): lo verde no se dice, lo que
// es sólo información tampoco, lo de la máquina va a la coordinadora (o a cualquiera sin ella) una vez por día, lo de los
// productos sólo a un repo de producto o a la coordinadora, y un bloque largo sale en una línea con el comando del
// detalle. Fuera de una sesión de verdad (sin CLAUDE_PROJECT_DIR) el aviso sale entero. Corre en casas de prueba.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib', 'startup-audience.js');
const A = require(LIB);
const { stateDir, claudeDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const clasifica = (h) => (/terminado sin cerrar/.test(h) ? 'machine' : /deuda\(s\)/.test(h) ? 'product' : 'all');

test('Filtro_LoVerdeNoSeDice_LoRojoSi @T-1028', () => {
  const t = '✅ banco de controles nocturno (2026-12-12): 4562 caso(s), sin rojos\n🔴 main roto en tycon-harness: 2 suites\n';
  assert.equal(A.filter(t), '🔴 main roto en tycon-harness: 2 suites\n');
  assert.equal(A.filter('✅ tablero del arnés: completo\n   ℹ️ leído del disco\n'), '', 'el verde se lleva su sangría');
});

test('Filtro_SoloInformacion_Calla @T-1028', () => {
  assert.equal(A.filter('ℹ️ freno de producción: actualización sin contraseña encendida.\n'), '');
  const envuelto = '<system-reminder>\nℹ️ retro-pending: lo de abajo es lo que se vio hace 1 min.\nℹ️ retro-pending (últimos 30 días): 7 push(es) exentos.\n</system-reminder>\n';
  assert.equal(A.filter(envuelto), '', 'el envoltorio sin nada adentro no sale');
  const conAlgo = '<system-reminder>\nℹ️ lo de abajo es de hace 1 min.\n🔴 retro-pending: 2 merge(s) SIN retrospectiva\n</system-reminder>\n';
  assert.equal(A.filter(conAlgo), conAlgo, 'la información que acompaña a algo que mirar se queda');
});

test('Filtro_LoDeLaMaquina_SoloEnSuAudiencia @T-1028', () => {
  const t = '🔔 terminado sin cerrar en esta máquina:\n  · story 9.12\n⚠️ disco: 5 % libre\n';
  assert.equal(A.filter(t, { classify: clasifica, ctx: { machine: false } }), '⚠️ disco: 5 % libre\n');
  assert.equal(A.filter(t, { classify: clasifica, ctx: { machine: true } }), t);
  assert.equal(A.filter('🔔 terminado sin cerrar en esta máquina:\n  · x\n', { classify: clasifica, ctx: { machine: false } }), '', 'sólo de la máquina, fuera de su audiencia: nada');
});

test('Filtro_LoDeLosProductos_SoloEnSuAudiencia @T-1028', () => {
  const t = '🔴 dependencias (2026-12-10): 16 deuda(s) declarada(s) YA VENCIDA(s)\n   Vencida = ya no ampara.\n🔴 la revisión nocturna de dependencias NO ESTÁ CORRIENDO\n';
  assert.equal(A.filter(t, { classify: clasifica, ctx: { product: false } }), '🔴 la revisión nocturna de dependencias NO ESTÁ CORRIENDO\n', 'la noche rota se dice en todas');
  assert.equal(A.filter(t, { classify: clasifica, ctx: { product: true } }), t);
});

test('Filtro_BloqueLargo_UnaLineaConElDetalle @T-1028', () => {
  const lista = Array.from({ length: 30 }, (_, i) => `   · suite-${i}.test.js en rojo desde hace días`).join('\n');
  const t = `🔴 controls-bench EN ROJO — el banco detectó fallas en la última ejecución:\n${lista}\n`;
  const r = A.filter(t, { ctx: { detalle: 'node "bench-notice.js" < /dev/null' } });
  assert.equal(r.split('\n').filter(Boolean).length, 1, r);
  assert.match(r, /^🔴 controls-bench EN ROJO/);
  assert.match(r, /suite-0\.test\.js/, 'la cabeza que anuncia una lista lleva su primer renglón');
  assert.match(r, /y 29 renglón\(es\) más/);
  assert.match(r, /detalle: node "bench-notice\.js" < \/dev\/null\n$/);
  const maquina = `🔔 terminado sin cerrar en esta máquina:\n${lista}\n`;
  assert.equal(A.filter(maquina, { classify: clasifica, ctx: { machine: true } }), maquina, 'lo de la máquina va entero a quien lo resuelve');
});

test('Audiencia_CoordinadoraViva_OCualquieraSinElla @T-1028', () => {
  assert.deepEqual(A.machineAudience({ sessionId: 'a', coordinator: null }), { machine: true, isCoordinator: false });
  assert.deepEqual(A.machineAudience({ sessionId: 'a', coordinator: 'a' }), { machine: true, isCoordinator: true });
  assert.deepEqual(A.machineAudience({ sessionId: 'b', coordinator: 'a' }), { machine: false, isCoordinator: false });
  assert.deepEqual(A.machineAudience({ sessionId: null, coordinator: 'a' }), { machine: false, isCoordinator: false }, 'sin saber cuál es, con coordinadora viva: no');
});

test('UnaVezPorDia_LaPrimeraSi_LasDemasNo_MananaOtraVez @T-1028', () => {
  const dir = tmp('startup-once-');
  const hoy = Date.parse('2026-12-13T12:00:00');
  assert.equal(A.oncePerDay({ stateDir: dir, key: 'x', now: hoy }), true);
  assert.equal(A.oncePerDay({ stateDir: dir, key: 'x', now: hoy + 3600e3 }), false);
  assert.equal(A.oncePerDay({ stateDir: dir, key: 'y', now: hoy }), true, 'cada aviso tiene su vez');
  assert.equal(A.oncePerDay({ stateDir: dir, key: 'x', now: hoy + 24 * 3600e3 }), true);
  fs.writeFileSync(path.join(dir, 'startup-once.json'), '{ roto');
  assert.equal(A.oncePerDay({ stateDir: dir, key: 'x', now: hoy + 24 * 3600e3 }), true, 'ilegible: mejor repetido que callado');
});

test('Sesion_DelEventoODelRegistroDelPadre @T-1028', () => {
  const home = tmp('startup-sid-');
  fs.mkdirSync(path.join(claudeDir(home), 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(claudeDir(home), 'sessions', '4242.json'), JSON.stringify({ pid: 4242, sessionId: 'del-registro' }));
  assert.equal(A.sessionOf({ event: { session_id: 'del-evento' }, home, ppid: 4242 }), 'del-evento');
  assert.equal(A.sessionOf({ home, ppid: 4242, env: {} }), 'del-registro');
  assert.equal(A.sessionOf({ home, ppid: 4242, env: { CLAUDE_CODE_SESSION_ID: 'del-entorno' } }), 'del-entorno', 'en un hilo del gancho único el padre no es la herramienta');
  assert.equal(A.sessionOf({ home, ppid: 4243, env: {} }), null);
});

// ── el gancho de verdad: lo que escribe un aviso con el filtro enganchado ─────────────────────────────────────────────

/** Una casa de prueba (scripts/lib/lab-home.js): su carpeta personal y el entorno sin la máquina. */
function casa(nombre) {
  const c = casaDePrueba(nombre);
  test.after(c.limpiar);
  return c;
}

/** Un aviso de mentira que engancha el filtro y escribe `texto`; corre en la casa de prueba `c` con el entorno dado. */
function aviso(texto, { c, env = {}, clase = 'machine' }) {
  const hook = path.join(c.dir, `aviso-${clase}.js`);
  fs.writeFileSync(hook, `require(${JSON.stringify(LIB)}).install({ name: 'prueba', script: __filename, classify: () => ${JSON.stringify(clase)} });\n`
    + `console.log(${JSON.stringify(texto)});\nprocess.exit(0);\n`);
  const base = { ...c.env };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_SESSION_ID', 'TYCON_STARTUP_FILTER', 'TYCON_EVAL_SANDBOX', 'TYCON_DEFERRED_RUN']) delete base[k];
  return spawnSync(process.execPath, [hook], { input: '', encoding: 'utf8', env: { ...base, ...env } });
}

test('Gancho_EnUnaSesion_FiltraYLoDeLaMaquinaUnaVezPorDia @T-1028', () => {
  const c = casa('startup-casa');
  fs.mkdirSync(stateDir(c.home), { recursive: true });
  const sesion = { CLAUDE_PROJECT_DIR: c.home };
  const t = '✅ todo verde\n🔔 terminado sin cerrar en esta máquina:\n  · story 9.12';
  const primera = aviso(t, { c, env: sesion });
  assert.equal(primera.status, 0);
  assert.equal(primera.stdout, '🔔 terminado sin cerrar en esta máquina:\n  · story 9.12\n', 'sin coordinadora viva, la primera del día lo ve, sin el verde');
  assert.equal(aviso(t, { c, env: sesion }).stdout, '', 'la segunda del día, no');
  const fuera = aviso(t, { c });
  assert.equal(fuera.stdout, `${t}\n`, 'fuera de una sesión (pruebas, banco, a mano) sale entero');
  assert.equal(aviso(t, { c, env: { ...sesion, TYCON_STARTUP_FILTER: '0' } }).stdout, `${t}\n`, 'apagado, entero');
  assert.equal(aviso(t, { c, env: { ...sesion, TYCON_EVAL_SANDBOX: '1' } }).stdout, `${t}\n`, 'en el banco, entero');
});

test('Gancho_RespuestaEnJson_SaleComoVino @T-1028', () => {
  const c = casa('startup-json');
  const json = JSON.stringify({ systemMessage: `ℹ️ ${'x'.repeat(900)}` });
  assert.equal(aviso(json, { c, env: { CLAUDE_PROJECT_DIR: c.home }, clase: 'all' }).stdout, `${json}\n`);
});

test('Gancho_SinNadaQueDecir_NoEscribe @T-1028', () => {
  const c = casa('startup-vacio');
  assert.equal(aviso('✅ banco sin rojos', { c, env: { CLAUDE_PROJECT_DIR: c.home }, clase: 'all' }).stdout, '');
});
