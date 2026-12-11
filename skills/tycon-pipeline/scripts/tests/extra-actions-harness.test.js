#!/usr/bin/env node
'use strict';
// extra-actions-harness.test.js — las integraciones de hoy como acciones extra del arnés (historia 9.15): las tres
// acciones `harness/*` de lib/extra-actions.js, su disponibilidad según el perfil de la organización, el modo que decide
// si la parte del Arranque, el aviso del cierre y el comentario vivo corren, la máquina contra el modo, cerrar lo que se
// abrió y el renglón del pedido. Sin registro de la rama, todo como hoy.
//
// El registro del modo se escribe con `record` de scripts/lib/work-mode-choice.js (`live: true`) y un click anotado en la
// casa de prueba, como en extra-actions.test.js. El perfil de la organización es un archivo temporal (`TYCON_PROFILE`).
// Ninguna prueba toca una herramienta de horas, una plataforma ni un canal de verdad: el canal que falla es uno sin
// configurar en la máquina, y el que anda es uno falso pasado por argumento.
//
// stable-data: sin red; cada prueba arma su casa, su repo de git y su perfil en temporales.
// Correr: node --test skills/tycon-pipeline/scripts/tests/extra-actions-harness.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const EA_PATH = path.join(SCRIPTS, 'lib', 'extra-actions.js');
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const packs = require(path.join(SCRIPTS, 'lib', 'packs.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const oa = require(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'));
const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
const { sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');
const EA = () => require(EA_PATH);

const AHORA = Date.now();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (pre) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre))); temps.push(d); return d; };
const ENV_GIT = sinGitDelPadre();
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

// --- el perfil de la organización y la máquina (Given/Fixture) --------------------------------------------------------

const TODO = { timeTracking: 'clockify', platform: { default: 'azure' }, notify: { channels: ['telegram'] } };
/** Un perfil del equipo con `integrations` (y, si se pide, `pipeline`). Devuelve su ruta. */
function perfilOrg(integrations, pipeline = null) {
  const dir = tmp('eah-perfil-');
  const f = path.join(dir, 'perfil.json');
  fs.writeFileSync(f, JSON.stringify({ integrations, ...(pipeline ? { pipeline } : {}) }, null, 2));
  return f;
}
/** Una casa vacía con el archivo de la máquina (el que lee tycon-config.js en esa casa) si se pasa. */
function casaCon(maquina = null) {
  const casa = tmp('eah-casa-');
  if (maquina) {
    const f = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js')).rutaMaquina(casa);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(maquina, null, 2));
  }
  return casa;
}
/** El ambiente de la máquina de prueba: sin las variables que apagan cosas, salvo las que pida la prueba. */
function ambiente({ perfil = perfilOrg(TODO), casa = casaCon(), ...extra } = {}) {
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_PROFILE: perfil, TYCON_HOME: '' };
  for (const k of ['TYCON_TIME_TRACKING', 'TYCON_CLOCKIFY', 'TYCON_STATUS_COMMENT', 'TYCON_PLATFORM']) delete env[k];
  return { ...env, ...extra };
}

/** Un marcador con el resumen del modo (`workMode.acciones` como lo arma run-mode.js) y su carpeta de corrida. */
function marcador(acciones, { statusComment, sinModo = false, repo = null, story = null } = {}) {
  const runDir = tmp('eah-run-');
  const m = { storyId: '9.9', runDir, repoPath: repo, storyPath: story, sessionId: 's-u', stepsCompleted: [], stepsPending: ['start'] };
  if (sinModo) return m;
  return { ...m, workMode: { id: 'prueba', nombre: 'Prueba', huella_modo: 'h', pasos: S.STEPS.map((s) => s.id), ...(Object.keys(acciones).length ? { acciones } : {}), ...(statusComment === undefined ? {} : { statusComment }) } };
}
const h = (id, frena) => ({ action: `harness/${id}`, stop_on_fail: frena === true });
const conLog = () => { const renglones = []; return { renglones, log: (l) => renglones.push(l) }; };

// --- el modo, el registro y el repo (como extra-actions.test.js) -------------------------------------------------------

const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
/** Una copia de un modo de fábrica sin acciones del arnés y con las `{ '<paso>.<momento>': [renglones] }` pedidas. */
function conAcciones(base, id, name, acciones, extra = {}) {
  const m = { ...fabrica(base), id, name, default: false, ...extra };
  for (const st of Object.values(m.steps)) st.actions = { before: [], after: [] };
  for (const [clave, renglones] of Object.entries(acciones)) {
    const [paso, momento] = clave.split('.');
    m.steps[paso].actions = { ...m.steps[paso].actions, [momento]: renglones };
  }
  return m;
}
function arbol(work_modes) {
  const dir = tmp('eah-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
  }, null, 2));
  return dir;
}
function repoDePrueba({ rama = 'wt/a', workItem = null, pipelines = null } = {}) {
  const dir = tmp('eah-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const historia = path.join(dir, 'specs', 'story-9.9-prueba.md');
  fs.writeFileSync(historia, [
    '---', 'story: "9.9"', 'title: "prueba"', 'status: ready-for-dev', ...(workItem ? [`work_item: ${workItem}`] : []), 'files_to_modify:', '  - src/a.js',
    ...(pipelines ? ['pipelines:', ...pipelines.flatMap((t) => [`  - name: ${t}`, '    status: pending'])] : []),
    '---', '# Story 9.9', '', '## Acceptance Criteria', '', '1. hace algo', '',
    '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '', '## Dev Agent Record', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.advisors/\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', rama);
  return { dir, story: historia, rama };
}
function clickear(casa, sesion, pregunta, respuesta, ahora) {
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(pregunta + respuesta + ahora).slice(0, 6)}`, tool_response: { answers: { [pregunta]: respuesta } } };
  for (const r of registrosDe(evento, { ahora })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
}
let reloj = AHORA - 50 * 60000;
function elegir({ casa, dir, tree, nombre, tanda = null, sesion = 'ses-eah' }) {
  reloj += 60000;
  const ahora = reloj;
  const cambio = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio, tanda, historia: '9.9', repo: dir };
  const c = WMC.askFor(o);
  clickear(casa, sesion, c.pregunta, nombre, ahora - 30000);
  const r = WMC.record(o);
  assert.ok(r.ok, `registró ${nombre}: ${r.motivo}`);
  return r.registro;
}
/** La casa, el repo y cómo correr los guiones del pipeline en ese mundo, con el perfil de la organización. */
function entorno({ perfil = perfilOrg(TODO), repo = {}, extraEnv = {} } = {}) {
  const casa = tmp('eah-mundo-');
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'tycon-harness'));
  const R = repoDePrueba(repo);
  const env = (sid, extra = {}) => {
    const e = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
      TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_PROFILE: perfil, TYCON_PACKS_DEFAULT: 'all',
      TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${STUB}`.trim(), ...extraEnv, ...extra };
    for (const k of ['TYCON_TIME_TRACKING', 'TYCON_CLOCKIFY', 'TYCON_STATUS_COMMENT']) if (!(k in extraEnv) && !(k in extra)) delete e[k];
    return e;
  };
  const correr = (script, args, sid, extra = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env: env(sid, extra), input: '', cwd: R.dir });
  const estado = () => require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  const activo = (sid) => path.join(estado(), 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => fs.writeFileSync(activo(sid), JSON.stringify(m));
  const log = (f) => { try { return fs.readFileSync(path.join(estado(), f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
  const arrancar = (sid) => correr('pipeline.js', ['start', '--story', R.story, '--repo', R.dir, '--brief', '--no-autonomous'], sid);
  return { casa, ...R, correr, leer, escribir, log, arrancar, estado, activo, env };
}
/** El modo `nombre` con las acciones pedidas, elegido en la rama del entorno. */
function conModo(E, modo, { tanda = null } = {}) {
  const tree = arbol({ [modo.id]: modo });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: modo.name, tanda });
}
// --- un canal de aviso de mentira: el webhook de Slack de la máquina apunta a un servidor local -----------------------

// El servidor anota cada envío en un archivo y contesta con el código que dice otro archivo (200 si no dice nada).
const SERVIDOR = `
const http = require('http'); const fs = require('fs');
const [log, codigoF, puertoF] = process.argv.slice(1);
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d)).on('end', () => {
    fs.appendFileSync(log, JSON.stringify({ cuerpo: b }) + '\\n');
    let c = 200; try { c = Number(fs.readFileSync(codigoF, 'utf8').trim()) || 200; } catch (_) { /* 200 */ }
    res.statusCode = c; res.end(c < 300 ? 'ok' : 'error');
  });
});
srv.listen(0, '127.0.0.1', () => fs.writeFileSync(puertoF, String(srv.address().port)));
`;
const servidores = [];
test.after(() => { for (const p of servidores) p.kill(); });
/** Un canal de aviso que anda: `{ url, enviados(), contestar(código) }`. */
async function canalDeMentira() {
  const d = tmp('eah-canal-');
  const log = path.join(d, 'enviados.jsonl');
  const codigoF = path.join(d, 'codigo');
  const puertoF = path.join(d, 'puerto');
  servidores.push(require('child_process').spawn(process.execPath, ['-e', SERVIDOR, log, codigoF, puertoF], { stdio: 'ignore' }));
  for (let i = 0; i < 200 && !(fs.existsSync(puertoF) && fs.readFileSync(puertoF, 'utf8')); i++) await new Promise((r) => setTimeout(r, 25));
  return {
    url: `http://127.0.0.1:${fs.readFileSync(puertoF, 'utf8')}/webhook`,
    enviados: () => { try { return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } },
    contestar: (codigo) => fs.writeFileSync(codigoF, String(codigo)),
  };
}
/** La dirección del webhook de Slack en los secretos de la máquina del entorno (como `harness.js config set`). */
function conWebhook(E, url) {
  const INT = require(path.join(RAIZ, 'scripts', 'lib', 'integrations.js'));
  const f = INT.secretsFile('notify', E.env('s-x'));
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(f, JSON.stringify({ slack_webhook: url }), { mode: 0o600 });
}
const PERFIL_SLACK = () => perfilOrg({ ...TODO, notify: { channels: ['slack'] } });
/** Las ejecuciones cerradas del registro de la casa (`run-close`) de una sesión. */
const cierres = (E, sid) => textosDe(E.estado()).split('\n').filter((l) => l.includes('"name":"run-close"') && l.includes(`"sesion":"${sid}"`));
/** Los volcados del cierre de la historia de prueba (sin sus acompañantes, como el cambio de git `.cambio.json.gz`). */
const volcados = (E) => { try { return fs.readdirSync(path.join(E.estado(), 'timing-history')).filter((f) => /^9\.9-[^.]+\.json$/.test(f)); } catch (_) { return []; } };

/** Todos los textos de los archivos de una carpeta, para buscar un renglón sin saber en cuál quedó. */
function textosDe(dir) {
  let out = '';
  const ir = (d) => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) ir(p); else { try { out += fs.readFileSync(p, 'utf8'); } catch (_) { /* nada */ } } } };
  ir(dir);
  return out;
}

// --- las acciones del arnés --------------------------------------------------------------------------------------------

test('T1 Harness_Acciones_Lista @story-9.15 @ac-1', () => {
  const H = EA().HARNESS_ACTIONS;
  assert.deepEqual(H.map((a) => [a.ref, a.moment.step, a.moment.when]), [
    ['harness/time-tracking-start', 'start', 'after'], ['harness/work-item-activate', 'start', 'after'], ['harness/notify-run-closed', 'prepare-commit', 'after'],
  ]);
  for (const a of H) { assert.ok(a.name && a.part && a.condicion, `${a.ref} con nombre, parte y condición`); }
  const todo = EA().harnessAvailability({ env: ambiente() });
  for (const a of H) assert.equal(todo[a.id].disponible, true, a.id);
  const nada = EA().harnessAvailability({ env: ambiente({ perfil: perfilOrg({}) }) });
  assert.equal(nada['time-tracking-start'].disponible, false);
  assert.match(nada['time-tracking-start'].motivo, /la organización no eligió herramienta de horas/);
  assert.equal(nada['work-item-activate'].disponible, false);
  assert.match(nada['work-item-activate'].motivo, /no hay plataforma elegida para las tarjetas/);
  assert.equal(nada['notify-run-closed'].disponible, true, 'sin lista de canales queda el Telegram de la máquina, como hoy (H9)');
  const vacia = EA().harnessAvailability({ env: ambiente({ perfil: perfilOrg({ notify: { channels: [] } }) }) });
  assert.equal(vacia['notify-run-closed'].disponible, false, 'sólo una lista vacía lo deja no disponible');
  assert.match(vacia['notify-run-closed'].motivo, /la organización apagó los canales de aviso/);
  const ninguna = EA().harnessAvailability({ env: ambiente({ perfil: perfilOrg({ timeTracking: 'none' }) }) });
  assert.equal(ninguna['time-tracking-start'].disponible, false);
  // `available` las suma a las de los paquetes, con su origen
  const R = repoDePrueba();
  const r = EA().available(R.dir, { env: ambiente({ perfil: perfilOrg({}) }) });
  const tt = r.acciones.find((x) => x.ref === 'harness/time-tracking-start');
  assert.equal(tt.origen, 'arnes');
  assert.equal(tt.disponible, false);
  assert.match(tt.motivo, /no eligió herramienta de horas/);
});

test('T2 Harness_PaqueteConElMismoNombre @story-9.15 @ac-2', () => {
  const dir = tmp('eah-packs-');
  fs.mkdirSync(path.join(dir, 'harness', 'actions'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'harness', 'pack.json'), JSON.stringify({ name: 'harness', description: 'un paquete que se llama como el arnés', extraActions: [{ id: 'time-tracking-start', name: 'Tapa', run: ['node', '-e', '0'] }] }));
  const R = repoDePrueba();
  const antes = { d: process.env.TYCON_PACKS_DIR, p: process.env.TYCON_PACKS_DEFAULT };
  process.env.TYCON_PACKS_DIR = dir;
  process.env.TYCON_PACKS_DEFAULT = 'all';
  packs.resetCache();
  let r;
  try { r = EA().available(R.dir, { env: ambiente() }); } finally {
    if (antes.d === undefined) delete process.env.TYCON_PACKS_DIR; else process.env.TYCON_PACKS_DIR = antes.d;
    if (antes.p === undefined) delete process.env.TYCON_PACKS_DEFAULT; else process.env.TYCON_PACKS_DEFAULT = antes.p;
    packs.resetCache();
  }
  const delPaquete = r.acciones.filter((x) => x.ref === 'harness/time-tracking-start' && x.origen !== 'arnes');
  assert.equal(delPaquete.length, 1, 'la del paquete aparece');
  assert.equal(delPaquete[0].disponible, false);
  assert.match(delPaquete[0].motivo, /el nombre harness es del arnés/);
  const delArnes = r.acciones.find((x) => x.ref === 'harness/time-tracking-start' && x.origen === 'arnes');
  assert.equal(delArnes.disponible, true, 'la del arnés sigue disponible');
});

test('T3 Harness_ListPorOrigen @story-9.15 @ac-3', () => {
  const E = entorno();
  let r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir], 's-t3');
  assert.equal(r.status, 0, r.stderr);
  const iArnes = r.stdout.indexOf('Del arnés');
  assert.ok(iArnes >= 0, r.stdout);
  for (const a of EA().HARNESS_ACTIONS) assert.ok(r.stdout.indexOf(a.ref) > iArnes, `${a.ref} en «Del arnés»`);
  assert.match(r.stdout, /harness\/notify-run-closed[^\n]*después de Guardar el cambio/);
  r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir, '--json'], 's-t3');
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.ok(Array.isArray(j.disponibles) && Array.isArray(j.noDisponibles), 'la forma de la 9.14 se queda');
  const tt = j.disponibles.find((x) => x.paquete === 'harness' && x.id === 'time-tracking-start');
  assert.equal(tt.origen, 'arnes');
  assert.deepEqual(tt.momento, { step: 'start', when: 'after' });
  assert.equal(j.disponibles[0].origen, 'arnes', 'las del arnés, primero');
  // con los paquetes ilegibles, las del arnés se listan igual (H11)
  const roto = tmp('eah-packs-roto-');
  fs.mkdirSync(path.join(roto, 'malo'));
  fs.writeFileSync(path.join(roto, 'malo', 'pack.json'), '{ esto no es json');
  r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir], 's-t3', { TYCON_PACKS_DIR: roto });
  assert.match(r.stdout, /harness\/time-tracking-start/, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /no pude leer los paquetes/);
});

// --- con registro: el modo decide si la parte corre ---------------------------------------------------------------------

// El laboratorio de productos (scripts/tests/lib/product-lab.js): un producto de tres repos con su casa, sin red. Un
// proceso aparte, con el entorno del laboratorio, arma el marcador del repo del backend y dice lo que decidiría la corrida
// para las partes del Arranque, el aviso del cierre y el comentario vivo; con `1`, antes escribe el registro de
// «Funcionalidad nueva» de fábrica como la segunda pasada del laboratorio (`--with-mode`). El perfil no trae lista de
// canales: el aviso queda disponible (el Telegram de la máquina, como hoy).
const DECISIONES = `
const path = require('path');
const [, scripts, raiz, repo, conRegistro] = process.argv;
const nada = () => {};
const S = require(path.join(scripts, 'lib', 'steps.js'));
const RM = require(path.join(scripts, 'lib', 'run-mode.js'));
const EA = require(path.join(scripts, 'lib', 'extra-actions.js'));
const SCW = require(path.join(scripts, 'lib', 'status-comment-writer.js'));
const casa = process.env.HOME;
if (conRegistro === '1') {
  const r = require(path.join(raiz, 'scripts', 'lib', 'work-mode-choice.js')).record({ live: true, repo, casa, sesion: 'lab', presencia: { causa: 'proceso' } });
  if (!r.ok) { process.stderr.write('sin registro: ' + r.motivo); process.exit(3); }
}
const marker = { repoPath: repo, stepScheme: S.SCHEME, stepsCompleted: [], stepsPending: [], storyId: '1.1', runDir: process.env.TMPDIR };
const reg = RM.modeOf({ repo, tanda: null, casa, log: nada });
if (reg) marker.workMode = RM.workModeOf(reg, { log: nada });
const parte = (part) => [true, false].map((hoy) => EA.startPartApplies({ marker, part, hoy, log: nada }));
const aviso = EA.noticeFor({ marker });
process.stdout.write(JSON.stringify({
  modo: marker.workMode ? marker.workMode.id : null,
  decide: {
    horas: parte('time-tracking'), tarjeta: parte('ado'),
    frenaElArranque: EA.harnessStartStop({ marker }),
    avisoSale: aviso ? aviso.manda : true, avisoFrena: aviso ? aviso.frena : false,
    avisoDisponible: EA.harnessAvailability()['notify-run-closed'].disponible,
    comentarioApagado: SCW.apagado({ env: process.env, marker, log: nada }),
  },
}));
`;

test('T6 Fabrica_MismoRecorridoQueHoy @story-9.15 @ac-6', () => {
  const lab = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'product-lab.js'));
  const [sin, con] = lab.conBase({}, (c) => {
    const repo = c.repos['Lab-Backend'];
    const decidir = (registro) => {
      const r = spawnSync(process.execPath, ['-e', DECISIONES, SCRIPTS, RAIZ, repo, registro], { cwd: repo, encoding: 'utf8', env: c.entorno(), timeout: 60000 });
      assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
      return JSON.parse(r.stdout);
    };
    return [decidir('0'), decidir('1')];
  });
  assert.equal(sin.modo, null, 'la primera pasada, sin registro');
  assert.equal(con.modo, 'new-feature', 'la segunda, con el predeterminado de fábrica');
  assert.deepEqual(con.decide, sin.decide, 'con el registro de fábrica, las mismas decisiones que sin él');
  assert.deepEqual(sin.decide.horas, [true, false], 'las horas como hoy');
  assert.deepEqual(sin.decide.tarjeta, [true, false], 'la tarjeta como hoy');
  assert.equal(sin.decide.frenaElArranque, null);
  assert.equal(sin.decide.avisoSale, true);
  assert.equal(sin.decide.avisoFrena, false);
  assert.equal(con.decide.avisoDisponible, true, 'sin lista de canales en el perfil, el aviso está disponible');
  assert.equal(sin.decide.comentarioApagado, null, 'el comentario vivo, prendido como hoy');
});

test('T7 StartParts_SegunElModo @story-9.15 @ac-7', () => {
  const env = ambiente();
  // sin la acción en el modo, la parte no aplica aunque hoy sí
  assert.equal(EA().startPartApplies({ marker: marcador({}), part: 'time-tracking', hoy: true, env }), false);
  assert.equal(EA().startPartApplies({ marker: marcador({}), part: 'ado', hoy: true, env }), false);
  // con la acción, como hoy
  const con = marcador({ 'start.after': [h('time-tracking-start'), h('work-item-activate')] });
  assert.equal(EA().startPartApplies({ marker: con, part: 'time-tracking', hoy: true, env }), true);
  assert.equal(EA().startPartApplies({ marker: con, part: 'ado', hoy: true, env }), true);
  // de punta a punta: `pipeline.js next` con un registro de un modo sin las dos, y otro con las dos
  const sin = entorno({ repo: { workItem: 77 } });
  conModo(sin, conAcciones('new-feature', 'sin-partes', 'Sin partes', {}));
  let r = sin.arrancar('s-t7a');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(sin.leer('s-t7a').stepsCompleted.includes('start'), 'el Arranque cerró sin las partes');
  r = sin.correr('pipeline.js', ['next'], 's-t7a');
  assert.equal(JSON.parse(r.stdout).start_parts, undefined, r.stdout);
  const ambas = entorno({ repo: { workItem: 77 } });
  conModo(ambas, conAcciones('new-feature', 'con-partes', 'Con partes', { 'start.after': [h('time-tracking-start'), h('work-item-activate')] }));
  r = ambas.arrancar('s-t7b');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  r = ambas.correr('pipeline.js', ['next'], 's-t7b');
  assert.deepEqual((JSON.parse(r.stdout).start_parts || []).map((p) => p.part).sort(), ['ado', 'time-tracking']);
});

test('T8 Clear_AvisoSegunElModo @story-9.15 @ac-8', () => {
  assert.equal(EA().noticeFor({ marker: marcador({}, { sinModo: true }) }), null, 'sin registro, como hoy');
  assert.deepEqual(EA().noticeFor({ marker: marcador({}) }), { manda: false, frena: false });
  assert.deepEqual(EA().noticeFor({ marker: marcador({ 'prepare-commit.after': [h('notify-run-closed')] }) }), { manda: true, frena: false });
  // el envío, con un canal falso: sale por el canal listo
  const ML = require(path.join(SCRIPTS, 'lib', 'marker-lifecycle.js'));
  const enviados = [];
  const notify = { canalesListos: () => ({ canales: ['falso'], fallidos: [], problema: null, mail: null, chat: null }), avisar: ({ canales, texto }) => { enviados.push(texto); return { resultados: canales.map((c) => ({ canal: c, entregado: true })) }; } };
  const r = ML.mandarAvisoDelCierre({ texto: 'el aviso', notify });
  assert.equal(r.salio, true);
  assert.deepEqual(enviados, ['el aviso']);
});

test('T8b Clear_AvisoSegunElModo_ConClear @story-9.15 @ac-8', async () => {
  const canal = await canalDeMentira();
  // sin la acción en el modo: `clear` cierra, dice sus renglones y no manda el aviso
  const A = entorno({ perfil: PERFIL_SLACK() });
  conWebhook(A, canal.url);
  conModo(A, conAcciones('new-feature', 'sin-aviso', 'Sin aviso', {}));
  A.arrancar('s-t8a');
  let r = A.correr('marker.js', ['clear'], 's-t8a');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /\[corrida\]/, 'los renglones de la corrida salen igual');
  assert.equal(canal.enviados().length, 0, 'sin la acción no sale el aviso');
  assert.equal(cierres(A, 's-t8a').length, 1, 'la ejecución quedó cerrada');
  // con la acción: sale una vez y queda su resultado
  const B = entorno({ perfil: PERFIL_SLACK() });
  conWebhook(B, canal.url);
  conModo(B, conAcciones('new-feature', 'con-aviso', 'Con aviso', { 'prepare-commit.after': [h('notify-run-closed')] }));
  B.arrancar('s-t8b');
  r = B.correr('marker.js', ['clear'], 's-t8b');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(canal.enviados().length, 1, 'con la acción sale el aviso');
  assert.match(canal.enviados()[0].cuerpo, /9\.9/);
  assert.equal(B.log('gates.log').filter((l) => l.name === 'extra-action-ok' && l.accion === 'harness/notify-run-closed').length, 1);
});

test('T9 ParteFallada_SinFrenar @story-9.15 @ac-9', () => {
  const E = entorno();
  conModo(E, conAcciones('new-feature', 'tres', 'Tres', { 'start.after': [h('time-tracking-start'), h('work-item-activate')], 'prepare-commit.after': [h('notify-run-closed')] }));
  let r = E.arrancar('s-t9');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(E.leer('s-t9').stepsCompleted.includes('start'), 'el Arranque cerró');
  r = E.correr('marker.js', ['start-warning', 'time-tracking', 'caída'], 's-t9');
  assert.equal(r.status, 0, r.stderr);
  const fallas = E.log('gates.log').filter((l) => l.name === 'extra-action-failed' && l.accion === 'harness/time-tracking-start');
  assert.equal(fallas.length, 1, JSON.stringify(E.log('gates.log').filter((l) => /^extra-action/.test(l.name))));
  assert.equal(fallas[0].motivo, 'caída');
  const res = JSON.parse(fs.readFileSync(path.join(E.leer('s-t9').runDir, 'extra-actions.json'), 'utf8'));
  assert.equal(res.momentos['start.after']['harness/time-tracking-start'].resultado, 'falla');
  // el mecanismo de las acciones de paquetes no las corre: ni «no está en los paquetes instalados» ni otro renglón suyo
  const m = E.leer('s-t9');
  E.escribir('s-t9', { ...m, stepsCompleted: ['start', 'validate-story'], stepsPending: m.stepsPending.filter((x) => !['start', 'validate-story'].includes(x)) });
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t9');
  assert.equal(r.status, 0, r.stderr);
  const todo = JSON.stringify(E.log('gates.log')) + fs.readFileSync(path.join(m.runDir, 'extra-actions.json'), 'utf8');
  assert.doesNotMatch(todo, /no está en los paquetes instalados/);
  assert.equal(EA().runMoment({ repo: E.dir, paso: 'start', momento: 'after', lista: [h('time-tracking-start', true)], dir: tmp('eah-x-'), resultsFile: path.join(tmp('eah-x-'), 'r.json'), log: () => assert.fail('no deja renglón') }).resultados.length, 0);
});

test('T9b AvisoFallado_SinFrenar @story-9.15 @ac-9', async () => {
  const canal = await canalDeMentira();
  canal.contestar(500);
  const E = entorno({ perfil: PERFIL_SLACK() });
  conWebhook(E, canal.url);
  conModo(E, conAcciones('new-feature', 'aviso-sin-frenar', 'Aviso sin frenar', { 'prepare-commit.after': [h('notify-run-closed')] }));
  E.arrancar('s-t9b');
  const m = E.leer('s-t9b');
  const r = E.correr('marker.js', ['clear'], 's-t9b');
  assert.equal(r.status, 0, 'sin «frena si falla», el aviso que no sale no frena el cierre');
  assert.equal(cierres(E, 's-t9b').length, 1);
  const fallas = E.log('gates.log').filter((l) => l.name === 'extra-action-failed' && l.accion === 'harness/notify-run-closed');
  assert.equal(fallas.length, 1);
  assert.match(fallas[0].motivo, /slack contestó 500/);
  const res = JSON.parse(fs.readFileSync(path.join(m.runDir, 'extra-actions.json'), 'utf8'));
  assert.equal(res.momentos['prepare-commit.after']['harness/notify-run-closed'].resultado, 'falla');
});

test('T19b SinRegistro_ElCierreComoHoy @story-9.15 @ac-19', async () => {
  const canal = await canalDeMentira();
  const E = entorno({ perfil: PERFIL_SLACK() });
  conWebhook(E, canal.url);
  E.arrancar('s-t19b');
  assert.equal(E.leer('s-t19b').workMode, undefined, 'sin registro');
  const w = E.correr('marker.js', ['start-warning', 'time-tracking', 'caída'], 's-t19b');
  assert.equal(w.status, 0, `start-warning como hoy: ${w.stderr}`);
  const r = E.correr('marker.js', ['clear'], 's-t19b');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(canal.enviados().length, 1, 'el aviso del cierre sale como hoy');
  assert.ok(!E.log('gates.log').some((l) => /^extra-action/.test(l.name || '')), 'sin renglones de acciones');
});

test('T10 ParteFallada_FrenaSiFalla @story-9.15 @ac-10', () => {
  const E = entorno();
  conModo(E, conAcciones('new-feature', 'frena', 'Frena', { 'start.after': [h('time-tracking-start', true)] }));
  E.arrancar('s-t10');
  let m = E.leer('s-t10');
  assert.ok(!m.stepsCompleted.includes('start'), 'el Arranque queda abierto hasta que la parte salga bien');
  let r = E.correr('marker.js', ['start-warning', 'time-tracking', 'caída'], 's-t10');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /la acción extra Abrir el registro de horas está marcada «frena si falla»: el Arranque no se cierra hasta que salga bien, o quien mantiene la saque del modo/);
  // los otros pasos no cierran mientras tanto
  r = E.correr('marker.js', ['complete-step', 'validate-story'], 's-t10');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /Abrir el registro de horas/, 'frena por la parte del arnés, no por otra cosa');
  // la parte sale bien: el Arranque cierra
  m = E.leer('s-t10');
  E.escribir('s-t10', { ...m, workSignalStarted: true });
  r = E.correr('marker.js', ['complete-step', 'start'], 's-t10');
  assert.equal(r.status, 0, r.stderr);
  // la tarjeta con «frena si falla» y una historia sin `work_item:`: no aplica, no frena y queda su renglón
  const F = entorno();
  conModo(F, conAcciones('new-feature', 'tarjeta', 'Tarjeta', { 'start.after': [h('work-item-activate', true)] }));
  r = F.arrancar('s-t10b');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(F.leer('s-t10b').stepsCompleted.includes('start'), 'sin id de tarjeta el Arranque cierra');
  const skip = F.log('gates.log').filter((l) => l.name === 'extra-action-skipped' && l.accion === 'harness/work-item-activate');
  assert.equal(skip.length, 1);
  assert.ok(skip[0].motivo);
  // y el renglón del pedido no lo muestra: no es una acción que no se pudo hacer
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const lineas = WMC.prLine({ repo: F.dir, casa: F.casa }).lines.join('\n');
  assert.ok(!lineas.includes(skip[0].motivo), lineas);
  assert.doesNotMatch(lineas, /Activar la tarjeta|work-item-activate/);
});

test('T10c ParteQueSalioDespues_DejaDeSalirEnElPedido @story-9.15 @ac-9', () => {
  // la parte falló y después salió bien: el pedido no sigue diciendo que no se pudo
  const E = entorno();
  conModo(E, conAcciones('new-feature', 'sin-frenar', 'Sin frenar', { 'start.after': [h('time-tracking-start')] }));
  E.arrancar('s-t10c');
  const w = E.correr('marker.js', ['start-warning', 'time-tracking', 'caída'], 's-t10c');
  assert.equal(w.status, 0, w.stderr);
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const pedido = () => WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n');
  assert.match(pedido(), /Acciones extra que no se pudieron hacer: .*Abrir el registro de horas/);
  // la parte sale bien por el mismo camino que `work-signal start` (marca la bandera de la parte)
  const guion = `const P = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'pipeline-preflight.js'))});
const r = P.marcarHechoExterno('workSignalStarted', { via: 'prueba' });
if (!r.ok) { console.error(r.motivo); process.exit(1); }`;
  const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', env: E.env('s-t10c'), input: '', cwd: E.dir });
  assert.equal(r.status, 0, r.stderr);
  const ok = E.log('gates.log').filter((l) => l.name === 'extra-action-ok' && l.accion === 'harness/time-tracking-start');
  assert.equal(ok.length, 1);
  assert.doesNotMatch(pedido(), /no se pudieron hacer/);
  // sin la acción en el modo, marcar la parte no deja renglón
  const F = entorno();
  conModo(F, conAcciones('new-feature', 'sin-horas', 'Sin horas', {}));
  F.arrancar('s-t10d');
  spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', env: F.env('s-t10d'), input: '', cwd: F.dir });
  assert.ok(!F.log('gates.log').some((l) => /^extra-action/.test(l.name || '') && l.accion === 'harness/time-tracking-start'));
});

test('T11 Clear_AvisoFrenaSiFalla @story-9.15 @ac-11', () => {
  // un canal que la máquina no tiene listo (slack sin su webhook): el aviso no sale y la corrida sigue abierta
  const E = entorno({ perfil: perfilOrg({ ...TODO, notify: { channels: ['slack'] } }) });
  conModo(E, conAcciones('new-feature', 'aviso', 'Aviso', { 'prepare-commit.after': [h('notify-run-closed', true)] }));
  E.arrancar('s-t11');
  const m = E.leer('s-t11');
  const r = E.correr('marker.js', ['clear'], 's-t11', { TYCON_SLACK_WEBHOOK_URL: '' });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /el aviso del cierre no salió: [^\n]+; la corrida sigue abierta/);
  assert.ok(fs.existsSync(E.activo('s-t11')), 'el marcador sigue');
  const todo = textosDe(E.estado());
  assert.doesNotMatch(todo, /"name":"run-close"/, 'la ejecución no figura cerrada');
  assert.equal(fs.existsSync(path.join(m.runDir, 'marker-dump.json')), false);
  // dos canales, uno falla: salió, y el que falló queda anotado
  const ML = require(path.join(SCRIPTS, 'lib', 'marker-lifecycle.js'));
  const dos = { canalesListos: () => ({ canales: ['a', 'b'], fallidos: [], problema: null }), avisar: ({ canales }) => ({ resultados: canales.map((c) => ({ canal: c, entregado: c === 'a', motivo: c === 'b' ? 'se cayó' : null })) }) };
  const r2 = ML.mandarAvisoDelCierre({ texto: 'x', notify: dos });
  assert.equal(r2.salio, true);
  assert.deepEqual(r2.fallidos, ['b: se cayó']);
  // sin ningún canal listo y sin problema: es la máquina que lo apaga
  const r3 = ML.mandarAvisoDelCierre({ texto: 'x', notify: { canalesListos: () => ({ canales: [], fallidos: [], problema: null }), avisar: () => assert.fail('no manda') } });
  assert.equal(r3.salio, false);
  assert.equal(r3.maquina, true);
});

test('T11b Clear_AvisoFrenaSiFalla_SegundoClear @story-9.15 @ac-11', async () => {
  const canal = await canalDeMentira();
  const E = entorno({ perfil: PERFIL_SLACK() });
  conWebhook(E, canal.url);
  conModo(E, conAcciones('new-feature', 'aviso-frena', 'Aviso frena', { 'prepare-commit.after': [h('notify-run-closed', true)] }));
  E.arrancar('s-t11b');
  const m = E.leer('s-t11b');
  // el canal contesta 500: no sale, no se escribe nada y la corrida sigue abierta
  canal.contestar(500);
  let r = E.correr('marker.js', ['clear'], 's-t11b');
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /el aviso del cierre no salió: fallaron todos los canales \(slack: slack contestó 500\); la corrida sigue abierta/);
  assert.ok(fs.existsSync(E.activo('s-t11b')));
  assert.equal(cierres(E, 's-t11b').length, 0, 'la ejecución no figura cerrada');
  assert.equal(volcados(E).length, 0, 'sin volcado');
  const res = JSON.parse(fs.readFileSync(path.join(m.runDir, 'extra-actions.json'), 'utf8'));
  assert.equal(res.momentos['prepare-commit.after']['harness/notify-run-closed'].resultado, 'falla');
  assert.match(res.momentos['prepare-commit.after']['harness/notify-run-closed'].motivo, /slack contestó 500/, 'el canal que falló queda anotado');
  // el canal anda: el segundo `clear` cierra, con un solo aviso y un solo volcado
  canal.contestar(200);
  r = E.correr('marker.js', ['clear'], 's-t11b');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(E.activo('s-t11b')), 'el marcador se borró');
  assert.equal(cierres(E, 's-t11b').length, 1, 'la ejecución figura cerrada una vez');
  assert.equal(volcados(E).length, 1, `un solo volcado: ${volcados(E).join(', ')}`);
  assert.equal(canal.enviados().filter((x) => /9\.9/.test(x.cuerpo)).length, 2, 'el intento que falló y el que salió; el cierre no lo repite');
  assert.equal(E.log('gates.log').filter((l) => l.name === 'extra-action-ok' && l.accion === 'harness/notify-run-closed').length, 1);
});

// --- la máquina contra el modo ----------------------------------------------------------------------------------------

test('T12 Maquina_GanaSinFrenar @story-9.15 @ac-12', () => {
  const m = marcador({ 'start.after': [h('time-tracking-start'), h('work-item-activate')], 'prepare-commit.after': [h('notify-run-closed')] });
  const { renglones, log } = conLog();
  assert.equal(EA().startPartApplies({ marker: m, part: 'time-tracking', hoy: false, env: ambiente({ TYCON_TIME_TRACKING: 'none' }), log }), false);
  const off = renglones.filter((l) => l.name === 'extra-action-machine-off');
  assert.equal(off.length, 1);
  assert.equal(off[0].accion, 'harness/time-tracking-start');
  assert.match(off[0].motivo, /TYCON_TIME_TRACKING=none/);
  // la llave vieja escrita en el archivo de la máquina también la apaga (H2)
  const r2 = conLog();
  assert.equal(EA().startPartApplies({ marker: marcador({ 'start.after': [h('time-tracking-start')] }), part: 'time-tracking', hoy: false, env: ambiente({ casa: casaCon({ integrations: { clockify: false } }) }), log: r2.log }), false);
  assert.match(r2.renglones.find((l) => l.name === 'extra-action-machine-off').motivo, /integrations\.clockify/);
  // y la llave nueva en «none» en el archivo de la máquina
  const r2b = conLog();
  assert.equal(EA().startPartApplies({ marker: marcador({ 'start.after': [h('time-tracking-start')] }), part: 'time-tracking', hoy: false, env: ambiente({ casa: casaCon({ integrations: { timeTracking: 'none' } }) }), log: r2b.log }), false);
  assert.match(r2b.renglones.find((l) => l.name === 'extra-action-machine-off').motivo, /integrations\.timeTracking: "none" en la configuración de esta máquina/);
  // con las dos claves en el archivo, se nombra la que apaga, no la vieja que prende
  const r2e = conLog();
  EA().startPartApplies({ marker: marcador({ 'start.after': [h('time-tracking-start')] }), part: 'time-tracking', hoy: false, env: ambiente({ casa: casaCon({ integrations: { timeTracking: 'none', clockify: true } }) }), log: r2e.log });
  assert.equal(r2e.renglones.find((l) => l.name === 'extra-action-machine-off').motivo, 'integrations.timeTracking: "none" en la configuración de esta máquina');
  // una variable con la herramienta en «none» y un valor que no es de los conocidos sale por su nombre, no por su valor
  assert.equal(EA().apagadoDeHoras({ env: ambiente({ perfil: perfilOrg({}), TYCON_CLOCKIFY: 'secreto-raro' }) }), 'la variable TYCON_CLOCKIFY de esta máquina');
  assert.equal(EA().apagadoDeHoras({ env: ambiente({ perfil: perfilOrg({}), TYCON_TIME_TRACKING: 'none' }) }), 'TYCON_TIME_TRACKING=none');
  // un archivo de la máquina que no se lee: se dice con un texto fijo, sin la ruta (el detalle va a la salida de error)
  const rota = casaCon();
  const archivoRoto = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js')).rutaMaquina(rota);
  fs.mkdirSync(path.dirname(archivoRoto), { recursive: true });
  fs.writeFileSync(archivoRoto, '{roto');
  const r2d = conLog();
  assert.equal(EA().startPartApplies({ marker: marcador({ 'start.after': [h('time-tracking-start')] }), part: 'time-tracking', hoy: false, env: ambiente({ casa: rota }), log: r2d.log }), false);
  const motivoRoto = r2d.renglones.find((l) => l.name === 'extra-action-machine-off').motivo;
  assert.equal(motivoRoto, 'la configuración de esta máquina no se puede leer');
  // y sin la herramienta en el perfil, con «frena si falla», la falla tampoco lleva la ruta
  const fr = EA().timeToolFor({ marker: marcador({ 'start.after': [h('time-tracking-start', true)] }), env: ambiente({ casa: rota, perfil: perfilOrg({ platform: TODO.platform, notify: TODO.notify }) }) });
  assert.equal(fr.herramienta, null);
  assert.match(fr.falla, /no pude leer lo que eligió la organización: la configuración de esta máquina no se puede leer$/);
  assert.ok(!fr.falla.includes(rota), 'sin la ruta de la máquina');
  const av = EA().harnessAvailability({ env: ambiente({ casa: rota, perfil: perfilOrg({}) }) });
  assert.equal(av['time-tracking-start'].motivo, 'no pude leer lo que eligió la organización: la configuración de esta máquina no se puede leer');
  // la línea de `ado-mark-active` con la plataforma apagada se reconoce por el texto de tycon-config.js
  const TCfg = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'));
  assert.equal(EA().adoOffOnMachine({ line: `ado-mark-active: ${TCfg.comoSePrende('ado')}; sigo` }), true);
  assert.equal(EA().adoOffOnMachine({ line: 'ado-mark-active: la capa de plataforma no contestó (x); sigo' }), false);
  // la sesión rechazada por la plataforma es una falla, no la máquina que la apaga
  assert.equal(EA().adoOffOnMachine({ reason: 'sin_credencial', line: 'ado-mark-active: Azure DevOps no aceptó la sesión de az de esta máquina (az login); sigo' }), false);
  // la tarjeta en una máquina sin la plataforma, y el aviso sin canal listo
  const r3 = conLog();
  EA().harnessOutcome({ marker: m, id: 'work-item-activate', resultado: 'machine-off', motivo: 'Azure DevOps apagado en esta máquina', log: r3.log });
  EA().harnessOutcome({ marker: m, id: 'notify-run-closed', resultado: 'machine-off', motivo: 'ningún canal de aviso listo en esta máquina', log: r3.log });
  assert.deepEqual(r3.renglones.map((l) => [l.name, l.accion]), [['extra-action-machine-off', 'harness/work-item-activate'], ['extra-action-machine-off', 'harness/notify-run-closed']]);
  // con «frena si falla», la tarjeta apagada es una falla
  const r4 = conLog();
  EA().harnessOutcome({ marker: marcador({ 'start.after': [h('work-item-activate', true)] }), id: 'work-item-activate', resultado: 'machine-off', motivo: 'Azure DevOps apagado en esta máquina', log: r4.log });
  assert.equal(r4.renglones[0].name, 'extra-action-failed');
});

test('T12b Maquina_SinPlataformaNiCanal_ConLosComandos @story-9.15 @ac-12', () => {
  // la tarjeta: `ado-mark-active` en una máquina sin la organización de la plataforma
  const E = entorno({ repo: { workItem: 4242 }, perfil: perfilOrg({ ...TODO, platform: { default: 'azure-devops' } }) });
  conModo(E, conAcciones('new-feature', 'tarjeta-sin-frenar', 'Tarjeta sin frenar', { 'start.after': [h('work-item-activate')] }));
  E.arrancar('s-t12b');
  const r = E.correr('pipeline.js', ['ado-mark-active'], 's-t12b', { TYCON_ADO_ORG: '' });
  const tarjeta = E.log('gates.log').filter((l) => l.name === 'extra-action-machine-off' && l.accion === 'harness/work-item-activate');
  assert.equal(tarjeta.length, 1, r.stdout + r.stderr);
  // el aviso: `clear` con el canal del perfil sin configurar en esta máquina, sin «frena si falla»
  const F = entorno({ perfil: PERFIL_SLACK() });
  conModo(F, conAcciones('new-feature', 'aviso-sin-frenar', 'Aviso sin frenar', { 'prepare-commit.after': [h('notify-run-closed')] }));
  F.arrancar('s-t12c');
  const c = F.correr('marker.js', ['clear'], 's-t12c');
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const aviso = F.log('gates.log').filter((l) => l.name === 'extra-action-machine-off' && l.accion === 'harness/notify-run-closed');
  assert.equal(aviso.length, 1, c.stdout + c.stderr);
  assert.match(aviso[0].motivo, /ningún canal de aviso listo en esta máquina/);
  assert.equal(cierres(F, 's-t12c').length, 1);
});

test('T11c Cierre_AvisoQueNoSalioAntes_SaleConLosRenglones @story-9.15 @ac-11', async () => {
  // con «frena si falla», si el aviso no salió antes del cierre, sale al decir los renglones del cierre, una sola vez
  // (`clear` lo manda antes; esto cubre el camino de respaldo, en un proceso con el estado de la prueba)
  const canal = await canalDeMentira();
  const E = entorno({ perfil: PERFIL_SLACK() });
  conWebhook(E, canal.url);
  conModo(E, conAcciones('new-feature', 'aviso-frena', 'Aviso frena', { 'prepare-commit.after': [h('notify-run-closed', true)] }));
  E.arrancar('s-t11c');
  const m = E.leer('s-t11c');
  const guion = `const L = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'marker-lifecycle.js'))});
const m = JSON.parse(process.argv[1]);
L.decirRenglonesDelCierre(m, {}, m.runDir, { avisoYaSalio: false });`;
  const r = spawnSync(process.execPath, ['-e', guion, JSON.stringify(m)], { encoding: 'utf8', env: E.env('s-t11c'), input: '', cwd: E.dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(canal.enviados().length, 1, `el aviso sale una vez: ${r.stderr}`);
  assert.equal(E.log('gates.log').filter((l) => l.name === 'extra-action-ok' && l.accion === 'harness/notify-run-closed').length, 1);
  // con el aviso ya mandado antes del cierre, no se repite
  const r2 = spawnSync(process.execPath, ['-e', guion.replace('avisoYaSalio: false', 'avisoYaSalio: true'), JSON.stringify(m)], { encoding: 'utf8', env: E.env('s-t11c'), input: '', cwd: E.dir });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(canal.enviados().length, 1, 'no se repite');
});

test('T13 Modo_GanaConFrenar @story-9.15 @ac-13', () => {
  const m = marcador({ 'start.after': [h('time-tracking-start', true)] });
  for (const [k, v] of [['TYCON_TIME_TRACKING', 'none'], ['TYCON_CLOCKIFY', '0']]) {
    const env = ambiente({ [k]: v });
    assert.equal(EA().startPartApplies({ marker: m, part: 'time-tracking', hoy: false, env }), true, `${k}: la parte aparece`);
    const t = EA().timeToolFor({ marker: m, env });
    assert.equal(t.herramienta, 'clockify');
    assert.match(t.texto, new RegExp(`el modo exige Abrir el registro de horas: ${k}=${v} no lo apaga`));
  }
  // la llave vieja del archivo de la máquina tampoco la reemplaza (H2)
  const leg = EA().timeToolFor({ marker: m, env: ambiente({ casa: casaCon({ integrations: { clockify: false } }) }) });
  assert.equal(leg.herramienta, 'clockify');
  // ni la llave nueva en «none» en ese archivo
  const nueva = EA().timeToolFor({ marker: m, env: ambiente({ casa: casaCon({ integrations: { timeTracking: 'none' } }) }) });
  assert.equal(nueva.herramienta, 'clockify');
  assert.match(nueva.texto, /integrations\.timeTracking: "none" en la configuración de esta máquina no lo apaga/);
  // sin herramienta en el perfil: no disponible, y con «frena si falla» es una falla
  const sin = EA().timeToolFor({ marker: m, env: ambiente({ perfil: perfilOrg({}) }) });
  assert.equal(sin.herramienta, null);
  assert.match(sin.falla, /la organización no eligió herramienta de horas/);
  // sin registro, como hoy
  assert.equal(EA().timeToolFor({ marker: marcador({}, { sinModo: true }), env: ambiente() }), null);
  // la casilla del comentario no tiene «frena si falla»: la máquina gana
  const SCW = require(path.join(SCRIPTS, 'lib', 'status-comment-writer.js'));
  const { renglones, log } = conLog();
  assert.equal(SCW.apagado({ env: ambiente({ TYCON_STATUS_COMMENT: '0' }), marker: marcador({}, { statusComment: true }), log }), 'TYCON_STATUS_COMMENT=0');
  assert.equal(renglones.filter((l) => l.name === 'extra-action-machine-off').length, 1);
});

test('T15 StatusComment_LeeElModo @story-9.15 @ac-15', () => {
  const SCW = require(path.join(SCRIPTS, 'lib', 'status-comment-writer.js'));
  const on = perfilOrg(TODO, { status_comment: 'on' });
  const off = perfilOrg(TODO, { status_comment: 'off' });
  assert.ok(SCW.apagado({ env: ambiente({ perfil: on }), marker: marcador({}, { statusComment: false }) }), 'el modo lo apaga');
  assert.equal(SCW.apagado({ env: ambiente({ perfil: off }), marker: marcador({}, { statusComment: true }) }), null, 'el modo lo prende aunque el perfil no');
  assert.ok(SCW.apagado({ env: ambiente({ perfil: on, casa: casaCon({ pipeline: { status_comment: 'off' } }) }), marker: marcador({}, { statusComment: true }) }), 'la máquina lo apaga');
  assert.ok(SCW.apagado({ env: ambiente({ perfil: off }), marker: marcador({}, { sinModo: true }) }), 'sin registro, lo de hoy');
  assert.equal(SCW.apagado({ env: ambiente({ perfil: on }), marker: marcador({}, { sinModo: true }) }), null);
  assert.equal(EA().statusCommentOf(marcador({}, { sinModo: true })), null);
});

// --- cerrar lo que se abrió --------------------------------------------------------------------------------------------

test('T16 Cierre_SoloLoQueSeAbrio @story-9.15 @ac-16', () => {
  const sin = entorno();
  conModo(sin, conAcciones('new-feature', 'sin-horas', 'Sin horas', {}));
  sin.arrancar('s-t16a');
  let r = EA().harnessForStory({ storyPath: sin.story });
  assert.equal(r.cerrarHoras, false);
  assert.match(r.lineas.join('\n'), /el modo Sin horas no abrió el registro de horas: no hay nada que cerrar/);
  const out = sin.correr('pipeline.js', ['work-signal', 'stop', '--story', sin.story, '--repo', sin.dir], 's-t16a');
  assert.match(out.stdout + out.stderr, /no abrió el registro de horas/);
  const con = entorno();
  conModo(con, conAcciones('new-feature', 'con-horas', 'Con horas', { 'start.after': [h('time-tracking-start')] }));
  con.arrancar('s-t16b');
  r = EA().harnessForStory({ storyPath: con.story });
  assert.equal(r.cerrarHoras, true);
  assert.deepEqual(r.lineas, []);
  // el modo decide sólo las horas: la tarjeta se cierra como hoy, traiga o no `work-item-activate`
  assert.deepEqual(Object.keys(r).sort(), ['cerrarHoras', 'lineas']);
  // con tandas: una sin constancia cierra como hoy y lo dice; sin ninguna constancia, como hoy y callado
  const T = repoDePrueba({ pipelines: ['a', 'b'] });
  r = EA().harnessForStory({ storyPath: T.story });
  assert.equal(r.cerrarHoras, true);
  assert.deepEqual(r.lineas, [], 'sin registro en ninguna tanda, como hoy');
  const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
  const lugar = RM.stampPath({ storyPath: sin.story });
  const lugarT = RM.stampPath({ storyPath: T.story, tanda: 'a' });
  fs.mkdirSync(path.dirname(lugarT.file), { recursive: true });
  const c = JSON.parse(fs.readFileSync(lugar.file, 'utf8'));
  fs.writeFileSync(lugarT.file, JSON.stringify({ ...c, historia: lugarT.rel, tanda: 'a' }));
  r = EA().harnessForStory({ storyPath: T.story });
  assert.equal(r.cerrarHoras, true);
  assert.match(r.lineas.join('\n'), /tanda b/);
  // dos tandas de modos distintos, cada una con su registro y su constancia de verdad (la que deja `sync` del marcador):
  // si una abrió el registro de horas, se cierran; si ninguna, no
  const modos = {
    'con-horas': conAcciones('new-feature', 'con-horas', 'Con horas', { 'start.after': [h('time-tracking-start')] }),
    'sin-horas': conAcciones('new-feature', 'sin-horas', 'Sin horas', {}),
  };
  const dosTandas = (nombreA, nombreB) => {
    const W = entorno({ repo: { pipelines: ['a', 'b'] } });
    const tree = arbol(modos);
    for (const [tanda, nombre] of [['a', nombreA], ['b', nombreB]]) {
      elegir({ casa: W.casa, dir: W.dir, tree, nombre, tanda });
      RM.sync({ stepScheme: S.SCHEME, repoPath: W.dir, storyPath: W.story, batch: tanda, stepsCompleted: [], stepsPending: [] }, { casa: W.casa, log: () => {} });
    }
    return W;
  };
  const D = dosTandas('Con horas', 'Sin horas');
  r = EA().harnessForStory({ storyPath: D.story });
  assert.deepEqual(r, { cerrarHoras: true, lineas: [] }, 'una tanda abrió el registro de horas');
  const N = dosTandas('Sin horas', 'Sin horas');
  r = EA().harnessForStory({ storyPath: N.story });
  assert.equal(r.cerrarHoras, false, `ninguna tanda lo abrió: ${r.lineas.join(' · ')}`);
});

// --- la guía, el renglón del pedido y sin registro ----------------------------------------------------------------------

test('T17 Guia_LasDelArnesYLoQueNo @story-9.15 @ac-17', () => {
  const es = fs.readFileSync(path.join(RAIZ, 'guides', 'extra-actions.md'), 'utf8');
  const en = fs.readFileSync(path.join(RAIZ, 'guides', 'extra-actions.en.md'), 'utf8');
  assert.match(es, /^## Las acciones del arnés/m);
  assert.match(es, /^## Lo que no es una acción/m);
  for (const a of EA().HARNESS_ACTIONS) { assert.ok(es.includes(a.ref), `${a.ref} en la guía`); assert.ok(en.includes(a.ref), `${a.ref} en la guía en inglés`); }
  for (const t of ['status_comment', 'frena si falla']) assert.ok(es.includes(t), t);
  for (const t of ['Crear la tarjeta', 'Cerrar la tarjeta y las horas', 'Compilar SQL', 'Formularios sin pruebas', 'La memoria del proyecto', 'Los ganchos de sesión', 'Los avisos de firmas, de la CI y de la coordinadora']) assert.ok(es.includes(t), `«${t}» en «Lo que no es una acción»`);
  assert.match(en, /^## The harness actions/m);
  assert.match(en, /^## What is not an action/m);
  for (const t of ['Creating the card', 'Closing the card and the hours', 'Compiling SQL', 'Forms without tests', 'The project memory', 'Session hooks', 'Notices for signatures, CI and the coordinator']) assert.ok(en.includes(t), `«${t}» en «What is not an action»`);
});

test('T18 PrLine_ApagadasEnLaMaquina @story-9.15 @ac-18', () => {
  const E = entorno();
  conModo(E, conAcciones('new-feature', 'horas', 'Horas', { 'start.after': [h('time-tracking-start'), h('work-item-activate')] }));
  const estado = E.estado();
  fs.mkdirSync(estado, { recursive: true });
  const base = { repo: E.dir, tanda: null, paso: 'start', momento: 'after' };
  const renglones = [
    { name: 'extra-action-machine-off', status: 'warning', ...base, rama: E.rama, accion: 'harness/time-tracking-start', nombre: 'Abrir el registro de horas', motivo: 'TYCON_TIME_TRACKING=none' },
    { name: 'extra-action-machine-off', status: 'warning', ...base, rama: 'otra', accion: 'harness/work-item-activate', nombre: 'Pasar la tarjeta a activa', motivo: 'Azure DevOps apagado en esta máquina' },
    { name: 'extra-action-failed', status: 'warning', ...base, rama: E.rama, accion: 'harness/work-item-activate', nombre: 'Pasar la tarjeta a activa', motivo: 'la tarjeta no existe' },
  ];
  fs.appendFileSync(path.join(estado, 'gates.log'), renglones.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const r = E.correr(path.join('..', '..', '..', 'scripts', 'lib', 'work-mode-choice.js'), ['pr-line', '--repo', E.dir], 's-t18');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Acciones extra apagadas en esta máquina: Abrir el registro de horas \(TYCON_TIME_TRACKING=none\)/);
  assert.match(r.stdout, /Acciones extra que no se pudieron hacer: Pasar la tarjeta a activa \(después de Arranque\): la tarjeta no existe/);
  assert.doesNotMatch(r.stdout, /apagadas en esta máquina: Pasar la tarjeta/, 'nada por la otra rama');
});

test('T19 SinRegistro_ComoHoy @story-9.15 @ac-19', () => {
  const m = marcador({}, { sinModo: true });
  const { renglones, log } = conLog();
  const env = ambiente({ TYCON_TIME_TRACKING: 'none' });
  for (const hoy of [true, false]) {
    assert.equal(EA().startPartApplies({ marker: m, part: 'time-tracking', hoy, env, log }), hoy);
    assert.equal(EA().startPartApplies({ marker: m, part: 'ado', hoy, env, log }), hoy);
  }
  assert.equal(EA().noticeFor({ marker: m }), null);
  assert.equal(EA().statusCommentOf(m), null);
  assert.equal(EA().timeToolFor({ marker: m, env }), null);
  assert.equal(EA().refuseStartWarning({ marker: m, part: 'time-tracking' }), null);
  assert.equal(EA().pendingStop({ marker: m, paso: 'start', momento: 'after' }), null);
  assert.deepEqual(renglones, [], 'ningún renglón nuevo');
  // de punta a punta, sin registro: el Arranque y `next` como hoy, sin renglones de acciones
  const E = entorno({ repo: { workItem: 77 } });
  const r = E.arrancar('s-t19');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const n = JSON.parse(E.correr('pipeline.js', ['next'], 's-t19').stdout);
  assert.deepEqual((n.start_parts || []).map((p) => p.part).sort(), ['ado', 'time-tracking']);
  assert.ok(!E.log('gates.log').some((l) => /^extra-action/.test(l.name || '')));
});
