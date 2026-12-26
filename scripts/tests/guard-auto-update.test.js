'use strict';
// guard-auto-update.test.js — the session-start hook that launches the passwordless update of the production guard
// and the three cases of the production notice when the guard is old. Nothing here touches
// the real system: a fake system root, a fake HOME and a fake `sudo` that only writes down how it was called.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'guard-auto-update.js');
const GA = require(HOOK);
const NOTICE = require(path.join(ROOT, 'scripts', 'hooks', 'guard-update-notice.js'));

// A machine: the fake root with /opt/tycon, the downloaded harness with its manifest, and its team profile.
// `stale` is the judgment of the startup notice (production-notice.js): true = the guard is old, false = up to date,
// 'error' = it could not compare.
function lab({ permission = true, update = 'auto', installed = 'aaa', running = 'bbb', opt = true, log = null, downloadedAt = null, stale = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-auto-')));
  const sys = path.join(root, 'sys');
  const prod = path.join(sys, 'opt', 'tycon', 'production');
  if (opt) fs.mkdirSync(path.join(sys, 'opt', 'tycon', 'setup'), { recursive: true });
  if (opt) fs.mkdirSync(prod, { recursive: true });
  if (opt && permission) fs.writeFileSync(path.join(prod, 'auto-update.json'), '{}');
  if (opt && installed) fs.writeFileSync(path.join(prod, 'installed-release.json'), JSON.stringify({ commit: installed.padEnd(40, '0'), version: `v-${installed}` }));
  if (opt && log) fs.writeFileSync(path.join(prod, 'update-log.jsonl'), log.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, '.tycon-release.json'), JSON.stringify({ commit: running.padEnd(40, '0'), version: `v-${running}`, downloaded_at: downloadedAt || '2026-11-01T00:00:00Z', files: [] }));
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify(update ? { guard: { update } } : {}));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const calls = path.join(root, 'sudo.calls');
  const sudo = path.join(root, 'sudo');
  // printf, not echo: on Linux /bin/sh is dash, whose echo takes the leading -n as its own option
  fs.writeFileSync(sudo, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\n${'sleep ${SUDO_SLEEP:-0}'}\nexit 0\n`, { mode: 0o755 });
  const isStale = () => { if (stale === 'error') throw new Error('no pude leer lo publicado'); return stale; };
  // accountHome: the account's folder as the system gives it; here the fake HOME is the account's (a real machine)
  const opts = { root: sys, home, arnes, env: {}, sudo, logDir: path.join(root, 'logs'), isStale, accountHome: home };
  return { root, sys, prod, arnes, home, calls, opts };
}
const sudoCalls = (l) => { try { return fs.readFileSync(l.calls, 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
// stable-data: el reloj sólo mide cuánto esperar al proceso de fondo; ningún dato de la prueba depende de la fecha
const waitFor = (fn, ms = 3000) => { const until = Date.now() + ms; while (Date.now() < until) { if (fn()) return true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } return fn(); };

test('8.187 T20 AutoUpdate_Gancho_LanzaSoloConPermisoYAutoYViejo @story-8.187 @ac-19: lanza sólo con la marca, auto y el freno viejo; sin /opt/tycon no lanza; no espera a sudo', { skip: process.platform === 'win32' ? 'sudo de mentira en sh' : false }, () => {
  const cases = [
    [{}, true],
    [{ permission: false }, false],
    [{ update: 'password' }, false],
    [{ update: null }, false],
    [{ running: 'aaa' }, false],
    [{ opt: false }, false],
  ];
  for (const [over, launches] of cases) {
    const l = lab(over);
    const d = GA.decide(l.opts);
    assert.strictEqual(d.launch, launches, `${JSON.stringify(over)}: ${d.reason}`);
    GA.run(l.opts);
    assert.strictEqual(waitFor(() => sudoCalls(l).length > 0, launches ? 3000 : 300), launches, JSON.stringify(over));
    if (launches) assert.deepStrictEqual(sudoCalls(l), [`-n ${path.join(l.sys, 'opt', 'tycon', 'setup', 'update-guard.sh')}`]);
  }
  // un sudo que tarda: el gancho vuelve sin esperarlo, y la salida va a un registro de la carpeta de estado
  const slow = lab();
  const t0 = Date.now();
  GA.run({ ...slow.opts, env: { SUDO_SLEEP: '5' } });
  assert.ok(Date.now() - t0 < 1500, `el gancho esperó ${Date.now() - t0} ms`);
  assert.ok(waitFor(() => fs.existsSync(slow.opts.logDir) && fs.readdirSync(slow.opts.logDir).length > 0), 'la salida va a un registro');
});

test('8.187 T20e AutoUpdate_Gancho_SinShell @story-8.187 @ac-19: sudo y la ruta del freno llegan como argumentos, sin armar un comando de shell', { skip: process.platform === 'win32' ? 'sudo de mentira en sh' : false }, () => {
  const cp = require('child_process');
  const original = cp.spawn;
  const lanzados = [];
  // a fake process: the test writes down the call and launches nothing (T20 runs the real one against the fake sudo)
  cp.spawn = (cmd, args) => {
    lanzados.push([cmd, ...args]);
    const hijo = new (require('events'))();
    hijo.unref = () => {};
    return hijo;
  };
  delete require.cache[HOOK];
  try {
    const l = lab();
    require(HOOK).run(l.opts);
    assert.strictEqual(lanzados.length, 1, JSON.stringify(lanzados));
    const [cmd, ...args] = lanzados[0];
    assert.ok(!/(^|\/)[a-z]*sh$/.test(cmd) && !args.includes('-c'), `sin shell: ${JSON.stringify(lanzados[0])}`);
    assert.deepStrictEqual(args.slice(-2), [l.opts.sudo, path.join(l.sys, 'opt', 'tycon', 'setup', 'update-guard.sh')], 'sudo y la ruta del freno van como argumentos propios');
  } finally {
    cp.spawn = original;
    delete require.cache[HOOK];
  }
});

test('T22 AutoUpdate_Gancho_CasaDePrueba_NoLanza: con una HOME que no es la de la cuenta, no llama al actualizador de la máquina', { skip: process.platform === 'win32' ? 'sudo de mentira en sh' : false }, (t) => {
  const l = lab();
  t.after(() => fs.rmSync(l.root, { recursive: true, force: true }));
  // the account lives elsewhere: this HOME is a test house, as a lab that simulates a session start builds it
  const opts = { ...l.opts, accountHome: l.root };
  const d = GA.decide(opts);
  assert.strictEqual(d.launch, false, d.reason);
  assert.ok(!d.problema, 'una casa de prueba no es un problema que se diga al arrancar');
  GA.run(opts);
  assert.strictEqual(waitFor(() => sudoCalls(l).length > 0, 300), false, 'desde una casa de prueba no se llama al actualizador');
});

test('T22b AutoUpdate_Gancho_CasaDeLaCuenta_Lanza: con la HOME de la cuenta, o sin poder saber cuál es, actualiza como siempre', { skip: process.platform === 'win32' ? 'sudo de mentira en sh' : false }, (t) => {
  for (const accountHome of ['same', null]) {
    const l = lab();
    t.after(() => fs.rmSync(l.root, { recursive: true, force: true }));
    const opts = { ...l.opts, accountHome: accountHome === 'same' ? l.home : null };
    assert.strictEqual(GA.decide(opts).launch, true, String(accountHome));
    GA.run(opts);
    assert.ok(waitFor(() => sudoCalls(l).length > 0), `${accountHome}: llama al actualizador`);
    assert.deepStrictEqual(sudoCalls(l), [`-n ${path.join(l.sys, 'opt', 'tycon', 'setup', 'update-guard.sh')}`]);
  }
});

test('8.187 T21 AutoUpdate_Gancho_NoReintentaLaMismaVersion @story-8.187 @ac-19: con una falla anotada de la versión que corre no lanza; con otra versión, sí', () => {
  const fail = { status: 'failed', attempted_version: 'v-bbb', reason: 'el ensayo frenó', at: '2026-11-09T00:00:00Z' };
  const same = lab({ log: [fail] });
  assert.strictEqual(GA.decide(same.opts).launch, false);
  assert.match(GA.decide(same.opts).reason, /v-bbb/);
  const other = lab({ log: [{ ...fail, attempted_version: 'v-zzz' }] });
  assert.strictEqual(GA.decide(other.opts).launch, true, GA.decide(other.opts).reason);
  // una falla vieja seguida de una actualización buena a otra versión no frena
  const after = lab({ log: [fail, { at: '2026-11-09T01:00:00Z', to_version: 'v-ccc', to: 'c'.repeat(40) }], running: 'ddd' });
  assert.strictEqual(GA.decide(after.opts).launch, true);
});

test('8.187 T20b AutoUpdate_Gancho_ConElFrenoAlDia_NoLanza @story-8.187 @ac-19: una versión nueva del arnés que no cambia el freno no lanza; sin poder juzgarlo, tampoco, y lo dice', () => {
  const upToDate = lab({ stale: false });
  const d = GA.decide(upToDate.opts);
  assert.strictEqual(d.launch, false, d.reason);
  assert.match(d.reason, /al día/);
  const unknown = lab({ stale: 'error' });
  const u = GA.decide(unknown.opts);
  assert.strictEqual(u.launch, false, u.reason);
  assert.strictEqual(u.problema, true);
  assert.match(u.reason, /no pude saber si el freno quedó viejo.*no pude leer lo publicado/);
});

test('8.187 T21b AutoUpdate_Gancho_FallaSinVersion_NoReintenta @story-8.187 @ac-19: una falla anotada sin versión, posterior a la bajada de la que corre, no se relanza en cada sesión; una anterior a la bajada, sí', () => {
  const noVersion = { status: 'failed', attempted_version: null, reason: 'no hay origen de confianza fijado', at: '2026-11-09T00:00:00Z' };
  const afterDownload = lab({ log: [noVersion], downloadedAt: '2026-11-08T00:00:00Z' });
  const d = GA.decide(afterDownload.opts);
  assert.strictEqual(d.launch, false, d.reason);
  assert.match(d.reason, /no hay origen de confianza/);
  // la falla es de antes de bajar la versión que corre: con la nueva se vuelve a intentar
  const beforeDownload = lab({ log: [noVersion], downloadedAt: '2026-11-10T00:00:00Z' });
  assert.strictEqual(GA.decide(beforeDownload.opts).launch, true);
});

test('8.187 T20c AutoUpdate_Gancho_ConfiguracionIlegible_LoDice @story-8.187 @ac-19: sin poder leer guard.update no lanza y lo dice como problema, no como «la organización no eligió»', () => {
  const l = lab();
  fs.writeFileSync(path.join(l.arnes, 'perfil-equipo.json'), '{ esto no es json');
  const d = GA.decide(l.opts);
  assert.strictEqual(d.launch, false);
  assert.strictEqual(d.problema, true, d.reason);
  assert.match(d.reason, /no pude leer si la organización eligió.*JSON ilegible/);
});

test('8.187 T20d AutoUpdate_Gancho_SudoQueFalla_DejaSuSalida @story-8.187 @ac-22: si sudo sale con error, el registro del gancho lo anota y el aviso de arranque lo dice con el comando con contraseña', { skip: process.platform === 'win32' ? 'sudo de mentira en sh' : false }, () => {
  const l = lab({ downloadedAt: new Date().toISOString() });
  fs.writeFileSync(l.opts.sudo, '#!/bin/sh\necho "sudo: a password is required" >&2\nexit 1\n', { mode: 0o755 });
  GA.run(l.opts);
  const exited = () => { try { return fs.readdirSync(l.opts.logDir).some((f) => /exit=1/.test(fs.readFileSync(path.join(l.opts.logDir, f), 'utf8'))); } catch { return false; } };
  assert.ok(waitFor(exited), 'el registro del gancho anota con qué salió sudo');
  const a = NOTICE.atraso({ prod: l.prod, arnes: l.arnes, logDir: l.opts.logDir });
  assert.strictEqual(a.caso, 'no-arranco', JSON.stringify(a));
  assert.strictEqual(a.pideContrasena, true);
  assert.match(a.texto, /a password is required/);
  assert.match(a.texto, /sudo bash .*install-guard\.sh/);
});

test('8.187 T26 AvisoProduccion_ConPermiso_DistingueLosTresCasos @story-8.187 @ac-23: candado vivo o menos de 24 h: se está actualizando; con falla, lo del AC 22; más de 24 h sin renglón: trabado; otro instalador: contraseña', () => {
  const now = Date.parse('2026-11-10T12:00:00Z');
  const args = (l, extra = {}) => ({ prod: l.prod, arnes: l.arnes, now, ...extra });
  // candado de un proceso vivo
  const lock = lab({ downloadedAt: '2026-11-01T00:00:00Z' });
  fs.mkdirSync(path.join(lock.prod, 'update.lock'));
  fs.writeFileSync(path.join(lock.prod, 'update.lock', 'pid'), `${process.pid}\n`);
  const c1 = NOTICE.atraso(args(lock));
  assert.strictEqual(c1.caso, 'actualizando');
  assert.strictEqual(c1.pideContrasena, false);
  // bajada hace menos de 24 h
  const fresh = lab({ downloadedAt: '2026-11-10T02:00:00Z' });
  assert.strictEqual(NOTICE.atraso(args(fresh)).caso, 'actualizando');
  // con una falla anotada
  const failed = lab({ log: [{ status: 'failed', attempted_version: 'v-bbb', reason: 'el ensayo frenó ls', at: '2026-11-09T00:00:00Z' }] });
  const c3 = NOTICE.atraso(args(failed));
  assert.strictEqual(c3.caso, 'fallo');
  assert.strictEqual(c3.pideContrasena, true);
  assert.match(c3.texto, /v-bbb/);
  assert.match(c3.texto, /el ensayo frenó ls/);
  assert.match(c3.texto, /sudo bash/);
  // más de 24 h sin renglón
  const stuck = lab({ downloadedAt: '2026-11-08T00:00:00Z' });
  const c4 = NOTICE.atraso(args(stuck));
  assert.strictEqual(c4.caso, 'trabado');
  assert.strictEqual(c4.pideContrasena, true);
  assert.match(c4.texto, /sudo bash/);
  // otro instalador: siempre la contraseña, aunque esté fresca
  const other = lab({ downloadedAt: '2026-11-10T02:00:00Z' });
  fs.mkdirSync(path.join(other.arnes, 'scripts', 'production'), { recursive: true });
  fs.writeFileSync(path.join(other.arnes, 'scripts', 'production', 'install-guard.sh'), '# nuevo\n');
  fs.writeFileSync(path.join(other.sys, 'opt', 'tycon', 'setup', 'install-guard.sh'), '# viejo\n');
  const c5 = NOTICE.atraso(args(other));
  assert.strictEqual(c5.caso, 'otro-instalador');
  assert.strictEqual(c5.pideContrasena, true);
  // sin la fecha de la bajada: del lado de pedir la contraseña
  const unknown = lab();
  const rel = JSON.parse(fs.readFileSync(path.join(unknown.arnes, '.tycon-release.json'), 'utf8'));
  delete rel.downloaded_at;
  fs.writeFileSync(path.join(unknown.arnes, '.tycon-release.json'), JSON.stringify(rel));
  assert.strictEqual(NOTICE.atraso(args(unknown)).caso, 'trabado');
});

// ── La falla pasajera de GitHub: se reintenta sola, con tope ────────────────────────────────────────────────────
// Los textos salen del instalador mismo: si uno cambia, desaparece o aparece, esta tabla no coincide y da rojo.
const INSTALLER = path.join(ROOT, 'scripts', 'production', 'install-guard.sh');
// Cada `muere("…")` del python que nombra GitHub, relleno con valores de ejemplo: el primer %s es el estado HTTP en los
// «GitHub contestó», y lo que diga el tope en el suyo.
function githubTexts(status) {
  const src = fs.readFileSync(INSTALLER, 'utf8');
  return [...src.matchAll(/muere\("([^"]*)"/g)].map((m) => m[1]).filter((t) => /github/i.test(t)).map((t) => {
    let first = true;
    return t.replace(/%s/g, () => {
      const fill = first ? (t.startsWith('GitHub contestó') ? String(status) : t.startsWith('GitHub limita') ? 'sin permiso de esta conexión' : 'TYCON-SA/x') : (t.startsWith('GitHub limita') ? '14:34' : 'abc1234');
      first = false;
      return fill;
    });
  });
}
const launchLog = (l, ms) => { fs.mkdirSync(l.opts.logDir, { recursive: true }); fs.writeFileSync(path.join(l.opts.logDir, `${new Date(ms).toISOString().replace(/[:.]/g, '-')}.log`), 'exit=1\n'); };
const localHHMM = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const T0 = Date.parse('2026-12-26T15:00:00Z');
const MIN = 60000;

test('T30 FallaPasajera_TextosDelInstalador: el tope, la red y un 5xx/429 de GitHub son pasajeros; un 404, un 200 ilegible y lo demás, de verdad', () => {
  const at = new Date(T0).toISOString();
  const classes = (status) => githubTexts(status).map((t) => [t.slice(0, 60), (GA.pasajera(t, at) || {}).clase || null]);
  const with503 = classes(503);
  const transient = with503.filter(([, c]) => c);
  assert.deepStrictEqual(transient.map(([, c]) => c).sort(), ['red', 'servidor', 'servidor', 'servidor', 'servidor', 'servidor', 'tope'],
    `los textos pasajeros del instalador cambiaron: ${JSON.stringify(transient)}`);
  assert.strictEqual(with503.length, 17, `el instalador tiene otra cantidad de motivos que nombran GitHub (${with503.length}): mirá si alguno nuevo es pasajero`);
  assert.deepStrictEqual(classes(429).filter(([, c]) => c).length, 7);
  for (const status of [404, 401, 200, 'None']) {
    assert.deepStrictEqual(classes(status).filter(([, c]) => c).map(([, c]) => c).sort(), ['red', 'tope'], `con ${status} sólo el tope y la red`);
  }
  // el motivo puede traer renglones antes: manda el último, y con el comienzo anclado
  const tope = githubTexts(503).find((t) => t.startsWith('GitHub limita'));
  assert.strictEqual(GA.pasajera(`aviso de antes\n${tope}\n`, at).clase, 'tope');
  assert.strictEqual(GA.pasajera(`${tope}\notra cosa`, at), null);
  assert.strictEqual(GA.pasajera(`⛔ ${tope}`, at), null);
  // «dentro de una hora»: una hora después del renglón
  assert.strictEqual(GA.pasajera(tope.replace('14:34', 'dentro de una hora'), at).hasta, T0 + 60 * MIN);
});

test('T31 FallaPasajera_SeReintentaALaHora: el tope espera la hora de GitHub; la red y el 5xx, 30 min desde el último intento; una de verdad no se reintenta', () => {
  const at = new Date(T0).toISOString();
  const topeLine = (hhmm) => ({ status: 'failed', attempted_version: 'v-bbb', reason: `GitHub limita las consultas sin permiso de esta conexión hasta las ${hhmm}: no instalo el freno; volvé a correrlo después de esa hora`, at });
  // el tope hasta 20 min después
  const tope = lab({ log: [topeLine(localHHMM(T0 + 20 * MIN))], downloadedAt: '2026-12-26T14:00:00Z' });
  launchLog(tope, T0 - MIN);   // el lanzamiento que produjo la falla: no es un reintento
  const antes = GA.decide({ ...tope.opts, now: T0 + 10 * MIN });
  assert.strictEqual(antes.launch, false, antes.reason);
  // la hora del tope viene sin segundos: vence al final de ese minuto
  assert.match(antes.reason, new RegExp(`se reintenta sola después de las ${localHHMM(T0 + 21 * MIN)}`));
  assert.strictEqual(GA.decide({ ...tope.opts, now: T0 + 20 * MIN + 30000 }).launch, false, 'a mitad del minuto del tope todavía no');
  const despues = GA.decide({ ...tope.opts, now: T0 + 21 * MIN });
  assert.strictEqual(despues.launch, true, despues.reason);
  assert.match(despues.reason, /intento 1 de 3/);
  // relanzada a las +21 y todavía sin renglón nuevo (corre, o falló igual y el instalador no repite el motivo): pasada la
  // hora del tope, espera igual 30 min desde ese relanzamiento
  launchLog(tope, T0 + 21 * MIN);
  const corriendo = GA.decide({ ...tope.opts, now: T0 + 22 * MIN });
  assert.strictEqual(corriendo.launch, false, corriendo.reason);
  assert.match(corriendo.reason, new RegExp(`después de las ${localHHMM(T0 + 51 * MIN)}`));
  assert.strictEqual(GA.decide({ ...tope.opts, now: T0 + 52 * MIN }).launch, true);
  // «dentro de una hora»: una hora después del renglón
  const unaHora = lab({ log: [{ ...topeLine('x'), reason: 'GitHub limita las consultas de tu permiso hasta las dentro de una hora: no instalo' }], downloadedAt: '2026-12-26T14:00:00Z' });
  assert.strictEqual(GA.decide({ ...unaHora.opts, now: T0 + 59 * MIN }).launch, false);
  assert.strictEqual(GA.decide({ ...unaHora.opts, now: T0 + 61 * MIN }).launch, true);
  // la red: 30 min desde la falla, sin la carpeta de los registros (nunca se lanzó desde esta casa): cero intentos
  const red = lab({ log: [{ status: 'failed', attempted_version: 'v-bbb', reason: 'no pude preguntarle a GitHub por el repo TYCON-SA/x (<urlopen error timed out>): sin eso no instalo — el disco lo puede tocar el asistente', at }], downloadedAt: '2026-12-26T14:00:00Z' });
  assert.ok(!fs.existsSync(red.opts.logDir));
  assert.strictEqual(GA.decide({ ...red.opts, now: T0 + 20 * MIN }).launch, false);
  assert.match(GA.decide({ ...red.opts, now: T0 + 30 * MIN }).reason, /intento 1 de 3/);
  // GitHub caído
  const caido = lab({ log: [{ status: 'failed', attempted_version: 'v-bbb', reason: 'GitHub contestó 503 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at }], downloadedAt: '2026-12-26T14:00:00Z' });
  launchLog(caido, T0 - MIN);
  assert.strictEqual(GA.decide({ ...caido.opts, now: T0 + 31 * MIN }).launch, true);
  // sin la hora del renglón no se sabe cuándo esperar: falla de verdad, como antes
  const sinHora = lab({ log: [{ status: 'failed', attempted_version: 'v-bbb', reason: 'GitHub contestó 503 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at: 'ayer' }], downloadedAt: '2026-12-26T14:00:00Z' });
  assert.match(GA.decide({ ...sinHora.opts, now: T0 + 600 * MIN }).reason, /ya falló .*espero otra/);
  // un 404 es de verdad: no se reintenta nunca
  const real = lab({ log: [{ status: 'failed', attempted_version: 'v-bbb', reason: 'GitHub contestó 404 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at }], downloadedAt: '2026-12-26T14:00:00Z' });
  const r = GA.decide({ ...real.opts, now: T0 + 600 * MIN });
  assert.strictEqual(r.launch, false, r.reason);
  assert.match(r.reason, /espero otra/);
  // una falla sin versión, posterior a la bajada, también se reintenta si es pasajera
  const sinVersion = lab({ log: [{ status: 'failed', attempted_version: null, reason: 'GitHub contestó 502 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at }], downloadedAt: '2026-12-26T14:00:00Z' });
  launchLog(sinVersion, T0 - MIN);
  assert.strictEqual(GA.decide({ ...sinVersion.opts, now: T0 + 31 * MIN }).launch, true);
});

test('T32 FallaPasajera_TopeDeReintentos: cuenta los relanzamientos desde la primera falla de la versión; con 4 pasa a falla de verdad; un motivo nuevo no vuelve a cero; sin poder contarlos, no relanza', () => {
  const at = new Date(T0).toISOString();
  const line = { status: 'failed', attempted_version: 'v-bbb', reason: 'GitHub contestó 503 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at };
  const tres = lab({ log: [line], downloadedAt: '2026-12-26T14:00:00Z' });
  // varias sesiones abiertas antes de la primera falla: ninguna es un reintento
  for (const k of [1, 2, 3, 4]) launchLog(tres, T0 - k * MIN);
  const d0 = GA.decide({ ...tres.opts, now: T0 + 31 * MIN });
  assert.strictEqual(d0.launch, true, d0.reason);
  assert.match(d0.reason, /intento 1 de 3/);
  // dos reintentos que fallan igual (el instalador no agrega renglón) y uno con fecha futura, que no cuenta
  for (const k of [31, 62]) launchLog(tres, T0 + k * MIN);
  launchLog(tres, T0 + 900 * MIN);
  const d3 = GA.decide({ ...tres.opts, now: T0 + 93 * MIN });
  assert.strictEqual(d3.launch, true, d3.reason);
  assert.match(d3.reason, /intento 3 de 3/);
  // el tercero falla con otro motivo: renglón nuevo, la cuenta sigue desde la primera
  launchLog(tres, T0 + 93 * MIN);
  const otro = lab({ log: [line, { ...line, reason: 'GitHub contestó 502 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at: new Date(T0 + 94 * MIN).toISOString() }], downloadedAt: '2026-12-26T14:00:00Z' });
  fs.cpSync(tres.opts.logDir, otro.opts.logDir, { recursive: true });
  const d4 = GA.decide({ ...otro.opts, now: T0 + 600 * MIN });
  assert.strictEqual(d4.launch, false, d4.reason);
  assert.match(d4.reason, /ya falló 3 veces por el servidor de versiones.*espero otra/);
  // la carpeta de los registros no se puede leer (es un archivo): sin contar, no relanza
  const ciega = lab({ log: [line], downloadedAt: '2026-12-26T14:00:00Z' });
  fs.writeFileSync(ciega.opts.logDir, 'no es una carpeta');
  const dc = GA.decide({ ...ciega.opts, now: T0 + 600 * MIN });
  assert.strictEqual(dc.launch, false, dc.reason);
  assert.match(dc.reason, /no pude contar los intentos/);
});

test('T33 FallaPasajera_ElAvisoNoPideLaContrasena: mientras se reintenta dice hasta qué hora y que no hace falta nada; pasado el tope, pide la contraseña como antes', () => {
  const at = new Date(T0).toISOString();
  const line = { status: 'failed', attempted_version: 'v-bbb', reason: 'GitHub contestó 503 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at };
  const l = lab({ log: [line], downloadedAt: '2026-12-26T14:00:00Z' });
  launchLog(l, T0 - MIN);
  const c = NOTICE.atraso({ prod: l.prod, arnes: l.arnes, now: T0 + 5 * MIN, logDir: l.opts.logDir, env: {} });
  assert.strictEqual(c.caso, 'espera', c.texto);
  assert.strictEqual(c.pideContrasena, false);
  assert.match(c.texto, new RegExp(`v-bbb.*el servidor de versiones no contestó bien.*se reintenta sola después de las ${localHHMM(T0 + 30 * MIN)}.*No hace falta hacer nada`));
  assert.doesNotMatch(c.texto, /sudo/);
  // con el gancho apagado nadie la reintenta: pide la contraseña como antes
  assert.strictEqual(NOTICE.atraso({ prod: l.prod, arnes: l.arnes, now: T0 + 5 * MIN, logDir: l.opts.logDir, env: { TYCON_GUARD_AUTO_UPDATE: '0' } }).caso, 'fallo');
  for (const k of [31, 62, 93]) launchLog(l, T0 + k * MIN);
  const agotada = NOTICE.atraso({ prod: l.prod, arnes: l.arnes, now: T0 + 200 * MIN, logDir: l.opts.logDir, env: {} });
  assert.strictEqual(agotada.caso, 'fallo', agotada.texto);
  assert.strictEqual(agotada.pideContrasena, true);
  assert.match(agotada.texto, /sudo bash/);
  // sin poder leer la carpeta de los registros: como antes, pide la contraseña
  const ciega = lab({ log: [line], downloadedAt: '2026-12-26T14:00:00Z' });
  fs.writeFileSync(ciega.opts.logDir, 'no es una carpeta');
  const cc = NOTICE.atraso({ prod: ciega.prod, arnes: ciega.arnes, now: T0 + 5 * MIN, logDir: ciega.opts.logDir, env: {} });
  assert.strictEqual(cc.caso, 'fallo', cc.texto);
  assert.strictEqual(cc.pideContrasena, true);
});

test('T34 FallaPasajera_TopeQueCruzaLaMedianoche: una hora del tope anterior a la del renglón es la del día siguiente', () => {
  const at = new Date(2026, 11, 26, 23, 50).toISOString();
  const r = GA.pasajera('GitHub limita las consultas sin permiso de esta conexión hasta las 00:20: no instalo el freno', at);
  assert.strictEqual(r.clase, 'tope');
  assert.strictEqual(r.hasta, new Date(2026, 11, 27, 0, 21).getTime());
  // la misma hora (o un minuto antes, por el redondeo) no salta un día
  assert.strictEqual(GA.pasajera('GitHub limita las consultas sin permiso de esta conexión hasta las 23:50: no instalo', at).hasta, new Date(2026, 11, 26, 23, 51).getTime());
});

test('T35 FallaPasajera_SinRegistroNoRelanza: sin poder anotar el registro del reintento no se relanza y el aviso pide la contraseña; la cuenta corta en la última actualización buena; con la hora cumplida, el aviso dice que sigue en la próxima sesión', { skip: process.platform === 'win32' ? 'permisos de carpeta de unix' : false }, () => {
  const at = new Date(T0).toISOString();
  const line = { status: 'failed', attempted_version: 'v-bbb', reason: 'GitHub contestó 503 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at };
  // la carpeta de los registros no existe y no se puede crear: decide relanzaría, run no
  const l = lab({ log: [line], downloadedAt: '2026-12-26T14:00:00Z' });
  const padre = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-ro-'));
  fs.chmodSync(padre, 0o500);
  const opts = { ...l.opts, logDir: path.join(padre, 'registros'), now: T0 + 31 * MIN };
  try {
    // ni decide la relanza (no podría contarla) ni el aviso promete el reintento: pide la contraseña
    const d = GA.run(opts);
    assert.strictEqual(d.launch, false, d.reason);
    assert.match(d.reason, /no pude contar los intentos/);
    const ro = NOTICE.atraso({ prod: l.prod, arnes: l.arnes, now: T0 + 31 * MIN, logDir: opts.logDir, env: {} });
    assert.strictEqual(ro.caso, 'fallo', ro.texto);
  } finally { fs.chmodSync(padre, 0o700); }
  // una falla de la misma versión antes de una actualización buena no es la primera: sus lanzamientos no cuentan
  const vieja = { ...line, at: new Date(T0 - 300 * MIN).toISOString() };
  const buena = { status: 'ok', to_version: 'v-aaa', at: new Date(T0 - 200 * MIN).toISOString() };
  const corte = lab({ log: [vieja, buena, line], downloadedAt: '2026-12-26T14:00:00Z' });
  for (const k of [290, 280, 270, 260]) launchLog(corte, T0 - k * MIN);
  assert.match(GA.decide({ ...corte.opts, now: T0 + 31 * MIN }).reason, /intento 1 de 3/);
  // la hora ya cumplida y sin agotar: el aviso no pide nada y dice que sigue sola
  const c = NOTICE.atraso({ prod: l.prod, arnes: l.arnes, now: T0 + 90 * MIN, logDir: l.opts.logDir, env: {} });
  assert.strictEqual(c.caso, 'espera', c.texto);
  assert.match(c.texto, /se reintenta sola al abrir la próxima sesión/);
});

test('T36 FallaPasajera_SinVersionAntesDeLaBajada: una falla sin versión de antes de la bajada no es la primera de la que corre; sus lanzamientos no cuentan', () => {
  const vieja = { status: 'failed', attempted_version: null, reason: 'GitHub contestó 503 al pedir el commit abc1234 de TYCON-SA/x: no instalo', at: new Date(T0 - 300 * MIN).toISOString() };
  const nueva = { ...vieja, at: new Date(T0).toISOString() };
  const l = lab({ log: [vieja, nueva], downloadedAt: new Date(T0 - 60 * MIN).toISOString() });
  // cuatro lanzamientos entre la falla vieja y la nueva (otra versión, y la bajada de ésta)
  for (const k of [250, 200, 150, 30]) launchLog(l, T0 - k * MIN);
  const d = GA.decide({ ...l.opts, now: T0 + 31 * MIN });
  assert.strictEqual(d.launch, true, d.reason);
  assert.match(d.reason, /intento 1 de 3/);
  // la cuenta que usa también el aviso: sin la bajada, la vieja sería la primera
  assert.strictEqual(GA.primeraFalla([vieja, nueva], nueva, T0 - 60 * MIN), T0);
  assert.strictEqual(GA.primeraFalla([vieja, nueva], nueva, NaN), T0 - 300 * MIN);
});

test('T37 AvisoProduccion_ArranqueFallidoViejo_NoCuenta: un registro del gancho anterior a la última instalación no pide la contraseña; uno posterior sí, con el motivo del renglón ⛔, aunque haya bajado una versión nueva', () => {
  const logName = (t) => new Date(t).toISOString().replace(/[:.]/g, '-') + '.log';
  const failedLog = (l, t, text = 'el arnés se está actualizando con otra sesión: espero\n⛔ sudo: a password is required\nexit=1\n') => {
    fs.mkdirSync(l.opts.logDir, { recursive: true });
    fs.writeFileSync(path.join(l.opts.logDir, logName(t)), text);
  };
  const installedAt = (l, t) => fs.utimesSync(path.join(l.prod, 'installed-release.json'), new Date(t), new Date(t));
  const ask = (l) => NOTICE.atraso({ prod: l.prod, arnes: l.arnes, now: T0 + 5 * MIN, logDir: l.opts.logDir, env: {} });
  const installed = { status: 'ok', to_version: 'v-aaa', at: new Date(T0 - 120 * MIN).toISOString() };
  // resuelto por la instalación anotada: el intento de 8 h antes quedó atrás
  const old = lab({ log: [installed], downloadedAt: new Date(T0).toISOString() });
  installedAt(old, T0 - 120 * MIN);
  failedLog(old, T0 - 480 * MIN);
  const quiet = ask(old);
  assert.notStrictEqual(quiet.caso, 'no-arranco', quiet.texto);
  assert.strictEqual(quiet.pideContrasena, false, quiet.texto);
  // resuelto por una instalación con contraseña, que no deja renglón: cuenta la fecha de su constancia
  const byPassword = lab({ downloadedAt: new Date(T0).toISOString() });
  installedAt(byPassword, T0 - 60 * MIN);
  failedLog(byPassword, T0 - 180 * MIN);
  assert.notStrictEqual(ask(byPassword).caso, 'no-arranco');
  // sudo roto de siempre y una versión que bajó después del intento: la bajada no lo calla
  const chronic = lab({ downloadedAt: new Date(T0 - 120 * MIN).toISOString() });
  installedAt(chronic, T0 - 30 * 60 * MIN);
  failedLog(chronic, T0 - 20 * 60 * MIN);
  const loud = ask(chronic);
  assert.strictEqual(loud.caso, 'no-arranco', loud.texto);
  assert.strictEqual(loud.pideContrasena, true);
  // la fecha del disco de la constancia apenas después del lanzamiento (pasó en la CI de Linux): no lo calla
  const sameTime = lab({ downloadedAt: new Date(T0).toISOString() });
  installedAt(sameTime, T0 + 400);
  failedLog(sameTime, T0);
  assert.strictEqual(ask(sameTime).caso, 'no-arranco');
  // de ahora, sin resolver: avisa, con el motivo y no con el «espero»
  failedLog(old, T0 + 2 * MIN);
  const now = ask(old);
  assert.strictEqual(now.caso, 'no-arranco', now.texto);
  assert.match(now.texto, /⛔ sudo: a password is required/);
  assert.doesNotMatch(now.texto, /espero/);
  // una instalación con fecha futura (reloj adelantado) no es piso: avisa
  const future = lab({ log: [{ ...installed, at: new Date(T0 + 30 * 24 * 60 * MIN).toISOString() }] });
  installedAt(future, T0 + 30 * 24 * 60 * MIN);
  failedLog(future, T0 - 10 * MIN);
  assert.strictEqual(ask(future).caso, 'no-arranco');
  // un nombre sin fecha legible cuenta; el texto sale sin caracteres de control y acotado
  const odd = lab();
  installedAt(odd, T0 - 60 * MIN);
  fs.mkdirSync(odd.opts.logDir, { recursive: true });
  fs.writeFileSync(path.join(odd.opts.logDir, 'zz-sin-fecha.log'), '⛔ sudo:\u001b[31m roto' + 'x'.repeat(500) + '\nexit=1\n');
  const shown = ask(odd);
  assert.strictEqual(shown.caso, 'no-arranco');
  assert.doesNotMatch(shown.texto, /\u001b/);
  assert.ok(!shown.texto.includes('x'.repeat(301)), 'el motivo no se acota');
  // el corte no parte un carácter de dos mitades (quedaría un sustituto suelto)
  fs.writeFileSync(path.join(odd.opts.logDir, 'zz-sin-fecha.log'), '⛔' + '😀'.repeat(400) + '\nexit=1\n');
  const emoji = ask(odd).texto;
  assert.doesNotMatch(emoji, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'quedó media letra al cortar');
});
