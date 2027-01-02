'use strict';
// startup-notices.test.js — el gancho único de los avisos de arranque (T-714): corre en un solo proceso los avisos de
// arranque que la lista de ganchos marca `"dispatch": "startup"`, cada uno en un hilo.
//
// Lo que no se puede perder:
//   · un aviso corre en su hilo como si fuera su propio proceso: recibe el evento (por `fs.readFileSync(0)` o por
//     `process.stdin`), lo que escribe por cualquier vía llega, y su `process.exit()` corta sólo su hilo;
//   · lo que termina dentro del plazo sale al arrancar; lo que no, se nombra al arrancar y sale con el próximo mensaje,
//     una sola vez;
//   · ningún aviso se calla: uno que tira o sale distinto de 0 se dice y deja su renglón FAILED OPEN; uno que no termina
//     dentro del tope del corredor se dice como vencido, y el corredor no queda colgado;
//   · sin la lista de la máquina, corre los que van siempre y lo dice;
//   · la comprobación de la salud no corre ningún aviso y sale 2 con uno roto;
//   · el aplicador, con la llave apagada, deja el registro como hoy; prendida, pone el gancho primero, saca los avisos
//     sueltos y escribe la lista; apagada otra vez, vuelve exactamente a como estaba. Igual el despliegue de Codex.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { esperarHasta } = require('./lib/time-budget.js');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'startup-notices.js');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Un árbol de juguete: el gancho, avisos de prueba y su lista de ganchos; una casa propia con la carpeta del estado. */
function box(notices, { list = true, hooksList = null } = {}) {
  const dir = tmp('startup-notices-');
  const hooks = path.join(dir, 'tree', 'scripts', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(path.join(dir, 'tree', 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(HOOK, path.join(hooks, 'startup-notices.js'));
  // la carpeta del estado la da tycon-home.js, que en el arnés está siempre al lado del gancho
  fs.copyFileSync(path.join(path.dirname(HOOK), '..', 'setup', 'harness', 'tycon-home.js'), path.join(dir, 'tree', 'scripts', 'setup', 'harness', 'tycon-home.js'));
  for (const [name, src] of Object.entries(notices)) fs.writeFileSync(path.join(hooks, name), src);
  const home = path.join(dir, 'home');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(state, { recursive: true });
  const names = Object.keys(notices).map((n) => ({ name: n, matcher: 'startup|resume|clear' }));
  if (list) fs.writeFileSync(path.join(state, 'startup-notices.claude.json'), JSON.stringify({ tool: 'claude', notices: typeof list === 'object' ? list : names }));
  if (hooksList) fs.writeFileSync(path.join(dir, 'tree', 'scripts', 'setup', 'hooks-list.json'), JSON.stringify(hooksList));
  return { dir, hook: path.join(hooks, 'startup-notices.js'), home, state };
}
function run(b, payload, { args = [], env = {} } = {}) {
  const r = spawnSync(process.execPath, [b.hook, ...args], {
    input: payload === null ? '' : JSON.stringify(payload), encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home') }, env),
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { json = null; }
  const all = json ? `${json.systemMessage || ''}\n${(json.hookSpecificOutput && json.hookSpecificOutput.additionalContext) || ''}` : r.stdout;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json, all };
}
const start = (b, opts) => run(b, { session_id: 's1', hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir }, opts);
const prompt = (b, opts) => run(b, { session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt: 'hola' }, opts);
const runsLeft = (b) => { try { return fs.readdirSync(path.join(b.state, 'startup-notices')); } catch (_) { return []; } };

test('T1 AvisoEnUnHilo_RecibeElEventoYSuSalidaLlegaPorCualquierVia', () => {
  const b = box({
    'lee-cero.js': `if (require.main === module) { const ev = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log('consola', ev.session_id); require('fs').writeSync(1, 'escribe-uno\\n'); process.stdout.write('salida\\n'); process.exit(0); }`,
    'lee-corriente.js': `let t = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { t += d; }); process.stdin.on('end', () => { process.stdout.write('corriente ' + JSON.parse(t).source + '\\n'); });`,
    'sale-tres.js': `process.stdout.write('antes de salir\\n'); process.exit(3);`,
  });
  const r = start(b);
  assert.strictEqual(r.status, 0);
  for (const t of ['consola s1', 'escribe-uno', 'salida', 'corriente startup', 'antes de salir']) assert.ok(r.all.includes(t), `falta «${t}» en: ${r.stdout}`);
  // salir con 3 corta sólo su hilo, y se dice
  assert.match(r.all, /«sale-tres»: falló \(salió 3\)/);
  assert.deepStrictEqual(runsLeft(b), [], 'con todo entregado no queda la carpeta de la corrida');
});

test('T2 AvisoLento_SeNombraAlArrancarYSaleUnaVezConElProximoMensaje', async () => {
  const b = box({
    'rapido.js': `console.log('rápido listo');`,
    'lento.js': `setTimeout(() => console.log('lento listo'), 6000);`,
  });
  // Con la CI cargada, arrancar un node tarda más de 300 ms: la espera deja margen al rápido y el lento queda lejos.
  const r = start(b, { env: { TYCON_NOTICES_WAIT_MS: '1500' } });
  assert.ok(r.all.includes('rápido listo'), r.stdout);
  assert.ok(!r.all.includes('lento listo'), r.stdout);
  assert.match(r.all, /siguen corriendo de fondo.*lento/);
  // mientras corre: se dice una vez que sigue
  const p0 = prompt(b);
  assert.match(p0.all, /todavía corren de fondo: lento/);
  assert.strictEqual(prompt(b).stdout, '', 'que sigue corriendo se dice una sola vez');
  for (let i = 0; i < 120 && !fs.existsSync(path.join(b.state, 'startup-notices', runsLeft(b)[0] || 'x', 'done', 'lento.js.json')); i++) await sleep(100);
  const p1 = prompt(b);
  assert.ok(p1.all.includes('lento listo'), p1.stdout);
  assert.ok(!p1.all.includes('rápido listo'), 'lo ya entregado al arrancar no se repite');
  assert.strictEqual(prompt(b).stdout, '', 'lo entregado no se repite');
  assert.deepStrictEqual(runsLeft(b), []);
});

test('T3 AvisoQueTira_SeDiceYDejaSuRenglonEnElRegistro', () => {
  const b = box({ 'roto.js': `throw new Error('se rompió adentro');`, 'sano.js': `console.log('sano');` });
  const r = start(b);
  assert.ok(r.json && r.json.systemMessage, r.stdout);
  assert.match(r.json.systemMessage, /«roto»: falló.*se rompió adentro/);
  assert.ok(r.all.includes('sano'));
  const log = fs.readFileSync(path.join(b.state, 'hook-errors.log'), 'utf8');
  assert.match(log, /handler "roto" FAILED OPEN/);
});

test('T4 AvisoQueNoTermina_ElTopeLoCortaLoDiceYElCorredorNoQuedaColgado', async () => {
  const b = box({ 'eterno.js': `setInterval(() => {}, 1000);`, 'sano.js': `console.log('sano');` });
  const env = { TYCON_NOTICES_WAIT_MS: '300', TYCON_NOTICES_MAX_MS: '1000' };
  const r = start(b, { env });
  assert.match(r.all, /siguen corriendo de fondo.*eterno/);
  const dir = path.join(b.state, 'startup-notices', runsLeft(b)[0]);
  const pid = JSON.parse(fs.readFileSync(path.join(dir, 'runner.json'), 'utf8')).pid;
  for (let i = 0; i < 80 && !fs.existsSync(path.join(dir, 'runner.done')); i++) await sleep(100);
  assert.ok(fs.existsSync(path.join(dir, 'runner.done')), 'el corredor terminó');
  let alive = true;
  for (let i = 0; i < 30 && alive; i++) { try { process.kill(pid, 0); await sleep(100); } catch (_) { alive = false; } }
  assert.strictEqual(alive, false, 'el proceso del corredor no queda vivo');
  const p = prompt(b, { env });
  assert.match(p.all, /«eterno»: no terminó en 1 s \(venció el tope/);
  assert.deepStrictEqual(runsLeft(b), []);
});

test('T5 SalidasDelGancho_SeJuntanRespetandoMensajeYContexto', () => {
  const b = box({
    'con-mensaje.js': `process.stdout.write(JSON.stringify({ systemMessage: 'para la persona' }) + '\\n');`,
    'con-contexto.js': `process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'para el modelo' } }) + '\\n');`,
    'texto.js': `console.log('texto suelto');`,
  });
  const r = start(b);
  assert.strictEqual(r.json.systemMessage, 'para la persona');
  assert.strictEqual(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(r.json.hookSpecificOutput.additionalContext, /para el modelo/);
  assert.match(r.json.hookSpecificOutput.additionalContext, /texto suelto/);
});

test('T6 Compactar_SoloCorrenLosAvisosSinMatcher', () => {
  const b = box({ 'siempre.js': `console.log('siempre');`, 'arranque.js': `console.log('sólo al arrancar');` },
    { list: [{ name: 'siempre.js', matcher: '' }, { name: 'arranque.js', matcher: 'startup|resume|clear' }] });
  const r = run(b, { session_id: 's1', hook_event_name: 'SessionStart', source: 'compact' });
  assert.ok(r.all.includes('siempre'));
  assert.ok(!r.all.includes('sólo al arrancar'));
});

test('T7 SinLaListaDeLaMaquina_CorreLosQueVanSiempreYLoDice', () => {
  const b = box({ 'siempre.js': `console.log('va siempre');`, 'integracion.js': `console.log('de una integración');` }, {
    list: false,
    hooksList: { hooks: [
      { event: 'SessionStart', matcher: 'startup|resume|clear', spec: '@tcg:siempre.js', dispatch: 'startup', when: 'always', platforms: { windows: true } },
      { event: 'SessionStart', matcher: 'startup|resume|clear', spec: '@tcg:integracion.js', dispatch: 'startup', when: 'integration:nightly', platforms: { windows: true } },
    ] },
  });
  const r = start(b);
  assert.ok(r.all.includes('va siempre'), r.stdout);
  assert.ok(!r.all.includes('de una integración'));
  assert.match(r.all, /la lista de avisos de arranque no está.*no corrieron integracion/);
});

test('T8 Comprobacion_NoCorreNingunAvisoYSale2ConUnoRoto', () => {
  const ok = box({ 'escribe.js': `require('fs').writeFileSync(process.env.MARK_FILE, 'corrió');` });
  const marca = path.join(ok.dir, 'marca');
  assert.strictEqual(run(ok, {}, { args: ['--check'], env: { MARK_FILE: marca } }).status, 0);
  // la sesión de la revisión de salud es la comprobación
  assert.strictEqual(run(ok, { session_id: 'tycon-harness-health', hook_event_name: 'SessionStart' }, { env: { MARK_FILE: marca } }).status, 0);
  assert.ok(!fs.existsSync(marca), 'la comprobación no corre los avisos');
  const roto = box({ 'roto.js': 'function (' });
  const r = run(roto, {}, { args: ['--check'] });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /roto\.js: no compila/);
  const sin = box({ 'a.js': '' }, { list: false });
  assert.strictEqual(run(sin, {}, { args: ['--check'] }).status, 2);
});

// ── El registro (aplicador de Claude Code y despliegue de Codex) ──────────────────────────────────────────────────

function apply(home, settings, dispatch, extra = []) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'setup', 'apply-hooks.js'), '--skills', path.join(ROOT, 'skills'), '--settings', settings, ...extra], {
    encoding: 'utf8', windowsHide: true, timeout: 120000,
    env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home, TYCON_STARTUP_DISPATCH: dispatch, TYCON_HOME: path.join(home, 'no-own-home') }),
  });
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(settings, 'utf8');
}
const ssScripts = (text) => JSON.parse(text).hooks.SessionStart.flatMap((g) => g.hooks.map((h) => path.basename(h.command.replace(/"/g, '').split(' ').pop())));

test('T9 Aplicador_NacePrendidoPrimeroEntreLosDelArnesYApagarVuelveIgual', () => {
  const home = tmp('startup-apply-');
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  const off1 = apply(home, settings, '0');
  assert.ok(!off1.includes('startup-notices.js'), 'apagada no registra el gancho');
  assert.ok(ssScripts(off1).includes('branch-guard-notice.js'));
  const on = apply(home, settings, '1');
  const ss = ssScripts(on);
  assert.strictEqual(ss[0], 'startup-notices.js', 'el gancho va primero entre los de arranque');
  assert.ok(!ss.includes('branch-guard-notice.js'), 'el aviso suelto sale');
  assert.ok(ss.includes('session-state.js'), 'lo que no se marca queda en su proceso');
  assert.ok(JSON.parse(on).hooks.UserPromptSubmit.some((g) => g.hooks.some((h) => h.command.includes('startup-notices.js'))));
  const listFile = path.join(home, '.claude', '.tycon-pipeline', 'startup-notices.claude.json');
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  assert.ok(list.notices.some((n) => n.name === 'branch-guard-notice.js'));
  assert.ok(!list.notices.some((n) => n.name === 'session-state.js'));
  assert.strictEqual(apply(home, settings, ''), on, 'sin la variable nace prendido, y aplicar dos veces deja lo mismo');
  assert.strictEqual(apply(home, settings, '0'), off1, 'apagar vuelve exactamente a como estaba');
  assert.ok(!fs.existsSync(listFile), 'apagada, la lista se borra');
  // con un gancho de otra herramienta adelante (el de CodeGraph), el único va primero entre los del arnés y no lo mueve
  const other = 'codegraph sync';
  const mixed = path.join(home, '.claude', 'mixed.json');
  fs.writeFileSync(mixed, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: other }] }] } }));
  const off2 = apply(home, mixed, '0');
  const cmds = JSON.parse(apply(home, mixed, '1')).hooks.SessionStart.flatMap((g) => g.hooks.map((h) => h.command));
  assert.strictEqual(cmds[0], other, 'el de la otra herramienta queda donde estaba');
  assert.ok(cmds[1].includes('startup-notices.js'), cmds[1]);
  assert.strictEqual(apply(home, mixed, '0'), off2, 'apagar vuelve exactamente a como estaba, con el ajeno en su lugar');
});

test('T10 DespliegueCodex_PrendidoPoneElGanchoYApagadoVuelveIgual', () => {
  const home = tmp('startup-codex-');
  const codex = path.join(home, '.codex');
  const deploy = (dispatch) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'build', 'deploy-codex-hooks.js')], {
      encoding: 'utf8', windowsHide: true, timeout: 120000,
      env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home, CODEX_HOME: codex, TYCON_STARTUP_DISPATCH: dispatch, TYCON_HOME: path.join(home, 'no-own-home') }),
    });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    return fs.readFileSync(path.join(codex, 'hooks.json'), 'utf8');
  };
  const off1 = deploy('0');
  const on = deploy('1');
  const ss = JSON.parse(on).hooks.SessionStart.flatMap((g) => g.hooks.map((h) => h.command));
  assert.ok(ss.some((c) => /startup-notices\.js --tool codex$/.test(c)));
  assert.ok(!ss.some((c) => /branch-guard-notice\.js/.test(c)));
  assert.ok(ss.some((c) => /session-state\.js/.test(c)));
  const list = JSON.parse(fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'startup-notices.codex.json'), 'utf8'));
  assert.ok(!list.notices.some((n) => n.name === 'coordination-notice.js'), 'lo que Codex no registra no entra');
  assert.strictEqual(deploy('0'), off1);
});

test('T11 Salud_ConElGanchoRegistrado_ListaRotaEsFallaYSanaNo', () => {
  const b = box({ 'sano.js': `console.log('sano');` });
  const settings = path.join(b.home, '.claude', 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node "${b.hook}"` }] }] } }));
  const doctor = path.join(b.dir, 'doctor-green.js');
  fs.writeFileSync(doctor, 'process.stdout.write(JSON.stringify({mode:"managed",fail:[],warn:[],ok:["todo bien"]}));\n');
  const health = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'health.js'));
  const env = Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home'), TYCON_SETTINGS_PATH: settings });
  const ctx = { home: b.home, env, platform: process.platform, tree: path.join(b.dir, 'tree') };
  const opts = { tree: path.join(b.dir, 'tree'), skillsDir: path.join(b.dir, 'skills'), report: [], applierOut: 'aplicador corrido', harnessJs: doctor, log: () => {} };
  const sana = health.check(ctx, opts);
  assert.deepStrictEqual(sana.failures.filter((f) => /gancho único/.test(f)), [], JSON.stringify(sana));
  fs.unlinkSync(path.join(b.state, 'startup-notices.claude.json'));
  const rota = health.check(ctx, opts);
  assert.ok(rota.failures.some((f) => /gancho único de arranque \(claude\).*lista de avisos de arranque no está/.test(f)), JSON.stringify(rota.failures));
});

test('T12 MuchoTexto_NingunTextoPasaElTopeYLoQueNoEntraSaleEnteroDespues', () => {
  // tres avisos de 4.000 caracteres: juntos pasarían el tope de 10.000 que la herramienta pone a cada texto de un gancho
  const big = (tag) => `console.log(${JSON.stringify(tag)} + 'x'.repeat(4000));`;
  const b = box({ 'uno.js': big('UNO'), 'dos.js': big('DOS'), 'tres.js': big('TRES'), 'callado.js': ``, 'cae.js': `process.exit(3);` });
  const r = start(b);
  assert.match(r.all, /«cae»: falló \(salió 3\)/, 'los que vienen detrás del que no entra salen igual');
  const ctx = (o) => (o.json ? (o.json.hookSpecificOutput && o.json.hookSpecificOutput.additionalContext) || '' : o.stdout);
  assert.ok(ctx(r).length < 10000, `al arrancar: ${ctx(r).length} caracteres`);
  assert.ok(r.all.includes('UNO') && r.all.includes('DOS') && !r.all.includes('TRES'), 'entran enteros, en orden');
  assert.match(r.all, /un aviso de arranque más sale con tu próximo mensaje/);
  const p = prompt(b);
  assert.ok(ctx(p).length < 10000);
  assert.ok(p.all.includes('TRES') && !p.all.includes('UNO'), 'el que no entró sale entero, una vez');
  assert.strictEqual(prompt(b).stdout, '');
  assert.deepStrictEqual(runsLeft(b), []);
});

test('T13 AvisoQueMideSuPlazo_ProcessUptimeCuentaDesdeSuComienzo', () => {
  // ocho avisos de 1,2 s ocupan los hilos; el noveno arranca después y mide su plazo con process.uptime()
  // stable-data: el reloj mide una duración (1,2 s de espera ocupada), no una fecha del calendario
  const slow = `const t = Date.now(); while (Date.now() - t < 1200) {}`;
  const notices = {};
  for (let i = 1; i <= 8; i++) notices[`lento${i}.js`] = slow;
  notices['mide.js'] = `console.log(process.uptime() < 0.8 ? 'RELOJ PROPIO' : 'RELOJ AJENO ' + process.uptime());`;
  const b = box(notices);
  const r = start(b, { env: { TYCON_NOTICES_WAIT_MS: '8000' } });
  assert.ok(r.all.includes('RELOJ PROPIO'), r.stdout);
});

// el tope de los casos con un hijo trabado: el hijo tiene que llegar a arrancar y anotar su número antes de vencer. En
// Windows arrancar el corredor, el hilo y el hijo pasa de un segundo
const TRABADO_S = process.platform === 'win32' ? 8 : 1;
const TRABADO_MS = String(TRABADO_S * 1000);

test('T14 HijoSincronoTrabado_AlVencerElTopeElCorredorSaleIgual', async () => {
  const b = box({ 'trabado.js': `require('child_process').spawnSync(process.execPath, ['-e', 'require("fs").writeFileSync(process.env.CHILD_PROCESS_FILE, String(process.pid)); setTimeout(() => {}, 30000)']);` });
  const childPidFile = path.join(b.dir, 'hijo.pid');
  const env = { TYCON_NOTICES_WAIT_MS: '200', TYCON_NOTICES_MAX_MS: TRABADO_MS, CHILD_PROCESS_FILE: childPidFile };
  start(b, { env });
  const dir = path.join(b.state, 'startup-notices', runsLeft(b)[0]);
  const pid = JSON.parse(fs.readFileSync(path.join(dir, 'runner.json'), 'utf8')).pid;
  let alive = true;
  // 5 s más que el tope: menos que lo que espera el hijo, que es lo que el corredor no tiene que esperar
  for (let i = 0; i < 50 + TRABADO_S * 10 && alive; i++) { try { process.kill(pid, 0); await sleep(100); } catch (_) { alive = false; } }
  assert.strictEqual(alive, false, 'el corredor no espera al hijo trabado pasado el tope');
  const child = Number(fs.readFileSync(childPidFile, 'utf8'));
  let childAlive = true;
  for (let i = 0; i < 30 && childAlive; i++) { try { process.kill(child, 0); await sleep(100); } catch (_) { childAlive = false; } }
  assert.strictEqual(childAlive, false, 'el hijo trabado no queda huérfano');
  assert.ok(prompt(b, { env }).all.includes(`«trabado»: no terminó en ${TRABADO_S} s`));
});

test('T15 EntradaSinEvento_NoCorreNada_YCorridaConNombresQueNoValen_NoLosCarga', () => {
  const b = box({ 'aviso.js': `console.log('CORRIÓ');` });
  const r = run(b, null);
  assert.ok(!r.all.includes('CORRIÓ'), 'una entrada sin evento no corre los avisos');
  assert.match(r.all, /recibió una entrada sin evento \(vacía\): no corrió los avisos/, 'y lo dice');
  assert.deepStrictEqual(runsLeft(b), []);
  // una corrida armada a mano con una ruta afuera de la carpeta de los ganchos
  const dir = path.join(b.state, 'startup-notices', 's1-1-1');
  fs.mkdirSync(path.join(dir, 'done'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ notices: ['../../x.js'], started_at: new Date(0).toISOString() }));
  fs.writeFileSync(path.join(dir, 'delivered.json'), '[]');
  fs.writeFileSync(path.join(dir, 'runner.done'), 'x');
  const p = prompt(b);
  assert.match(p.all, /nombra avisos que no valen/);
  assert.deepStrictEqual(runsLeft(b), []);
});

test('T16 Aplicador_LoQueQuedaComoEstaSigueEnLaLista', () => {
  const ah = require(path.join(ROOT, 'scripts', 'setup', 'apply-hooks.js'));
  const list = ah.loadList(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), { integrationsDir: path.join(ROOT, 'integrations') });
  // ni el perfil ni las integraciones se pudieron leer: lo que depende de ellos queda como está
  const d = ah.decide(list, { env: {}, integ: { state: 'rota' }, profile: { state: 'rota' }, minimalIds: null, platform: 'posix' });
  const all = list.hooks.filter((h) => h.event === 'SessionStart' && h.dispatch === 'startup').map((h) => ({ name: h.spec.slice(5), matcher: h.matcher || '' }));
  const { notices } = ah.withStartupDispatch(d, { on: true, list, previous: all });
  const names = notices.map((n) => n.name);
  for (const n of all) assert.ok(names.includes(n.name), `${n.name} sigue en la lista`);
  const off = ah.withStartupDispatch(d, { on: false, list, previous: all }).decision.active;
  for (const n of all) assert.ok(off.some((h) => h.event === 'SessionStart' && h.spec === `@tcg:${n.name}`), `apagada, ${n.name} vuelve a su registro suelto`);
  const pos = off.map((h) => list.hooks.indexOf(h));
  assert.deepStrictEqual(pos, pos.slice().sort((a, b) => a - b), 'en el orden de la lista, como una máquina que nunca la prendió');
  const sinAntes = ah.withStartupDispatch(d, { on: true, list, previous: null }).notices || [];
  assert.ok(sinAntes.length < all.length, 'sin lista de antes, lo que queda como está no entra (sigue suelto si estaba)');
});

test('T17 Doctor_ConElGanchoPrendido_NoDaPorFaltantesLosAvisosQueCorreAdentro', () => {
  const home = tmp('startup-doctor-');
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  apply(home, settings, '1');
  const M = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'managed.js'));
  const r = M.expectedControls({ tree: ROOT, home, env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, 'no-own-home') }) });
  const miss = r.missing.filter((m) => m.event === 'SessionStart').map((m) => m.relpath);
  assert.ok(!miss.some((x) => /branch-guard-notice|bench-notice|hook-failures-notice/.test(x)), `faltantes: ${miss.join(', ')}`);
});

test('T18 ParidadCodex_YHuellaDelDespliegue_SiguenLaLlave', () => {
  const dh = require(path.join(ROOT, 'build', 'deploy-codex-hooks.js'));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'harness-parity.js'));
  const all = require(path.join(ROOT, 'build', 'deploy-codex-all.js'));
  const raw = JSON.parse(fs.readFileSync(dh.FRAGMENT, 'utf8'));
  const prev = process.env.TYCON_STARTUP_DISPATCH;
  try {
    process.env.TYCON_STARTUP_DISPATCH = '1';
    const act = dh.activeFragment(raw);
    const deployed = dh.substitute(dh.withStartupDispatch(act.fragment, { on: true }).fragment.hooks, dh.TCG, dh.SKILLS);
    const r = P.sHooks({ pol: { hooks: dh }, hooksDeployed: deployed });
    assert.ok(!/faltan/.test(r.detail), `prendida, la auditoría espera lo que despliega: ${r.detail}`);
    const on = all.fingerprint(process.env);
    process.env.TYCON_STARTUP_DISPATCH = '0';
    assert.notStrictEqual(all.fingerprint(process.env), on, 'prender o apagar la llave mueve la huella de Codex');
  } finally {
    if (prev === undefined) delete process.env.TYCON_STARTUP_DISPATCH; else process.env.TYCON_STARTUP_DISPATCH = prev;
  }
});

test('T19 AvisoQueSoloPasaElTope_LosCalladosDeAtrasSalenIgual', () => {
  const b = box({ 'enorme.js': `console.log('E' + 'x'.repeat(9500));`, 'c1.js': ``, 'c2.js': ``, 'c3.js': `` });
  const r = start(b);
  assert.ok(r.all.includes('Exxx'));
  assert.ok(!/avisos? de arranque más/.test(r.all), `no promete avisos que no hay: ${r.all.slice(0, 200)}`);
  assert.deepStrictEqual(runsLeft(b), []);
});

// El corredor de fondo escribe después de que el gancho ya pudo entregar todo y borrar la carpeta: su último archivo, o el
// resultado de un aviso que un mensaje dio por cortado. Qué tan seguido pasa depende de la máquina; esta precarga lo pone
// siempre en ese orden. `done`: el último archivo espera a que la carpeta no esté. `asleep`: el corredor no late, como en
// una máquina suspendida. Al salir deja la marca que esperan las pruebas.
function lateRunner(b, how) {
  const file = path.join(b.dir, 'late-runner.js');
  const left = path.join(b.dir, 'runner-left');
  fs.writeFileSync(file, `
    const at = process.argv.indexOf('--runner');
    if (at > 0 && require('worker_threads').isMainThread) {
      const fs = require('fs'); const path = require('path');
      const dir = process.argv[at + 1];
      const last = (p) => p === dir || String(p).startsWith(path.join(dir, 'runner.done'));
      let waited = ${how !== 'done'};
      for (const name of ['mkdirSync', 'writeFileSync']) {
        const real = fs[name];
        fs[name] = (p, ...rest) => {
          if (${how === 'asleep'} && p === path.join(dir, 'runner.alive')) return undefined;
          if (!waited && last(p)) {
            waited = true;
            for (let i = 0; i < 1000 && fs.existsSync(dir); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
          }
          return real(p, ...rest);
        };
      }
      process.on('exit', () => fs.writeFileSync(${JSON.stringify(left)}, ''));
    }`);
  const env = { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(file.replace(/\\/g, '/'))}`.trim() };
  return { env, finished: () => esperarHasta(() => fs.existsSync(left), { que: 'el corredor de fondo terminó' }) };
}

// 🔴 Falla con: un corredor que crea de nuevo la carpeta para dejar su último archivo.
test('T31 CorredorQueTerminaDespuesDeEntregar_LaCarpetaNoVuelve', async (t) => {
  const b = box({ 'sano.js': `console.log('sano');` });
  t.after(() => fs.rmSync(b.dir, { recursive: true, force: true, maxRetries: 5 }));
  const late = lateRunner(b, 'done');
  assert.ok(start(b, { env: late.env }).all.includes('sano'));
  await late.finished();
  assert.deepStrictEqual(runsLeft(b), [], 'la carpeta ya entregada no vuelve');
  assert.ok(!fs.existsSync(path.join(b.state, 'hook-errors.log')), 'el aviso llegó a tiempo: no hay nada que anotar');
});

// 🔴 Falla con: un aviso que termina después de que un mensaje lo dio por cortado y vuelve a crear la carpeta: el mensaje
// siguiente la borra, y lo que pasó no queda en ningún lado.
test('T32 AvisoQueLlegaTarde_NoVuelveLaCarpetaYQuedaAnotado', async (t) => {
  const b = box({ 'lento.js': `const fs = require('fs'); fs.writeFileSync(process.env.STARTED_FILE, ''); const i = setInterval(() => { if (fs.existsSync(process.env.GATE_FILE)) { clearInterval(i); console.log('lento listo'); } }, 25);` });
  t.after(() => fs.rmSync(b.dir, { recursive: true, force: true, maxRetries: 5 }));
  const late = lateRunner(b, 'asleep');
  const started = path.join(b.dir, 'started'); const gate = path.join(b.dir, 'gate');
  start(b, { env: { ...late.env, TYCON_NOTICES_WAIT_MS: '300', STARTED_FILE: started, GATE_FILE: gate } });
  await esperarHasta(() => fs.existsSync(started), { que: 'el aviso lento arrancó' });
  // arrancó hace diez minutos y dos mensajes seguidos lo encontraron sin latido
  const dir = path.join(b.state, 'startup-notices', runsLeft(b)[0]);
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ ...info, started_at: new Date(Date.now() - 600000).toISOString() }));
  fs.writeFileSync(path.join(dir, 'runner.suspect'), `${Date.now() - 11000} 0`);
  assert.match(prompt(b).all, /no terminaron \(el corredor de fondo se cortó antes\): lento/);
  assert.deepStrictEqual(runsLeft(b), [], 'dado por cortado, la carpeta se borra');
  fs.writeFileSync(gate, '');
  await late.finished();
  assert.deepStrictEqual(runsLeft(b), [], 'el aviso que llegó tarde no vuelve a crear la carpeta');
  const lines = fs.readFileSync(path.join(b.state, 'hook-errors.log'), 'utf8').split('\n').filter((l) => l.includes('«lento» terminó cuando su ejecución ya estaba dada por cortada y borrada'));
  assert.strictEqual(lines.length, 1, 'queda anotado una vez, con su nombre');
  const { clasificar } = require(path.join(ROOT, 'scripts', 'hooks', 'hook-failures-notice.js'));
  assert.strictEqual(clasificar(lines[0].replace(/^\[[^\]]*\] /, '')), null, 'el aviso de fallas no lo cuenta: la persona ya leyó que no terminó');
  assert.strictEqual(prompt(b).stdout, '', 'ya se dijo que no terminó: no se repite');
});

test('T20 CorredorVivoConLatido_NoSeDaPorCortadoPorLaHora_YLaClaveDelAplicadorSigueLaLlave', () => {
  const b = box({ 'lento.js': `` });
  const dir = path.join(b.state, 'startup-notices', 's1-1-1');
  fs.mkdirSync(path.join(dir, 'done'), { recursive: true });
  // arrancó hace diez minutos (tras una suspensión), pero el corredor está vivo y late
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ notices: ['lento.js'], started_at: new Date(Date.now() - 600000).toISOString() }));
  fs.writeFileSync(path.join(dir, 'delivered.json'), '[]');
  fs.writeFileSync(path.join(dir, 'runner.json'), JSON.stringify({ pid: process.pid }));
  fs.writeFileSync(path.join(dir, 'runner.alive'), String(Date.now()));
  const p = prompt(b);
  assert.match(p.all, /todavía corren de fondo: lento/);
  assert.ok(!/no terminaron/.test(p.all));
  // sin latido, el mismo número de proceso (que pudo tomar otro): un mensaje lo anota, el siguiente (10 s después) lo da
  // por cortado
  const oldBeat = Date.now() - 60000;
  fs.writeFileSync(path.join(dir, 'runner.alive'), String(oldBeat));
  assert.ok(!/no terminaron/.test(prompt(b).all), 'un latido viejo solo no alcanza');
  // otra suspensión: la sospecha vieja con otro latido no confirma nada
  fs.writeFileSync(path.join(dir, 'runner.suspect'), `${Date.now() - 11000} ${oldBeat - 1}`);
  assert.ok(!/no terminaron/.test(prompt(b).all), 'una sospecha de otro latido no confirma');
  fs.writeFileSync(path.join(dir, 'runner.suspect'), `${Date.now() - 11000} ${oldBeat}`);
  assert.match(prompt(b).all, /no terminaron \(el corredor de fondo se cortó antes\): lento/);
  const R = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const key = (v) => R.applierKey({ home: b.home, env: { TYCON_STARTUP_DISPATCH: v } }, {}, ROOT, null);
  assert.notStrictEqual(key('1'), key('0'), 'prender o apagar la llave vuelve a correr el aplicador en Windows');
  assert.strictEqual(key('1'), key(undefined), 'sin la variable, la clave es la de prendida: una máquina que se actualiza vuelve a aplicar');
});

test('T21 SinCorredorDeFondo_UnAvisoLentoNoSeLlevaLaSalida_YElHijoTrabadoMuere', () => {
  // sin corredor (el lanzamiento falla): los avisos corren en el gancho con el plazo del arranque como tope
  const b = box({
    'rapido.js': `console.log('RÁPIDO');`,
    'trabado.js': `require('child_process').spawnSync(process.execPath, ['-e', 'require("fs").writeFileSync(process.env.CHILD_PROCESS_FILE, String(process.pid)); setTimeout(() => {}, 30000)']);`,
  });
  const childPidFile = path.join(b.dir, 'hijo.pid');
  const shim = path.join(b.dir, 'sin-corredor.js');
  fs.writeFileSync(shim, `const cp = require('child_process'); cp.spawn = () => { throw Object.assign(new Error('EAGAIN'), { code: 'EAGAIN' }); }; require(require('path').join(__dirname, 'tree', 'scripts', 'hooks', 'startup-notices.js')).main();`);
  const r = spawnSync(process.execPath, [shim], {
    input: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir }), encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home'), TYCON_NOTICES_WAIT_MS: '1500', CHILD_PROCESS_FILE: childPidFile }),
  });
  assert.strictEqual(r.status, 0, `sale 0 (${r.signal || ''}) ${r.stderr}`);
  assert.match(r.stdout, /RÁPIDO/);
  assert.match(r.stdout, /no pude lanzar el corredor de fondo/);
  assert.match(r.stdout, /«trabado»: no terminó/);
  const child = Number(fs.readFileSync(childPidFile, 'utf8'));
  let alive = true;
  try { process.kill(child, 0); } catch (_) { alive = false; }
  assert.strictEqual(alive, false, 'el hijo trabado murió con su plazo');
});

test('T22 HiloTrabadoEnAlgoQueNoEsUnHijo_ElCorredorSaleIgual_YOpcionesSinValorNoSaltanElPlazo', async () => {
  const childPidFile = path.join(os.tmpdir(), `sn-t22-${process.pid}.pid`);
  const notices = {
    // una función de ayuda con opciones opcionales: el tercer argumento llega sin valor
    'sinopciones.js': `const run = (c, a, o) => require('child_process').spawnSync(c, a, o); run(process.execPath, ['-e', 'require("fs").writeFileSync(process.env.CHILD_PROCESS_FILE, String(process.pid)); setTimeout(() => {}, 30000)']);`,
    // opciones en null: Node lo toma como «sin opciones»
    'connull.js': `require('child_process').execFileSync(process.execPath, ['-e', 'require("fs").writeFileSync(process.env.CHILD_PROCESS_FILE + ".null", String(process.pid)); setTimeout(() => {}, 30000)'], null);`,
  };
  let fifo = null;
  if (process.platform !== 'win32') {
    fifo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sn-fifo-')), 'tubo');
    spawnSync('mkfifo', [fifo]);
    // una lectura síncrona de una tubería sin nadie del otro lado: worker.terminate() no la corta
    notices['tuberia.js'] = `require('fs').readFileSync(${JSON.stringify(fifo)});`;
  }
  const b = box(notices);
  const env = { TYCON_NOTICES_WAIT_MS: '200', TYCON_NOTICES_MAX_MS: TRABADO_MS, CHILD_PROCESS_FILE: childPidFile };
  start(b, { env });
  const dir = path.join(b.state, 'startup-notices', runsLeft(b)[0]);
  const pid = JSON.parse(fs.readFileSync(path.join(dir, 'runner.json'), 'utf8')).pid;
  let alive = true;
  for (let i = 0; i < 90 + TRABADO_S * 10 && alive; i++) { try { process.kill(pid, 0); await sleep(100); } catch (_) { alive = false; } }
  assert.strictEqual(alive, false, 'el corredor no queda colgado');
  const child = Number(fs.readFileSync(childPidFile, 'utf8'));
  let childAlive = true;
  for (let i = 0; i < 30 && childAlive; i++) { try { process.kill(child, 0); await sleep(100); } catch (_) { childAlive = false; } }
  assert.strictEqual(childAlive, false, 'el hijo de opciones sin valor también tiene plazo');
  const childNull = Number(fs.readFileSync(childPidFile + '.null', 'utf8'));
  let nullAlive = true;
  for (let i = 0; i < 30 && nullAlive; i++) { try { process.kill(childNull, 0); await sleep(100); } catch (_) { nullAlive = false; } }
  assert.strictEqual(nullAlive, false, 'el hijo con opciones en null también tiene plazo');
  const p = prompt(b, { env });
  assert.match(p.all, /«sinopciones»: no terminó/);
  if (fifo) assert.match(p.all, /«tuberia»: no terminó/);
});

test('T23 SinCorredorYTrabado_ElProximoMensajeTraeTodoUnaVez', { skip: process.platform === 'win32' && 'sin tuberías con nombre' }, async () => {
  const fifo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sn-fifo-')), 'tubo');
  spawnSync('mkfifo', [fifo]);
  const b = box({ 'rapido.js': `console.log('RÁPIDO');`, 'cae.js': `process.exit(4);`, 'tuberia.js': `require('fs').readFileSync(${JSON.stringify(fifo)});` });
  const shim = path.join(b.dir, 'sin-corredor.js');
  fs.writeFileSync(shim, `const cp = require('child_process'); cp.spawn = () => { throw Object.assign(new Error('EAGAIN'), { code: 'EAGAIN' }); }; require(require('path').join(__dirname, 'tree', 'scripts', 'hooks', 'startup-notices.js')).main();`);
  const env = { TYCON_NOTICES_WAIT_MS: '1000' };
  const t0 = Date.now();
  spawnSync(process.execPath, [shim], {
    input: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir }), encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home') }, env),
  });
  await sleep(Math.max(0, 6500 - (Date.now() - t0)));
  const p = prompt(b, { env });
  assert.match(p.all, /no pude lanzar el corredor de fondo/, 'los renglones propios del arranque llegan');
  assert.match(p.all, /RÁPIDO/);
  assert.match(p.all, /«tuberia»: no terminó/);
  assert.strictEqual(prompt(b, { env }).stdout, '', 'una sola vez');
  const log = fs.readFileSync(path.join(b.state, 'hook-errors.log'), 'utf8');
  assert.strictEqual((log.match(/handler "cae" FAILED OPEN/g) || []).length, 1, 'cada falla anotada una vez');
});

// 🔴 mutación: que deferred-notice.js no difiera en un hilo (el arranque espera la mirada, y el texto cambia)
test('T30 AvisoQueSeMiraDeFondo_DiceLoMismoQueEnSuPropioProceso', async () => {
  const lib = JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'deferred-notice.js'));
  const b = box({ 'de-fondo.js': `if (require.main === module) try { if (require(${lib}).deferred({ name: 'de-fondo', script: __filename, repeat: true })) return; } catch { /* en línea */ }\nconsole.log('LO MEDIDO');` });
  const env = { CLAUDE_PROJECT_DIR: b.dir, TYCON_EVAL_SANDBOX: '', TYCON_DEFERRED_RUN: '', TYCON_DEFERRED_NOTICES: '' };
  assert.ok(!start(b, { env }).all.includes('LO MEDIDO'), 'el primer arranque no espera la mirada');
  const saved = path.join(b.state, 'deferred-notices', 'de-fondo.json');
  for (let i = 0; i < 200 && !fs.existsSync(saved); i++) await sleep(100);
  const own = spawnSync(process.execPath, [path.join(path.dirname(b.hook), 'de-fondo.js')], {
    input: JSON.stringify({ session_id: 's2', hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir }), encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home') }, env),
  }).stdout.trim();
  const sinEdad = (t) => t.replace(/se miró hace [^;]+;/, 'se miró hace X;');
  assert.match(own, /de-fondo: esto se miró hace .*\nLO MEDIDO$/);
  assert.ok(sinEdad(start(b, { env }).all).includes(sinEdad(own)), 'junto con los demás, el mismo texto');
});

// 🔴 mutación: sacar el plazo (borra lo de hoy), mirar sólo la fecha de la carpeta (borra un clon en uso), seguir un enlace
// (borra lo de otro lugar), o barrer una carpeta que no está en la lista (firmas, ejecuciones)
test('T31 CopiasQueNadieLee_SeBorranDeFondoAlVencer_YLoDemasQueda', async () => {
  const b = box({ 'a.js': 'console.log("A");' });
  const put = (rel, days) => {
    const f = path.join(b.state, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'x'.repeat(1000));
    const at = Date.now() / 1000 - days * 86400;   // reloj: la edad de un archivo se cuenta desde hoy, no mide una espera
    fs.utimesSync(f, at, at);
    fs.utimesSync(path.dirname(f), at, at);
    return f;
  };
  const due = [put('write-photos/foto.json', 8), put('write-photos/blobs/ab12', 8), put('command-corpus/viejo.jsonl', 8), put('advisor-context/s-iter1.md', 31),
    put('tycon-observations/2026-01.jsonl', 63), put('startup-notices/s0-1-1/run.json', 3)];
  const kept = [put('advisor-context/s-iter2.md', 29), put('command-corpus/nuevo.jsonl', 6), put('tycon-observations/2026-02.jsonl', 61),
    put('firmas/f.json', 400), put('timing-history/1.1-2026-01-01T1000.json', 400), put('gates.log', 400), put('previous/x', 400)];
  // la fecha de la carpeta es vieja y adentro hay algo de hoy: está en uso
  const inUse = put('command-corpus/tanda/viejo.txt', 40);
  kept.push(inUse, put('command-corpus/tanda/sub/hoy.txt', 0));
  for (const d of ['command-corpus/tanda/sub', 'command-corpus/tanda']) fs.utimesSync(path.join(b.state, d), 1, 1);
  // un enlace a otra carpeta: ni lo de adentro ni lo del otro lado
  const outside = path.join(b.dir, 'afuera');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'ajeno.txt'), 'x');
  fs.utimesSync(path.join(outside, 'ajeno.txt'), 1, 1);
  fs.symlinkSync(outside, path.join(b.state, 'weekly-review'), 'junction');
  // y uno adentro de una carpeta vencida: se va el enlace, y lo de hoy del otro lado ni la salva ni se borra
  fs.writeFileSync(path.join(outside, 'de-hoy.txt'), 'x');
  const linked = path.dirname(put('command-corpus/con-enlace/viejo.txt', 8));
  fs.symlinkSync(outside, path.join(linked, 'enlace'), 'junction');
  fs.lutimesSync(path.join(linked, 'enlace'), 1, 1);
  fs.utimesSync(linked, 1, 1);
  due.push(linked);
  assert.ok(start(b).all.includes('A'));
  const log = path.join(b.state, 'old-copies.log');
  const said = () => { try { return fs.readFileSync(log, 'utf8'); } catch (_) { return ''; } };
  for (let i = 0; i < 200 && !said().includes('tycon-observations'); i++) await sleep(100);
  assert.deepStrictEqual(due.filter((f) => fs.existsSync(f)), [], 'lo vencido se borró');
  assert.deepStrictEqual(kept.filter((f) => !fs.existsSync(f)), [], 'lo que no venció, lo que está en uso y lo que no está en la lista queda');
  assert.deepStrictEqual(fs.readdirSync(outside).sort(), ['ajeno.txt', 'de-hoy.txt'], 'un enlace no se sigue');
  assert.match(said(), /^\d{4}-\S+Z write-photos: borré 2 archivo\(s\) sin cambios hace más de 7 días, 0\.0 MB$/m);
  assert.strictEqual(said().trim().split('\n').length, 5, `un renglón por carpeta: ${said()}`);
});

// 🔴 mutación: callar lo que no se dejó borrar
const NA = require('./lib/no-access.js');
test('T33 CopiaQueNoSeDejaBorrar_QuedaDicha', { skip: !NA.frenan() && NA.SIN_FRENO }, async () => {
  const b = box({ 'a.js': 'console.log("A");' });
  const dir = path.join(b.state, 'command-corpus', 'trabada');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'x.txt'), 'x');
  for (const p of [path.join(dir, 'x.txt'), dir]) fs.utimesSync(p, 1, 1);
  const log = path.join(b.state, 'old-copies.log');
  NA.sinEscritura(dir);
  try {
    start(b);
    for (let i = 0; i < 200 && !fs.existsSync(log); i++) await sleep(100);
    assert.match(fs.readFileSync(log, 'utf8'), /command-corpus: borré 0 archivo\(s\).* · 1 no se dejaron borrar enteros\n$/);
  } finally { NA.devolver(dir); }
  assert.ok(fs.existsSync(path.join(dir, 'x.txt')));
});

// 🔴 mutación: callar que no se pudo anotar
test('T34 BorradoQueNoSePudoAnotar_QuedaEnElRegistroDeFallas', async () => {
  const b = box({ 'a.js': 'console.log("A");' });
  const old = path.join(b.state, 'command-corpus', 'viejo.jsonl');
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, 'x');
  fs.utimesSync(old, 1, 1);
  fs.mkdirSync(path.join(b.state, 'old-copies.log'));   // una carpeta con ese nombre: no se puede escribir en ningún sistema
  start(b);
  const said = () => { try { return fs.readFileSync(path.join(b.state, 'hook-errors.log'), 'utf8'); } catch (_) { return ''; } };
  for (let i = 0; i < 200 && !said(); i++) await sleep(100);
  assert.match(said(), /borré copias viejas de command-corpus y no pude anotarlo en old-copies\.log \(\w+\)/);
  assert.ok(!fs.existsSync(old));
});

test('T32 CopiasDeLaRevisionSemanal_SeBorranALosDosDias', async () => {
  const b = box({ 'a.js': 'console.log("A");' });
  const clone = (name, days) => {
    const dir = path.join(b.state, 'weekly-review', name, 'repo', '.git');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pack'), 'x');
    fs.writeFileSync(path.join(dir, 'FETCH_HEAD'), 'x');
    const at = (d) => Date.now() / 1000 - d * 86400;   // reloj: la edad de un archivo se cuenta desde hoy, no mide una espera
    fs.utimesSync(path.join(dir, 'pack'), at(40), at(40));
    fs.utimesSync(path.join(dir, 'FETCH_HEAD'), at(days), at(days));
    for (let d = dir; d !== b.state; d = path.dirname(d)) fs.utimesSync(d, at(40), at(40));
    return dir;
  };
  const old = clone('clones', 3);
  const fresh = clone('clones-de-hoy', 1);
  start(b);
  for (let i = 0; i < 200 && fs.existsSync(old); i++) await sleep(100);
  assert.ok(!fs.existsSync(old), 'las copias de hace tres días se borran');
  assert.ok(fs.existsSync(path.join(fresh, 'pack')), 'las que se bajaron ayer quedan, aunque sus paquetes sean viejos');
});

test('T24 Check_NoLeeLaEntrada_DesdeUnaConsolaNoQuedaEsperando', async () => {
  // la visita del 9/12 en Windows: `--check` desde una consola quedaba esperando la entrada hasta un Ctrl+Z
  const b = box({ 'a.js': 'console.log("A");' });
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, [b.hook, '--check'], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home') }),
  });
  // la entrada queda abierta y sin nada, como una consola
  const code = await new Promise((resolve) => {
    const t = setTimeout(() => { child.kill('SIGKILL'); resolve('trabado'); }, 10000);
    child.on('exit', (c) => { clearTimeout(t); resolve(c); });
  });
  assert.strictEqual(code, 0, '--check termina sin leer la entrada');
});

test('T25 Aplicador_RegistroConElFiltroPrimero_PrenderYApagarVuelveExacto', () => {
  // la visita del 9/12 en Windows: el registro de la máquina tenía cada grupo con `matcher` antes que `hooks` (la forma en
  // que lo escribe Claude Code). Prender vacía el grupo de los avisos y se borra; apagar lo creaba con el otro orden.
  // Corre como Windows: ahí el grupo con filtro queda vacío al prender (en Mac le queda el arreglo del arranque)
  const WIN = ['--platform', 'windows'];
  const home = tmp('startup-apply-order-');
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  apply(home, settings, '0', WIN);
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  for (const ev of Object.keys(s.hooks)) s.hooks[ev] = s.hooks[ev].map((g) => (g.matcher === undefined ? g : Object.assign({ matcher: g.matcher }, g)));
  fs.writeFileSync(settings, JSON.stringify(s, null, 2) + '\n');
  const off1 = apply(home, settings, '0', WIN);
  assert.ok(/"matcher": "startup\|resume\|clear",\s*"hooks"/.test(off1), 'el registro de la prueba tiene el filtro primero');
  apply(home, settings, '1', WIN);
  assert.strictEqual(apply(home, settings, '0', WIN), off1, 'apagar vuelve exacto, con el orden de claves del archivo');
});

test('T26 Aplicador_RegistroMixto_PrenderYApagarVuelveExacto', () => {
  // la revisión del arreglo de T25: con órdenes mezclados (un grupo ajeno con el otro orden, sólo un evento reescrito) o
  // el filtro escrito en otro orden, el grupo que se vacía al prender tiene que volver con su forma. Como Windows (T25)
  const WIN = ['--platform', 'windows'];
  const matcherFirst = (g) => (g.matcher === undefined ? g : Object.assign({ matcher: g.matcher }, g));
  const hooksFirst = (g) => (g.matcher === undefined ? g : Object.assign({ hooks: g.hooks }, g));
  const firstEvent = (s) => Object.keys(s.hooks)[0];
  const cases = {
    'del aplicador más un grupo ajeno con el filtro primero': (s) => { s.hooks[firstEvent(s)].unshift({ matcher: 'Ajena', hooks: [{ type: 'command', command: 'echo ajeno' }] }); },
    'todo con el filtro primero más un grupo ajeno con los ganchos primero': (s) => {
      for (const ev of Object.keys(s.hooks)) s.hooks[ev] = s.hooks[ev].map(matcherFirst);
      s.hooks[firstEvent(s)].unshift({ hooks: [{ type: 'command', command: 'echo ajeno' }], matcher: 'Ajena' });
    },
    'sólo el arranque con el filtro primero': (s) => { s.hooks.SessionStart = s.hooks.SessionStart.map(matcherFirst); for (const ev of Object.keys(s.hooks)) if (ev !== 'SessionStart') s.hooks[ev] = s.hooks[ev].map(hooksFirst); },
    'el filtro del arranque escrito en otro orden': (s) => { for (const g of s.hooks.SessionStart) if (g.matcher === 'startup|resume|clear') g.matcher = 'clear|resume|startup'; },
  };
  for (const [name, edit] of Object.entries(cases)) {
    const home = tmp('startup-apply-mixed-');
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    apply(home, settings, '0', WIN);
    const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
    edit(s);
    fs.writeFileSync(settings, JSON.stringify(s, null, 2) + '\n');
    const off1 = apply(home, settings, '0', WIN);
    apply(home, settings, '1', WIN);
    apply(home, settings, '1', WIN);
    assert.strictEqual(apply(home, settings, '0', WIN), off1, `${name}: apagar vuelve exacto`);
  }
});

test('T27 Aplicador_GrupoSinFiltroEscritoConAsterisco_PrenderYApagarVuelveExacto', () => {
  // `"matcher": "*"` quiere decir lo mismo que sin filtro. Antes el aplicador no lo reconocía como el grupo sin filtro:
  // al apagar ponía los avisos en un grupo nuevo, y el registro quedaba partido en dos
  for (const plat of [[], ['--platform', 'windows']]) {
    const home = tmp('startup-apply-star-');
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    apply(home, settings, '0', plat);
    const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
    for (const ev of Object.keys(s.hooks)) for (const g of s.hooks[ev]) if (g.matcher === undefined || g.matcher === '') g.matcher = '*';
    fs.writeFileSync(settings, JSON.stringify(s, null, 2) + '\n');
    const off1 = apply(home, settings, '0', plat);
    apply(home, settings, '1', plat);
    assert.strictEqual(apply(home, settings, '0', plat), off1, `${plat.join(' ') || 'posix'}: apagar vuelve exacto`);
  }
});

test('T28 Aplicador_RegistroPartidoConAsterisco_QuedaUnGrupoYNingunoVacio', () => {
  // una máquina que el aplicador de antes dejó partida en dos: los mismos ganchos en un grupo «*» y en uno sin filtro.
  // Una aplicación deja un solo grupo por evento, sin grupos vacíos
  for (const plat of [[], ['--platform', 'windows']]) {
    const home = tmp('startup-apply-split-');
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    apply(home, settings, '0', plat);
    const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
    for (const ev of Object.keys(s.hooks)) {
      const g = s.hooks[ev].find((x) => x.matcher === undefined);
      if (g) s.hooks[ev].unshift({ matcher: '*', hooks: JSON.parse(JSON.stringify(g.hooks)) });
    }
    fs.writeFileSync(settings, JSON.stringify(s, null, 2) + '\n');
    const after = JSON.parse(apply(home, settings, '0', plat));
    for (const ev of Object.keys(after.hooks)) {
      assert.ok(after.hooks[ev].every((g) => Array.isArray(g.hooks) && g.hooks.length > 0), `${plat.join(' ') || 'posix'} ${ev}: ningún grupo vacío`);
    }
  }
});

test('T29 Aplicador_GrupoAjenoConAsteriscoDelante_PrenderYApagarVuelveExacto', () => {
  // un grupo ajeno «*» delante del grupo sin filtro del arnés: los avisos vuelven al grupo del arnés, no al ajeno
  for (const plat of [[], ['--platform', 'windows']]) {
    const home = tmp('startup-apply-foreign-star-');
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    apply(home, settings, '0', plat);
    const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
    s.hooks.SessionStart.unshift({ matcher: '*', hooks: [{ type: 'command', command: 'echo ajeno' }] });
    fs.writeFileSync(settings, JSON.stringify(s, null, 2) + '\n');
    const off1 = apply(home, settings, '0', plat);
    apply(home, settings, '1', plat);
    assert.strictEqual(apply(home, settings, '0', plat), off1, `${plat.join(' ') || 'posix'}: apagar vuelve exacto`);
  }
});
