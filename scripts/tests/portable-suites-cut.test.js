#!/usr/bin/env node
/**
 * portable-suites-cut.test.js — cortar el corredor de las portables corta también sus suites.
 *
 * Lo que no se puede perder: si alguien corta la corrida (un vigilante de memoria que mata al bash, un Ctrl-C, un
 * kill al proceso que reparte), no queda vivo ni el que reparte ni ninguna suite con sus hijos. Cada suite corre en su
 * propio grupo de procesos, así que nadie más la alcanza: si el corredor no la corta, sigue reteniendo memoria y el
 * que reparte sigue lanzando las siguientes.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * stable-data: los casos esperan con el reloj porque miden procesos vivos; no leen fechas. Lo que hace el corredor (que
 * arranque, que termine, que borre lo suyo) se espera mientras siga vivo y no con un plazo por paso: preparar y borrar
 * su PATH tarda según la máquina (T-963). Cada espera tiene sólo un plazo de red, para un corredor colgado.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PORTABLES = path.join(ROOT, 'scripts', 'tests', 'portable-suites.test.sh');
const SIN_GRUPOS = process.platform === 'win32' && 'en Windows no hay grupos de procesos: lo cubren las señales';

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const leerPid = (f) => { try { return Number(fs.readFileSync(f, 'utf8').trim()) || null; } catch { return null; } };
// Lo que dice `ps` de un proceso: su estado («S», «R», «Z»…), o vacío si ya no está.
const estadoDe = (pid) => String(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8', windowsHide: true }).stdout || '').trim();
// Un proceso muerto sin recoger (zombi) todavía contesta a `kill 0`, pero ya no retiene nada: no cuenta como vivo.
const vivoDeVerdad = (pid) => vivo(pid) && !/^Z/.test(estadoDe(pid));
// Los hijos directos de un proceso que encabezan su propio grupo (lanzados con `detached`: la suite y el guardián; un
// comando de paso del que reparte queda en el grupo de él), por `ps`.
const hijosDe = (pid) => String(spawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8', windowsHide: true }).stdout || '')
  .split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([p, pp, pg]) => pp === pid && pg === p).map(([p]) => p);

async function esperar(cond, ms) {
  const hasta = Date.now() + ms;
  while (Date.now() < hasta) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return cond();
}

/**
 * Espera `cond` mientras `sigue()` diga que el proceso está vivo: no hay un plazo que la máquina cargada pueda pasar,
 * porque el corredor termina siempre (con su trabajo o con su tope). Si termina sin cumplirla, devuelve lo que dé
 * `cond` en ese momento. El plazo de 10 minutos es sólo de red, por espera: uno para el archivo entero volvía a ser un
 * reloj, y con la máquina cargada el archivo tarda más de 15 minutos. Con un corredor colgado de verdad, el rojo lo da
 * el tope de afuera.
 */
async function mientrasViva(sigue, cond) {
  const hasta = Date.now() + 600000;
  while (Date.now() < hasta) {
    if (cond()) return true;
    if (!sigue()) return cond();
    await new Promise((r) => setTimeout(r, 100));
  }
  return cond();
}
const termino = (c) => c.p.exitCode !== null || c.p.signalCode !== null;
const mientrasCorra = (c, cond) => mientrasViva(() => !termino(c), cond);

/** Una raíz de juguete con la copia del corredor y una portable que anota sus pids y duerme. */
function juguete(cuerpo) {
  const root = tmp('portable-suites-cut-');
  fs.mkdirSync(path.join(root, 'scripts', 'tests'), { recursive: true });
  fs.copyFileSync(PORTABLES, path.join(root, 'scripts', 'tests', 'portable-suites.test.sh'));
  // la pieza que le da a cada suite su carpeta temporal: sin ella el corredor no corre ninguna
  fs.mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
  for (const n of ['lab-home.js', 'clean-git-env.js']) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', n), path.join(root, 'scripts', 'lib', n));
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/duerme.test.sh', requiere: [] },
  ], semanales: [] }));
  const pids = path.join(root, 'pids');
  fs.mkdirSync(pids);
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'duerme.test.sh'), [
    `echo $PPID > ${JSON.stringify(path.join(pids, 'reparte'))}`,
    'sleep 120 &',
    `echo $! > ${JSON.stringify(path.join(pids, 'hijo'))}`,
    `echo $$ > ${JSON.stringify(path.join(pids, 'suite'))}`,
    ...(cuerpo || ['wait']),
  ].join('\n'));
  return { root, pids };
}

function lanzar(j, extra) {
  const env = { ...process.env };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT']) delete env[k];
  Object.assign(env, { HOME: path.join(j.root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(j.root, 'casa'), TYCON_SUITE_TIMES: 'off' }, extra || {});
  fs.mkdirSync(env.HOME);
  const p = spawn('bash', [path.join(j.root, 'scripts', 'tests', 'portable-suites.test.sh')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  p.stdout.on('data', (d) => { salida += d; });
  p.stderr.on('data', (d) => { salida += d; });
  return { p, salida: () => salida };
}

/** Lanza el corredor, espera a que la suite arranque y devuelve sus pids; al terminar, mata lo que haya quedado. */
async function enMarcha(t) {
  const j = juguete();
  const c = lanzar(j);
  const pid = (n) => leerPid(path.join(j.pids, n));
  t.after(async () => {
    for (const n of ['hijo', 'suite', 'reparte']) { const x = pid(n); if (x && vivo(x)) try { process.kill(x, 'SIGKILL'); } catch { /* ya murió */ } }
    // muerto el que reparte, el bash sigue: compara su foto y, al salir, borra su carpeta de la corrida (en $TMPDIR).
    // Matarlo antes de que salga deja esa carpeta en la carpeta temporal de la suite, y el control de restos la da roja.
    // 🔴 mutación: sacar esta espera (con el mktemp de Linux, que respeta $TMPDIR, T4 deja a veces «tmp.XXXXXXXXXX»)
    await mientrasCorra(c, () => false);
    try { c.p.kill('SIGKILL'); } catch { /* ya murió */ }
    fs.rmSync(j.root, { recursive: true, force: true });
  });
  const arranco = await mientrasCorra(c, () => pid('reparte') && pid('hijo') && pid('suite'));
  assert.ok(arranco, `la suite de juguete no arrancó:\n${c.salida()}`);
  return { c, reparte: pid('reparte'), suite: pid('suite'), hijo: pid('hijo') };
}

test('T1 CortarElBash_NoQuedaNiElQueReparteNiLaSuite — el corte del vigilante de memoria corta todo', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: sacar el vigía del bash que lo lanzó (el setInterval sobre el padre).
  // Límite: sin el corte de `enCurso` sigue en verde, porque el guardián mata igual las suites cuando sale el que
  // reparte. La conducta queda cuidada dos veces; esta prueba no distingue cuál de los dos la cuidó.
  const m = await enMarcha(t);
  process.kill(m.c.p.pid, 'SIGTERM');
  // la suite y su hijo, en segundos: matarlos es lo primero del corte. El que reparte sale después de borrar su PATH,
  // que tarda según la máquina: se lo espera mientras viva (con la mutación no se corta la suite, y cae acá)
  const cortadas = await esperar(() => !vivo(m.suite) && !vivo(m.hijo), 10000);
  await mientrasViva(() => vivo(m.reparte), () => false);
  const limpio = cortadas && !vivo(m.reparte);
  assert.ok(limpio, `quedaron vivos: reparte ${vivo(m.reparte)} · suite ${vivo(m.suite)} · hijo de la suite ${vivo(m.hijo)}\n${m.c.salida()}`);
});

test('T2 CortarAlQueReparte_CortaSusSuitesYLoDice — una señal al que reparte mata cada suite en curso', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: sacar los `process.on` de SIGTERM/SIGINT/SIGHUP.
  // Límite: matando sólo al bash de la suite (sin el grupo) sigue en verde, porque el guardián mata el grupo cuando
  // sale el que reparte. La conducta queda cuidada dos veces; esta prueba no distingue cuál de los dos la cuidó.
  const m = await enMarcha(t);
  process.kill(m.reparte, 'SIGTERM');
  const limpio = await esperar(() => !vivo(m.suite) && !vivo(m.hijo), 10000);
  assert.ok(limpio, `quedaron vivos: suite ${vivo(m.suite)} · hijo de la suite ${vivo(m.hijo)}\n${m.c.salida()}`);
  await mientrasCorra(m.c, () => false);
  assert.ok(termino(m.c), `la corrida no terminó:\n${m.c.salida()}`);
  assert.notStrictEqual(m.c.p.exitCode, 0, 'una corrida cortada no es verde');
  assert.match(m.c.salida(), /me cortaron \(SIGTERM\): corté 1 suite\(s\) en curso/);
  // el corte borró la carpeta de la corrida: el bash no compara la foto de skills/ con una que no existe
  // 🔴 mutación: sacar el `[ -d "$T" ] || exit "$RC"` del corredor (sale 1 con «una suite cambió skills/»)
  assert.doesNotMatch(m.c.salida(), /una suite cambió skills\//);
});

test('T3 SuiteTerminaConUnHijoVivo_SeNombraYNoEsperaElTope — la salida retenida por un hijo no deja la corrida esperando', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: sacar el `p.on('exit', …)` del corredor (espera hasta el tope y no nombra a nadie) o devolver verde con
  // la salida retenida.
  const j = juguete(['echo listo', 'exit 0']);
  const c = lanzar(j, { TYCON_PORTABLE_EXIT_GRACE_MS: '1000', TYCON_PORTABLE_CAP_MS: '60000' });
  const hijo = () => leerPid(path.join(j.pids, 'hijo'));
  t.after(() => {
    const x = hijo(); if (x && vivo(x)) try { process.kill(x, 'SIGKILL'); } catch { /* ya murió */ }
    try { c.p.kill('SIGKILL'); } catch { /* ya murió */ }
    fs.rmSync(j.root, { recursive: true, force: true });
  });
  // hasta que termine: si esperara el tope de 60 s de la suite, terminaría con el aviso del tope y no con el de abajo
  await mientrasCorra(c, () => false);
  assert.ok(c.p.exitCode !== null || c.p.signalCode !== null, `la corrida siguió esperando con la salida retenida:\n${c.salida()}`);
  assert.notStrictEqual(c.p.exitCode, 0, 'una suite que deja su salida retenida no es verde');
  assert.match(c.salida(), /terminó \(exit 0\) pero 1s después su salida seguía abierta; la retenían: [^\n]*sleep \(pid \d+\)/);
  assert.ok(!vivo(hijo()), 'el hijo que retenía la salida quedó vivo');
});

test('T4 MatarAlQueRepartaConSIGKILL_NoDejaVivaLaSuite — el corte por memoria real no se puede atrapar', { skip: SIN_GRUPOS }, async (t) => {
  // Un sistema sin memoria mata con SIGKILL, que no llega a ningún `process.on`: sin el guardián, la suite y su hijo
  // quedan vivos en su propio grupo, reteniendo memoria.
  // 🔴 mutación: no lanzar el guardián, o no avisarle el grupo de cada suite que arranca.
  // Se espera al guardián, no a un reloj: con la máquina muy cargada, 10 s no alcanzaban para que arrancara, leyera su
  // entrada y matara el grupo (T-2171). Salido el guardián, el SIGKILL ya está mandado: la suite y su hijo mueren en el
  // acto, o quedan muertos sin recoger, que cuentan como muertos.
  const m = await enMarcha(t);
  const guardian = hijosDe(m.reparte).filter((p) => p !== m.suite);
  assert.strictEqual(guardian.length, 1, `el que reparte no tiene un guardián al lado de la suite (hijos: ${hijosDe(m.reparte).join(', ') || 'ninguno'})\n${m.c.salida()}`);
  process.kill(m.reparte, 'SIGKILL');
  await mientrasViva(() => vivoDeVerdad(guardian[0]), () => false);
  const limpio = await esperar(() => !vivoDeVerdad(m.suite) && !vivoDeVerdad(m.hijo), 10000);
  assert.ok(limpio, `salió el guardián y quedaron vivos: suite ${estadoDe(m.suite) || 'no está'} · hijo de la suite ${estadoDe(m.hijo) || 'no está'}\n${m.c.salida()}`);
});

test('T5 CorteAnotaLoQueMidio — lo terminado y cuánto llevaba lo que no terminó quedan en el registro de tiempos (T-907)', { skip: SIN_GRUPOS }, async (t) => {
  // Sin esto, una suite más larga que el tope del empuje nunca deja su tiempo: se estima corta, se elige y vuelve a cortar.
  // 🔴 mutación: sacar `anotarTiempos(…)` de `cortar`, o no pasarle las suites en curso; sacar el `padreVivo()` del
  //    `close` (la que falla porque le borraron la copia queda como terminada en rojo); no borrar las carpetas en `cortar`.
  const j = juguete();
  const tests = path.join(j.root, 'scripts', 'tests');
  fs.writeFileSync(path.join(tests, 'rapida.test.sh'), 'exit 0\n');
  // usa la copia del repo: al borrarla, falla enseguida, antes de que el vigía vea que el bash ya no está
  fs.writeFileSync(path.join(tests, 'lee.test.sh'), `while [ -f ${JSON.stringify(path.join(tests, 'suites.json'))} ]; do sleep 0.1; done\nexit 1\n`);
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({ diarias: ['rapida', 'duerme', 'lee'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh`, requiere: [] })), semanales: [] }));
  const lib = path.join('skills', 'tycon-pipeline', 'scripts', 'lib');
  fs.cpSync(path.join(ROOT, lib), path.join(j.root, lib), { recursive: true });
  const registro = path.join(j.root, 'tiempos.jsonl');
  const tmpdir = path.join(j.root, 'tmp');
  fs.mkdirSync(tmpdir);
  const c = lanzar(j, { TYCON_SUITE_TIMES: registro, TMPDIR: tmpdir, TYCON_PORTABLE_PARALLEL: '3' });
  const pid = (n) => leerPid(path.join(j.pids, n));
  t.after(() => {
    for (const n of ['hijo', 'suite', 'reparte']) { const x = pid(n); if (x && vivo(x)) try { process.kill(x, 'SIGKILL'); } catch { /* ya murió */ } }
    try { c.p.kill('SIGKILL'); } catch { /* ya murió */ }
    fs.rmSync(j.root, { recursive: true, force: true });
  });
  assert.ok(await mientrasCorra(c, () => pid('hijo') && pid('suite') && /✅ rapida\.test\.sh/.test(c.salida())), c.salida());
  // así corta el empuje: mata al bash de arriba, sin aviso, y borra la copia del repo en la que corría
  c.p.kill('SIGKILL');
  // el aviso de salida del bash, no una vuelta de 100 ms: lo que tarde de más le da tiempo al vigía de 2 s del corredor
  // a ganarle al cierre de `lee`, y entonces la mutación del `padreVivo()` pasaría en verde
  if (!termino(c)) await new Promise((r) => c.p.once('exit', r));
  for (const d of ['scripts', 'skills']) fs.rmSync(path.join(j.root, d), { recursive: true, force: true });
  assert.ok(await esperar(() => fs.existsSync(registro), 15000), `no anotó nada:\n${c.salida()}`);
  const e = JSON.parse(fs.readFileSync(registro, 'utf8').trim());
  assert.strictEqual(e.cortada, true);
  assert.deepStrictEqual(e.suites.map((x) => [x.s, x.exit]), [['tests/rapida.test.sh', 0]]);
  assert.deepStrictEqual(e.unfinished.map((x) => x.s).sort(), ['tests/duerme.test.sh', 'tests/lee.test.sh'], 'la que murió por la copia borrada no terminó');
  assert.ok(e.unfinished.every((x) => x.ms > 0), JSON.stringify(e.unfinished));
  // el que reparte borra su carpeta (con un enlace por programa del PATH) y recién ahí sale: se lo espera mientras viva
  await mientrasViva(() => vivo(pid('reparte')), () => false);
  assert.ok(await esperar(() => !fs.existsSync(path.join(j.root, 'casa')) && fs.readdirSync(tmpdir).length === 0, 5000),
    `quedaron carpetas del corredor: ${fs.readdirSync(tmpdir).join(', ')}`);
});

/**
 * Una raíz de juguete con la librería de la máquina (para la carga de mentira, TYCON_FAKE_MACHINE) y las suites dadas
 * como { nombre: cuerpo }. Corre de a una, sin las variables de la CI salvo las que pida `extra`.
 */
function conCarga(t, suites, extra) {
  const j = juguete();
  const tests = path.join(j.root, 'scripts', 'tests');
  for (const [n, cuerpo] of Object.entries(suites)) fs.writeFileSync(path.join(tests, `${n}.test.sh`), cuerpo);
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({ diarias: Object.keys(suites).map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh`, requiere: [] })), semanales: [] }));
  const lib = path.join('skills', 'tycon-pipeline', 'scripts', 'lib');
  fs.cpSync(path.join(ROOT, lib), path.join(j.root, lib), { recursive: true });
  const sinCI = {};
  for (const k of ['CI', 'TF_BUILD', 'GITHUB_ACTIONS']) sinCI[k] = '';
  const c = lanzar(j, { TYCON_PORTABLE_PARALLEL: '1', ...sinCI, ...(extra || {}) });
  t.after(() => { try { c.p.kill('SIGKILL'); } catch { /* ya murió */ } fs.rmSync(j.root, { recursive: true, force: true }); });
  return { j, c };
}

// T-1207: con la máquina saturada, una prueba de reloj cae sin estar rota y cada falla obligaba a repetir la corrida.
test('T6 RojaConLaMaquinaSaturada_SeRepiteUnaVez @fix-T-1207 — sólo la segunda corrida dice el veredicto', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: no repetir la roja (la de una vez sale roja); repetirla aunque la máquina no esté saturada (el caso de
  //    carga 1 sale verde); repetirla más de una vez (la siempre roja no termina en rojo).
  const marca = path.join(os.tmpdir(), `una-vez-${process.pid}-${Date.now()}`);
  t.after(() => fs.rmSync(marca, { force: true }));
  const suites = { unavez: `if [ -f ${JSON.stringify(marca)} ]; then exit 0; fi\ntouch ${JSON.stringify(marca)}\nexit 1\n`, siempre: 'echo "❌ caso roto"\nexit 1\n' };
  const { c } = conCarga(t, suites, { TYCON_FAKE_MACHINE: '4/30' });
  await mientrasCorra(c, () => false);
  const s = c.salida();
  assert.match(s, /🔁 unavez\.test\.sh — salió roja \(exit 1\) con la máquina saturada \(carga 30 en 4 núcleos\): la repito al final/, s);
  assert.match(s, /✅ unavez\.test\.sh \(\d+s\) — al repetirla/, s);
  assert.match(s, /🔁 siempre\.test\.sh/, s);
  assert.match(s, /❌ siempre\.test\.sh — exit 1/, s);
  assert.strictEqual(c.p.exitCode, 1, s);
  // sin carga: roja a la primera, sin repetir
  fs.rmSync(marca, { force: true });
  const libre = conCarga(t, { unavez: suites.unavez }, { TYCON_FAKE_MACHINE: '4/1' });
  await mientrasCorra(libre.c, () => false);
  assert.doesNotMatch(libre.c.salida(), /🔁/, libre.c.salida());
  assert.match(libre.c.salida(), /❌ unavez\.test\.sh — exit 1/, libre.c.salida());
});

test('T7 TopeConLaMaquinaSaturada_NoMedidaFueraDeLaCI @fix-T-1207 — en la CI sigue siendo rojo', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: el tope vencido con carga sale rojo fuera de la CI; o sale no medido también en la CI.
  const lenta = { lenta: 'sleep 60\n', rapida: 'exit 0\n' };
  const { c } = conCarga(t, lenta, { TYCON_FAKE_MACHINE: '4/30', TYCON_PORTABLE_CAP_MS: '10000' });
  await mientrasCorra(c, () => false);
  const s = c.salida();
  assert.match(s, /⏭ lenta\.test\.sh — pasó el tope de 10s con la máquina saturada \(carga 30 en 4 núcleos\): NO MEDIDA, la mide la CI/, s);
  assert.match(s, /1 corridas · 1 verdes · 0 rojas · 1 no medidas/, s);
  assert.strictEqual(c.p.exitCode, 0, s);
  // roja a la primera y, al repetirla, vence el tope: es roja, no no medida. 🔴 mutación: sacar `!e.reintento`.
  const marca = path.join(os.tmpdir(), `roja-y-lenta-${process.pid}-${Date.now()}`);
  t.after(() => fs.rmSync(marca, { force: true }));
  const rl = conCarga(t, { rojalenta: `if [ -f ${JSON.stringify(marca)} ]; then sleep 60; fi\ntouch ${JSON.stringify(marca)}\nexit 1\n` }, { TYCON_FAKE_MACHINE: '4/30', TYCON_PORTABLE_CAP_MS: '10000' });
  await mientrasCorra(rl.c, () => false);
  assert.match(rl.c.salida(), /❌ rojalenta\.test\.sh — se agotó el tope de 10s/, rl.c.salida());
  assert.strictEqual(rl.c.p.exitCode, 1, rl.c.salida());
  const ci = conCarga(t, lenta, { TYCON_FAKE_MACHINE: '4/30', TYCON_PORTABLE_CAP_MS: '10000', CI: 'true' });
  await mientrasCorra(ci.c, () => false);
  assert.match(ci.c.salida(), /❌ lenta\.test\.sh — se agotó el tope de 10s/, ci.c.salida());
  assert.strictEqual(ci.c.p.exitCode, 1, ci.c.salida());
});

test('T8 AvancePorDescriptor_UnRenglonPorSuite @fix-T-1207 — quien lanza el corredor ve cuánto falta', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: no escribir el avance, o escribirlo sin la cuenta [hechas/total].
  const j = juguete();
  const tests = path.join(j.root, 'scripts', 'tests');
  for (const n of ['a', 'b']) fs.writeFileSync(path.join(tests, `${n}.test.sh`), 'exit 0\n');
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({ diarias: ['a', 'b'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh`, requiere: [] })), semanales: [] }));
  const archivo = path.join(j.root, 'avance.txt');
  const fd = fs.openSync(archivo, 'w');
  const env = { ...process.env, HOME: path.join(j.root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(j.root, 'casa'), TYCON_SUITE_TIMES: 'off', TYCON_PORTABLE_PARALLEL: '1' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT']) delete env[k];
  fs.mkdirSync(env.HOME);
  const p = spawn('bash', [path.join(tests, 'portable-suites.test.sh'), '--progress-fd', '3'], { env, stdio: ['ignore', 'pipe', 'pipe', fd] });
  t.after(() => { try { p.kill('SIGKILL'); } catch { /* ya murió */ } fs.rmSync(j.root, { recursive: true, force: true }); });
  let salida = '';
  p.stdout.on('data', (d) => { salida += d; });
  p.stderr.on('data', (d) => { salida += d; });
  const code = await new Promise((r) => p.on('close', r));
  fs.closeSync(fd);
  assert.strictEqual(code, 0, salida);
  assert.deepStrictEqual(fs.readFileSync(archivo, 'utf8').trim().split('\n').map((l) => l.replace(/\(\d+s\)/, '(Ns)')), ['[1/2] ✅ a.test.sh (Ns)', '[2/2] ✅ b.test.sh (Ns)']);
});

/**
 * Una suite cuyo nieto se va de su grupo de procesos (un `spawn` con `detached`) y se queda con la salida de la suite.
 * El nieto es un node, que lleva la carpeta temporal de la suite en su ambiente: así lo encuentra el corredor también en
 * Mac (`ps -E` no muestra el ambiente de los programas del sistema). Anota su pid y, si nadie lo corta, a los 120 s
 * anota que terminó solo y sale.
 */
function conNietoFuera(final) {
  const j = juguete();
  const nieto = path.join(j.root, 'nieto.js');
  fs.writeFileSync(nieto, [
    "const fs = require('fs');",
    'fs.writeFileSync(process.argv[2], String(process.pid));',
    "setTimeout(() => { fs.writeFileSync(process.argv[3], 'solo'); process.exit(0); }, 120000);",
    '',
  ].join('\n'));
  const lanza = "require('child_process').spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'inherit' }).unref()";
  fs.writeFileSync(path.join(j.root, 'scripts', 'tests', 'duerme.test.sh'), [
    `node -e ${JSON.stringify(lanza)} ${JSON.stringify(nieto)} ${JSON.stringify(path.join(j.pids, 'nieto'))} ${JSON.stringify(path.join(j.pids, 'solo'))}`,
    'echo "el nieto quedó en otro grupo"',
    ...final,
  ].join('\n'));
  return j;
}
const SIN_ARRANQUES_DE_FONDO = { TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };

async function correrConNietoFuera(t, final, extra) {
  const j = conNietoFuera(final);
  const c = lanzar(j, { ...SIN_ARRANQUES_DE_FONDO, ...extra });
  const nieto = () => leerPid(path.join(j.pids, 'nieto'));
  t.after(() => {
    const x = nieto(); if (x && vivo(x)) try { process.kill(x, 'SIGKILL'); } catch { /* ya murió */ }
    try { c.p.kill('SIGKILL'); } catch { /* ya murió */ }
    fs.rmSync(j.root, { recursive: true, force: true });
  });
  await mientrasCorra(c, () => false);
  assert.ok(termino(c), `la corrida siguió esperando la salida que retenía el nieto:\n${c.salida()}`);
  assert.ok(nieto(), `el nieto no arrancó:\n${c.salida()}`);
  assert.ok(!fs.existsSync(path.join(j.pids, 'solo')), `la corrida esperó a que el nieto terminara solo: el corte no la terminó\n${c.salida()}`);
  assert.ok(!vivoDeVerdad(nieto()), 'el nieto que retenía la salida quedó vivo');
  assert.notStrictEqual(c.p.exitCode, 0, 'una suite cortada con la salida retenida no es verde');
  return c.salida();
}

test('T9 TopeConUnNietoFueraDelGrupo_CortaYDaRojoConElNombre @fix-T-2424 — el tope termina aunque la salida la retenga otro grupo', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: sacar el cierre forzado de `matar` en el corredor: el tope mata el grupo de la suite y espera la salida,
  // que el nieto retiene, hasta que el nieto termina solo (la corrida colgada de la CI).
  const salida = await correrConNietoFuera(t, ['sleep 600'], { TYCON_PORTABLE_CAP_MS: '10000', TYCON_PORTABLE_EXIT_GRACE_MS: '1000' });
  assert.match(salida, /❌ duerme\.test\.sh — se agotó el tope de 10s[^\n]*fuera de su grupo retenía la salida: node \(pid \d+\)/);
});

test('T10 SalidaRetenidaPorUnNietoFueraDelGrupo_CortaYDaRojoConElNombre @fix-T-2424 — la espera después de salir también termina', { skip: SIN_GRUPOS }, async (t) => {
  // 🔴 mutación: la misma que T9: la suite salió 0, pasa la gracia, se mata su grupo y la salida sigue abierta.
  const salida = await correrConNietoFuera(t, ['exit 0'], { TYCON_PORTABLE_CAP_MS: '600000', TYCON_PORTABLE_EXIT_GRACE_MS: '1000' });
  assert.match(salida, /❌ duerme\.test\.sh — terminó \(exit 0\) pero 1s después su salida seguía abierta; la retenían: [^\n]*fuera de su grupo retenía la salida: node \(pid \d+\)/);
});

test('T11 EnLaCI_DiceQueCorreMientrasCorre @fix-T-2448 — una parte cortada a mano deja escrito qué suite corría y hace cuánto', { skip: SIN_GRUPOS }, async (t) => {
  // La colgada se nombra mientras corre y, al vencer su tope, sale roja con su nombre; la sana que corre al lado no se corta.
  // 🔴 mutación: no escribir running.txt; o escribirlo una sola vez (los segundos no avanzan entre dos lecturas).
  const j = juguete();
  const out = path.join(j.root, 'salida-ci');
  fs.mkdirSync(out);
  const tests = path.join(j.root, 'scripts', 'tests');
  fs.writeFileSync(path.join(tests, 'sana.test.sh'), 'sleep 3\nexit 0\n');
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({ diarias: ['duerme', 'sana'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh`, requiere: [] })), semanales: [] }));
  const c = lanzar(j, { TYCON_PUBLIC_CI_OUT: out, TYCON_PORTABLE_CAP_MS: '14000' });
  t.after(() => { try { c.p.kill('SIGKILL'); } catch { /* ya murió */ } fs.rmSync(j.root, { recursive: true, force: true }); });
  const seen = new Set();
  await mientrasCorra(c, () => { try { seen.add(fs.readFileSync(path.join(out, 'running.txt'), 'utf8').trim()); } catch { /* todavía no */ } return false; });
  const lines = [...seen];
  assert.ok(lines.some((l) => /^1 de 2 · corren: tests\/duerme\.test\.sh \(\d+s\)$/.test(l)), `no dijo qué corría: ${JSON.stringify(lines)}\n${c.salida()}`);
  const seconds = new Set(lines.map((l) => (/tests\/duerme\.test\.sh \((\d+)s\)/.exec(l) || [])[1]).filter(Boolean));
  assert.ok(seconds.size >= 2, `los segundos no avanzaron: ${JSON.stringify(lines)}`);
  assert.match(c.salida(), /❌ duerme\.test\.sh — se agotó el tope de 14s/);
  assert.match(c.salida(), /✅ sana\.test\.sh \(\d+s\)/);
  assert.strictEqual(c.p.exitCode, 1, 'una suite cortada es roja');
});
