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

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'startup-notices.js');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Un árbol de juguete: el gancho, avisos de prueba y su lista de ganchos; una casa propia con la carpeta del estado. */
function box(notices, { list = true, hooksList = null } = {}) {
  const dir = tmp('startup-notices-');
  const hooks = path.join(dir, 'tree', 'scripts', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(path.join(dir, 'tree', 'scripts', 'setup'), { recursive: true });
  fs.copyFileSync(HOOK, path.join(hooks, 'startup-notices.js'));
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
    input: JSON.stringify(payload), encoding: 'utf8', windowsHide: true, timeout: 30000,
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
    'lento.js': `setTimeout(() => console.log('lento listo'), 1500);`,
  });
  const r = start(b, { env: { TYCON_NOTICES_WAIT_MS: '300' } });
  assert.ok(r.all.includes('rápido listo'), r.stdout);
  assert.ok(!r.all.includes('lento listo'), r.stdout);
  assert.match(r.all, /siguen corriendo de fondo.*lento/);
  // mientras corre: se dice una vez que sigue
  const p0 = prompt(b);
  assert.match(p0.all, /todavía corren de fondo: lento/);
  assert.strictEqual(prompt(b).stdout, '', 'que sigue corriendo se dice una sola vez');
  for (let i = 0; i < 60 && !fs.existsSync(path.join(b.state, 'startup-notices', runsLeft(b)[0] || 'x', 'done', 'lento.js.json')); i++) await sleep(100);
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

function apply(home, settings, dispatch) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'setup', 'apply-hooks.js'), '--skills', path.join(ROOT, 'skills'), '--settings', settings], {
    encoding: 'utf8', windowsHide: true, timeout: 120000,
    env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home, TYCON_STARTUP_DISPATCH: dispatch, TYCON_HOME: path.join(home, 'no-own-home') }),
  });
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(settings, 'utf8');
}
const ssScripts = (text) => JSON.parse(text).hooks.SessionStart.flatMap((g) => g.hooks.map((h) => path.basename(h.command.replace(/"/g, '').split(' ').pop())));

test('T9 Aplicador_ApagadoComoHoyPrendidoPrimeroYVolverEsIgual', () => {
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
  assert.strictEqual(apply(home, settings, '1'), on, 'prender dos veces deja lo mismo');
  assert.strictEqual(apply(home, settings, '0'), off1, 'apagar vuelve exactamente a como estaba');
  assert.ok(!fs.existsSync(listFile), 'apagada, la lista se borra');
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
