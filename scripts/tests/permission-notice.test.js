'use strict';
// permission-notice.test.js — una sesión frenada en un cuadro de permiso: lo que anota session-state.js, cómo se entera
// la coordinadora (`coordination.js owner-wait` y `capNotice`), la línea «Trabadas» de `status`, el lanzador de Windows
// de `open` y `close`, y lo que dice la guía.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'session-state.js');
const SS = require(HOOK);
const LIB = require(path.join(ROOT, 'scripts', 'lib', 'session-state.js'));
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const WN = require(path.join(ROOT, 'scripts', 'hooks', 'wait-notice.js'));
const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const DS = require(path.join(ROOT, 'scripts', 'lib', 'delegated-signing.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const NOW = Date.parse('2026-11-04T14:00:00.000Z');
const mins = (n) => NOW - n * 60000;
const COORD = 'coord-sid-1';
const OTRA = 'otra-sid-2';
// La coordinadora confirmada pide approvals.relay_session en el perfil del árbol del arnés, y el clon de trabajo no lo
// trae: en el proceso de la prueba se lee de una carpeta con ese perfil, y owner-wait corre desde una copia del arnés
// que lo tiene.
const CON_CLAVE = require('./lib/harness-copy.js').harnessCopy();
fs.writeFileSync(path.join(CON_CLAVE, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
const confirmadaSinClave = OA.coordinadoraConfirmada;
OA.coordinadoraConfirmada = (casa, o = {}) => confirmadaSinClave(casa, { arnes: CON_CLAVE, ...o });
const COORD_SCRIPT = path.join(CON_CLAVE, 'scripts', 'tools', 'coordination.js');

/** Una máquina de juguete: la carpeta de la persona, el estado y el perfil con el rol de coordinadora. */
// las carpetas de juguete se borran al terminar el archivo: no quedan en la carpeta temporal
const TOYS = [];
test.after(() => { for (const r of TOYS) fs.rmSync(r, { recursive: true, force: true }); });
function toy({ designated = COORD, confirmed = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-notice-'));
  TOYS.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  if (designated) {
    const d = { name: 'relay-designation', status: 'ok', ts: new Date(NOW).toISOString(), sesion: designated, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' };
    const lines = [JSON.stringify(d), ...(confirmed ? [JSON.stringify(DS.confirmationRecord(d, new Date(NOW).toISOString()))] : [])];
    fs.writeFileSync(path.join(state, 'gates.log'), `${lines.join('\n')}\n`);
  }
  // owner-wait también mira «Tu firma» de la oficina: acá, una lectura vacía, sin lanzar la oficina real
  const t = { root, home, state, arnes, opts: { home, arnes, env: {}, now: NOW, sessionId: COORD, ownerWaits: () => ({ esperas: [], problemas: [] }) } };
  claudeFile(t, COORD, 'Coordinadora', { status: 'busy', statusUpdatedAt: mins(0) });
  return t;
}
/** El archivo de sesión de Claude Code, vivo (el pid de este proceso) salvo `dead`. */
function claudeFile(t, sid, name, extra = {}) {
  fs.writeFileSync(path.join(t.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({
    pid: extra.dead ? 999999 : process.pid, sessionId: sid, name, nameSource: 'user', status: 'idle', statusUpdatedAt: mins(20), cwd: t.root, kind: 'bg', ...extra,
  }));
}
/** El archivo de estado de una sesión, con lo que se le pase. */
function stateFile(t, sid, patch) {
  LIB.update(t.state, sid, patch, { create: true, tool: 'claude', env: {} });
}
const readState = (t, sid) => LIB.read(t.state, sid).state;
const ev = (sid, extra) => ({ session_id: sid, hook_event_name: 'PermissionRequest', cwd: '/tmp', permission_mode: 'default', ...extra });
const frenada = (t, sid, tool = 'Write', detail = '/r/specs/x.md', minutesAgo = 3) => stateFile(t, sid, {
  waitingForOwner: true, waitingFor: 'un permiso', permission: { tool, detail, since: new Date(mins(minutesAgo)).toISOString() },
});

// ── Lo que se anota (AC 1 a 5) ─────────────────────────────────────────────────────────────────────────────────────

test('T1 PermissionRequest_Bash_AnotaComandoTapado @story-8.202 @ac-1', () => {
  const t = toy();
  const cmd = `curl -H token=abc123secreto https://x ${'a'.repeat(400)}`;
  SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: cmd } }), {}, t.home);
  const s = readState(t, OTRA);
  assert.strictEqual(s.waitingForOwner, true);
  assert.strictEqual(s.waitingFor, 'un permiso');
  assert.strictEqual(s.permission.tool, 'Bash');
  assert.ok(s.permission.detail.length <= 200, s.permission.detail.length);
  assert.doesNotMatch(s.permission.detail, /abc123secreto/);
  assert.match(s.permission.detail, /<tapado>/);
  // stable-data: el gancho anota la hora real del pedido; se compara contra ahora con un minuto de margen
  assert.ok(Math.abs(Date.parse(s.permission.since) - Date.now()) < 60000, 'since es de ahora');
});

test('T2 PermissionRequest_WriteReadWebFetchMcp_DetalleSegunHerramienta @story-8.202 @ac-1', () => {
  const cases = [
    ['Write', { file_path: '/r/a.md', content: 'x' }, '/r/a.md'],
    ['Read', { file_path: '/fuera/b.txt' }, '/fuera/b.txt'],
    ['NotebookEdit', { notebook_path: '/r/n.ipynb' }, '/r/n.ipynb'],
    ['Glob', { path: '/fuera', pattern: '*.js' }, '/fuera'],
    ['WebFetch', { url: 'https://acme.example/x' }, 'https://acme.example/x'],
    ['Grep', { pattern: 'foo.*bar' }, 'foo.*bar'],
    ['mcp__x__y', { secreto: 'no va' }, null],
  ];
  for (const [tool, input, want] of cases) {
    const p = SS.permissionOf({ tool_name: tool, tool_input: input }, NOW);
    assert.strictEqual(p.tool, tool);
    assert.strictEqual(p.detail, want, tool);
  }
  const multi = SS.permissionOf({ tool_name: 'Bash', tool_input: { command: 'echo a\necho b' } }, NOW);
  assert.strictEqual(multi.detail, 'echo a echo b', 'en una línea');
});

test('T3 PermissionRequest_SaleCeroSinImprimir @story-8.202 @ac-2', () => {
  const t = toy();
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(ev(OTRA, { tool_name: 'Write', tool_input: { file_path: '/r/a.md' } })),
    env: { ...process.env, HOME: t.home, USERPROFILE: t.home, TYCON_HOME: '' }, encoding: 'utf8',
  });
  const ms = Date.now() - t0;
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '', 'nada en la salida: el cuadro sigue como siempre');
  // El tope sigue a la máquina: 1 s más cinco arranques de node sin nada que correr, medidos ahora. En Windows, arrancar
  // node ya se lleva buena parte de un tope fijo.
  const bareStart = () => { const s = Date.now(); spawnSync(process.execPath, ['-e', '0'], { windowsHide: true }); return Date.now() - s; };
  const cap = 1000 + 5 * Math.min(bareStart(), bareStart());
  assert.ok(ms < cap, `el gancho tardó ${ms} ms (tope ${cap} ms)`);
  assert.strictEqual(readState(t, OTRA).permission.detail, '/r/a.md');
});

test('T4 PermissionRequest_Apagado_NoAnota @story-8.202 @ac-2', () => {
  const t = toy();
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(ev(OTRA, { tool_name: 'Write', tool_input: { file_path: '/r/a.md' } })),
    env: { ...process.env, HOME: t.home, USERPROFILE: t.home, TYCON_HOME: '', TYCON_SESSION_STATE: '0' }, encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(readState(t, OTRA), null);
});

test('T5 Notificacion_DespuesDelPedido_NoBorraElDetalle @story-8.202 @ac-3', () => {
  const t = toy();
  SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: 'rm -rf /r/tmp' } }), {}, t.home);
  SS.handle({ session_id: OTRA, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }, {}, t.home);
  const s = readState(t, OTRA);
  assert.strictEqual(s.permission.detail, 'rm -rf /r/tmp');
  assert.strictEqual(s.waitingForOwner, true);
});

test('T6 Notificacion_SoloElAviso_AnotaLaHerramientaSinDetalle @story-8.202 @ac-3', () => {
  const t = toy();
  SS.handle({ session_id: OTRA, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Skill' }, {}, t.home);
  const s = readState(t, OTRA);
  assert.strictEqual(s.permission.tool, 'Skill');
  assert.strictEqual(s.permission.detail, null);
  assert.ok(s.permission.since);
});

test('T7 SiguioOSeCerro_BorraElPermiso @story-8.202 @ac-4', () => {
  const t = toy();
  const pedir = () => SS.handle(ev(OTRA, { tool_name: 'Write', tool_input: { file_path: '/r/a.md' } }), {}, t.home);
  for (const fin of [
    { hook_event_name: 'PostToolUse', tool_name: 'Write' },
    { hook_event_name: 'UserPromptSubmit' },
    { hook_event_name: 'Stop' },
  ]) {
    pedir();
    SS.handle({ session_id: OTRA, ...fin }, {}, t.home);
    const s = readState(t, OTRA);
    assert.ok(!('permission' in s), fin.hook_event_name);
    assert.strictEqual(s.waitingForOwner, false, fin.hook_event_name);
  }
  pedir();
  SS.handle({ session_id: OTRA, hook_event_name: 'SessionEnd' }, {}, t.home);
  assert.strictEqual(readState(t, OTRA), null, 'SessionEnd borra el archivo');
  pedir();
  SS.handle({ session_id: OTRA, hook_event_name: 'PostToolUse', tool_name: 'Read' }, {}, t.home);
  const s = readState(t, OTRA);
  assert.strictEqual(s.permission.tool, 'Write', 'el final de otra herramienta no lo borra');
  assert.strictEqual(s.waitingForOwner, true, 'ni baja la espera');
});

// 🔴 Falla con: con un permiso abierto, nada anotaba que la sesión siguió con otra herramienta (el pedido cierra el
// tramo trabajado y `lastEventAt` queda vacío): un agente al que le negaron algo y siguió trabajando salía como trabado
// hasta el final del turno (fila 70, pase adversarial).
test('T7b PostToolUseDeOtraHerramienta_AnotaQueSeMovio_UnaVezPorMinuto', () => {
  const t = toy();
  const T0 = mins(30);
  SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: 'npm i' } }), {}, t.home, T0);
  const otra = (ms) => SS.handle({ session_id: OTRA, hook_event_name: 'PostToolUse', tool_name: 'Read' }, {}, t.home, ms);
  otra(T0 + 120000);
  const a = readState(t, OTRA);
  assert.strictEqual(a.permission.movedAt, new Date(T0 + 120000).toISOString());
  assert.strictEqual(a.permission.tool, 'Bash', 'el permiso sigue anotado');
  assert.strictEqual(a.waitingForOwner, true, 'y la espera también');
  assert.ok(!a.workingSince, 'no reabre el tramo trabajado');
  otra(T0 + 150000);
  assert.strictEqual(readState(t, OTRA).permission.movedAt, new Date(T0 + 120000).toISOString(), 'a los 30 s no vuelve a escribir');
  SS.handle({ session_id: OTRA, hook_event_name: 'PostToolUseFailure', tool_name: 'Grep' }, {}, t.home, T0 + 190000);
  assert.strictEqual(readState(t, OTRA).permission.movedAt, new Date(T0 + 190000).toISOString(), 'pasado el minuto, sí; también una que falló');
});

test('T8 EscuchasDelCuadro_ConElGancho_NoEsAjeno @story-8.202 @ac-5', () => {
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
  const hooks = (list.hooks || list).filter((h) => h.event === 'PermissionRequest' && /session-state\.js$/.test(h.spec));
  assert.strictEqual(hooks.length, 1, 'un renglón PermissionRequest de session-state.js');
  const m = hooks[0].matcher;
  assert.ok(m && m !== '*', 'nunca vacío ni *');
  assert.strictEqual(OA.alcanzaAlCuadro(m), false, 'no alcanza al cuadro de firmas');
  for (const tool of ['Bash', 'PowerShell', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'mcp__x__y']) {
    assert.ok(new RegExp(`^(?:${m})$`).test(tool), tool);
  }
  const t = toy();
  const settings = { hooks: { PermissionRequest: [{ matcher: m, hooks: [{ type: 'command', command: `node ${HOOK}` }] }] } };
  fs.writeFileSync(path.join(t.home, '.claude', 'settings.json'), JSON.stringify(settings));
  const r = OA.escuchasDelCuadro({ casa: t.home, cwd: t.root });
  assert.deepStrictEqual(r.ajenos, [], JSON.stringify(r));
  assert.ok(OA.PERMITIDOS.includes('session-state.js'), 'PERMITIDOS no cambia');
});

// ── El aviso a la coordinadora (AC 6 a 13) ─────────────────────────────────────────────────────────────────────────

/** Una vuelta de owner-wait, sin dormir: las líneas que lo harían terminar. */
const vuelta = (t, extra = {}) => C.ownerWaitOnce({ ...t.opts, ...extra });

test('T9 OwnerWait_SesionFrenada_TerminaConLaLinea @story-8.202 @ac-6', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt' });
  frenada(t, OTRA, 'Write', '/r/specs/x.md', 0);
  const r = vuelta(t);
  assert.strictEqual(r.lines.length, 1, JSON.stringify(r));
  assert.match(r.lines[0], /^hora-mensajes espera un permiso desde las \d\d:\d\d: Write \/r\/specs\/x\.md\. Para entrar: claude attach hora-mensajes$/);
});

// 🔴 Falla con: el aviso que dice «espera un permiso» de una marca que Claude Code no confirma (la sesión sin estado, o
// esperando otra cosa): un permiso que se resolvió por otro camino se anunciaba como abierto mientras la sesión seguía.
test('T9b OwnerWait_PermisoSinConfirmar_DiceQueNoEstaConfirmado', () => {
  // sin estado de Claude Code (el campo no está), y esperando otra cosa que un permiso
  for (const estado of [{ status: undefined, statusUpdatedAt: undefined }, { status: 'waiting', waitingFor: 'input' }]) {
    const t = toy();
    claudeFile(t, OTRA, 'hora-mensajes', estado);
    frenada(t, OTRA, 'Write', '/r/specs/x.md', 0);
    const r = vuelta(t);
    assert.strictEqual(r.lines.length, 1, JSON.stringify(r));
    assert.match(r.lines[0], /^hora-mensajes tiene un permiso anotado desde las \d\d:\d\d, sin confirmar que siga abierto: Write \/r\/specs\/x\.md\. Para entrar: claude attach hora-mensajes$/, JSON.stringify(estado));
    assert.doesNotMatch(r.lines[0], /espera un permiso/);
  }
});

// 🔴 Falla con: el permiso que pide un agente de una sesión de fondo no se anuncia. La sesión principal sigue «ocupada»
// (espera a su agente) y el aviso sólo miraba la que Claude Code da esperando: una noche entera trabada sin que nadie se
// enterara (fila 70, DemoTracking, 22/11).
test('T9c OwnerWait_PermisoDeUnAgente_LaSesionFiguraOcupada_LoAnuncia', () => {
  const t = toy();
  // ocupada desde antes del pedido, y nada pasó en la sesión desde entonces
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'busy', statusUpdatedAt: mins(30) });
  frenada(t, OTRA, 'Bash', 'cd /tmp/capt34 && python3 -', 20);
  const r = vuelta(t);
  assert.strictEqual(r.lines.length, 1, JSON.stringify(r));
  assert.match(r.lines[0], /^hora-mensajes espera un permiso desde las \d\d:\d\d que pidió un agente suyo \(la sesión figura ocupada y no se movió desde entonces\): Bash cd \/tmp\/capt34 && python3 -\. Para entrar: claude attach hora-mensajes$/);
  // si la sesión se movió hace poco con el permiso abierto (un «No» y el agente siguió con otra herramienta), no está trabada
  const t2 = toy();
  claudeFile(t2, OTRA, 'hora-mensajes', { status: 'busy', statusUpdatedAt: mins(30) });
  stateFile(t2, OTRA, { waitingForOwner: true, waitingFor: 'un permiso', permission: { tool: 'Bash', detail: 'npm i', since: new Date(mins(20)).toISOString(), via: 'request' } });
  SS.handle({ session_id: OTRA, hook_event_name: 'PostToolUse', tool_name: 'Read' }, {}, t2.home, mins(5));
  assert.deepStrictEqual(vuelta(t2).lines, [], 'se movió hace 5 minutos');
  // y si después se quedó quieta del todo, sale
  assert.strictEqual(vuelta(t2, { now: NOW + 7 * 60000 }).lines.length, 1, 'quieta 12 minutos desde que se movió por última vez');
  // un permiso de hace menos que el tope de un comando en primer plano puede ser uno aprobado que todavía corre
  const t4 = toy();
  claudeFile(t4, OTRA, 'hora-mensajes', { status: 'busy', statusUpdatedAt: mins(30) });
  frenada(t4, OTRA, 'Bash', 'npm test', 9);
  assert.deepStrictEqual(vuelta(t4).lines, [], 'pedido hace 9 minutos: puede estar corriendo');
  // ocupada desde después del pedido: la conversación principal lo resolvió y siguió
  const t3 = toy();
  claudeFile(t3, OTRA, 'hora-mensajes', { status: 'busy', statusUpdatedAt: mins(1) });
  frenada(t3, OTRA, 'Bash', 'npm i', 20);
  assert.deepStrictEqual(vuelta(t3).lines, [], 'ocupada desde después del pedido');
});

test('T10 OwnerWait_YaAnunciada_NoTerminaDeNuevo @story-8.202 @ac-6', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA);
  assert.strictEqual(vuelta(t).lines.length, 1);
  assert.deepStrictEqual(vuelta(t).lines, [], 'la misma espera no lo vuelve a terminar');
});

test('T11 OwnerWait_SesionSiguio_AvisaUnaVez @story-8.202 @ac-7', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  claudeFile(t, 'tercera-3', 'tercera', { status: 'waiting' });
  frenada(t, OTRA);
  frenada(t, 'tercera-3', 'Bash', 'npm i');
  assert.strictEqual(vuelta(t).lines.length, 2);
  stateFile(t, OTRA, { permission: null, waitingForOwner: false, waitingFor: null });
  claudeFile(t, 'tercera-3', 'tercera', { status: 'busy', statusUpdatedAt: mins(0) });   // una negación: sigue con permission
  const r = vuelta(t);
  assert.deepStrictEqual(r.lines.sort(), ['hora-mensajes siguió: el permiso ya no está abierto', 'tercera siguió: el permiso ya no está abierto']);
  assert.deepStrictEqual(vuelta(t).lines, [], 'una sola vez');
});

// 🔴 Falla con: owner-wait termina (y despierta a la coordinadora, que lo relanza) con una novedad que no pide nada, como
// «siguió», o se traga esa línea en vez de darla con la próxima que sí pide algo (fila 83 b)
test('T11b OwnerWait_SiguioNoDespierta_SaleConLaProxima — lo que no pide acción queda para la próxima novedad', async () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  claudeFile(t, 'tercera-3', 'tercera', { status: 'waiting' });
  frenada(t, OTRA);
  frenada(t, 'tercera-3', 'Bash', 'npm i');
  assert.strictEqual(vuelta(t).wake, true, 'dos trabadas nuevas: despierta');
  stateFile(t, OTRA, { permission: null, waitingForOwner: false, waitingFor: null });
  const quieta = vuelta(t);
  assert.deepStrictEqual(quieta.lines, ['hora-mensajes siguió: el permiso ya no está abierto']);
  assert.strictEqual(quieta.wake, false, '«siguió» no pide nada: no despierta');
  // la siguiente que sí pide algo sale con la que quedó guardada, aunque vengan en la misma vuelta o en otra
  claudeFile(t, 'tercera-3', 'tercera', { status: 'waiting', dead: true });
  const r = vuelta(t);
  assert.strictEqual(r.wake, true);
  assert.deepStrictEqual(r.lines, ['hora-mensajes siguió: el permiso ya no está abierto', 'tercera se cerró con un permiso abierto']);
  assert.deepStrictEqual(vuelta(t).lines, [], 'la guardada sale una sola vez');
  // el comando entero: con sólo «siguió» sigue esperando; con algo que pide acción termina y lo dice todo
  const t2 = toy();
  claudeFile(t2, OTRA, 'hora-mensajes', { status: 'waiting' });
  claudeFile(t2, 'tercera-3', 'tercera', { status: 'waiting' });
  frenada(t2, OTRA);
  frenada(t2, 'tercera-3', 'Bash', 'npm i');
  vuelta(t2);
  stateFile(t2, OTRA, { permission: null, waitingForOwner: false, waitingFor: null });
  claudeFile(t2, 'tercera-3', 'tercera', { status: 'waiting', dead: true });
  const fin = await C.ownerWait({ ...t2.opts, sessionId: COORD, env: { TYCON_OWNER_WAIT_POLL_MS: '1' } });
  assert.deepStrictEqual(fin.text.split('\n').sort(), ['hora-mensajes siguió: el permiso ya no está abierto', 'tercera se cerró con un permiso abierto']);
});

test('T12 OwnerWait_SesionMurio_LoDice @story-8.202 @ac-7', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA);
  vuelta(t);
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', dead: true });
  assert.deepStrictEqual(vuelta(t).lines, ['hora-mensajes se cerró con un permiso abierto']);
  fs.rmSync(LIB.pathOf(t.state, OTRA));
  assert.deepStrictEqual(vuelta(t).lines, [], 'una sola vez');
});

test('T13 OwnerWait_EsperaPrevia_TerminaEnseguida @story-8.202 @ac-8', async () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA);
  const r = await runOwnerWait(t, COORD, 10000);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /hora-mensajes espera un permiso/);
  assert.ok(r.ms < 8000, `tardó ${r.ms} ms`);
});

/** owner-wait como proceso, desde la sesión `sid`; lo corta a los `max` ms, o antes con `.cortar()` de la promesa. */
function runOwnerWait(t, sid, max, envExtra = {}) {
  let cortar;
  const fin = new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [COORD_SCRIPT, 'owner-wait'], {
      env: { ...process.env, HOME: t.home, USERPROFILE: t.home, TYCON_HOME: '', CLAUDE_CODE_SESSION_ID: sid, TYCON_GUIDES_DIR: t.arnes, TYCON_OWNER_WAIT_POLL_MS: '200', ...envExtra },
    });
    cortar = () => child.kill();
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const kill = setTimeout(() => child.kill(), max);
    child.on('close', (code) => { clearTimeout(kill); resolve({ code, out, err, ms: Date.now() - t0, killed: code === null }); });
  });
  return Object.assign(fin, { cortar });
}

test('T14 OwnerWait_CoordinadoraMuertaOOtra_SaleConElMotivo @story-8.202 @ac-9', async () => {
  // su sesión muere: termina sin novedades, pero con el motivo (owner-wait lo imprime: nunca termina mudo)
  // (dos lecturas que lo dicen, separadas por 30 s: una sola no alcanza, T-1745)
  const t = toy();
  claudeFile(t, COORD, 'Coordinadora', { dead: true });
  const reads = {};
  const muerta = 'esta sesión ya no es la coordinadora confirmada (no hay ninguna confirmada viva): dejo de esperar';
  assert.deepStrictEqual(vuelta(t, { reads, now: NOW }), { lines: [], unsure: true, why: muerta });
  assert.deepStrictEqual(vuelta(t, { reads, now: NOW + 30000 }), { lines: [], stop: true, why: muerta });
  // se designa otra: lo mismo, nombrando a la nueva
  const t2 = toy({ designated: 'otra-coord' });
  claudeFile(t2, 'otra-coord', 'Nueva', { status: 'busy' });
  claudeFile(t2, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t2, OTRA);
  const reads2 = {};
  vuelta(t2, { reads: reads2, now: NOW });
  assert.deepStrictEqual(vuelta(t2, { reads: reads2, now: NOW + 30000 }), { lines: [], stop: true, why: 'esta sesión ya no es la coordinadora confirmada (ahora es otra-coord): dejo de esperar' });
  // sin coordinadora confirmada, o desde otra sesión: sale 0 enseguida con la línea
  const t3 = toy({ confirmed: false });
  const r3 = await runOwnerWait(t3, COORD, 8000);
  assert.strictEqual(r3.code, 0);
  assert.match(r3.out, /no hay coordinadora confirmada en esta máquina: no espero nada/);
  const t4 = toy();
  const r4 = await runOwnerWait(t4, OTRA, 8000);
  assert.strictEqual(r4.code, 0);
  assert.match(r4.out, /no hay coordinadora confirmada en esta máquina: no espero nada/);
});

// 🔴 Falla con: owner-wait que deja de esperar por una sola lectura que no se pudo hacer. El archivo de la sesión de la
// coordinadora leído a medias (una carga alta, una sesión que se compacta) se tomaba como «no hay ninguna confirmada
// viva», y las firmas y los permisos dejaban de avisarse aunque nadie la había retirado (T-1745).
test('T14b OwnerWait_LecturaFallida_NoEsRetiro_SigueEsperando @story-10.34', () => {
  const t = toy();
  const archivo = path.join(t.home, '.claude', 'sessions', `${COORD}.json`);
  claudeFile(t, COORD, 'Coordinadora');
  assert.deepStrictEqual(C.coordinatorReading(t.home), { sid: COORD });
  // a medias: no se sabe, y no es «no hay ninguna»
  const entero = fs.readFileSync(archivo, 'utf8');
  fs.writeFileSync(archivo, entero.slice(0, 20));
  const r = C.coordinatorReading(t.home);
  assert.strictEqual(r.sid, null);
  assert.match(r.unknown, /no pude leer las sesiones de Claude Code/);
  const reads = {};
  for (const seg of [0, 30, 60, 300]) {
    const v = vuelta(t, { reads, now: NOW + seg * 1000 });
    assert.strictEqual(v.stop, undefined, `a los ${seg} s sigue esperando`);
    assert.strictEqual(v.unsure, true);
  }
  // vuelve a leerse entera: sigue siendo la coordinadora, y la seguidilla de dudas se borra
  fs.writeFileSync(archivo, entero);
  assert.strictEqual(vuelta(t, { reads, now: NOW + 310000 }).unsure, undefined);
  assert.deepStrictEqual(reads, {});
  // una lectura que dice que no, después otra que no se pudo hacer y otra que dice que no: no son dos seguidas
  claudeFile(t, COORD, 'Coordinadora', { dead: true });
  assert.strictEqual(vuelta(t, { reads, now: NOW + 400000 }).unsure, true);
  fs.writeFileSync(archivo, entero.slice(0, 20));
  assert.strictEqual(vuelta(t, { reads, now: NOW + 420000 }).unsure, true);
  claudeFile(t, COORD, 'Coordinadora', { dead: true });
  assert.strictEqual(vuelta(t, { reads, now: NOW + 440000 }).unsure, true, 'la seguidilla volvió a empezar');
  assert.strictEqual(vuelta(t, { reads, now: NOW + 470000 }).stop, true);
  // sin poder leerla durante 10 minutos seguidos, deja de esperar y dice por qué
  fs.writeFileSync(archivo, entero.slice(0, 20));
  const reads2 = {};
  vuelta(t, { reads: reads2, now: NOW });
  const fin = vuelta(t, { reads: reads2, now: NOW + 10 * 60000 });
  assert.strictEqual(fin.stop, true);
  assert.match(fin.why, /no pude saber si esta sesión sigue siendo la coordinadora en 10 minutos/);
  // lecturas que se alternan entre «no» y «no se pudo», cada 20 s: ningún plazo de los dos vencía y no terminaba nunca;
  // el reloj desde la última que dijo que sí la termina a los 10 minutos
  const reads3 = {};
  let ultima = null;
  for (let seg = 0; seg <= 600; seg += 20) {
    if ((seg / 20) % 2) fs.writeFileSync(archivo, entero.slice(0, 20));
    else claudeFile(t, COORD, 'Coordinadora', { dead: true });
    ultima = vuelta(t, { reads: reads3, now: NOW + seg * 1000 });
    if (ultima.stop) break;
  }
  assert.strictEqual(ultima.stop, true, 'termina aunque las lecturas se alternen');
});

// 🔴 Falla con: un archivo ajeno de la carpeta de sesiones, leído entero pero sin sesión, que demoraba el retiro 10
// minutos: no puede ser el de la coordinadora a medio escribir (T-1745, revisión de Fable).
test('T14c OwnerWait_ArchivoAjenoSinSesion_NoEsDuda @story-10.34', () => {
  const t = toy();
  claudeFile(t, COORD, 'Coordinadora', { dead: true });
  fs.writeFileSync(path.join(t.home, '.claude', 'sessions', 'otro.json'), JSON.stringify({ pid: process.pid }));
  assert.deepStrictEqual(C.coordinatorReading(t.home), { sid: null });
  fs.unlinkSync(path.join(t.home, '.claude', 'sessions', `${COORD}.json`));
  assert.deepStrictEqual(C.coordinatorReading(t.home), { sid: null }, 'sin su archivo y con uno ajeno sin sesión: no hay');
});

test('T15 OwnerWait_Segundo_SaleCeroYLoDice @story-8.202 @ac-9', async () => {
  const t = toy();
  const first = runOwnerWait(t, COORD, 60000);
  // el segundo arranca cuando el primero ya dejó su número: con un reloj fijo, en una máquina lenta arrancaban a la vez
  const pid = path.join(t.state, 'coordination', 'owner-wait.pid');
  for (let i = 0; i < 300 && !fs.existsSync(pid); i += 1) await new Promise((r) => setTimeout(r, 100));
  const second = await runOwnerWait(t, COORD, 30000);
  assert.strictEqual(second.code, 0, second.err);
  assert.match(second.out, /ya hay uno/);
  first.cortar();
  const f = await first;
  assert.ok(f.killed, 'el primero seguía esperando');
});

test('T16 CapNotice_SinOwnerWait_DaElComando @story-8.202 @ac-10', () => {
  const t = toy();
  const n = C.capNotice(t.opts) || '';
  assert.match(n, /coordination\.js"? owner-wait/);
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'coordination', 'owner-wait.pid'), String(process.pid));
  assert.doesNotMatch(C.capNotice(t.opts) || '', /owner-wait/);
});

test('T17 CapNotice_Trabada2Min_LaLinea @story-8.202 @ac-11', () => {
  const vivo = (t) => { fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true }); fs.writeFileSync(path.join(t.state, 'coordination', 'owner-wait.pid'), String(process.pid)); };
  const t = toy();
  vivo(t);
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA, 'Write', '/r/x.md', 2);
  assert.match(C.capNotice(t.opts) || '', /hora-mensajes espera un permiso desde las \d\d:\d\d: Write \/r\/x\.md/);
  const t1 = toy();
  vivo(t1);
  claudeFile(t1, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t1, OTRA, 'Write', '/r/x.md', 1);
  assert.doesNotMatch(C.capNotice(t1.opts) || '', /espera un permiso/, 'debajo de los 2 minutos');
  const t2 = toy();
  vivo(t2);
  claudeFile(t2, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t2, OTRA, 'Write', '/r/x.md', 5);
  vuelta(t2);
  assert.doesNotMatch(C.capNotice(t2.opts) || '', /espera un permiso/, 'ya anunciada');
  const t3 = toy();
  vivo(t3);
  claudeFile(t3, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t3, OTRA, 'Write', '/r/x.md', 5);
  assert.strictEqual(C.capNotice({ ...t3.opts, sessionId: OTRA }), null, 'en otra sesión, nada');
});

test('T18 SinCanalNiPipeline_ElAvisoIgual @story-8.202 @ac-12', () => {
  const t = toy();
  fs.writeFileSync(path.join(t.home, '.claude', 'tycon.json'), JSON.stringify({ integrations: { notify: { channels: [] } } }));
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  SS.handle(ev(OTRA, { tool_name: 'Write', tool_input: { file_path: '/r/a.md' } }), {}, t.home);
  assert.strictEqual(fs.readdirSync(path.join(t.state, 'active')).length, 0, 'sin marcador de pipeline');
  assert.match(vuelta(t).lines.join('\n'), /hora-mensajes espera un permiso/);
  const t2 = toy();
  fs.mkdirSync(path.join(t2.state, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(t2.state, 'coordination', 'owner-wait.pid'), String(process.pid));
  claudeFile(t2, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t2, OTRA, 'Write', '/r/a.md', 3);
  assert.match(C.capNotice(t2.opts) || '', /hora-mensajes espera un permiso/);
});

test('T19 WaitNotice_ConCoordinadora_SinLineaDePermiso @story-8.202 @ac-13', () => {
  const espera = (t) => {
    const dir = path.join(t.state, 'wait-notice', 'waits');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${OTRA}.json`), JSON.stringify({
      session: OTRA, story: '9.9', step: 'implement', kind: 'permission', waiting: 'permiso para Bash', openedAt: new Date(mins(6)).toISOString(),
      coordinatorSid: COORD, waitingName: 'hora-mensajes', ownerAt: new Date(mins(-24)).toISOString(),
    }));
  };
  const t = toy();
  espera(t);
  assert.deepStrictEqual(WN.coordinatorLines({ home: t.home, coordinatorSid: COORD }), [], 'con coordinadora confirmada, no la da');
  const t2 = toy({ confirmed: false });
  espera(t2);
  assert.strictEqual(WN.coordinatorLines({ home: t2.home, coordinatorSid: COORD }).length, 1, 'sin confirmar, como hoy');
});

// ── Lo que dice status (AC 14, 15) ─────────────────────────────────────────────────────────────────────────────────

test('T20 Status_RecienAbiertaYFrenada_SaleTrabada @story-8.202 @ac-14', () => {
  const t = toy();
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'coordination', 'opened.json'), JSON.stringify([{ name: 'recien', at: mins(2), cwd: t.root }]));
  claudeFile(t, 'recien-4', 'recien', { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: mins(2) });
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA, 'Write', '/r/specs/x.md', 3);
  claudeFile(t, 'negada-5', 'negada', { status: 'busy', statusUpdatedAt: mins(0) });
  frenada(t, 'negada-5', 'Bash', 'ls');
  claudeFile(t, 'quieta-7', 'quieta', { status: 'idle' });   // negada con Esc: sin Stop ni PostToolUse, queda quieta
  frenada(t, 'quieta-7', 'Bash', 'ls');
  claudeFile(t, 'muerta-6', 'muerta', { dead: true });
  frenada(t, 'muerta-6', 'Bash', 'ls');
  const s = C.status(t.opts);
  assert.deepStrictEqual(s.stalled.map((x) => x.session).sort(), ['hora-mensajes', 'recien']);
  assert.ok(!s.working.some((w) => w.session === 'recien'), 'no cuenta como trabajando para el tope');
  const text = C.statusText(s);
  assert.match(text, /Trabadas: .*hora-mensajes: esperando un permiso \(Write \/r\/specs\/x\.md\), hace 3 min/);
  assert.doesNotMatch(text, /recien.*todavía arrancando/);
});

test('T21 Status_Json_TraeStalled @story-8.202 @ac-15', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA, 'Write', '/r/x.md', 3);
  const s = C.status(t.opts);
  assert.deepStrictEqual(Object.keys(JSON.parse(JSON.stringify(s)).stalled[0]).sort(), ['detail', 'session', 'sid', 'since', 'tool']);
  assert.strictEqual(s.stalled[0].sid, OTRA);
  assert.strictEqual(s.stalled[0].tool, 'Write');
});

// ── Windows (AC 16 a 19) ───────────────────────────────────────────────────────────────────────────────────────────

const NPM_CMD_NODE = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
const NPM_CMD_EXE = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';

/** Un Windows de mentira: los archivos que hay, el PATH y quién lee qué. */
function win(files, { path: p = 'C:\\npm;C:\\Windows' } = {}) {
  const norm = (f) => f.toLowerCase();
  const set = new Map(Object.entries(files).map(([k, v]) => [norm(k), v]));
  return {
    platform: 'win32', env: { PATH: p, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
    exists: (f) => set.has(norm(f)),
    read: (f) => { if (!set.has(norm(f)) || set.get(norm(f)) === null) throw new Error('EACCES'); return set.get(norm(f)); },
    exec: () => { throw new Error('where no se corre'); },
    nodePath: 'C:\\node\\node.exe',
    // los archivos de este Windows no están en el disco: no se prueba si arrancan, salvo que el caso traiga su prueba
    probe: null,
  };
}

test('T22 Open_Windows_CmdDeNpm_LanzaElPrograma @story-8.202 @ac-16 @ac-17', () => {
  const viaNode = C.claudeLauncher(win({ 'C:\\npm\\claude.cmd': NPM_CMD_NODE }));
  assert.deepStrictEqual(viaNode, { bin: 'C:\\node\\node.exe', prefix: ['C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js'] });
  const viaNodeLocal = C.claudeLauncher(win({ 'C:\\npm\\claude.cmd': NPM_CMD_NODE, 'C:\\npm\\node.exe': '' }));
  assert.deepStrictEqual(viaNodeLocal, { bin: 'C:\\npm\\node.exe', prefix: ['C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js'] });
  const viaExe = C.claudeLauncher(win({ 'C:\\npm\\claude.cmd': NPM_CMD_EXE }));
  assert.deepStrictEqual(viaExe, { bin: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', prefix: [] });
  const exe = C.claudeLauncher(win({ 'C:\\Users\\a\\.local\\bin\\claude.exe': '' }, { path: 'C:\\Users\\a\\.local\\bin' }));
  assert.deepStrictEqual(exe, { bin: 'C:\\Users\\a\\.local\\bin\\claude.exe', prefix: [] });
  assert.deepStrictEqual(C.claudeLauncher({ platform: 'darwin' }), { bin: 'claude', prefix: [] }, 'en Mac, como hoy');
  // open y close lanzan con lo que resolvió, y los argumentos de Mac van detrás del programa
  assert.deepStrictEqual(C.resolveLauncher({ windows: win({ 'C:\\npm\\claude.cmd': NPM_CMD_NODE }) }), viaNode);
  assert.deepStrictEqual(C.resolveLauncher({ launcher: { bin: 'x', prefix: [] }, windows: win({}) }), { bin: 'x', prefix: [] }, 'el inyectado gana');
  assert.deepStrictEqual(C.launchArgv(viaNode, ['--bg', '-n', 'prueba']), ['C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js', '--bg', '-n', 'prueba']);
  const src = fs.readFileSync(COORD_SCRIPT, 'utf8');
  // open, los verbos de close/stop/relaunch y la retomada con otro modo de relaunch (T-719)
  assert.strictEqual((src.match(/resolveLauncher\(opts\b/g) || []).length, 3, 'open, close y relaunch usan el mismo lanzador');
  assert.doesNotMatch(src, /opts\.launcher \|\| \{ bin: 'claude'/, 'ninguno lanza «claude» a secas');
});

test('T23 Open_Windows_CmdIlegibleONinguno_ElMensajeJusto @story-8.202 @ac-18 @ac-19', () => {
  const raro = C.claudeLauncher(win({ 'C:\\npm\\claude.cmd': '@echo hola\r\n' }));
  assert.match(raro.error, /^encontré C:\\npm\\claude\.cmd pero no pude leer a qué programa apunta: no abrí la sesión\.$/);
  const ilegible = C.claudeLauncher(win({ 'C:\\npm\\claude.cmd': null }));
  assert.match(ilegible.error, /encontré C:\\npm\\claude\.cmd pero no pude leer a qué programa apunta/);
  const ninguno = C.claudeLauncher(win({}));
  assert.match(ninguno.error, /Claude Code no está instalado en esta máquina/);
  // un claude.cmd en la carpeta de la sesión, fuera del PATH: no se usa y no se corre where
  const plantado = C.claudeLauncher({ ...win({ 'C:\\sesion\\claude.cmd': NPM_CMD_NODE }), cwd: 'C:\\sesion' });
  assert.match(plantado.error, /Claude Code no está instalado/);
});

test('Open_Windows_ClaudeFueraDelPath_LoBuscaDondeLoDejaNpmYElInstalador @fix-windows-2', () => {
  // la extensión de VS Code lanza la sesión sin la carpeta de npm en el PATH: el claude.cmd está, pero no en el PATH
  const fuera = (files, extra = {}) => { const w = win(files, { path: 'C:\\Windows' }); return { ...w, env: { ...w.env, APPDATA: 'C:\\Users\\a\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\a', ...extra } }; };
  const npm = 'C:\\Users\\a\\AppData\\Roaming\\npm';
  assert.deepStrictEqual(C.claudeLauncher(fuera({ [`${npm}\\claude.cmd`]: NPM_CMD_NODE })),
    { bin: 'C:\\node\\node.exe', prefix: [`${npm}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`] });
  // el del instalador nativo
  assert.deepStrictEqual(C.claudeLauncher(fuera({ 'C:\\Users\\a\\.local\\bin\\claude.exe': '' })), { bin: 'C:\\Users\\a\\.local\\bin\\claude.exe', prefix: [] });
  // el del PATH gana
  const enPath = { ...fuera({ [`${npm}\\claude.cmd`]: NPM_CMD_NODE, 'C:\\Windows\\claude.exe': '' }) };
  assert.deepStrictEqual(C.claudeLauncher(enPath), { bin: 'C:\\Windows\\claude.exe', prefix: [] });
  // sin nada en ninguno: dice dónde buscó
  const nada = C.claudeLauncher(fuera({}));
  assert.match(nada.error, /no encontré claude en el PATH, en C:\\Users\\a\\AppData\\Roaming\\npm ni en C:\\Users\\a\\\.local\\bin/);
  // un «;» en la variable no parte la carpeta: lo de después sería relativo, la carpeta de la sesión (pase adversarial)
  for (const raro of ['C:\\a;rel', 'C:\\a;b']) {
    const r = C.claudeLauncher(fuera({ 'rel\\npm\\claude.exe': '', 'b\\npm\\claude.com': '', 'b\\.local\\bin\\claude.exe': '' }, { APPDATA: raro, USERPROFILE: raro }));
    assert.match(r.error || '', /Claude Code no está instalado/, `${raro}: ${JSON.stringify(r)}`);
  }
  // una variable relativa no se usa: sería la carpeta de la sesión
  const relativa = C.claudeLauncher({ ...fuera({ 'npm\\claude.cmd': NPM_CMD_NODE }, { APPDATA: '.', USERPROFILE: '' }), cwd: 'C:\\sesion' });
  assert.match(relativa.error, /Claude Code no está instalado/);
});

// El caso: en la carpeta de programas quedó un claude.exe que no sirve (sin su programa, o una copia vieja), primero en
// el PATH, y el que anda está en la carpeta del usuario. El archivo está: recién al lanzarlo se ve.
const ROTO = 'C:\\Program Files\\ClaudeCode\\claude.exe';
const SANO = 'C:\\Users\\a\\.local\\bin\\claude.exe';
const NPM_DIR = 'C:\\Users\\a\\AppData\\Roaming\\npm';
const DOS_EN_PATH = 'C:\\Program Files\\ClaudeCode;C:\\Users\\a\\.local\\bin';
const maquina = (files, p, probe) => { const w = win(files, { path: p }); return { ...w, env: { ...w.env, APPDATA: 'C:\\Users\\a\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\a' }, probe }; };
// la prueba de arranque de mentira: cada programa contesta lo que diga `dice` (por omisión, la versión 2.1.0), y anota
// a quién le preguntaron
const arranque = (dice = {}) => { const f = (l) => { f.vistos.push(l.bin); return dice[l.bin] || { ok: true, version: '2.1.0' }; }; f.vistos = []; return f; };
const roto = (why) => ({ ok: false, why });
const noSe = (why) => ({ ok: false, unsure: true, why });

test('Open_Windows_ElPrimerClaudeNoArranca_UsaElQueAnda_YSiNingunoSirveLoDice @T-628', () => {
  // los dos en el PATH, el roto primero
  let probe = arranque({ [ROTO]: roto('no se pudo lanzar (ENOENT)') });
  const r = C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, probe));
  assert.deepStrictEqual(r, { bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'no arranca: no se pudo lanzar (ENOENT)' }] });
  assert.deepStrictEqual(probe.vistos, [ROTO, SANO], 'prueba en el orden del PATH');
  assert.strictEqual(C.skippedNote(r), ` con ${SANO}; salteé ${ROTO} (no arranca: no se pudo lanzar (ENOENT)): conviene actualizar o reinstalar el que no sirve, o sacarlo del PATH`);
  assert.strictEqual(C.skippedNote({ bin: SANO, prefix: [] }), '', 'sin nada salteado no dice nada');
  // el que anda no está en el PATH: lo encuentra donde lo deja el instalador
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, 'C:\\Program Files\\ClaudeCode;C:\\Windows', arranque({ [ROTO]: roto('salió con código 1') }))),
    { bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'no arranca: salió con código 1' }] });
  // el primero anda y es el más nuevo: como siempre, sin nada de más
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({}))), { bin: ROTO, prefix: [] });
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [SANO]: roto('x') }))), { bin: ROTO, prefix: [] }, 'uno roto detrás del elegido no se nombra');
  // el de npm se prueba con el programa al que apunta su .cmd
  probe = arranque({ [ROTO]: roto('x') });
  const cli = `${NPM_DIR}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;
  const viaNpm = C.claudeLauncher(maquina({ [ROTO]: '', [`${NPM_DIR}\\claude.cmd`]: NPM_CMD_NODE }, 'C:\\Program Files\\ClaudeCode', probe));
  assert.deepStrictEqual([viaNpm.bin, viaNpm.prefix, viaNpm.where], ['C:\\node\\node.exe', [cli], `${NPM_DIR}\\claude.cmd`]);
  assert.match(C.skippedNote(viaNpm), /^ con C:\\Users\\a\\AppData\\Roaming\\npm\\claude\.cmd; salteé /, 'el aviso nombra el claude elegido, no el node que lo corre');
  // un .cmd que no se deja leer no corta la búsqueda: sigue con el que anda, y lo dice
  assert.deepStrictEqual(C.claudeLauncher(maquina({ 'C:\\npm\\claude.cmd': '@echo hola\r\n', [SANO]: '' }, 'C:\\npm', arranque({}))),
    { bin: SANO, prefix: [], where: SANO, skipped: [{ where: 'C:\\npm\\claude.cmd', why: 'no pude leer a qué programa apunta' }] });
  assert.match(C.skippedNote({ bin: SANO, prefix: [], where: SANO, skipped: [{ where: 'C:\\npm\\claude.cmd', why: 'no pude leer a qué programa apunta' }] }), /: conviene actualizar o reinstalar el que no sirve, o sacarlo del PATH$/);
  // la misma carpeta dos veces en el PATH se prueba una vez
  probe = arranque({ [ROTO]: roto('x') });
  C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, `C:\\Program Files\\ClaudeCode;c:\\program files\\claudecode;${SANO.slice(0, -11)}`, probe));
  assert.deepStrictEqual(probe.vistos, [ROTO, SANO]);
  // todos rotos: dice cuáles encontró y qué pasó con cada uno
  const ninguno = C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: roto('no se pudo lanzar (ENOENT)'), [SANO]: roto('salió con código 1') })), 'no la cerré');
  assert.strictEqual(ninguno.error, `ninguno de los 2 Claude Code de esta máquina sirve (${ROTO}: no arranca: no se pudo lanzar (ENOENT); ${SANO}: no arranca: salió con código 1): no la cerré. Reinstalá Claude Code.`);
  // open y close reciben lo mismo por resolveLauncher
  assert.strictEqual(C.resolveLauncher({ windows: maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: roto('x') })) }).bin, SANO);
});

test('Open_Windows_UnaCopiaViejaPrimeroEnElPath_GanaLaVersionMasNueva @T-628', () => {
  // la copia de la carpeta de programas no se actualiza sola: contesta su versión, pero no conoce las opciones de hoy
  const viejo = { ok: true, version: '1.0.128' };
  const r = C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: viejo, [SANO]: { ok: true, version: '2.1.330' } })));
  assert.deepStrictEqual(r, { bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'es más viejo: 1.0.128 contra 2.1.330' }] });
  // se compara por número, no por letras: 2.1.9 es más viejo que 2.1.10
  assert.strictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: { ok: true, version: '2.1.9' }, [SANO]: { ok: true, version: '2.1.10' } }))).bin, SANO);
  // el más nuevo ya está primero, o los dos son iguales: el del PATH, sin avisos
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: { ok: true, version: '2.2.0' }, [SANO]: viejo }))), { bin: ROTO, prefix: [] });
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({}))), { bin: ROTO, prefix: [] });
  // una prueba de arranque que no dice la versión: el orden del PATH
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, () => ({ ok: true }))), { bin: ROTO, prefix: [] });
});

test('Open_Windows_UnClaudeLentoNoSeDaPorRoto_YUnoSoloNoSePrueba @T-628', () => {
  // uno solo: no hay qué elegir, no se prueba (una máquina cargada puede tardar más que el tope)
  let probe = arranque({ [SANO]: roto('x') });
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [SANO]: '' }, 'C:\\Windows', probe)), { bin: SANO, prefix: [] });
  assert.deepStrictEqual(probe.vistos, [], 'con uno solo no se lanza nada de más');
  // el primero no contestó a tiempo y el segundo sí: va el segundo, y lo dice
  const lento = noSe('no contestó la versión en 15 segundos');
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: lento }))),
    { bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'no contestó la versión en 15 segundos' }] });
  assert.strictEqual(C.skippedNote({ bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'no contestó la versión en 15 segundos' }] }), ` con ${SANO}; salteé ${ROTO} (no contestó la versión en 15 segundos)`,
    'de uno que sólo no contestó no se dice que hay que reinstalarlo');
  // al que no contestó se le pregunta una vez más: el nuevo, primero en el PATH, tardó la primera vez (disco frío) y
  // una copia vieja contestó enseguida. Sin el segundo intento ganaría la vieja, que no abre sesiones
  const veces = {};
  const frio = (l) => { veces[l.bin] = (veces[l.bin] || 0) + 1; if (l.bin === SANO) return veces[l.bin] === 1 ? lento : { ok: true, version: '2.1.330' }; return { ok: true, version: '1.0.128' }; };
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, `${SANO.slice(0, -11)};C:\\Program Files\\ClaudeCode`, frio)), { bin: SANO, prefix: [] });
  assert.deepStrictEqual(veces, { [SANO]: 2, [ROTO]: 1 }, 'sólo se repite la pregunta al que no contestó');
  // ninguno contestó a tiempo: el primero, como antes de probar, y con la duda dicha
  const dudoso = C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: lento, [SANO]: lento })));
  assert.deepStrictEqual(dudoso, { bin: ROTO, prefix: [], where: ROTO, skipped: [], doubt: 'no contestó la versión en 15 segundos' });
  assert.strictEqual(C.skippedNote(dudoso), ` con ${ROTO} (no contestó la versión en 15 segundos: lo usé igual)`);
  // uno roto y después uno del que no se sabe: va el segundo, con la duda y con el roto nombrado
  const trasRoto = C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, arranque({ [ROTO]: roto('salió con código 1'), [SANO]: lento })));
  assert.deepStrictEqual(trasRoto, { bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'no arranca: salió con código 1' }], doubt: 'no contestó la versión en 15 segundos' });
  // una prueba de arranque que revienta es «no sé», no «roto»
  probe = (l) => { if (l.bin === ROTO) throw new Error('EPERM'); return { ok: true, version: '2.1.0' }; };
  assert.deepStrictEqual(C.claudeLauncher(maquina({ [ROTO]: '', [SANO]: '' }, DOS_EN_PATH, probe)).skipped, [{ where: ROTO, why: 'no lo pude probar (EPERM)' }]);
});

test('Open_Windows_UnaCarpetaRelativaDelPathNoSeMira @T-628', () => {
  // «.» o una carpeta relativa en el PATH es la carpeta de la sesión: un claude.exe plantado ahí no se lanza
  const plantado = { 'claude.exe': '', 'rel\\claude.exe': '', '.\\claude.exe': '' };
  assert.match(C.claudeLauncher(win(plantado, { path: '.;rel;C:\\Windows' })).error, /Claude Code no está instalado/);
  const probe = arranque({});
  assert.deepStrictEqual(C.claudeLauncher({ ...win({ ...plantado, [SANO]: '' }, { path: `.;rel;${SANO.slice(0, -11)}` }), probe }), { bin: SANO, prefix: [] });
  assert.deepStrictEqual(probe.vistos, [], 'queda uno solo: ni se prueba');
  // dos barras solas no son una carpeta de red: serían la raíz de la unidad actual
  assert.match(C.claudeLauncher(win({ '\\claude.exe': '' }, { path: '//;\\\\' })).error, /Claude Code no está instalado/);
  // una carpeta de red sí, con cualquiera de las dos barras
  assert.deepStrictEqual(C.claudeLauncher(win({ '\\\\servidor\\bin\\claude.exe': '' }, { path: '\\\\servidor\\bin' })), { bin: '\\\\servidor\\bin\\claude.exe', prefix: [] });
  assert.strictEqual(C.claudeLauncher(win({ '\\\\servidor\\bin\\claude.exe': '' }, { path: '//servidor/bin' })).bin, '\\\\servidor\\bin\\claude.exe');
});

// La prueba de arranque de verdad, contra un claude roto simulado: programas de mkdtemp que contestan como uno sano, como
// uno al que le falta el programa, como uno que no contesta y como otro programa con el mismo nombre.
test('LauncherStarts_CorreElProgramaYDiceSiArranca @T-628', () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-roto-'));
  try {
    const programa = (nombre, cuerpo) => { const f = path.join(T, `${nombre}.js`); fs.writeFileSync(f, cuerpo); return { bin: process.execPath, prefix: [f] }; };
    const sano = programa('sano', 'if (process.argv[2] !== "--version") process.exit(9);\nprocess.stdout.write("2.1.0 (Claude Code)\\n");\n');
    const sinPrograma = programa('roto', 'process.stderr.write("\\nnode:internal/modules/cjs/loader:1228\\n\\u001b[31mError: Cannot find the claude binary\\u001b[39m\\nmás\\n");\nprocess.exit(1);\n');
    const mudo = programa('mudo', 'process.exit(3);\n');
    const otro = programa('otro', 'process.stdout.write("Hola, soy otro programa\\n");\n');
    const colgado = programa('colgado', 'setTimeout(() => {}, 60000);\n');
    const largo = programa('largo', 'process.stderr.write("error: " + "é".repeat(400) + "\\n");\nprocess.exit(1);\n');
    assert.deepStrictEqual(C.launcherStarts(sano), { ok: true, version: '2.1.0' }, 'le pide la versión, sale 0 y la contesta');
    assert.deepStrictEqual(C.launcherStarts(sinPrograma), { ok: false, why: 'Error: Cannot find the claude binary' }, 'el motivo es la línea que nombra el error, sin los colores de la terminal');
    assert.deepStrictEqual(C.launcherStarts(mudo), { ok: false, why: 'salió con código 3' });
    const deNode = programa('denode', 'process.stderr.write("node:internal/errors:496\\n    ErrorCaptureStackTrace(err);\\n\\nTypeError: falta algo\\n");\nprocess.exit(1);\n');
    assert.deepStrictEqual(C.launcherStarts(deNode), { ok: false, why: 'TypeError: falta algo' }, 'la línea de Node que dice dónde nació el fallo no es el motivo');
    const conAviso = programa('conaviso', 'process.stdout.write("aviso: hay una versión nueva\\n2.3.4 (Claude Code)\\n");\n');
    assert.deepStrictEqual(C.launcherStarts(conAviso), { ok: true, version: '2.3.4' }, 'la versión puede venir detrás de un aviso');
    const avisaOtra = programa('avisaotra', 'process.stdout.write("2.9.9 disponible: actualizá\\n1.0.128 (Claude Code)\\n");\n');
    assert.deepStrictEqual(C.launcherStarts(avisaOtra), { ok: true, version: '1.0.128' }, 'vale la línea que dice de quién es la versión, no la de un aviso');
    assert.deepStrictEqual(C.launcherStarts({ bin: path.join(T, 'no-esta'), prefix: [] }), { ok: false, why: 'no se pudo lanzar (ENOENT)' }, 'el archivo que falta');
    assert.deepStrictEqual(C.launcherStarts(otro), { ok: false, unsure: true, why: 'contestó la versión con algo que no reconozco' }, 'salir 0 no alcanza: tiene que contestar una versión');
    assert.deepStrictEqual(C.launcherStarts(colgado, 1000), { ok: false, unsure: true, why: 'no contestó la versión en 1 segundos' }, 'no contestar a tiempo es «no sé», no «roto»');
    const dijo = C.launcherStarts(largo).why;
    assert.deepStrictEqual([Array.from(dijo).length, dijo.endsWith('…')], [161, true], 'un motivo larguísimo se corta por caracteres');
    assert.strictEqual(C.LAUNCHER_PROBE_TIMEOUT_MS, 15000);
    // de punta a punta: la búsqueda de Windows con esos programas detrás de cada ruta
    const detras = { [ROTO]: sinPrograma, [SANO]: sano };
    const w = { ...win({ [ROTO]: '', [SANO]: '' }, { path: DOS_EN_PATH }), probe: (l) => C.launcherStarts(detras[l.bin]) };
    assert.deepStrictEqual(C.claudeLauncher(w), { bin: SANO, prefix: [], where: SANO, skipped: [{ where: ROTO, why: 'no arranca: Error: Cannot find the claude binary' }] });
    assert.match(C.claudeLauncher({ ...w, probe: () => C.launcherStarts(sinPrograma) }).error, /^ninguno de los 2 Claude Code de esta máquina sirve \(/);
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test('Open_Windows_SinPruebaInyectadaUsaLaDeVerdad @T-628', () => {
  // el cableado: sin `probe` en el contexto se lanza cada candidato de verdad. Estas rutas no existen en ningún disco,
  // así que los dos «no se pueden lanzar»; con `probe: null` no se prueba y gana el primero
  const { probe: _sinPrueba, ...sinProbe } = win({ 'C:\\no-existe-a\\claude.exe': '', 'C:\\no-existe-b\\claude.exe': '' }, { path: 'C:\\no-existe-a;C:\\no-existe-b' });
  assert.match(C.claudeLauncher(sinProbe).error, /^ninguno de los 2 Claude Code de esta máquina sirve \(C:\\no-existe-a\\claude\.exe: no arranca: no se pudo lanzar \(/);
  assert.deepStrictEqual(C.claudeLauncher({ ...sinProbe, probe: null }), { bin: 'C:\\no-existe-a\\claude.exe', prefix: [] });
});

// ── La guía (AC 20) ────────────────────────────────────────────────────────────────────────────────────────────────

test('T24 Guia_DiceOwnerWaitMirarLaOficinaYElModoAutomatico @story-8.202 @ac-20', () => {
  const es = fs.readFileSync(path.join(ROOT, 'guides', 'coordination.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'guides', 'coordination.en.md'), 'utf8');
  assert.match(es, /owner-wait/);
  assert.match(es, /de fondo/);
  assert.match(es, /no hay nada para vos/);
  assert.match(es, /«Tu firma»/);
  assert.match(es, /modo automático no evita el cuadro/);
  assert.match(es, /Una sesión trabada se avisa[^\n]*al instante, con `owner-wait`/);
  assert.match(en, /owner-wait/);
  assert.match(en, /in the background/);
  assert.match(en, /nothing for you/);
  assert.match(en, /auto mode does not avoid the dialog/);
  assert.match(en, /A stuck session is reported[^\n]*instantly, with `owner-wait`/);
});

// ── No-regresión y Codex (AC 21, 22) ───────────────────────────────────────────────────────────────────────────────

test('T25 NoRegresion_LasCincoSuites @story-8.202 @ac-21', () => {
  const t = toy();
  for (const e of [
    { hook_event_name: 'SessionStart' }, { hook_event_name: 'UserPromptSubmit' }, { hook_event_name: 'PreToolUse', tool_name: 'Bash' },
    { hook_event_name: 'PostToolUse', tool_name: 'Bash' }, { hook_event_name: 'Stop' },
  ]) SS.handle({ session_id: OTRA, ...e }, {}, t.home);
  assert.ok(!('permission' in readState(t, OTRA)), 'una sesión que no se frena no anota nada nuevo');
  // Las cinco suites corren por su cuenta, en cada corrida que corre el registro diario (la CI de cada pedido, la
  // validación y el nocturno): acá se mira que sigan ahí. Correrlas adentro de esta suite duplicaba 2 minutos y, en la
  // validación, la cortaba por su tope cuando corría acompañada.
  // Una suite partida (lib/suite-parts.js) no se registra entera: se registran todas sus partes.
  const testsDir = path.join(ROOT, 'scripts', 'tests');
  const diarias = JSON.parse(fs.readFileSync(path.join(testsDir, 'suites.json'), 'utf8')).diarias.map((s) => s.ruta);
  const partidas = require(path.join(testsDir, 'lib', 'suite-parts.js')).partitioned(testsDir);
  for (const suite of ['session-state', 'wait-notice', 'coordination', 'coordination-notice', 'owner-approvals']) {
    assert.ok(fs.existsSync(path.join(testsDir, `${suite}.test.js`)), `${suite}.test.js existe`);
    const partes = partidas.get(`${suite}.test.js`);
    const rutas = partes ? Array.from({ length: partes }, (_, i) => `tests/${suite}.p${i + 1}.test.js`) : [`tests/${suite}.test.js`];
    for (const ruta of rutas) assert.ok(diarias.includes(ruta), `${ruta} está en el registro diario de suites`);
  }
});

// ── Lo que confirmó el pase adversarial: un permiso que ya no está abierto no se da por abierto ──────────────────

test('Adv1 Notificacion_SinNombre_LaCierraCualquierHerramienta @story-8.202 @ac-3 @ac-4', () => {
  const t = toy();
  // el texto real de Claude Code no siempre trae «to use X»: se anota sin nombre y lo cierra el final de cualquier herramienta
  SS.handle({ session_id: OTRA, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' }, {}, t.home);
  assert.strictEqual(readState(t, OTRA).permission.via, 'notification');
  SS.handle({ session_id: OTRA, hook_event_name: 'PostToolUse', tool_name: 'Artifact' }, {}, t.home);
  assert.ok(!('permission' in readState(t, OTRA)));
  assert.strictEqual(readState(t, OTRA).waitingForOwner, false);
  // el nombre visible («Fetch») tampoco es el de la herramienta (WebFetch): lo cierra igual
  SS.handle({ session_id: OTRA, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Fetch' }, {}, t.home);
  SS.handle({ session_id: OTRA, hook_event_name: 'PostToolUse', tool_name: 'WebFetch' }, {}, t.home);
  assert.ok(!('permission' in readState(t, OTRA)));
});

test('Adv2 Negado_ConEsc_NoEsTrabadaYOwnerWaitDiceSiguio @story-8.202 @ac-7 @ac-14', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt' });
  SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }), {}, t.home);
  assert.strictEqual(vuelta(t).lines.length, 1);
  // Esc: Claude la deja quieta, sin Stop ni PostToolUse, y el archivo de estado sigue con el permiso
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'idle' });
  assert.ok(readState(t, OTRA).permission);
  assert.deepStrictEqual(C.status(t.opts).stalled, []);
  assert.deepStrictEqual(vuelta(t).lines, ['hora-mensajes siguió: el permiso ya no está abierto']);
  const W = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
  assert.notStrictEqual(W.realState({ kind: 'pipeline' }, { status: 'idle' }, readState(t, OTRA)).estado, 'firma', 'la oficina tampoco la da en firma');
  assert.notStrictEqual(W.realState({ kind: 'pipeline' }, { status: 'busy' }, readState(t, OTRA)).estado, 'firma', 'ni cuando falla la herramienta y sigue ocupada');
});

test('Adv3 OwnerWait_LaHoraCambiaDeFuente_NoAnunciaDosVeces @story-8.202 @ac-6', () => {
  const t = toy();
  // primero Claude la da esperando un permiso, sin nada anotado; después llega el permiso anotado
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: mins(1) });
  assert.strictEqual(vuelta(t).lines.length, 1);
  frenada(t, OTRA, 'Bash', 'npm i', 0);
  assert.deepStrictEqual(vuelta(t).lines, [], 'la misma espera no se anuncia de nuevo');
  // sin hora de Claude ni permiso anotado, tampoco se repite en cada vuelta
  const t2 = toy();
  claudeFile(t2, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: undefined });
  assert.strictEqual(vuelta(t2).lines.length, 1);
  assert.deepStrictEqual(vuelta(t2).lines, []);
});

test('Adv4 OwnerWait_SinPoderLeer_NoDiceSiguio @story-8.202 @ac-7', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permisos POSIX' : false }, (t2) => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting' });
  frenada(t, OTRA);
  assert.strictEqual(vuelta(t).lines.length, 1);
  // la carpeta de los archivos de estado deja de poder leerse: no se sabe si siguió, y no se dice que siguió
  const dir = LIB.dirOf(t.state);
  fs.chmodSync(dir, 0o000);
  t2.after(() => fs.chmodSync(dir, 0o700));
  assert.deepStrictEqual(vuelta(t).lines, []);
  fs.chmodSync(dir, 0o700);
  assert.deepStrictEqual(vuelta(t).lines, [], 'con la lectura buena, la espera sigue anunciada');
});

test('T26 Codex_NadaCambia @story-8.202 @ac-22', () => {
  const t = toy();
  SS.handle({ session_id: 'codex-1', turn_id: 't1', hook_event_name: 'UserPromptSubmit' }, { CODEX_HOME: t.root }, t.home);
  SS.handle({ session_id: 'codex-1', turn_id: 't1', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }, { CODEX_HOME: t.root }, t.home);
  const s = readState(t, 'codex-1');
  assert.ok(!s || s.permission == null, 'Codex no anota permisos');
  assert.deepStrictEqual(C.status(t.opts).stalled, []);
});

// ── La cabecera Authorization ──────────────────────────────────────────────────────────────────────────────────────
// Todos los valores son inventados y sin forma de proveedor.

const CON_BEARER = 'curl -H "Authorization: Bearer inventado123.ABCdef-456" https://acme.example/api/pedidos';
const CON_BASIC = 'curl -H "Authorization: Basic dXNlcjpwYXNz" https://acme.example/api/pedidos';
const VALORES = /inventado123|ABCdef-456|dXNlcjpwYXNz|inventa…/;

test('T6 PermissionRequest_Authorization_SeAnotaTapado @story-8.210 @ac-6', () => {
  for (const cmd of [CON_BEARER, CON_BASIC]) {
    const t = toy();
    SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: cmd } }), {}, t.home);
    const d = readState(t, OTRA).permission.detail;
    assert.doesNotMatch(d, VALORES, d);
    assert.match(d, /Authorization: (Bearer|Basic) <tapado>/, d);
  }
});

/** Todo lo que la coordinación muestra de una sesión trabada: `status` en texto y en JSON, y una vuelta de owner-wait. */
function loQueSeVe(t) {
  const s = C.status(t.opts);
  return [C.statusText(s), JSON.stringify(s), ...vuelta(t).lines].join('\n');
}

test('T7 Status_YOwnerWait_SinElValor @story-8.210 @ac-7', () => {
  const t = toy();
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt' });
  SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: CON_BEARER } }), {}, t.home);
  const visto = loQueSeVe(t);
  assert.match(visto, /hora-mensajes espera un permiso/, 'owner-wait la anunció');
  assert.match(visto, /Bearer <tapado>/);
  assert.doesNotMatch(visto, VALORES);
});

test('T8 ArchivoViejo_SeTapaAlLeer @story-8.210 @ac-8', () => {
  for (const detail of [CON_BEARER, 'curl -H "Authorization: Bearer inventa…']) {
    const t = toy();
    claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt' });
    frenada(t, OTRA, 'Bash', detail, 0);   // un archivo escrito antes de que existiera la forma: el valor a la vista
    assert.strictEqual(readState(t, OTRA).permission.detail, detail, 'el archivo trae el valor');
    const visto = loQueSeVe(t);
    assert.match(visto, /hora-mensajes espera un permiso/, 'owner-wait la anunció');
    assert.match(visto, /Bearer <tapado>/);
    assert.doesNotMatch(visto, VALORES);
  }
});

// Una sesión trabada por el chequeo de borrados de Claude Code: el pedido anota la forma con el comando entero (el que se
// muestra va cortado), y el aviso a la coordinadora dice qué lo causó.
test('T35 OwnerWait_BorradoQueNoSePuedeRevisar_DiceLaForma', () => {
  const t = toy();
  const cmd = `cd /var/folders/zz/acme/T/tree && for s in a.test.sh; do ${'echo relleno; '.repeat(20)}H=$(mktemp -d "\${TMPDIR:-/tmp}/c.XXXXXX"); bash -c "$r $s"; rm -rf $H; done`;
  SS.handle(ev(OTRA, { tool_name: 'Bash', tool_input: { command: cmd } }), {}, t.home);
  assert.strictEqual(readState(t, OTRA).permission.forma, 'sustitucion');
  claudeFile(t, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt' });
  const r = vuelta(t);
  assert.strictEqual(r.lines.length, 1, JSON.stringify(r));
  assert.match(r.lines[0], /Lo pidió el chequeo de borrados de Claude Code: el destino de un `rm` sale de un `\$\(\.\.\.\)`/);
  // un permiso de otra cosa no dice ninguna forma
  const u = toy();
  claudeFile(u, OTRA, 'hora-mensajes', { status: 'waiting', waitingFor: 'permission prompt' });
  frenada(u, OTRA, 'Write', '/r/specs/x.md', 0);
  assert.doesNotMatch(vuelta(u).lines[0], /chequeo de borrados/);
});
