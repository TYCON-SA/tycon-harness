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
    fs.writeFileSync(path.join(st, 'engram-upgrade-alarm.json'), '{"fase":"instalando","respaldo":"/r"}');
    assert.strictEqual(A.decide(base(st)).launch, true, 'la de una ejecución cortada mientras instalaba la decide la mirada previa');
    fs.rmSync(path.join(st, 'engram-upgrade-alarm.json'));

    assert.strictEqual(A.decide(base(st, { event: { reason: 'clear' } })).launch, false, '/clear deja la sesión viva');
    assert.strictEqual(A.decide(base(st, { event: { reason: 'logout' } })).launch, true);
    assert.strictEqual(A.decide(base(st, { env: { ENGRAM_DATA_DIR: '/lab/otra-base' } })).launch, false, 'otra base que la de siempre');
    assert.strictEqual(A.decide(base(st, { env: { ENGRAM_DATA_DIR: path.join('/casa', '.engram') } })).launch, true, 'la de siempre, escrita');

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
  assert.strictEqual(A.launch({ home: '/casa', env: { X: '1', TYCON_ENGRAM_RELEASES_URL: 'https://espejo.invalid' }, spawnFn: fake }), true);
  assert.strictEqual(llamadas.length, 1);
  const { cmd, args, opts } = llamadas[0];
  assert.deepStrictEqual(opts.env, { X: '1' }, 'el ejecutable sale de las versiones publicadas, no de un espejo heredado');
  assert.strictEqual(cmd, process.execPath);
  assert.deepStrictEqual(args, [HOOK, '--background']);
  assert.strictEqual(opts.detached, true);
  assert.strictEqual(opts.stdio, 'ignore');
  assert.strictEqual(opts.windowsHide, true);
  assert.strictEqual(opts.cwd, '/casa');
  assert.ok(soltado, 'unref: el gancho no lo espera');
  assert.strictEqual(A.launch({ home: '/casa', env: {}, spawnFn: () => { throw new Error('sin node'); } }), false, 'un lanzamiento que falla no tira');
});

/**
 * Lo que toca la máquina, de prueba. `procs`: lista de respuestas (los pids de las sesiones; null = no se pueden ver), la
 * última se repite. `server`: el pid del servidor compartido, o null. `stopOk`/`startOk`: si pararlo y relanzarlo andan.
 * `alarmAfter`: si la actualización deja la alarma. Anota en `orden` lo que hizo con el servidor y la actualización.
 */
function deps({ local = [1, 20, 0], pin = [3, 7, 2], procs = [[]], server = null, stopOk = true, startOk = true, alarmAfter = false,
  pre = { status: 0, out: '   haría: respaldo, instalar, contar de nuevo\n' }, start = NOW,
  upgrade = { status: 0, out: 'engram 1.20.0 → 3.7.2\n✓ engram 3.7.2 instalado, con la memoria contada completa. Respaldo: /r\n   Falta, en una terminal (hace preguntas): engram setup claude-code — y reiniciar las sesiones.\n' } } = {}) {
  let t = start; let i = 0;
  const d = {
    corridas: 0, esperas: 0, orden: [],
    preflight: () => { d.orden.push('mirar'); return pre; },
    now: () => t,
    sleep: async (ms) => { d.esperas++; t += ms; },
    cmp: (a, b) => { for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; },
    fmt: (v) => v.join('.'),
    versions: () => ({ local, pin }),
    engramState: () => {
      const s = procs[Math.min(i++, procs.length - 1)];
      return s === null ? null : { sessions: s, server, port: 7437 };
    },
    stopServer: async (pid) => { d.orden.push(`parar ${pid}`); return stopOk; },
    startServer: async () => { d.orden.push('lanzar'); return startOk ? { ok: true, detail: '' } : { ok: false, detail: 'no escucha' }; },
    alarm: () => alarmAfter,
    runUpgrade: () => { d.corridas++; d.orden.push('actualizar'); return upgrade; },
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
    // queda dicho que esperó, sin gastar el intento del día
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

// ── el servidor compartido que lanza el plugin de engram (`engram serve`, vivo sin sesiones a propósito) ──────────

test('background_ConSoloElServidorCompartido_LoParaActualizaYLoVuelveALanzar', async () => {
  const st = tmp();
  try {
    const d = deps({ procs: [[4242], []], server: 6374 });
    assert.strictEqual(await A.background({ stateDir: st, deps: d, quietWaitMs: 60000, pollMs: 5000 }), 'actualizado');
    assert.deepStrictEqual(d.orden, ['mirar', 'parar 6374', 'actualizar', 'lanzar'], 'mira antes, lo para antes y lo lanza después, una vez');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.servidor, 'vuelto a lanzar');
    assert.strictEqual(s.salida, 0);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_ConSesionesYElServidor_EsperaSinTocarElServidor', async () => {
  const st = tmp();
  try {
    const d = deps({ procs: [[4242]], server: 6374 });
    assert.strictEqual(await A.background({ stateDir: st, deps: d, quietWaitMs: 20000, pollMs: 5000 }), 'ocupado');
    assert.deepStrictEqual(d.orden, [], 'con una sesión abierta, ni lo para ni actualiza');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).espera.procesos, 1, 'cuenta sólo las sesiones');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_SiNoPuedeParaElServidor_NoActualiza', async () => {
  const st = tmp();
  try {
    const d = deps({ server: 6374, stopOk: false });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'fallo');
    assert.deepStrictEqual(d.orden, ['mirar', 'parar 6374']);
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.salida, 1);
    assert.match(s.resumen, /^⛔ no pude parar el servidor compartido de engram \(proceso 6374\): no actualicé nada/);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_ConLaAlarmaDespuesDeActualizar_NoVuelveALanzarElServidor', async () => {
  const st = tmp();
  try {
    const d = deps({ server: 6374, alarmAfter: true, upgrade: { status: 3, out: '🛑 BAJÓ LA MEMORIA CONTADA\n' } });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'fallo');
    assert.deepStrictEqual(d.orden, ['mirar', 'parar 6374', 'actualizar'], 'con la alarma no se abre la base con nada');
    assert.match(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).servidor, /^no lo volví a lanzar: quedó la alarma/);
    // y una actualización que no pudo (salida 1, sin alarma) lo vuelve a lanzar con el engram que quedó
    const st2 = tmp();
    try {
      const d2 = deps({ server: 6374, upgrade: { status: 1, out: '⛔ no se pudo\n' } });
      await A.background({ stateDir: st2, deps: d2 });
      assert.deepStrictEqual(d2.orden, ['mirar', 'parar 6374', 'actualizar', 'lanzar']);
    } finally { fs.rmSync(st2, { recursive: true, force: true }); }
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('serverPort_ElDelPluginOElDeclarado_yNingunoConENGRAM_URLoSocket', () => {
  assert.strictEqual(A.serverPort({}), 7437, 'el del plugin');
  assert.strictEqual(A.serverPort({ ENGRAM_PORT: '7500' }), 7500);
  assert.strictEqual(A.serverPort({ ENGRAM_PORT: 'abc' }), 7437, 'uno que no es un puerto: el del plugin, como el plugin');
  assert.strictEqual(A.serverPort({ ENGRAM_URL: 'http://127.0.0.1:7600' }), null, 'con ENGRAM_URL, aunque sea de esta máquina, el plugin no maneja el servidor');
  assert.strictEqual(A.serverPort({ ENGRAM_URL: 'https://engram.ejemplo.invalid:7437' }), null, 'un servidor externo no se toca');
  assert.strictEqual(A.serverPort({ ENGRAM_URL: 'no es una dirección' }), null);
  assert.strictEqual(A.serverPort({ ENGRAM_SOCKET: '/tmp/engram.sock' }), null);
});

test('parse_QuienEscuchaEnElPuerto_EnLasTresFormas', () => {
  assert.deepStrictEqual([...A.parseLsof('6374\n')], [6374]);
  assert.deepStrictEqual([...A.parseLsof('')], []);
  const ss = 'LISTEN 0 4096 127.0.0.1:7437 0.0.0.0:* users:(("engram",pid=6374,fd=3))\nLISTEN 0 4096 127.0.0.1:17437 0.0.0.0:* users:(("otro",pid=99,fd=3))\n';
  assert.deepStrictEqual([...A.parseSs(ss, 7437)], [6374], 'sólo el del puerto, no uno que termina igual');
  const netstat = [
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    127.0.0.1:7437         0.0.0.0:0              LISTENING       6374',
    '  TCP    127.0.0.1:7437         127.0.0.1:50000        ESTABLISHED     6374',
    '  TCP    127.0.0.1:50000        127.0.0.1:7437         ESTABLISHED     8000',
    '  TCP    [::]:7437              [::]:0                 ABHÖREN         6375',
    '  TCP    0.0.0.0:17437          0.0.0.0:0              LISTENING       99',
  ].join('\r\n');
  assert.deepStrictEqual([...A.parseNetstat(netstat, 7437)].sort(), [6374, 6375], 'sólo los que escuchan, en cualquier idioma');
});

test('engramState_SeparaElServidorDeLasSesiones', () => {
  const lst = (port) => (port === 7437 ? new Set([6374]) : new Set());
  assert.deepStrictEqual(A.engramState({ env: {}, processes: () => [100, 6374, 200], listeners: lst }), { sessions: [100, 200], server: 6374, port: 7437 });
  assert.deepStrictEqual(A.engramState({ env: { ENGRAM_URL: 'https://otra.invalid' }, processes: () => [6374], listeners: lst }),
    { sessions: [6374], server: null, port: null }, 'con un servidor externo, todo engram local cuenta como sesión');
  assert.deepStrictEqual(A.engramState({ env: {}, processes: () => [100], listeners: () => null }), { sessions: [100], server: null, port: 7437 },
    'sin poder ver quién escucha, no se toca nada');
  assert.strictEqual(A.engramState({ env: {}, processes: () => null }), null);
});

// De punta a punta, con un servidor de mentira en un puerto libre y una casa de prueba (nunca el servidor real): el
// relanzamiento lo deja escuchando, quién escucha se ve con lsof / ss, y pararlo lo saca. En Windows (netstat y
// taskkill) lo mide el laboratorio de Windows.
test('servidor_DePuntaAPunta_LanzarVerYParar', { skip: process.platform === 'win32' ? 'lo mide el laboratorio de Windows' : false }, async (t) => {
  if (A.listenerPids(1) === null) { t.skip('sin lsof ni ss en esta máquina: NO MEDIDO'); return; }
  const casa = tmp();
  const port = await new Promise((res) => { const s = require('net').createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const bin = path.join(casa, 'bin', 'engram');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  // `engram serve` de mentira: escucha en ENGRAM_PORT y anota con qué lo lanzaron
  fs.writeFileSync(bin, `#!/bin/sh\necho "$1 autosync=$ENGRAM_CLOUD_AUTOSYNC" > "${casa}/lanzado.txt"\nexec "${process.execPath}" -e 'require("http").createServer((q,r)=>r.end("ok")).listen(Number(process.env.ENGRAM_PORT),"127.0.0.1")'\n`);
  fs.chmodSync(bin, 0o755);
  let pid = null;
  try {
    const r = await A.startServer({ home: casa, env: { PATH: process.env.PATH }, port, which: () => bin });
    const l = A.listenerPids(port);
    assert.deepStrictEqual(r, { ok: true, detail: '' }, 'escucha después de lanzarlo');
    assert.strictEqual(fs.readFileSync(path.join(casa, 'lanzado.txt'), 'utf8').trim(), 'serve autosync=1', 'como lo lanza el plugin');
    assert.ok(fs.existsSync(path.join(casa, '.engram', 'serve.err.log')), 'los errores, al mismo archivo que el plugin');
    assert.strictEqual(l.size, 1);
    pid = [...l][0];
    assert.strictEqual(await A.stopServer(pid), true, 'pararlo lo saca');
    assert.strictEqual(A.listenerPids(port).size, 0);
    pid = null;
  } finally {
    if (pid) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
    fs.rmSync(casa, { recursive: true, force: true });
  }
});

// ── lo que encontró la revisión: fallos que se repiten, la mirada previa, una sesión que se abre, el candado ─────────

test('background_UnFalloQueSeRepite_EsperaCadaVezMasYNoDejaUnRespaldoPorDia', async () => {
  const st = tmp();
  try {
    const falla = { status: 1, out: '⛔ Homebrew trae la 3.8.0, no la 3.7.2\n   No se instaló nada.\n' };
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ upgrade: falla }) }), 'fallo');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).fallos, 1);
    // al otro día (25 h) se reintenta una vez; falla igual: ya son dos
    const d2 = deps({ upgrade: falla, start: NOW + 25 * 3600e3 });
    assert.strictEqual(await A.background({ stateDir: st, deps: d2 }), 'fallo');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).fallos, 2);
    // un día después del segundo, todavía no (espera 2 días): ni mira ni actualiza
    const d3 = deps({ upgrade: falla, start: NOW + 50 * 3600e3 });
    assert.strictEqual(await A.background({ stateDir: st, deps: d3 }), 'espera-fallo');
    assert.deepStrictEqual(d3.orden, []);
    // si cambió la versión pedida, se intenta enseguida
    const d4 = deps({ pin: [3, 8, 0], start: NOW + 50 * 3600e3 });
    assert.strictEqual(await A.background({ stateDir: st, deps: d4 }), 'actualizado');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).fallos, undefined, 'el que pudo no cuenta fallos');
    assert.deepStrictEqual([1, 2, 3, 4, 9].map(A.backoffDays), [1, 2, 4, 7, 7]);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_SiLaMiradaPreviaNoPuede_NoParaElServidorNiRespalda', async () => {
  const st = tmp();
  try {
    const d = deps({ server: 6374, pre: { status: 1, out: '⛔ falta la herramienta de la base: sin ella no puedo respaldar\n' } });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'fallo');
    assert.deepStrictEqual(d.orden, ['mirar'], 'ni para el servidor ni corre la actualización');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.match(s.resumen, /^⛔ falta la herramienta de la base/);
    assert.strictEqual(s.fallos, 1);
    // no dejó respaldo: espera, pero nunca llega al tope (si se arregla, lo vuelve a intentar)
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ ...s, fallos: A.MAX_FAILURES - 1, intento: new Date(NOW - 30 * 24 * 3600e3).toISOString() }));
    await A.background({ stateDir: st, deps: deps({ server: 6374, pre: { status: 1, out: '⛔ falta la herramienta de la base\n' } }) });
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).fallos, A.MAX_FAILURES - 1);
    // con engram apagado en el arnés, ni lo anota como fallo
    const st2 = tmp();
    try {
      const d2 = deps({ server: 6374, pre: { status: 0, out: '⚠ engram está instalado pero el arnés lo tiene apagado en esta máquina\n' } });
      assert.strictEqual(await A.background({ stateDir: st2, deps: d2 }), 'apagado');
      assert.deepStrictEqual(d2.orden, ['mirar']);
      assert.ok(!fs.existsSync(path.join(st2, A.STATUS)));
    } finally { fs.rmSync(st2, { recursive: true, force: true }); }
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_UnaSesionQueSeAbreJustoAntes_NoGastaElIntentoYVuelveAlServidor', async () => {
  const st = tmp();
  try {
    const d = deps({ server: 6374, upgrade: { status: 1, out: '⛔ hay 1 proceso(s) de engram andando (las sesiones…). No toqué nada.\n' } });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'ocupado');
    assert.deepStrictEqual(d.orden, ['mirar', 'parar 6374', 'actualizar', 'lanzar'], 'vuelve a lanzar el servidor que paró');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.intento, undefined, 'no gastó el intento del día');
    assert.ok(s.espera);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_EsperaTresMiradasQuietas_AntesDeTocarNada', async () => {
  const st = tmp();
  try {
    // quieto, una sesión que vuelve, quieto otra vez: necesita tres quietas seguidas
    const d = deps({ procs: [[], [9], [], [], []] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d, quietWaitMs: 60000, pollMs: 5000 }), 'actualizado');
    assert.strictEqual(d.esperas, 4, 'una mirada con una sesión vuelve a contar desde cero');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('takeLock_ElDeUnProcesoMuertoSeRetoma_yCadaUnoSueltaSoloElPropio', () => {
  const st = tmp();
  try {
    fs.writeFileSync(path.join(st, A.LOCK), '999999999');
    const soltar = A.takeLock(st);
    assert.ok(soltar, 'el candado de un proceso muerto se retoma');
    assert.strictEqual(fs.readFileSync(path.join(st, A.LOCK), 'utf8'), String(process.pid));
    assert.strictEqual(A.takeLock(st), null, 'el propio, vivo, no se toma dos veces');
    // otro lo tomó en el medio: un proceso vivo que no es éste (el que lanzó la prueba; el pid 1 no existe en Windows)
    fs.writeFileSync(path.join(st, A.LOCK), String(process.ppid));
    soltar();
    assert.ok(fs.existsSync(path.join(st, A.LOCK)), 'no borra el candado de otro');
    // un candado de más de una hora es viejo aunque su número lo tenga hoy otro proceso vivo
    const escrito = fs.statSync(path.join(st, A.LOCK)).mtimeMs;
    assert.strictEqual(A.lockAlive(st, escrito), true);
    assert.strictEqual(A.lockAlive(st, escrito + 61 * 60e3), false);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

// ── la segunda pasada: el tope de fallos, otra mirada antes de parar, otra ejecución a mano, los textos del guion ───

test('fallos_ConTopeLaCuentaSigueAunCortadaYUnRelojRotoNoFrena', () => {
  const v = { desde: '1.20.0', hasta: '3.7.2' };
  const falla = (fallos, intento) => ({ ...v, estado: 'terminado', salida: 1, fallos, intento: new Date(intento).toISOString() });
  assert.strictEqual(A.sameFailureWaiting(falla(A.MAX_FAILURES, NOW - 90 * 24 * 3600e3), { ...v, now: NOW }), true, 'con el tope no se reintenta solo, pase el tiempo que pase');
  assert.strictEqual(A.sameFailureWaiting(falla(A.MAX_FAILURES, NOW), { desde: '1.20.0', hasta: '3.8.0', now: NOW }), false, 'otra versión pedida, enseguida');
  assert.strictEqual(A.priorFailures({ ...v, estado: 'corriendo', fallos: 2 }, v.desde, v.hasta), 3, 'el que quedó a medias cuenta como uno más');
  assert.strictEqual(A.priorFailures({ ...v, estado: 'corriendo' }, v.desde, v.hasta), 1);
  assert.strictEqual(A.sameFailureWaiting(falla(1, NOW + 200 * 24 * 3600e3), { ...v, now: NOW }), false, 'una fecha meses adelante no frena');
  assert.strictEqual(A.sameFailureWaiting(falla(1, NOW - 3600e3), { ...v, now: NOW }), true);
});

test('decide_ApagadoRetomadoYLaEsperaDeUnFalloConLoBarato', () => {
  const st = tmp();
  try {
    assert.strictEqual(A.decide(base(st, { env: { TYCON_ENGRAM: '0' } })).launch, false, 'engram apagado en el arnés');
    assert.strictEqual(A.decide(base(st, { event: { reason: 'resume' } })).launch, false, 'retomar otra sesión la deja viva');
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ desde: '1.20.0', hasta: '3.7.2', estado: 'terminado', salida: 1, fallos: 3, intento: new Date(NOW - 2 * 24 * 3600e3).toISOString() }));
    assert.strictEqual(A.decide(base(st, { pin: () => '3.7.2' })).launch, false, 'tres fallos: espera 4 días, sin lanzar un proceso por cierre');
    assert.strictEqual(A.decide(base(st, { pin: () => '3.8.0' })).launch, true, 'con otra versión pedida, lanza');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_UnaSesionQueSeAbreDuranteLaMiradaPrevia_NoParaNada', async () => {
  const st = tmp();
  try {
    // tres miradas quietas, la previa, y en la mirada de después aparece una sesión
    const d = deps({ server: 6374, procs: [[], [], [], [77]] });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'ocupado');
    assert.deepStrictEqual(d.orden, ['mirar'], 'ni para el servidor ni actualiza');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.intento, undefined);
    assert.strictEqual(s.espera.procesos, 1);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_ConOtraEjecucionAMano_NoVuelveALanzarElServidor', async () => {
  const st = tmp();
  try {
    const d = deps({ server: 6374, upgrade: { status: 1, out: '⛔ este guion ya se está ejecutando en otra terminal (proceso 4321). No toqué nada.\n' } });
    assert.strictEqual(await A.background({ stateDir: st, deps: d }), 'ocupado', 'no gasta el intento del día');
    assert.deepStrictEqual(d.orden, ['mirar', 'parar 6374', 'actualizar'], 'relanzarlo en medio de la otra le dejaría la alarma');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).intento, undefined);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('textos_LasFrasesQueSeLeenSonLasDeEngramUpgrade', () => {
  // si alguien cambia la redacción de engram-upgrade.js, el automático dejaría de reconocerlas en silencio
  const src = fs.readFileSync(path.join(__dirname, '..', 'setup', 'engram-upgrade.js'), 'utf8');
  assert.match(src, A.BUSY_RE, 'los procesos de engram andando');
  assert.match(src, A.OTHER_RUN_RE, 'otra ejecución con el candado');
  assert.match(src, A.OFF_RE, 'la integración apagada');
});

test('background_ConUnServidorAjeno_LaEsperaLoAnota', async () => {
  const st = tmp();
  try {
    const d = deps({ procs: [[4242]] });
    d.engramState = () => ({ sessions: [4242], server: null, port: null });
    assert.strictEqual(await A.background({ stateDir: st, deps: d, quietWaitMs: 0 }), 'ocupado');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).espera.externo, true);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

// ── «falta sqlite3»: no gasta el día ────────────────────────────────────────────────────────────────────────────────
// En Windows, winget instala sqlite3 y suma su carpeta al PATH del usuario, pero los procesos abiertos antes no lo ven:
// la mirada previa dice «falta sqlite3». Cerrar VS Code para que tome el PATH nuevo cierra también una sesión con el
// PATH viejo, y su cierre vuelve a mirar: ni ése ni el siguiente pueden gastar el día. Esa causa reintenta en una hora
// y no cuenta como fallo.
const FALTA_SQLITE = { status: 1, out: '⛔ falta sqlite3: sin él no puedo respaldar la base ni contar la memoria, y sin contar no sé si se perdió algo. No toqué nada.\n' };

test('background_SinSqlite3_NoGastaElDiaNiCuentaComoFallo_yReintentaEnUnaHora', async () => {
  const st = tmp();
  try {
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ pre: FALTA_SQLITE }) }), 'fallo');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.causa, 'sin-sqlite3');
    assert.ok(!s.fallos, `no cuenta como fallo (fallos: ${s.fallos})`);
    assert.strictEqual(A.decide(base(st, { now: NOW + 30 * 60e3, pin: () => '3.7.2' })).launch, false, 'media hora después, todavía no');
    assert.strictEqual(A.decide(base(st, { now: NOW + 61 * 60e3, pin: () => '3.7.2' })).launch, true, 'una hora después, sí: no espera el día');
    // el cierre de VS Code para tomar el PATH nuevo: la sesión que se cierra todavía tiene el viejo y vuelve a fallar igual
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ pre: FALTA_SQLITE, start: NOW + 61 * 60e3 }) }), 'fallo');
    const s2 = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.ok(!s2.fallos, `tampoco ése cuenta (fallos: ${s2.fallos})`);
    // la próxima sesión, ya con sqlite3 a la vista, actualiza una hora después
    assert.strictEqual(A.decide(base(st, { now: NOW + 123 * 60e3, pin: () => '3.7.2' })).launch, true);
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ start: NOW + 123 * 60e3 }) }), 'actualizado');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_SinSqlite3QueSigueFaltando_DespuesDeTresVecesEsperaUnDia', async () => {
  const st = tmp();
  try {
    // un sqlite3 que de verdad no está (Linux sin instalar): no puede lanzar un proceso de fondo cada hora para siempre
    let t = NOW;
    for (let i = 1; i <= A.SHORT_RETRIES; i++) {
      assert.strictEqual(await A.background({ stateDir: st, deps: deps({ pre: FALTA_SQLITE, start: t }) }), 'fallo');
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).faltas, i);
      t += 61 * 60e3;
      assert.strictEqual(A.decide(base(st, { now: t, pin: () => '3.7.2' })).launch, true, `después de la falta ${i}, una hora`);
    }
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ pre: FALTA_SQLITE, start: t }) }), 'fallo');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.faltas, A.SHORT_RETRIES + 1);
    assert.ok(!s.fallos, 'sigue sin contar como fallo');
    assert.strictEqual(A.decide(base(st, { now: t + 2 * 3600e3, pin: () => '3.7.2' })).launch, false, 'la cuarta espera un día');
    assert.strictEqual(A.decide(base(st, { now: t + 25 * 3600e3, pin: () => '3.7.2' })).launch, true);
    // después crece como un fallo repetido, sin tope: la sexta espera 4 días
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ ...s, faltas: A.SHORT_RETRIES + 3, intento: new Date(t).toISOString() }));
    assert.strictEqual(A.decide(base(st, { now: t + 3 * 24 * 3600e3, pin: () => '3.7.2' })).launch, false, 'la sexta, a los 3 días, todavía no');
    assert.strictEqual(A.decide(base(st, { now: t + 4 * 24 * 3600e3 + 60e3, pin: () => '3.7.2' })).launch, true, 'a los 4 días, sí');
    // si cambia la versión que fija el arnés, la espera larga no sigue: vuelve a la hora, y la cuenta arranca de nuevo
    assert.strictEqual(A.decide(base(st, { now: t + 2 * 3600e3, pin: () => '3.8.0' })).launch, true, 'otra versión pedida: una hora');
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ pre: FALTA_SQLITE, pin: [3, 8, 0], start: t + 2 * 3600e3 }) }), 'fallo');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8')).faltas, 1, 'hacia otra versión, la cuenta empieza en 1');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('background_SinSqlite3_DespuesDeFallosReales_NoSumaNiBorraLaCuenta', async () => {
  const st = tmp();
  try {
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ desde: '1.20.0', hasta: '3.7.2', estado: 'terminado', salida: 1, fallos: 2, intento: new Date(NOW - 3 * 24 * 3600e3).toISOString() }));
    assert.strictEqual(await A.background({ stateDir: st, deps: deps({ pre: FALTA_SQLITE }) }), 'fallo');
    const s = JSON.parse(fs.readFileSync(path.join(st, A.STATUS), 'utf8'));
    assert.strictEqual(s.fallos, 2, 'los dos fallos reales siguen; éste no suma');
    assert.strictEqual(A.priorFailures(s, '1.20.0', '3.7.2'), 2);
    assert.strictEqual(A.sameFailureWaiting(s, { desde: '1.20.0', hasta: '3.7.2', now: NOW + 2 * 3600e3 }), false, 'no espera días por esta causa');
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('decide_UnSinSqlite3AnotadoPorElGanchoViejo_TambienReintentaEnUnaHora', () => {
  const st = tmp();
  try {
    // así lo dejó el gancho de antes en la VM: sin la causa, con un fallo sumado y el resumen de la mirada previa
    const viejo = { desde: '1.20.0', hasta: '3.7.2', estado: 'terminado', salida: 1, fallos: 1, intento: new Date(NOW).toISOString(), resumen: FALTA_SQLITE.out.trim() };
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify(viejo));
    assert.strictEqual(A.decide(base(st, { now: NOW + 61 * 60e3, pin: () => '3.7.2' })).launch, true, 'no espera el día');
    assert.strictEqual(A.priorFailures(viejo, '1.20.0', '3.7.2'), 0, 'el fallo que sumó no cuenta');
    assert.strictEqual(A.sameFailureWaiting(viejo, { desde: '1.20.0', hasta: '3.7.2', now: NOW + 61 * 60e3 }), false);
    // otro fallo de la mirada previa (sin la frase) sigue esperando el día
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ ...viejo, resumen: '⛔ falta la herramienta de la base' }));
    assert.strictEqual(A.decide(base(st, { now: NOW + 61 * 60e3, pin: () => '3.7.2' })).launch, false);
    // el estado del gancho de ahora lleva formato: un fallo de la actualización entera con esa frase, sin la causa, no se
    // toma por el viejo (no reintenta cada hora sin tope)
    fs.writeFileSync(path.join(st, A.STATUS), JSON.stringify({ ...viejo, formato: 2 }));
    assert.strictEqual(A.decide(base(st, { now: NOW + 61 * 60e3, pin: () => '3.7.2' })).launch, false);
    assert.strictEqual(A.priorFailures({ ...viejo, formato: 2 }, '1.20.0', '3.7.2'), 1);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});

test('textos_LaFaltaDeSqlite3EsLaFraseDeEngramUpgrade', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'setup', 'engram-upgrade.js'), 'utf8');
  assert.ok(A.SQLITE_MISSING_RE instanceof RegExp, 'el gancho exporta la frase que reconoce');
  assert.match(src, A.SQLITE_MISSING_RE);
  assert.match(FALTA_SQLITE.out, A.SQLITE_MISSING_RE);
});
