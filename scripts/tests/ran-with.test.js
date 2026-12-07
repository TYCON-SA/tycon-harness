'use strict';
/*
 * ran-with.test.js — «Corrió con» (T-565): con qué versión del arnés y qué configuración arrancó cada ejecución.
 *
 * Lo que no se puede perder:
 *   - la anotación dice la versión que CORRE (el manifiesto de la versión bajada, o el commit del clon), el perfil del
 *     equipo, la huella de la configuración local y los modos activos; sin estado ni archivo lo dice, nunca vacío;
 *   - nunca tira: un estado ilegible deja ese objeto «no_medido» con su motivo y el resto se anota igual;
 *   - `marker.js set` la anota al nacer la corrida, la conserva al retomarla y la vuelve a anotar con otra story;
 *   - la vista de Ejecuciones la muestra por lista blanca, con «no anotado» para las viejas, y marca lo que cambió desde
 *     contra la última ejecución de la misma máquina.
 *
 * Todo con un HOME temporal vacío: ni el estado ni la configuración de la máquina se leen ni se tocan.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RW = require(path.join(ROOT, 'scripts', 'lib', 'ran-with.js'));
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const ST = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js'));
const RUNS = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
const TEXTOS = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs-texts.js')).TEXTOS;
const MARKER = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `ran-with-${p}-`)));
// una ruta de máquina de mentira, armada acá: escrita literal, el freno de publicación la frena
const RUTA_ACME = ['', 'Users', 'acme', 'secreto'].join('/');
const escribir = (f, texto) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };

/** Un árbol bajado de mentira: el manifiesto y nada más (los modos salen los de fábrica). */
function arbolBajado(version = '2026.12.01.4', commit = 'abcdef0123456789abcdef0123456789abcdef01') {
  const t = tmp('arbol');
  escribir(path.join(t, '.tycon-release.json'), JSON.stringify({ version, commit, downloaded_at: '2026-12-01T10:00:00Z' }));
  return t;
}
/** El estado de instalación de la casa de prueba. */
function estado(home, extra = {}) {
  escribir(ST.paths(home).file, JSON.stringify({ schema: 1, mode: 'managed', channel: 'stable', source: 'public', tree: '/no/existe', sources: [],
    version: { number: '2026.12.01.4' }, team: { name: 'acme', commit: '1234567890abcdef1234567890abcdef12345678', repo: 'https://example.invalid/perfil' }, ...extra }));
}

// T1 AnotaLoQueCorre @T-565
// 🔴 Falla con: tomar la versión del estado en vez del manifiesto del árbol que corre, perder el perfil o la huella.
test('T1 AnotaLoQueCorre: versión bajada, perfil, huella de la configuración y modos', () => {
  const home = tmp('home');
  estado(home);
  escribir(TH.configFile(home), JSON.stringify({ rutas: { repos: RUTA_ACME } }));
  const r = RW.capture({ home, tree: arbolBajado('2026.12.03.7'), now: new Date('2026-12-06T12:00:00Z') });
  assert.strictEqual(r.at, '2026-12-06T12:00:00.000Z');
  assert.deepStrictEqual(r.harness, { estado: 'medido', version: '2026.12.03.7', commit: 'abcdef0', forma: 'bajada', modo: 'managed', canal: 'stable', origen: 'public' });
  assert.deepStrictEqual(r.team, { estado: 'medido', nombre: 'acme', commit: '1234567' });
  assert.strictEqual(r.config.estado, 'medido');
  assert.match(r.config.huella, /^[0-9a-f]{12}$/);
  assert.ok(!JSON.stringify(r).includes(RUTA_ACME), 'el contenido de la configuración no viaja');
  assert.ok(!JSON.stringify(r).includes('example.invalid'), 'la dirección del perfil no viaja');
  assert.strictEqual(r.modes.estado, 'medido');
  assert.deepStrictEqual(r.modes.activos, ['new-feature', 'improvement', 'small-change', 'urgent']);
  assert.strictEqual(r.modes.predeterminado, 'new-feature');
  // otra configuración, otra huella
  escribir(TH.configFile(home), '{"rutas":{"repos":"/otra"}}');
  assert.notStrictEqual(RW.capture({ home, tree: arbolBajado() }).config.huella, r.config.huella);
});

// T2 SinEstadoLoDice @T-565
// 🔴 Falla con: dejar un objeto vacío o tirar con la casa vacía.
test('T2 SinEstadoLoDice: casa vacía → sin perfil y sin configuración, nunca vacío', () => {
  const r = RW.capture({ home: tmp('vacia'), tree: arbolBajado() });
  assert.deepStrictEqual(r.team, { estado: 'sin_perfil' });
  assert.deepStrictEqual(r.config, { estado: 'sin_archivo' });
  assert.strictEqual(r.harness.estado, 'medido');
  assert.strictEqual(r.harness.modo, null);
});

// T3 EstadoIlegibleNoTira @T-565
// 🔴 Falla con: tirar con el estado roto, o tratarlo como «sin perfil».
test('T3 EstadoIlegibleNoTira: el perfil queda no medido con su motivo y el resto se anota', () => {
  const home = tmp('rota');
  escribir(ST.paths(home).file, '{ esto no es json');
  const r = RW.capture({ home, tree: arbolBajado() });
  assert.strictEqual(r.team.estado, 'no_medido');
  assert.match(r.team.motivo, /no se pudo leer/);
  assert.strictEqual(r.harness.estado, 'medido');
  assert.strictEqual(r.modes.estado, 'medido');
});

// T4 ClonSinNumeroAjeno @T-565
// 🔴 Falla con: anotarle a un clon el número de la versión instalada en otra carpeta, o en modo desarrollador.
test('T4 ClonSinNumeroAjeno: un clon anota su commit; el número sólo si es el árbol instalado y no es desarrollador', () => {
  const clon = tmp('clon');
  const g = (...a) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', clon, ...a], { stdio: 'ignore', windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_NAME: 'acme', GIT_AUTHOR_EMAIL: 'a@example.invalid', GIT_COMMITTER_NAME: 'acme', GIT_COMMITTER_EMAIL: 'a@example.invalid',
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
  g('init', '-q'); g('commit', '-q', '--allow-empty', '-m', 'x');
  const home = tmp('home-clon');
  estado(home);   // tree: /no/existe
  let r = RW.capture({ home, tree: clon });
  assert.strictEqual(r.harness.forma, 'clon');
  assert.match(r.harness.commit, /^[0-9a-f]{7}$/);
  assert.strictEqual(r.harness.version, null, 'el estado habla de otro árbol');
  estado(home, { tree: clon });
  assert.strictEqual(RW.capture({ home, tree: clon }).harness.version, '2026.12.01.4');
  estado(home, { tree: clon, mode: 'developer' });
  r = RW.capture({ home, tree: clon });
  assert.strictEqual(r.harness.version, null, 'en modo desarrollador la versión es la del clon');
});

// T5 DiferenciasSinAdivinar @T-565
// 🔴 Falla con: contar como cambio un objeto sin medir, o no ver el cambio de perfil o de huella.
test('T5 DiferenciasSinAdivinar: qué cambió, y lo no medido no cuenta', () => {
  const a = { harness: { estado: 'medido', version: '1', commit: 'aaaaaaa' }, team: { estado: 'medido', commit: 'bbbbbbb' }, config: { estado: 'medido', huella: 'c1' }, modes: { estado: 'medido', huella: 'm1' } };
  assert.deepStrictEqual(RW.differences(a, a), []);
  const b = { ...a, harness: { estado: 'medido', version: '2', commit: 'ccccccc' }, config: { estado: 'medido', huella: 'c2' } };
  assert.deepStrictEqual(RW.differences(a, b), ['harness', 'config']);
  assert.deepStrictEqual(RW.differences(a, { ...a, team: { estado: 'sin_perfil' } }), ['team']);
  assert.deepStrictEqual(RW.differences(a, { ...b, harness: { estado: 'no_medido', motivo: 'x' } }), ['config']);
  assert.deepStrictEqual(RW.differences(null, a), []);
});

// T6 MarcadorLaAnotaAlNacer @T-565
// 🔴 Falla con: no anotarla en `set`, re-anotarla al retomar la misma story, o heredarla a otra story.
test('T6 MarcadorLaAnotaAlNacer: set la anota, la conserva al retomar y la renueva con otra story', () => {
  const home = tmp('home-marcador');
  const repo = tmp('repo');
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-C', repo, 'init', '-q'], { stdio: 'ignore', windowsHide: true });
  const SID = 'lab-corrio-con';
  const env = { ...process.env };
  for (const k of ['TYCON_GUIDES_DIR', 'TCG', 'NODE_TEST_CONTEXT', 'TYCON_SKILLS_DIR', 'TYCON_HOME', 'TYCON_STATE_DIR']) delete env[k];
  Object.assign(env, { HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: SID, TYCON_SESSION_ID: SID, TYCON_AUTO_SNAPSHOT: '0', TYCON_PACKS_DEFAULT: 'none' });
  const set = (payload, ...extra) => spawnSync(process.execPath, [MARKER, 'set', JSON.stringify(payload), ...extra], { cwd: repo, env, encoding: 'utf8', windowsHide: true });
  const leer = () => JSON.parse(fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  let r = set({ storyId: '9.1', stepScheme: 2, stepsPending: ['start', 'plan'] });
  assert.strictEqual(r.status, 0, r.stderr);
  const primera = leer().ranWith;
  assert.ok(primera && primera.harness && primera.team && primera.config && primera.modes, JSON.stringify(primera));
  assert.deepStrictEqual(primera.team, { estado: 'sin_perfil' }, 'la casa de prueba no tiene perfil');
  // retomar la misma story: la anotación es la del nacimiento
  r = set({ storyId: '9.1', stepScheme: 2, stepsPending: ['plan'], ranWith: { harness: { estado: 'medido', version: 'falsa' } } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(leer().ranWith, primera, 'ni se re-anota ni la cambia un set');
  // otra story (sin pasos hechos): se anota de nuevo
  r = set({ storyId: '9.2', stepScheme: 2, stepsPending: ['start', 'plan'] });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.notStrictEqual(leer().ranWith.at, undefined);
  assert.ok(leer().ranWith.at >= primera.at);
});

/** Un volcado mínimo de una ejecución, con o sin «Corrió con». */
function volcado(sid, inicio, ranWith) {
  const marker = { storyId: '1.1', sessionId: sid, startedAt: inicio, lastTouch: inicio, stepsCompleted: [0], stepsPending: [1] };
  if (ranWith !== undefined) marker.ranWith = ranWith;
  return { archivedAt: inicio, marker, gates: [] };
}
const anotado = (version, huella, extra = {}) => ({ at: 'x', harness: { estado: 'medido', version, commit: 'aaaaaaa', forma: 'bajada', modo: 'managed', canal: 'stable', origen: 'public', ...extra },
  team: { estado: 'medido', nombre: 'acme', commit: 'bbbbbbb' }, config: { estado: 'medido', huella }, modes: { estado: 'medido', activos: ['new-feature'], predeterminado: 'new-feature', huella: 'm1', problemas: 0 } });

// T7 VistaListaBlancaYCambioDesde @T-565
// 🔴 Falla con: no marcar lo que cambió contra la última de la máquina, decir «sin cambios» de una vieja sin anotación,
// o dejar pasar un campo fuera de la lista blanca o una ruta en un motivo.
test('T7 VistaListaBlancaYCambioDesde: no anotado, cambió desde, lista blanca y motivos sin rutas', () => {
  const dir = tmp('registro');
  escribir(path.join(dir, 'a.json'), JSON.stringify(volcado('s1', '2026-12-01T10:00:00.000Z')));
  escribir(path.join(dir, 'b.json'), JSON.stringify(volcado('s2', '2026-12-02T10:00:00.000Z', anotado('2026.12.01.1', 'c1', { secreto: 'NO-DEBE-VIAJAR' }))));
  escribir(path.join(dir, 'c.json'), JSON.stringify(volcado('s3', '2026-12-03T10:00:00.000Z', anotado('2026.12.03.2', 'c1'))));
  escribir(path.join(dir, 'd.json'), JSON.stringify(volcado('s4', '2026-12-02T12:00:00.000Z', { estado: 'no_medido', motivo: `falló en ${RUTA_ACME}/ran-with.js` })));
  const reg = RUNS.leerRegistro(dir, RUNS.nombresDePasos().nombres);
  const de = (sid) => reg.corridas.find((x) => x.id === RUNS.idEstable(null, sid));
  assert.deepStrictEqual(de('s1').corrio_con, { estado: 'no_anotado' });
  const vieja = de('s2').corrio_con;
  assert.strictEqual(vieja.estado, 'anotado');
  assert.deepStrictEqual(vieja.cambio_desde, [{ objeto: 'harness', ahora: '2026.12.03.2' }]);
  assert.deepStrictEqual(de('s3').corrio_con.cambio_desde, [], 'la última de la máquina no cambió desde sí misma');
  assert.strictEqual(de('s4').corrio_con.estado, 'no_medido');
  assert.ok(!de('s4').corrio_con.motivo.includes(RUTA_ACME), de('s4').corrio_con.motivo);
  assert.ok(!JSON.stringify(reg.corridas).includes('NO-DEBE-VIAJAR'), 'lista blanca');
});

// T8 TextosDelClienteEnDosIdiomas @T-565
// 🔴 Falla con: usar en la línea una clave de texto que la tabla no tiene, o tenerla sin inglés.
test('T8 TextosDelClienteEnDosIdiomas: cada clave «cc…» del cliente está en castellano y en inglés', () => {
  const usadas = [...new Set((RUNS.CLIENTE.match(/T\('cc[A-Za-z]+'/g) || []).map((x) => x.slice(3, -1)))];
  assert.ok(usadas.length >= 10, usadas.join(','));
  for (const k of usadas) {
    const t = TEXTOS[`corridas.c.${k}`];
    assert.ok(t && t.es && t.en, `falta corridas.c.${k}`);
  }
});

// T9 RutasConEspaciosSeTapanEnteras @T-578
// 🔴 Falla con: dejar en la página el pedazo de una ruta de la máquina después de un espacio (el apellido de una carpeta
// «Nombre Apellido»), o mutilar una ruta del repo o una fecha.
test('T9 RutasConEspaciosSeTapanEnteras: lo absoluto se tapa entero; lo del repo y las fechas quedan', () => {
  const dir = tmp('registro-t9');
  const conEspacio = ['', 'Users', 'Fulano Ejemplo', 'repo', 'ran-with.js'].join('/');
  const windows = ['C:', 'Users', 'Mengano Ejemplo', 'x.js'].join('\\');
  escribir(path.join(dir, 'a.json'), JSON.stringify(volcado('s1', '2026-12-01T10:00:00.000Z', { estado: 'no_medido', motivo: `falló en ${conEspacio} (EACCES)` })));
  escribir(path.join(dir, 'b.json'), JSON.stringify(volcado('s2', '2026-12-02T10:00:00.000Z', { ...anotado('2026.12.01.1', 'c1'),
    team: { estado: 'no_medido', motivo: `no se pudo leer ${windows}; el 12/3/2026 scripts/lib/x.js` } })));
  const reg = RUNS.leerRegistro(dir, RUNS.nombresDePasos().nombres);
  const de = (sid) => reg.corridas.find((x) => x.id === RUNS.idEstable(null, sid));
  assert.ok(!/Ejemplo/.test(JSON.stringify(reg.corridas)), 'ningún pedazo de la carpeta de la máquina');
  assert.strictEqual(de('s1').corrio_con.motivo, 'falló en …)');
  assert.match(de('s2').corrio_con.team.motivo, /^no se pudo leer …; el 12\/3\/2026 scripts\/lib\/x\.js$/);
});
