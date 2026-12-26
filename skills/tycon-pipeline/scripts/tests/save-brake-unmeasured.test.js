'use strict';
/**
 * save-brake-unmeasured.test.js — la familia «sin medir no guarda» del freno de guardar, en su propia suite:
 * save-brake.test.js es una suite bajada y su lista de casos queda fija (slow-suites-goal.test.js). Mismo laboratorio
 * que ella, con los ayudantes que usan estos casos.
 *
 * De save-brake.test.js: el freno de guardar: dentro de una corrida, antes de un commit, un push o un pedido, la sesión le
 * pregunta a la persona en la ventana de permiso; con el sí, guarda. En una pestaña que no pide permisos guarda sin
 * preguntar y lo dice. No hay firma ni constancia del ok: lo delicado lo cubre la firma de control.
 *
 * Laboratorio por prueba: una HOME vacía, un repo con su `origin` (un repo desnudo local) y la rama de la story
 * empujada con seguimiento, y el marcador de la corrida en el estado de esa HOME. El gancho (`on-pre-commit.js`) corre
 * como lo corre Claude Code, con el evento por la entrada.
 *
 * stable-data: las horas de la corrida son fijas; ninguna se compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
// Sin arnés instalado (la HOME vacía del agente nocturno) packs.default no se puede leer y, con paquetes instalados en
// el árbol, el freno de paquetes frena todo lo que esta suite lanza. La suite fija el valor del perfil del equipo, en
// este proceso y en todo lo que lanza (antes de SIN_SESION, que copia el entorno al cargar).
process.env.TYCON_PACKS_DEFAULT = 'all';
const HOOK = path.join(SCRIPTS, 'on-pre-commit.js');
const BRAKE_LIB = path.join(SCRIPTS, 'lib', 'save-brake.js');

const ANTES = '2026-10-29T10:00:00.000Z';
const RAMA = 'story/la-prueba';
const SID = 'ses-freno';

const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.com' };
function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
function escribir(d, r, c) {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
}

/** Un repo con `origin` (desnudo, local), `main` empujada y la rama de la story empujada con seguimiento. */
function repoConOrigin(t, nombre = 'repo') {
  const base = tmp(t, `freno-${nombre}-`);
  const origen = path.join(base, 'origen.git');
  const d = path.join(base, nombre);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'LEEME.md', 'hola\n');
  escribir(d, 'specs/story-9.99.md', '---\nstory_id: "9.99"\nstatus: in-progress\n---\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'remote', 'add', 'origin', origen);
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', '-b', RAMA);
  sh(d, 'push', '-q', '-u', 'origin', RAMA);
  return d;
}

/** La HOME vacía de la prueba, con la carpeta del estado. */
function home(t) {
  const h = tmp(t, 'freno-home-');
  fs.mkdirSync(path.join(h, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  return h;
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
const marcadorPath = (h, sid = SID) => path.join(estado(h), 'active', `${sid}.json`);

/** El marcador de una corrida de prueba sobre `repo`. */
function corrida(repo, extra = {}) {
  return {
    storyId: '9.99', startedAt: ANTES, sessionId: SID, repoPath: repo, storyPath: path.join(repo, 'specs', 'story-9.99.md'),
    stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'], stepsPending: ['run-tests'],
    lastTouch: new Date().toISOString(), ...extra,
  };
}
function abrir(h, marker, sid = SID) { fs.writeFileSync(marcadorPath(h, sid), JSON.stringify({ ...marker, sessionId: sid }, null, 2)); }
const SIN_SESION = Object.fromEntries(Object.keys(process.env).filter((k) => !/^(CLAUDE_CODE_SESSION_ID|TYCON_SESSION_ID|CODEX_SESSION_ID)$/.test(k)).map((k) => [k, process.env[k]]));
/** El gancho con el evento de Claude Code: `{ status, stderr, stdout }`. */
function gancho(h, command, { cwd, sid = SID, env = {}, transcript, preload, modo } = {}) {
  const ev = { session_id: sid, tool_name: 'Bash', tool_input: { command }, cwd, ...(transcript ? { transcript_path: transcript } : {}),
    ...(modo ? { permission_mode: modo } : {}) };
  const r = spawnSync(process.execPath, [...(preload ? ['--require', preload] : []), HOOK], {
    input: JSON.stringify(ev), cwd, encoding: 'utf8', env: { ...SIN_SESION, ...GIT_ENV, HOME: h, USERPROFILE: h, ...env }, timeout: 60000,
  });
  return { status: r.status, stderr: String(r.stderr || ''), stdout: String(r.stdout || '') };
}
const brake = () => require(BRAKE_LIB);

/** El carril de un camino rápido, firmado como lo deja `marker.js adhoc set`: la declaración con la hora de su firma y
 *  el renglón `adhoc-lane-signed` de esa hora en gates.log. Sin `firmado`, la declaración sola (no abre nada). */
function carril(h, { files = [], firmado = true, lastTouch, sid = SID, maxFiles = 5, bases, rutas, riesgoAlto } = {}) {
  const ahora = new Date().toISOString();
  fs.mkdirSync(path.join(estado(h), 'adhoc'), { recursive: true });
  fs.writeFileSync(path.join(estado(h), 'adhoc', `${sid}.json`), JSON.stringify({
    reason: 'el combo muestra el nombre completo', maxFiles, files, declaredAt: lastTouch || ahora, lastTouch: lastTouch || ahora,
    ...(firmado ? { firmadaEn: ahora } : {}), ...(bases ? { bases } : {}), ...(rutas ? { rutas } : {}), ...(riesgoAlto ? { riesgoAlto } : {}),
  }));
  if (firmado) fs.appendFileSync(path.join(estado(h), 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: sid, ts: ahora })}\n`);
}

const guardar = (d, h) => brake().decidir({ command: 'git commit -m x', cwd: d, sid: SID, home: h });

const SO_LIB = path.join(SCRIPTS, 'lib', 'save-ok.js');

const HASTA_EL_11 = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'];

/** La corrida con «Preparar el pull request» cerrado y la foto de ahora de sus repos; `extra` pisa lo que haga falta. */
function preparada(a, extra = {}) {
  const so = require(SO_LIB);
  const m = corrida(a, {
    stepsCompleted: HASTA_EL_11, stepsPending: [], checks: { tests: 'green' }, checksProvenance: { tests: 'test-gate' },
    iterations: { 1: { ts: ANTES } }, stepTimings: { reviewers: { startedAt: ANTES, completedAt: ANTES }, 'prepare-commit': { completedAt: ANTES } },
    adversarialSkip: { motivo: 'LOW', at: ANTES }, ...extra,
  });
  return 'prepareCommitHuellas' in extra ? m : { ...m, prepareCommitHuellas: so.huellas(so.reposDeLaCorrida({ marker: m })) };
}

/**
 * Un git que falla con 128 («no pude», no «no está») cuando sus argumentos contienen `patron`; para el resto, el de
 * verdad. Vale hasta el final de la prueba; uno nuevo reemplaza al anterior.
 */
function gitQueFalla(t, patron) {
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-falla-'));
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\ncase " $* " in *"${patron}"*) echo "fatal: falla de prueba" >&2; exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const antes = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${antes}`;
  t.after(() => { process.env.PATH = antes; fs.rmSync(dir, { recursive: true, force: true }); });
}

/** Reemplaza `nombre` de lib/adhoc-base.js mientras dura la prueba: cada freno lo pide al decidir, no al cargar. */
function conBaseCambiada(t, nombre, fn) {
  const base = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const orig = base[nombre];
  base[nombre] = fn(orig);
  t.after(() => { base[nombre] = orig; });
}

// 🔴 mutación: el carril con un repo que no se pudo ubicar sigue de largo (`if (false)` en vez de `if (sinUbicar.length)`)
test('SaveBrake_RepoSinUbicar_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  assert.ok(!(guardar(d, h) || {}).texto, 'con todo ubicado, guarda');
  conBaseCambiada(t, 'reposQueSeMiden', (orig) => (...a) => ({ ...orig(...a), fallas: ['repo de prueba sin ubicar'] }));
  const r = guardar(d, h);
  assert.match((r || {}).texto || '', /no pude medir este camino corto \(repo de prueba sin ubicar\)/, JSON.stringify(r));
});

// 🔴 mutación: el tope del carril que no se pudo contar sigue de largo (`if (false)` en vez de `if (c.fallas.length)`)
test('SaveBrake_TopeSinContar_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  conBaseCambiada(t, 'cuentaDelCarril', () => () => { throw new Error('cuenta rota de prueba'); });
  const r = guardar(d, h);
  assert.match((r || {}).texto || '', /no pude medir cuántos archivos cambió este camino corto \(cuenta rota de prueba\)/, JSON.stringify(r));
});

// 🔴 mutación: el carril con lista que no pudo medir qué cambió sigue de largo (`if (false)` en vez de `if (m.fallas…)`)
test('SaveBrake_ListaSinMedir_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  const p = path.join(estado(h), 'adhoc', `${SID}.json`);
  fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), allowedFiles: ['src/a.js'] }));
  conBaseCambiada(t, 'cuentaDelCarril', () => () => ({ archivos: [], avisos: [], fallas: [] }));
  conBaseCambiada(t, 'medirLoPropio', (orig) => (...a) => ({ ...orig(...a), fallas: ['lista rota de prueba'] }));
  const r = guardar(d, h);
  assert.match((r || {}).texto || '', /no pude medir qué cambió este camino corto \(lista rota de prueba\)/, JSON.stringify(r));
});

// 🔴 mutación: el carril sobre el tope que no sabe en qué rama guarda sigue de largo (`if (false)` en vez de
// `if (!destino && falla)`)
test('SaveBrake_RamaSinSaber_NoGuarda', { skip: process.platform === 'win32' }, (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  const p = path.join(estado(h), 'adhoc', `${SID}.json`);
  const a = { ...JSON.parse(fs.readFileSync(p, 'utf8')), allowedFiles: ['src/a.js'], sobreCupo: true };
  fs.writeFileSync(p, JSON.stringify(a));
  // la medida se toma antes de romper git: sólo la pregunta por la rama falla
  const base = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const medida = base.medirLoPropio(a, { repos: [d] });
  conBaseCambiada(t, 'medirLoPropio', () => () => medida);
  conBaseCambiada(t, 'cuentaDelCarril', () => () => ({ archivos: [], avisos: [], fallas: [] }));
  gitQueFalla(t, 'rev-parse --abbrev-ref HEAD');
  const r = guardar(d, h);
  assert.match((r || {}).texto || '', /no pude saber en qué rama guarda este camino corto/, JSON.stringify(r));
});

// 🔴 mutación: la pantalla que no se pudo medir deja guardar (`if (r.sinMedir) { return null;`)
test('SaveBrake_PantallaSinMedir_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  const pantalla = require(path.join(SCRIPTS, 'lib', 'adhoc-screen.js'));
  const orig = pantalla.revisar;
  pantalla.revisar = () => { throw new Error('pantalla rota de prueba'); };
  t.after(() => { pantalla.revisar = orig; });
  const r = guardar(d, h);
  assert.match((r || {}).texto || '', /no pude medir si este camino rápido toca una pantalla \(pantalla rota de prueba\)/, JSON.stringify(r));
});

/** El carril de la prueba, como lo lee el freno, con su medida tomada sobre `d`. */
function carrilYMedida(h, d) {
  const a = JSON.parse(fs.readFileSync(path.join(estado(h), 'adhoc', `${SID}.json`), 'utf8'));
  return { a, medida: require(path.join(SCRIPTS, 'lib', 'adhoc-base.js')).medirLoPropio(a, { repos: [d] }) };
}

// 🔴 mutación: el freno de los datos que no pudo medir sigue de largo (`if (false)` en vez de `if (r.fallas.length)`)
test('SaveBrake_DatosSinMedir_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  const { a } = carrilYMedida(h, d);
  const r = brake().frenoDeDatos(a, SID, h, [d], { medir: () => ({ hallazgos: [], avisos: [], fallas: ['datos rotos de prueba'] }) });
  assert.match((r || {}).texto || '', /no pude medir si este camino corto cambia de dónde sale un dato o quién lo ve \(datos rotos de prueba\)/, JSON.stringify(r));
});

// 🔴 mutación: el riesgo que no se pudo medir, sin marca ni ruta nueva, sigue de largo (`if (false)` en vez de
// `if (!marca && !nueva)`)
test('SaveBrake_RiesgoSinMedir_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  const { a, medida } = carrilYMedida(h, d);
  const r = brake().frenoDelRiesgo(a, SID, h, [], { medida: { ...medida, fallas: ['riesgo roto de prueba'] } });
  assert.match((r || {}).texto || '', /toca una ruta de riesgo alto \(riesgo roto de prueba\)/, JSON.stringify(r));
});

// 🔴 mutación: el error al medir el riesgo devuelve null (`return null && { texto… }` en el catch)
test('SaveBrake_RiesgoQueTiraError_NoGuarda', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, { maxFiles: 8 });
  const { a, medida } = carrilYMedida(h, d);
  conBaseCambiada(t, 'rutasDe', () => () => { throw new Error('rutas rotas de prueba'); });
  const r = brake().frenoDelRiesgo(a, SID, h, [], { medida });
  assert.match((r || {}).texto || '', /toca una ruta de riesgo alto \(rutas rotas de prueba\)/, JSON.stringify(r));
});

// 🔴 mutación: el gancho traga el error de medir el diff entero del cierre (`cierre = null`) y el commit pasa.
test('Cierre_SinPoderMedirElDiffEntero_NoGuarda', (t) => {
  const h = home(t);
  const a = repoConOrigin(t);
  abrir(h, preparada(a));
  // con las líneas de rastro de la ejecución (T-518): sin ellas, el commit de una corrida frena por eso
  const CT = require(path.join(SCRIPTS, 'lib', 'commit-trailers.js'));
  const rastro = CT.trailerOptions(CT.expectedFor({ repo: CT.gitTop(a), sessionId: SID, stateDir: estado(h), env: {} }).trailers);
  assert.strictEqual(gancho(h, `git commit -m x ${rastro}`, { cwd: a }).status, 0, 'con la medida sana, el commit de la corrida pasa');
  const p = path.join(tmp(t, 'cierre-roto-'), 'cierre-roto.js');
  fs.writeFileSync(p, `require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'batch-scope.js'))}).frenoDelCierre = () => { throw new Error('medida rota de prueba'); };\n`);
  const r = gancho(h, 'git commit -m x', { cwd: a, preload: p });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /no pude medir el diff entero \(medida rota de prueba\)/);
});

// 🔴 Falla con: el pedido que sale con el pase adversarial lanzado y sin resultado anotado: «Preparar» lo deja seguir
// para no trabar la sesión, y lo que lo espera es abrir el pedido (T-1297).
test('SaveBrake_PaseSinResultado_ElPedidoLoEspera @fix-T-1297', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  const pedido = () => brake().decidir({ command: 'gh pr create --title x --body y', cwd: d, sid: SID, home: h });
  const lanzado = { adversarialSkip: undefined, adversarial: { runId: 'wf_P', launchedAt: ANTES } };
  abrir(h, preparada(d, { ...lanzado, adversarialPasses: [] }));
  assert.match((pedido() || {}).texto || '', /el pase adversarial no tiene resultado \(sin-resultado, wf_P\): el pedido y el empuje lo esperan/);
  // con el resultado anotado después del lanzamiento, este freno no habla
  abrir(h, preparada(d, { ...lanzado, adversarialPasses: [{ ts: '2026-10-29T11:00:00.000Z', tipo: '5b', confirmados: 0 }] }));
  assert.doesNotMatch(JSON.stringify(pedido() || {}), /pase adversarial no tiene resultado/);
  // el pase que termina sin revisar todo después de «Preparar» (un resultado no medido) tampoco sale
  abrir(h, preparada(d, { ...lanzado, adversarialPasses: [{ ts: '2026-10-29T11:00:00.000Z', tipo: '5b', veredicto: 'no-medido' }] }));
  assert.match((pedido() || {}).texto || '', /el pase adversarial no tiene resultado \(pase-no-medido, wf_P\)/);
  // un registro que no se lee, tampoco
  abrir(h, preparada(d, { ...lanzado, adversarialPasses: 'x' }));
  assert.match((pedido() || {}).texto || '', /el pase adversarial no tiene resultado \(registro-ilegible/);
});

// 🔴 Falla con: el pedido que sale con hallazgos del pase anotados después del último cierre de «Preparar»: con todos
// diferidos el código no cambia y la foto sigue igual, y el freno de críticos abiertos o diferidos, que corre en
// «Preparar», nunca los vio (T-1327).
test('SaveBrake_PaseConHallazgosDespuesDePreparar_PidePrepararDeNuevo @fix-T-1327', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  const pedido = () => brake().decidir({ command: 'gh pr create --title x --body y', cwd: d, sid: SID, home: h });
  const PREPARADO = '2026-10-29T12:00:00.000Z';
  const con = (ts, pase, tiempos = { 'prepare-commit': { completedAt: PREPARADO } }) => preparada(d, {
    adversarialSkip: undefined, adversarial: { runId: 'wf_P', launchedAt: ANTES },
    adversarialPasses: [{ ts, tipo: '5b', confirmados: 2, pruebas: 0, propias: 0, diferidos: 2, motivo: 'a otra historia', ...pase }],
    stepTimings: { reviewers: { startedAt: ANTES, completedAt: ANTES }, ...tiempos },
  });
  // anotado después de «Preparar»: frena y pide prepararlo de nuevo
  abrir(h, con('2026-10-29T13:00:00.000Z'));
  assert.match((pedido() || {}).texto || '', /el pase adversarial anotó 2 hallazgo\(s\) confirmado\(s\), 2 diferido\(s\) después del último cierre de «Preparar el pull request»: el freno de críticos abiertos o diferidos no los vio\. Escribí sus hallazgos con pipeline\.js write-findings y volvé a prepararlo/);
  // preparado de nuevo, pero sin findings.json: el freno de críticos no tenía qué leer (revisión de Fable)
  abrir(h, con('2026-10-29T11:00:00.000Z'));
  assert.match((pedido() || {}).texto || '', /no encuentro el findings\.json de la corrida/);
  // con un findings.json de antes del resultado del pase, tampoco: los hallazgos del pase no están
  const carpeta = path.join(d, '.advisors', 'pipeline-runs', '9.99-20991231120000');
  fs.mkdirSync(carpeta, { recursive: true });
  const hallazgos = path.join(carpeta, 'findings.json');
  fs.writeFileSync(hallazgos, '[]');
  fs.utimesSync(hallazgos, new Date('2026-10-29T10:30:00.000Z'), new Date('2026-10-29T10:30:00.000Z'));
  assert.match((pedido() || {}).texto || '', /findings\.json es de antes de ese resultado/);
  // escrito después del resultado y preparado después: este freno no habla
  fs.writeFileSync(hallazgos, '[]');
  assert.doesNotMatch(JSON.stringify(pedido() || {}), /hallazgo\(s\) confirmado\(s\)/);
  // con dos carpetas de la historia, la que cuenta es la del marcador, como en «Preparar» (revisión de Fable): una más
  // nueva con un findings.json fresco no tapa el viejo de la corrida
  const vieja = path.join(d, '.advisors', 'pipeline-runs', '9.99-20991231110000');
  fs.mkdirSync(vieja, { recursive: true });
  fs.writeFileSync(path.join(vieja, 'findings.json'), '[]');
  fs.utimesSync(path.join(vieja, 'findings.json'), new Date('2026-10-29T10:30:00.000Z'), new Date('2026-10-29T10:30:00.000Z'));
  abrir(h, { ...con('2026-10-29T11:00:00.000Z'), runDir: vieja });
  assert.match((pedido() || {}).texto || '', /findings\.json es de antes de ese resultado/);
  // sin hallazgos confirmados, tampoco
  abrir(h, con('2026-10-29T13:00:00.000Z', { confirmados: 0, diferidos: 0 }));
  assert.doesNotMatch(JSON.stringify(pedido() || {}), /hallazgo\(s\) confirmado\(s\)/);
  // sin la hora del cierre de «Preparar», no se sabe qué vio: frena
  abrir(h, con('2026-10-29T11:00:00.000Z', {}, {}));
  assert.match((pedido() || {}).texto || '', /y no sé a qué hora se cerró «Preparar el pull request»/);
});

// 🔴 Falla con: un registro del camino rápido que es JSON pero no un carril (`[]`, `null`, un texto) contado como «no hay
// carril» (el freno guardaba callado), o un registro ausente contado como roto.
test('SaveBrake_CarrilQueNoEsObjeto_NoCuentaComoSinCarril @fix-T-1922', (t) => {
  const d = repoConOrigin(t);
  for (const crudo of ['[]', 'null', '"x"', '{ no es json']) {
    const h = home(t);
    fs.mkdirSync(path.join(estado(h), 'adhoc'), { recursive: true });
    fs.writeFileSync(path.join(estado(h), 'adhoc', `${SID}.json`), crudo);
    const c = guardar(d, h);
    assert.ok(c && c.aviso && !c.pregunta && !c.texto, `${crudo}: ${JSON.stringify(c)}`);
    assert.match(c.aviso, /no pude leer el registro del camino rápido de esta sesión \(no se lee como carril: /, crudo);
    const p = brake().decidir({ command: 'gh pr create --fill', cwd: d, sid: SID, home: h });
    assert.match((p || {}).pregunta || '', /no pude leer el registro del camino rápido/, crudo);
  }
  // gemelo: sin el archivo no hay carril, y nada que avisar
  assert.doesNotMatch(JSON.stringify(guardar(d, home(t)) || {}), /registro del camino rápido/);
});
