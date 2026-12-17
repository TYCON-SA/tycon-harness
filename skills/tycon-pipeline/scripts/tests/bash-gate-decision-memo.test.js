'use strict';
/**
 * bash-gate-decision-memo.test.js — lo que el freno de escrituras averigua mientras decide un comando se guarda sólo durante esa
 * decisión (T-1106).
 *
 * QUÉ CUIDA: un guion largo con muchos comandos de git hacía cientos de veces las mismas preguntas a git (924 llamadas,
 * 75 distintas, 15 s) y se pasaba del plazo del freno. Dentro de una decisión la respuesta no cambia: se pregunta una
 * vez. Entre dos decisiones el repo sí cambia: la segunda pregunta de nuevo, y fuera de una decisión no se guarda nada.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-decision-memo.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const memo = require(path.join(__dirname, '..', 'lib', 'bash-gate-decision-memo.js'));
const { conCarpetaPersonal } = require('./lib/fake-home.js');

test('FueraDeUnaDecision_PreguntaSiempre', () => {
  let n = 0;
  memo.recordado('x', 'k', () => ++n);
  memo.recordado('x', 'k', () => ++n);
  assert.strictEqual(n, 2);
});

test('DentroDeUnaDecision_UnaVezPorClave_YCadaDecisionEmpiezaVacia', () => {
  let n = 0;
  const v = memo.unaDecision(() => [memo.recordado('x', 'k', () => ++n), memo.recordado('x', 'k', () => ++n), memo.recordado('y', 'k', () => ++n)]);
  assert.deepStrictEqual(v, [1, 1, 2], 'la misma clave una vez; otro espacio, aparte');
  memo.unaDecision(() => memo.recordado('x', 'k', () => ++n));
  assert.strictEqual(n, 3, 'la decisión siguiente pregunta de nuevo');
});

test('DecisionAdentroDeOtra_UsaLaMisma_YUnErrorNoDejaMemoria', () => {
  let n = 0;
  memo.unaDecision(() => {
    memo.recordado('x', 'k', () => ++n);
    memo.unaDecision(() => memo.recordado('x', 'k', () => ++n));
  });
  assert.strictEqual(n, 1);
  assert.throws(() => memo.unaDecision(() => { memo.recordado('x', 'k', () => ++n); throw new Error('cae'); }));
  memo.recordado('x', 'k', () => ++n);
  assert.strictEqual(n, 3, 'después del error no quedó memoria');
});

// ── el freno ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function repo() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-')));
  const fecha = '2026-01-01T00:00:00Z';
  const env = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha };
  const git = (...a) => cp.execFileSync('git', ['-c', 'maintenance.auto=false', '-C', raiz, ...a], { stdio: 'ignore', env });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(raiz, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'uno');
  git('branch', 'otra');
  return { raiz, git };
}

function contarGit(fn) {
  const orig = cp.spawnSync;
  const llamadas = [];
  cp.spawnSync = function (cmd, args) { if (cmd === 'git') llamadas.push((args || []).join(' ')); return orig.apply(this, arguments); };
  try { fn(); } finally { cp.spawnSync = orig; }
  return llamadas;
}

test('Freno_GuionConMuchosGit_PreguntaLaRamaPrincipalUnaVez', (t) => {
  const r = repo();
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-casa-'));
  t.after(() => { for (const d of [r.raiz, casa]) fs.rmSync(d, { recursive: true, force: true }); });
  const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
  const command = Array.from({ length: 30 }, () => 'git switch -q otra && git switch -q main').join('\n');
  const juzgar = () => conCarpetaPersonal(casa, () => bash.handle({ tool_name: 'Bash', session_id: 'decision-memo', cwd: r.raiz, tool_input: { command } }, { stateDir: path.join(casa, 'estado') }));
  const principal = (ll) => ll.filter((a) => a.includes('refs/remotes/origin/main^{commit}')).length;
  const primera = contarGit(juzgar);
  assert.ok(principal(primera) >= 1, 'la decisión mira la rama principal');
  assert.ok(principal(primera) <= 2, `60 cambios de rama preguntan la rama principal una vez, no una por comando: ${principal(primera)}`);
  // otra decisión, con el repo cambiado: vuelve a preguntar
  r.git('commit', '-q', '--allow-empty', '-m', 'dos');
  const segunda = contarGit(juzgar);
  assert.ok(principal(segunda) >= 1, 'la decisión siguiente no usa lo que guardó la anterior');
});

// ── las preguntas a git de un comando que escribe (T-1154) ────────────────────────────────────────────────────────────

/** Un error como el de `execFileSync` cuando git contesta con un código distinto de 0, o cuando no contesta. */
const salioCon = (status) => Object.assign(new Error('git salió con error'), { status, signal: null });
const noContesto = () => Object.assign(new Error('plazo vencido'), { status: null, signal: 'SIGTERM', code: 'ETIMEDOUT' });

test('GitRecordado_FueraDeUnaDecision_PreguntaSiempre', () => {
  let n = 0;
  memo.gitRecordado(os.tmpdir(), ['remote', 'get-url', 'origin'], () => `u${++n}`);
  memo.gitRecordado(os.tmpdir(), ['remote', 'get-url', 'origin'], () => `u${++n}`);
  assert.strictEqual(n, 2);
});

test('GitRecordado_LaRespuestaYElErrorDeGitUnaVez_ElQueNoContestoSeVuelveAPreguntar', () => {
  const dir = os.tmpdir();
  let n = 0;
  memo.unaDecision(() => {
    const a = memo.gitRecordado(dir, ['rev-parse', '--show-toplevel'], () => { n++; return '/r\n'; });
    const b = memo.gitRecordado(dir, ['rev-parse', '--show-toplevel'], () => { n++; return '/otra\n'; });
    assert.deepStrictEqual([a, b, n], ['/r\n', '/r\n', 1], 'la misma pregunta, una vez');
    // «no hay origin»: git contestó con un error, que se recuerda y se vuelve a tirar igual
    const sinOrigin = salioCon(2);
    assert.throws(() => memo.gitRecordado(dir, ['remote', 'get-url', 'origin'], () => { n++; throw sinOrigin; }), (e) => e === sinOrigin);
    assert.throws(() => memo.gitRecordado(dir, ['remote', 'get-url', 'origin'], () => { n++; return 'no se pregunta'; }), (e) => e === sinOrigin);
    assert.strictEqual(n, 2, 'el error de git se recuerda');
    // un git que no contestó no es una respuesta: la próxima vez se pregunta
    assert.throws(() => memo.gitRecordado(dir, ['rev-parse', 'HEAD'], () => { n++; throw noContesto(); }), /plazo vencido/);
    assert.strictEqual(memo.gitRecordado(dir, ['rev-parse', 'HEAD'], () => { n++; return 'abc'; }), 'abc');
    assert.strictEqual(n, 4, 'el plazo vencido no queda recordado');
  });
});

test('GitRecordado_PorUnEnlaceEsLaMismaCarpetaSoloParaElRemoto_YOtraVarianteOtraPregunta', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-enlace-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const real = path.join(base, 'arnes');
  const enlace = path.join(base, 'skills');
  fs.mkdirSync(real);
  fs.symlinkSync(real, enlace, 'junction');
  let n = 0;
  memo.unaDecision(() => {
    const remoto = (dir, variante) => memo.gitRecordado(dir, ['remote', 'get-url', 'origin'], () => `u${++n}`, { variante, porCarpetaReal: true });
    assert.deepStrictEqual([remoto(real), remoto(enlace)], ['u1', 'u1'], 'el remoto por el enlace: la misma respuesta sin preguntar');
    assert.strictEqual(remoto(real, 'sin-gancho'), 'u2', 'con otras variables de entorno, se pregunta aparte');
    // lo que imprime una ruta puede salir escrito por el enlace: por el enlace es otra pregunta
    const raiz = (dir) => memo.gitRecordado(dir, ['rev-parse', '--show-toplevel'], () => `${dir}#${++n}`);
    assert.deepStrictEqual([raiz(real), raiz(enlace)], [`${real}#3`, `${enlace}#4`]);
  });
});

// lo que hace un freno instalado: un comando que escribe código, decidido por el guion del freno en su propio proceso,
// con el criterio de los repos del arnés de este mismo árbol y las skills instaladas como un enlace a él
test('Freno_ComandoQueEscribeCodigo_NingunaPreguntaAGitDosVeces', (t) => {
  const arbol = path.join(__dirname, '..', '..', '..', '..');
  const casa = require(path.join(arbol, 'scripts', 'lib', 'lab-home.js')).casaDePrueba('decision-memo-git');
  const r = repo();
  // la ruta larga (en Windows, sin los nombres cortos de una carpeta temporal), como las preguntas de abajo
  const raizDelLab = fs.realpathSync.native(r.raiz);
  const traza = path.join(casa.dir, 'git.jsonl');
  const espia = path.join(casa.dir, 'espia.js');
  t.after(() => { fs.rmSync(r.raiz, { recursive: true, force: true }); casa.limpiar(); });
  r.git('remote', 'add', 'origin', 'https://example.invalid/equipo/producto.git');
  fs.mkdirSync(path.join(casa.home, '.claude'), { recursive: true });
  fs.symlinkSync(fs.realpathSync(arbol), path.join(casa.home, '.claude', 'agent-skills'), 'junction');
  // el espía anota cada git que contestó, del proceso del freno y del hilo que decide. Uno que no contestó a tiempo no
  // es una respuesta: se vuelve a preguntar, y eso no es repetir
  fs.writeFileSync(espia, [
    "const cp = require('child_process'); const fs = require('fs');",
    "const note = (args) => fs.appendFileSync(process.env.SPY_GIT_LOG, JSON.stringify(args || []) + '\\n');",
    "const timedOut = (e) => !!e && (e.code === 'ETIMEDOUT' || !!e.signal);",
    "for (const fn of ['spawnSync', 'execFileSync']) { const orig = cp[fn];",
    "  cp[fn] = function (cmd, args) {",
    "    if (cmd !== 'git') return orig.apply(this, arguments);",
    "    let r; try { r = orig.apply(this, arguments); } catch (e) { if (!timedOut(e)) note(args); throw e; }",
    "    if (fn === 'execFileSync' || !timedOut(r.error || (r.signal ? r : null))) note(args);",
    "    return r; }; }",
  ].join('\n'));
  const evento = JSON.stringify({ tool_name: 'Bash', session_id: 'decision-memo-git', cwd: r.raiz, tool_input: { command: 'echo x > src/a.js' } });
  const corrida = cp.spawnSync(process.execPath, ['-r', espia, path.join(__dirname, '..', 'on-bash-write-gate.js')], {
    input: evento, cwd: r.raiz, encoding: 'utf8', windowsHide: true, timeout: 60000,
    env: { ...casa.env, TYCON_GUIDES_DIR: arbol, SPY_GIT_LOG: traza },
  });
  assert.strictEqual(corrida.status, 0, `el freno deja pasar: ${corrida.stderr}`);
  const preguntas = fs.readFileSync(traza, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    .filter((a) => a[0] === '-C').map((a) => { let d = a[1]; try { d = fs.realpathSync.native(d); } catch (_) { /* no existe */ } return [d, ...a.slice(2)].join(' '); });
  const raizDelArbol = fs.realpathSync.native(arbol);
  assert.ok(preguntas.includes(`${raizDelLab} remote get-url origin`) && preguntas.includes(`${raizDelArbol} remote get-url origin`),
    `el criterio de los repos del arnés preguntó por el repo y por el arnés: ${preguntas.join(' · ')}`);
  const repetidas = preguntas.filter((p, i) => preguntas.indexOf(p) !== i);
  assert.deepStrictEqual(repetidas, [], `ninguna pregunta a git dos veces en un comando: ${preguntas.join(' · ')}`);
});

// ── las lecturas repetidas del disco en un comando con varias lecturas (T-1213) ───────────────────────────────────────

/**
 * Cuántas veces `fn` lee con `fs.readFileSync` el archivo `archivo` desde lib/open-runs.js (la coordinadora también lee el
 * registro, con su propia memoria entre comandos: no cuenta acá).
 */
function contarLecturas(archivo, fn) {
  const orig = fs.readFileSync;
  let n = 0;
  fs.readFileSync = function (p) { if (path.resolve(String(p)) === archivo && /open-runs\.js/.test(String(new Error().stack))) n++; return orig.apply(this, arguments); };
  try { fn(); } finally { fs.readFileSync = orig; }
  return n;
}

// 🔴 Falla con: el registro del arnés (decenas de megas) leído entero en cada lectura del comando: las variantes con `;`
// y la de los comentarios lo leían 12 veces en un comando (1 s sin carga); o una ejecución perdida que deja de frenar
// porque se usó una lista de eventos de otra decisión.
test('Freno_VariasLecturas_ElRegistroDeEjecucionesSeLeeUnaVez_YLaPerdidaFrenaIgual (T-1213)', (t) => {
  const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-eventos-')));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const { stateDir } = require(path.join(__dirname, '..', 'lib', 'state-dir.js'));
  const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
  const estado = conCarpetaPersonal(casa, () => stateDir(casa));
  const registro = path.join(estado, 'gates.log');
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(registro, `${JSON.stringify({ ts: '2026-12-16T00:00:00Z', name: 'otro-control', status: 'ok' })}\n`);
  // tres lecturas del comando: la tal cual y dos con el `;` detrás de las cabeceras
  const command = 'echo a > /dev/null; if (true) then echo b; fi; while (false) do echo c; done';
  const juzgar = (sesion) => conCarpetaPersonal(casa, () => bash.handle({ tool_name: 'Bash', session_id: sesion, cwd: casa, tool_input: { command } }));
  const leidas = contarLecturas(registro, () => assert.ok(!(juzgar('memo-sana') || {}).block, 'una sesión sin ejecución pasa'));
  assert.strictEqual(leidas, 1, `el registro se lee una vez por decisión, no una por lectura del comando: ${leidas}`);
  // una apertura sin su marcador: frena, y en la decisión siguiente también (cada decisión lee el registro de nuevo)
  fs.appendFileSync(registro, `${JSON.stringify({ ts: '2026-12-16T00:01:00Z', name: 'run-open', sesion: 'memo-perdida', story: '1.1', runDir: path.join(casa, 'corrida') })}\n`);
  const r = juzgar('memo-perdida');
  assert.ok(r && r.block && /EJECUCIÓN PERDIDA|perdi/i.test(r.block), `la ejecución sin su marcador frena: ${r && r.block}`);
});

// 🔴 Falla con: una lista de eventos compartida entre dos lecturas (quien la cambia, se la cambia al otro), un registro
// que no se pudo leer guardado como respuesta, o la memoria usada fuera de una decisión.
test('LeerEventos_UnaVezPorDecision_ConSuPropiaLista_YLoQueFallaSeVuelveALeer (T-1213)', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-leer-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const or = require(path.join(__dirname, '..', 'lib', 'open-runs.js'));
  const archivo = path.join(dir, 'gates.log');
  fs.writeFileSync(archivo, `${JSON.stringify({ ts: 't1', name: 'run-open', sesion: 's1' })}\n`);
  assert.strictEqual(contarLecturas(archivo, () => { or.leerEventos(null, { archivo }); or.leerEventos(null, { archivo }); }), 2, 'fuera de una decisión, lee siempre');
  memo.unaDecision(() => {
    let b;
    const leidas = contarLecturas(archivo, () => {
      const a = or.leerEventos(null, { archivo });
      a.eventos.push({ sesion: 'intrusa' });
      b = or.leerEventos(null, { archivo });
    });
    assert.strictEqual(leidas, 1, 'dentro de una decisión, una vez');
    assert.deepStrictEqual(b.eventos.map((e) => e.sesion), ['s1'], 'cada uno recibe su propia lista');
  });
  // un registro que no se puede leer (una carpeta en su lugar) no queda guardado: aparece y se lee
  const otro = path.join(dir, 'otro.log');
  fs.mkdirSync(otro);
  memo.unaDecision(() => {
    assert.strictEqual(or.leerEventos(null, { archivo: otro }).ok, false);
    fs.rmdirSync(otro);
    fs.writeFileSync(otro, `${JSON.stringify({ ts: 't2', name: 'run-close', sesion: 's2' })}\n`);
    assert.deepStrictEqual(or.leerEventos(null, { archivo: otro }).eventos.map((e) => e.sesion), ['s2']);
  });
});

// 🔴 Falla con: la ruta real de cada redirección seguida parte por parte en el disco cada vez: un guion de pruebas que el
// comando corre por nombre trae miles de redirecciones a las mismas rutas (45 mil preguntas por 223 rutas, 18 s).
test('ConstanciasTocadas_LaRutaRealDeCadaRutaUnaVez (T-1213)', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-reales-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const arbol = require(path.join(__dirname, '..', 'lib', 'installed-tree.js'));
  const { constanciasTocadas } = require(path.join(__dirname, '..', 'lib', 'bash-gate-records.js'));
  const orig = arbol.realPath;
  let n = 0;
  // en Windows la ruta llega resuelta, con la unidad y barras invertidas (`D:\dev\null`)
  arbol.realPath = function (p) { if (/^(?:[A-Za-z]:)?[\\/]dev[\\/]null$/.test(String(p))) n++; return orig.apply(this, arguments); };
  let out;
  try {
    out = constanciasTocadas(Array.from({ length: 200 }, (_, i) => `echo ${i} > /dev/null`).join('\n'), dir, path.join(dir, 'estado'));
  } finally { arbol.realPath = orig; }
  assert.deepStrictEqual(out, [], 'no toca ninguna constancia');
  assert.ok(n >= 1 && n <= 2, `200 redirecciones a /dev/null preguntan su ruta real una vez: ${n}`);
});
