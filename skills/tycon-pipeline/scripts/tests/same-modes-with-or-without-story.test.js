#!/usr/bin/env node
'use strict';
/**
 * same-modes-with-or-without-story.test.js — los mismos modos de trabajo, con o sin historia.
 *
 * Lo que no se puede perder:
 *   · una persona puede hacer una historia con cualquier modo, y la historia llega a `done` y pasa el portón;
 *   · una delegación, una propuesta sin click o el dueño ausente no bajan una historia;
 *   · lo delicado suma sus controles también en un modo que no los trae, y el portón lo ve en la constancia;
 *   · la historia se juzga con el modo que se eligió para ella, nunca con el de un arreglo de la misma rama;
 *   · el cambio que empezó sin historia y después tiene una no vuelve a preguntar.
 *
 * Con repos y casas temporales, el click anotado como lo anota el gancho y los guiones de verdad. Sin red.
 * stable-data: crea repos de git y casas en carpetas temporales; el reloj es el de la máquina porque el click vence solo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const MR = require('./lib/mode-run.js');

const { RAIZ, SCRIPTS, git, elegir } = MR;
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const WMG = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-gate.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');
test.after(() => MR.limpiar());

const ORG = { 'plain-change': MR.modo('small-change', 'plain-change', 'Cambio simple') };
const REGISTROS = path.join('.tycon', 'work-mode-choices');

/** Una casa y un repo con los modos prendidos y una prueba que corre. `src/a.zig` no tiene detector de riesgo propio. */
function conPruebas() {
  const E = MR.entorno({ env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  const pon = (f, t) => { fs.mkdirSync(path.dirname(path.join(E.dir, f)), { recursive: true }); fs.writeFileSync(path.join(E.dir, f), t); };
  pon('package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { test: 'node --test' } }));
  pon('src/a.zig', 'const a = 1;\n');
  fs.rmSync(path.join(E.dir, 'src', 'a.js'));
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('src/a.js', 'src/a.zig'));
  pon('test/a.test.js', "require('node:test')('T1 a @story-9.9 @ac-1', () => { require('node:assert').ok(require('fs').existsSync(`${__dirname}/../src/a.zig`)); });\n");
  git(E.dir, 'add', '-A');
  git(E.dir, 'commit', '-qm', 'base con pruebas');
  // la base va en main: en la rama contaría como un cambio que nadie revisó
  git(E.dir, 'branch', '-f', 'main', 'HEAD');
  git(E.dir, 'push', '-q', 'origin', 'HEAD:main');
  return { ...E, pon };
}
const cerrar = (E, sid, paso) => {
  if (paso === 'run-tests') {
    const g = spawnSync('bash', [path.join(SCRIPTS, 'test-gate.sh'), E.dir, E.story], { encoding: 'utf8', env: { ...E.env(sid), TMPDIR: MR.tmp('sm-gate-') }, cwd: E.dir });
    assert.equal(g.status, 0, g.stdout + g.stderr);
  }
  return E.correr('marker.js', ['complete-step', paso], sid);
};
const porton = (E) => require(path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js')).revisar({ repo: E.dir, base: git(E.dir, 'rev-parse', 'main'), hoy: '2026-12-31', modeGate: 'freno' });
const constancia = (E) => {
  const dir = path.join(E.dir, REGISTROS, 'historias');
  const [f] = fs.readdirSync(dir);
  return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
};

for (const [nombre, tree] of [['Cambio chico', null], ['Urgencia', null], ['Cambio simple', ORG]]) {
  test(`Historia_EnUnModoSinHistoria_LlegaADone_YPasaElPorton: ${nombre}`, () => {
    const E = conPruebas();
    const reg = elegir({ casa: E.casa, dir: E.dir, tree: tree && MR.perfil(tree), nombre });
    assert.equal(reg.historia, '9.9', 'el registro anota la historia para la que se eligió');
    git(E.dir, 'add', '.tycon');
    git(E.dir, 'commit', '-qm', 'el modo');
    const r = E.arrancar('s-fin');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(E.leer('s-fin').stepsPending, ['implement', 'run-tests', 'prepare-commit']);
    E.pon('src/a.zig', 'const a = 2;\n');
    for (const paso of ['implement', 'run-tests']) { const c = cerrar(E, 's-fin', paso); assert.equal(c.status, 0, `${paso}: ${c.stderr}`); }
    // lo que el núcleo suma cuando no puede medir el riesgo no es de esta prueba: sin sumas, la corrida cierra sola
    const m = E.leer('s-fin');
    if (m.stepsPending.includes('reviewers')) assert.fail(`el núcleo sumó revisores: ${JSON.stringify(m.workMode.nucleo)}`);
    const p = cerrar(E, 's-fin', 'prepare-commit');
    assert.equal(p.status, 0, p.stderr);
    for (const estado of ['review', 'done']) { const s = E.correr('marker.js', ['update-story-status', E.story, estado], 's-fin'); assert.equal(s.status, 0, `${estado}: ${s.stderr}`); }
    // el pedido nombra lo que no corrió
    const lineas = WMC.prLine({ repo: E.dir, casa: E.casa }).lines;
    const no = lineas.find((l) => l.startsWith('Pasos que este modo no tiene: ')) || '';
    for (const paso of ['Armar el plan', 'Revisar el plan', 'Revisores', 'Revisión a fondo', 'Probar en vivo']) assert.ok(no.includes(paso), `${paso}: ${lineas.join('\n')}`);
    assert.ok(!lineas.some((l) => l.startsWith('No aplican sin historia')), 'hubo historia');
    git(E.dir, 'add', '-A');
    git(E.dir, 'commit', '-qm', 'cambio');
    const g = porton(E);
    assert.deepEqual((g.hallazgos || []).map((h) => `${h.regla}: ${h.mensaje}`), []);
    assert.ok(g.modo.perdonados.some((x) => /^sin-constancia-de-revisores: .* — el modo no trae revisores$/.test(x)), JSON.stringify(g.modo.perdonados));
  });
}

test('Historia_EnUnModoSinHistoria_LoDelicadoSumaSusControles_YElPortonLosVe', () => {
  const E = conPruebas();
  elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico' });
  assert.equal(E.arrancar('s-del').status, 0);
  E.pon('src/a.zig', 'const a = 2;\n');
  E.pon('database/migrations/0099.sql', 'ALTER TABLE t DROP COLUMN email;\n');
  for (const paso of ['implement', 'run-tests']) assert.equal(cerrar(E, 's-del', paso).status, 0, paso);
  const p = cerrar(E, 's-del', 'prepare-commit');
  assert.equal(p.status, 1, 'no cierra sin los revisores');
  assert.match(p.stderr, /reviewers/);
  // empujado igual, el portón los pide: la constancia de la historia dice qué se le sumó
  assert.ok(constancia(E).sumados.includes('reviewers'), JSON.stringify(constancia(E)));
  assert.equal(RM.stampedSteps({ storyPath: E.story }).ok, true, 'la constancia con lo sumado sigue valiendo');
  const texto = fs.readFileSync(E.story, 'utf8').replace(/^status: .*$/m, 'status: done');
  fs.writeFileSync(E.story, texto);
  git(E.dir, 'add', '-A');
  git(E.dir, 'commit', '-qm', 'cambio');
  const h = porton(E).hallazgos.find((x) => x.regla === 'sin-constancia-de-revisores');
  assert.ok(h, 'el portón pide los revisores');
  const dicho = h.mensaje.match(/La historia va con «Cambio chico», y se le sumó ([^:]*):/);
  assert.ok(dicho, h.mensaje);
  // «Hallazgos» no es un paso que un modo prenda: va siempre con «Revisores», y nombrarlo no dice nada más
  assert.deepEqual(dicho[1].split(', '), constancia(E).sumados.filter((s) => s !== 'findings').map(RM.stepName), 'cada paso con el nombre de las pantallas');
});

/** Una vuelta de revisores sellada y cerrada, sin hallazgos: lo que hace la corrida antes de «Preparar». */
function vueltaCerrada(E, sid, n) {
  const v = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js')).sealAndFreeze({ stateDir: E.estado(), sid, etiqueta: `rev-iter${n}`, repos: [fs.realpathSync(E.dir)] });
  assert.ok(!v.error, v.error);
  const m = E.leer(sid);
  E.escribir(sid, { ...m, stepsCompleted: [...new Set([...m.stepsCompleted, 'reviewers', 'findings'])], stepsPending: m.stepsPending.filter((p) => !['reviewers', 'findings'].includes(p)),
    checks: { ...m.checks, tests: 'green', advisors: 'green' }, stepTimings: { ...m.stepTimings, reviewers: { completedAt: new Date().toISOString(), rounds: n } } });
  const w = E.correr('pipeline.js', ['write-findings', '--story', E.story, '--findings', '-'], sid, { input: '[]' });
  assert.equal(w.status, 0, w.stderr + w.stdout);
}

for (const nombre of ['Cambio chico', 'Urgencia']) {
  test(`Historia_ConRevisoresSumados_LaConstanciaQuedaAntesDelSello_YCierra: ${nombre}`, () => {
    const E = conPruebas();
    elegir({ casa: E.casa, dir: E.dir, tree: null, nombre });
    git(E.dir, 'add', '.tycon');
    git(E.dir, 'commit', '-qm', 'el modo');
    assert.equal(E.arrancar('s-sum').status, 0);
    // una tecnología sin detector de quién ve qué dato: el núcleo suma los revisores al cerrar las pruebas
    E.pon('src/b.cs', 'class B { int a = 1; }\n');
    fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace(/src\/a\.zig/g, 'src/b.cs'));
    for (const paso of ['implement', 'run-tests']) { const c = cerrar(E, 's-sum', paso); assert.equal(c.status, 0, `${paso}: ${c.stderr}`); }
    assert.ok(E.leer('s-sum').stepsPending.includes('reviewers'), 'el núcleo los sumó');
    assert.deepEqual(constancia(E).sumados, ['reviewers', 'findings'], 'la constancia lo dice apenas se suman');
    vueltaCerrada(E, 's-sum', 1);
    const archivo = path.join(E.dir, REGISTROS, 'historias', fs.readdirSync(path.join(E.dir, REGISTROS, 'historias'))[0]);
    const sellada = fs.readFileSync(archivo, 'utf8');
    // cambiada a mano antes de cerrar (sin lo que se sumó), el cierre la vuelve a lo que vieron los revisores
    const { sumados, ...sinSumados } = JSON.parse(sellada);
    fs.writeFileSync(archivo, `${JSON.stringify(sinSumados)}\n`);
    const p = cerrar(E, 's-sum', 'prepare-commit');
    assert.equal(p.status, 0, p.stderr);
    assert.equal(fs.readFileSync(archivo, 'utf8'), sellada, `queda la revisada, con ${sumados.join(' y ')}`);
    for (const estado of ['review', 'done']) { const c = E.correr('marker.js', ['update-story-status', E.story, estado], 's-sum'); assert.equal(c.status, 0, `${estado}: ${c.stderr}`); }
    // y cambiada a mano después del cierre no es lo revisado: lo dice la comparación que usan el cierre y la firma de guardar
    const distintos = () => {
      const m = E.leer('s-sum');
      const v = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js')).ultimaVueltaDelMarcador(E.estado(), m, 's-sum', 'revisores');
      return require(path.join(SCRIPTS, 'lib', 'reviewed-diff.js')).comparar({ marker: m, v, storyAbs: E.story, stateDir: E.estado() }).distintos.map((d) => path.basename(d.f));
    };
    assert.deepEqual(distintos(), []);
    fs.writeFileSync(archivo, `${JSON.stringify(sinSumados)}\n`);
    assert.deepEqual(distintos(), [path.basename(archivo)]);
  });
}

test('Historia_LoQueSeSumaRecienAlCerrar_PideOtraVuelta', () => {
  const E = conPruebas();
  elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico' });
  git(E.dir, 'add', '.tycon');
  git(E.dir, 'commit', '-qm', 'el modo');
  assert.equal(E.arrancar('s-tarde').status, 0);
  E.pon('src/a.zig', 'const a = 2;\n');
  // una migración que borra datos y la historia no declara: el núcleo suma los revisores; la regla, el resto, al cerrar
  E.pon('database/migrations/0099.sql', 'ALTER TABLE t DROP COLUMN email;\n');
  for (const paso of ['implement', 'run-tests']) assert.equal(cerrar(E, 's-tarde', paso).status, 0, paso);
  vueltaCerrada(E, 's-tarde', 1);
  assert.deepEqual(constancia(E).sumados, ['reviewers', 'findings']);
  const p = cerrar(E, 's-tarde', 'prepare-commit');
  assert.notEqual(p.status, 0, 'no cierra');
  assert.match(p.stderr, /lo que se guarda no es lo revisado[^]*work-mode-choices/);
  // `next` ya pide lo que se sumó, y la constancia no vuelve atrás: la vuelta que sigue la sella como queda
  const sumados = ['reviewers', 'adversarial-pass', 'findings'];
  assert.equal(E.json(E.correr('pipeline.js', ['next'], 's-tarde')).next_step, 'adversarial-pass');
  assert.deepEqual(constancia(E).sumados, sumados);
  vueltaCerrada(E, 's-tarde', 2);
  const q = cerrar(E, 's-tarde', 'prepare-commit');
  assert.match(q.stderr, /lo que se guarda es lo revisado/, 'con la segunda vuelta pasa el sello');
  assert.deepEqual(constancia(E).sumados, sumados, 'y cerrar no la cambia');
});

test('Historia_LaConstanciaTocadaAMano_NoSacaControles', () => {
  const E = conPruebas();
  elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico' });
  assert.equal(E.arrancar('s-mano').status, 0);
  const dir = path.join(E.dir, REGISTROS, 'historias');
  const archivo = path.join(dir, fs.readdirSync(dir)[0]);
  // una que no se puede leer: la corrida sigue con sus pasos y la escribe de nuevo
  const { pasos } = E.leer('s-mano').workMode;
  fs.writeFileSync(archivo, '{');
  assert.equal(E.correr('pipeline.js', ['next'], 's-mano').status, 0);
  assert.deepEqual(E.leer('s-mano').workMode.pasos, pasos);
  assert.equal(constancia(E).sumados, undefined);
  // con «Revisores» agregado a mano no se pierde «Hallazgos», que el núcleo suma siempre junto
  fs.writeFileSync(archivo, `${JSON.stringify({ ...constancia(E), sumados: ['reviewers'] })}\n`);
  assert.equal(E.correr('pipeline.js', ['next'], 's-mano').status, 0);
  assert.deepEqual(constancia(E).sumados, ['reviewers', 'findings']);
  for (const p of ['reviewers', 'findings']) assert.ok(E.leer('s-mano').stepsPending.includes(p), p);
});

test('Historia_NadieLaBaja_SinElClickDeUnaPersona', () => {
  const chico = { copia: MR.fabrica('small-change'), nombre: 'Cambio chico' };
  // el que no eligió una persona no arranca una historia; el que sí, arranca
  assert.equal(RM.modoAlArrancar({ vigente: { ...chico, como: 'sin-persona' } }).id, 'modo-sin-historia');
  for (const como of ['click', 'terminal']) assert.equal(RM.modoAlArrancar({ vigente: { ...chico, como } }), null, como);
  // con el dueño ausente arranca con el predeterminado
  const E = MR.entorno({ env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(E.casa), quien: 'coord', frase: 'me voy', ahora: Date.now() });
  const r = E.arrancar('s-noche');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(E.leer('s-noche').workMode.id, 'new-feature');
  // el registro sin persona de un modo sin historia no cuenta para la corrida, ni es motivo para que el portón pida menos
  const vigente = { ...chico, como: 'sin-persona', en: new Date().toISOString() };
  assert.equal(WMG.perdona('sin-constancia-de-revisores', [vigente]), false);
});

test('Historia_EnMarcha_ElModoDeUnArregloNoLaBaja_YElDeEllaSi', () => {
  for (const historia of [null, '8.8', '9.9']) {
    const E = MR.entorno({ modos: {}, nombre: 'Funcionalidad nueva', env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
    assert.equal(E.arrancar('s-marcha').status, 0);
    elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', sesion: 's-otra', historia });
    assert.equal(E.correr('pipeline.js', ['next'], 's-marcha').status, 0);
    // vacío o de otra historia es de otro cambio; con el número de ésta, lo eligió la persona para ella
    assert.equal(E.leer('s-marcha').workMode.id, historia === '9.9' ? 'small-change' : 'new-feature', `historia ${historia}`);
  }
});

test('Porton_LaHistoriaSeJuzgaConSuModo_NoConElDeUnArregloPosterior', () => {
  const E = MR.entorno({ modos: {}, nombre: 'Funcionalidad nueva', env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  assert.equal(E.arrancar('s-g').status, 0);
  elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', sesion: 's-otra', historia: null });
  git(E.dir, 'add', '-A');
  git(E.dir, 'commit', '-qm', 'cambio');
  const h = { regla: 'sin-evidencia-de-cierre', archivo: 'specs/story-9.9-prueba.md', story: '9.9' };
  const { aceptados } = WMC.read({ repo: E.dir, casa: E.casa });
  const chico = aceptados.filter((x) => x.modo === 'small-change');
  assert.equal(chico.length, 1);
  const pedido = { repo: E.dir, base: 'main', aceptados };
  const j = WMG.juzgar(h, chico, pedido);
  assert.equal(j.perdona, false);
  assert.match(j.nota, /La historia va con «Funcionalidad nueva»: se le pide lo de ese modo, no lo del último de la rama\./);
  // sin constancia de la historia, sólo el de la rama, como antes; y una constancia que no se puede leer no perdona
  assert.equal(WMG.juzgar({ ...h, archivo: 'specs/story-1.1-otra.md', story: '1.1' }, chico, pedido).perdona, true);
  // el número de una historia con el archivo de otra: sin constancia de ese archivo, manda el modo que se eligió para ese número
  const cruzada = WMG.juzgar({ ...h, archivo: 'specs/story-1.1-otra.md' }, chico, pedido);
  assert.equal(cruzada.perdona, false);
  assert.match(cruzada.nota, /«Funcionalidad nueva»: se le pide lo de ese modo/);
  const dir = path.join(E.dir, REGISTROS, 'historias');
  const f = path.join(dir, fs.readdirSync(dir)[0]);
  fs.writeFileSync(f, JSON.stringify({ historia: h.archivo, registro: null }));
  git(E.dir, 'add', '-A');
  git(E.dir, 'commit', '-qm', 'rota');
  assert.equal(WMG.juzgar(h, chico, pedido).perdona, false);
  // un modo que pide lo mismo que el portón no cambia nada
  assert.deepEqual(WMG.juzgar(h, aceptados.filter((x) => x.modo === 'new-feature'), pedido), { perdona: false, nota: null });
});

test('EmpezoSinHistoria_YDespuesTieneUna_NoVuelveAPreguntar', () => {
  for (const [nombre, id] of [['Funcionalidad nueva', 'new-feature'], ['Mejora', 'improvement'], ['Cambio chico', 'small-change']]) {
    const E = MR.entorno({ env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
    const reg = elegir({ casa: E.casa, dir: E.dir, tree: null, nombre, historia: null });
    assert.equal('historia' in reg, false, 'elegido para un cambio sin historia');
    const r = E.arrancar('s-despues');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(E.leer('s-despues').workMode.id, id);
    // y volver a mirar el modo no se lo saca
    assert.equal(E.correr('pipeline.js', ['next'], 's-despues').status, 0);
    assert.equal(E.leer('s-despues').workMode.id, id);
    assert.equal(fs.readdirSync(path.join(E.dir, REGISTROS)).filter((f) => f.endsWith('.json')).length, 1);
  }
});

test('ElModoDeOtraHistoria_NoSirveParaEsta_VuelveAPreguntar', () => {
  const E = MR.entorno({ env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', historia: '8.8' });
  const r = E.arrancar('s-ajeno');
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(E.json(r).pauses.map((p) => p.id), ['modo-sin-elegir']);
});

test('Choose_ConLaCorridaEnMarcha_EsDeLaHistoria_SinElla_DelCambio', () => {
  const E = MR.entorno({ modos: {}, nombre: 'Funcionalidad nueva', env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  assert.equal(E.arrancar('s-chat').status, 0);
  const pedir = (sesion, nombre) => {
    const o = { live: true, casa: E.casa, repo: E.dir, sesion };
    const { pregunta } = WMC.choose(o).cuadro;
    MR.clickear(E.casa, sesion, pregunta, nombre, Date.now());
    return { pregunta, r: WMC.choose(o) };
  };
  // otra sesión, sin corrida: es de un cambio sin historia, y dice que la historia sigue con el suyo
  const otra = pedir('s-otra', 'Mejora');
  assert.match(otra.pregunta, /^¿Con qué modo de trabajo va el cambio wt\/a\?/);
  assert.equal(otra.r.ok, true, otra.r.motivo);
  assert.equal(otra.r.registro.historia, undefined);
  assert.match(otra.r.aviso, /la historia 9\.9 sigue con «Funcionalidad nueva», que pide más/);
  E.correr('pipeline.js', ['next'], 's-chat');
  assert.equal(E.leer('s-chat').workMode.id, 'new-feature');
  // la sesión de la corrida: es de la historia, y se la cambia
  const suya = pedir('s-chat', 'Mejora');
  assert.match(suya.pregunta, /^¿Con qué modo de trabajo va la historia 9\.9\?/);
  assert.equal(suya.r.registro.historia, '9.9');
  assert.equal(suya.r.aviso, undefined);
  E.correr('pipeline.js', ['next'], 's-chat');
  assert.equal(E.leer('s-chat').workMode.id, 'improvement');
});

test('HistoriaYArregloEnLaMismaRama_ElArranqueUsaElModoDeLaHistoria', () => {
  // el de la historia trae una acción de antes del Arranque que esta máquina no tiene: si se mira su modo, el arranque frena
  const conAccion = MR.modo('improvement', 'with-action', 'Con acción', { start: { actions: { before: [{ action: 'acme-checks/first', stop_on_fail: true }], after: [] } } });
  const tree = MR.perfil({ 'with-action': conAccion });
  const E = MR.entorno({ env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Con acción' });
  const sola = E.json(E.arrancar('s-sola'));
  assert.equal(sola.ready, false, 'la prueba ejerce la acción');
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Cambio chico', sesion: 's-arreglo', historia: null });
  const r = E.json(E.arrancar('s-ambas'));
  assert.deepEqual((r.pauses || []).map((p) => p.id), sola.pauses.map((p) => p.id));
  assert.match(JSON.stringify(r.acciones), /MODO: registrado «Con acción»/);
  assert.doesNotMatch(JSON.stringify(r), /registrado «Cambio chico»/);
});

test('HistoriaConCodigo_ElModoDeUnArregloNoSirveDeExcusaParaBajarla', () => {
  const E = MR.entorno({ modos: {}, nombre: 'Mejora', env: { NODE_OPTIONS: `${MR.llave({ dir: MR.tmp('sm-'), prendida: true }).NODE_OPTIONS} --require ${STUB}` } });
  assert.equal(E.arrancar('s-baja').status, 0);
  elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', sesion: 's-arreglo', historia: null });
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 2;\n');
  // con código, bajar la historia se niega: se compara con el modo de ella y no con el del arreglo
  assert.throws(() => elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', sesion: 's-baja' }), /El vigente sigue siendo «Mejora»/);
  E.correr('pipeline.js', ['next'], 's-baja');
  assert.equal(E.leer('s-baja').workMode.id, 'improvement');
});

test('Registro_LaHistoriaEsOpcional_YNoSeCambiaAMano', () => {
  const E = MR.entorno({ modos: {}, nombre: 'Mejora' });
  const vale = (r) => WMG.verificarRegistro({ texto: JSON.stringify(r) });
  assert.equal(vale(E.registro).ok, true, vale(E.registro).motivo);
  // cambiada o sacada, la huella no coincide; vacía, no es un número
  const { historia, ...sin } = E.registro;
  assert.equal(historia, '9.9');
  assert.equal(vale(sin).ok, false);
  assert.equal(vale({ ...E.registro, historia: '1.1' }).ok, false);
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const rehecha = (r) => ({ ...r, cuadro: { ...r.cuadro, huella: SRA.huella(r) } });
  assert.match(vale(rehecha({ ...E.registro, historia: ' ' })).motivo, /la historia no es un número de historia/);
  // rehaciendo la huella, en la máquina se rechaza igual: el click preguntó por otra
  const f = path.join(E.dir, REGISTROS, fs.readdirSync(path.join(E.dir, REGISTROS)).find((x) => x.endsWith('.json')));
  fs.rmSync(f);
  const texto = JSON.stringify(rehecha({ ...E.registro, historia: '1.1' }));
  fs.writeFileSync(path.join(path.dirname(f), `${MR.sha(texto)}.json`), `${texto}\n`);
  const leido = WMC.read({ repo: E.dir, casa: E.casa });
  assert.equal(leido.aceptados.length, 0);
  assert.match(leido.rechazados[0].motivo, /el cuadro no preguntó por esa historia/);
  // el renglón del pedido no cambia por el dato
  assert.equal(WMC.renglonDe(E.registro), WMC.renglonDe(sin));
});
