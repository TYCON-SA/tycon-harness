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
//     sueltos y escribe la lista; apagada otra vez, vuelve exactamente a como estaba. Igual el despliegue de Codex;
//   · lo que una sesión de un solo mensaje no llegó a decir lo dice la siguiente de la misma carpeta, una vez, con su hora.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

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

// ── Lo que una sesión de un solo mensaje no llegó a decir ──────────────────────────────────────────────────────────
// `quien-escucha` dice qué sesiones reciben lo de la máquina, como startup-audience.js con la coordinadora viva.
const goneProcess = 2147483646;   // un proceso que no está: el número de uno que ya terminó lo puede tomar otro
/** El registro de sesiones de Claude Code de la casa: las de `open` están abiertas. En Windows dice quién sigue viva. */
function registry(b, open = []) {
  const lib = path.join(b.dir, 'tree', 'scripts', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', 'live-sessions.js'), path.join(lib, 'live-sessions.js'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'setup', 'harness', 'place.js'), path.join(b.dir, 'tree', 'scripts', 'setup', 'harness', 'place.js'));
  const dir = path.join(b.home, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  for (const sid of open) fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, cwd: b.dir }));
}
/** Una casa con una corrida terminada y sin decir, de la sesión `vieja`. `run` y `files` cambian lo que dejó. */
function leftover({ notices = { 'aviso.js': '' }, says = { 'aviso.js': 'lo que no llegó' }, run: over = {}, files = {} } = {}) {
  const b = box(notices);
  registry(b);
  const lib = path.join(b.dir, 'tree', 'scripts', 'lib');
  fs.writeFileSync(path.join(lib, 'startup-audience.js'), `module.exports = { machineAudience: ({ sessionId }) => ({ machine: sessionId !== 'comun' }) };`);
  const dir = path.join(b.state, 'startup-notices', 'vieja-1-1');
  fs.mkdirSync(path.join(dir, 'done'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'));
  for (const [n, t] of Object.entries(says)) {
    fs.writeFileSync(path.join(dir, 'done', `${n}.json`), JSON.stringify({ code: 0, ms: 1 }));
    fs.writeFileSync(path.join(dir, 'out', `${n}.out`), `${t}\n`);
  }
  const body = { notices: Object.keys(says), payload: JSON.stringify({ session_id: 'vieja', cwd: b.dir }), tool: 'claude', started_at: new Date(Date.now() - 3600000).toISOString(), owner: goneProcess, machine: true, ...over };
  for (const [f, t] of Object.entries({ 'run.json': JSON.stringify(body), 'delivered.json': '[]', 'runner.done': 'x', ...files })) fs.writeFileSync(path.join(dir, f), t);
  return b;
}
const open = (b, sid, extra = {}) => run(b, { session_id: sid, hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir, ...extra });

test('T30 SesionDeUnSoloMensaje_LaSiguienteDiceLoQueNoLlego_UnaVezYConSuHora', async () => {
  // el aviso se dice una vez por día y lo anota al escribir: la segunda sesión, sola, ya no lo diría
  const b = box({ 'una-vez.js': `const f = require('path').join(process.env.HOME, 'dicho'); setTimeout(() => { if (!require('fs').existsSync(f)) { require('fs').writeFileSync(f, 'x'); console.log('UNA VEZ POR DÍA'); } }, 800);` });
  registry(b);
  fs.writeFileSync(path.join(b.dir, 'tree', 'scripts', 'lib', 'startup-audience.js'), 'module.exports = { machineAudience: () => ({ machine: true }) };');
  const uno = start(b, { env: { TYCON_NOTICES_WAIT_MS: '50' } });
  assert.ok(!uno.all.includes('UNA VEZ'), 'la primera no llegó a decirlo');
  const dir = path.join(b.state, 'startup-notices', runsLeft(b)[0]);
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'runner.done')); i++) await sleep(100);
  const dos = open(b, 's2');
  assert.match(dos.all, /De una sesión anterior que no llegó a decirlo \(medido el \d+\/\d+\/\d+, \d\d:\d\d\):\nUNA VEZ POR DÍA/);
  assert.deepStrictEqual(runsLeft(b), []);
  assert.ok(!open(b, 's3').all.includes('UNA VEZ'), 'una sola vez');
  assert.strictEqual(prompt(b).stdout, '', 'la primera, si vuelve, no lo repite');
});

test('T31 Rescate_SoloLaMismaCarpetaHerramientaYDestinatario', () => {
  const says = (b, sid, extra) => open(b, sid, extra).all.includes('lo que no llegó');
  const otra = leftover();
  assert.ok(!says(otra, 's2', { cwd: tmp('startup-notices-otra-') }), 'otra carpeta no lo recibe');
  assert.ok(says(otra, 's2'), 'la misma, sí');
  assert.ok(!says(leftover({ run: { tool: 'codex' } }), 's2'), 'lo de Codex no va a Claude');
  const deLaCoordinadora = leftover();
  assert.ok(!says(deLaCoordinadora, 'comun'), 'lo de la coordinadora no va a una sesión común');
  assert.ok(says(deLaCoordinadora, 's2'));
  assert.ok(!says(leftover({ run: { machine: null } }), 'comun'), 'sin saber para quién era, tampoco');
  assert.ok(says(leftover({ run: { machine: false } }), 'comun'), 'lo que era para todos, sí');
  // la sesión que lo juntó sigue abierta (el padre de esta prueba): lo dice ella con su próximo mensaje
  const abierta = leftover({ run: { owner: process.ppid } });
  registry(abierta, ['vieja']);
  assert.ok(!says(abierta, 's2'), 'su sesión sigue abierta');
});

test('T31b SesionAbierta_EnWindowsLoDiceElRegistroYSinSaberloNoSeToca', () => {
  // en Windows el gancho corre detrás de una consola que termina con él: el proceso que lo lanzó no dice nada
  const { stillOpen } = require(HOOK);
  const win = (tool, live) => stillOpen({ tool, owner: goneProcess }, 'vieja', { platform: 'win32', live: () => live });
  assert.strictEqual(win('claude', new Set(['vieja'])), true, 'está en el registro');
  assert.strictEqual(win('claude', new Set(['otra'])), false, 'ya no está');
  assert.strictEqual(win('claude', null), true, 'sin registro no se sabe');
  assert.strictEqual(win('codex', new Set()), true, 'Codex no se anota ahí');
  const mac = (owner, parent) => stillOpen({ tool: 'claude', owner }, 'vieja', { platform: 'darwin', parent });
  assert.strictEqual(mac(process.pid, 1), true);
  assert.strictEqual(mac(process.pid, process.pid), false, 'tras un /clear la sesión es otra en el mismo proceso');
  assert.strictEqual(mac(goneProcess, 1), false);
});

test('T32 Rescate_DosSesionesQueAbrenJuntas_LoDiceUnaSola', async () => {
  const b = leftover();
  const { spawn } = require('child_process');
  const one = (sid) => new Promise((resolve) => {
    const c = spawn(process.execPath, [b.hook], { windowsHide: true, env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home') }) });
    let o = '';
    c.stdout.on('data', (d) => { o += d; });
    c.on('close', () => resolve(o));
    c.stdin.end(JSON.stringify({ session_id: sid, hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir }));
  });
  const all = await Promise.all(['a', 'b', 'c', 'd'].map(one));
  assert.strictEqual(all.filter((o) => o.includes('lo que no llegó')).length, 1, all.join('|'));
});

// 🔴 Falla con: la carpeta tomada seguía diciendo que su dueño cerró, y otra sesión se la sacaba a la que la estaba leyendo
test('T32b Rescate_LoQueTomoUnaSesionAbierta_NoSeLoSacaOtra', () => {
  const taken = (pid, at = 1, live = []) => {
    const b = leftover();
    registry(b, live);
    const root = path.join(b.state, 'startup-notices');
    fs.renameSync(path.join(root, 'vieja-1-1'), path.join(root, `s1-${pid}-${at}-0-rescued`));
    return b;
  };
  const b = taken(process.ppid, 1, ['s1']);   // un proceso vivo que no es el que lanza el gancho; en Windows, el registro
  assert.ok(!open(b, 's2').all.includes('lo que no llegó'), 'la dice la que la tomó');
  assert.deepStrictEqual(runsLeft(b), [`s1-${process.ppid}-1-0-rescued`]);
  assert.match(open(taken(goneProcess), 's2').all, /lo que no llegó/, 'la que la tomó cerró sin decirla');
  assert.ok(!open(taken(process.pid, Date.now()), 's2').all.includes('lo que no llegó'), 'recién tomada, aunque sea del mismo proceso');
});

test('T33 Rescate_VenceALas24Horas_YLoQueYaDijoEstaSesionNoSeRepite', () => {
  const hace = (h) => ({ started_at: new Date(Date.now() - h * 3600000).toISOString() });
  assert.ok(open(leftover({ run: hace(23) }), 's2').all.includes('lo que no llegó'));
  assert.ok(!open(leftover({ run: hace(25) }), 's2').all.includes('lo que no llegó'), 'de hace más de un día no se dice');
  const b = leftover({ notices: { 'aviso.js': `console.log('igual');` }, says: { 'aviso.js': 'igual\nsólo de antes' } });
  const r = open(b, 's2').all;
  assert.strictEqual(r.match(/igual/g).length, 1, r);
  assert.match(r, /medido el .*\nsólo de antes/);
});

test('T34 Rescate_ArchivoRoto_LoDiceEnUnRenglonYElArranqueSigue', () => {
  for (const files of [{ 'run.json': '{"notices": ["av' }, { 'delivered.json': '["a' }, { 'run.json': 'null' }]) {
    const b = leftover({ notices: { 'sano.js': `console.log('SANO');` }, files });
    const r = open(b, 's2');
    assert.strictEqual(r.status, 0);
    assert.ok(r.all.includes('SANO'), r.stdout);
    assert.strictEqual((r.all.match(/avisos de arranque que no se leen \(archivo roto\)/g) || []).length, 1, r.stdout);
    assert.deepStrictEqual(runsLeft(b), [], 'se dice una vez');
  }
  // una sesión que no dice en qué carpeta abrió no da por rota (ni borra) la corrida sana de otra
  const c = leftover({ notices: { 'sano.js': `console.log('SANO');` } });
  assert.ok(!open(c, 's2', { cwd: undefined }).all.includes('archivo roto'));
  assert.match(open(c, 's3').all, /lo que no llegó/);
  // ni al revés: la corrida que no dice su carpeta queda como está
  const d = leftover({ run: { payload: JSON.stringify({ session_id: 'vieja' }) } });
  assert.ok(!open(d, 's2').all.includes('archivo roto'));
  assert.ok(runsLeft(d).includes('vieja-1-1'), 'no se borra');
  // con su sesión abierta no se toca ni la que tiene un archivo roto
  const e = leftover({ run: { owner: process.ppid }, files: { 'delivered.json': '["a' } });
  registry(e, ['vieja']);
  assert.ok(!open(e, 's2').all.includes('archivo roto'));
  assert.ok(runsLeft(e).includes('vieja-1-1'), 'es de una sesión abierta');
});

test('T34b EntradaConMarcaDeOrdenDeBytes_SeGuardaLimpia', () => {
  const b = box({ 'aviso.js': `setTimeout(() => console.log('TARDE'), 1500);` });
  spawnSync(process.execPath, [b.hook], {
    input: `\uFEFF${JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart', source: 'startup', cwd: b.dir })}`, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: Object.assign({}, process.env, { HOME: b.home, USERPROFILE: b.home, TYCON_HOME: path.join(b.dir, 'no-own-home'), TYCON_NOTICES_WAIT_MS: '50' }),
  });
  const saved = JSON.parse(fs.readFileSync(path.join(b.state, 'startup-notices', runsLeft(b)[0], 'run.json'), 'utf8'));
  assert.strictEqual(JSON.parse(saved.payload).cwd, b.dir, 'lo guardado se vuelve a leer');
});

test('T34c Rescate_LoQueElCorredorNoTermino_SeNombraUnaVez', () => {
  const b = leftover({ run: { notices: ['aviso.js', 'cortado.js'] } });
  const r = open(b, 's2').all;
  assert.match(r, /lo que no llegó/);
  assert.match(r, /de una sesión anterior que no terminaron: cortado; no sé qué iban a decir/);
  assert.deepStrictEqual(runsLeft(b), []);
});

test('T35 Rescate_LoQueNoEntra_SaleConElProximoMensajeYConSuHora', () => {
  const b = leftover({ says: { 'uno.js': 'UNO' + 'x'.repeat(5000), 'dos.js': 'DOS' + 'x'.repeat(5000) }, run: { notices: ['uno.js', 'dos.js', 'cortado.js'] } });
  const r = open(b, 's2');
  const p = run(b, { session_id: 's2', hook_event_name: 'UserPromptSubmit', prompt: 'hola' });
  for (const t of ['UNO', 'DOS']) assert.strictEqual([r, p].filter((o) => o.all.includes(t)).length, 1, `${t}, una vez`);
  assert.strictEqual([r, p].filter((o) => o.all.includes('cortado')).length, 1, 'lo que no terminó se nombra una vez');
  assert.match(r.all, /un aviso de arranque más sale con tu próximo mensaje/);
  for (const o of [r, p]) assert.match(o.all, /medido el/);
  assert.deepStrictEqual(runsLeft(b), []);
});

test('T36 ParteDeUnaLinea_SoloLasListasSeAcortan_LoRojoYLasInstruccionesSalenEnteras', () => {
  const list = (head, tail = '') => `${head}\n${Array.from({ length: 30 }, (_, i) => `   renglón ${i} de la lista larga`).join('\n')}${tail}`;
  const say = (text) => `if (require.main === module) console.log(${JSON.stringify(text)});`;
  // la instrucción de verdad del aviso de código deprecado, con un repo que declara ocho rutas
  const repo = tmp('startup-notices-deprecated-');
  spawnSync('git', ['init', '-q', repo], { windowsHide: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), `deprecated:\n  paths:\n${Array.from({ length: 8 }, (_, i) => `    - path: "src/viejo-${i}/**"\n      level: frozen\n      reason: "lo reemplaza el módulo nuevo número ${i}, que ya usan todas las pantallas"\n`).join('')}`);
  spawnSync('git', ['-C', repo, 'add', '-A'], { windowsHide: true });
  spawnSync('git', ['-C', repo, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'base'], { windowsHide: true });
  const rule = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'hooks', 'deprecated-session-notice.js')], {
    input: JSON.stringify({ session_id: 'x', cwd: repo }), encoding: 'utf8', windowsHide: true, cwd: repo, env: Object.assign({}, process.env, { HOME: tmp('startup-notices-home-'), CLAUDE_PROJECT_DIR: '' }) }).stdout.trim();
  assert.ok(rule.length > 600 && /Regla: no lo tomes de ejemplo/.test(rule), `la instrucción real, larga: ${rule}`);
  const notices = {
    'worktree-sweep.js': say(`${list('⚠️ hay cosas para mirar:', '\n   el final de la lista')}\n✅ todo al día\n${list('🔴 roto:', '\n   el final rojo')}\n${list('⚠️ otra sesión:', '\n   Decile a la persona que hay otra sesión')}`),
    'deprecated-session-notice.js': say(rule),
    'nuevo.js': say(list('⚠️ un aviso que nadie declaró como lista:', '\n✅ su renglón verde\n   el final del nuevo')),
    'filtra.js': `// usa startup-audience.js\n${say(list('⚠️ de la máquina:', '\n   el final de la máquina'))}`,
  };
  const withLib = () => { const b = box(notices); fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(b.dir, 'tree', 'scripts', 'lib'), { recursive: true }); return b; };
  const b = withLib();
  const r = start(b, { env: { CLAUDE_PROJECT_DIR: b.dir, TYCON_EVAL_SANDBOX: '' } }).all;
  assert.match(r, /⚠️ hay cosas para mirar: renglón 0 de la lista larga \(y 30 renglón\(es\) más\) · entero en (.+)/);
  assert.ok(!r.includes('el final de la lista'), r);
  const file = /entero en (.+)/.exec(r)[1];
  assert.ok(fs.readFileSync(file, 'utf8').includes('el final de la lista'), 'el archivo trae todo');
  assert.ok(!r.includes('todo al día'), 'lo verde de una lista no se dice');
  for (const t of ['el final rojo', 'Decile a la persona', 'el final de la máquina', rule, '✅ su renglón verde\n   el final del nuevo']) assert.ok(r.includes(t), `sale entero: ${t}\n${r}`);
  // en Codex el aviso no se filtra solo: lo acorta el gancho único. Apagado, sale todo como antes
  const c = withLib();
  const codex = start(c, { env: { CLAUDE_PROJECT_DIR: '' } }).all;
  assert.ok(!codex.includes('el final de la máquina'));
  assert.ok(codex.includes(rule), 'la instrucción, entera también en Codex');
  const off = withLib();
  const whole = start(off, { env: { CLAUDE_PROJECT_DIR: '', TYCON_STARTUP_FILTER: '0' } }).all;
  for (const t of ['el final de la lista', 'todo al día', 'el final de la máquina']) assert.ok(whole.includes(t), t);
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
