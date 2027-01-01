'use strict';
// work-priority.test.js — la prioridad de un modo de trabajo (scripts/lib/work-priority.js): la ficha que deja `record`
// por cada cambio y tanda, la de la tarea que todavía no tiene sesión (la deja el gancho del cuadro de la coordinadora),
// la clave del repo (`originOf`) y las tres preguntas (`ofSession`, `ofChange`, `waitingTasks`) con su orden. Todo
// entra apagado: sin fichas, nada cambia. Las fichas las escriben siempre `record` y el gancho con `live: true`, nunca a
// mano: una ficha escrita a mano no prueba que la escriben ellos.
//
// stable-data: sin red; cada prueba arma su casa, su carpeta del perfil y su repo de git en temporales. Las horas son
// relativas al reloj de quien corre (las sesiones vivas son este proceso).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');
// la misma ruta en cualquier forma: en Windows el cartel la escribe con / y node la arma con \
const { slashPath, slashText } = require('./lib/path-forms.js');

const ROOT = path.resolve(__dirname, '..', '..');
const WMC = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const HOOK = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const SCRIPTS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
const { modesOff } = require(path.join(SCRIPTS, 'tests', 'lib', 'mode-run.js'));
const stateDir = (casa) => require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
const WP_PATH = path.join(ROOT, 'scripts', 'lib', 'work-priority.js');
const WP = () => require(WP_PATH);

const AHORA = Date.now();
const MIN = 60000;
const HORA = 60 * MIN;
const HERRAMIENTA = { pid: 4242, inicio: 'x' };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (pre) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), pre)); temps.push(d); return d; };

const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
const ENV_GIT = sinGitDelPadre();
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** Un repo en `rama`, con `origin` local para la base y, si se pide, la dirección de `origin` cambiada a `url`. */
function repo({ rama = 'wt/a', url = 'https://github.com/Acme/Widgets.git' } = {}) {
  const origin = tmp('wp-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('wp-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'README.md'), 'hola\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'fetch', '-q', 'origin');
  git(dir, 'checkout', '-q', '-b', rama);
  if (url === null) git(dir, 'remote', 'remove', 'origin');
  else git(dir, 'remote', 'set-url', 'origin', url);
  return fs.realpathSync(dir);
}

/** Una carpeta del perfil con `work_modes` (sin sección: los cuatro de fábrica). */
function perfil(work_modes) {
  const dir = tmp('wp-tree-');
  escribirPerfil(dir, work_modes);
  return dir;
}
function escribirPerfil(dir, work_modes) {
  if (!work_modes) return;
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
  }, null, 2));
}
const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));

/** Una casa con sesiones vivas (este proceso) o muertas, como las anota Claude Code. */
function casa({ vivas = [], muertas = [] } = {}) {
  const home = tmp('wp-casa-');
  const dir = path.join(home, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const muerto = deadPid();
  for (const sid of vivas) fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name: sid, nameSource: 'user', status: 'idle', cwd: home }));
  for (const sid of muertas) fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ pid: muerto, sessionId: sid, name: sid, nameSource: 'user', status: 'idle', cwd: home }));
  return home;
}

/** El click de la persona en el cuadro, anotado como lo anota el gancho (la respuesta real del cuadro). */
function clickear(home, sesion, pregunta, respuesta, ahora) {
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(pregunta + respuesta).slice(0, 6)}`, tool_response: { answers: { [pregunta]: respuesta } } };
  const rs = HOOK.registrosDe(evento, { ahora });
  for (const r of rs) oa.anotar(home, { ...r, herramienta: HERRAMIENTA });
  return rs;
}
const base = (o) => ({ live: true, presencia: null, ...o });
/** Pide el cuadro, lo contesta y registra, como el arnés con los modos prendidos. */
function elegir({ home, dir, tree, sesion = 'ses-1', tanda = null, respuesta = 'Urgencia', ahora = AHORA, sesionDeTrabajo }) {
  const cambio = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const c = WMC.askFor(base({ casa: home, tree, sesion, cambio, tanda, ahora }));
  clickear(home, sesion, c.pregunta, respuesta, ahora - MIN);
  return WMC.record(base({ casa: home, repo: dir, tree, sesion, cambio, tanda, ahora, ...(sesionDeTrabajo ? { sesionDeTrabajo } : {}) }));
}
const vigentes = (home) => path.join(stateDir(home), 'work-mode-choices', 'vigentes');
const fichas = (home) => { try { return fs.readdirSync(vigentes(home)).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(vigentes(home), f), 'utf8'))); } catch (_) { return []; } };
const tareas = (home) => path.join(stateDir(home), 'work-mode-choices', 'tareas');
const CLAVES_FICHA = ['version', 'origen', 'cambio', 'tanda', 'sesion', 'modo', 'nombre', 'prioridad', 'en', 'registro', 'carpeta'];
const CLAVES_TAREA = ['version', 'id', 'encargo', 'modo', 'nombre', 'prioridad', 'desde', 'coordinadora'];

test('T1 WorkPriority_SinFichas_ComoHoy @story-9.12 @ac-1', (t) => {
  modesOff(t);
  const home = casa({ vivas: ['ses-1'] });
  const wp = WP();
  const sin = wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA });
  assert.equal(sin.prioridad, false);
  assert.equal(sin.problema, null, 'sin carpeta de fichas no hay nada que no se pudo leer');
  assert.equal(wp.ofChange({ casa: home, origen: 'github.com/acme/widgets', rama: 'wt/a', now: AHORA }).prioridad, false);
  assert.deepEqual(wp.waitingTasks({ casa: home, now: AHORA, coordinadora: 'coord-1' }), []);
  assert.equal(wp.anyPriority({ casa: home, now: AHORA }), false, 'sin fichas, nadie arma el estado para mirar prioridades');
  // 🔴 mutación: tomar una ficha ilegible como «no hay prioridad» calla lo que no se pudo leer
  fs.mkdirSync(vigentes(home), { recursive: true });
  fs.writeFileSync(path.join(vigentes(home), 'rota.json'), '{ no es json');
  assert.equal(wp.anyPriority({ casa: home, now: AHORA }), true, 'una ficha ilegible no es «sin prioridad»: los lectores dicen lo que no pudieron leer');
  fs.rmSync(path.join(vigentes(home), 'rota.json'));
  // lo mismo con la ficha de una tarea sin abrir
  fs.mkdirSync(tareas(home), { recursive: true });
  fs.writeFileSync(path.join(tareas(home), 'rota.json'), '{ no es json');
  assert.equal(wp.anyPriority({ casa: home, now: AHORA }), true, 'una tarea ilegible tampoco es «sin prioridad»');
  fs.rmSync(path.join(tareas(home), 'rota.json'));
  // el orden sin ninguna con prioridad es el que ya tenían
  const xs = [{ sid: 'b' }, { sid: 'a' }, { sid: 'c' }];
  assert.deepEqual(wp.order(xs, () => null).map((x) => x.sid), ['b', 'a', 'c']);
  // sin fechas: `record` con el LIVE de verdad no escribe registro ni ficha
  const dir = repo();
  const r = WMC.record({ casa: home, repo: dir, tree: perfil(), sesion: 'ses-1', live: WMC.LIVE });
  assert.equal(r.ok, false);
  assert.equal(WMC.LIVE, false, 'sin fechas, los modos están apagados');
  assert.equal(fichas(home).length, 0);
  // el renglón del pedido de un registro sin prioridad no cambia
  const home2 = casa({ vivas: ['ses-1'] });
  const dir2 = repo();
  assert.equal(elegir({ home: home2, dir: dir2, tree: perfil(), respuesta: 'Mejora' }).ok, true);
  const linea = WMC.prLine({ repo: dir2, casa: home2 }).lines[0];
  assert.match(linea, /^Modo de trabajo: Mejora · eligió Dev Uno \(click\) · /);
  assert.doesNotMatch(linea, /prioridad/);
});

test('T2 WorkPriority_Record_DejaLaFicha @story-9.12 @ac-2', () => {
  const home = casa({ vivas: ['ses-1'] });
  const dir = repo();
  const tree = perfil();
  const r = elegir({ home, dir, tree });
  assert.equal(r.ok, true, r.motivo);
  const [f] = fichas(home);
  assert.deepEqual(Object.keys(f), CLAVES_FICHA, 'la ficha con todas sus claves, en orden');
  assert.equal(f.version, 1);
  assert.equal(f.origen, 'github.com/acme/widgets', 'sin usuario ni clave, en minúsculas');
  assert.equal(f.cambio, 'wt/a');
  assert.equal(f.tanda, null);
  assert.equal(f.sesion, 'ses-1');
  assert.equal(f.modo, 'urgent');
  assert.equal(f.nombre, 'Urgencia');
  assert.equal(f.prioridad, true);
  assert.equal(f.en, r.registro.en);
  assert.equal(f.registro, path.basename(r.archivo));
  assert.equal(f.carpeta, dir);
  const nombre = fs.readdirSync(vigentes(home))[0];
  assert.equal(nombre, `${sha(`github.com/acme/widgets\nwt/a\n`).slice(0, 16)}.json`, 'la huella: origen, cambio y tanda');
  assert.ok(!fs.readdirSync(vigentes(home)).some((x) => x.endsWith('.tmp')), 'escrita entera: no queda el temporal');
  // un record que no escribe registro (cuadro sin respuesta) no toca la ficha
  const home2 = casa({ vivas: ['ses-2'] });
  const dir2 = repo({ rama: 'wt/b' });
  const sin = WMC.record(base({ casa: home2, repo: dir2, tree, sesion: 'ses-2', ahora: AHORA }));
  assert.equal(sin.ok, false);
  assert.equal(fichas(home2).length, 0, 'sin registro, ninguna ficha');
  // camino corto pedido para otra sesión (adhoc set --for-session): la ficha nombra a la sesión destino y su carpeta,
  // no a la que corre el comando ni la carpeta del proceso (revisión del plan, H4)
  const { modoAlAbrir } = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const home3 = casa({ vivas: ['coord-1', 'destino-1'] });
  const dir3 = repo({ rama: 'wt/destino' });
  const c = WMC.askFor(base({ casa: home3, tree, sesion: 'coord-1', cambio: 'wt/destino', ahora: AHORA }));
  clickear(home3, 'coord-1', c.pregunta, 'Urgencia', AHORA - MIN);
  const prendido = { LIVE: true, atEntry: (o) => WMC.atEntry({ ...o, casa: home3, tree, ahora: AHORA, presencia: null, live: true }) };
  const m = modoAlAbrir({ WMC: prendido, repo: dir3, quienLlama: 'coord-1', destino: 'destino-1' });
  assert.equal(m.ok, true, m.motivo);
  const [g] = fichas(home3);
  assert.equal(g.sesion, 'destino-1', 'la ficha es de la sesión que trabaja el cambio');
  assert.equal(g.cambio, 'wt/destino');
  assert.equal(g.carpeta, dir3);
  assert.equal(WP().ofSession({ casa: home3, sid: 'destino-1', now: AHORA }).prioridad, true);
  assert.equal(WP().ofSession({ casa: home3, sid: 'coord-1', now: AHORA }).prioridad, false);
});

test('T3 WorkPriority_SegundoRegistro_Reemplaza @story-9.12 @ac-3', () => {
  const home = casa({ vivas: ['ses-1'] });
  const dir = repo();
  const tree = perfil();
  assert.equal(elegir({ home, dir, tree, respuesta: 'Cambio chico', ahora: AHORA - 30 * MIN }).ok, true);
  assert.equal(elegir({ home, dir, tree, respuesta: 'Urgencia', ahora: AHORA - 20 * MIN }).ok, true);
  assert.equal(elegir({ home, dir, tree, tanda: '2', respuesta: 'Mejora', ahora: AHORA - 10 * MIN }).ok, true);
  const fs2 = fichas(home);
  assert.equal(fs2.length, 2, 'una ficha por tanda');
  assert.equal(fs2.find((f) => f.tanda === null).nombre, 'Urgencia', 'el segundo registro de la tanda reemplaza al primero');
  assert.equal(fs2.find((f) => f.tanda === '2').nombre, 'Mejora');
  const c = WP().ofChange({ casa: home, origen: 'github.com/acme/widgets', rama: 'wt/a', now: AHORA });
  assert.equal(c.nombre, 'Mejora', 'con varias tandas vale la de la elección más reciente');
  assert.equal(c.prioridad, false);
});

test('T4 StoryGate_FichasDePrioridad_Frena @story-9.12 @ac-4', () => {
  const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  const home = tmp('wp-gate-');
  const archivo = path.join(stateDir(home), 'work-mode-choices', 'vigentes', 'x.json');
  const tarea = path.join(stateDir(home), 'work-mode-choices', 'tareas', 'y.json');
  for (const f of [archivo, tarea]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}\n'); }
  for (const p of [archivo, tarea]) assert.equal(gate.signedRecordKind(p), 'work-mode-choices', p);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.TYCON_HOME;
  const out = (r) => `${r.stdout || ''}${r.stderr || ''}`;
  const frenado = (r) => r.status === 2 || /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(out(r));
  // el mismo cartel que una elección pendiente en la misma carpeta del estado (la ruta es lo único que cambia)
  const pendiente = path.join(stateDir(home), 'work-mode-choices', 'pending', 'p.json');
  fs.mkdirSync(path.dirname(pendiente), { recursive: true });
  fs.writeFileSync(pendiente, '{}\n');
  const intento = (herramienta, f) => spawnSync(process.execPath, [path.join(SCRIPTS, 'on-story-gate.js')], { input: JSON.stringify({ session_id: 's-wp', tool_name: herramienta, cwd: home, tool_input: { file_path: f, content: '{"prioridad":true}', old_string: '{}', new_string: '{"prioridad":true}' } }), env, encoding: 'utf8', cwd: home });
  for (const herramienta of ['Edit', 'Write']) {
    const de95 = slashText(out(intento(herramienta, pendiente))).split(slashPath(pendiente)).join('<ruta>');
    for (const f of [archivo, tarea]) {
      const r = intento(herramienta, f);
      assert.ok(frenado(r), `${herramienta} no frenó\n${out(r)}`);
      assert.equal(slashText(out(r)).split(slashPath(f)).join('<ruta>'), de95, `${herramienta}: el cartel de la carpeta de las elecciones`);
    }
  }
  const q = (p) => `'${p.split("'").join("'\\''")}'`;
  for (const cmd of [`echo '{"prioridad":true}' > ${q(archivo)}`, `mv ${q(archivo)} ${q(path.join(home, 'z.json'))}`, `rm ${q(archivo)}`]) {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { input: JSON.stringify({ session_id: 's-wp', tool_name: 'Bash', cwd: home, tool_input: { command: cmd } }), env, encoding: 'utf8', cwd: home });
    assert.ok(frenado(r), `no frenó: ${cmd}\n${out(r)}`);
  }
  assert.equal(fs.readFileSync(archivo, 'utf8'), '{}\n', 'nada cambió');
});

test('T5 WorkPriority_CualquierModo @story-9.12 @ac-5', () => {
  const home = casa({ vivas: ['ses-1', 'ses-2', 'ses-3'] });
  const hotfix = { ...fabrica('improvement'), id: 'hotfix-nocturno', name: 'Hotfix nocturno', priority: true };
  const tree = perfil({ 'hotfix-nocturno': hotfix, urgent: { ...fabrica('urgent'), priority: false } });
  const a = repo({ rama: 'wt/hotfix' });
  const b = repo({ rama: 'wt/urgente' });
  assert.equal(elegir({ home, dir: a, tree, sesion: 'ses-1', respuesta: 'Hotfix nocturno' }).ok, true);
  assert.equal(elegir({ home, dir: b, tree, sesion: 'ses-2', respuesta: 'Urgencia' }).ok, true);
  const wp = WP();
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA }).prioridad, true, 'la prioridad es de cualquier modo');
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-2', now: AHORA }).prioridad, false, 'Urgencia sin prioridad en esta organización');
  // un cambio posterior del modo en el perfil no cambia la ficha ya escrita
  escribirPerfil(tree, { 'hotfix-nocturno': { ...hotfix, priority: false }, urgent: { ...fabrica('urgent'), priority: false } });
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA }).prioridad, true);
  // sin origin: la ficha vale para la sesión, pero ningún pedido la encuentra (con el modo de nuevo con prioridad)
  escribirPerfil(tree, { 'hotfix-nocturno': hotfix, urgent: { ...fabrica('urgent'), priority: false } });
  const sinOrigin = repo({ rama: 'wt/local', url: null });
  assert.equal(elegir({ home, dir: sinOrigin, tree, sesion: 'ses-3', respuesta: 'Hotfix nocturno' }).ok, true);
  const f = fichas(home).find((x) => x.cambio === 'wt/local');
  assert.equal(f.origen, null);
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-3', now: AHORA }).prioridad, true);
  assert.equal(wp.ofChange({ casa: home, origen: null, rama: 'wt/local', now: AHORA }).prioridad, false);
  // la misma clave del repo desde cada lugar que la arma. Las direcciones con usuario van armadas por partes: enteras
  // en el archivo, el control de publicación las toma por correos
  const con = (usuario, resto) => [usuario, resto].join('@');
  for (const x of ['https://github.com/Acme/Widgets.git', con('git', 'github.com:acme/widgets.git'), `ssh://${con('git', 'github.com/acme/widgets')}`, `https://${con('usuario:clave', 'github.com/acme/widgets')}`, { platform: 'github', org: 'Acme', repo: 'Widgets' }]) {
    assert.equal(wp.originOf(x), 'github.com/acme/widgets', JSON.stringify(x));
  }
  for (const x of ['https://dev.azure.com/Org/My%20Proj/_git/Repo', `https://${con('org', 'dev.azure.com/Org/My%20Proj/_git/Repo')}`, con('git', 'ssh.dev.azure.com:v3/Org/My%20Proj/Repo'), 'https://org.visualstudio.com/My%20Proj/_git/Repo', { platform: 'azure', org: 'Org', project: 'My Proj', repo: 'Repo' }]) {
    assert.equal(wp.originOf(x), 'dev.azure.com/org/my proj/repo', JSON.stringify(x));
  }
  // 🔴 mutación: validar los nombres del repo declarado con el patrón del archivo del equipo deja sin clave a un proyecto o
  // repo con signos que la plataforma admite (paréntesis, «&»): el freno no encuentra la prioridad que `record` anotó
  for (const [u, x] of [['https://dev.azure.com/acme/Proy%20(v2)/_git/Front%26Back', { platform: 'azure', org: 'acme', project: 'Proy (v2)', repo: 'Front&Back' }], [con('git', 'ssh.dev.azure.com:v3/acme/Proy%20(v2)/FrontEnd'), { platform: 'azure', org: 'acme', project: 'Proy (v2)', repo: 'FrontEnd' }]]) {
    assert.ok(wp.originOf(u), u);
    assert.equal(wp.originOf(x), wp.originOf(u), JSON.stringify(x));
  }
  // el repo declarado sin espacios al borde da la clave de su origin; con su servidor, el de GitLab también
  for (const [x, u] of [[{ platform: 'gitlab', host: 'gitlab.acme.test', namespace: 'acme/grupo', repo: 'api' }, 'https://gitlab.acme.test/acme/grupo/api.git'], [{ platform: 'azure', org: 'acme', project: 'Proy', repo: 'Front ' }, 'https://dev.azure.com/acme/Proy/_git/Front']]) {
    assert.ok(wp.originOf(u), u);
    assert.equal(wp.originOf(x), wp.originOf(u), JSON.stringify(x));
  }
  // 🔴 mutación: suponer el servidor por defecto da a un GitLab propio la clave de gitlab.com, la de otro repo
  assert.equal(wp.originOf({ platform: 'gitlab', namespace: 'acme/grupo', repo: 'api' }), null);
  // vacío, no texto, plataforma desconocida o una «/» donde la forma no separa partes: sin clave, nunca la de otro repo
  for (const x of [{ platform: 'github', org: '', repo: 'r' }, { platform: 'github', org: ' ', repo: 'r' }, { platform: 'github', org: 5, repo: 'r' }, { platform: 'bitbucket', org: 'a', repo: 'b' }, { platform: 'azure', org: 'acme', project: 'a/b', repo: 'r' }, { platform: 'github', org: 'a/b', repo: 'r' }, { platform: 'gitlab', namespace: 'a//b', repo: 'r' }, { platform: 'gitlab', host: '', namespace: 'a', repo: 'b' }]) {
    assert.equal(wp.originOf(x), null, JSON.stringify(x));
  }
  // la clave no nombra plataformas: el repo de cualquier servidor la tiene, por su servidor y su ruta
  assert.equal(wp.originOf('https://gitlab.com/a/b.git'), 'gitlab.com/a/b');
  // 🔴 mutación: armar la dirección de un repo declarado incompleto da una clave falsa (`…/undefined`)
  for (const x of [null, '', '/tmp/un/repo/local', { platform: 'github', org: 'a' }, { platform: 'azure', org: 'o', repo: 'r' }, { org: 'a', repo: 'b' }]) assert.equal(wp.originOf(x), null, JSON.stringify(x));
  // 🔴 mutación: no reconocer la ssh vieja de visualstudio.com ni la dirección corta sin proyecto deja el cambio sin
  // prioridad en la cola y en el freno, sin decirlo
  for (const x of [con('org', 'vs-ssh.visualstudio.com:v3/Org/My%20Proj/Repo'), `ssh://${con('org', 'vs-ssh.visualstudio.com:22/v3/Org/My%20Proj/Repo')}`]) {
    assert.equal(wp.originOf(x), 'dev.azure.com/org/my proj/repo', JSON.stringify(x));
  }
  for (const x of ['https://dev.azure.com/Org/_git/Repo', 'https://org.visualstudio.com/_git/Repo']) {
    assert.equal(wp.originOf(x), 'dev.azure.com/org/repo/repo', JSON.stringify(x));
  }
});

// 🔴 mutación: mirar sólo las sesiones de Claude Code deja sin prioridad a una sesión de Codex viva.
test('R8 WorkPriority_SesionDeCodex_Viva @story-9.12 @ac-6: una sesión de Codex con actividad reciente cuenta como viva; una vieja, no', () => {
  const home = casa();
  const codexHome = path.join(home, '.codex');
  fs.mkdirSync(codexHome, { recursive: true });
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(codexHome, 'state_1.sqlite'));
  db.exec('CREATE TABLE threads (id TEXT, name TEXT, updated_at_ms INTEGER, source TEXT)');
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)').run('cx-vivo', 'Con Codex', Date.now() - 60000, 'cli');
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)').run('cx-viejo', 'Codex viejo', Date.now() - 4 * HORA, 'cli');
  db.close();
  const wp = WP();
  assert.equal(wp.sesionViva(home, 'cx-vivo'), true);
  assert.equal(wp.sesionViva(home, 'cx-viejo'), false);
  assert.equal(wp.sesionViva(home, 'no-existe'), false);
  // 🔴 mutación: tragar la base de Codex ilegible la confunde con una sesión terminada
  const rota = casa();
  fs.mkdirSync(path.join(rota, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(rota, '.codex', 'state_1.sqlite'), 'no es una base');
  const ps = [];
  assert.equal(wp.sesionViva(rota, 'cx-vivo', ps), false);
  assert.ok(ps.length === 1 && /Codex/.test(ps[0]), JSON.stringify(ps));
});

test('T6 WorkPriority_OfSession_Condiciones @story-9.12 @ac-6', () => {
  const tree = perfil();
  const wp = WP();
  // viva y la carpeta del cambio en su rama: cuenta
  const home = casa({ vivas: ['ses-1'], muertas: ['ses-muerta'] });
  const dir = repo();
  assert.equal(elegir({ home, dir, tree, sesion: 'ses-1' }).ok, true);
  const v = wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA });
  assert.equal(v.prioridad, true);
  assert.equal(v.nombre, 'Urgencia');
  assert.equal(v.modo, 'urgent');
  assert.ok(Math.abs(v.desde - AHORA) < 2000, 'desde es la hora de la elección');
  // muerta: no
  const dir2 = repo({ rama: 'wt/b' });
  assert.equal(elegir({ home, dir: dir2, tree, sesion: 'ses-muerta' }).ok, true);
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-muerta', now: AHORA }).prioridad, false);
  // la carpeta del cambio dejó la rama: no
  git(dir, 'checkout', '-q', '-b', 'otra');
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA }).prioridad, false);
  git(dir, 'checkout', '-q', 'wt/a');
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA }).prioridad, true, 'de vuelta en la rama');
  // de 13 horas: no
  assert.equal(wp.ofSession({ casa: home, sid: 'ses-1', now: AHORA + 13 * HORA }).prioridad, false);
  // con --repo en una carpeta que no es la de la sesión: cuenta igual (revisión del plan, H9)
  const home2 = casa({ vivas: ['ses-x'] });
  const otra = repo({ rama: 'wt/x' });
  assert.equal(elegir({ home: home2, dir: otra, tree, sesion: 'ses-x' }).ok, true);
  assert.equal(wp.ofSession({ casa: home2, sid: 'ses-x', now: AHORA }).prioridad, true);
  // una ficha que no se puede leer: se dice, no cuenta ni frena
  fs.writeFileSync(path.join(vigentes(home2), 'rota.json'), '{ no es json');
  const r = wp.ofSession({ casa: home2, sid: 'ses-x', now: AHORA });
  assert.equal(r.prioridad, true, 'la que se lee sigue contando');
  assert.match(r.problema, /no pude leer fichas de prioridad \(rota\.json/);
  assert.doesNotMatch(r.problema, /ses-x/, 'sin el nombre de la sesión: el mismo texto para todas');
  const home3 = casa({ vivas: ['ses-y'] });
  fs.mkdirSync(vigentes(home3), { recursive: true });
  fs.writeFileSync(path.join(vigentes(home3), 'rota.json'), '{ no es json');
  const r3 = wp.ofSession({ casa: home3, sid: 'ses-y', now: AHORA });
  assert.equal(r3.prioridad, false);
  assert.match(r3.problema, /no pude leer fichas de prioridad/);
});

// 🔴 mutación: sin podar al escribir, las fichas de hace más de 12 horas (y el archivo roto viejo) quedan para siempre.
test('R4 WorkPriority_PodaLasVencidas @story-9.12: al escribir una ficha se borran las vencidas y los archivos rotos viejos', () => {
  const home = casa({ vivas: ['ses-a', 'ses-b'] });
  const tree = perfil();
  const a = repo({ rama: 'wt/a' });
  const b = repo({ rama: 'wt/b' });
  assert.equal(elegir({ home, dir: a, tree, sesion: 'ses-a', ahora: AHORA - 13 * HORA }).ok, true);
  fs.writeFileSync(path.join(vigentes(home), 'rota-vieja.json'), '{ no es json');
  const viejo = new Date(Date.now() - 13 * HORA);
  fs.utimesSync(path.join(vigentes(home), 'rota-vieja.json'), viejo, viejo);
  fs.writeFileSync(path.join(vigentes(home), 'rota-nueva.json'), '{ no es json');
  assert.equal(fs.readdirSync(vigentes(home)).length, 3);
  assert.equal(elegir({ home, dir: b, tree, sesion: 'ses-b', ahora: AHORA }).ok, true);
  const quedan = fs.readdirSync(vigentes(home)).sort();
  assert.equal(quedan.length, 2, quedan.join(', '));
  assert.ok(quedan.includes('rota-nueva.json'), 'la rota reciente queda: puede ser de una escritura en curso');
  assert.equal(WP().ofSession({ casa: home, sid: 'ses-b', now: AHORA }).prioridad, true);
});

// 🔴 mutación: callar la falla de la ficha deja a la sesión creyendo que eligió con prioridad.
test('R5 WorkPriority_FichaSinEscribir_SeDice @story-9.12: si la ficha no se puede escribir, el registro queda y lo dice', () => {
  const home = casa({ vivas: ['ses-f'] });
  const dir = repo({ rama: 'wt/f' });
  fs.mkdirSync(path.dirname(vigentes(home)), { recursive: true });
  fs.writeFileSync(vigentes(home), 'un archivo donde va la carpeta');
  const r = elegir({ home, dir, tree: perfil(), sesion: 'ses-f' });
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.motivo_ficha, /no pude escribir la ficha de la prioridad/);
  // las dos entradas que registran el modo lo muestran
  for (const f of ['skills/tycon-pipeline/scripts/lib/marker-adhoc.js', 'skills/tycon-pipeline/scripts/lib/pipeline-start.js']) {
    assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /motivo_ficha \? ` — \$\{[a-z]+\.motivo_ficha\}: este cambio no tiene prioridad en ningún lado`/, f);
  }
});

// 🔴 mutación: buscar el `.git` sólo en la carpeta de la ficha deja sin prioridad a un cambio registrado desde una subcarpeta.
test('R6 WorkPriority_DesdeUnaSubcarpeta @story-9.12: un cambio registrado desde una subcarpeta del repo tiene prioridad', () => {
  const home = casa({ vivas: ['ses-sub'] });
  const dir = repo({ rama: 'wt/sub' });
  const sub = path.join(dir, 'paquete', 'interno');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(WP().ramaDeCarpeta(sub), 'wt/sub');
  assert.equal(elegir({ home, dir: sub, tree: perfil(), sesion: 'ses-sub' }).ok, true);
  assert.equal(WP().ofSession({ casa: home, sid: 'ses-sub', now: AHORA }).prioridad, true);
});

/** La coordinadora propone, el dev contesta su cuadro y el gancho deja las fichas de las tareas. */
function propuestaContestada({ home, tree, respuestas, ahora }) {
  const p = WMC.proposeModes({ casa: home, tree, sesion: 'coord-1', tasks: respuestas.map((_, i) => ({ task: `encargo ${i}`, mode: 'improvement', why: 'por qué' })), ahora: ahora - MIN, live: true });
  assert.equal(p.ok, true, p.motivo);
  const preguntas = p.cuadros[0].questions.map((q) => q.question);
  const answers = Object.fromEntries(preguntas.map((q, i) => [q, respuestas[i]]).filter(([, r]) => r != null));
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: 'toolu_prop', tool_response: { answers } };
  const rs = HOOK.registrosDe(evento, { ahora });
  for (const r of rs) oa.anotar(home, { ...r, herramienta: HERRAMIENTA });
  HOOK.fichasDeTareas(home, rs, { live: true, tree });
  return p;
}

// 🔴 mutación: seguir de largo sin decir nada cuando el click no deja ficha deja a la tarea sin prioridad en silencio.
test('R7 WorkPriority_ClickSinFicha_LoDice @story-9.12 @ac-7: propuesta ilegible o modo que ya no está: lo dice y espera sin prioridad', () => {
  const home = casa({ vivas: ['coord-1'] });
  const tree = perfil();
  const p = WMC.proposeModes({ casa: home, tree, sesion: 'coord-1', tasks: [{ task: 'encargo 0', mode: 'improvement', why: 'por qué' }, { task: 'encargo 1', mode: 'improvement', why: 'por qué' }], ahora: AHORA - MIN, live: true });
  assert.equal(p.ok, true, p.motivo);
  const [q0, q1] = p.cuadros[0].questions.map((q) => q.question);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: 'toolu_r7', tool_response: { answers: { [q0]: 'Urgencia', [q1]: 'Un modo que no existe' } } };
  const rs = HOOK.registrosDe(evento, { ahora: AHORA });
  for (const r of rs) oa.anotar(home, { ...r, herramienta: HERRAMIENTA });
  // la propuesta de la primera no se puede leer
  fs.writeFileSync(path.join(stateDir(home), 'work-mode-choices', 'proposals', `${p.tareas[0].id}.json`), '{ roto');
  const out = HOOK.fichasDeTareas(home, rs, { live: true, tree });
  assert.equal(out.escritas.length, 0);
  assert.equal(out.problemas.length, 2, out.problemas.join('\n'));
  assert.match(out.problemas[0], new RegExp(`^No pude anotar la prioridad de la tarea ${p.tareas[0].id} \\(su propuesta no se lee: .*\\): espera como una tarea sin prioridad\\.$`));
  assert.match(out.problemas[1], new RegExp(`^No pude anotar la prioridad de la tarea ${p.tareas[1].id} \\(el modo «Un modo que no existe» ya no está entre los activos\\): espera como una tarea sin prioridad\\.$`));
});

test('T7 WorkPriority_WaitingTasks_NoVenceALos30 @story-9.12 @ac-7', () => {
  const home = casa({ vivas: ['coord-1'] });
  const tree = perfil();
  const click = AHORA - 50 * MIN;
  const p = propuestaContestada({ home, tree, respuestas: ['Urgencia', 'Mejora'], ahora: click });
  const archivos = fs.readdirSync(tareas(home)).sort();
  assert.equal(archivos.length, 2);
  const primera = JSON.parse(fs.readFileSync(path.join(tareas(home), `${p.tareas[0].id}.json`), 'utf8'));
  assert.deepEqual(Object.keys(primera), CLAVES_TAREA);
  assert.equal(primera.prioridad, true);
  assert.equal(primera.nombre, 'Urgencia');
  assert.equal(primera.encargo, 'encargo 0');
  assert.equal(primera.coordinadora, 'coord-1');
  assert.equal(Date.parse(primera.desde), click, 'desde es la hora del click');
  const mej = JSON.parse(fs.readFileSync(path.join(tareas(home), `${p.tareas[1].id}.json`), 'utf8'));
  assert.equal(mej.prioridad, false);
  // un cuadro sin respuesta no deja ficha
  const home2 = casa({ vivas: ['coord-1'] });
  propuestaContestada({ home: home2, tree, respuestas: [null], ahora: click });
  assert.ok(!fs.existsSync(tareas(home2)) || fs.readdirSync(tareas(home2)).length === 0);
  const wp = WP();
  // a los 45 minutos siguen las dos, y la elección no venció
  const a45 = wp.waitingTasks({ casa: home, now: click + 45 * MIN, coordinadora: 'coord-1' });
  assert.deepEqual(a45.map((t) => t.id).sort(), p.tareas.map((t) => t.id).sort());
  assert.equal(a45.find((t) => t.id === p.tareas[0].id).prioridad, true);
  assert.equal(a45.find((t) => t.id === p.tareas[0].id).desde, click);
  // a las 13 horas, ninguna
  assert.deepEqual(wp.waitingTasks({ casa: home, now: click + 13 * HORA, coordinadora: 'coord-1' }), []);
  // abrir a los 45 minutos vale (no vence a los 30), y la sesión que arranca registra el modo con ese click (H1)
  const dir = repo({ rama: 'wt/urgente' });
  const o = WMC.openChoice({ casa: home, tarea: p.tareas[0].id, coordinadora: 'coord-1', name: 'S1', cwd: dir, ahora: click + 45 * MIN, live: true });
  assert.equal(o.ok, true, o.motivo);
  assert.equal(JSON.parse(fs.readFileSync(o.pendiente, 'utf8')).ventana_min, 720, 'la pendiente lleva la ventana de la tarea que espera');
  // openChoice corre antes de lanzar: la ficha queda hasta que el lanzador vuelva bien (H2)
  assert.equal(wp.waitingTasks({ casa: home, now: click + 46 * MIN, coordinadora: 'coord-1' }).length, 2);
  const home3 = casa({ vivas: ['nueva-1'] });
  for (const f of ['owner-approvals', 'work-mode-choices']) fs.cpSync(path.join(stateDir(home), f), path.join(stateDir(home3), f), { recursive: true });
  const reg = WMC.atEntry(base({ casa: home3, repo: dir, tree, sesion: 'nueva-1', ahora: click + 50 * MIN }));
  assert.equal(reg.ok, true, reg.motivo);
  assert.equal(reg.registro.nombre, 'Urgencia');
  // sin ficha de la tarea, la elección vence a los 30 minutos, como cualquier elección
  const home4 = casa({ vivas: ['coord-1'] });
  const p4 = WMC.proposeModes({ casa: home4, tree, sesion: 'coord-1', tasks: [{ task: 'otra', mode: 'improvement', why: 'x' }], ahora: click - MIN, live: true });
  const q4 = p4.cuadros[0].questions[0].question;
  for (const r of HOOK.registrosDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: 't4', tool_response: { answers: { [q4]: 'Urgencia' } } }, { ahora: click })) oa.anotar(home4, { ...r, herramienta: HERRAMIENTA });
  assert.equal(WMC.openChoice({ casa: home4, tarea: p4.tareas[0].id, coordinadora: 'coord-1', name: 'S4', cwd: dir, ahora: click + 45 * MIN, live: true }).ok, false);
  // la tarea abierta (el lanzador volvió bien) sale de la lista; la otra queda
  wp.dropTask(home, p.tareas[0].id);
  assert.deepEqual(wp.waitingTasks({ casa: home, now: click + 60 * MIN, coordinadora: 'coord-1' }).map((t) => t.id), [p.tareas[1].id]);
  // la elegida en la pestaña de otra coordinadora sigue al relevo (T-1403): no es huérfana para la designada de ahora
  const h = wp.waitingTasks({ casa: home, now: click + 60 * MIN, coordinadora: 'coord-2' });
  assert.equal(h.length, 1);
  assert.equal(h[0].huerfana, null);
  assert.equal(h[0].coordinadora, 'coord-1', 'dice en qué pestaña se eligió');
  // la designada nueva abre con la elección del dueño; otra sesión que no es la designada, no
  const dirB = repo({ rama: 'wt/relevo' });
  assert.equal(WMC.openChoice({ casa: home, tarea: p.tareas[1].id, coordinadora: 'coord-2', name: 'SB', cwd: dirB, ahora: click + 61 * MIN, live: true }).ok, false);
  assert.equal(WMC.openChoice({ casa: home, tarea: p.tareas[1].id, coordinadora: 'coord-2', designada: true, name: 'SB', cwd: dirB, ahora: click + 61 * MIN, live: true }).ok, true);
  // sin su propuesta: huérfana
  fs.rmSync(path.join(stateDir(home), 'work-mode-choices', 'proposals', `${p.tareas[1].id}.json`));
  assert.match(wp.waitingTasks({ casa: home, now: click + 62 * MIN, coordinadora: 'coord-2' })[0].huerfana, /ya no tiene su propuesta/);
});

// 🔴 mutación: volver a calcular la prioridad de las tareas que esperan con los modos de ahora (al anotar otro click o al
// leerlas) le cambia la ficha a una tarea ya encargada.
test('T5b WorkPriority_TareaEncargada_ElPerfilNoLaCambia @story-9.12 @ac-5', () => {
  const home = casa({ vivas: ['coord-1'] });
  const tree = perfil();
  const click = AHORA - 30 * MIN;
  const p = propuestaContestada({ home, tree, respuestas: ['Urgencia'], ahora: click });
  const archivo = path.join(tareas(home), `${p.tareas[0].id}.json`);
  const antes = fs.readFileSync(archivo, 'utf8');
  assert.equal(JSON.parse(antes).prioridad, true, 'Urgencia de fábrica tiene prioridad');
  // la organización le saca la prioridad a Urgencia, y después el dev contesta el cuadro de otra tarea
  escribirPerfil(tree, { urgent: { ...fabrica('urgent'), priority: false }, improvement: fabrica('improvement') });
  const q = propuestaContestada({ home, tree, respuestas: ['Urgencia'], ahora: click + 10 * MIN });
  assert.notEqual(q.tareas[0].id, p.tareas[0].id);
  assert.equal(fs.readFileSync(archivo, 'utf8'), antes, 'la ficha de la tarea ya encargada queda igual');
  const esperan = WP().waitingTasks({ casa: home, now: click + 20 * MIN, coordinadora: 'coord-1' });
  assert.equal(esperan.find((t) => t.id === p.tareas[0].id).prioridad, true, 'la ya encargada sigue con la prioridad de su click');
  assert.equal(esperan.find((t) => t.id === q.tareas[0].id).prioridad, false, 'la nueva, con los modos a la hora de su click');
});

// 🔴 mutación: tomar como respuesta del cuadro un texto (el mensaje de la coordinadora, uno que la persona escribe o las
// respuestas que la coordinadora pone al pedir el cuadro) deja la ficha de una tarea que nadie eligió con un click.
test('T7b WorkPriority_TextoDeLaCoordinadora_NoDejaFicha @story-9.12 @ac-7', () => {
  const home = casa({ vivas: ['coord-1'] });
  const tree = perfil();
  const p = WMC.proposeModes({ casa: home, tree, sesion: 'coord-1', tasks: [{ task: 'encargo 0', mode: 'improvement', why: 'por qué' }], ahora: AHORA - 2 * MIN, live: true });
  assert.equal(p.ok, true, p.motivo);
  const pregunta = p.cuadros[0].questions[0].question;
  const eventos = [
    { hook_event_name: 'UserPromptSubmit', session_id: 'coord-1', prompt: `<cross-session-message from-name="COORD">\n${pregunta}\nUrgencia\n</cross-session-message>` },
    { hook_event_name: 'UserPromptSubmit', session_id: 'coord-1', prompt: `${pregunta}\nUrgencia` },
    { hook_event_name: 'UserPromptSubmit', session_id: 'coord-1', prompt: `${pregunta}: Urgencia, aprobado` },
    { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: 'toolu_t7b', tool_input: { questions: p.cuadros[0].questions, answers: { [pregunta]: 'Urgencia' } }, tool_response: { questions: p.cuadros[0].questions, answers: {} } },
  ];
  for (const evento of eventos) {
    const rs = HOOK.registrosDe(evento, { ahora: AHORA - MIN });
    for (const r of rs) oa.anotar(home, { ...r, herramienta: HERRAMIENTA });
    assert.deepEqual(HOOK.fichasDeTareas(home, rs, { live: true, tree }), { escritas: [], problemas: [] }, JSON.stringify(evento).slice(0, 200));
  }
  assert.ok(!fs.existsSync(tareas(home)) || fs.readdirSync(tareas(home)).length === 0, 'ningún texto dejó ficha');
  assert.deepEqual(WP().waitingTasks({ casa: home, now: AHORA, coordinadora: 'coord-1' }), []);
  // el click de la persona en ese mismo cuadro sí la deja: la prueba no pasa por una propuesta que no se puede contestar
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: 'toolu_t7b_click', tool_response: { answers: { [pregunta]: 'Urgencia' } } };
  const rs = HOOK.registrosDe(evento, { ahora: AHORA - MIN });
  for (const r of rs) oa.anotar(home, { ...r, herramienta: HERRAMIENTA });
  assert.equal(HOOK.fichasDeTareas(home, rs, { live: true, tree }).escritas.length, 1);
  assert.equal(WP().waitingTasks({ casa: home, now: AHORA, coordinadora: 'coord-1' })[0].prioridad, true);
});

test('T24 WorkModeChoice_PrLine_ConPrioridad @story-9.12 @ac-24', () => {
  const home = casa({ vivas: ['ses-1'] });
  const dir = repo();
  assert.equal(elegir({ home, dir, tree: perfil() }).ok, true);
  assert.match(WMC.prLine({ repo: dir, casa: home }).lines[0], /^Modo de trabajo: Urgencia \(con prioridad\) · eligió Dev Uno \(click\) · /);
  const home2 = casa({ vivas: ['ses-1'] });
  const dir2 = repo();
  assert.equal(elegir({ home: home2, dir: dir2, tree: perfil(), respuesta: 'Mejora' }).ok, true);
  assert.match(WMC.prLine({ repo: dir2, casa: home2 }).lines[0], /^Modo de trabajo: Mejora · eligió Dev Uno/);
});

// ── El turno pesado con la coordinadora (T15 a T17) ──────────────────────────────────────────────────────────────────
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
const COORD = 'coord-sid-1';

/** Una máquina con la coordinadora designada y viva (este proceso), y el perfil con el rol. */
function maquina() {
  const root = fs.realpathSync(tmp('wp-maquina-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date(AHORA).toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const m = { root, home, state, arnes, opts: { home, arnes, env: {}, now: AHORA, sessionId: COORD } };
  sesion(m, COORD, 'Coordinadora', 'busy');
  return m;
}
function sesion(m, sid, name, status = 'busy') {
  fs.writeFileSync(path.join(m.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status, statusUpdatedAt: AHORA - 20 * MIN, cwd: m.root }));
}
/** `sid` eligió `respuesta` para su cambio hace `minutos`: un repo en su rama y el registro con su ficha. */
function conModo(m, sid, minutos, respuesta = 'Urgencia') {
  const dir = repo({ rama: `wt/${sid}`, url: `https://github.com/acme/${sid}.git` });
  assert.equal(elegir({ home: m.home, dir, tree: perfil(), sesion: sid, respuesta, ahora: AHORA - minutos * MIN }).ok, true);
}
/** `sid` espera su pase adversarial: quieta, con el pase pedido y sin lanzar. */
function debePase(m, sid, name) {
  sesion(m, sid, name, 'idle');
  fs.writeFileSync(path.join(m.state, 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, storyId: `9.${sid.length}`, stepsPending: ['adversarial-pass'], adversarialGate: { run: true }, lastTouch: new Date(AHORA).toISOString() }));
}
const turno = (m, sid) => C.adversarialTurn({ ...m.opts, sessionId: sid });

test('T15 AdversarialTurn_PaseConPrioridadEsperando @story-9.12 @ac-15', () => {
  const m = maquina();
  debePase(m, 's-pri', 'Pri');
  debePase(m, 's-otra', 'Otra');
  conModo(m, 's-pri', 40);
  const otra = turno(m, 's-otra');
  assert.ok(otra, 'a la otra la frena');
  assert.equal(otra.waiting_turn, true);
  assert.match(otra.turn, /^Una sesión con prioridad espera su pase: Pri; pedile turno a la coordinadora\.$/);
  assert.equal(turno(m, 's-pri'), null, 'a la de prioridad no la frena esto');
  // sin fichas, como hoy: nada en vuelo, nadie espera
  const m2 = maquina();
  debePase(m2, 's-pri', 'Pri');
  debePase(m2, 's-otra', 'Otra');
  assert.equal(turno(m2, 's-otra'), null);
});

test('T16 WorkPriority_NoCortaLoQueCorre @story-9.12 @ac-16', () => {
  // una suite con el turno: la prioridad no la suelta; sigue la de prioridad cuando termine
  const m = maquina();
  sesion(m, 's-run', 'Corre');
  sesion(m, 's-pri', 'Pri');
  assert.equal(HT.grant({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, to: 's-run', now: AHORA - 10 * MIN }).ok, true);
  assert.equal(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-run', TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: '100' }, pid: process.pid, what: 'suite completa' }).taken, true);
  HT.noteWait(m.home, 's-pri', 'suite completa', AHORA - 5 * MIN);
  conModo(m, 's-pri', 40);
  const n = C.capNotice({ ...m.opts, readMemory: () => ({ pct: 30, why: null }) });
  assert.match(n, /cuando termine, sigue Pri\./, n);
  assert.equal(HT.holders({ home: m.home }).length, 1, 'la suite sigue con el turno');
  // un pase en vuelo: sigue la de prioridad que espera su pase
  const m2 = maquina();
  sesion(m2, 's-x', 'ConPase');
  fs.writeFileSync(path.join(m2.state, 'active', 's-x.json'), JSON.stringify({ sessionId: 's-x', storyId: '9.77', adversarial: { launchedAt: new Date(AHORA - 10 * MIN).toISOString(), runId: 'wf_x' } }));
  debePase(m2, 's-pri', 'Pri');
  conModo(m2, 's-pri', 40);
  const n2 = C.capNotice(m2.opts);
  assert.match(n2, /cuando termine, sigue Pri\b/, n2);
  assert.ok(JSON.parse(fs.readFileSync(path.join(m2.state, 'active', 's-x.json'), 'utf8')).adversarial, 'el pase sigue anotado');
  // una reserva dada a otra: no se pisa
  const m3 = maquina();
  sesion(m3, 's-y', 'Reservada');
  sesion(m3, 's-pri', 'Pri');
  assert.equal(HT.reserve({ home: m3.home, arnes: m3.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase de Reservada', to: 's-y', now: AHORA - 5 * MIN }).ok, true);
  HT.noteWait(m3.home, 's-pri', 'suite completa', AHORA - 2 * MIN);
  conModo(m3, 's-pri', 40);
  // sin memoria para un segundo lugar al lado de la reserva (con ella, la reserva de un pase que no arrancó lo da)
  const n3 = C.capNotice({ ...m3.opts, readMemory: () => ({ pct: 30, why: null }) });
  assert.match(n3, /sigue Pri\b/, n3);
  assert.equal(HT.lastReserve({ home: m3.home, now: AHORA }).to, 's-y', 'la reserva sigue siendo de la otra');
});

test('T17 WorkPriority_DosConPrioridad_OrdenDeLlegada @story-9.12 @ac-17', () => {
  const m = maquina();
  debePase(m, 's-vieja', 'Vieja');
  debePase(m, 's-nueva', 'Nueva');
  debePase(m, 's-sin', 'Sin');
  conModo(m, 's-nueva', 20);
  conModo(m, 's-vieja', 60);
  const head = C.priorityHead(m.opts);
  assert.equal(head.session, 'Vieja');
  const reserve = (to) => HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase adversarial', to, now: AHORA });
  assert.equal(reserve('s-nueva').code, 2, 'la más nueva espera a la vieja');
  assert.equal(reserve('s-sin').code, 2);
  const s = C.status({ ...m.opts, noTranscripts: true });
  assert.deepEqual(C.turnQueue(s, COORD, null).map((x) => x.session), ['Vieja', 'Nueva'], 'la segunda antes que las sin prioridad (que esperan su pase fuera de la fila)');
  assert.equal(reserve('s-vieja').code, 0);
});

test('WorkPriority_Order_PrioridadPrimeroPorDesde @story-9.12 @ac-17', () => {
  const xs = [{ sid: 'sin-1' }, { sid: 'p-nueva' }, { sid: 'sin-2' }, { sid: 'p-vieja' }];
  const pr = { 'p-nueva': { prioridad: true, desde: 200 }, 'p-vieja': { prioridad: true, desde: 100 } };
  assert.deepEqual(WP().order(xs, (x) => pr[x.sid] || null).map((x) => x.sid), ['p-vieja', 'p-nueva', 'sin-1', 'sin-2']);
});

// Quién sigue en la fila del turno: owner-wait se lo da a una y `grant` lo tiene que aceptar. Con dos órdenes distintos, el
// turno queda libre hasta 3 horas (lo que vale una espera) sin que lo tenga nadie.
/** Una vuelta de owner-wait con la coordinadora confirmada y la máquina libre: lo que dijo. */
function ownerWait(m) {
  const confirmada = oa.coordinadoraConfirmada;
  oa.coordinadoraConfirmada = () => COORD;
  try {
    const r = C.ownerWaitOnce({ ...m.opts, readMemory: () => ({ pct: 90, why: null }), readLoad: () => 0, ownerWaits: () => ({ esperas: [], problemas: [] }), signatureDestinos: () => [] });
    assert.equal(r.why, undefined, 'la vuelta se hizo');
    return r.lines.join('\n');
  } finally { oa.coordinadoraConfirmada = confirmada; }
}
const conArranca = (m) => HT.grantsInForce({ home: m.home, now: AHORA }).map((g) => g.to);

// 🔴 mutación: ordenar en `grant` por hora de llegada, sin la prioridad, niega el «arrancá» que owner-wait da.
test('TurnQueue_PrioridadDetrasDeUnPase_OwnerWaitYGrantDicenLaMisma — la de prioridad llegó después que un pase: recibe el turno', () => {
  const m = maquina();
  sesion(m, 's-pase', 'Pase');
  sesion(m, 's-pri', 'Pri');
  HT.noteWait(m.home, 's-pase', 'pase adversarial', AHORA - 20 * MIN);
  HT.noteWait(m.home, 's-pri', 'suite completa', AHORA - 5 * MIN);
  conModo(m, 's-pri', 40);
  const dicho = ownerWait(m);
  assert.deepEqual(conArranca(m), ['s-pri'], dicho);
  assert.match(dicho, /le di el «arrancá» a Pri/);
});

// 🔴 mutación: contar en `grant` a la que siguió trabajando después de anotarse niega el «arrancá» que owner-wait da.
test('TurnQueue_ElPaseSiguioTrabajando_OwnerWaitYGrantDicenLaMisma — la que espera un pase trabajó después: no tapa a la siguiente', () => {
  const m = maquina();
  sesion(m, 's-pase', 'Pase');
  sesion(m, 's-uma', 'Uma');
  HT.noteWait(m.home, 's-pase', 'pase adversarial', AHORA - 60 * MIN);
  const desde = new Date(AHORA - 60 * MIN).toISOString();
  fs.mkdirSync(path.join(m.state, 'doing'), { recursive: true });
  fs.writeFileSync(path.join(m.state, 'doing', 's-pase.json'), JSON.stringify({ at: desde, waitingFor: 'turno', waitingSince: desde, waitingKind: 'turno' }));
  HT.noteWait(m.home, 's-uma', 'suite completa', AHORA - 5 * MIN);
  assert.equal(C.status({ ...m.opts, noTranscripts: true }).suiteWaiting.find((x) => x.sid === 's-pase').worked, true, 'el caso: trabajó después de anotarse');
  const dicho = ownerWait(m);
  assert.deepEqual(conArranca(m), ['s-uma'], dicho);
});

// 🔴 mutación: contar en `grant` a la que tiene el turno de sesión, que owner-wait saltea, niega el «arrancá» a la siguiente.
test('TurnQueue_ElPaseTieneTurnoDeSesion_NoTapaALaSiguiente — su pase va con su propia reserva', () => {
  const m = maquina();
  sesion(m, 's-pase', 'Pase');
  sesion(m, 's-uma', 'Uma');
  assert.equal(HT.grant({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, to: 's-pase', wide: true, now: AHORA - 30 * MIN }).ok, true);
  HT.noteWait(m.home, 's-pase', 'pase adversarial', AHORA - 20 * MIN);
  HT.noteWait(m.home, 's-uma', 'suite completa', AHORA - 5 * MIN);
  const dicho = ownerWait(m);
  assert.ok(conArranca(m).includes('s-uma'), dicho);
});

// ── Lo que faltaba fijar de la ficha y de la clave del repo ──────────────────────────────────────────────────────────
const { withModes, llave } = require(path.join(SCRIPTS, 'tests', 'lib', 'mode-run.js'));
/** Corre `fn` con los modos apagados y otra vez prendidos, con las fechas puestas acá: tiene que dar lo mismo. */
const conLasDosFechas = (fn) => { for (const prendidos of [false, true]) withModes(() => fn(prendidos ? 'prendidos' : 'apagados'), prendidos); };

// 🔴 mutación: poner la ficha al día antes de rechazar la bajada le da la prioridad del modo rechazado a un cambio que
// sigue en el suyo.
test('T2b WorkPriority_BajarConCodigo_NoTocaLaFicha @story-9.12 @ac-2', () => conLasDosFechas((modos) => {
  const home = casa({ vivas: ['ses-1'] });
  const dir = repo();
  const tree = perfil();
  assert.equal(elegir({ home, dir, tree, respuesta: 'Funcionalidad nueva', ahora: AHORA - 30 * MIN }).ok, true);
  const foto = () => fs.readdirSync(vigentes(home)).sort().map((n) => [n, fs.readFileSync(path.join(vigentes(home), n), 'utf8')]);
  const antes = foto();
  assert.equal(antes.length, 1);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  const r = elegir({ home, dir, tree, respuesta: 'Urgencia', ahora: AHORA - 10 * MIN });
  assert.equal(r.ok, false, `con los modos ${modos}`);
  assert.match(r.motivo, /src\/a\.js.*El vigente sigue siendo «Funcionalidad nueva»/);
  assert.deepEqual(foto(), antes, 'la ficha queda como estaba, byte por byte');
  const p = WP().ofSession({ casa: home, sid: 'ses-1', now: AHORA });
  assert.deepEqual([p.nombre, p.prioridad], ['Funcionalidad nueva', false]);
  // la misma bajada sin código sí la cambia: lo que la frenó fue el código
  fs.rmSync(path.join(dir, 'src'), { recursive: true });
  assert.equal(elegir({ home, dir, tree, respuesta: 'Urgencia', ahora: AHORA - 5 * MIN }).ok, true);
  assert.equal(WP().ofSession({ casa: home, sid: 'ses-1', now: AHORA }).prioridad, true);
}));

// 🔴 mutación: un cartel propio para las fichas cuando se las toca por la consola.
test('T4b StoryGate_FichasPorConsola_ElMismoCartel @story-9.12 @ac-4', () => {
  const home = tmp('wp-gate-');
  const en = (carpeta, nombre) => path.join(stateDir(home), 'work-mode-choices', carpeta, nombre);
  const pendiente = en('pending', 'p.json');
  const deLaPrioridad = [en('vigentes', 'x.json'), en('tareas', 'y.json')];
  for (const f of [pendiente, ...deLaPrioridad]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}\n'); }
  const q = (p) => `'${p.split("'").join("'\\''")}'`;
  const comandos = { 'echo >': (f) => `echo '{"prioridad":true}' > ${q(f)}`, mv: (f) => `mv ${q(f)} ${q(path.join(home, 'z.json'))}`, rm: (f) => `rm ${q(f)}` };
  /** El cartel del freno de la consola, con la ruta cambiada por «<ruta>» y sin el comando que repite, que va recortado. */
  const cartel = (que, f, env) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { input: JSON.stringify({ session_id: 's-wp', tool_name: 'Bash', cwd: home, tool_input: { command: comandos[que](f) } }), env, encoding: 'utf8', cwd: home });
    const dicho = `${r.stdout || ''}${r.stderr || ''}`;
    assert.ok(r.status === 2 || /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(dicho), `${que} no frenó en ${f}\n${dicho}`);
    return slashText(dicho).replace(/\(detectado en Bash: .*\)/, '(detectado en Bash)').split(slashPath(f)).join('<ruta>');
  };
  for (const prendida of [false, true]) {
    const env = { ...process.env, HOME: home, USERPROFILE: home, ...llave({ dir: home, prendida }) };
    delete env.TYCON_HOME;
    for (const que of Object.keys(comandos)) {
      const deLasElecciones = cartel(que, pendiente, env);
      assert.match(deLasElecciones, /<ruta>/, `${que}: el cartel nombra el archivo`);
      for (const f of deLaPrioridad) assert.equal(cartel(que, f, env), deLasElecciones, `${que}: el cartel de la carpeta de las elecciones`);
    }
  }
  for (const f of [pendiente, ...deLaPrioridad]) assert.equal(fs.readFileSync(f, 'utf8'), '{}\n', 'nada cambió');
});

/** Corre `fn` sin que work-priority.js pueda cargar `modulo`; los demás lo cargan como siempre. */
function sinPoderCargar(modulo, fn) {
  const Module = require('module');
  const original = Module._load;
  Module._load = function cargar(pedido, quien, ...resto) {
    if (pedido === modulo && quien && path.basename(String(quien.filename)) === 'work-priority.js') throw new Error(`no se pudo cargar ${modulo}`);
    return original.call(this, pedido, quien, ...resto);
  };
  try { return fn(); } finally { Module._load = original; }
}

// 🔴 mutación: dar `null` cuando no se puede armar la clave del repo confunde «no lo pude mirar» con «no tiene prioridad»:
// la cola deja pasar a los demás y nadie se entera.
test('T5c WorkPriority_OriginOfFalla_SeDice @story-9.12 @ac-5 @ac-19', () => conLasDosFechas(() => {
  const declarado = { platform: 'github', org: 'acme', repo: 'harness' };
  assert.equal(WP().originOf(declarado), 'github.com/acme/harness');
  sinPoderCargar('./team-repos.js', () => {
    assert.throws(() => WP().originOf(declarado), /no se pudo cargar \.\/team-repos\.js/);
    assert.equal(WP().originOf('https://github.com/Acme/Harness.git'), 'github.com/acme/harness', 'la dirección de origin no lo necesita');
  });
  // `record`: el registro queda, sin ficha, y lo dice
  const home = casa({ vivas: ['ses-1'] });
  const dir = repo({ url: 'https://github.com/acme/harness.git' });
  const r = sinPoderCargar('./harness-repo.js', () => elegir({ home, dir, tree: perfil(), ahora: AHORA - 20 * MIN }));
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.motivo_ficha, /^no pude escribir la ficha de la prioridad \(no se pudo cargar \.\/harness-repo\.js\)$/);
  assert.equal(fichas(home).length, 0, 'ninguna ficha con una clave a medias');
  // la cola de main: el pedido con prioridad (la rama wt/a) y otro del mismo repo que se cayó de la cola
  assert.equal(elegir({ home, dir, tree: perfil(), ahora: AHORA - 10 * MIN }).ok, true);
  const SPN = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  const punta = (n) => String(n).padStart(40, 'c');
  const pedido = (n, o = {}) => ({ number: n, title: `pedido ${n}`, draft: false, autoComplete: false, inQueue: false, lastQueueDrop: null, mergeState: 'clean', mergeStatus: 'CLEAN', ciState: 'SUCCESS', reviewDecision: null, author: 'quien',
    nodeId: `PR_kw${n}`, sourceCommit: punta(n), sourceBranch: `fix/${n}`, createdAt: '2026-10-25T10:00:00Z', constancia: { estado: 'no-hace-falta', punta: punta(n), archivos: [], exige: true }, ...o });
  const leidas = (...prs) => ({ 'acme/harness': { ok: true, value: prs }, 'acme/P/team-profile': { ok: true, value: [] }, 'acme/P/team-operations': { ok: true, value: [] } });
  const primero = pedido(900, { sourceBranch: 'wt/a' });
  const caido = pedido(901, { headCommittedAt: '2026-11-06T15:00:00Z', lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z', commit: 'vieja' } });
  const tree = perfil({});
  const estado = stateDir(home);
  const lecturas = leidas(primero, caido);
  fs.writeFileSync(path.join(estado, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(AHORA).toISOString(), repos: Object.keys(lecturas), lecturas }));
  fs.writeFileSync(path.join(estado, 'main-security-alerts.json'), JSON.stringify({ at: new Date(AHORA).toISOString(), lecturas: {} }));
  // las líneas de la coordinadora miran el interruptor del aviso en este proceso: una casa de prueba lo trae en 0
  const interruptor = process.env.TYCON_STUCK_PR_NOTICE;
  delete process.env.TYCON_STUCK_PR_NOTICE;
  try {
    const lineas = () => SPN.coordinatorLines({ home, tree, now: AHORA, enLaCola: () => null });
    assert.match(String(sinPoderCargar('./team-repos.js', lineas).problem), /no pude leer la prioridad de los pedidos \(no se pudo cargar \.\/team-repos\.js\)/);
    const bien = lineas();
    assert.doesNotMatch(String(bien.problem), /prioridad/);
    assert.match(bien.lines.join('\n'), /pedido 900 \(harness\) \(prioridad, modo Urgencia\)/);
  } finally { if (interruptor !== undefined) process.env.TYCON_STUCK_PR_NOTICE = interruptor; }
  // el re-encolado falla cerrado: sin saber a quién retiene la prioridad, no encola a nadie. Con la clave a mano y el de
  // prioridad ya adentro de la cola, el caído vuelve a entrar
  const reencolados = () => {
    const llamadas = [];
    // la misma respuesta sirve para el título, que se lee justo antes, y para el encolado: se cuentan sólo los encolados
    const run = (_f, args) => { llamadas.push(args.join(' ')); return { status: 0, stdout: '{"data":{"node":{"title":"un arreglo"},"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; };
    SPN.reencolarLosListos(estado, [declarado], leidas({ ...primero, inQueue: true }, caido), AHORA, {
      run, env: {}, equipo: { cuentas: ['quien'] }, home, accountHome: home, calidad: { 'acme/harness': { ok: true, value: [] } }, perfil: () => null });
    return llamadas.filter((c) => c.includes('PR_kw901') && c.includes('enqueuePullRequest')).length;
  };
  assert.equal(sinPoderCargar('./team-repos.js', reencolados), 0, 'encoló sin saber qué pedido va primero');
  assert.equal(reencolados(), 1);
}));
