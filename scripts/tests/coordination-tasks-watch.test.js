#!/usr/bin/env node
/**
 * coordination-tasks-watch.test.js — el archivo de tareas de la coordinadora la despierta cuando cambia.
 *
 * Lo que no se puede perder: una tanda nueva que otra máquina deja en la carpeta compartida despierta a la coordinadora
 * designada, y a ninguna otra sesión; lo que ya estaba al declararlo no la despierta; lo que llegó mientras trabajaba se
 * avisa al cerrar el turno; el aviso trae el nombre del archivo y nunca su texto; y declararlo es sólo de la designada.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * HOME: cada caso arma la suya, con su carpeta de estado y su carpeta compartida de juguete.
 * stable-data: las fechas de los archivos las pone cada caso; el vigilante espera con el reloj porque mide un proceso vivo.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'coordination-tasks-watch.js');
const TW = require(path.join(ROOT, 'scripts', 'lib', 'tasks-watch.js'));
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const SIN_PS = process.platform === 'win32' && 'en Windows el vigilante no se arma (como el del buzón de la oficina)';

const COORD = 'sesion-coordinadora';
const OTRA = 'sesion-de-trabajo';

/** Una máquina de juguete: HOME, su carpeta de estado y la carpeta compartida con la tanda de ayer. */
function maquina(t, { designada = COORD } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-watch-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const state = stateDir(home);
  fs.mkdirSync(state, { recursive: true });
  if (designada) {
    fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'relay-designation', status: 'ok', sesion: designada, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  }
  const shared = path.join(root, 'compartida');
  fs.mkdirSync(shared);
  escribir(path.join(shared, 'tandas-otra-2026-11-28.md'), '# ayer\n', 1000);
  escribir(path.join(shared, 'firma-propia.txt'), 'lo escribe la coordinadora\n', 1000);
  return { root, home, state, shared, pattern: path.join(shared, 'tandas-otra-*.md') };
}

// el archivo aparece de una vez, con su texto y su fecha: escrito aparte, con un nombre que no coincide, y renombrado. Si
// el vigilante lo veía entre la escritura y la fecha, anotaba la fecha de la escritura y la comparación del final no
// coincidía (A278)
function escribir(f, text, segundos) {
  const tmp = path.join(path.dirname(f), `.${path.basename(f)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, text);
  const d = new Date(Date.UTC(2026, 10, 29, 0, 0, 0) + segundos * 1000);
  fs.utimesSync(tmp, d, d);
  fs.renameSync(tmp, f);
}

const env = (m, sid) => ({ HOME: m.home, USERPROFILE: m.home, CLAUDE_CODE_SESSION_ID: sid });

test('T1 Patron_RutaAbsolutaYComodinSoloEnElNombre — la ruta se valida antes de declararla', () => {
  // 🔴 mutación: aceptar una ruta relativa, o un comodín en la carpeta.
  assert.match(TW.parsePattern('tandas.md').error, /no es una ruta absoluta/);
  assert.match(TW.parsePattern('/a/*/tandas.md').error, /sólo en el nombre/);
  assert.match(TW.parsePattern('').error, /falta la ruta/);
  const p = TW.parsePattern('/a/b/tandas-otra-*.md');
  assert.strictEqual(p.dir, '/a/b');
  assert.ok(p.re.test('tandas-otra-2026-11-29.md'));
  assert.ok(!p.re.test('firma-propia.txt'));
  assert.ok(!p.re.test('tandas-otra-2026-11-29.mdx'), 'el patrón cubre el nombre entero');
});

test('T2 Declarar_SoloLaDesignada — otra sesión no declara el archivo de tareas', (t) => {
  // 🔴 mutación: sacar el chequeo de la designación en watchTasks.
  const m = maquina(t);
  const r = C.watchTasks({ env: env(m, OTRA), home: m.home, pattern: m.pattern });
  assert.strictEqual(r.code, 1);
  assert.match(r.message, /lo declara la coordinadora designada/);
  assert.strictEqual(TW.read(m.state), null, 'no quedó nada declarado');
});

test('T3 Declarar_LoQueYaEstabaCuentaComoVisto — la designada lo declara, lo de antes no despierta y se puede sacar', (t) => {
  // 🔴 mutación: declarar con `seen` vacío (la tanda de ayer despertaría a la coordinadora).
  const m = maquina(t);
  const r = C.watchTasks({ env: env(m, COORD), home: m.home, pattern: m.pattern });
  assert.strictEqual(r.code, 0, r.message);
  const d = TW.read(m.state);
  assert.strictEqual(d.pattern, m.pattern);
  assert.deepStrictEqual(TW.changed(d.seen, TW.snapshot(m.pattern).files), []);
  assert.match(C.watchTasks({ env: env(m, OTRA), home: m.home }).message, /Archivo de tareas: .*tandas-otra-\*\.md/);
  assert.strictEqual(C.watchTasks({ env: env(m, COORD), home: m.home, off: true }).code, 0);
  assert.strictEqual(TW.read(m.state), null);
});

test('T4 Cambios_NuevoOCambiadoSiBorradoNo — una tanda nueva o reescrita cuenta; un archivo borrado o ajeno al patrón, no', (t) => {
  // 🔴 mutación: comparar sólo los nombres (una tanda reescrita no avisaría) o contar los archivos que no coinciden.
  const m = maquina(t);
  TW.declare(m.state, { pattern: m.pattern, by: COORD });
  const seen = TW.read(m.state).seen;
  escribir(path.join(m.shared, 'firma-propia.txt'), 'otra firma\n', 2000);
  assert.deepStrictEqual(TW.changed(seen, TW.snapshot(m.pattern).files), []);
  escribir(path.join(m.shared, 'tandas-otra-2026-11-28.md'), '# ayer, con una línea más\n', 3000);
  escribir(path.join(m.shared, 'tandas-otra-2026-11-29.md'), '# hoy\n', 3000);
  assert.deepStrictEqual(TW.changed(seen, TW.snapshot(m.pattern).files).sort(), ['tandas-otra-2026-11-28.md', 'tandas-otra-2026-11-29.md']);
  fs.unlinkSync(path.join(m.shared, 'tandas-otra-2026-11-28.md'));
  fs.unlinkSync(path.join(m.shared, 'tandas-otra-2026-11-29.md'));
  assert.deepStrictEqual(TW.changed(seen, TW.snapshot(m.pattern).files), []);
});

/** Lanza el vigilante como lo lanza la herramienta, con el evento de la sesión. */
function vigilante(m, sid, extra = {}) {
  const c = spawn(process.execPath, [HOOK], { env: { ...process.env, HOME: m.home, USERPROFILE: m.home, TYCON_TASKS_WATCH_POLL_MS: '200', TYCON_TASKS_WATCH_MAX_MS: '8000', TYCON_EVAL_SANDBOX: '', TYCON_TASKS_WATCH: '', TYCON_TASKS_WATCH_ANY_PARENT: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', ...extra }, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  c.stderr.on('data', (d) => { err += d; });
  c.stdin.end(JSON.stringify({ session_id: sid, hook_event_name: 'Stop' }));
  const done = new Promise((resolve) => c.on('close', (code) => resolve({ code, err })));
  return { c, done };
}

test('T5 Vigilante_TandaNueva_DespiertaConElNombreYSinElTexto — sale con 2 y una línea que nombra el archivo', { skip: SIN_PS }, async (t) => {
  // 🔴 mutación: terminar con 0 al ver el cambio (no despierta), o escribir el contenido del archivo en el aviso.
  const m = maquina(t);
  TW.declare(m.state, { pattern: m.pattern, by: COORD });
  const v = vigilante(m, COORD);
  t.after(() => { try { v.c.kill('SIGKILL'); } catch { /* ya terminó */ } });
  await new Promise((r) => setTimeout(r, 700));
  escribir(path.join(m.shared, 'tandas-otra-2026-11-29.md'), 'SECRETO-DE-LA-TANDA\n', 4000);
  const r = await v.done;
  assert.strictEqual(r.code, 2, `no despertó: ${r.err}`);
  assert.match(r.err, /^Coordinación: cambió tu archivo de tareas: tandas-otra-2026-11-29\.md \(en .*compartida\)/);
  assert.match(r.err, /no firma ni aprueba nada/);
  assert.ok(!r.err.includes('SECRETO-DE-LA-TANDA'), 'el aviso no trae el texto del archivo');
  assert.deepStrictEqual(TW.changed(TW.read(m.state).seen, TW.snapshot(m.pattern).files), [], 'lo avisado queda anotado');
});

test('T6 Vigilante_LoQueLlegoMientrasTrabajaba_SeAvisaAlCerrarElTurno — el vigilante nuevo compara con lo ya avisado', { skip: SIN_PS }, async (t) => {
  // 🔴 mutación: tomar como visto lo que hay al arrancar el vigilante (la tanda que llegó en medio se pierde).
  const m = maquina(t);
  TW.declare(m.state, { pattern: m.pattern, by: COORD });
  escribir(path.join(m.shared, 'tandas-otra-2026-11-29.md'), '# llegó con la sesión ocupada\n', 5000);
  const r = await vigilante(m, COORD).done;
  assert.strictEqual(r.code, 2, `no despertó: ${r.err}`);
  assert.match(r.err, /tandas-otra-2026-11-29\.md/);
});

test('T7 Vigilante_OtraSesionOSinDeclarar_NoSeArma — sólo la coordinadora designada y con archivo declarado', { skip: SIN_PS }, async (t) => {
  // 🔴 mutación: sacar el chequeo de la designación en run() o el de la declaración en main().
  const m = maquina(t);
  escribir(path.join(m.shared, 'tandas-otra-2026-11-29.md'), '# hoy\n', 6000);
  const sinDeclarar = await vigilante(m, COORD).done;
  assert.deepStrictEqual([sinDeclarar.code, sinDeclarar.err], [0, '']);
  TW.declare(m.state, { pattern: m.pattern, by: COORD });
  fs.writeFileSync(TW.stateFile(m.state), JSON.stringify({ ...TW.read(m.state), seen: {} }));
  const otra = await vigilante(m, OTRA).done;
  assert.deepStrictEqual([otra.code, otra.err], [0, ''], 'una sesión de trabajo no se despierta por la tanda');
  const apagado = await vigilante(m, COORD, { TYCON_TASKS_WATCH: '0' }).done;
  assert.deepStrictEqual([apagado.code, apagado.err], [0, '']);
});

test('T8 Vigilante_DejoDeSerLaDesignada_NoLaDespierta — se vuelve a mirar la designación antes del aviso', async (t) => {
  // 🔴 mutación: sacar el `coordinator(sid)` de look() (despierta a una sesión que ya no coordina).
  const m = maquina(t);
  TW.declare(m.state, { pattern: m.pattern, by: COORD });
  escribir(path.join(m.shared, 'tandas-otra-2026-11-29.md'), '# hoy\n', 7000);
  const om = require(path.join(ROOT, 'scripts', 'lib', 'office-messages.js'));
  const { main } = require(HOOK);
  let escrito = '';
  const orig = process.stderr.write;
  process.stderr.write = (s) => { escrito += s; return true; };
  let code;
  try { code = await main(TW, om, m.state, COORD, { coordinator: () => false }); } finally { process.stderr.write = orig; }
  assert.deepStrictEqual([code, escrito], [0, '']);
  assert.notDeepStrictEqual(TW.changed(TW.read(m.state).seen, TW.snapshot(m.pattern).files), [], 'lo no avisado sigue pendiente');
});
