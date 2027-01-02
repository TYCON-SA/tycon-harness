'use strict';
// work-mode-choice.test.js — el modo de trabajo que elige el dev al encargar, y su registro
// (scripts/lib/work-mode-choice.js). El cuadro, el click anotado por el gancho, el archivo por cambio en `.tycon/work-mode-choices/`, lo que no se
// acepta, la propuesta de la coordinadora, sin persona presente, subir y bajar de modo, las tandas, Codex, el renglón del
// pedido y que todo esté apagado de fábrica.
//
// stable-data: sin red; cada prueba arma su casa, su carpeta del perfil y su repo de git en temporales.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const WMC = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const { slashPath } = require('./lib/path-forms.js');
const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const SRA = require(path.join(ROOT, 'scripts', 'lib', 'signed-record-approval.js'));
const { registrosDe } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const stateDir = (casa) => require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa);
const CLI = path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js');

const AHORA = Date.parse('2026-12-06T13:00:00Z');
const hace = (min) => AHORA - min * 60000;
const HERRAMIENTA = { pid: 4242, inicio: 'x' };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (pre) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), pre)); temps.push(d); return d; };

// git de juguete sin las variables de git del proceso: un `init --bare` que heredara GIT_DIR pelaría el repo de verdad
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
const ENV_GIT = sinGitDelPadre();
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** `git` a la hora `hora`: la que anota en el commit y en el historial de la rama. */
function gitA(hora, dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...ENV_GIT, GIT_COMMITTER_DATE: `${Math.floor(hora / 1000)} +0000` } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Crea `rama` en `dir` y se para en ella, nacida en `hora`. */
const nacer = (dir, rama, hora) => gitA(hora, dir, 'checkout', '-q', '-b', rama);
/** Un repo con `origin` local, la rama `wt/<rama>` desde main (nacida en `nace`, o ahora) y el nombre del dev. */
function repo({ rama = 'wt/a', nace = null } = {}) {
  const origin = tmp('wmc-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('wmc-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'README.md'), 'hola\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', 'origin', 'main');
  if (nace == null) git(dir, 'checkout', '-q', '-b', rama); else nacer(dir, rama, nace);
  return dir;
}

/** Una carpeta del perfil con la sección `work_modes` (sin sección: los cuatro de fábrica). */
function perfil(work_modes) {
  const dir = tmp('wmc-tree-');
  if (work_modes) {
    fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
      version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
      profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
      operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
    }, null, 2));
  }
  return dir;
}
const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
const modoNuevo = (id, name) => ({ ...fabrica('improvement'), id, name });
const seisModos = () => perfil({ 'hotfix-nocturno': modoNuevo('hotfix-nocturno', 'Hotfix nocturno'), documentacion: modoNuevo('documentacion', 'Documentación') });

/** El click de la persona en el cuadro, anotado como lo anota el gancho (la respuesta real del cuadro). */
function clickear(casa, sesion, pregunta, respuesta, { ahora = hace(1), extra = {} } = {}) {
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(pregunta + respuesta).slice(0, 6)}`, tool_response: { answers: { [pregunta]: respuesta }, ...extra } };
  const rs = registrosDe(evento, { ahora });
  for (const r of rs) oa.anotar(casa, { ...r, herramienta: HERRAMIENTA });
  return rs;
}

const base = (o) => ({ live: true, ahora: AHORA, presencia: null, ...o });
/** `choose` sin paquetes: con los de la máquina, qué modos ofrece dependería de dónde corre la prueba. */
const choose = (o) => WMC.choose({ packsDir: tmp('wmc-packs-'), ...o });
/** Pide el cuadro, lo contesta y registra: lo que hace el arnés con el cuadro prendido. */
function elegir({ casa, dir, tree, sesion = 'ses-1', cambio = 'wt/a', tanda = null, historia = null, respuesta = 'Mejora', ahora = AHORA }) {
  const c = WMC.askFor(base({ casa, tree, sesion, cambio, tanda, historia, ahora }));
  clickear(casa, sesion, c.pregunta, respuesta, { ahora: ahora - 60000 });
  return WMC.record(base({ casa, repo: dir, tree, sesion, cambio, tanda, historia, ahora }));
}
const archivos = (dir) => { try { return fs.readdirSync(path.join(dir, '.tycon', 'work-mode-choices')).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };
const leerUno = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.tycon', 'work-mode-choices', archivos(dir)[0]), 'utf8'));
const CLAVES = ['version', 'cambio', 'tanda', 'modo', 'nombre', 'como', 'eligio', 'propuso', 'nota', 'sin_persona_por', 'copia', 'huella_modo', 'sesion', 'en', 'zona', 'cuadro'];

test('T1 WorkModeChoice_Cuadro_ModosYSello @story-9.5 @ac-1', () => {
  const casa = tmp('wmc-casa-');
  const c = WMC.askFor(base({ casa, tree: perfil(), sesion: 'ses-1', cambio: 'wt/a' }));
  assert.equal(c.questions.length, 1);
  const q = c.questions[0];
  assert.equal(q.question, c.pregunta);
  assert.match(c.pregunta, /\(modo de trabajo · sesión ses-1 · código [0-9a-f]{12}\)$/);
  assert.equal(c.sello, /\((modo de trabajo · [^)]+)\)$/.exec(c.pregunta)[1]);
  assert.deepEqual(q.options.map((o) => o.label), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia']);
  assert.match(q.options[0].description, /\(predeterminado\)/);
  assert.ok(!q.options.slice(1).some((o) => /predeterminado/.test(o.description)));
  // una sección que suma uno: cinco activos, entran cuatro; el predeterminado sigue primero
  const cinco = WMC.askFor(base({ casa, tree: perfil({ extra: modoNuevo('extra', 'Extra') }), sesion: 'ses-1', cambio: 'wt/a' }));
  assert.equal(cinco.questions[0].options.length, 4);
  assert.equal(cinco.questions[0].options[0].label, 'Funcionalidad nueva');
  // la misma elección pedida otra vez da el mismo sello; otro cambio, otro código
  assert.equal(WMC.askFor(base({ casa, tree: perfil(), sesion: 'ses-1', cambio: 'wt/a' })).sello, c.sello);
  assert.notEqual(WMC.askFor(base({ casa, tree: perfil(), sesion: 'ses-1', cambio: 'wt/b' })).sello, c.sello);
  // con un solo modo activo no hay cuadro, y se dice por qué: queda registrado ése
  const archivado = (id) => ({ ...fabrica(id), archived: true });
  const uno = perfil({ improvement: archivado('improvement'), 'small-change': archivado('small-change'), urgent: archivado('urgent') });
  const solo = WMC.askFor(base({ casa, tree: uno, sesion: 'ses-1', cambio: 'wt/a' }));
  assert.equal(solo.questions, undefined, 'sin cuadro');
  assert.match(solo.motivo, /menos de dos modos activos/);
  const dir = repo();
  const e = WMC.atEntry(base({ casa, repo: dir, tree: uno, sesion: 'ses-1', cambio: 'wt/a' }));
  assert.equal(e.ok, true, e.motivo);
  assert.equal(e.cuadro, undefined, 'la entrada no pide un cuadro que no existe');
  assert.deepEqual([e.registro.nombre, e.registro.como, e.registro.eligio, e.registro.sin_persona_por], ['Funcionalidad nueva', 'sin-persona', null, 'only-mode']);
  assert.equal(archivos(dir).length, 1);
});

/** El perfil con un solo modo activo, `id`, que es el predeterminado. */
const soloUno = (id) => perfil(Object.fromEntries(WM.FACTORY_MODES.map((m) => [m.id, { ...fabrica(m.id), archived: m.id !== id, default: m.id === id }])));

test('WorkModeChoice_UnSoloModoActivo_NoCambiaElDeLaRama', () => {
  const UNICO = /· único modo activo en la máquina que lo registró; no hubo nada que elegir · /;
  const chico = soloUno('small-change');
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const o = (extra = {}) => base({ casa, repo: dir, tree: chico, sesion: 'ses-1', cambio: 'wt/a', ...extra });
  // `choose` y la entrada dan lo mismo, y no se escribe dos veces
  assert.equal(choose(o()).registro.nombre, 'Cambio chico');
  assert.equal(WMC.atEntry(o()).ok, true);
  assert.equal(archivos(dir).length, 1);
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], UNICO);
  // después se activan los otros: sigue valiendo, y el renglón también
  const despues = WMC.atEntry(o({ tree: perfil() }));
  assert.equal(despues.ok, true, despues.motivo);
  assert.equal(archivos(dir).length, 1);
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], UNICO);

  // la rama que ya tenía otro lo conserva cuando se archivan los demás, con una persona, sin ella y con `choose`
  const c2 = tmp('wmc-casa-');
  const d2 = repo();
  assert.ok(elegir({ casa: c2, dir: d2, tree: perfil(), respuesta: 'Mejora' }).ok);
  for (const r of [WMC.atEntry(base({ casa: c2, repo: d2, tree: chico, sesion: 'ses-1', cambio: 'wt/a' })), choose(base({ casa: c2, repo: d2, tree: chico, sesion: 'ses-1', cambio: 'wt/a' })),
    WMC.atEntry(base({ casa: c2, repo: d2, tree: chico, sesion: 'ses-1', cambio: 'wt/a', presencia: { causa: 'owner-away' } }))]) {
    assert.equal(r.ok, true, r.motivo);
    assert.equal(r.registro.nombre, 'Mejora');
  }
  assert.equal(archivos(d2).length, 1);
  assert.doesNotMatch(WMC.prLine({ repo: d2, casa: c2 }).lines[0], UNICO);
});

test('T3 WorkModeChoice_Record_Click @story-9.5 @ac-2', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const tree = perfil();
  const r = elegir({ casa, dir, tree });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(archivos(dir).length, 1);
  const reg = leerUno(dir);
  assert.deepEqual(Object.keys(reg).sort(), [...CLAVES].sort());
  assert.equal(reg.version, 1);
  assert.equal(reg.como, 'click');
  assert.equal(reg.eligio, 'Dev Uno');
  assert.equal(reg.modo, 'improvement');
  assert.equal(reg.nombre, 'Mejora');
  assert.equal(reg.tanda, null);
  assert.equal(reg.propuso, null);
  assert.equal(reg.sesion, 'ses-1');
  assert.equal(reg.cambio, 'wt/a');
  assert.equal(reg.copia.id, 'improvement');
  assert.equal(reg.huella_modo, sha(SRA.canonico(reg.copia)));
  assert.equal(reg.cuadro.via, 'click');
  assert.equal(reg.cuadro.firma, 'work-mode');
  assert.equal(reg.cuadro.huella, SRA.huella(reg));
  assert.match(reg.cuadro.aprobacion, /^[0-9a-f]{64}$/);
  // el nombre del archivo sale de su contenido
  assert.equal(archivos(dir)[0], `${sha(fs.readFileSync(path.join(dir, '.tycon', 'work-mode-choices', archivos(dir)[0]), 'utf8').trimEnd())}.json`);
  // el click se gasta: la misma elección no escribe un segundo archivo
  const otra = WMC.record(base({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  assert.equal(otra.ok, false);
  assert.equal(archivos(dir).length, 1);
});

test('T4 WorkModeChoice_MasDeCuatroModos_Other @story-9.5 @ac-3', () => {
  const casa = tmp('wmc-casa-');
  const tree = seisModos();
  const c = WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  const opciones = c.questions[0].options;
  assert.equal(opciones.length, 4);
  assert.deepEqual(opciones.map((o) => o.label), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia']);
  assert.ok(opciones.some((o) => /«Other»/.test(o.description)), 'la descripción dice que otro modo se escribe en «Other»');
  // un nombre exacto que no está entre las opciones, escrito en «Other», sin distinguir mayúsculas
  const dir = repo();
  const r = elegir({ casa, dir, tree, respuesta: 'hotfix NOCTURNO' });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(leerUno(dir).modo, 'hotfix-nocturno');
  // un nombre que no existe: no escribe y dice qué nombres valen
  const dir2 = repo();
  const no = elegir({ casa, dir: dir2, tree, sesion: 'ses-2', respuesta: 'Rapidito' });
  assert.equal(no.ok, false);
  assert.equal(no.sinClick, true, 'vuelve a preguntar');
  assert.match(no.motivo, /Rapidito/);
  assert.match(no.motivo, /Documentación/);
  assert.equal(archivos(dir2).length, 0);
});

test('T5 WorkModeChoice_SinRespuesta_NoEscribe @story-9.5 @ac-4', () => {
  const tree = perfil();
  for (const [caso, extra, respuesta] of [
    ['por ausencia', { afkTimeoutMs: 60000 }, 'Mejora'],
    ['sin contestar', { annotations: { q: { unanswered: true } } }, 'Mejora'],
  ]) {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    const c = WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' }));
    clickear(casa, 'ses-1', c.pregunta, respuesta, { extra });
    const r = WMC.record(base({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' }));
    assert.equal(r.ok, false, caso);
    assert.match(r.motivo, /el modo no quedó elegido/, caso);
    assert.equal(archivos(dir).length, 0, caso);
  }
  // sin ningún click: tampoco se toma el predeterminado
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const r = WMC.record(base({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /el modo no quedó elegido/);
  assert.equal(archivos(dir).length, 0);
});

test('T6 Coordination_ProposeModes_UnCuadro @story-9.5 @ac-5', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const tareas = (n) => Array.from({ length: n }, (_, i) => ({ task: `encargo ${i}`, mode: i % 2 ? 'small-change' : 'improvement', why: `porque ${i}` }));
  const dos = WMC.proposeModes({ casa, tree, sesion: 'coord-1', tasks: tareas(2), ahora: AHORA, live: true });
  assert.equal(dos.ok, true, dos.motivo);
  assert.equal(dos.cuadros.length, 1);
  assert.equal(dos.cuadros[0].questions.length, 2);
  const q0 = dos.cuadros[0].questions[0];
  assert.equal(q0.options[0].label, 'Mejora');
  assert.match(q0.options[0].description, /porque 0/);
  assert.equal(dos.cuadros[0].questions[1].options[0].label, 'Cambio chico');
  for (const [i, t] of dos.tareas.entries()) {
    assert.match(t.id, /^[0-9a-f]{12}$/);
    assert.equal(t.id, sha(`encargo ${i}\n${new Date(AHORA).toISOString()}\n${i}`).slice(0, 12));
    assert.match(dos.cuadros[0].questions[i].question, new RegExp(`\\(modo de trabajo · tarea ${t.id} · sesión coord-1 · código [0-9a-f]{12}\\)$`));
  }
  const seis = WMC.proposeModes({ casa, tree, sesion: 'coord-1', tasks: tareas(6), ahora: AHORA, live: true });
  assert.deepEqual(seis.cuadros.map((c) => c.questions.length), [4, 2]);
  // la coordinadora lo arma por su línea de comandos
  const coord = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  assert.equal(typeof coord.proposeModes, 'function');
});

/** La coordinadora propone, el dev contesta su cuadro y `open --mode-choice` deja la elección pendiente de cada sesión. */
function propuestaContestada({ casa, tree, respuestas }) {
  const p = WMC.proposeModes({ casa, tree, sesion: 'coord-1', tasks: respuestas.map((_, i) => ({ task: `encargo ${i}`, mode: 'improvement', why: 'chico' })), ahora: hace(5), live: true });
  const preguntas = p.cuadros[0].questions.map((q) => q.question);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: 'toolu_prop', tool_response: { answers: Object.fromEntries(preguntas.map((q, i) => [q, respuestas[i]])) } };
  for (const r of registrosDe(evento, { ahora: hace(4) })) oa.anotar(casa, { ...r, herramienta: HERRAMIENTA });
  return p;
}

test('T7 WorkModeChoice_Propuesta_AprobadaYCambiada @story-9.5 @ac-6', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const p = propuestaContestada({ casa, tree, respuestas: ['Mejora', 'Funcionalidad nueva'] });
  const dirs = [repo({ rama: 'wt/uno' }), repo({ rama: 'wt/dos' })];
  for (const [i, t] of p.tareas.entries()) {
    const o = WMC.openChoice({ casa, tarea: t.id, coordinadora: 'coord-1', name: `S${i}`, cwd: dirs[i], ahora: hace(3), live: true });
    assert.equal(o.ok, true, o.motivo);
  }
  const pendientes = fs.readdirSync(path.join(stateDir(casa), 'work-mode-choices', 'pending'));
  assert.equal(pendientes.length, 2, 'una elección pendiente por sesión, en el estado de la máquina');
  // la primera la consume el camino corto; la segunda, el arranque de la corrida: las dos por la misma entrada
  const a = WMC.atEntry(base({ casa, repo: dirs[0], tree, sesion: 'nueva-1' }));
  const b = WMC.atEntry(base({ casa, repo: dirs[1], tree, sesion: 'nueva-2' }));
  assert.equal(a.ok, true, a.motivo);
  assert.equal(b.ok, true, b.motivo);
  const r0 = leerUno(dirs[0]);
  const r1 = leerUno(dirs[1]);
  for (const r of [r0, r1]) {
    assert.equal(r.como, 'propuesta');
    assert.equal(r.propuso, 'coordinadora');
    assert.equal(r.eligio, 'Dev Uno');
    assert.equal(r.cuadro.via, 'click');
  }
  assert.equal(r0.modo, 'improvement');
  assert.equal(r0.nota, null);
  assert.equal(r1.modo, 'new-feature');
  assert.match(r1.nota, /Mejora/, 'nombra el que había propuesto');
  assert.equal(fs.readdirSync(path.join(stateDir(casa), 'work-mode-choices', 'pending')).length, 0, 'la pendiente ya no está');
  assert.equal(WMC.read({ repo: dirs[1], casa }).vigente.nombre, 'Funcionalidad nueva');
  // los 30 minutos del click se miden hasta el open: una sesión nueva que tarda en arrancar no pierde su elección
  const casa2 = tmp('wmc-casa-');
  const p2 = WMC.proposeModes({ casa: casa2, tree, sesion: 'coord-1', tasks: [{ task: 'lento', mode: 'improvement', why: 'y' }], ahora: hace(25), live: true });
  clickear(casa2, 'coord-1', p2.cuadros[0].questions[0].question, 'Mejora', { ahora: hace(20) });
  const lenta = repo({ rama: 'wt/lenta' });
  assert.equal(WMC.openChoice({ casa: casa2, tarea: p2.tareas[0].id, coordinadora: 'coord-1', name: 'L', cwd: lenta, ahora: hace(15), live: true }).ok, true);
  const tarde = WMC.atEntry(base({ casa: casa2, repo: lenta, tree, sesion: 'nueva-3', ahora: AHORA + 20 * 60000 }));
  assert.equal(tarde.ok, true, tarde.motivo);
  assert.equal(leerUno(lenta).como, 'propuesta');
});

test('T8 WorkModeChoice_PropuestaSinCuadro_NoEscribe @story-9.5 @ac-7', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  // una tarea que no estaba en el cuadro
  propuestaContestada({ casa, tree, respuestas: ['Mejora'] });
  const fuera = WMC.openChoice({ casa, tarea: 'aaaaaaaaaaaa', coordinadora: 'coord-1', name: 'S', cwd: repo(), ahora: hace(3), live: true });
  assert.equal(fuera.ok, false);
  assert.match(fuera.motivo, /esa tarea no tiene modo elegido/);
  // un cuadro vencido: contestado hace 31 minutos
  const casa2 = tmp('wmc-casa-');
  const p = WMC.proposeModes({ casa: casa2, tree, sesion: 'coord-1', tasks: [{ task: 'x', mode: 'improvement', why: 'y' }], ahora: hace(40), live: true });
  clickear(casa2, 'coord-1', p.cuadros[0].questions[0].question, 'Mejora', { ahora: hace(31) });
  const vencida = WMC.openChoice({ casa: casa2, tarea: p.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: repo(), ahora: AHORA, live: true });
  assert.equal(vencida.ok, false);
  assert.match(vencida.motivo, /esa tarea no tiene modo elegido/);
  // una elección pendiente escrita por la coordinadora, sin el click del dev
  const casa3 = tmp('wmc-casa-');
  const p3 = WMC.proposeModes({ casa: casa3, tree, sesion: 'coord-1', tasks: [{ task: 'z', mode: 'improvement', why: 'y' }], ahora: hace(5), live: true });
  const dir = repo();
  const pend = path.join(stateDir(casa3), 'work-mode-choices', 'pending');
  fs.mkdirSync(pend, { recursive: true });
  fs.writeFileSync(path.join(pend, `${sha(fs.realpathSync(dir))}.json`), JSON.stringify({ tarea: p3.tareas[0].id, coordinadora: 'coord-1', cwd: fs.realpathSync(dir), name: 'S', ts: new Date(hace(3)).toISOString() }));
  const r = WMC.atEntry(base({ casa: casa3, repo: dir, tree, sesion: 'nueva' }));
  assert.equal(r.ok, false);
  assert.match(r.motivo, /esa tarea no tiene modo elegido/);
  assert.equal(archivos(dir).length, 0);
});

test('T9 WorkModeChoice_SinPersona_Predeterminado @story-9.5 @ac-8', () => {
  const tree = perfil();
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js'));
  // la marca owner-away
  const casa = tmp('wmc-casa-');
  OA.set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(10) });
  const dir = repo();
  const r = WMC.record({ live: true, ahora: AHORA, casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a', modo: 'urgent' });
  assert.equal(r.ok, true, r.motivo);
  const reg = leerUno(dir);
  assert.equal(reg.como, 'sin-persona');
  assert.equal(reg.eligio, null);
  assert.equal(reg.sin_persona_por, 'owner-away');
  assert.equal(reg.modo, 'new-feature', 'nunca otro modo que el predeterminado');
  assert.equal(reg.copia.default, true);
  assert.equal(reg.cuadro, undefined);
  assert.deepEqual(Object.keys(reg).sort(), CLAVES.filter((k) => k !== 'cuadro').sort());
  // el modo autónomo de la corrida NO es una persona ausente: viene prendido en toda ejecución, y contarlo como ausencia
  // dejaría al dev sin cuadro siempre. Sin click no se registra nada
  const casa2 = tmp('wmc-casa-');
  const act = path.join(stateDir(casa2), 'active');
  fs.mkdirSync(act, { recursive: true });
  fs.writeFileSync(path.join(act, 'ses-2.json'), JSON.stringify({ storyId: '9.9', autonomous: true }));
  const dir2 = repo();
  assert.equal(WMC.sinPersonaDe({ casa: casa2, sesion: 'ses-2' }), null, 'el modo autónomo no cuenta como ausencia');
  assert.equal(WMC.record({ live: true, ahora: AHORA, casa: casa2, repo: dir2, tree, sesion: 'ses-2', cambio: 'wt/a' }).ok, false);
  assert.equal(fs.existsSync(path.join(dir2, '.tycon', 'work-mode-choices')), false, 'sin click no hay registro');
  const c2 = WMC.askFor({ live: true, ahora: AHORA, casa: casa2, tree, sesion: 'ses-2', cambio: 'wt/a' });
  assert.ok(c2 && Array.isArray(c2.questions), 'con el modo autónomo prendido, el dev ve el cuadro');
  // un proceso sin sesión, con la propuesta de la coordinadora
  const casa3 = tmp('wmc-casa-');
  const dir3 = repo();
  const r3 = WMC.record({ live: true, ahora: AHORA, casa: casa3, repo: dir3, tree, sesion: null, cambio: 'wt/a', proposal: 'improvement', why: 'es un ajuste' });
  assert.equal(r3.ok, true, r3.motivo);
  const reg3 = leerUno(dir3);
  assert.equal(reg3.sin_persona_por, 'proceso');
  assert.equal(reg3.sesion, null);
  assert.equal(reg3.modo, 'new-feature');
  assert.match(reg3.nota, /improvement/);
  assert.match(reg3.nota, /es un ajuste/);
  assert.equal(WMC.read({ repo: dir3, casa: casa3 }).aceptados.length, 1);
  // sin id de sesión el arnés usa un nombre de relleno (`_nosession`): cuenta como proceso sin sesión
  const casa5 = tmp('wmc-casa-');
  const dir5 = repo();
  const r5 = WMC.atEntry(base({ casa: casa5, repo: dir5, tree, sesion: '_nosession' }));
  assert.equal(r5.ok, true, r5.motivo);
  const reg5 = leerUno(dir5);
  assert.equal(reg5.sin_persona_por, 'proceso');
  assert.equal(reg5.sesion, null, '«sin sesión», no el nombre de relleno');
  assert.equal(WMC.askFor({ live: true, ahora: AHORA, casa: casa5, tree, sesion: '_nosession', cambio: 'wt/a' }).sinPersona, 'proceso', 'sin sesión no se arma cuadro');
  assert.equal(WMC.proposeModes({ live: true, ahora: AHORA, casa: casa5, tree, sesion: '_nosession', tasks: [{ task: 'x', mode: 'improvement' }] }).ok, false);
  // la persona ausente: la coordinadora deja su propuesta y su porqué al abrir la sesión (`open --proposal --why`), y el
  // registro anota el predeterminado con esa nota
  const casa4 = tmp('wmc-casa-');
  const dir4 = repo();
  const sinAusencia = WMC.openProposal({ live: true, ahora: hace(3), casa: casa4, tree, cwd: dir4, coordinadora: 'coord-1', mode: 'small-change', why: 'arreglo chico' });
  assert.equal(sinAusencia.ok, false, 'con la persona presente, la propuesta va por el cuadro');
  assert.match(sinAusencia.motivo, /la persona está/);
  require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(casa4), quien: 'coord', frase: 'me voy', ahora: hace(10) });
  assert.equal(WMC.openProposal({ live: true, ahora: hace(3), casa: casa4, tree, cwd: dir4, coordinadora: 'coord-1', mode: 'nada', why: 'x' }).ok, false, 'un modo que no existe no se propone');
  assert.equal(WMC.openProposal({ live: false, ahora: hace(3), casa: casa4, tree, cwd: dir4, coordinadora: 'coord-1', mode: 'small-change', why: 'x' }).ok, false, 'apagado no deja nada');
  const op = WMC.openProposal({ live: true, ahora: hace(3), casa: casa4, tree, cwd: dir4, coordinadora: 'coord-1', mode: 'small-change', why: 'arreglo chico' });
  assert.equal(op.ok, true, op.motivo);
  const r4 = WMC.atEntry(base({ casa: casa4, repo: dir4, tree, sesion: 'nueva-4' }));
  assert.equal(r4.ok, true, r4.motivo);
  const reg4 = leerUno(dir4);
  assert.equal(reg4.como, 'sin-persona');
  assert.equal(reg4.modo, 'new-feature', 'nunca otro modo que el predeterminado');
  assert.equal(reg4.sin_persona_por, 'owner-away');
  assert.match(reg4.nota, /Cambio chico/);
  assert.match(reg4.nota, /arreglo chico/);
  assert.equal(fs.existsSync(op.pendiente), false, 'la propuesta pendiente se gasta');
  // si la persona volvió antes de que arranque la sesión, la propuesta sin persona no vale: se descarta y va el cuadro
  const dir6 = repo();
  const op6 = WMC.openProposal({ live: true, ahora: hace(3), casa: casa4, tree, cwd: dir6, coordinadora: 'coord-1', mode: 'small-change', why: 'x' });
  assert.equal(op6.ok, true, op6.motivo);
  require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).clear({ estado: stateDir(casa4) });
  const r6 = WMC.atEntry(base({ casa: casa4, repo: dir6, tree, sesion: 'nueva-6' }));
  assert.equal(r6.ok, false, 'la persona está: no se registra el predeterminado sin su click');
  assert.ok(r6.cuadro && Array.isArray(r6.cuadro.questions), 'se le muestra el cuadro');
  assert.equal(archivos(dir6).length, 0);
  assert.equal(fs.existsSync(op6.pendiente), false, 'la propuesta sin persona vencida se descarta');
  // por la línea de comandos de la coordinadora: apagado, no abre nada
  const coordCli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'coordination.js'), 'open', '--cwd', dir4, '--proposal', 'small-change', '--why', 'x', '--', 'encargo'], { encoding: 'utf8', env: { ...process.env, HOME: casa4, ...MR13().llave({ dir: casa4, prendida: false }) } });
  assert.notEqual(coordCli.status, 0);
  assert.match(`${coordCli.stdout}${coordCli.stderr}`, /--proposal: los modos de trabajo todavía están apagados/);
});

test('T10 WorkModeChoice_OwnerAway_NoArmaCuadro @story-9.5 @ac-9', () => {
  const casa = tmp('wmc-casa-');
  require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(10) });
  const c = WMC.askFor({ live: true, ahora: AHORA, casa, tree: perfil(), sesion: 'ses-1', cambio: 'wt/a' });
  assert.equal(c.questions, undefined, 'no hay cuadro');
  assert.equal(c.sinPersona, 'owner-away');
  assert.match(c.motivo, /predeterminado/);
  // el cuadro de la coordinadora tampoco: no deja propuestas pendientes
  const p = WMC.proposeModes({ live: true, ahora: AHORA, casa, tree: perfil(), sesion: 'coord-1', tasks: [{ task: 'arreglar el login', mode: 'small-change', why: 'chico' }] });
  assert.equal(p.ok, false);
  assert.equal(p.sinPersona, 'owner-away');
  assert.equal(p.cuadros, undefined, 'no hay cuadro de la coordinadora');
  assert.match(p.motivo, /predeterminado/);
});

test('T24 WorkModeChoice_TareasIguales_IdsDistintos @story-9.5 @ac-5', () => {
  // dos tareas con el mismo encargo en una tanda: cada una con su id y su propuesta, sin pisarse
  const casa = tmp('wmc-casa-');
  const p = WMC.proposeModes({ live: true, ahora: AHORA, casa, tree: perfil(), sesion: 'coord-1', tasks: [{ task: 'arreglar bug', mode: 'improvement', why: 'a' }, { task: 'arreglar bug', mode: 'new-feature', why: 'b' }] });
  assert.equal(p.ok, true, p.motivo);
  const ids = p.tareas.map((t) => t.tarea || t.id);
  assert.equal(new Set(ids).size, 2, `ids distintos (${ids.join(', ')})`);
  for (const id of ids) assert.ok(fs.existsSync(path.join(stateDir(casa), 'work-modes', 'proposals', `${id}.json`)) || fs.readdirSync(path.join(stateDir(casa)), { recursive: true }).some((f) => slashPath(String(f)).endsWith(`proposals/${id}.json`)), `propuesta ${id} en el disco`);
  assert.notEqual(p.cuadros ? JSON.stringify(p.cuadros) : '', '', 'hay cuadro');
});

test('T25 WorkModeChoice_ForSession_LaSesionQueVeElCuadro @story-9.5 @ac-15', () => {
  // `adhoc set --for-session`: el cuadro lo ve y lo contesta la sesión que llama, así que el registro se busca con ella
  const { modoAlAbrir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'marker-adhoc.js'));
  const visto = [];
  const fake = { liveIn: () => true, atEntry: (o) => { visto.push(o); return { ok: true, registro: { nombre: 'Mejora' } }; } };
  modoAlAbrir({ WMC: fake, repo: '/r', quienLlama: 's1', destino: 's2' });
  assert.equal(visto.length, 1);
  assert.equal(visto[0].sesion, 's1', 'la sesión que ve el cuadro, no la destino');
  assert.deepEqual([visto[0].repo, 'live' in visto[0]], ['/r', false], 'decide la fecha del grupo del repo');
  assert.equal(modoAlAbrir({ WMC: null, repo: '/r', quienLlama: 's1', destino: 's2' }), null, 'sin el módulo no pide nada');
});

/** Un registro válido de click y la carpeta donde está. */
function valido() {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const r = elegir({ casa, dir, tree: perfil() });
  assert.equal(r.ok, true, r.motivo);
  return { casa, dir, reg: leerUno(dir) };
}
function escribirReg(dir, reg) {
  const carpeta = path.join(dir, '.tycon', 'work-mode-choices');
  fs.mkdirSync(carpeta, { recursive: true });
  const texto = JSON.stringify(reg);
  fs.writeFileSync(path.join(carpeta, `${sha(texto)}.json`), `${texto}\n`);
}

test('T11 WorkModeChoice_Read_Rechazos @story-9.5 @ac-10', () => {
  const { casa, dir, reg } = valido();
  const conHuella = (r) => ({ ...r, cuadro: { ...r.cuadro, huella: SRA.huella(r) } });
  const casos = [
    ['sin cuadro', (() => { const { cuadro, ...r } = reg; return r; })(), /sin cuadro/], // eslint-disable-line no-unused-vars
    ['clave de más', conHuella({ ...reg, extra: 1 }), /clave/],
    ['otra huella', { ...reg, eligio: 'Otro' }, /la huella no es la del archivo/],
    ['copia cambiada', conHuella({ ...reg, copia: { ...reg.copia, name: 'Mejora larga' } }), /la copia no es la de su huella/],
    ['no está en la máquina', conHuella({ ...reg, cuadro: { ...reg.cuadro, aprobacion: 'f'.repeat(64) } }), /el cuadro no está en esta máquina/],
    ['sin persona con otro modo', (() => {
      const { cuadro, ...r } = reg; // eslint-disable-line no-unused-vars
      const copia = { ...r.copia, default: false };
      return { ...r, como: 'sin-persona', eligio: null, sin_persona_por: 'proceso', copia, huella_modo: sha(SRA.canonico(copia)) };
    })(), /sin persona con un modo que no era el predeterminado/],
  ];
  for (const [, r] of casos) escribirReg(dir, r);
  const out = WMC.read({ repo: dir, casa });
  assert.equal(out.aceptados.length, 1, JSON.stringify(out.rechazados));
  assert.equal(out.aceptados[0].huella_modo, reg.huella_modo);
  assert.equal(out.rechazados.length, casos.length);
  for (const [caso, , motivo] of casos) assert.ok(out.rechazados.some((x) => motivo.test(x.motivo)), `${caso}: ${JSON.stringify(out.rechazados.map((x) => x.motivo))}`);
});

test('T13 WorkModeChoice_OtraMaquina_Rechazado @story-9.5 @ac-12', () => {
  const { dir } = valido();
  const otra = tmp('wmc-otra-casa-');
  const out = WMC.read({ repo: dir, casa: otra });
  assert.equal(out.aceptados.length, 0);
  assert.match(out.rechazados[0].motivo, /el cuadro no está en esta máquina/);
});

test('T14 WorkModeChoice_DosRamas_SinChoque @story-9.5 @ac-13', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo({ rama: 'wt/a' });
  assert.equal(elegir({ casa, dir, tree, cambio: 'wt/a', respuesta: 'Mejora' }).ok, true);
  git(dir, 'add', '.tycon');
  git(dir, 'commit', '-q', '-m', 'modo a');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'checkout', '-q', '-b', 'wt/b');
  assert.equal(elegir({ casa, dir, tree, cambio: 'wt/b', sesion: 'ses-b', respuesta: 'Cambio chico' }).ok, true);
  git(dir, 'add', '.tycon');
  git(dir, 'commit', '-q', '-m', 'modo b');
  // a entra a main; b trae main
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'a', 'wt/a');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'checkout', '-q', 'wt/b');
  const m = spawnSync('git', ['merge', '-q', '--no-edit', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(m.status, 0, `sin choque: ${m.stderr}`);
  assert.equal(archivos(dir).length, 2);
  const b = WMC.read({ repo: dir, base: 'origin/main', casa });
  assert.equal(b.aceptados.length, 1);
  assert.equal(b.vigente.nombre, 'Cambio chico');
  git(dir, 'checkout', '-q', 'wt/a');
  const a = WMC.read({ repo: dir, base: 'origin/main~1', casa });
  assert.equal(a.aceptados.length, 1);
  assert.equal(a.vigente.nombre, 'Mejora');
});

test('T15 WorkModeChoice_DosRegistros_ValeElUltimo @story-9.5 @ac-14', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Cambio chico', ahora: hace(20) }).ok, true);
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Mejora', ahora: AHORA }).ok, true, 'subir vale siempre');
  const out = WMC.read({ repo: dir, casa });
  assert.equal(out.aceptados.length, 2);
  assert.equal(out.vigente.nombre, 'Mejora');
  assert.equal(archivos(dir).length, 2, 'ningún registro se borra');
});

test('T16 HarnessSign_WorkMode_Terminal @story-9.5 @ac-19', (t) => {
  MR13().modesOff(t);
  const firma = require(path.join(ROOT, 'scripts', 'lib', 'harness' + '-sign.js'));
  assert.equal(typeof firma.workMode, 'function', 'el subcomando sign work-mode');
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const c = WMC.askFor(base({ casa, tree, sesion: 'codex-1', cambio: 'wt/a' }));
  const preguntas = [];
  const terminal = { windows: false, hay: () => true, preguntar: (q) => { preguntas.push(q); return '2'; } };
  // con los modos apagados anda igual: un pedido que espera su modo se destraba aunque la fecha se haya sacado
  assert.equal(WMC.LIVE, false);
  const r = firma.workMode({ casa, session: 'codex-1', seal: c.sello, tree, tty: terminal, origen: () => ({ ok: true }), ahora: hace(1), signer: 'el-dev' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(preguntas[0], /1\. Funcionalidad nueva \(predeterminado\)/);
  assert.match(preguntas[0], /2\. Mejora/);
  const renglones = oa.leerSesion(casa, 'codex-1');
  assert.equal(renglones.length, 1);
  assert.equal(renglones[0].plataforma, 'codex');
  assert.equal(renglones[0].via, 'terminal');
  assert.equal(renglones[0].texto, 'Mejora');
  assert.ok(firma.marcaDeConstancia({ casa, sesion: 'codex-1', ts: renglones[0].ts }));
  const rec = WMC.record(base({ casa, repo: dir, tree, sesion: 'codex-1', cambio: 'wt/a' }));
  assert.equal(rec.ok, true, rec.motivo);
  assert.equal(leerUno(dir).como, 'terminal');
  assert.equal(leerUno(dir).cuadro.via, 'terminal');
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  // lanzado por la herramienta del agente: no anota
  const casa2 = tmp('wmc-casa-');
  const r2 = firma.workMode({ casa: casa2, session: 'codex-1', seal: c.sello, tree, tty: terminal, origen: () => ({ ok: false, motivo: 'lo lanzó la herramienta del agente' }), ahora: hace(1), live: true });
  assert.equal(r2.code, 2);
  assert.equal(oa.leerSesion(casa2, 'codex-1').length, 0);
});

const PRECIOS = {
  'Funcionalidad nueva': '11 pasos',
  Mejora: '9 pasos · no trae Revisar el plan, Revisión a fondo ni Probar en vivo',
  'Cambio chico': '4 pasos · no trae Validar la historia, Revisar el plan, Revisores, Revisión a fondo ni Probar en vivo',
  Urgencia: 'pasa primero en la fila · 4 pasos · no trae Validar la historia, Revisar el plan, Revisores, Revisión a fondo ni Probar en vivo',
};

// el precio de «Urgencia» cuando trae la frase de fábrica, que ya dice que pasa primero
const SIN_LA_FILA = PRECIOS.Urgencia.replace(/^pasa primero en la fila · /, '');

const FRASES = {
  'Funcionalidad nueva': 'Para algo nuevo que va a usar alguien.',
  Mejora: 'Para mejorar algo que ya existe y ya se usa.',
  'Cambio chico': 'Para un arreglo chico que no necesita historia.',
  Urgencia: 'Para algo roto que no puede esperar: pasa primero.',
};

test('T18 Cuadro_Precio @story-9.18 @ac-20 — cada opción dice lo que cuesta el modo y, si la trae, primero para qué conviene', () => {
  const casa = tmp('wmc-casa-');
  const opciones = (tree) => Object.fromEntries(WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' })).questions[0].options.map((o) => [o.label, o.description]));
  // los de fábrica traen su frase primero; lo que ella ya dice no se repite («pasa primero en la fila» en «Urgencia»). Un cambio
  // sin historia ve los mismos modos y, en los de fábrica, el mismo texto: todos sus pasos corren también sin ella
  assert.deepEqual(opciones(perfil()), {
    'Funcionalidad nueva': `${FRASES['Funcionalidad nueva']} · (predeterminado) · ${PRECIOS['Funcionalidad nueva']}`,
    Mejora: `${FRASES.Mejora} · ${PRECIOS.Mejora}`,
    'Cambio chico': `${FRASES['Cambio chico']} · ${PRECIOS['Cambio chico']}`,
    Urgencia: `${FRASES.Urgencia} · ${SIN_LA_FILA}`,
  });
  // para una historia, los mismos y en el mismo orden, sin lo que falta por no tenerla
  const paraHistoria = WMC.askFor(base({ casa, tree: perfil(), sesion: 'ses-1', cambio: 'wt/a', historia: '9.9' })).questions[0].options;
  assert.deepEqual(paraHistoria.map((o) => o.label), Object.keys(opciones(perfil())));
  assert.ok(paraHistoria.every((o) => !/Sin historia no corre/.test(o.description)));
  // con la frase de fábrica, «pasa primero en la fila» no se repite (la frase ya lo dice) y la opción entra en el teléfono
  for (const [nombre, d] of Object.entries(opciones(perfil()))) assert.ok(d.length <= 200, `${nombre}: ${d.length} letras`);
  // con la frase de la organización, el precio lo sigue diciendo: su frase puede no contarlo
  const urgenciaPropia = perfil({ urgent: { ...fabrica('urgent'), purpose: 'Para lo que no espera' } });
  assert.equal(opciones(urgenciaPropia).Urgencia, `Para lo que no espera · ${PRECIOS.Urgencia}`);
  // y sin frase, también
  const urgenciaSinFrase = { ...fabrica('urgent') };
  delete urgenciaSinFrase.purpose;
  assert.equal(opciones(perfil({ urgent: urgenciaSinFrase })).Urgencia, PRECIOS.Urgencia);
  // un modo propio sin frase no toma la de fábrica: sale sólo el precio
  const sinFrase = { ...fabrica('improvement') };
  delete sinFrase.purpose;
  assert.equal(opciones(perfil({ improvement: sinFrase })).Mejora, PRECIOS.Mejora);
  // con la frase del perfil, va antes del precio, en un solo renglón
  const conFrase = perfil({ improvement: { ...fabrica('improvement'), purpose: 'Para cambiar algo\nque ya anda' } });
  assert.equal(opciones(conFrase).Mejora, `Para cambiar algo que ya anda · ${PRECIOS.Mejora}`);
  // una frase que no es texto no sale, y una con caracteres de control sale sin ellos: también va a la terminal
  assert.equal(WMC.precioDe({ ...fabrica('improvement'), purpose: { a: 1 } }), PRECIOS.Mejora);
  assert.equal(WMC.precioDe({ ...fabrica('improvement'), purpose: 'Para\u001b[31m algo' }), `Para [31m algo · ${PRECIOS.Mejora}`);
  // el cuadro de una propuesta dice lo mismo, y lo lee del mismo perfil
  const p = WMC.proposeModes(base({ casa, tree: conFrase, sesion: 'coord', tasks: [{ task: 'Una tarea', mode: 'improvement', why: 'porque sí' }] }));
  assert.equal(p.ok, true, p.motivo);
  assert.equal(p.cuadros[0].questions[0].options[0].description, `Para cambiar algo que ya anda · Propuesto: porque sí · ${PRECIOS.Mejora}`);
  // apagado: ni cuadro ni precio
  assert.equal(WMC.askFor(base({ live: false, casa, tree: perfil(), sesion: 'ses-1', cambio: 'wt/a' })), null);
});

test('Cuadro_LaMarcaDelPredeterminado_SoloEnElQueLoEs', () => {
  const casa = tmp('wmc-casa-');
  const marcados = (tree, modos) => WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a', ...(modos ? { modos } : {}) })).questions[0].options
    .filter((o) => o.description.includes('(predeterminado)')).map((o) => o.label);
  // entre los que se muestran, esté primero o no; si el cuadro no lo ofrece, no la lleva ninguno
  assert.deepEqual(marcados(perfil()), ['Funcionalidad nueva']);
  assert.deepEqual(marcados(perfil(), ['small-change', 'new-feature']), ['Funcionalidad nueva']);
  assert.deepEqual(marcados(perfil(), ['small-change', 'urgent']), []);
  // el que eligió la organización; con dos marcados en el perfil vale el de fábrica, y la marca va sólo en él
  const conDefault = (id, si) => ({ ...fabrica(id), default: si });
  assert.deepEqual(marcados(perfil({ 'new-feature': conDefault('new-feature', false), improvement: conDefault('improvement', true) })), ['Mejora']);
  assert.deepEqual(marcados(perfil({ improvement: conDefault('improvement', true) })), ['Funcionalidad nueva']);
});

test('T19 TerminalDeCodex_MismoTexto @story-9.18 @ac-21 — la terminal dice de cada modo la misma frase que el cuadro', () => {
  const firma = require(path.join(ROOT, 'scripts', 'lib', 'harness' + '-sign.js'));
  const casa = tmp('wmc-casa-');
  const tree = perfil({ improvement: { ...fabrica('improvement'), purpose: 'Para cambiar algo que ya anda' } });
  const c = WMC.askFor(base({ casa, tree, sesion: 'codex-1', cambio: 'wt/a' }));
  const preguntas = [];
  const terminal = { windows: false, hay: () => true, preguntar: (q) => { preguntas.push(q); return ''; } };
  firma.workMode({ casa, session: 'codex-1', seal: c.sello, tree, tty: terminal, origen: () => ({ ok: true }), ahora: hace(1), live: true });
  const renglones = preguntas[0].split('\n').filter((l) => /^ {2}\d\. /.test(l));
  assert.deepEqual(renglones, [
    `  1. Funcionalidad nueva (predeterminado) — ${FRASES['Funcionalidad nueva']} · ${PRECIOS['Funcionalidad nueva']}`,
    `  2. Mejora — Para cambiar algo que ya anda · ${PRECIOS.Mejora}`,
    `  3. Cambio chico — ${FRASES['Cambio chico']} · ${PRECIOS['Cambio chico']}`,
    `  4. Urgencia — ${FRASES.Urgencia} · ${SIN_LA_FILA}`]);
  // y lo que va después del nombre está, letra por letra y en el mismo orden, en la opción del cuadro: la frase primero
  for (const [i, o] of c.questions[0].options.entries()) {
    const partes = renglones[i].split(' — ')[1].split(' · ');
    let desde = 0;
    for (const p of partes) {
      const k = o.description.indexOf(p, desde);
      assert.ok(k >= desde, `${o.label}: «${p}» en «${o.description}»`);
      desde = k + p.length;
    }
  }
});

test('T17 WorkModeChoice_PrLine @story-9.5 @ac-20', () => {
  const tree = perfil();
  const pr = (dir, casa) => spawnSync(process.execPath, [CLI, 'pr-line', '--repo', dir], { encoding: 'utf8', env: { ...process.env, HOME: casa }, windowsHide: true });
  // la línea de comandos lee la máquina de su HOME: el click y la casa son la misma
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree }).ok, true);
  const c = WMC.prLine({ repo: dir, casa });
  assert.equal(c.code, 0);
  // la hora, en el huso que guardó el registro: la máquina que arma el pedido y la CI que lo compara pueden estar en otros
  assert.match(c.lines[0], /^Modo de trabajo: Mejora · eligió Dev Uno \(click\) · \d{4}-\d{2}-\d{2} \d{2}:\d{2} (UTC|\([+-]\d{2}:\d{2}\))$/);
  // propuesta
  const casaP = tmp('wmc-casa-');
  const p = propuestaContestada({ casa: casaP, tree, respuestas: ['Mejora'] });
  const dirP = repo();
  WMC.openChoice({ casa: casaP, tarea: p.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: dirP, ahora: hace(3), live: true });
  assert.equal(WMC.atEntry(base({ casa: casaP, repo: dirP, tree, sesion: 'n' })).ok, true);
  assert.match(WMC.prLine({ repo: dirP, casa: casaP }).lines[0], /^Modo de trabajo: Mejora · propuso la coordinadora, aprobó Dev Uno · /);
  // sin persona
  const casaS = tmp('wmc-casa-');
  const dirS = repo();
  WMC.record({ live: true, ahora: AHORA, casa: casaS, repo: dirS, tree, sesion: null, cambio: 'wt/a' });
  assert.match(WMC.prLine({ repo: dirS, casa: casaS }).lines[0], /^Modo de trabajo: Funcionalidad nueva · predeterminado, sin persona presente \(proceso\) · /);
  // dos tandas: un renglón por tanda
  const casaT = tmp('wmc-casa-');
  const dirT = repo();
  elegir({ casa: casaT, dir: dirT, tree, tanda: 'a', historia: '9.9', respuesta: 'Mejora' });
  elegir({ casa: casaT, dir: dirT, tree, tanda: 'b', historia: '9.9', respuesta: 'Cambio chico' });
  const t = WMC.prLine({ repo: dirT, casa: casaT });
  assert.equal(t.code, 0);
  // cada tanda suma los pasos que su modo no tiene, y al final lo que sumó el núcleo (acá, no medido)
  const modos = t.lines.filter((l) => l.startsWith('Modo de trabajo'));
  assert.equal(modos.length, 2);
  assert.match(modos[0], /^Modo de trabajo, tanda a: Mejora · /);
  assert.match(modos[1], /^Modo de trabajo, tanda b: Cambio chico · /);
  // sin registro, por la línea de comandos
  const vacio = pr(repo(), tmp('wmc-casa-'));
  assert.equal(vacio.status, 1);
  assert.equal(vacio.stdout.trim(), 'Modo de trabajo: sin registro');
});

test('T18 WorkModeChoice_Apagado_NadaCambia @story-9.5 @ac-21', (t) => {
  MR13().modesOff(t);
  assert.equal(WMC.LIVE, false, 'sin fechas, apagado');
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const tree = perfil();
  // lo que llaman las tres entradas, con lo de fábrica
  assert.equal(WMC.atEntry({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' }), null);
  assert.equal(WMC.askFor({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' }), null);
  assert.equal(WMC.record({ casa, repo: dir, tree, sesion: null, cambio: 'wt/a' }).ok, false);
  assert.equal(WMC.proposeModes({ casa, tree, sesion: 'c', tasks: [{ task: 'x', mode: 'improvement', why: 'y' }] }).ok, false);
  assert.equal(WMC.openChoice({ casa, tarea: 'aaaaaaaaaaaa', coordinadora: 'c', name: 'S', cwd: dir }).ok, false);
  assert.equal(archivos(dir).length, 0);
  assert.ok(!fs.existsSync(path.join(stateDir(casa), 'work-mode-choices')));
  // ninguna variable de la máquina lo prende
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(CLI)}).LIVE))`], { encoding: 'utf8', env: { ...process.env, TYCON_WORK_MODES: '1', TYCON_WORK_MODE_LIVE: '1', LIVE: 'true', ...MR13().llave({ dir: casa, prendida: false }) } });
  assert.equal(r.stdout, 'false');
  // las dos entradas que saben el repo no pasan `live`: decide la fecha de su grupo. La coordinadora, con `WMC.LIVE`,
  // después de mirar la fecha del repo de la tarea (coordination-mode-choice.test.js).
  // Ninguna, con algo de la línea de comandos
  for (const rel of ['skills/tycon-pipeline/scripts/lib/pipeline-start.js', 'skills/tycon-pipeline/scripts/lib/marker-adhoc.js', 'scripts/tools/coordination.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.deepEqual([...new Set(src.match(/\blive:\s*WMC\.\w+/g))], rel.endsWith('coordination.js') ? ['live: WMC.LIVE'] : [], rel);
    assert.doesNotMatch(src, /live:\s*(?:args|opts|f|process)\b/, `${rel}: nada de afuera prende el cuadro`);
  }
  // `open --mode-choice` con el cuadro apagado no abre nada
  const coord = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const o = coord.open({ home: casa, env: {}, name: 'S', cwd: dir, task: 'x', modeChoice: 'aaaaaaaaaaaa' });
  assert.equal(o.ok, false);
  assert.match(o.message, /apagad/);
});

// La versión que corre de la T23 de los modos, que mira en el código quién los carga: con los modos apagados y
// sin registro en la rama, ningún lector abre los modos de la organización. Es lo que cuida que un dev de producto no
// vea nada distinto hasta el día de salida.
// 🔴 mutación: leer los modos antes de mirar si el cuadro está prendido (`modosDe` antes de `on` en askFor, record o
// atEntry), dejar la ficha de una tarea sin mirar LIVE en el gancho, o que la corrida tome el modo predeterminado cuando
// la rama no tiene registro: cualquiera abre los modos con todo apagado.
test('T18b WorkModes_LectoresDetrasDelRegistro_SinRegistroNadieLee @story-9.5 @ac-21', (t) => {
  MR13().modesOff(t);
  const RM = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
  const GANCHO = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
  const leidas = [];
  const original = WM.readModes;
  WM.readModes = (...args) => { leidas.push(new Error('lectura').stack.split('\n')[2].trim()); return original(...args); };
  t.after(() => { WM.readModes = original; });
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const tree = perfil();
  // las entradas del encargo, con lo de fábrica
  assert.equal(WMC.atEntry({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' }), null);
  assert.equal(WMC.askFor({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' }), null);
  assert.equal(WMC.record({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' }).ok, false);
  assert.equal(WMC.proposeModes({ casa, tree, sesion: 'c', tasks: [{ task: 'x', mode: 'improvement', why: 'y' }] }).ok, false);
  // el gancho del cuadro, con una respuesta a un cuadro de modo: sin LIVE no deja ficha
  const sello = `modo de trabajo · tarea ${'a'.repeat(12)} · sesión c`;
  assert.deepEqual(GANCHO.fichasDeTareas(casa, [{ tipo: 'modo', sesion: 'c', ts: new Date(AHORA).toISOString(), pregunta: sello, respuesta: 'Urgencia' }], { tree }), { escritas: [], problemas: [] });
  // la corrida, en una rama sin registro: sin modo, los pasos de hoy
  assert.equal(RM.modeOf({ repo: dir, casa, log: () => {} }), null);
  assert.deepEqual(leidas, [], `nadie lee los modos con todo apagado:\n${leidas.join('\n')}`);
  assert.equal(archivos(dir).length, 0);
  assert.ok(!fs.existsSync(path.join(stateDir(casa), 'work-mode-choices')));
  // la misma espía ve la lectura cuando el cuadro se prende: la prueba no pasa por una espía que nunca mira
  assert.ok(WMC.askFor({ casa, tree, sesion: 'ses-1', cambio: 'wt/a', live: true }));
  assert.ok(leidas.length > 0, 'con el cuadro prendido, askFor lee los modos');
});

test('T20 WorkModeChoice_Tandas_UnModoCadaUna @story-9.5 @ac-15', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const c = WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a', tanda: 'a', historia: '9.9' }));
  assert.match(c.pregunta, /historia 9\.9/);
  assert.match(c.pregunta, /tanda a/);
  assert.equal(elegir({ casa, dir, tree, tanda: 'a', historia: '9.9', respuesta: 'Mejora' }).ok, true);
  assert.equal(elegir({ casa, dir, tree, tanda: 'b', historia: '9.9', respuesta: 'Funcionalidad nueva' }).ok, true);
  const todos = WMC.read({ repo: dir, casa }).aceptados;
  assert.deepEqual(todos.map((r) => r.tanda).sort(), ['a', 'b']);
  assert.equal(WMC.read({ repo: dir, casa, tanda: 'a' }).vigente.nombre, 'Mejora');
  assert.equal(WMC.read({ repo: dir, casa, tanda: 'b' }).vigente.nombre, 'Funcionalidad nueva');
  // arrancar la misma historia sin tanda: un solo modo, con tanda null, sin mezclarse con las otras
  assert.equal(elegir({ casa, dir, tree, historia: '9.9', respuesta: 'Cambio chico' }).ok, true);
  assert.equal(WMC.read({ repo: dir, casa, tanda: null }).vigente.nombre, 'Cambio chico');
  assert.equal(WMC.read({ repo: dir, casa, tanda: 'a' }).vigente.nombre, 'Mejora');
  // el arranque pasa la tanda sólo con --batch
  // el arranque pasa la tanda por su nombre, antes del marcador (run-mode.test.js, T13)
  assert.ok(/const nombreTanda = tanda && tanda\.nombre \? tanda\.nombre : null;[\s\S]*eleccionDelModo\(\{[^}]*tanda: nombreTanda/.test(fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'pipeline-start.js'), 'utf8')), 'el arranque pasa la tanda a la elección');
});

test('T21 WorkModeChoice_SinTandas_UnCuadro @story-9.5 @ac-16', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const c = WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a', historia: '9.9' }));
  assert.equal(c.questions.length, 1);
  assert.doesNotMatch(c.pregunta, /tanda/);
  assert.equal(elegir({ casa, dir, tree, historia: '9.9' }).ok, true);
  assert.equal(leerUno(dir).tanda, null);
});

test('T22 WorkModeChoice_SubirSiempre_BajarAntesDeProgramar @story-9.5 @ac-17', () => {
  const tree = perfil();
  // sube con código: escribe
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Cambio chico', ahora: hace(20) }).ok, true);
  fs.writeFileSync(path.join(dir, 'app.js'), 'x\n');
  git(dir, 'add', 'app.js');
  git(dir, 'commit', '-q', '-m', 'código');
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Funcionalidad nueva' }).ok, true);
  // baja sin código, y con sólo la historia cambiada: escribe
  const casa2 = tmp('wmc-casa-');
  const dir2 = repo();
  assert.equal(elegir({ casa: casa2, dir: dir2, tree, respuesta: 'Funcionalidad nueva', ahora: hace(20) }).ok, true);
  fs.mkdirSync(path.join(dir2, 'specs'));
  fs.writeFileSync(path.join(dir2, 'specs', 'story-9.9.md'), 'h\n');
  git(dir2, 'add', 'specs', '.tycon');
  git(dir2, 'commit', '-q', '-m', 'historia');
  assert.equal(elegir({ casa: casa2, dir: dir2, tree, respuesta: 'Mejora' }).ok, true);
  // baja con un commit de código: no escribe y nombra el archivo
  const casa3 = tmp('wmc-casa-');
  const dir3 = repo();
  assert.equal(elegir({ casa: casa3, dir: dir3, tree, respuesta: 'Funcionalidad nueva', ahora: hace(20) }).ok, true);
  fs.writeFileSync(path.join(dir3, 'app.js'), 'x\n');
  git(dir3, 'add', 'app.js');
  git(dir3, 'commit', '-q', '-m', 'código');
  const no = elegir({ casa: casa3, dir: dir3, tree, respuesta: 'Mejora' });
  assert.equal(no.ok, false);
  assert.match(no.motivo, /bajar de modo sólo vale antes de programar: el cambio ya tiene código/);
  assert.match(no.motivo, /app\.js/);
  // baja con un archivo de código sin commitear
  const casa4 = tmp('wmc-casa-');
  const dir4 = repo();
  assert.equal(elegir({ casa: casa4, dir: dir4, tree, respuesta: 'Funcionalidad nueva', ahora: hace(20) }).ok, true);
  fs.writeFileSync(path.join(dir4, 'lib.js'), 'y\n');
  const no4 = elegir({ casa: casa4, dir: dir4, tree, respuesta: 'Mejora' });
  assert.equal(no4.ok, false);
  assert.match(no4.motivo, /lib\.js/);
  assert.equal(WMC.read({ repo: dir4, casa: casa4 }).vigente.nombre, 'Funcionalidad nueva');
  // baja sin poder mirar el código (sin base: ni main ni master): no escribe, y lo dice
  const casa5 = tmp('wmc-casa-');
  const dir5 = repo();
  assert.equal(elegir({ casa: casa5, dir: dir5, tree, respuesta: 'Mejora', ahora: hace(20) }).ok, true);
  git(dir5, 'remote', 'remove', 'origin');
  git(dir5, 'branch', '-D', 'main');
  const no5 = elegir({ casa: casa5, dir: dir5, tree, respuesta: 'Cambio chico', ahora: hace(10) });
  assert.equal(no5.ok, false, 'sin poder mirar no deja bajar');
  assert.match(no5.motivo, /no pude mirar el código del cambio/);
  assert.equal(WMC.read({ repo: dir5, casa: casa5 }).vigente.nombre, 'Mejora');
  // subir sin poder mirar sí vale
  const si5 = elegir({ casa: casa5, dir: dir5, tree, respuesta: 'Funcionalidad nueva' });
  assert.equal(si5.ok, true, si5.motivo);
});

test('T23 WorkModeChoice_CambioMixto_CuentaComoBajar @story-9.5 @ac-18', () => {
  const mixtoA = { ...fabrica('improvement'), id: 'mixto-a', name: 'Mixto A' };
  mixtoA.steps['run-tests'].checks.mutation = true;
  mixtoA.steps.implement.checks.tests_first = false;
  const mixtoB = { ...JSON.parse(JSON.stringify(mixtoA)), id: 'mixto-b', name: 'Mixto B' };
  mixtoB.steps['run-tests'].checks.mutation = false;
  mixtoB.steps.implement.checks.tests_first = true;
  const tree = perfil({ 'mixto-a': mixtoA, 'mixto-b': mixtoB });
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Mixto A', ahora: hace(20) }).ok, true);
  fs.writeFileSync(path.join(dir, 'app.js'), 'x\n');
  git(dir, 'add', 'app.js');
  git(dir, 'commit', '-q', '-m', 'código');
  const r = elegir({ casa, dir, tree, respuesta: 'Mixto B' });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /bajar de modo sólo vale antes de programar/);
  assert.equal(WMC.sube(mixtoA, mixtoB), false);
  assert.equal(WMC.sube(fabrica('small-change'), fabrica('new-feature')), true);
  // sólo cuentan pasos y casillas que controlan: «Cambio chico» y «Urgencia» difieren sólo en el resumen final, que no
  // controla nada, y cada uno sube al otro
  assert.equal(WMC.sube(fabrica('small-change'), fabrica('urgent')), true);
  assert.equal(WMC.sube(fabrica('urgent'), fabrica('small-change')), true);
  // apagar sólo el resumen final no es bajar; apagar «arreglar la verificación sola», sí
  const sinResumen = fabrica('small-change');
  sinResumen.steps['prepare-commit'].checks.final_summary = false;
  assert.equal(WMC.sube(fabrica('small-change'), sinResumen), true);
  const sinArreglo = fabrica('small-change');
  sinArreglo.steps['prepare-commit'].checks.ci_fix = false;
  assert.equal(WMC.sube(fabrica('small-change'), sinArreglo), false);
  // una mezcla con una bajada de verdad sigue negada aunque el resumen final suba
  const mixtoC = JSON.parse(JSON.stringify(mixtoB));
  mixtoC.steps['prepare-commit'].checks.final_summary = true;
  const mixtoD = JSON.parse(JSON.stringify(mixtoA));
  mixtoD.steps['prepare-commit'].checks.final_summary = false;
  assert.equal(WMC.sube(mixtoD, mixtoC), false);
});

// CambioChicoAUrgencia_ConCodigo_SePuede
// 🔴 Falla con: el resumen final contado como casilla para bajar de modo. Con código ya escrito, pasar de «Cambio chico»
//    a «Urgencia» se negaba como bajada, y hoy se puede.
test('CambioChicoAUrgencia_ConCodigo_SePuede @story-9.11 @ac-4', () => {
  const tree = perfil({});
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Cambio chico', ahora: hace(20) }).ok, true);
  fs.writeFileSync(path.join(dir, 'app.js'), 'x\n');
  git(dir, 'add', 'app.js');
  git(dir, 'commit', '-q', '-m', 'código');
  const r = elegir({ casa, dir, tree, respuesta: 'Urgencia' });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(WMC.read({ repo: dir, casa }).vigente.nombre, 'Urgencia');
});

test('Choose_ParaUnArreglo_DiceQueLaHistoriaSigueConElSuyo_TambienConLosMismosPasos', () => {
  const avisoDe = (deLaHistoria, delArreglo) => {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    const o = { casa, repo: dir, tree: perfil(), sesion: 'ses-1', ahora: AHORA };
    assert.equal(elegir({ casa, dir, tree: o.tree, historia: '9.9', respuesta: deLaHistoria, ahora: hace(20) }).ok, true);
    clickear(casa, 'ses-1', choose(o).cuadro.pregunta, delArreglo);
    const r = choose(o);
    assert.equal(r.ok, true, r.motivo);
    assert.equal(r.registro.nombre, delArreglo);
    return r.aviso;
  };
  assert.match(avisoDe('Urgencia', 'Cambio chico'), /^la historia 9\.9 sigue con «Urgencia», que tiene los mismos pasos: para cambiarle el modo, corré choose desde la sesión que la lleva$/);
  assert.match(avisoDe('Mejora', 'Cambio chico'), /^la historia 9\.9 sigue con «Mejora», que pide más: /);
  // el que pide más se lo cambia, y con el mismo modo no hay nada que decir
  assert.doesNotMatch(String(avisoDe('Cambio chico', 'Mejora')), /sigue con/);
  assert.doesNotMatch(String(avisoDe('Mejora', 'Mejora')), /sigue con/);
});

test('T26 WorkModeChoice_AtEntry_ModoYaElegido_NoPregunta', () => {
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js'));
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Mejora', ahora: hace(20) }).ok, true);
  const entrar = (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', ...o }));
  const sigueMejora = (r, que) => {
    assert.equal(r.ok, true, `${que}: ${r.motivo}`);
    assert.equal(r.registro.nombre, 'Mejora', que);
    assert.equal(r.aviso, undefined, `${que}: nada que avisar`);
    assert.ok(fs.existsSync(r.archivo), `${que}: dice el archivo del registro`);
    assert.equal(archivos(dir).length, 1, `${que}: sin otro registro`);
  };
  sigueMejora(entrar(), 'la misma sesión, después de una pausa');
  sigueMejora(entrar({ sesion: 'ses-2', historia: '9.9' }), 'otra sesión retoma la historia');
  // la prioridad del cambio pasa a la sesión que lo trabaja ahora
  const vigentes = path.join(stateDir(casa), 'work-mode-choices', 'vigentes');
  assert.deepEqual(fs.readdirSync(vigentes).map((f) => JSON.parse(fs.readFileSync(path.join(vigentes, f), 'utf8')).sesion), ['ses-2']);
  // un segundo arreglo rápido en la misma rama
  const { modoAlAbrir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'marker-adhoc.js'));
  const prendido = { liveIn: () => true, atEntry: (o) => WMC.atEntry(base({ ...o, casa, tree })) };
  sigueMejora(modoAlAbrir({ WMC: prendido, repo: dir, quienLlama: 'ses-3', destino: 'ses-3' }), 'el segundo arreglo rápido');
  // abierto por otra: la prioridad es de la sesión que lo trabaja, no de la que lo abre
  sigueMejora(modoAlAbrir({ WMC: prendido, repo: dir, quienLlama: 'coord-1', destino: 'ses-4' }), 'el arreglo rápido delegado');
  assert.deepEqual(fs.readdirSync(vigentes).map((f) => JSON.parse(fs.readFileSync(path.join(vigentes, f), 'utf8')).sesion), ['ses-4']);
  // con la persona ausente no se registra el predeterminado encima, tampoco con una propuesta de la coordinadora
  OA.set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(10) });
  sigueMejora(entrar(), 'la persona se fue');
  const op = WMC.openProposal(base({ casa, tree, cwd: dir, coordinadora: 'coord-1', mode: 'small-change', why: 'x' }));
  assert.equal(op.ok, true, op.motivo);
  sigueMejora(entrar(), 'la persona se fue y la coordinadora propuso otro');
  assert.equal(fs.existsSync(op.pendiente), false, 'la propuesta no queda para otra rama de la carpeta');
  OA.clear({ estado: stateDir(casa) });
  // otra tanda y otra rama no tienen modo: el cuadro
  assert.ok(entrar({ tanda: 'b' }).cuadro.questions, 'otra tanda pregunta');
  assert.ok(entrar({ cambio: 'wt/otra' }).cuadro.questions, 'otra rama pregunta');
  // el registro que ya está en la base es de un cambio anterior: pregunta
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'modo');
  git(dir, 'push', '-q', 'origin', 'HEAD:main');
  assert.ok(entrar().cuadro.questions, 'el registro de la base no cuenta');
  // el click es de otra máquina: rechazado, pregunta
  const ajena = repo();
  assert.equal(elegir({ casa: tmp('wmc-casa-'), dir: ajena, tree }).ok, true);
  assert.ok(entrar({ repo: ajena }).cuadro.questions, 'un registro rechazado no cuenta');
  // el que se registró sin la persona se usa igual cuando vuelve
  const casa2 = tmp('wmc-casa-');
  const dir2 = repo();
  assert.equal(WMC.atEntry(base({ casa: casa2, repo: dir2, tree, sesion: null })).registro.como, 'sin-persona');
  const vuelve = WMC.atEntry(base({ casa: casa2, repo: dir2, tree, sesion: 'ses-1' }));
  assert.equal(vuelve.ok, true, vuelve.motivo);
  assert.equal(vuelve.registro.como, 'sin-persona');
  assert.equal(archivos(dir2).length, 1);
});

test('WorkModeChoice_ModoArchivadoDespues_ElRegistroSigueValiendo @story-9.16 @ac-26', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil(), respuesta: 'Mejora', ahora: hace(20) }).ok, true);
  // quien mantiene lo archiva con el trabajo por la mitad: sigue con el modo de su día, y un trabajo nuevo no lo ofrece
  const tree = perfil({ improvement: { archived: true } });
  const sigue = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1' }));
  assert.equal(sigue.ok, true, sigue.motivo);
  assert.equal(sigue.registro.nombre, 'Mejora');
  assert.equal(sigue.registro.copia.archived, false, 'la copia es la de su día');
  const leido = WMC.read({ repo: dir, casa });
  assert.deepEqual([leido.aceptados.length, leido.rechazados.length, leido.vigente.modo], [1, 0, 'improvement']);
  const otra = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/otra' }));
  assert.ok(!otra.cuadro.questions[0].options.some((o) => o.label === 'Mejora'));
});

test('T27 WorkModeChoice_AtEntry_LaEleccionNuevaGana', () => {
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js'));
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Cambio chico', ahora: hace(25) }).ok, true);
  // un click nuevo en el cuadro de la entrada, sin usar, gana al modo que ya tenía la rama
  const c = WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  clickear(casa, 'ses-1', c.pregunta, 'Mejora', { ahora: hace(5) });
  // y vale aunque la persona se haya ido después de contestar
  OA.set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(2) });
  const r = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1' }));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.registro.nombre, 'Mejora');
  assert.equal(r.registro.como, 'click');
  OA.clear({ estado: stateDir(casa) });
  // elegir otro a propósito (`choose`) sigue pidiendo el cuadro y registra lo que se contestó
  const elegirOtro = () => choose({ casa, repo: dir, tree, sesion: 'ses-1', ahora: AHORA + 2 * 60000 });
  const pide = elegirOtro();
  assert.equal(pide.ok, false);
  assert.ok(pide.cuadro.questions, 'choose no se conforma con el modo vigente');
  clickear(casa, 'ses-1', pide.cuadro.pregunta, 'Funcionalidad nueva', { ahora: AHORA + 60000 });
  assert.equal(elegirOtro().registro.nombre, 'Funcionalidad nueva');
  assert.equal(archivos(dir).length, 3);
  // el mismo cuadro contestado dos veces: queda lo último, y el click viejo no baja el modo en la entrada siguiente
  const casa2 = tmp('wmc-casa-');
  const dir2 = repo();
  const c2 = WMC.askFor(base({ casa: casa2, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  clickear(casa2, 'ses-1', c2.pregunta, 'Mejora', { ahora: hace(6) });
  clickear(casa2, 'ses-1', c2.pregunta, 'Funcionalidad nueva', { ahora: hace(5) });
  for (const vez of ['primera', 'segunda']) {
    assert.equal(WMC.atEntry(base({ casa: casa2, repo: dir2, tree, sesion: 'ses-1' })).registro.nombre, 'Funcionalidad nueva', vez);
  }
  assert.equal(archivos(dir2).length, 1);
  // el predeterminado que puso un proceso sin sesión no le gana a lo que la persona ya había contestado
  const casa3 = tmp('wmc-casa-');
  const dir3 = repo();
  const c3 = WMC.askFor(base({ casa: casa3, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  clickear(casa3, 'ses-1', c3.pregunta, 'Mejora', { ahora: hace(5) });
  assert.equal(WMC.atEntry(base({ casa: casa3, repo: dir3, tree, sesion: null, ahora: hace(2) })).registro.como, 'sin-persona');
  for (const vez of ['primera', 'segunda']) {
    assert.equal(WMC.atEntry(base({ casa: casa3, repo: dir3, tree, sesion: 'ses-1' })).registro.nombre, 'Mejora', vez);
  }
});

test('T29 WorkModeChoice_AtEntry_VigenteSinHistoria', () => {
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, tanda: 'b1', historia: '9.9', respuesta: 'Cambio chico', ahora: hace(20) }).ok, true);
  const entrar = (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', tanda: 'b1', ...o }));
  // lo eligió una persona: vale para la historia y para el camino corto, y no se vuelve a preguntar
  assert.equal(entrar({ historia: '9.9' }).registro.nombre, 'Cambio chico');
  assert.equal(entrar().registro.nombre, 'Cambio chico');
  // con la persona ausente no hay a quién preguntarle: queda lo que eligió, nunca el predeterminado encima
  require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(2) });
  assert.equal(entrar({ historia: '9.9' }).registro.nombre, 'Cambio chico');
  assert.equal(archivos(dir).length, 1);
});

test('T30 WorkModeChoice_AtEntry_RespuestaInvalidaOPendienteVencida_VuelveElCuadro', () => {
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js'));
  const tree = perfil();
  // un nombre que no existe, escrito en «Other»: la entrada y `choose` dicen cuáles valen y vuelven a mostrar el cuadro
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const entrar = (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', ...o }));
  const { pregunta } = entrar().cuadro;
  clickear(casa, 'ses-1', pregunta, 'Rapidito', { ahora: hace(6) });
  for (const r of [entrar(), entrar(), choose({ casa, repo: dir, tree, sesion: 'ses-1', ahora: AHORA })]) {
    assert.equal(r.ok, false);
    assert.match(r.motivo, /«Rapidito» no es un modo .*Mejora.*Mostrá este cuadro tal cual/);
    assert.ok(r.cuadro.questions, r.motivo);
  }
  assert.equal(archivos(dir).length, 0);
  // el click nuevo vale
  clickear(casa, 'ses-1', pregunta, 'Mejora', { ahora: hace(3) });
  for (const vez of ['primera', 'segunda']) assert.equal(entrar().registro.nombre, 'Mejora', vez);
  assert.equal(archivos(dir).length, 1);
  // y la respuesta inválida de antes no vuelve a leerse después de elegir para una historia
  const casa3 = tmp('wmc-casa-');
  const dir3 = repo();
  const conHistoria = () => WMC.atEntry(base({ casa: casa3, repo: dir3, tree, sesion: 'ses-1', historia: '9.9' }));
  const c3 = conHistoria().cuadro;
  clickear(casa3, 'ses-1', c3.pregunta, 'Rapidito', { ahora: hace(6) });
  clickear(casa3, 'ses-1', c3.pregunta, 'Cambio chico', { ahora: hace(5) });
  assert.equal(conHistoria().registro.nombre, 'Cambio chico');
  assert.equal(conHistoria().registro.nombre, 'Cambio chico', 'no vuelve a preguntar');
  // contestó mal y se fue: el predeterminado, como sin respuesta
  const casa2 = tmp('wmc-casa-');
  const dir2 = repo();
  const entrar2 = () => WMC.atEntry(base({ casa: casa2, repo: dir2, tree, sesion: 'ses-1' }));
  clickear(casa2, 'ses-1', entrar2().cuadro.pregunta, 'Rapidito', { ahora: hace(6) });
  OA.set({ estado: stateDir(casa2), quien: 'coord', frase: 'me voy', ahora: hace(2) });
  assert.equal(entrar2().registro.como, 'sin-persona');
  // la elección de la coordinadora que ya no vale (gastada, ilegible o con un nombre que no existe) se borra
  const pendienteCon = (respuesta, romper) => {
    const c = tmp('wmc-casa-');
    const d = repo();
    const p = propuestaContestada({ casa: c, tree, respuestas: [respuesta] });
    const op = WMC.openChoice({ casa: c, tarea: p.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: d, ahora: hace(3), live: true });
    assert.equal(op.ok, true, op.motivo);
    if (romper) romper(op.pendiente, c);
    return { c, d, archivo: op.pendiente };
  };
  // la coordinadora abrió la misma tarea en otra carpeta, y esa sesión ya usó el click
  const gastada = (f, casaDeEsa) => {
    const otro = repo();
    const { tarea } = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(WMC.openChoice({ casa: casaDeEsa, tarea, coordinadora: 'coord-1', name: 'S2', cwd: otro, ahora: hace(3), live: true }).ok, true);
    assert.equal(WMC.atEntry(base({ casa: casaDeEsa, repo: otro, tree, sesion: 'otra' })).registro.nombre, 'Mejora');
  };
  for (const [que, respuesta, romper, dice] of [
    ['ya gastada', 'Mejora', gastada, /esa tarea no tiene modo elegido/],
    ['ilegible', 'Mejora', (f) => fs.writeFileSync(f, '{'), /esa tarea no tiene modo elegido/],
    ['nombre que no existe', 'Rapidito', null, /«Rapidito» no es un modo activo/],
  ]) {
    const { c, d, archivo } = pendienteCon(respuesta, romper);
    const va = () => WMC.atEntry(base({ casa: c, repo: d, tree, sesion: 'nueva' }));
    const r = va();
    assert.match(r.motivo, dice, que);
    assert.ok(r.cuadro.questions, `${que}: vuelve el cuadro`);
    assert.equal(fs.existsSync(archivo), false, `${que}: la pendiente se borra`);
    clickear(c, 'nueva', r.cuadro.pregunta, 'Cambio chico', { ahora: hace(1) });
    assert.equal(va().registro.nombre, 'Cambio chico', `${que}: vale el click nuevo`);
  }
  // la que baja de modo con código ya escrito se rechaza y también se borra: si no, la toma otro cambio de la carpeta
  const { c, d, archivo } = pendienteCon('Cambio chico');
  const elegirAntes = () => choose({ casa: c, repo: d, tree, sesion: 'ses-1', ahora: hace(20) });
  clickear(c, 'ses-1', elegirAntes().cuadro.pregunta, 'Funcionalidad nueva', { ahora: hace(21) });
  assert.equal(elegirAntes().registro.nombre, 'Funcionalidad nueva');
  fs.writeFileSync(path.join(d, 'nuevo.js'), 'x\n');
  const baja = () => WMC.atEntry(base({ casa: c, repo: d, tree, sesion: 'nueva' }));
  assert.match(baja().motivo, /el cambio ya tiene código \(nuevo\.js\)/);
  assert.equal(fs.existsSync(archivo), false, 'la rechazada se borra');
  assert.equal(baja().registro.nombre, 'Funcionalidad nueva');
});

test('T32 WorkModeChoice_AtEntry_EleccionNuevaQueFalla_ConModoVigente', () => {
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js'));
  const tree = perfil();
  /** Una rama que ya tiene `modo`, elegido en `en`, con la entrada de su sesión. */
  const conModo = (modo, en) => {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    assert.equal(elegir({ casa, dir, tree, respuesta: modo, ahora: en }).ok, true);
    return { casa, dir, entrar: (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', ...o })) };
  };
  /** La elección pendiente de la coordinadora para esa carpeta, contestada con `respuesta` hace 4 minutos. */
  const abrir = ({ casa, dir }, respuesta) => {
    const p = propuestaContestada({ casa, tree, respuestas: [respuesta] });
    const op = WMC.openChoice({ casa, tarea: p.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: dir, ahora: hace(3), live: true });
    assert.equal(op.ok, true, op.motivo);
    return op.pendiente;
  };
  // la persona contestó algo que no es un modo: no sigue el de antes sin decirlo, vuelve el cuadro
  const a = conModo('Mejora', hace(20));
  clickear(a.casa, 'ses-1', WMC.askFor(base({ casa: a.casa, tree, sesion: 'ses-1', cambio: 'wt/a' })).pregunta, 'Rapidito', { ahora: hace(5) });
  const ra = a.entrar();
  assert.match(ra.motivo, /«Rapidito» no es un modo/);
  assert.ok(ra.cuadro.questions);
  // si se fue, sigue el que tenía, y se dice qué se descartó
  OA.set({ estado: stateDir(a.casa), quien: 'coord', frase: 'me voy', ahora: hace(2) });
  const sola = a.entrar();
  assert.equal(sola.registro.nombre, 'Mejora');
  assert.match(sola.aviso, /«Rapidito» no es un modo/);
  // contestó otro modo y venció sin usarse: se dice y se pregunta; el que ya se usó no vuelve a preguntar
  const cuadroDe = (x) => WMC.askFor(base({ casa: x.casa, tree, sesion: 'ses-1', cambio: 'wt/a' }));
  const enLaTerminal = (x, ahora) => {
    const r = require(path.join(ROOT, 'scripts', 'lib', 'harness' + '-sign.js')).workMode({ casa: x.casa, session: 'ses-1', seal: cuadroDe(x).sello, tree, ahora, signer: 'el-dev', live: true,
      tty: { windows: false, hay: () => true, preguntar: () => '1' }, origen: () => ({ ok: true }) });
    assert.equal(r.code, 0, r.lines.join('\n'));
  };
  const conClick = (x, ahora) => clickear(x.casa, 'ses-1', cuadroDe(x).pregunta, 'Funcionalidad nueva', { ahora });
  for (const [como, contestar, minutos] of [['click', conClick, 31], ['terminal', enLaTerminal, 31], ['al otro día', conClick, 20 * 60]]) {
    const v = conModo('Mejora', hace(minutos + 30));
    assert.equal(v.entrar().registro.nombre, 'Mejora', como);
    contestar(v, hace(minutos));
    const rv = v.entrar();
    assert.match(String(rv.motivo), /«Funcionalidad nueva» venció sin usarse/, como);
    assert.ok(rv.cuadro.questions, como);
  }
  // el que se rechazó por bajar con código escrito se dice una vez: después sigue el que tenía, sin volver a preguntar
  // (tampoco vuelve otro que la persona ya había reemplazado con ése)
  const h = conModo('Mejora', hace(20));
  fs.writeFileSync(path.join(h.dir, 'app.js'), 'x\n');
  clickear(h.casa, 'ses-1', cuadroDe(h).pregunta, 'Funcionalidad nueva', { ahora: hace(6) });
  clickear(h.casa, 'ses-1', cuadroDe(h).pregunta, 'Cambio chico', { ahora: hace(5) });
  assert.match(h.entrar().motivo, /el cambio ya tiene código/);
  for (const o of [{}, { ahora: AHORA + 60 * 60000 }]) {
    const r = h.entrar(o);
    assert.equal(r.ok, true, r.motivo);
    assert.equal(r.registro.nombre, 'Mejora');
  }
  // lo mismo con la elección de la coordinadora que ya no vale
  const b = conModo('Mejora', hace(20));
  fs.writeFileSync(abrir(b, 'Cambio chico'), '{');
  const rb = b.entrar();
  assert.match(rb.motivo, /esa tarea no tiene modo elegido/);
  assert.ok(rb.cuadro.questions);
  // y sin modo previo ni persona: el predeterminado, con el motivo
  const casa = tmp('wmc-casa-');
  const c = { casa, dir: repo() };
  fs.writeFileSync(abrir(c, 'Cambio chico'), '{');
  OA.set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(2) });
  const rc = WMC.atEntry(base({ casa, repo: c.dir, tree, sesion: 'ses-1' }));
  assert.equal(rc.registro.como, 'sin-persona');
  assert.match(rc.aviso, /esa tarea no tiene modo elegido/);
  // la persona eligió después otro modo a mano: el click de antes en el cuadro de la coordinadora no lo pisa
  const d = conModo('Funcionalidad nueva', hace(2));
  const pendiente = abrir(d, 'Cambio chico');
  const rd = d.entrar();
  assert.equal(rd.registro.nombre, 'Funcionalidad nueva');
  assert.equal(rd.aviso, undefined);
  assert.equal(fs.existsSync(pendiente), false, 'la elección vieja se borra');
  // hay uno más nuevo que esta máquina no puede comprobar: no sigue el viejo sin preguntar
  const e = conModo('Mejora', hace(20));
  const traer = (dir, o = {}) => {
    const { archivo } = elegir({ casa: tmp('wmc-casa-'), dir: repo(), tree, respuesta: 'Funcionalidad nueva', ahora: hace(10), ...o });
    fs.mkdirSync(path.join(dir, '.tycon', 'work-mode-choices'), { recursive: true });
    fs.copyFileSync(archivo, path.join(dir, '.tycon', 'work-mode-choices', path.basename(archivo)));
  };
  const seFue = (cual) => OA.set({ estado: stateDir(cual), quien: 'coord', frase: 'me voy', ahora: hace(2) });
  traer(e.dir, { tanda: 'b' });
  traer(e.dir, { ahora: hace(25) });
  assert.equal(e.entrar().registro.nombre, 'Mejora', 'ni el de otra tanda ni uno más viejo hacen preguntar');
  traer(e.dir);
  const re = e.entrar();
  assert.match(re.motivo, /no puede dar por elegido: el cuadro no está en esta máquina/);
  seFue(e.casa);
  const reSola = e.entrar();
  assert.equal(reSola.registro.nombre, 'Mejora');
  assert.match(reSola.aviso, /no está en esta máquina/);
  OA.clear({ estado: stateDir(e.casa) });
  clickear(e.casa, 'ses-1', re.cuadro.pregunta, 'Funcionalidad nueva', { ahora: hace(1) });
  for (const vez of ['primera', 'segunda']) {
    const r = e.entrar();
    assert.equal(r.registro.nombre, 'Funcionalidad nueva', vez);
    assert.equal(r.aviso, undefined, vez);
  }
  // si es el único que hay y no está la persona, el predeterminado no se pone callado
  const f = { casa: tmp('wmc-casa-'), dir: repo() };
  traer(f.dir);
  seFue(f.casa);
  assert.match(WMC.atEntry(base({ casa: f.casa, repo: f.dir, tree, sesion: 'ses-1' })).aviso, /no está en esta máquina/);
  // el predeterminado que puso un proceso no le gana a lo que la persona contestó antes en el cuadro de la coordinadora
  const g = { casa: tmp('wmc-casa-'), dir: repo() };
  assert.equal(WMC.atEntry(base({ casa: g.casa, repo: g.dir, tree, sesion: null, ahora: hace(3.5) })).registro.como, 'sin-persona');
  abrir(g, 'Funcionalidad nueva');
  assert.equal(WMC.atEntry(base({ casa: g.casa, repo: g.dir, tree, sesion: 'ses-1' })).registro.nombre, 'Funcionalidad nueva');
});

// --- el camino corto que abre una firma delegada, con la persona ausente ---------------------------------------------

/** La firma de abrir el camino corto, en el registro de esa casa, como la deja `firmar()` de owner-window.js. */
function firmarCarril(casa, { via = 'delegacion', destino = 'ses-trabajo', ahora = AHORA - 1000, firma = 'adhoc-lane' } = {}) {
  const comun = { delegacion: 'delegation', automatica: 'automatic', click: 'click' }[via];
  const ts = new Date(ahora).toISOString();
  const r = require(path.join(ROOT, 'scripts', 'lib', 'signature-log.js')).appendSignature({ signature: firma, via: comun, orderedBy: 'coord-1', target: destino, reason: 'x', home: casa, now: ahora, huella: () => ({ huella: 'm' }),
    gatesLine: { ts, name: `${firma}-signed`, status: 'ok', via, sesion: 'coord-1', destino, resumen: 'x' } });
  assert.equal(r.ok, true, r.error);
}
/** El registro de firmas de esa casa, tal cual está en el disco. */
const firmasDe = (casa) => { try { return fs.readFileSync(path.join(stateDir(casa), 'signatures.jsonl'), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
const irse = (casa) => require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(casa), quien: 'coord', frase: 'me voy', ahora: hace(10) });
const POR_DELEGACION = { via: 'delegacion' };
const POR_TRAMITE = { via: 'delegacion', automatica: true };
/** Lo que hace `adhoc set --for-session` después de la firma: la coordinadora corre el comando y otra sesión trabaja. */
const abrirDelegado = (o) => WMC.atEntry(base({ sesion: 'coord-1', sesionDeTrabajo: 'ses-trabajo', firma: POR_DELEGACION, why: 'el freno lee mal una ruta', ...o }));
/** Una casa con la persona ausente y la firma dada, y un repo. */
function deNoche({ ausente = true, firma = {} } = {}) {
  const casa = tmp('wmc-casa-');
  if (ausente) irse(casa);
  if (firma) firmarCarril(casa, firma);
  return { casa, dir: repo(), tree: perfil() };
}

test('RecordDelegado_DuenoAusente_ModoSinHistoria', () => {
  const { casa, dir, tree } = deNoche();
  const r = abrirDelegado({ casa, repo: dir, tree });
  assert.equal(r.ok, true, r.motivo);
  const reg = leerUno(dir);
  assert.deepEqual(Object.keys(reg).sort(), CLAVES.filter((k) => k !== 'cuadro').sort());
  assert.deepEqual([reg.modo, reg.como, reg.eligio, reg.propuso, reg.sin_persona_por, reg.sesion, reg.nota],
    ['small-change', 'sin-persona', null, 'coordinadora', 'delegacion', 'ses-trabajo', 'el freno lee mal una ruta']);
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], /^Modo de trabajo: Cambio chico · lo abrió la coordinadora por tu delegación · 2026-12-0[67] \d{2}:\d{2} (UTC|\([+-]\d{2}:\d{2}\))$/);
  // el segundo arreglo de la rama usa el que ya está
  firmarCarril(casa, { ahora: AHORA + 59000 });
  const otra = abrirDelegado({ casa, repo: dir, tree, ahora: AHORA + 60000 });
  assert.equal(otra.registro.en, reg.en, otra.motivo);
  assert.equal(archivos(dir).length, 1);
  // la nota se publica con el pedido: sin rutas de la máquina
  const n = deNoche();
  assert.equal(abrirDelegado({ ...n, repo: n.dir, why: 'mirá /Users/dev/privado/plan.md' }).ok, true);
  assert.ok(!leerUno(n.dir).nota.includes('privado'), leerUno(n.dir).nota);
  // la propuesta que dejó al abrir la sesión no lo sube al predeterminado, y se gasta
  const p = deNoche();
  const op = WMC.openProposal({ live: true, ahora: hace(3), casa: p.casa, tree: p.tree, cwd: p.dir, coordinadora: 'coord-1', mode: 'improvement', why: 'x' });
  assert.equal(abrirDelegado({ ...p, repo: p.dir }).registro.modo, 'small-change');
  assert.equal(fs.existsSync(op.pendiente), false);
  // lo que la persona aprobó antes de irse gana
  const q = deNoche();
  const c = WMC.askFor(base({ casa: q.casa, tree: q.tree, sesion: 'coord-1', cambio: 'wt/a', presente: true }));
  clickear(q.casa, 'coord-1', c.pregunta, 'Urgencia');
  assert.equal(abrirDelegado({ ...q, repo: q.dir }).registro.como, 'click');
});

test('RecordDelegado_FirmaDeTramite_DiceLaSesion', () => {
  const { casa, dir, tree } = deNoche({ firma: { via: 'automatica', destino: 'ses-1' } });
  const r = abrirDelegado({ casa, repo: dir, tree, sesion: 'ses-1', sesionDeTrabajo: undefined, firma: POR_TRAMITE });
  assert.equal(r.ok, true, r.motivo);
  assert.deepEqual([r.registro.modo, r.registro.propuso, r.registro.sesion], ['small-change', null, 'ses-1']);
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], /Cambio chico · lo abrió la sesión con la delegación del perfil · /);
});

/** Un repo que se publica: su árbol trae la señal del control de nombres (new-names.js), ya en la base. */
function repoPublicado() {
  const dir = repo();
  fs.mkdirSync(path.join(dir, 'scripts', 'setup'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'setup', 'public-remotes.json'), '{"remotes":[]}\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'la copia publicada');
  git(dir, 'push', '-q', 'origin', 'HEAD:main');
  git(dir, 'fetch', '-q', 'origin');
  return dir;
}
/** El control de nombres reales sobre lo preparado, con una lista inventada que tiene ese nombre. */
function controlDeNombres(dir, patron) {
  const lista = path.join(tmp('wmc-lista-'), 'denylist.json');
  fs.writeFileSync(lista, JSON.stringify({ terminos: [{ patron, categoria: 'persona', palabra: true }], permitidos: [] }));
  const env = { ...process.env, HOME: tmp('wmc-home-'), TYCON_HOME: tmp('wmc-tycon-'), TYCON_PUBLISH_DENYLIST: lista };
  const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'publishing', 'new-names.js'), '--repo', dir], { cwd: dir, env, encoding: 'utf8', windowsHide: true });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('Record_RepoQueSePublica_SaleSinNombreNiSesion_YElControlDeNombresLoDejaPasar', () => {
  const casa = tmp('wmc-casa-');
  const dir = repoPublicado();
  const r = elegir({ casa, dir, tree: perfil() });
  assert.equal(r.ok, true, r.motivo);
  const texto = fs.readFileSync(r.archivo, 'utf8');
  assert.ok(!texto.includes('Dev Uno') && !texto.includes('ses-1'), texto);
  const reg = leerUno(dir);
  assert.deepEqual(Object.keys(reg).sort(), [...CLAVES].sort(), 'las claves son las de siempre');
  assert.deepEqual([reg.eligio, reg.sesion, reg.como], [null, null, 'click']);
  // el registro vale en la máquina y en la CI, y el pedido dice que eligió una persona
  assert.equal(WMC.read({ repo: dir, casa }).vigente.modo, 'improvement');
  assert.equal(require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js')).verificarRegistro({ texto }).ok, true);
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], /^Modo de trabajo: Mejora · eligió la persona \(click\) · /);
  // la ficha de la prioridad es de la máquina: sigue con la sesión verdadera
  const fichas = path.join(stateDir(casa), 'work-mode-choices', 'vigentes');
  assert.deepEqual(fs.readdirSync(fichas).map((f) => JSON.parse(fs.readFileSync(path.join(fichas, f), 'utf8')).sesion), ['ses-1']);
  git(dir, 'add', '-A');
  const bien = controlDeNombres(dir, 'Dev Uno');
  assert.equal(bien.code, 0, bien.out);
  // el control mira de verdad ese archivo: con el nombre adentro, frena
  fs.writeFileSync(r.archivo, texto.replace('"eligio":null', '"eligio":"Dev Uno"'));
  git(dir, 'add', '-A');
  const mal = controlDeNombres(dir, 'Dev Uno');
  assert.equal(mal.code, 1, mal.out);
});

test('Record_RepoQueNoSePublica_SaleConElNombreYLaSesion_ComoSiempre', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
  const reg = leerUno(dir);
  assert.deepEqual([reg.eligio, reg.sesion], ['Dev Uno', 'ses-1']);
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], /· eligió Dev Uno \(click\) · /);
  assert.equal(fs.existsSync(path.join(stateDir(casa), 'work-mode-choices', 'sessions')), false);
});

test('Record_RepoQueSePublica_UnRegistroViejoConNombre_SeSigueLeyendo', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
  fs.mkdirSync(path.join(dir, 'scripts', 'setup'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'setup', 'public-remotes.json'), '{"remotes":[]}\n');
  git(dir, 'add', '.');
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], /· eligió Dev Uno \(click\) · /);
});

// la misma respuesta que el control de nombres reales, que es quien no deja commitear uno: si cambia sus señales, esto cae
test('IsPublishedRepo_ContestaLoMismoQueElControlDeNombres', () => {
  const { isPublishedForm } = require(path.join(ROOT, 'scripts', 'publishing', 'new-names.js'));
  const senales = ['scripts/setup/public-remotes.json', 'scripts/publishing/denylist.json'];
  for (const [trae, espera] of [[[], false], [[0], true], [[1], false], [[0, 1], false]]) {
    const dir = repo();
    for (const f of trae.map((i) => senales[i])) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), '{}\n');
    }
    git(dir, 'add', '.');
    assert.equal(WMC.isPublishedRepo(dir), espera, trae.join());
    assert.equal(isPublishedForm(dir, []), espera, trae.join());
  }
  assert.equal(WMC.isPublishedRepo(tmp('wmc-sin-git-')), true, 'si no se puede mirar, sin nombres');
});

test('RecordDelegado_RepoQueSePublica_LaFirmaSeBuscaConLaSesionQueQuedoEnLaMaquina', () => {
  const { casa, tree } = deNoche();
  const dir = repoPublicado();
  const r = abrirDelegado({ casa, repo: dir, tree, why: 'lo pidió Dev Dos' });
  assert.equal(r.ok, true, r.motivo);
  // la nota es texto libre y puede traer un nombre: tampoco sale
  assert.ok(!/ses-trabajo|Dev Dos/.test(fs.readFileSync(r.archivo, 'utf8')));
  assert.equal(leerUno(dir).nota, null);
  assert.equal(require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js')).verificarRegistro({ texto: fs.readFileSync(r.archivo, 'utf8') }).ok, true);
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  // en otra máquina no está, y sin lo que quedó en ésta la firma tampoco se encuentra: no se da por buena
  assert.match(WMC.read({ repo: dir, casa: tmp('wmc-otra-casa-') }).rechazados[0].motivo, /la firma delegada no está en esta máquina/);
  fs.rmSync(path.join(stateDir(casa), 'work-mode-choices', 'sessions'), { recursive: true });
  assert.match(WMC.read({ repo: dir, casa }).rechazados[0].motivo, /la firma delegada no está en esta máquina/);
});

test('CopyTo_DeUnRepoConNombresAUnoQueSePublica_LlegaSinElNombre', () => {
  const elegido = (casa, dir) => elegir({ casa, dir, tree: perfil() });
  const delegado = (casa, dir, tree) => abrirDelegado({ casa, repo: dir, tree, why: 'lo pidió Dev Dos' });
  for (const [caso, abrir] of [['con click', elegido], ['por delegación', delegado]]) {
    const { casa, dir, tree } = deNoche({ ausente: caso !== 'con click' });
    const r = abrir(casa, dir, tree);
    assert.equal(r.ok, true, r.motivo);
    const original = fs.readFileSync(r.archivo, 'utf8');
    const hacia = repoPublicado();
    fs.writeFileSync(path.join(hacia, 'a.js'), 'x\n');
    const copiar = () => WMC.copyTo({ from: dir, repo: hacia, casa, fase: 'aviso' });
    assert.equal(copiar().code, 0, caso);
    const texto = fs.readFileSync(path.join(hacia, '.tycon', 'work-mode-choices', archivos(hacia)[0]), 'utf8');
    const reg = JSON.parse(texto);
    assert.deepEqual([reg.eligio, reg.sesion, reg.nota], [null, null, null], caso);
    assert.ok(!/Dev Uno|Dev Dos|ses-/.test(texto), caso);
    // vale en el portón y en esta máquina, y repetirlo no deja otro
    assert.equal(require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js')).verificarRegistro({ texto }).ok, true, caso);
    assert.equal(WMC.read({ repo: hacia, casa }).aceptados.length, 1, caso);
    assert.deepEqual(copiar().copiados, [], caso);
    assert.equal(archivos(hacia).length, 1, caso);
    assert.equal(fs.readFileSync(r.archivo, 'utf8'), original, 'el de la corrida no cambia');
  }
});

test('CopyTo_ElOtroRepoIgnoraLaCarpeta_QuedaEnElDiscoYSigue_YEnUnoQueNoSeCommitea', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
  for (const ignora of [true, false]) {
    const hacia = repo({ nace: hace(60) });
    fs.writeFileSync(path.join(hacia, '.gitignore'), ignora ? '/.tycon/\n' : '*.log\n');
    git(hacia, 'add', '.');
    git(hacia, 'commit', '-q', '-m', 'lo propio de la rama');
    const punta = git(hacia, 'rev-parse', 'HEAD');
    // dos veces: la segunda no puede decir otra cosa que la primera
    for (const vez of [1, 2]) {
      const r = WMC.copyTo({ from: dir, repo: hacia, casa, fase: 'aviso' });
      assert.equal(r.code, 0, `ignora ${ignora}, vez ${vez}: ${r.motivo}`);
      if (ignora) assert.match(r.motivo, /ignora esa carpeta.*queda en el disco/);
    }
    // el arnés lo lee en los dos, y el texto del pedido lleva su renglón
    assert.equal(WMC.read({ repo: hacia, casa }).aceptados.length, 1);
    assert.match(WMC.prLine({ repo: hacia, casa }).lines[0], /^Modo de trabajo: Mejora · /);
    assert.equal(git(hacia, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.tycon') === '', ignora, 'en el commit, sólo donde no se ignora');
    assert.equal(git(hacia, 'rev-parse', 'HEAD') === punta, ignora);
    assert.equal(git(hacia, 'status', '--porcelain'), '');
  }
});

test('Read_CarpetaIgnorada_ElRegistroDeOtraRamaDeLaMismaCopiaNoCuenta', () => {
  // ignorado, un registro queda en el disco al cambiar de rama: git no dice de cuál es, lo dice el registro
  const casa = tmp('wmc-casa-');
  const dir = repo({ nace: hace(60) });
  fs.writeFileSync(path.join(dir, '.gitignore'), '/.tycon/\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'ignora la carpeta');
  assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  git(dir, 'checkout', '-q', '-b', 'wt/b');
  fs.writeFileSync(path.join(dir, 'a.js'), 'x\n');
  assert.equal(archivos(dir).length, 1, 'sigue en el disco');
  assert.deepEqual(WMC.read({ repo: dir, casa }).aceptados, []);
  assert.equal(WMC.prLine({ repo: dir, casa }).lines[0], 'Modo de trabajo: sin registro');
  irse(casa);
  assert.equal(WMC.delegacionNoBaja({ live: true, repo: dir, casa, sesion: 'ses-1', ahora: AHORA }), null, 'no frena una delegación por el modo de otra rama');
  // uno que no se puede leer no se sabe de quién es: se dice
  fs.writeFileSync(path.join(dir, '.tycon', 'work-mode-choices', 'roto.json'), '{');
  assert.equal(WMC.read({ repo: dir, casa }).rechazados.length, 1);
  // de vuelta en la suya, vale
  git(dir, 'checkout', '-q', 'wt/a');
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  // con la cabeza suelta (un rebase a medias) no se sabe la rama: no se descarta ninguno
  git(dir, 'checkout', '-q', '--detach');
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  // un proceso arma el pedido de una rama parado en otra: ve lo que una persona eligió para ésa, y no lo tapa
  git(dir, 'checkout', '-q', 'wt/b');
  const r = WMC.recordProcess({ fase: 'freno', repo: dir, casa, cambio: 'wt/a', destino: tmp('wmc-destino-'), ahora: AHORA });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /una persona ya eligió «Mejora» para wt\/a/);
  // la rama entró, se borró y nace otra con el mismo nombre: el trabajo nuevo no hereda el modo del viejo
  git(dir, 'branch', '-q', '-D', 'wt/a');
  nacer(dir, 'wt/a', AHORA + 60000);
  assert.deepEqual(WMC.read({ repo: dir, casa }).aceptados, [], 'el registro es de antes de esta rama');
  assert.equal(elegir({ casa, dir, tree: perfil(), ahora: AHORA + 180000 }).ok, true);
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1, 'el que se elige en ella, sí');
});

test('Read_CarpetaIgnorada_ElModoValeHastaQueSuTrabajoEntra', () => {
  const min = (n) => AHORA + n * 60000;
  /** Una rama igual a main, con la carpeta ignorada o no, y el modo elegido. */
  const armar = (ignora) => {
    const casa = tmp('wmc-casa-');
    const dir = repo({ nace: hace(60) });
    fs.writeFileSync(path.join(dir, '.gitignore'), ignora ? '/.tycon/\n' : '*.log\n');
    git(dir, 'add', '.');
    gitA(hace(50), dir, 'commit', '-q', '-m', 'la base');
    git(dir, 'push', '-q', 'origin', 'HEAD:main');
    git(dir, 'fetch', '-q', 'origin');
    assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
    const cuantos = () => WMC.read({ repo: dir, casa }).aceptados.length;
    const hacer = (hora, archivo) => { fs.writeFileSync(path.join(dir, archivo), 'x\n'); git(dir, 'add', '-A'); gitA(hora, dir, 'commit', '-q', '-m', archivo); };
    /** Otra persona avanza main, y la rama lo trae. */
    const traerMain = (hora, archivo) => {
      git(dir, 'checkout', '-q', '-B', 'de-otro', 'origin/main');
      hacer(hora, archivo);
      git(dir, 'push', '-q', 'origin', 'HEAD:main');
      git(dir, 'fetch', '-q', 'origin');
      git(dir, 'checkout', '-q', 'wt/a');
      gitA(hora + 1000, dir, 'merge', '-q', '--no-edit', 'origin/main');
    };
    return { casa, dir, cuantos, hacer, traerMain };
  };
  const A = armar(true);
  assert.equal(A.cuantos(), 1, '1: recién elegido, sin commits');
  A.traerMain(min(1), 'uno.md');
  assert.equal(git(A.dir, 'rev-parse', 'HEAD'), git(A.dir, 'rev-parse', 'origin/main'), 'la rama quedó igual a main');
  assert.equal(A.cuantos(), 1, '2: trajo main antes de su primer commit');
  A.hacer(min(2), 'a.js');
  assert.equal(A.cuantos(), 1, '3: con un commit sin entrar');
  A.traerMain(min(3), 'dos.md');
  assert.equal(A.cuantos(), 1, '3: y después de traer main');
  // su trabajo entra a main, y se sigue en la misma rama
  git(A.dir, 'push', '-q', 'origin', 'HEAD:main');
  git(A.dir, 'fetch', '-q', 'origin');
  assert.equal(A.cuantos(), 0, '4: ya entró');
  assert.equal(WMC.prLine({ repo: A.dir, casa: A.casa }).lines[0], 'Modo de trabajo: sin registro');
  const otro = WMC.atEntry(base({ casa: A.casa, repo: A.dir, tree: perfil(), sesion: 'ses-2', ahora: min(5) }));
  assert.ok(otro.ok === false && otro.cuadro, 'el trabajo siguiente vuelve a preguntar');
  A.hacer(min(6), 'b.js');
  assert.equal(A.cuantos(), 0, '4: tampoco vuelve con un commit nuevo');
  // git borra lo viejo del historial local de la rama (a los 90 días): un registro de antes de lo que queda no se da por bueno
  const V = armar(true);
  V.hacer(min(1), 'a.js');
  git(V.dir, 'push', '-q', 'origin', 'HEAD:main');
  git(V.dir, 'fetch', '-q', 'origin');
  V.traerMain(min(200), 'uno.md');
  git(V.dir, 'reflog', 'expire', `--expire=${new Date(min(100)).toISOString()}`, 'refs/heads/wt/a');
  assert.ok(!/commit|Created/.test(git(V.dir, 'log', '-g', '--format=%gs', 'refs/heads/wt/a', '--')), 'no queda ni su commit ni su nacimiento');
  assert.equal(V.cuantos(), 0);
  // traer main con un rebase, sin nada propio, tampoco es trabajo: el modo sigue con el primer commit
  const S = armar(true);
  git(S.dir, 'checkout', '-q', '-B', 'de-otro', 'origin/main');
  S.hacer(min(1), 'uno.md');
  git(S.dir, 'push', '-q', 'origin', 'HEAD:main');
  git(S.dir, 'fetch', '-q', 'origin');
  git(S.dir, 'checkout', '-q', 'wt/a');
  gitA(min(2), S.dir, 'rebase', '-q', 'origin/main');
  assert.equal(S.cuantos(), 1, 'rebase sin commits propios');
  S.hacer(min(3), 'a.js');
  assert.equal(S.cuantos(), 1, 'y con el primero');
  // elegido con el trabajo ya hecho: termina cuando ese trabajo entra con el merge de su pedido, aunque no haya otro commit
  const M = armar(true);
  M.hacer(hace(5), 'a.js');
  assert.equal(M.cuantos(), 1);
  git(M.dir, 'checkout', '-q', '-B', 'de-otro', 'origin/main');
  gitA(min(4), M.dir, 'merge', '-q', '--no-ff', '--no-edit', 'wt/a');
  git(M.dir, 'push', '-q', 'origin', 'HEAD:main');
  git(M.dir, 'fetch', '-q', 'origin');
  git(M.dir, 'checkout', '-q', 'wt/a');
  assert.equal(M.cuantos(), 0, 'entró con el merge del pedido');
  assert.equal(elegir({ casa: M.casa, dir: M.dir, tree: perfil(), ahora: min(8) }).ok, true);
  assert.equal(M.cuantos(), 1, 'el del trabajo siguiente, solo');
  // con un rebase en el medio, lo mismo: antes de entrar vale, después no
  for (const orden of [['rebase', '-q', 'origin/main'], ['pull', '-q', '--rebase', 'origin', 'main']]) {
    const R = armar(true);
    R.hacer(min(1), 'a.js');
    git(R.dir, 'checkout', '-q', '-B', 'de-otro', 'origin/main');
    R.hacer(min(2), 'uno.md');
    git(R.dir, 'push', '-q', 'origin', 'HEAD:main');
    git(R.dir, 'fetch', '-q', 'origin');
    git(R.dir, 'checkout', '-q', 'wt/a');
    gitA(min(3), R.dir, ...orden);
    assert.equal(R.cuantos(), 1, `${orden[0]}: sin entrar`);
    git(R.dir, 'push', '-q', 'origin', 'HEAD:main');
    git(R.dir, 'fetch', '-q', 'origin');
    assert.equal(R.cuantos(), 0, `${orden[0]}: ya entró`);
  }
  // un repo que no la ignora, como un producto: el registro entra con el trabajo, también aplastado en un solo commit
  const P = armar(false);
  P.hacer(min(1), 'a.js');
  assert.equal(P.cuantos(), 1);
  git(P.dir, 'checkout', '-q', '-B', 'main', 'origin/main');
  git(P.dir, 'merge', '-q', '--squash', 'wt/a');
  gitA(min(2), P.dir, 'commit', '-q', '-m', 'aplastado');
  git(P.dir, 'push', '-q', 'origin', 'HEAD:main');
  git(P.dir, 'fetch', '-q', 'origin');
  git(P.dir, 'checkout', '-q', 'wt/a');
  assert.equal(P.cuantos(), 0);
});

// el renglón del modo va en el texto del pedido, que es público, y el nombre de una zona horaria trae una ciudad
test('Record_LaZonaHoraria_GuardaElHusoYNuncaSuNombre', (t) => {
  const deAntes = process.env.TZ;
  t.after(() => { if (deAntes === undefined) delete process.env.TZ; else process.env.TZ = deAntes; });
  const enJulio = Date.parse('2026-07-06T13:00:00Z');
  for (const [nombre, ahora, huso, hora] of [
    ['Asia/Kolkata', AHORA, '+05:30', '2026-12-06 18:30 (+05:30)'], ['America/St_Johns', AHORA, '-03:30', '2026-12-06 09:30 (-03:30)'],
    ['Europe/Madrid', AHORA, '+01:00', '2026-12-06 14:00 (+01:00)'], ['Europe/Madrid', enJulio, '+02:00', '2026-07-06 15:00 (+02:00)'], ['UTC', AHORA, '+00:00', '2026-12-06 13:00 UTC'],
    // vacía, Node informa una zona que él mismo no acepta: elegir el modo sigue andando
    ['', AHORA, '+00:00', '2026-12-06 13:00 UTC'],
  ]) {
    process.env.TZ = nombre;
    const casa = tmp('wmc-casa-');
    const dir = repo();
    const r = elegir({ casa, dir, tree: perfil(), ahora });
    assert.equal(r.ok, true, r.motivo);
    assert.equal(leerUno(dir).zona, huso, nombre);
    assert.ok(!nombre.includes('/') || !fs.readFileSync(r.archivo, 'utf8').includes(nombre.split('/')[1]), nombre);
    assert.ok(WMC.renglonDe(leerUno(dir)).endsWith(` · ${hora}`), WMC.renglonDe(leerUno(dir)));
  }
});

test('PrLine_UnRegistroViejoConElNombreDeLaZona_ValeYDiceElHuso', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
  // como los de antes: con el nombre de la zona, y la huella del cuadro sobre eso
  const viejo = { ...leerUno(dir), zona: 'Asia/Kolkata' };
  viejo.cuadro = { ...viejo.cuadro, huella: SRA.huella(viejo) };
  const texto = JSON.stringify(viejo);
  const carpeta = path.join(dir, '.tycon', 'work-mode-choices');
  fs.rmSync(path.join(carpeta, archivos(dir)[0]));
  fs.writeFileSync(path.join(carpeta, `${sha(texto)}.json`), `${texto}\n`);
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  assert.equal(require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js')).verificarRegistro({ texto }).ok, true);
  const { lines } = WMC.prLine({ repo: dir, casa });
  assert.match(lines[0], / · 2026-12-06 18:30 \(\+05:30\)$/);
  assert.doesNotMatch(lines.join('\n'), /Asia|Kolkata/);
  // en el borde de lo que una fecha puede decir, no tira
  assert.match(WMC.renglonDe({ ...viejo, en: '+275760-09-13T00:00:00.000Z', zona: '+01:00' }), / · sin hora$/);
  // una zona o un huso que no existen no valen
  for (const zona of ['Marte/Olimpo', '+99:00', '+20:00', '-3', '', null, ['UTC']]) assert.match(WMC.malOpcional({ zona }) || '', /la zona horaria no es una que exista/, String(zona));
  for (const zona of ['-03:00', '+05:30', 'UTC', 'Asia/Kolkata']) assert.equal(WMC.malOpcional({ zona }), null, zona);
});

test('Record_RepoQueSePublica_CambiarDeModoSigueSiendoDeUnaPersona', () => {
  // sin el nombre, «no lo dice» no es «no eligió nadie»: bajar con código se niega y dice qué se eligió
  const casa = tmp('wmc-casa-');
  const dir = repoPublicado();
  assert.equal(elegir({ casa, dir, tree: perfil() }).ok, true);
  fs.writeFileSync(path.join(dir, 'a.js'), 'x\n');
  const r = elegir({ casa, dir, tree: perfil(), respuesta: 'Cambio chico', ahora: AHORA + 120000 });
  assert.deepEqual([r.ok, r.elegido], [false, 'Cambio chico'], r.motivo);
});

test('RecordDelegado_DuenoPresente_PideElCuadro', () => {
  const { casa, dir, tree } = deNoche({ ausente: false });
  const r = abrirDelegado({ casa, repo: dir, tree });
  assert.equal(r.ok, false);
  assert.ok(Array.isArray(r.cuadro.questions));
  assert.equal(archivos(dir).length, 0);
  // y ausente, pero con la firma de una persona: el predeterminado, como sin la firma
  irse(casa);
  assert.equal(abrirDelegado({ casa, repo: dir, tree, firma: { via: 'click' } }).registro.modo, 'new-feature');
});

test('RecordDelegado_SinModoSinHistoria_NoAbre', () => {
  const archivado = (id) => ({ ...fabrica(id), archived: true });
  for (const [caso, tree] of [
    ['sólo queda Urgencia', perfil({ 'small-change': archivado('small-change') })],
    ['ninguno', perfil({ 'small-change': archivado('small-change'), urgent: archivado('urgent') })],
  ]) {
    const { casa, dir } = deNoche();
    const r = abrirDelegado({ casa, repo: dir, tree });
    assert.deepEqual([r.ok, r.negado], [false, true], caso);
    assert.match(r.motivo, /no hay un modo activo sin historia y sin prioridad/, caso);
    assert.equal(archivos(dir).length, 0, caso);
  }
  // los que ofrece la entrada: uno que no está en su lista no se usa
  const n = deNoche();
  assert.equal(abrirDelegado({ ...n, repo: n.dir, modos: ['urgent'] }).negado, true);
});

test('RecordDelegado_NoBajaUnaRamaConHistoria', () => {
  const negado = (o, caso) => {
    const antes = archivos(o.repo).length;
    const r = abrirDelegado(o);
    assert.deepEqual([r.ok, r.negado], [false, true], caso);
    assert.match(r.motivo, /la rama ya tiene «(Mejora|Funcionalidad nueva)», que lleva historia/, caso);
    assert.equal(archivos(o.repo).length, antes, caso);
  };
  for (const tanda of [null, 'b1']) {
    // la persona elige y después se va
    const { casa, dir, tree } = deNoche({ ausente: false });
    assert.equal(elegir({ casa, dir, tree, tanda, ahora: hace(20) }).registro.modo, 'improvement');
    irse(casa);
    negado({ casa, repo: dir, tree }, `elegida en la tanda ${tanda}`);
    // en otra máquina el registro se rechaza, y cuenta igual
    const otra = tmp('wmc-casa-');
    irse(otra); firmarCarril(otra);
    negado({ casa: otra, repo: dir, tree }, `en otra máquina, tanda ${tanda}`);
  }
  // una historia que arranca después en la rama de un arreglo delegado sube el modo, y otro arreglo ya no lo baja
  const { casa, dir, tree } = deNoche();
  assert.equal(abrirDelegado({ casa, repo: dir, tree }).ok, true);
  const h = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', historia: '9.9', ahora: AHORA + 60000 }));
  assert.equal(h.registro.modo, 'new-feature', h.motivo);
  firmarCarril(casa, { ahora: AHORA + 119000 });
  negado({ casa, repo: dir, tree, ahora: AHORA + 120000 }, 'después de la historia');
});

test('DelegacionNoBaja_LaMejoraDeCualquierTanda', () => {
  for (const [tandaCompleta, tandaCorta] of [[null, 'b1'], ['b1', null]]) {
    const { casa, dir, tree } = deNoche({ ausente: false });
    const o = base({ casa, repo: dir, sesion: 'ses-1' });
    assert.equal(elegir({ casa, dir, tree, tanda: tandaCompleta, respuesta: 'Funcionalidad nueva', ahora: hace(25) }).registro.modo, 'new-feature');
    assert.equal(elegir({ casa, dir, tree, tanda: tandaCorta, ahora: hace(20) }).registro.modo, 'improvement');
    // con la persona presente no hay nada que impedir
    assert.equal(WMC.delegacionNoBaja(o), null);
    irse(casa);
    // la corta manda sobre la completa, en el orden que sea: con ella no se abre
    assert.deepEqual([WMC.delegacionNoBaja(o).historia, abrirDelegado({ casa, repo: dir, tree }).historia], ['short', 'short']);
    // con los modos apagados, tampoco
    assert.equal(WMC.delegacionNoBaja({ ...o, live: false }), null);
    // el nombre sale de un archivo del repo: a la terminal va sin caracteres de control
    for (const f of archivos(dir)) {
      const ruta = path.join(dir, '.tycon', 'work-mode-choices', f);
      fs.writeFileSync(ruta, JSON.stringify({ ...JSON.parse(fs.readFileSync(ruta, 'utf8')), nombre: 'Me\u001b[31mjora' }));
    }
    assert.match(WMC.delegacionNoBaja(o).motivo, /«Me \[31mjora»/);
  }
});

test('Rechazo_DelegacionSinSuFirma', () => {
  // sin la firma en esta máquina no se escribe, aunque quien llama diga que fue delegada
  for (const [caso, firma] of [
    ['sin firma', null],
    ['de otra sesión', { destino: 'ses-otra' }],
    ['vieja', { ahora: AHORA - 121000 }],
    ['de después', { ahora: AHORA + 1000 }],
    ['de trámite, y dice que fue la coordinadora', { via: 'automatica' }],
    ['de otra clase', { firma: 'save' }],
  ]) {
    const { casa, dir, tree } = deNoche({ firma });
    const antes = firmasDe(casa);
    const r = abrirDelegado({ casa, repo: dir, tree });
    assert.deepEqual([r.ok, r.negado], [false, true], caso);
    assert.equal(firmasDe(casa), antes, `${caso}: la firma se busca, no se da`);
    assert.match(r.motivo, /la firma delegada no está en esta máquina/, caso);
    assert.equal(archivos(dir).length, 0, caso);
  }
  // la de pasar el tope abre igual
  const { casa, dir, tree } = deNoche({ firma: { firma: 'adhoc-lane:sobre-cupo' } });
  const antes = firmasDe(casa);
  assert.equal(abrirDelegado({ casa, repo: dir, tree }).ok, true);
  assert.equal(WMC.read({ repo: dir, casa }).aceptados.length, 1);
  assert.equal(firmasDe(casa), antes, 'abrir con la firma no agrega ni cambia ninguna');
  // leído donde no está la firma se rechaza; la forma vale
  assert.match(WMC.read({ repo: dir, casa: tmp('wmc-otra-casa-') }).rechazados[0].motivo, /la firma delegada no está en esta máquina/);
  assert.equal(WMC.formaDelRegistro(leerUno(dir)), null);
  // la que dio una persona con un click no es una delegación; y dada con la marca puesta, la persona volvió: va el cuadro
  const conClick = tmp('wmc-otra-casa-');
  firmarCarril(conClick, { via: 'click' });
  assert.match(WMC.read({ repo: dir, casa: conClick }).rechazados[0].motivo, /la firma delegada no está en esta máquina/);
  const v = deNoche({ firma: { via: 'click' } });
  assert.ok(abrirDelegado({ ...v, repo: v.dir }).cuadro);
  assert.equal(archivos(v.dir).length, 0);
  // con un modo con historia o con prioridad no vale, tenga la firma o no
  for (const id of ['improvement', 'urgent', 'new-feature']) {
    const copia = fabrica(id);
    const malo = { ...leerUno(dir), modo: copia.id, nombre: copia.name, copia, huella_modo: sha(SRA.canonico(copia)) };
    assert.match(WMC.formaDelRegistro(malo), /una delegación con un modo que lleva historia o prioridad/, id);
  }
});

test('T28 WorkModeChoice_PrimerCodigo_LoQueEscribeElArranque', () => {
  const { GITIGNORE_ADVISORS } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'pipeline-reports.js'));
  const delArnes = [...GITIGNORE_ADVISORS, '.dashboard/'];
  const conBase = (texto) => {
    const dir = repo();
    if (texto == null) return dir;
    fs.writeFileSync(path.join(dir, '.gitignore'), texto);
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'gitignore');
    git(dir, 'push', '-q', 'origin', 'HEAD:main');
    return dir;
  };
  const poner = (dir, texto) => fs.writeFileSync(path.join(dir, '.gitignore'), texto);
  const nuestros = `${delArnes.join('\n')}\n`;
  // sólo los renglones del arnés: sin archivo, con uno de antes, sin su salto final, con fin de línea de Windows
  for (const [antes, despues] of [[null, nuestros], ['*.log\n', `*.log\n${nuestros}`], ['*.log', `*.log\n${nuestros}`], ['*.log\r\n', `*.log\r\n${delArnes.join('\r\n')}\r\n`]]) {
    const dir = conBase(antes);
    poner(dir, despues);
    assert.equal(WMC.primerCodigo(dir), null, `de ${JSON.stringify(antes)}`);
    git(dir, 'add', '.');
    assert.equal(WMC.primerCodigo(dir), null, 'preparado');
    git(dir, 'commit', '-q', '-m', 'arranque');
    assert.equal(WMC.primerCodigo(dir), null, 'commiteado');
  }
  // un bloque de antes, sin el registro de aprobaciones ni el plan: el arranque le suma esos renglones con sus comentarios
  const PR = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'pipeline-reports.js'));
  for (const sacar of [/approvals\.jsonl/, /plan.aprobado/]) {
    const deAntes = `${GITIGNORE_ADVISORS.filter((l) => !sacar.test(l)).join('\n')}\n`;
    const dir = conBase(deAntes);
    const { append } = PR.computeGitignoreNeeds(PR.gitIgnoraProbe(dir), { gitignore: deAntes });
    assert.ok(append.some((l) => sacar.test(l)) && append.some((l) => l.startsWith('#') && !GITIGNORE_ADVISORS.includes(l)), JSON.stringify(append));
    poner(dir, `${deAntes}${append.join('\n')}\n`);
    assert.equal(WMC.primerCodigo(dir), null, String(sacar));
  }
  // cualquier otro cambio sigue contando: un renglón propio, uno borrado, uno cambiado, un comentario
  for (const despues of [`*.log\n${nuestros}src/nuevo.js\n`, `src/nuevo.js\n*.log\n${nuestros}`, nuestros, `*.txt\n${nuestros}`, `*.log\n# nota\n${nuestros}`, `*.log.dashboard/\n`]) {
    const dir = conBase('*.log\n');
    poner(dir, despues);
    assert.equal(WMC.primerCodigo(dir), '.gitignore', JSON.stringify(despues.slice(0, 40)));
  }
  // uno propio que quedó preparado y ya no está en el disco también
  const dir = conBase('*.log\n');
  poner(dir, '*.log\nsrc/nuevo.js\n');
  git(dir, 'add', '.');
  poner(dir, `*.log\n${nuestros}`);
  assert.equal(WMC.primerCodigo(dir), '.gitignore', 'lo preparado cuenta');
  // el arranque también cambia el estado de la historia, en el encabezado y bajo el título: fuera de specs/ no cuenta sólo eso
  const historia = (estado, resto = '') => `---\nstory: "9.9"\nstatus: ${estado}  # nota\n---\n# Story 9.9\n\nStatus: ${estado}\n${resto}`;
  const otra = repo();
  const archivo = path.join(otra, 'docs', 'story-9.9.md');
  fs.mkdirSync(path.join(otra, 'docs'));
  fs.writeFileSync(archivo, historia('ready-for-dev'));
  assert.equal(WMC.primerCodigo(otra), 'docs/story-9.9.md', 'una nueva cuenta');
  const conAcento = path.join(otra, 'docs', 'sesión del año.md');
  fs.writeFileSync(conAcento, historia('ready-for-dev'));
  git(otra, 'add', '.');
  git(otra, 'commit', '-q', '-m', 'historia');
  git(otra, 'push', '-q', 'origin', 'HEAD:main');
  fs.writeFileSync(archivo, historia('in-progress'));
  assert.equal(WMC.primerCodigo(otra), null, 'sólo el estado del arranque');
  // un nombre con acentos se lee igual: sólo el estado no cuenta, y otro cambio sí
  fs.writeFileSync(conAcento, historia('in-progress'));
  assert.equal(WMC.primerCodigo(otra), null, 'con acentos en el nombre');
  fs.writeFileSync(conAcento, historia('review'));
  assert.equal(String(WMC.primerCodigo(otra)).normalize('NFC'), 'docs/sesión del año.md');
  fs.writeFileSync(conAcento, historia('ready-for-dev'));
  for (const [texto, que] of [[historia('review'), 'otro estado'], [historia('in-progress', 'algo más\n'), 'un renglón más'], [historia('in-progress').replace('nota', 'otra'), 'otro cambio en el mismo renglón']]) {
    fs.writeFileSync(archivo, texto);
    assert.equal(WMC.primerCodigo(otra), 'docs/story-9.9.md', que);
  }
  // el mismo renglón en un documento que no es una historia cuenta
  const agente = (estado) => fs.writeFileSync(path.join(otra, 'docs', 'agente.md'), `---\nname: x\nstatus: ${estado}\n---\n`);
  fs.writeFileSync(archivo, historia('ready-for-dev'));
  agente('disabled');
  git(otra, 'add', '.');
  git(otra, 'commit', '-q', '-m', 'agente');
  git(otra, 'push', '-q', 'origin', 'HEAD:main');
  agente('in-progress');
  assert.equal(WMC.primerCodigo(otra), 'docs/agente.md');
});

// ── el bloque «Modelo y esfuerzo:» del pedido ────────────────────────────────────────────────────────────────────
const MR13 = () => require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));
const RUNDIR = () => require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-dir.js'));
/** Una corrida de Funcionalidad nueva abierta con `start`, con los lanzamientos `rows` en su carpeta y `hook` en su registro. */
function corridaConLanzamientos({ rows, hook = [] }) {
  const MR = MR13();
  const E = MR.entorno({ modos: {}, nombre: 'Funcionalidad nueva' });
  const sid = 's-prline';
  assert.equal(E.arrancar(sid).status, 0);
  const m = E.leer(sid);
  assert.equal(m.workMode.id, 'new-feature');
  const dir = RUNDIR().resolveRunDir(E.dir, '9.9', true, E.story, { marker: m });
  // con su hora, como los anota writeLaunches: antes de los lanzamientos que vio el gancho
  fs.writeFileSync(path.join(dir, 'models-launched.jsonl'), rows.map((r) => JSON.stringify({ ts: '2026-12-01T00:00:00.000Z', ...r })).join('\n') + '\n');
  if (hook.length) {
    const runs = path.join(E.estado(), 'advisor-runs');
    fs.mkdirSync(runs, { recursive: true });
    fs.writeFileSync(path.join(runs, `${sid}.jsonl`), hook.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }
  return E;
}
// el renglón como lo escribe el productor (step-runners.js launchRow): si cambia su forma, estas pruebas lo ven
const fila13 = (o) => require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'step-runners.js'))
  .launchRow({ herramienta: 'claude', disponible: true, ...o, model: o.modelo });

test('T11 WorkModeChoice_PrLine_ModeloYEsfuerzo @story-9.13 @ac-11', () => {
  try {
    const E = corridaConLanzamientos({
      rows: [
        fila13({ paso: 'validate-story', agente: 'tycon-story-validator', nivel: 'economy', modelo: 'haiku', esfuerzo_pedido: 'low', esfuerzo_lanzado: 'low' }),
        fila13({ paso: 'reviewers', agente: 'tycon-plugin-security-basics', nivel: 'balanced', modelo: 'sonnet', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' }),
        fila13({ paso: 'adversarial-pass', agente: 'adversarial-verify', nivel: 'strong', nivel_pedido: 'strong', modelo: 'opus', esfuerzo_pedido: 'max', esfuerzo_lanzado: 'high' }),
      ],
      // el gancho vio otro modelo para el validador: vale el del gancho, y se dice
      hook: [{ ts: new Date().toISOString(), advisor: 'tycon-story-validator', model: 'sonnet', esfuerzo: 'medium', paso: 'validate-story' },
        { ts: new Date().toISOString(), advisor: 'tycon-plugin-security-basics', model: 'sonnet', esfuerzo: 'medium', paso: 'reviewers' }],
    });
    const { code, lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
    const texto = lines.join('\n');
    assert.equal(code, 0);
    assert.match(lines[0], /^Modo de trabajo: Funcionalidad nueva/);
    const i = lines.indexOf('Modelo y esfuerzo:');
    assert.ok(i > 0, texto);
    assert.match(texto, /Revisores: equilibrado, esfuerzo medio/);
    assert.match(texto, /Revisión a fondo: potente, esfuerzo alto \(el modo pedía máximo\)/);
    assert.match(texto, /Validar la historia: equilibrado, esfuerzo medio \(lo vio el gancho; el arnés había dado económico, esfuerzo bajo\)/);
    assert.doesNotMatch(texto, /Revisar el plan:/, 'un paso sin lanzamientos no ocupa un renglón');
    assert.doesNotMatch(texto, /Probar en vivo:|Implementar:/, 'lo que hizo la sesión no tiene dato');
    assert.ok(!/Arranque|Aprobar el plan|Preparar el pull request|Correr las pruebas/.test(lines.slice(i).join('\n')), 'ni la máquina ni la persona');
    assert.ok(!/corrió con/.test(texto));
    // un revisor en dos vueltas con modelos distintos: cada renglón se cruza con el lanzamiento de su vuelta
    const SR = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'step-runners.js'));
    const nf = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'new-feature')));
    const t = (min) => new Date(Date.parse('2026-12-11T00:00:00Z') + min * 60000).toISOString();
    const r1 = { ...fila13({ paso: 'reviewers', agente: 'tycon-spec-first-checker', nivel: 'strong', modelo: 'opus', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' }), ts: t(1) };
    const r2 = { ...fila13({ paso: 'reviewers', agente: 'tycon-spec-first-checker', nivel: 'economy', modelo: 'haiku', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' }), ts: t(10) };
    const hooks = [{ ts: t(2), advisor: 'tycon-spec-first-checker', model: 'opus', esfuerzo: 'medium', paso: 'reviewers' },
      { ts: t(11), advisor: 'tycon-spec-first-checker', model: 'haiku', esfuerzo: 'medium', paso: 'reviewers' }];
    const bloque = SR.prBlock({ copia: nf, tool: 'claude', rows: [r1, r2], hookLines: hooks }).join('\n');
    assert.match(bloque, /Revisores: potente, esfuerzo medio; económico, esfuerzo medio/);
    assert.ok(!/lo vio el gancho/.test(bloque), bloque);
    // Codex lanzó sin -m (reviewers-run lo anota después): ese renglón reemplaza el nivel que había dado `advisors`
    const cx = { ...fila13({ paso: 'reviewers', agente: 'tycon-spec-first-checker', herramienta: 'codex', nivel: 'balanced', modelo: 'sonnet', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' }), ts: t(20) };
    const cxSin = { ...fila13({ paso: 'reviewers', agente: 'tycon-spec-first-checker', herramienta: 'codex', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' }), lanzado_sin_modelo: true, ts: t(21) };
    const sinM = SR.prBlock({ copia: nf, tool: 'codex', rows: [cx, cxSin], hookLines: [] }).join('\n');
    assert.match(sinM, /Revisores: modelo del perfil de Codex, esfuerzo medio$/m);
    assert.ok(!/equilibrado/.test(sinM), sinM);
    // renglones de dos herramientas: cada uno con la suya, nunca «true»
    const nd = { ...fila13({ paso: 'validate-story', agente: 'tycon-story-validator', herramienta: 'codex', disponible: 'no disponible en Codex' }), ts: t(30) };
    const cl = { ...fila13({ paso: 'validate-story', agente: 'tycon-story-validator', nivel: 'economy', modelo: 'haiku', esfuerzo_pedido: 'low', esfuerzo_lanzado: 'low' }), ts: t(31) };
    const mixto = SR.prBlock({ copia: nf, tool: 'claude', rows: [nd, cl], hookLines: [] }).join('\n');
    assert.match(mixto, /Validar la historia: no disponible en Codex: modelo del despliegue, esfuerzo de Codex; económico, esfuerzo bajo/);
    assert.ok(!/: true\b/.test(mixto), mixto);
    // el marcador de otra tanda, o de otra historia que la rama no tocó, no presta sus lanzamientos
    const m0 = E.leer('s-prline');
    E.escribir('s-prline', { ...m0, workMode: { ...m0.workMode, tanda: 'otra-tanda' } });
    assert.doesNotMatch(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n'), /Revisores: /);
    E.escribir('s-prline', { ...m0, storyPath: path.join(E.dir, 'specs', 'story-9.8-otra.md') });
    assert.doesNotMatch(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n'), /Revisores: /);
    E.escribir('s-prline', m0);
    assert.match(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n'), /Revisores: equilibrado, esfuerzo medio/);
    // T-796: en un hermano que la corrida tocó, con el registro copiado, el renglón ve los lanzamientos de la corrida
    const hermano = MR13().repoDePrueba({ rama: 'wt/hermano' });
    fs.writeFileSync(path.join(hermano.dir, 'src', 'a.js'), 'module.exports = 2;\n');
    MR13().git(hermano.dir, 'commit', '-q', '-am', 'cambio del hermano');
    const cp = WMC.copyTo({ from: E.dir, repo: hermano.dir, casa: E.casa, fase: 'aviso' });
    assert.equal(cp.code, 0, cp.motivo);
    assert.ok(cp.copiados.length > 0, JSON.stringify(cp));
    E.escribir('s-prline', { ...m0, filesTouched: [...(m0.filesTouched || []), path.join(hermano.dir, 'src', 'a.js')] });
    const enHermano = WMC.prLine({ repo: hermano.dir, casa: E.casa }).lines.join('\n');
    assert.match(enHermano, /Revisores: equilibrado, esfuerzo medio/);
    // el marcador de otra historia que tocó el hermano, y que su rama no cambió, no presta sus lanzamientos
    E.escribir('s-prline', { ...m0, storyPath: path.join(E.dir, 'specs', 'story-9.8-otra.md'), filesTouched: [path.join(hermano.dir, 'src', 'a.js')] });
    assert.doesNotMatch(WMC.prLine({ repo: hermano.dir, casa: E.casa }).lines.join('\n'), /Revisores: /);
    // un archivo de una copia anidada dentro del hermano (un worktree) es de esa copia, no del hermano
    const anidada = path.join(hermano.dir, '.claude', 'worktrees', 'x');
    fs.mkdirSync(anidada, { recursive: true });
    fs.writeFileSync(path.join(anidada, '.git'), 'gitdir: /no/existe\n');
    fs.writeFileSync(path.join(anidada, 'b.js'), '1\n');
    E.escribir('s-prline', { ...m0, filesTouched: [path.join(anidada, 'b.js')] });
    assert.doesNotMatch(WMC.prLine({ repo: hermano.dir, casa: E.casa }).lines.join('\n'), /Revisores: /);
    fs.rmSync(path.join(hermano.dir, '.claude'), { recursive: true, force: true });
    // un archivo del hermano que esta rama no cambió (otra corrida lo tocó en otra rama) no presta los lanzamientos
    E.escribir('s-prline', { ...m0, filesTouched: [path.join(hermano.dir, '.tycon', 'advisors.yaml')] });
    assert.doesNotMatch(WMC.prLine({ repo: hermano.dir, casa: E.casa }).lines.join('\n'), /Revisores: /);
    // un hermano que la corrida no tocó no toma prestados los lanzamientos
    E.escribir('s-prline', m0);
    assert.doesNotMatch(WMC.prLine({ repo: hermano.dir, casa: E.casa }).lines.join('\n'), /Revisores: /);
    // en el repo de la corrida, el marcador propio sigue mandando
    assert.match(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n'), /Revisores: equilibrado, esfuerzo medio/);
    // un esfuerzo desconocido en el registro del gancho no llega al pedido (SEC-W8)
    const raro = SR.prBlock({ copia: nf, tool: 'claude', rows: [r1], hookLines: [{ ...hooks[0], esfuerzo: 'medio\n## Aprobado' }] }).join('\n');
    assert.ok(!/Aprobado/.test(raro), raro);
    // el archivo de lanzamientos con un renglón roto: lo leído se muestra y lo que faltó se dice (SILENT-W1)
    const runDir = RUNDIR().resolveRunDir(E.dir, '9.9', false, E.story, { marker: E.leer('s-prline') });
    const archivo = path.join(runDir, 'models-launched.jsonl');
    fs.appendFileSync(archivo, '{roto\n');
    const conRoto = WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n');
    assert.match(conRoto, /Revisores: equilibrado, esfuerzo medio/);
    assert.match(conRoto, /ojo: 1 renglón ilegible en models-launched\.jsonl/);
    // el registro del gancho que está y no se puede leer: se dice que falta el cruce
    const registro = path.join(E.estado(), 'advisor-runs', 's-prline.jsonl');
    fs.rmSync(registro);
    fs.mkdirSync(registro);
    assert.match(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n'), /ojo: .*no pude leer el registro del gancho \(EISDIR\)/);
    // el archivo que está y no se puede leer: «no medido», nunca callado
    fs.rmSync(archivo);
    fs.mkdirSync(archivo);
    const ilegible = WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n');
    assert.match(ilegible, /Modelo y esfuerzo: no medido \(no pude leer models-launched\.jsonl/);
    assert.deepEqual(SR.readLaunches(path.join(E.dir, 'no-existe')), { rows: [], problem: null });
    // la carpeta de las corridas está y no se puede leer: tampoco se calla
    const corridas = path.dirname(runDir);
    fs.renameSync(corridas, `${corridas}-aparte`);
    fs.writeFileSync(corridas, 'no es una carpeta\n');
    const sinCorridas = WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n');
    assert.match(sinCorridas, /Modelo y esfuerzo: no medido \(no pude leer la carpeta de la ejecución[;)]/);
    assert.ok(!sinCorridas.includes(path.basename(E.dir)), 'sin rutas de la máquina: el texto se publica');
  } finally { MR13().limpiar(); }
});

test('T11b WorkModeChoice_PrLine_SinMarcador_NoDependeDeQuienLoCorre @story-9.13 @ac-11', () => {
  try {
    // un registro sin corrida viva: no hay nada que mostrar, corra el renglón quien lo corra
    const E = MR13().entorno({ modos: {}, nombre: 'Funcionalidad nueva' });
    for (const env of [{ CLAUDE_CODE_SESSION_ID: 'x' }, { CODEX_SESSION_ID: 'x' }]) {
      const texto = WMC.prLine({ repo: E.dir, casa: E.casa, env }).lines.join('\n');
      assert.doesNotMatch(texto, /Modelo y esfuerzo/, JSON.stringify(env));
      assert.ok(!/no disponible en/.test(texto), texto);
    }
    // un marcador ilegible pudo ser el de la rama: «no medido», no callado
    // la carpeta del estado que usa el arnés (crear otra la mudaría y perdería las aprobaciones del registro)
    const estado = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(E.casa);
    fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
    fs.writeFileSync(path.join(estado, 'active', 'roto.json'), '{roto');
    const conRoto = WMC.prLine({ repo: E.dir, casa: E.casa, env: { CLAUDE_CODE_SESSION_ID: 'x' } }).lines.join('\n');
    assert.match(conRoto, /Modelo y esfuerzo: no medido \(1 marcador de ejecución ilegible\)/);
  } finally { MR13().limpiar(); }
});

test('T12 WorkModeChoice_PrLine_Cursor @story-9.13 @ac-12', () => {
  try {
    const nd = 'no disponible en Cursor';
    const E = corridaConLanzamientos({ rows: [
      fila13({ paso: 'reviewers', agente: 'tycon-plugin-security-basics', herramienta: 'cursor', disponible: nd }),
      fila13({ paso: 'adversarial-pass', agente: 'adversarial-verify', herramienta: 'cursor', disponible: nd }),
    ] });
    const texto = WMC.prLine({ repo: E.dir, casa: E.casa }).lines.join('\n');
    for (const paso of ['Revisores', 'Revisión a fondo']) {
      assert.match(texto, new RegExp(`${paso}: no disponible en Cursor: el modelo y el esfuerzo los eligió Cursor`), paso);
    }
    assert.ok(!/equilibrado|potente|económico/.test(texto), 'sin inventar un nivel');
  } finally { MR13().limpiar(); }
});

// --- un registro escrito por otra versión del arnés: la copia del modo se completa y lo que no conoce no la rechaza -------

/** El mismo registro con la copia cambiada por `f`, con su huella y su cuadro al día: el que escribe otra versión. */
function deOtraVersion(registro, f) {
  const { cuadro, ...linea } = JSON.parse(JSON.stringify(registro));
  f(linea.copia);
  linea.huella_modo = sha(SRA.canonico(linea.copia));
  return SRA.conCuadro(linea, { aprobacion: cuadro.aprobacion, firma: cuadro.firma, via: cuadro.via, aprobada_en: cuadro.aprobada_en });
}

test('T31 WorkModeChoice_AtEntry_VigenteDeOtraVersion', () => {
  const { nombreDe } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'signed-record-folder.js'));
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  // el modo que la rama ya tiene lo escribió otra versión: a su copia le faltan la historia y la prioridad
  const { registro, archivo } = elegir({ casa, dir, tree, respuesta: 'Urgencia', ahora: hace(20) });
  const viejo = JSON.stringify(deOtraVersion(registro, (c) => { delete c.story; delete c.priority; }));
  fs.rmSync(archivo);
  const suArchivo = path.join(path.dirname(archivo), nombreDe(viejo));
  fs.writeFileSync(suArchivo, `${viejo}\n`);
  const entrar = (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', ...o }));
  // se lee completo, y lo eligió una persona: vale también para la historia que arranca
  assert.equal(entrar({ historia: '9.9' }).registro.copia.story, 'none');
  // el camino corto lo usa sin preguntar, con su archivo tal como estaba, y conserva la prioridad
  const r = entrar({ sesion: 'ses-2' });
  assert.equal(r.registro.copia.story, 'none');
  assert.equal(r.archivo, suArchivo);
  assert.equal(fs.readFileSync(suArchivo, 'utf8'), `${viejo}\n`);
  const vigentes = path.join(stateDir(casa), 'work-mode-choices', 'vigentes');
  assert.deepEqual(fs.readdirSync(vigentes).map((f) => JSON.parse(fs.readFileSync(path.join(vigentes, f), 'utf8'))).map((x) => [x.sesion, x.prioridad]), [['ses-2', true]]);
});

test('T21 WorkModeGate_CopiaCompletada_MismaDecision @story-9.10 @ac-21', () => {
  const WMG = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js'));
  const casa = tmp('wmc-casa-');
  const dir = repo();
  // el perfil guardado antes de la casilla: el registro sale con la copia completa
  const guardado = fabrica('improvement');
  delete guardado.steps['run-tests'].checks.coverage_min;
  delete guardado.steps['live-check'];
  const r = elegir({ casa, dir, tree: perfil({ improvement: guardado }) });
  assert.equal(r.ok, true, r.motivo);
  const nuevo = r.registro;
  assert.deepEqual(nuevo.copia, { ...fabrica('improvement'), source: 'organization' }, 'todas las casillas, con su valor');
  const futuro = deOtraVersion(nuevo, (c) => { c.steps['run-tests'].checks.casilla_futura = true; c.steps['paso-futuro'] = { on: true }; });
  const viejo = deOtraVersion(nuevo, (c) => { delete c.steps['run-tests'].checks.coverage_min; delete c.steps['live-check']; });
  const anotado = {};
  const verificar = (caso, reg) => {
    anotado[caso] = [];
    const v = WMG.verificarRegistro({ texto: JSON.stringify(reg), log: (x) => anotado[caso].push(x) });
    assert.equal(v.ok, true, `${caso}: ${v.motivo}`);
    return v.registro;
  };
  const vistos = { nuevo: verificar('nuevo', nuevo), futuro: verificar('futuro', futuro), viejo: verificar('viejo', viejo) };
  assert.deepEqual(anotado.nuevo, []);
  const dicho = (caso) => anotado[caso].map((x) => [x.name, x.rutas]);
  assert.deepEqual(dicho('viejo'), [['mode-copy-completed', ['steps.run-tests.checks.coverage_min', 'steps.live-check']]]);
  assert.deepEqual(dicho('futuro'), [['mode-copy-ignored', ['steps.paso-futuro', 'steps.run-tests.checks.casilla_futura']]]);
  // la misma decisión con los tres: lo que no tuvo y lo que el modo deja de pedir
  for (const [caso, reg] of Object.entries(vistos)) {
    assert.equal(WMG.noTuvo(reg), WMG.noTuvo(vistos.nuevo), caso);
    for (const p of WMG.PERDONES) for (const regla of p.reglas) assert.equal(WMG.perdona(regla, [reg]), WMG.perdona(regla, [vistos.nuevo]), `${caso}: ${regla}`);
  }
  assert.equal(WMG.perdona('sin-evidencia-de-cierre', [vistos.viejo]), true, '«Mejora» no tiene «Probar en vivo»');
  // lo que conoce y está mal escrito se sigue rechazando
  const roto = deOtraVersion(nuevo, (c) => { c.steps.plan.max_rounds = 99; });
  assert.match(WMG.verificarRegistro({ texto: JSON.stringify(roto) }).motivo, /no es un modo válido/);
  // en la máquina que lo escribió, `read` acepta los dos, y el renglón del pedido dice lo mismo que con el nuevo
  const f = path.join(dir, '.tycon', 'work-mode-choices', archivos(dir)[0]);
  const renglones = () => WMC.prLine({ repo: dir, casa }).lines;
  const conNuevo = renglones();
  for (const reg of [futuro, viejo]) {
    fs.writeFileSync(f, `${JSON.stringify(reg)}\n`);
    assert.deepEqual(WMC.read({ repo: dir, casa }).rechazados, []);
    assert.deepEqual(renglones(), conNuevo);
  }
  // unos pasos que no son un objeto no se completan ni tiran: los rechaza quien los lee
  for (const steps of ['abc', null, 7]) {
    const raro = { ...nuevo, copia: { ...nuevo.copia, steps } };
    assert.deepEqual(WMC.withFullCopy(raro).copia.steps, steps);
    assert.equal(WMC.sube(raro.copia, nuevo.copia), false);
  }
  // una casilla que esta versión no conoce no cuenta para subir o bajar de modo
  assert.equal(WMC.sube(futuro.copia, nuevo.copia), true);
  assert.equal(WMC.sube(fabrica('new-feature'), nuevo.copia), false);
});

test('T21 WorkModeGate_LoCompletadoPrendido_CuentaYSeMuestra @story-9.10 @ac-21', () => {
  const WMG = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js'));
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const r = elegir({ casa, dir, tree: perfil(), respuesta: 'Funcionalidad nueva' });
  assert.equal(r.ok, true, r.motivo);
  const nuevo = r.registro;
  // en «Funcionalidad nueva» lo que falta entra prendido: leer la copia tal cual diría que el modo no lo tuvo
  const quitar = (c) => { delete c.steps['live-check']; delete c.steps['run-tests'].checks.mutation; };
  const viejo = deOtraVersion(nuevo, quitar);
  assert.equal(WMG.noTuvo(WMG.verificarRegistro({ texto: JSON.stringify(viejo) }).registro), WMG.noTuvo(nuevo));
  const { cuadro, ...sinCuadro } = viejo;
  const solo = WMG.verificarRegistro({ texto: JSON.stringify({ ...sinCuadro, como: 'sin-persona', eligio: null, sin_persona_por: 'proceso' }) });
  assert.equal(solo.ok, true, solo.motivo);
  assert.ok(cuadro);
  assert.equal(WMG.noTuvo(solo.registro), WMG.noTuvo(nuevo), 'también sin persona');
  // el renglón del pedido, en la máquina que lo escribió
  const nombre = archivos(dir)[0];
  const f = path.join(dir, '.tycon', 'work-mode-choices', nombre);
  const conNuevo = WMC.prLine({ repo: dir, casa }).lines;
  const revisar = () => { git(dir, 'add', '.tycon'); return WMG.revisarModo({ repo: dir, base: 'main', staged: true, fase: 'freno' }); };
  assert.deepEqual(revisar().modo.noTuvo, [WMG.noTuvo(nuevo)], 'un registro entero no suma nada');
  fs.writeFileSync(f, `${JSON.stringify(viejo)}\n`);
  assert.deepEqual(WMC.prLine({ repo: dir, casa }).lines, conNuevo);
  // el portón acepta el registro y dice qué completó y qué no conoce, en el renglón que va a la consola y al resumen
  const v = revisar();
  assert.deepEqual(v.hallazgos, []);
  const dicho = 'lo escribió otra versión del arnés: completé steps.run-tests.checks.mutation, steps.live-check';
  assert.deepEqual(v.modo.noTuvo, [`${WMG.noTuvo(nuevo)} (${dicho})`]);
  assert.ok(WMG.resumen(v.modo).includes(dicho), WMG.resumen(v.modo));
  fs.writeFileSync(f, `${JSON.stringify(deOtraVersion(nuevo, (c) => { c.steps['paso-futuro'] = { on: true }; }))}\n`);
  assert.deepEqual(revisar().modo.noTuvo, [`${WMG.noTuvo(nuevo)} (lo escribió otra versión del arnés: no conozco steps.paso-futuro)`]);
  // un registro de antes de «lo aprueba una persona» y las miradas: el portón lo acepta y dice cuáles completó, una por una
  fs.writeFileSync(f, `${JSON.stringify(deOtraVersion(nuevo, (c) => { c.steps['plan-review'].checks = {}; c.steps['approve-plan'].checks = {}; }))}\n`);
  const deAntes = revisar();
  const completadas = ['plan-review.checks.ac_sin_cubrir', 'plan-review.checks.suposicion_falsa', 'plan-review.checks.riesgo_sin_defensa',
    'plan-review.checks.prueba_que_falta', 'plan-review.checks.demasiado_complicado', 'approve-plan.checks.by_person'].map((k) => `steps.${k}`);
  assert.deepEqual([deAntes.hallazgos, deAntes.modo.noTuvo],
    [[], [`${WMG.noTuvo(nuevo)} (lo escribió otra versión del arnés: completé ${completadas.join(', ')})`]]);
  // bajar se mide contra el vigente completo; con una copia mal formada no se puede medir, y cuenta como bajar
  const sinVivo = fabrica('new-feature');
  Object.assign(sinVivo.steps['live-check'], { on: false, checks: { criteria_matrix: false, tester_guide: false, manual_check: false } });
  assert.equal(WMC.sube(viejo.copia, sinVivo), false);
  assert.equal(WMC.sube(viejo.copia, nuevo.copia), true);
  for (const mal of [{ steps: null }, { steps: { plan: null } }, { steps: { plan: { checks: null } } }, null]) {
    assert.equal(WMC.sube(mal && { ...fabrica('new-feature'), ...mal }, nuevo.copia), false, JSON.stringify(mal));
  }
});

test('WorkModes_Apagado_UnModoIncompletoNoCambiaNada @story-9.10 @ac-18', (t) => {
  MR13().modesOff(t);
  const WMG = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js'));
  assert.equal(WMC.LIVE, false);
  assert.equal(WMG.faseDelPorton(), 'apagado');
  const incompleto = fabrica('improvement');
  delete incompleto.steps['live-check'];
  incompleto.steps.plan.checks.casilla_futura = true;
  // lo que ve un dev de una organización con modos guardados de otra versión es lo que ve uno sin modos: nada
  const ver = (tree) => {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    const o = { casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a' };
    const visto = [WMC.askFor(o), WMC.atEntry(o), WMC.record(o), WMC.read(o)];
    assert.deepEqual(archivos(dir), []);
    return visto;
  };
  assert.deepEqual(ver(perfil({ improvement: incompleto })), ver(perfil()));
});

test('T14 PrLine_QuienAproboElPlan @story-9.10 @ac-14', () => {
  const RC = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'rule-check.js'));
  const RM = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, historia: '1.1', respuesta: 'Mejora' }).ok, true);
  const lineas = () => WMC.prLine({ repo: dir, casa }).lines;
  // sin gates.log: no medido, con el motivo
  assert.ok(lineas().includes('Aprobación del plan: no medido — no pude leer el registro de esta máquina'), lineas().join('\n'));
  const estado = stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  const repoReal = fs.realpathSync(dir);
  const log = (filas) => fs.writeFileSync(path.join(estado, 'gates.log'), filas.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const aprobo = (o) => ({ name: 'plan-approval', status: 'ok', story: '1.1', repo: repoReal, rama: 'wt/a', tanda: null, ...o });
  // con gates.log y sin el renglón con `aprobador`: no medido, con el motivo
  log([aprobo({ mode: 'revision' })]);
  assert.ok(lineas().includes('Aprobación del plan: no medido — no hay registro de la aprobación en esta rama'), lineas().join('\n'));
  // la revisión, porque lo elige el modo; lo de otra rama no cuenta
  log([aprobo({ mode: 'revision', aprobador: 'revision', fuente: 'modo' }), aprobo({ mode: 'user', aprobador: 'persona', fuente: 'maquina', rama: 'wt/otra' })]);
  assert.ok(lineas().includes('Aprobó el plan: la revisión automática (aprobado) · lo elige el modo'), lineas().join('\n'));
  assert.ok(!lineas().some((l) => l.includes('esta máquina')), 'nada de otra rama');
  // una persona que aprobó aunque el modo dejaba la revisión: lo dice, no «el modo pide una persona»
  log([aprobo({ mode: 'user', aprobador: 'persona', fuente: 'persona-sin-esperar' })]);
  assert.ok(lineas().includes('Aprobó el plan: una persona · aprobó sin esperar la revisión, que el modo dejaba'), lineas().join('\n'));
  // dos historias en la misma rama: una por historia
  log([aprobo({ aprobador: 'revision', fuente: 'modo' }), aprobo({ story: '1.2', aprobador: 'persona', fuente: 'regla:pagos', por: 'lo exige la regla Pagos (src/payment/Cobro.cs)' })]);
  assert.deepEqual(lineas().filter((l) => l.startsWith('Aprobó el plan')), ['Aprobó el plan (historia 1.1): la revisión automática (aprobado) · lo elige el modo',
    'Aprobó el plan (historia 1.2): una persona · lo exige la regla Pagos (src/payment/Cobro.cs)']);
  // lo que sumó una regla, con los renglones que escribe rule-check.js (revisores se anota en dos pasos con el mismo
  // texto), en un modo sin «Aprobar el plan»: sale igual, y sin el renglón de la aprobación
  const casaC = tmp('wmc-casa-');
  const dirC = repo();
  assert.equal(elegir({ casa: casaC, dir: dirC, tree, respuesta: 'Cambio chico' }).ok, true);
  assert.ok(!RM.stepsFor(fabrica('small-change')).includes('approve-plan'), 'Cambio chico no tiene «Aprobar el plan»');
  const copia = fabrica('small-change');
  const m = { storyId: null, repoPath: dirC, workMode: RM.workModeOf({ copia, modo: 'small-change', nombre: copia.name, huella_modo: sha('small-change'), tanda: null }) };
  const filas = [];
  const pagos = (archivo) => ({ regla: 'pagos', nombre: 'Pagos', tema: null, archivo, por: 'prueba', adds: ['reviewers'] });
  RC.sumar(m, { hits: [pagos('src/payment/Cobro.cs')], adds: ['reviewers'] }, { log: (l) => filas.push(l), step: 'implement' });
  assert.ok(filas.length >= 2, 'una fila por paso');
  const estadoC = stateDir(casaC);
  fs.mkdirSync(estadoC, { recursive: true });
  // otra corrida de la misma rama, por otro archivo: la misma regla y el mismo control, un solo renglón
  fs.writeFileSync(path.join(estadoC, 'gates.log'), [...filas, ...filas.map((l) => ({ ...l, archivo: 'src/payment/Caja.cs',
    renglon: l.renglon.replace('Cobro', 'Caja') }))].map((l) => JSON.stringify(l)).join('\n') + '\n');
  const lc = WMC.prLine({ repo: dirC, casa: casaC }).lines;
  assert.deepEqual(lc.filter((l) => l.startsWith('Se sumó:')), ['Se sumó: Revisores — lo pide la regla Pagos, por src/payment/Cobro.cs y 1 más'], lc.join('\n'));
  assert.ok(!lc.some((l) => /^(Aprobó el plan|Aprobación del plan)/.test(l)), lc.join('\n'));
});

test('T14d PrLine_LoSumado_ConElNombreDelPaso_YNoEntreLosQueNoTiene @story-9.10 @ac-14', () => {
  const S = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
  const PASO = S.byId('adversarial-pass').name;
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil(), respuesta: 'Cambio chico' }).ok, true);
  const estado = stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  const lineas = () => WMC.prLine({ repo: dir, casa }).lines;
  const sinNada = lineas();
  assert.ok(sinNada.some((l) => l.startsWith('Pasos que este modo no tiene') && l.includes(PASO)), `el modo no lo trae: ${sinNada.join('\n')}`);
  const fila = (o) => JSON.stringify({ name: 'rule-added', status: 'ok', repo: fs.realpathSync(dir), rama: 'wt/a', tanda: null, regla: 'base-de-datos',
    archivo: 'db/0042.sql', renglon: 'pase: lo pide la regla Base de datos, por db/0042.sql', ...o });
  // con el paso anotado: el nombre de las pantallas, y no figura entre los que el modo no tiene
  fs.writeFileSync(path.join(estado, 'gates.log'), `${fila({ paso: 'adversarial-pass' })}\n`);
  const con = lineas();
  assert.ok(con.includes(`Se sumó: ${PASO} — lo pide la regla Base de datos, por db/0042.sql`), con.join('\n'));
  assert.ok(!con.some((l) => l.startsWith('Pasos que este modo no tiene') && l.includes(PASO)), con.join('\n'));
  // un renglón sin el paso anotado sale con su control, y no saca nada de la lista
  fs.writeFileSync(path.join(estado, 'gates.log'), `${fila({})}\n`);
  const sin = lineas();
  assert.ok(sin.includes('Se sumó: pase — lo pide la regla Base de datos, por db/0042.sql'), sin.join('\n'));
  assert.ok(sin.some((l) => l.startsWith('Pasos que este modo no tiene') && l.includes(PASO)), sin.join('\n'));
  // la revisión del plan que sumó una regla (parte de «Aprobar el plan», no un paso) sale con el nombre del modo
  fs.writeFileSync(path.join(estado, 'gates.log'), `${fila({ paso: 'plan-review', renglon: 'revisión del plan: lo pide la regla Base de datos, por db/0042.sql' })}\n`);
  const revision = lineas();
  assert.ok(revision.includes('Se sumó: Revisar el plan — lo pide la regla Base de datos, por db/0042.sql'), revision.join('\n'));
  assert.ok(!revision.some((l) => l.startsWith('Pasos que este modo no tiene') && l.includes('Revisar el plan')), revision.join('\n'));
  // si no corrió, lo dice en su propio renglón (no se junta con lo que la misma regla sumó y sí corrió); si no se supo, también
  const revisionDe = (corrio) => fila({ paso: 'plan-review', renglon: 'revisión del plan: lo pide la regla Base de datos, por db/0042.sql', corrio });
  fs.writeFileSync(path.join(estado, 'gates.log'), `${fila({ paso: 'adversarial-pass' })}\n${revisionDe(false)}\n`);
  const noCorrio = lineas();
  assert.ok(noCorrio.includes('Se sumó: Revisar el plan — lo pide la regla Base de datos, por db/0042.sql · no corrió'), noCorrio.join('\n'));
  assert.ok(noCorrio.includes(`Se sumó: ${PASO} — lo pide la regla Base de datos, por db/0042.sql`), noCorrio.join('\n'));
  fs.writeFileSync(path.join(estado, 'gates.log'), `${revisionDe(null)}\n`);
  assert.ok(lineas().includes('Se sumó: Revisar el plan — lo pide la regla Base de datos, por db/0042.sql · no se pudo saber si corrió'), lineas().join('\n'));
  fs.writeFileSync(path.join(estado, 'gates.log'), `${revisionDe(true)}\n`);
  assert.ok(lineas().includes('Se sumó: Revisar el plan — lo pide la regla Base de datos, por db/0042.sql'), lineas().join('\n'));
  // un archivo o un renglón con caracteres de control no le cambian la terminal a quien lee el pedido
  const ESC = String.fromCharCode(27);
  fs.writeFileSync(path.join(estado, 'gates.log'), `${fila({ paso: 'adversarial-pass', archivo: `db/${ESC}[31m0042.sql`, renglon: `pase: lo pide la regla Base${ESC}[2J de datos, por x` })}\n`);
  const sucias = lineas();
  assert.ok(sucias.some((l) => l.startsWith('Se sumó: ')), sucias.join('\n'));
  assert.ok(!sucias.some((l) => l.includes(ESC)), JSON.stringify(sucias));
});

test('T14e PorQueAprobo_LaOrganizacionPideUnaPersona @story-9.10 @ac-14', () => {
  assert.equal(WMC.porQueAprobo({ fuente: 'organizacion', aprobador: 'persona' }), 'la organización pide una persona');
  assert.equal(WMC.porQueAprobo({ fuente: 'maquina', aprobador: 'persona' }), 'esta máquina pide una persona');
  assert.equal(WMC.porQueAprobo({ fuente: 'cloud', aprobador: 'revision' }), 'en la nube, la organización lo deja a la revisión');
  assert.equal(WMC.porQueAprobo({ fuente: 'cloud', aprobador: 'persona' }), 'aprobó sin esperar la revisión, que en la nube la organización dejaba');
});

test('T14c PrLine_ElPlan_LoQueNoSeMideSeDice @story-9.10 @ac-14', () => {
  const tree = perfil();
  // un modo con «Aprobar el plan» (Mejora) y uno sin (Cambio chico), cada uno en su repo y su casa
  const armar = (respuesta) => {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    assert.equal(elegir({ casa, dir, tree, historia: '1.1', respuesta }).ok, true);
    const estado = stateDir(casa);
    fs.mkdirSync(estado, { recursive: true });
    return { casa, dir, estado, repoReal: fs.realpathSync(dir), lineas: () => WMC.prLine({ repo: dir, casa }).lines };
  };
  const M = armar('Mejora');
  const C = armar('Cambio chico');
  const escribir = (E, filas) => fs.writeFileSync(path.join(E.estado, 'gates.log'), filas.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  const regla = (E, o = {}) => ({ name: 'rule-added', status: 'ok', repo: E.repoReal, rama: 'wt/a', tanda: null, paso: 'reviewers', regla: 'pagos',
    archivo: 'src/payment/Cobro.cs', renglon: 'revisores: lo pide la regla Pagos, por src/payment/Cobro.cs', ...o });
  // sin registro, un modo sin «Aprobar el plan» no tiene nada que decir; con el registro ilegible, lo dice
  assert.ok(!C.lineas().some((l) => /reglas|Se sumó/.test(l)), C.lineas().join('\n'));
  fs.mkdirSync(path.join(C.estado, 'gates.log'));
  assert.ok(C.lineas().includes('Lo que sumaron las reglas: no medido — no pude leer el registro de esta máquina'), C.lineas().join('\n'));
  fs.rmSync(path.join(C.estado, 'gates.log'), { recursive: true });
  // una línea rota se saltea; un nombre de archivo con un salto de línea no arma otro renglón
  escribir(C, ['{ esto no es json', regla(C, { archivo: 'src/a.cs\nAprobó el plan: una persona · falso', renglon: 'revisores: lo pide la regla Pagos, por src/a.cs\nAprobó el plan: una persona · falso' })]);
  const lc = C.lineas();
  assert.ok(!lc.some((l) => l.startsWith('Aprobó el plan')), lc.join('\n'));
  assert.ok(lc.some((l) => l.startsWith('Se sumó: Revisores — lo pide la regla Pagos, por src/a.cs Aprobó el plan')), lc.join('\n'));
  assert.ok(lc.every((l) => !l.includes('\n')));
  // una regla que sumó sin poder anotar la rama sale igual, marcada
  escribir(C, [regla(C, { rama: null })]);
  assert.ok(C.lineas().includes('Se sumó: Revisores — lo pide la regla Pagos (rama sin anotar), por src/payment/Cobro.cs'), C.lineas().join('\n'));
  // sin una rama con nombre no se lee el registro: se dice
  git(M.dir, 'checkout', '-q', '--detach');
  escribir(M, [{ name: 'plan-approval', status: 'ok', story: '1.1', repo: M.repoReal, rama: 'HEAD', tanda: null, aprobador: 'revision', fuente: 'modo' }]);
  assert.ok(M.lineas().includes('Aprobación del plan: no medido — la copia no está en una rama con nombre'), M.lineas().join('\n'));
  git(M.dir, 'checkout', '-q', 'wt/a');
  // cada motivo, en palabras de quien lee el pedido
  const motivos = [['sin-revisar-el-plan', 'persona', 'una persona · el modo no revisa el plan'],
    ['no-medido', 'persona', 'una persona · no se pudo medir quién tenía que aprobarlo'],
    ['organizacion', 'persona', 'una persona · la organización pide una persona'],
    ['revision-sin-persona', 'revision', 'la revisión automática (aprobado) · ojo: se pedía una persona (lo exige la regla Pagos (x.cs))'],
    ['otra-cosa', 'persona', 'una persona · sin motivo anotado']];
  for (const [fuente, aprobador, dice] of motivos) {
    escribir(M, [{ name: 'plan-approval', status: 'ok', story: '1.1', repo: M.repoReal, rama: 'wt/a', tanda: null, aprobador, fuente,
      ...(fuente === 'revision-sin-persona' ? { por: 'lo exige la regla Pagos (x.cs)' } : {}) }]);
    assert.ok(M.lineas().includes(`Aprobó el plan: ${dice}`), `${fuente}: ${M.lineas().join('\n')}`);
  }
});

test('T25 PrLine_QueMiroLaRevisionDelPlan @story-9.10 @ac-25', () => {
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, historia: '9.9', respuesta: 'Funcionalidad nueva' }).ok, true);
  const lineas = WMC.prLine({ repo: dir, casa }).lines;
  // de fábrica, Funcionalidad nueva mira las suposiciones falsas y lo demasiado complicado (las casillas de la parte 1)
  const miradas = WM.MODE_CHECKS.filter((c) => c.lens);
  assert.equal(miradas.length, 5, 'las cinco casillas de mirada');
  const linea = lineas.find((l) => l.startsWith('Qué miró la revisión del plan: '));
  assert.ok(linea, lineas.join('\n'));
  const prendidas = miradas.filter((c) => ['suposicion_falsa', 'demasiado_complicado'].includes(c.id)).map((c) => c.name);
  for (const n of prendidas) assert.ok(linea.includes(n), `${n} en «${linea}»`);
  // las miradas apagadas no son controles que falten
  const falta = lineas.find((l) => /no tiene|apagad/i.test(l)) || '';
  for (const c of miradas.filter((x) => !['suposicion_falsa', 'demasiado_complicado'].includes(x.id))) assert.ok(!falta.includes(c.name), `${c.name} no falta`);
  // Mejora no revisa el plan: sin el renglón
  const casaM = tmp('wmc-casa-');
  const dirM = repo();
  assert.equal(elegir({ casa: casaM, dir: dirM, tree, respuesta: 'Mejora' }).ok, true);
  assert.ok(!WMC.prLine({ repo: dirM, casa: casaM }).lines.some((l) => l.startsWith('Qué miró la revisión del plan')));
});

test('WorkModeChoice_LoApruebaUnaPersona_NoCuentaParaSubir @story-9.10 @ac-15', () => {
  // Mejora la tiene prendida y Funcionalidad nueva apagada: pasar de una a otra sigue siendo subir, como hoy
  assert.equal(fabrica('improvement').steps['approve-plan'].checks.by_person, true);
  assert.equal(fabrica('new-feature').steps['approve-plan'].checks.by_person, false);
  assert.equal(WMC.sube(fabrica('improvement'), fabrica('new-feature')), true);
  const conPersona = fabrica('new-feature');
  conPersona.steps['approve-plan'].checks.by_person = true;
  assert.equal(WMC.sube(conPersona, fabrica('new-feature')), true, 'apagarla sola no es bajar');
  // las otras casillas sí cuentan: apagar una mirada es bajar
  const sinMirada = fabrica('new-feature');
  sinMirada.steps['plan-review'].checks.suposicion_falsa = false;
  assert.equal(WMC.sube(fabrica('new-feature'), sinMirada), false);
  // y con «lo aprueba una persona» apagada, producción, base de datos y permisos van igual a una persona
  const PR = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js'));
  const RM = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
  const copia = fabrica('new-feature');
  const wm = RM.workModeOf({ copia, modo: 'new-feature', nombre: copia.name, huella_modo: sha('new-feature'), tanda: null });
  const m = { storyId: '1.1', stepsCompleted: ['start'], repoPath: null, storyPath: null, workMode: wm };
  for (const regla of ['produccion', 'base-de-datos', 'permisos']) {
    const r = PR.approverOf({ marker: m, storyFile: path.join(tmp('wmc-plan-'), 'historia.md'), planText: '# Plan\n', config: { plan_review: { routine_approval: 'review' } },
      evaluar: () => ({ hits: [{ regla, nombre: regla, tema: null, archivo: 'x', por: 'prueba', adds: ['reviewers'] }], adds: [], noAplica: [], unmeasured: [], sombra: [] }) });
    assert.deepEqual([r.quien, r.fuente], ['persona', `regla:${regla}`], regla);
  }
});

// --- lo que se dice, lo que vence y de quién es una elección ---------------------------------------------------------

const DIR_MODO = (dir) => path.join(dir, '.tycon', 'work-mode-choices');
/** Crea la rama `rama` como si fuera la hora `ms`: el reflog guarda cuándo nació. */
const ramaA = (dir, rama, ms) => {
  const r = spawnSync('git', ['branch', rama], { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...ENV_GIT, GIT_COMMITTER_DATE: `${Math.floor(ms / 1000)} +0000` } });
  assert.equal(r.status, 0, r.stderr);
};

test('T33 WorkModeChoice_SubcarpetaComoRepo_BajaSinCodigo', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const sub = path.join(dir, 'app');
  fs.mkdirSync(path.join(sub, 'specs'), { recursive: true });
  assert.equal(elegir({ casa, dir: sub, tree, respuesta: 'Funcionalidad nueva', ahora: hace(20) }).ok, true);
  // lo que deja el arranque en la subcarpeta tampoco es código: la historia, la corrida y su .gitignore
  const { GITIGNORE_ADVISORS } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'pipeline-reports.js'));
  fs.writeFileSync(path.join(sub, 'specs', 'story-1.md'), '# x\n');
  fs.writeFileSync(path.join(sub, '.gitignore'), `${GITIGNORE_ADVISORS.join('\n')}\n`);
  assert.equal(WMC.primerCodigo(sub), null);
  const baja = elegir({ casa, dir: sub, tree, respuesta: 'Mejora', ahora: hace(10) });
  assert.equal(baja.ok, true, baja.motivo);
  // el código cuenta igual, adentro o afuera de la subcarpeta, y también el .gitignore y la carpeta de otra
  for (const f of ['app/a.js', 'b.js', 'otra/specs/c.js', 'otra/.gitignore']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '1\n');
    assert.equal(WMC.primerCodigo(sub), f);
    fs.rmSync(path.join(dir, f));
  }
});

test('T34 WorkModeChoice_PendienteDeOtraRama_NoSeToma', () => {
  const tree = perfil();
  const abrir = ({ rama = 'wt/a' } = {}) => {
    const casa = tmp('wmc-casa-');
    const dir = repo({ rama });
    const p = propuestaContestada({ casa, tree, respuestas: ['Mejora'] });
    const o = WMC.openChoice({ casa, tarea: p.tareas[0].id, coordinadora: 'coord-1', cwd: dir, ahora: hace(3), live: true });
    assert.equal(o.ok, true, o.motivo);
    return { casa, dir, pendiente: o.pendiente, entrar: () => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'nueva' })) };
  };
  // una rama que ya estaba es de otro trabajo: pregunta, y la elección queda para la suya
  const a = abrir();
  ramaA(a.dir, 'wt/vieja', hace(60));
  git(a.dir, 'checkout', '-q', 'wt/vieja');
  assert.ok(a.entrar().cuadro.questions, 'la otra rama pregunta');
  assert.ok(fs.existsSync(a.pendiente), 'la elección no se pierde');
  git(a.dir, 'checkout', '-q', 'wt/a');
  assert.equal(a.entrar().registro.nombre, 'Mejora', 'la rama en que se abrió la toma');
  // una rama de la que git no guardó cuándo nació no se sabe de quién es: también pregunta
  const d = abrir();
  git(d.dir, '-c', 'core.logAllRefUpdates=false', 'checkout', '-q', '-b', 'wt/sin-fecha');
  assert.ok(d.entrar().cuadro.questions);
  // la rama que se hizo la sesión después de abrir es su trabajo
  const b = abrir();
  ramaA(b.dir, 'wt/nueva', hace(1));
  git(b.dir, 'checkout', '-q', 'wt/nueva');
  const suya = b.entrar();
  assert.equal(suya.registro && suya.registro.nombre, 'Mejora', suya.motivo);
  // con la persona ausente, la propuesta de la coordinadora tampoco pasa a otra rama
  const c = { casa: tmp('wmc-casa-'), dir: repo() };
  require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(c.casa), quien: 'coord', frase: 'me voy', ahora: hace(10) });
  assert.equal(WMC.openProposal(base({ casa: c.casa, tree, cwd: c.dir, coordinadora: 'coord-1', mode: 'small-change', why: 'x' })).ok, true);
  ramaA(c.dir, 'wt/vieja', hace(60));
  git(c.dir, 'checkout', '-q', 'wt/vieja');
  assert.equal(WMC.atEntry(base({ casa: c.casa, repo: c.dir, tree, sesion: 'nueva' })).registro.nota, null);
});

test('T35 WorkModeChoice_Pendiente_VenceALas12Horas', () => {
  const tree = perfil();
  const HORA = 3600000;
  for (const [horas, vale] of [[11, true], [13, false]]) {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    const p = propuestaContestada({ casa, tree, respuestas: ['Mejora'] });
    const o = WMC.openChoice({ casa, tarea: p.tareas[0].id, coordinadora: 'coord-1', cwd: dir, ahora: hace(3), live: true });
    const r = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'nueva', ahora: AHORA + horas * HORA }));
    assert.equal(fs.existsSync(o.pendiente), false, `${horas} h: no queda`);
    if (vale) assert.equal(r.registro.nombre, 'Mejora', r.motivo);
    else {
      assert.ok(r.cuadro.questions, 'vuelve a preguntar');
      assert.match(r.motivo, /«Mejora» venció sin usarse: la sesión se abrió hace más de 12 horas/);
    }
    // la propuesta que dejó con la persona ausente, igual: vencida, su nota no queda en el registro
    const c = { casa: tmp('wmc-casa-'), dir: repo() };
    require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(c.casa), quien: 'coord', frase: 'me voy', ahora: hace(10) });
    assert.equal(WMC.openProposal(base({ casa: c.casa, tree, cwd: c.dir, coordinadora: 'coord-1', mode: 'small-change', why: 'x' })).ok, true);
    const { registro } = WMC.atEntry(base({ casa: c.casa, repo: c.dir, tree, sesion: 'nueva', ahora: AHORA + horas * HORA }));
    assert.equal(/habría propuesto «Cambio chico»/.test(registro.nota || ''), vale, `${horas} h`);
  }
});

test('T36 WorkModeChoice_DosRespuestasALaMismaTarea_LaPrimeraNoVuelve', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const [a, b] = [repo(), repo({ rama: 'wt/b' })];
  const p = propuestaContestada({ casa, tree, respuestas: ['Mejora'] });
  const { question } = p.cuadros[0].questions[0];
  clickear(casa, 'coord-1', question, 'Funcionalidad nueva', { ahora: hace(3.5) });
  const abrir = (cwd, ahora = hace(3)) => WMC.openChoice({ casa, tarea: p.tareas[0].id, coordinadora: 'coord-1', cwd, ahora, live: true });
  assert.equal(abrir(a).ok, true);
  assert.equal(WMC.atEntry(base({ casa, repo: a, tree, sesion: 'n1' })).registro.nombre, 'Funcionalidad nueva');
  assert.equal(abrir(b).ok, false, 'la respuesta que la persona reemplazó no abre otra sesión');
  // una respuesta más nueva sí
  clickear(casa, 'coord-1', question, 'Mejora', { ahora: hace(2) });
  assert.equal(abrir(b, hace(1)).ok, true);
  assert.equal(WMC.atEntry(base({ casa, repo: b, tree, sesion: 'n2' })).registro.nombre, 'Mejora');
});

test('T37 WorkModeChoice_RegistroIlegible_SeDice', () => {
  const tree = perfil();
  const armar = () => {
    const casa = tmp('wmc-casa-');
    const dir = repo();
    assert.equal(elegir({ casa, dir, tree, ahora: hace(20) }).ok, true);
    const [nombre] = archivos(dir);
    fs.writeFileSync(path.join(DIR_MODO(dir), nombre), '{"version":1,"cam');
    return { casa, dir, nombre, entrar: (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-2', ...o })) };
  };
  // cortado: el cuadro dice por qué vuelve a preguntar
  const a = armar();
  const r = a.entrar();
  assert.ok(r.cuadro.questions);
  assert.ok(r.motivo.includes(`no pude leer .tycon/work-mode-choices/${a.nombre}`), r.motivo);
  // sin persona, corre el predeterminado y lo dice
  assert.match(armar().entrar({ sesion: null }).aviso, /no pude leer .*no sé qué modo dice/);
  // con otro modo ya elegido, la rama sigue con ése, sin volver a preguntar, y lo dice
  assert.equal(elegir({ casa: a.casa, dir: a.dir, tree, sesion: 'ses-2' }).ok, true);
  const sigue = a.entrar({ ahora: AHORA + 60000 });
  assert.equal(sigue.registro && sigue.registro.nombre, 'Mejora', sigue.motivo);
  assert.match(sigue.aviso, /no pude leer/);
  // la carpeta entera: no pregunta (cada entrada gastaría la respuesta), no registra y dice por qué
  const c = armar();
  fs.rmSync(DIR_MODO(c.dir), { recursive: true });
  fs.writeFileSync(DIR_MODO(c.dir), 'no es una carpeta');
  const sinCarpeta = c.entrar();
  assert.deepEqual([sinCarpeta.ok, sinCarpeta.cuadro], [false, undefined]);
  assert.match(sinCarpeta.motivo, /no pude leer \.tycon\/work-mode-choices,/);
});

test('T38 WorkModeChoice_RegistroSinPermiso_SeDice', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'sin permisos de lectura que quitar' : false }, () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree }).ok, true);
  const archivo = path.join(DIR_MODO(dir), archivos(dir)[0]);
  const motivo = () => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-2' })).motivo;
  fs.chmodSync(archivo, 0);
  assert.match(motivo(), /no pude leer .*\.json/);
  fs.chmodSync(archivo, 0o600);
  fs.chmodSync(DIR_MODO(dir), 0);
  try { assert.match(motivo(), /no pude leer \.tycon\/work-mode-choices,/); } finally { fs.chmodSync(DIR_MODO(dir), 0o700); }
});

test('T39 WorkModeChoice_AtEntry_Codex_ElComandoDeLaTerminal @story-9.5 @ac-19', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const antes = { CODEX_SESSION_ID: process.env.CODEX_SESSION_ID, CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID };
  const entrar = (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'codex-1', ...o }));
  try {
    process.env.CODEX_SESSION_ID = 'codex-1';
    delete process.env.CLAUDE_CODE_SESSION_ID;
    const r = entrar();
    assert.equal(r.ok, false);
    assert.equal(r.cuadro.questions, undefined, 'el cuadro de Claude Code no sale');
    const { sello } = WMC.askFor(base({ casa, repo: dir, tree, sesion: 'codex-1' }));
    assert.ok(r.cuadro.comando.endsWith(`harness.js" sign work-mode --session codex-1 --seal "${sello}"`), r.cuadro.comando);
    assert.ok(r.motivo.includes(r.cuadro.comando), 'la frase que ve la persona trae el comando');
    // y el modo sugerido, que la lista de la terminal no trae
    assert.match(r.motivo, /Sugerido: «Funcionalidad nueva», todavía no se sabe qué archivos toca, conviene el que más controla\. En Codex/);
    // sigue siendo la pausa del arranque
    const RM = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
    assert.equal(RM.modoAlArrancar({ eleccion: r }).id, 'modo-sin-elegir');
    // el camino corto dice cuáles valen: la terminal los lista todos
    assert.match(entrar({ modos: ['small-change'] }).motivo, /valen «Cambio chico»\)/);
    // y ese sello es el que registra lo elegido en la terminal
    const HS = require(path.join(ROOT, 'scripts', 'lib', 'harness-sign.js'));
    const s = HS.workMode({ session: 'codex-1', seal: r.cuadro.sello, tree, live: true, casa, ahora: hace(1), signer: 'Dev Uno', origen: () => ({ ok: true }), tty: { windows: false, hay: () => true, preguntar: () => '2' } });
    assert.equal(s.code, 0, s.lines.join('\n'));
    assert.equal(entrar().registro.como, 'terminal');
  } finally {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('T40 WorkModeChoice_RecordProcess_NoTapaElModoQueEligioUnaPersona', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const proceso = (o = {}) => WMC.recordProcess({ repo: dir, cambio: 'wt/a', destino: DIR_MODO(dir), casa, tree, ahora: AHORA, fase: 'freno', ...o });
  // sin nadie que haya elegido, escribe, y otra vez también: el de antes es suyo
  const destino = tmp('wmc-destino-');
  assert.equal(proceso({ destino }).ok, true);
  assert.equal(proceso({ destino, ahora: AHORA + 60000 }).ok, true);
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Mejora', ahora: hace(10) }).ok, true);
  const r = proceso();
  assert.equal(r.ok, false);
  assert.match(r.motivo, /una persona ya eligió «Mejora» para wt\/a/);
  assert.deepEqual([archivos(dir).length, WMC.read({ repo: dir, casa, tree, tanda: null }).vigente.nombre], [1, 'Mejora']);
  // también si la eligió en otra máquina, o si lo que ya está es la carpeta donde se escribe
  assert.equal(proceso({ casa: tmp('wmc-casa-') }).ok, false);
  assert.equal(proceso({ repo: repo() }).ok, false);
  // la rama de otro cambio no tiene nada que ver
  assert.equal(proceso({ cambio: 'wt/otra', destino }).ok, true);
});

test('T41 WorkModeChoice_SinPersonaQuePideMenosQueElPredeterminado_SigueYNoPregunta', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const escrito = WMC.recordProcess({ repo: dir, cambio: 'wt/a', destino: DIR_MODO(dir), casa, tree, ahora: hace(10), fase: 'freno' });
  // el predeterminado de cuando se escribió pedía menos que el de hoy
  const reg = JSON.parse(fs.readFileSync(escrito.archivo, 'utf8'));
  fs.rmSync(escrito.archivo);
  reg.copia.steps.reviewers.on = false;
  reg.huella_modo = sha(SRA.canonico(reg.copia));
  fs.writeFileSync(path.join(DIR_MODO(dir), 'x.json'), JSON.stringify(reg));
  const entrar = (o = {}) => WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', ...o }));
  // la rama sigue con el suyo: ni pregunta ni escribe otro, con la persona o sin ella, también en el camino corto con código
  const sigue = (o, que) => {
    const r = entrar(o);
    assert.deepEqual([r.ok, r.cuadro, r.aviso, r.registro && r.registro.huella_modo], [true, undefined, undefined, reg.huella_modo], `${que}: ${r.motivo}`);
    assert.deepEqual(archivos(dir), ['x.json'], que);
  };
  sigue({}, 'con la persona');
  sigue({ sesion: null }, 'sin la persona');
  fs.writeFileSync(path.join(dir, 'a.js'), '1\n');
  sigue({}, 'con código');
  sigue({ modos: ['small-change'], porque: 'Sin historia' }, 'en el camino corto');
  // el pedido dice que no lo eligió nadie, y una persona lo sube cuando quiera
  assert.match(WMC.prLine({ repo: dir, casa }).lines[0], /^Modo de trabajo: Funcionalidad nueva · predeterminado, sin persona presente \(proceso\) · /);
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Funcionalidad nueva', ahora: AHORA }).ok, true);
  assert.equal(WMC.read({ repo: dir, casa }).vigente.como, 'click');
});

test('T42 WorkModeChoice_PrimerCodigo_ElNombreTalCual', () => {
  for (const nombre of [' b.js', 'año.js', ...(process.platform === 'win32' ? [] : ['con "comillas".js', 'c.js '])]) {
    const dir = repo();
    fs.writeFileSync(path.join(dir, nombre), '1\n');
    assert.equal(WMC.primerCodigo(dir), nombre, 'sin seguir');
    git(dir, 'add', '-A');
    assert.equal(WMC.primerCodigo(dir), nombre, 'preparado');
    fs.rmSync(path.join(dir, nombre));
    assert.equal(WMC.primerCodigo(dir), nombre, 'preparado y borrado del disco');
  }
  if (process.platform === 'win32') return;
  // en la frase va sin lo que la terminal ejecutaría o partiría en dos
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Funcionalidad nueva', ahora: hace(20) }).ok, true);
  fs.writeFileSync(path.join(dir, 'a\u001b[31m\nb.js'), '1\n');
  assert.match(elegir({ casa, dir, tree, respuesta: 'Mejora', ahora: hace(10) }).motivo, /ya tiene código \(a \[31m b\.js\)/);
});

test('T43 WorkModeChoice_SinPersonaNoBaja_YElDelegadoValeParaSuArreglo', () => {
  const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
  const copia = (id) => WM.FACTORY_MODES.find((m) => m.id === id);
  const r = (id, min, o = {}) => ({ cambio: 'wt/a', tanda: null, modo: id, copia: copia(id), en: new Date(AHORA + min * 60000).toISOString(), como: 'click', ...o });
  const solo = (causa) => ({ como: 'sin-persona', sin_persona_por: causa });
  const queda = (...regs) => WMC.vigentesDe(regs).map((x) => x.modo).join();
  const nueva = r('new-feature', 0);
  // el arreglo que abre la coordinadora por delegación tampoco le baja el modo a la historia abierta en la misma rama
  for (const causa of ['owner-away', 'proceso', 'delegacion']) assert.equal(queda(nueva, r('improvement', 1, solo(causa))), 'new-feature', causa);
  const arreglo = r('small-change', 1, solo('delegacion'));
  assert.equal(queda(nueva, arreglo), 'new-feature');
  assert.equal(queda(arreglo), 'small-change', 'vale para su arreglo');
  assert.equal(queda(arreglo, r('new-feature', 2, solo('proceso'))), 'new-feature', 'la historia que se abre después usa el suyo');
  assert.equal(queda(nueva, arreglo, r('small-change', 2)), 'small-change', 'la baja una persona');
  assert.equal(queda(nueva, r('improvement', 1)), 'improvement', 'lo eligió una persona');
  assert.equal(queda(r('improvement', 0), r('new-feature', 1, solo('proceso'))), 'new-feature', 'pide más');
  assert.equal(queda(nueva, r('improvement', 1, { ...solo('proceso'), copia: null })), 'new-feature', 'no se puede comparar');
  // el de otra rama no se compara con el de ésta
  assert.equal(queda({ ...nueva, cambio: 'wt/b' }, r('improvement', 1, solo('proceso'))), 'improvement');
});

test('T44 WorkModeChoice_AlEntrar_ElQueLlegaSoloNoTapaElElegido', () => {
  const casa = tmp('wmc-casa-');
  const tree = perfil();
  const dir = repo();
  const llega = WMC.recordProcess({ repo: dir, cambio: 'wt/a', destino: tmp('wmc-destino-'), casa, tree, ahora: hace(10), fase: 'freno' });
  assert.equal(elegir({ casa, dir, tree, respuesta: 'Funcionalidad nueva', ahora: hace(20) }).ok, true);
  const reg = JSON.parse(fs.readFileSync(llega.archivo, 'utf8'));
  reg.copia.steps.reviewers.on = false;
  reg.huella_modo = sha(SRA.canonico(reg.copia));
  fs.writeFileSync(path.join(DIR_MODO(dir), 'x.json'), JSON.stringify(reg));
  // no se vuelve a preguntar: la persona ya eligió
  const r = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1' }));
  assert.deepEqual([r.ok, r.registro && r.registro.como], [true, 'click'], r.motivo);
  assert.equal(WMC.read({ repo: dir, casa }).vigente.como, 'click');
});

test('T45 WorkModeChoice_PrLine_ElPlanSinHistoriaSoloConSuAprobacion', () => {
  const tree = perfil();
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree, historia: '1.1' }).ok, true);
  const lineas = () => WMC.prLine({ repo: dir, casa }).lines;
  const delPlan = (ls) => ls.filter((l) => /Aprobó el plan|^Aprobación del plan/.test(l));
  // sin la aprobación de un plan sin historia, el pedido es el de siempre: ni un renglón más
  const antes = lineas();
  const noMedido = 'Aprobación del plan: no medido — no pude leer el registro de esta máquina';
  assert.deepEqual(delPlan(antes), [noMedido]);
  const estado = stateDir(casa);
  const carpeta = path.join(estado, 'storyless-plan');
  fs.mkdirSync(carpeta, { recursive: true });
  // la de otra rama no cuenta
  fs.writeFileSync(path.join(carpeta, 'otra.json'), JSON.stringify({ repo: dir, rama: 'wt/otra', en: '2026-12-28T10:00:00Z', plan: null }));
  assert.deepEqual(lineas(), antes);
  // el arreglo: su renglón, una vez, con su nombre. La aprobación de la historia sigue sin encontrarse, y se sigue diciendo
  fs.writeFileSync(path.join(carpeta, 'esta.json'), JSON.stringify({ repo: dir, rama: 'wt/a', en: '2026-12-28T11:00:00Z', plan: null }));
  const arreglo = 'Arreglo sin historia en esta rama — Aprobó el plan: una persona, pero no pude leer el plan (la aprobación no dice dónde está)';
  assert.deepEqual(delPlan(lineas()), [noMedido, arreglo]);
  assert.deepEqual(lineas().filter((l) => !/Aprobó el plan/.test(l)), antes);
  // los dos, una historia y un arreglo en la misma rama: son dos planes y salen los dos
  const repoReal = fs.realpathSync(dir);
  fs.writeFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ name: 'plan-approval', status: 'ok', story: '1.1', repo: repoReal, rama: 'wt/a', tanda: null, aprobador: 'persona', fuente: 'maquina' })}\n`);
  assert.deepEqual(delPlan(lineas()), ['Aprobó el plan: una persona · esta máquina pide una persona', arreglo]);
  // sólo la historia: como siempre
  fs.unlinkSync(path.join(carpeta, 'esta.json'));
  assert.deepEqual(delPlan(lineas()), ['Aprobó el plan: una persona · esta máquina pide una persona']);
});

test('PrLine_ArregloSinHistoria_QuienAproboSuPlanSaleUnaVez_YSiFaltaLoDice', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil(), respuesta: 'Funcionalidad nueva' }).ok, true);
  const lineas = () => WMC.prLine({ repo: dir, casa }).lines;
  const delPlan = () => lineas().filter((l) => /Aprobó el plan|^Aprobación del plan|^Aprobar el plan/.test(l));
  const nombraLaPersona = () => lineas().some((l) => /^Controles que este modo no tiene: .*lo aprueba una persona/.test(l));
  // nadie aprobó un plan: se dice que falta, y no que no se midió
  const falta = 'Aprobar el plan: falta, nadie aprobó un plan para este arreglo';
  assert.deepEqual(delPlan(), [falta]);
  assert.equal(nombraLaPersona(), true);
  const estado = stateDir(casa);
  const carpeta = path.join(estado, 'storyless-plan');
  fs.mkdirSync(carpeta, { recursive: true });
  fs.mkdirSync(path.join(dir, '.advisors'), { recursive: true });
  const plan = path.join(dir, '.advisors', 'plan.md');
  fs.writeFileSync(plan, 'el plan\n');
  const aprobar = (extra = {}) => fs.writeFileSync(path.join(carpeta, 'esta.json'), JSON.stringify({ repo: dir, rama: 'wt/a', en: '2026-12-28T11:00:00Z', plan: '.advisors/plan.md',
    planSha: crypto.createHash('sha256').update('el plan\n').digest('hex'), planArchivos: [], ...extra }));
  aprobar();
  // aprobado por una persona: una vez, y «lo aprueba una persona» ya no se nombra como un control que falte
  assert.equal(delPlan().length, 1, delPlan().join('\n'));
  assert.match(delPlan()[0], /^Arreglo sin historia en esta rama — Aprobó el plan: una persona(;|$)/);
  assert.equal(nombraLaPersona(), false, lineas().join('\n'));
  // con el registro de la máquina, sin una aprobación con historia, tampoco se suma un «no medido»
  fs.writeFileSync(path.join(estado, 'gates.log'), '');
  assert.equal(delPlan().length, 1, delPlan().join('\n'));
  // el plan cambió después, o no se puede leer: no lo aprobó una persona así, y el control se sigue nombrando
  fs.writeFileSync(plan, 'otro plan\n');
  assert.match(delPlan()[0], /el plan cambió después: así no lo aprobó nadie/);
  assert.equal(nombraLaPersona(), true);
  aprobar({ plan: null });
  assert.equal(nombraLaPersona(), true);
  fs.writeFileSync(path.join(carpeta, 'esta.json'), '{');
  assert.match(delPlan()[0], /no se pudo leer quién/);
  assert.equal(nombraLaPersona(), true);
});

test('PrLine_UnaConstanciaQueNoSeLee_SeDice', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const r = elegir({ casa, dir, tree: perfil(), respuesta: 'Mejora' });
  assert.equal(r.ok, true, r.motivo);
  const dice = () => WMC.prLine({ repo: dir, casa }).lines.filter((l) => l.startsWith('No pude leer la constancia'));
  assert.deepEqual(dice(), [], 'sin la carpeta no hubo ninguna');
  const historias = path.join(path.dirname(r.archivo), 'historias');
  fs.mkdirSync(historias);
  fs.writeFileSync(path.join(historias, 'abc.json'), '{ rota');
  fs.writeFileSync(path.join(historias, 'nota.txt'), 'x');
  assert.deepEqual(dice(), ['No pude leer la constancia abc.json: si hubo una historia con este modo, lo de arriba no la cuenta']);
  fs.rmSync(historias, { recursive: true });
  fs.writeFileSync(historias, 'no es una carpeta');
  assert.match(dice().join(), /^No pude leer la constancia historias\/:/);
});

test('PrLine_HistoriaYArreglo_ElPlanDelArregloNoCallaElControlDeLaHistoria', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  assert.equal(elegir({ casa, dir, tree: perfil(), historia: '1.1', respuesta: 'Funcionalidad nueva' }).ok, true);
  const carpeta = path.join(stateDir(casa), 'storyless-plan');
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.md'), 'el plan\n');
  fs.writeFileSync(path.join(carpeta, 'esta.json'), JSON.stringify({ repo: dir, rama: 'wt/a', en: '2026-12-28T11:00:00Z', plan: 'plan.md', planSha: crypto.createHash('sha256').update('el plan\n').digest('hex'), planArchivos: [] }));
  const lineas = WMC.prLine({ repo: dir, casa }).lines;
  assert.ok(lineas.some((l) => /^Arreglo sin historia en esta rama — Aprobó el plan: una persona/.test(l)), lineas.join('\n'));
  assert.ok(lineas.some((l) => /^Controles que este modo no tiene: .*lo aprueba una persona/.test(l)), lineas.join('\n'));
  assert.ok(!lineas.some((l) => l.startsWith('Aprobar el plan: falta')), 'eso es de un arreglo');
});

// --- dónde se ofrece cada modo: en una computadora, en la nube o en los dos -------------------------------------------

/** Lo que da `fn` en una computadora (`local`) o en la nube (`cloud`); después queda todo como estaba. */
function en(lugar, fn) {
  const antes = [WM.PLATFORM, process.env.CLAUDE_CODE_REMOTE];
  const poner = (v) => { if (v == null) delete process.env.CLAUDE_CODE_REMOTE; else process.env.CLAUDE_CODE_REMOTE = v; };
  WM.PLATFORM = lugar === 'cloud' ? 'linux' : 'darwin';
  poner(lugar === 'cloud' ? 'true' : null);
  try { return fn(); } finally { WM.PLATFORM = antes[0]; poner(antes[1]); }
}
const LUGARES = ['local', 'cloud'];
/** El perfil con estos modos de fábrica marcados: `{ <id>: [<lado>…] }`. */
const marcado = (marcas, mas = {}) => perfil({ ...Object.fromEntries(Object.entries(marcas).map(([id, offered_in]) => [id, { ...fabrica(id), offered_in }])), ...mas });
const ofrece = (c) => c.questions[0].options.map((o) => o.label);
const UNO_POR_LADO = { 'small-change': ['cloud'], urgent: ['local'] };
const SOLO_EL_PREDETERMINADO = { improvement: ['cloud'], 'small-change': ['cloud'], urgent: ['cloud'] };   // en una computadora
const VALEN = { local: ['Funcionalidad nueva', 'Mejora', 'Urgencia'], cloud: ['Funcionalidad nueva', 'Mejora', 'Cambio chico'] };
const URGENCIA_EN_LA_NUBE = '«Urgencia» no se ofrece en la nube: tu organización lo marcó sólo para una computadora. Valen «Funcionalidad nueva», «Mejora» y «Cambio chico».';
const CHICO_EN_LA_MAC = '«Cambio chico» no se ofrece en una computadora: tu organización lo marcó sólo para la nube. Valen «Funcionalidad nueva», «Mejora» y «Urgencia».';
const diceEntero = (motivo, frase) => assert.ok(`${motivo}.`.includes(frase), motivo);

// 🔴 Falla con: un camino que arma su lista sin el filtro y ofrece un modo que ahí no va.
test('DondeSeOfrece_ElCuadroChooseYLaTerminal_MuestranLosDeEseLado', () => {
  const tree = marcado(UNO_POR_LADO);
  const firma = require(path.join(ROOT, 'scripts', 'lib', 'harness' + '-sign.js'));
  for (const lugar of LUGARES) en(lugar, () => {
    const casa = tmp('wmc-casa-');
    const c = WMC.askFor(base({ casa, tree, sesion: 'ses-1', cambio: 'wt/a' }));
    assert.deepEqual(ofrece(c), VALEN[lugar], lugar);
    assert.deepEqual(ofrece(choose({ casa, repo: repo(), tree, sesion: 'ses-1', ahora: AHORA }).cuadro).sort(), [...VALEN[lugar]].sort(), lugar);
    let pregunta = '';
    firma.workMode({ casa, session: 'ses-1', seal: c.sello, tree, tty: { windows: false, hay: () => true, preguntar: (q) => { pregunta = q; return ''; } }, origen: () => ({ ok: true }), ahora: AHORA, signer: 'el-dev' });
    assert.deepEqual([...pregunta.matchAll(/^ {2}\d+\. ([^(—]+?) (?:\(|—)/gm)].map((m) => m[1]), VALEN[lugar], `la terminal de Codex, ${lugar}`);
  });
  // sin la marca, los mismos en los dos lados y con el mismo sello
  const [aca, alla] = LUGARES.map((lugar) => en(lugar, () => WMC.askFor(base({ casa: tmp('wmc-casa-'), tree: perfil(), sesion: 'ses-1', cambio: 'wt/a' }))));
  assert.deepEqual(aca, alla);
  assert.equal(ofrece(aca).length, 4);
});

// 🔴 Falla con: un modo forzado que entra, que se cambia callado por otro, o que se niega sin decir por qué ni cuáles valen.
test('DondeSeOfrece_ForzarUnoQueNoVaAhi_SeNiegaConElMismoTexto', () => {
  const tree = marcado(UNO_POR_LADO);
  const nuevo = () => ({ casa: tmp('wmc-casa-'), dir: repo() });
  for (const [lugar, id, nombre, frase] of [['cloud', 'urgent', 'Urgencia', URGENCIA_EN_LA_NUBE], ['local', 'small-change', 'Cambio chico', CHICO_EN_LA_MAC]]) en(lugar, () => {
    // escrito en «Other», al entrar y en `choose`
    const a = nuevo();
    const r = elegir({ ...a, tree, respuesta: nombre.toUpperCase() });
    assert.deepEqual([r.ok, r.sinClick, archivos(a.dir).length], [false, true, 0], lugar);
    diceEntero(r.motivo, frase);
    const b = nuevo();
    const o = { casa: b.casa, repo: b.dir, tree, sesion: 'ses-1', ahora: AHORA };
    clickear(b.casa, 'ses-1', choose(o).cuadro.pregunta, nombre);
    const c = choose(o);
    assert.deepEqual([c.ok, Boolean(c.cuadro), archivos(b.dir).length], [false, true, 0], lugar);
    diceEntero(c.motivo, frase);
    // propuesto por la coordinadora, con la persona y sin ella
    const d = { casa: tmp('wmc-casa-'), dir: tmp('wmc-dir-') };
    const p = WMC.proposeModes({ casa: d.casa, tree, sesion: 'coord-1', tasks: [{ task: 'x', mode: id, why: 'y' }], ahora: AHORA, live: true });
    assert.deepEqual([p.ok, p.cuadros], [false, undefined]);
    diceEntero(p.motivo, frase);
    irse(d.casa);
    const q = WMC.openProposal({ live: true, ahora: AHORA, casa: d.casa, tree, cwd: d.dir, coordinadora: 'coord-1', mode: id, why: 'x' });
    assert.deepEqual([q.ok, q.pendiente], [false, undefined]);
    diceEntero(q.motivo, frase);
    // escrito en «Other» del cuadro de la coordinadora: la sesión no se abre con él
    const e = { casa: tmp('wmc-casa-'), dir: tmp('wmc-dir-') };
    const t = propuestaContestada({ casa: e.casa, tree, respuestas: [nombre] });
    const ab = WMC.openChoice({ casa: e.casa, tree, tarea: t.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: e.dir, ahora: hace(3), live: true });
    assert.deepEqual([ab.ok, ab.pendiente], [false, undefined]);
    diceEntero(ab.motivo, frase);
  });
  // cuando el cuadro ofrece sólo algunos (un cambio que pide revisores), dice que valen ésos
  en('cloud', () => {
    const f = nuevo();
    const o = base({ casa: f.casa, repo: f.dir, tree, sesion: 'ses-1', cambio: 'wt/a', modos: ['new-feature', 'improvement'] });
    clickear(f.casa, 'ses-1', WMC.askFor(o).pregunta, 'Urgencia');
    diceEntero(WMC.record(o).motivo, 'sólo para una computadora. Valen «Funcionalidad nueva» y «Mejora».');
  });
  // y donde queda sólo el predeterminado, que vale ése
  en('local', () => {
    const casa = tmp('wmc-casa-');
    const t = propuestaContestada({ casa, tree: perfil(), respuestas: ['Urgencia'] });
    const r = WMC.openChoice({ casa, tree: marcado(SOLO_EL_PREDETERMINADO), tarea: t.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: tmp('wmc-dir-'), ahora: hace(3), live: true });
    assert.equal(r.ok, false);
    diceEntero(r.motivo, 'sólo para la nube. Vale sólo «Funcionalidad nueva».');
    const p = WMC.proposeModes({ casa, tree: marcado(SOLO_EL_PREDETERMINADO), sesion: 'coord-1', tasks: [{ task: 'x', mode: 'urgent', why: 'y' }], ahora: AHORA, live: true });
    diceEntero(p.motivo, 'sólo para la nube. Vale sólo «Funcionalidad nueva».');
    irse(casa);
    const q = WMC.openProposal({ live: true, ahora: AHORA, casa, tree: marcado(SOLO_EL_PREDETERMINADO), cwd: tmp('wmc-dir-'), coordinadora: 'coord-1', mode: 'urgent', why: 'x' });
    diceEntero(q.motivo, 'sólo para la nube. Vale sólo «Funcionalidad nueva».');
  });
});

// 🔴 Falla con: un modo que se ofrece acá y se niega porque otro, del otro lado, tiene su id o su nombre.
test('DondeSeOfrece_UnoQueSiVa_NoSeConfundeConElDelOtroLado', () => {
  const nube = (m) => ({ ...m, offered_in: ['cloud'] });
  const casos = [
    ['el id de uno es el nombre del otro', perfil({ mejora: modoNuevo('mejora', 'Retoque'), 'mejora-nube': nube(modoNuevo('mejora-nube', 'mejora')), improvement: { ...fabrica('improvement'), name: 'Otra cosa' } }), 'mejora', 'Retoque'],
    ['el nombre de uno es el id del otro', perfil({ retoque: modoNuevo('retoque', 'hotfix'), hotfix: nube(modoNuevo('hotfix', 'Arreglo nocturno')) }), 'retoque', 'hotfix'],
    // sin un predeterminado que valga rige el de fábrica, con el mismo id y el mismo nombre que el de la organización
    ['el predeterminado de repuesto', perfil({ 'new-feature': nube({ ...fabrica('new-feature'), default: false }) }), 'new-feature', 'Funcionalidad nueva'],
  ];
  for (const [caso, tree, id, nombre] of casos) en('local', () => {
    const casa = tmp('wmc-casa-');
    const p = WMC.proposeModes({ casa, tree, sesion: 'coord-1', tasks: [{ task: 'x', mode: id, why: 'y' }], ahora: hace(5), live: true });
    assert.equal(p.ok, true, `${caso}: ${p.motivo}`);
    assert.equal(ofrece(p.cuadros[0])[0], nombre, caso);
    clickear(casa, 'coord-1', p.cuadros[0].questions[0].question, nombre, { ahora: hace(4) });
    const a = WMC.openChoice({ casa, tree, tarea: p.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: tmp('wmc-dir-'), ahora: hace(3), live: true });
    assert.equal(a.ok, true, `${caso}: ${a.motivo}`);
    irse(casa);
    const q = WMC.openProposal({ live: true, ahora: AHORA, casa, tree, cwd: tmp('wmc-dir-'), coordinadora: 'coord-1', mode: id, why: 'x' });
    assert.equal(q.ok, true, `${caso}: ${q.motivo}`);
  });
  // el de repuesto cuenta: con él y uno más hay qué elegir, aunque el de la organización vaya sólo en la nube
  const archivado = (id) => ({ ...fabrica(id), archived: true });
  const dos = perfil({ 'new-feature': nube({ ...fabrica('new-feature'), default: false }), improvement: archivado('improvement'), 'small-change': archivado('small-change') });
  assert.deepEqual(en('local', () => WMC.modosActivos(dos)).map((m) => [m.id, m.source]), [['new-feature', 'factory'], ['urgent', 'factory']]);
});

// 🔴 Falla con: una tarea con prioridad que traba la fila: no se puede abrir, y nada dice cómo sacarla.
test('DondeSeOfrece_TareaConPrioridadQueYaNoVa_DiceComoSacarlaDeLaFila', () => {
  en('local', () => {
    const casa = tmp('wmc-casa-');
    const t = propuestaContestada({ casa, tree: perfil(), respuestas: ['Urgencia'] }).tareas[0];
    const abrir = () => WMC.openChoice({ casa, tree: marcado({ urgent: ['cloud'] }), tarea: t.id, coordinadora: 'coord-1', name: 'S', cwd: tmp('wmc-dir-'), ahora: hace(3), live: true });
    assert.doesNotMatch(abrir().motivo, /drop-mode-task/, 'sin ficha no hay nada que sacar');
    require(path.join(ROOT, 'scripts', 'lib', 'work-priority.js')).writeTask(casa, { id: t.id, encargo: 'encargo 0', modo: 'urgent', nombre: 'Urgencia', prioridad: true, desde: new Date(hace(4)).toISOString(), coordinadora: 'coord-1' });
    const r = abrir();
    assert.equal(r.ok, false);
    assert.match(r.motivo, new RegExp(`^«Urgencia» no se ofrece en una computadora: .*Para sacarla de la fila: coordination\\.js drop-mode-task ${t.id} --why "…"$`));
  });
});

// 🔴 Falla con: un cambio que pide revisores y ofrece un modo que los trae pero ahí no va.
test('DondeSeOfrece_ChooseConUnCambioQuePideRevisores_SoloLosDeEseLado', () => {
  const tree = marcado({ improvement: ['cloud'] });
  // sin poder medir qué toca el cambio (acá, unas señales que no se leen), `choose` ofrece sólo los modos con revisores
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = 1;\n');
  const opciones = (lugar) => en(lugar, () => ofrece(choose({ casa: tmp('wmc-casa-'), repo: dir, tree, sesion: 'ses-1', ahora: AHORA, senales: 7 }).cuadro));
  assert.deepEqual(opciones('cloud').sort(), ['Funcionalidad nueva', 'Mejora']);
  assert.deepEqual(opciones('local'), ['Funcionalidad nueva']);
});

// 🔴 Falla con: la marca mirada después de elegir: el trabajo empezado perdería su modo o su lugar en la fila.
test('DondeSeOfrece_LoYaEmpezado_SigueConSuModoYSuPrioridad', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  const fichas = () => { const d = path.join(stateDir(casa), 'work-mode-choices', 'vigentes'); return fs.readdirSync(d).map((f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'))); };
  en('local', () => {
    assert.equal(elegir({ casa, dir, tree: perfil(), respuesta: 'Urgencia', ahora: hace(20) }).ok, true);
    const tree = marcado({ urgent: ['cloud'] });
    const sigue = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1' }));
    assert.equal(sigue.ok, true, sigue.motivo);
    assert.deepEqual([sigue.registro.nombre, sigue.registro.copia.offered_in], ['Urgencia', undefined], 'con la copia de su día');
    assert.deepEqual(fichas().map((f) => [f.modo, f.prioridad]), [['urgent', true]]);
    assert.equal(WMC.read({ repo: dir, casa }).vigente.modo, 'urgent');
    // un trabajo nuevo ya no lo ve
    const otra = WMC.atEntry(base({ casa, repo: dir, tree, sesion: 'ses-1', cambio: 'wt/otra' }));
    assert.deepEqual(ofrece(otra.cuadro).includes('Urgencia'), false);
  });
});

// 🔴 Falla con: una elección que esperaba y entra igual en un lado donde ya no va, o que se descarta sin decir por qué; o, en la
// nube, el modo que la persona ya eligió en la página y se vuelve a preguntar.
test('DondeSeOfrece_ElegidoSinEmpezar_EnUnaComputadoraPregunta_EnLaNubeVale', () => {
  const casa = tmp('wmc-casa-');
  const dir = repo();
  en('local', () => {
    const t = propuestaContestada({ casa, tree: perfil(), respuestas: ['Cambio chico'] });
    assert.equal(WMC.openChoice({ casa, tree: perfil(), tarea: t.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: dir, ahora: hace(3), live: true }).ok, true);
    const r = WMC.atEntry(base({ casa, repo: dir, tree: marcado({ 'small-change': ['cloud'] }), sesion: 'nueva' }));
    assert.deepEqual([r.ok, archivos(dir).length], [false, 0]);
    diceEntero(r.motivo, CHICO_EN_LA_MAC);
    assert.ok(!ofrece(r.cuadro).includes('Cambio chico'));
    // si ahí quedó sólo el predeterminado no hay qué preguntar: corre ése, y dice qué descartó
    const b = { casa: tmp('wmc-casa-'), dir: repo() };
    const u = propuestaContestada({ casa: b.casa, tree: perfil(), respuestas: ['Cambio chico'] });
    assert.equal(WMC.openChoice({ casa: b.casa, tree: perfil(), tarea: u.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: b.dir, ahora: hace(3), live: true }).ok, true);
    const s = WMC.atEntry(base({ casa: b.casa, repo: b.dir, tree: marcado(SOLO_EL_PREDETERMINADO), sesion: 'nueva' }));
    assert.deepEqual([s.ok, s.registro && s.registro.modo], [true, 'new-feature'], s.motivo);
    assert.match(String(s.aviso), /^«Cambio chico» no se ofrece en una computadora: /);
  });
  // el programa de la nube deja un solo modo activo, el elegido, que es el predeterminado de esa copia
  const nube = repo();
  const copia = perfil(Object.fromEntries(WM.FACTORY_MODES.map((m) => [m.id, { ...fabrica(m.id), archived: m.id !== 'urgent', default: m.id === 'urgent', ...(m.id === 'urgent' ? { offered_in: ['local'] } : {}) }])));
  const r = en('cloud', () => WMC.atEntry(base({ casa: tmp('wmc-casa-'), repo: nube, tree: copia, sesion: 'ses-nube' })));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.registro.nombre, 'Urgencia');
  // y vale porque ahí se ofrece, aunque su marca diga sólo una computadora
  assert.match(en('cloud', () => WMC.askFor(base({ casa: tmp('wmc-casa-'), tree: copia, sesion: 'ses-nube', cambio: 'wt/a' }))).motivo, /que se ofrezcan acá \(1\)/);
});

// 🔴 Falla con: el predeterminado que desaparece de un lado, o un lado que se queda sin modo.
test('DondeSeOfrece_ElPredeterminado_EnLosDos_AunqueQuedeSolo', () => {
  for (const marca of LUGARES) {
    const tree = marcado({ 'new-feature': [marca] });
    for (const lugar of LUGARES) assert.equal(ofrece(en(lugar, () => WMC.askFor(base({ casa: tmp('wmc-casa-'), tree, sesion: 'ses-1', cambio: 'wt/a' }))))[0], 'Funcionalidad nueva', `${marca} ${lugar}`);
  }
  const solo = marcado(SOLO_EL_PREDETERMINADO);
  en('local', () => {
    const c = WMC.askFor(base({ casa: tmp('wmc-casa-'), tree: solo, sesion: 'ses-1', cambio: 'wt/a' }));
    assert.equal(c.questions, undefined);
    assert.match(c.motivo, /hay menos de dos modos activos que se ofrezcan acá \(1\)/);
    const dir = repo();
    const r = WMC.atEntry(base({ casa: tmp('wmc-casa-'), repo: dir, tree: solo, sesion: 'ses-1' }));
    assert.deepEqual([r.ok, r.registro.modo, r.registro.sin_persona_por], [true, 'new-feature', 'only-mode'], r.motivo);
    // con la persona ausente, un arreglo abre también con ése, el de más controles
    const n = deNoche();
    const d = abrirDelegado({ ...n, repo: n.dir, tree: solo });
    assert.deepEqual([d.ok, d.registro && d.registro.modo], [true, 'new-feature'], d.motivo);
  });
  assert.equal(ofrece(en('cloud', () => WMC.askFor(base({ casa: tmp('wmc-casa-'), tree: solo, sesion: 'ses-1', cambio: 'wt/a' })))).length, 4);
});

// 🔴 Falla con: un sugerido que ahí no se puede elegir.
test('DondeSeOfrece_ElSugerido_SaleDeLosDeEseLado', () => {
  const tree = marcado({ 'small-change': ['cloud'] });
  const dir = repo();
  const primero = (lugar) => en(lugar, () => ofrece(WMC.askFor(base({ casa: tmp('wmc-casa-'), repo: dir, tree, sesion: 'ses-1', cambio: 'wt/a', sugerir: true, change: { files: ['README.md'] } })))[0]);
  assert.equal(primero('cloud'), 'Cambio chico');
  assert.equal(primero('local'), 'Mejora', 'el que sigue con menos pasos; el de prioridad no se sugiere');
});

// 🔴 Falla con: la delegación que abre con un modo que ahí no se ofrece, o que se niega teniendo otro que sirve.
test('DondeSeOfrece_DuenoAusenteSinCambioChico_NoAbreYLoDice', () => {
  en('local', () => {
    const n = deNoche();
    const r = abrirDelegado({ ...n, repo: n.dir, tree: marcado({ 'small-change': ['cloud'] }) });
    assert.deepEqual([r.ok, r.negado, archivos(n.dir).length], [false, true, 0]);
    assert.match(r.motivo, /^no hay un modo activo sin historia y sin prioridad que se ofrezca acá: sin una persona no se abre$/);
    // otro modo sin historia ni prioridad sirve igual
    const m = deNoche();
    const otro = abrirDelegado({ ...m, repo: m.dir, tree: marcado({ 'small-change': ['cloud'] }, { retoque: { ...fabrica('small-change'), id: 'retoque', name: 'Retoque' } }) });
    assert.deepEqual([otro.ok, otro.registro && otro.registro.modo], [true, 'retoque'], otro.motivo);
  });
});

// 🔴 Falla con: la marca metida en lo que miran el portón o el cambio de modo: dos registros iguales decidirían distinto.
test('DondeSeOfrece_ConLaMarcaYSinElla_ElPortonDecideLoMismo', () => {
  const WMG = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js'));
  for (const [i, m] of WM.FACTORY_MODES.entries()) en(LUGARES[i % 2], () => {
    const o = { casa: tmp('wmc-casa-'), dir: repo(), tree: marcado({ [m.id]: [LUGARES[i % 2]] }), respuesta: m.name };
    const r = elegir(o);
    assert.equal(r.ok, true, r.motivo);
    assert.deepEqual(r.registro.copia.offered_in, [LUGARES[i % 2]]);
    // el mismo registro con la marca y sin ella, en el mismo repo
    const f = path.join(o.dir, '.tycon', 'work-mode-choices', archivos(o.dir)[0]);
    const [con, sin] = [r.registro, deOtraVersion(r.registro, (c) => { delete c.offered_in; })].map((reg) => {
      const v = WMG.verificarRegistro({ texto: JSON.stringify(reg), log: (x) => assert.fail(`${x.name}: ${x.rutas}`) });
      assert.equal(v.ok, true, v.motivo);
      fs.writeFileSync(f, `${JSON.stringify(reg)}\n`);
      assert.deepEqual(WMC.read({ repo: o.dir, casa: o.casa }).rechazados, []);
      return { reg: v.registro, renglones: WMC.prLine({ repo: o.dir, casa: o.casa }).lines };
    });
    assert.equal(WMG.noTuvo(con.reg), WMG.noTuvo(sin.reg), m.id);
    for (const p of WMG.PERDONES) for (const regla of p.reglas) assert.equal(WMG.perdona(regla, [con.reg]), WMG.perdona(regla, [sin.reg]), `${m.id}: ${regla}`);
    assert.deepEqual(con.renglones, sin.renglones, m.id);
    assert.deepEqual([WMC.sube(con.reg.copia, sin.reg.copia), WMC.sube(sin.reg.copia, con.reg.copia)], [true, true], m.id);
  });
});
