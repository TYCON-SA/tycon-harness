'use strict';
/**
 * engram-auto-upgrade.test.js — la actualización automática de engram al cerrarse una sesión
 * (scripts/hooks/engram-auto-upgrade.js).
 *
 * EL CASO. Con sólo el aviso del arranque y el comando de engram-upgrade.js, una máquina que ignora el aviso queda en
 * la versión vieja para siempre. El cierre de una sesión lanza la actualización de fondo, con el respaldo, la cuenta y
 * la vuelta atrás de engram-upgrade.js.
 *
 * QUÉ FIJA:
 *   · el gancho lanza el proceso de fondo suelto (sin entrada ni salida, sin ventana) y no lo espera;
 *   · no lanza con el interruptor apagado, con una casa de laboratorio, con la alarma de una actualización anterior, si ya
 *     intentó hoy ni con otro intento corriendo;
 *   · el proceso de fondo nunca baja de versión ni corre con engram al día, y sólo corre engram-upgrade.js cuando no
 *     queda ningún proceso de engram; si siguen, se va sin gastar el intento del día;
 *   · deja el estado (cuándo, desde y hacia qué versión, cómo salió y qué dijo) y el registro con tope;
 *   · el guion real con una casa de laboratorio no lanza nada ni escribe.
 * Ninguna prueba lanza engram ni engram-upgrade.js de verdad: el proceso de fondo recibe lo que toca la máquina como
 * funciones de prueba. Casa: carpetas de mkdtemp.
 * Correr: node --test scripts/tests/engram-auto-upgrade.test.js   (~1 s)
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'engram-auto-upgrade.js');
const A = require(HOOK);

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'engram-auto-'));
const NOW = Date.parse('2026-12-07T20:00:00Z');
const realHome = () => false;   // isSandbox: «es la casa real»
const base = (stateDir, extra = {}) => ({ env: {}, home: '/casa', stateDir, now: NOW, isSandbox: realHome, ...extra });

test('decide_LanzaConTodoEnOrden_yNoConCadaFreno', () => {
  const st = tmp();
  try {
    assert.strictEqual(A.decide(base(st)).launch, true);
    assert.strictEqual(A.decide(base(st, { env: { TYCON_ENGRAM_AUTO_UPGRADE: '0' } })).launch, false, 'apagado');
    assert.strictEqual(A.decide(base(st, { isSandbox: () => true })).launch, false, 'casa de laboratorio');
    assert.strictEqual(A.decide(base(null)).launch, false, 'sin carpeta del estado');

    fs.writeFileSync(path.join(st, 'engram-upgrade-alarm.json'), '{}');
    assert.strictEqual(A.decide(base(st)).launch, false, 'con la alarma');
    fs.rmSync(path.join(st, 'engram-upgrade-alarm.json'));

    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ intento: new Date(NOW - 3600e3).toISOString() }));
    assert.strictEqual(A.decide(base(st)).launch, false, 'intentó hace una hora');
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ intento: new Date(NOW - 25 * 3600e3).toISOString() }));
    assert.strictEqual(A.decide(base(st)).launch, true, 'intentó ayer');
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ intento: new Date(NOW + 2 * 24 * 3600e3).toISOString() }));
    assert.strictEqual(A.decide(base(st)).launch, true, 'una fecha de pasado mañana (reloj roto) no lo frena para siempre');

    fs.writeFileSync(path.join(st, A.LOCK), String(process.pid));
    assert.strictEqual(A.decide(base(st)).launch, false, 'otro intento con el candado vivo');
    fs.writeFileSync(path.join(st, A.LOCK), '999999999');
    assert.strictEqual(A.decide(base(st)).launch, true, 'candado de un proceso que ya no está');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('launch_LanzaSueltoSinEsperarlo', () => {
  const llamadas = [];
  let soltado = false;
  const fake = (cmd, args, opts) => { llamadas.push({ cmd, args, opts }); return { on() {}, unref() { soltado = true; } }; };
  assert.strictEqual(A.launch({ home: '/casa', env: { X: '1' }, spawnFn: fake }), true);
  assert.strictEqual(llamadas.length, 1);
  const { cmd, args, opts } = llamadas[0];
  assert.strictEqual(cmd, process.execPath);
  assert.deepStrictEqual(args, [HOOK, '--background']);
  assert.strictEqual(opts.detached, true);
  assert.strictEqual(opts.stdio, 'ignore');
  assert.strictEqual(opts.windowsHide, true);
  assert.strictEqual(opts.cwd, '/casa');
  assert.ok(soltado, 'unref: el gancho no lo espera');
  assert.strictEqual(A.launch({ home: '/casa', env: {}, spawnFn: () => { throw new Error('sin node'); } }), false, 'un lanzamiento que falla no tira');
});

/** Lo que toca la máquina, de prueba. `procs`: lista de respuestas de processes(), la última se repite. */
function deps({ local = [1, 20, 0], pin = [3, 7, 2], procs = [[]], upgrade = { status: 0, out: 'engram 1.20.0 → 3.7.2\n✓ engram 3.7.2 instalado, con la memoria contada completa. Respaldo: /r\n   Falta, en una terminal (hace preguntas): engram setup claude-code — y reiniciar las sesiones.\n' } } = {}) {
  let t = NOW; let i = 0;
  const d = {
    corridas: 0, esperas: 0,
    now: () => t,
    sleep: async (ms) => { d.esperas++; t += ms; },
    cmp: (a, b) => { for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; },
    fmt: (v) => v.join('.'),
    versions: () => ({ local, pin }),
    processes: () => procs[Math.min(i++, procs.length - 1)],
    runUpgrade: () => { d.corridas++; return upgrade; },
  };
  return d;
}

test('background_AlDiaOAdelantada_NoCorreNiGastaElIntento', async () => {
  const st = tmp();
  try {
    const d1 = deps({ local: [3, 7, 2] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d1 }), 'al-dia');
    const d2 = deps({ local: [3, 8, 0] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d2 }), 'adelantada');
    const d3 = deps({ local: null });
    assert.strictEqual(await A.background({ stateDir: st, deps: d3 }), 'sin-engram');
    assert.strictEqual(d1.corridas + d2.corridas + d3.corridas, 0, 'nunca baja de versión ni corre sin engram');
    assert.ok(!fs.existsSync(path.join(st, A.STATUS)), 'sin estado: no gastó el intento del día');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_ConUnaSesionAbierta_SeVaSinCorrerYSinGastarElIntento', async () => {
  const st = tmp();
  try {
    const d = deps({ procs: [[4242]] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d, quietWaitMs: 30000, pollMs: 5000 }), 'ocupado');
    assert.strictEqual(d.corridas, 0);
    assert.ok(d.esperas >= 5, 'esperó a que se fuera el engram de la sesión que se cerraba');
    // queda dicho que esperó (un engram suelto lo trabaría siempre en silencio), sin gastar el intento del día
    const s1 = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.deepStrictEqual(s1.espera, { fecha: new Date(NOW + 30000).toISOString(), procesos: 1, hasta: '3.7.2' });
    assert.strictEqual(s1.intento, undefined);
    assert.strictEqual(A.decide(base(st)).launch, true, 'la espera no gasta el intento del día');
    assert.match(fs.readFileSync(path.join(st, A.LOG), 'utf8'), /sesión de Claude Code o de Codex abierta/);
    // con un intento anterior, la espera se suma sin borrarlo; el próximo intento corrido la reemplaza
    const ayer = new Date(NOW - 30 * 3600e3).toISOString();
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ intento: ayer, estado: 'terminado', salida: 1, resumen: '⛔ x' }));
    await A.background({ stateDir: st, deps: deps({ procs: [[4242]] }), quietWaitMs: 0 });
    const s2 = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s2.intento, ayer);
    assert.strictEqual(s2.salida, 1);
    assert.ok(s2.espera);
    await A.background({ stateDir: st, deps: deps() });
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).espera, undefined);
    const dn = deps({ procs: [null] });
    assert.strictEqual(await A.background({ stateDir: st, deps: dn }), 'sin-procesos', 'sin poder ver los procesos no actualiza');
    assert.strictEqual(dn.corridas, 0);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_CuandoEngramQuedaQuieto_CorreYDejaElEstado', async () => {
  const st = tmp();
  try {
    const d = deps({ procs: [[4242], [4242], []] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d, quietWaitMs: 60000, pollMs: 5000 }), 'actualizado');
    assert.strictEqual(d.corridas, 1);
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.estado, 'terminado');
    assert.strictEqual(s.salida, 0);
    assert.strictEqual(s.desde, '1.20.0');
    assert.strictEqual(s.hasta, '3.7.2');
    assert.match(s.resumen, /^✓ engram 3\.7\.2 instalado/);
    assert.match(s.resumen, /engram setup claude-code/);
    assert.strictEqual(s.registro, path.join(st, A.LOG));
    assert.ok(!fs.existsSync(path.join(st, A.LOCK)), 'soltó el candado');
    // el mismo día, otro cierre no vuelve a correr
    const d2 = deps({ local: [1, 20, 0] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d2 }), 'ya-hoy');
    assert.strictEqual(d2.corridas, 0);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_SiNoPudo_DejaElMotivoYLaSalida', async () => {
  const st = tmp();
  try {
    const out = 'engram 1.20.0 → 3.7.2\n   instalado con: brew\n⛔ Homebrew trae la 3.8.0, no la 3.7.2, y para usar el archivo publicado ~/.local/bin tiene que estar en el PATH\n   No se instaló nada.\n';
    const d = deps({ upgrade: { status: 1, out } });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'fallo');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.salida, 1);
    assert.match(s.resumen, /^⛔ Homebrew trae la 3\.8\.0/);
    assert.match(fs.readFileSync(path.join(st, A.LOG), 'utf8'), /instalado con: brew/, 'todo lo que dijo queda en el registro');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_ConOtroIntentoConElCandado_NoCorre', async () => {
  const st = tmp();
  try {
    fs.writeFileSync(path.join(st, A.LOCK), String(process.pid));
    const d = deps();
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'candado');
    assert.strictEqual(d.corridas, 0);
    assert.ok(fs.existsSync(path.join(st, A.LOCK)), 'el candado ajeno no se toca');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_ElRegistroTieneTope', async () => {
  const st = tmp();
  try {
    const grande = `${'x'.repeat(200)}\n`.repeat(1000);
    await A.background({ stateDir: st, deps: deps({ upgrade: { status: 1, out: `${grande}⛔ algo\n` } }) });
    assert.ok(fs.statSync(path.join(st, A.LOG)).size <= 64 * 1024, 'el registro no crece sin tope');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('guion_ConUnaCasaDeLaboratorio_NoLanzaNiEscribe', () => {
  const casa = tmp();
  try {
    const r = spawnSync(process.execPath, [HOOK], { input: '{"hook_event_name":"SessionEnd"}', encoding: 'utf8', windowsHide: true, timeout: 20000,
      env: { ...process.env, HOME: casa, USERPROFILE: casa } });
    assert.strictEqual(r.status, 0);
    assert.deepStrictEqual(fs.readdirSync(casa), [], 'no escribió nada en la casa');
    const rb = spawnSync(process.execPath, [HOOK, '--background'], { encoding: 'utf8', windowsHide: true, timeout: 20000,
      env: { ...process.env, HOME: casa, USERPROFILE: casa } });
    assert.strictEqual(rb.status, 0);
    assert.deepStrictEqual(fs.readdirSync(casa), [], 'el proceso de fondo tampoco, aunque lo lancen a mano');
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});

test('summary_TomaElVeredictoYLoQueSigue', () => {
  assert.strictEqual(A.summary('a\nb\n✓ listo\n   falta x\n   y\nz\n'), '✓ listo\n   falta x\n   y');
  assert.strictEqual(A.summary('uno\ndos\ntres\ncuatro'), 'dos\ntres\ncuatro', 'sin veredicto: las últimas tres');
});
