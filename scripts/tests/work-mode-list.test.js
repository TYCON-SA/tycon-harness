'use strict';
// work-mode-list.test.js — elegir el modo de trabajo cuando la organización tiene más de los que entran en el cuadro
// (scripts/lib/work-mode-choice.js). El cuadro trae los tres que mejor van con el pedido y «Ver los demás (N)»; ese click
// no elige nada y da la lista entera, numerada, para el chat. Lo que la persona escribe (un número o un nombre) lo
// resuelve `pick`, que arma otro cuadro con el nombre del modo: el click en ese nombre es la elección, con el mismo sello y
// el mismo registro que un click del primer cuadro. En la terminal de Codex el número vale solo: lo lee el programa.
//
// stable-data: sin red; cada prueba arma su casa, su carpeta del perfil y su repo de git en temporales, con la hora fija.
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
const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const hook = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { modoAlArrancar } =require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const { cuentaDePrueba, withModes } =require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));

const NOW = Date.parse('2026-12-06T13:00:00Z');
const ago = (min) => NOW - min * 60000;
const SIZES = [5, 7, 10, 20, 40];
// lo que entra en la descripción de una opción sin desplegarla en un teléfono
const PHONE_LETTERS = 200;

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (prefix) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); temps.push(d); return d; };

const GIT_ENV = sinGitDelPadre();
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', windowsHide: true, env: GIT_ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Un repo con `main` y la rama de trabajo `branch`, sin cambios. */
function makeRepo(branch = 'wt/a') {
  const dir = tmp('wml-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'README.md'), 'hola\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', branch);
  return dir;
}

const factory = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
/** Un modo de la organización hecho de uno de fábrica. Sin `purpose`, no lleva frase. */
function orgMode(id, name, { from = 'improvement', purpose, ...rest } = {}) {
  const m = { ...factory(from), id, name, default: false, ...rest };
  delete m.purpose;
  return purpose === undefined ? m : { ...m, purpose };
}
/** El perfil con `total` modos activos: los cuatro de fábrica, los de `named` y de relleno «Área 01», «Área 02»… */
function makeTree(total, named = []) {
  // uno con el id de uno de fábrica lo reemplaza: no suma
  const active = named.filter((m) => !m.archived && !WM.FACTORY_MODES.some((f) => f.id === m.id)).length;
  const filler = Array.from({ length: Math.max(0, total - 4 - active) }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return orgMode(`area-${n}`, `Área ${n}`, { purpose: `Para lo que pide el sector ${n}.` });
  });
  const dir = tmp('wml-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' },
    work_modes: Object.fromEntries([...named, ...filler].map((m) => [m.id, m])),
  }, null, 2));
  assert.equal(WM.readModes({ tree: dir }).active.length, total, 'el perfil de la prueba tiene los modos que dice');
  return dir;
}
const makeEnv = (total, named) => ({ home: tmp('wml-home-'), dir: makeRepo(), tree: makeTree(total, named) });

/** La entrada de una ejecución o de un camino corto, con la persona presente. */
const enter = (env, o = {}) => WMC.atEntry({ live: true, ahora: NOW, presencia: null, casa: env.home, repo: env.dir, tree: env.tree, sesion: 'ses-1', ...o });
/** Lo que la persona escribió después de ver la lista. */
const pick = (env, seal, text, o = {}) => WMC.pick({ live: true, ahora: NOW, casa: env.home, tree: env.tree, sello: seal, texto: text, ...o });
/** El click de la persona, anotado por el gancho con la respuesta del cuadro: `answers` es `{ <pregunta>: <respuesta> }`. */
function answer(env, answers, { min = 1, session = 'ses-1' } = {}) {
  const id = crypto.createHash('sha256').update(JSON.stringify([answers, min])).digest('hex').slice(0, 6);
  const event = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: session, tool_use_id: `toolu_${id}`, tool_response: { answers } };
  const records = hook.registrosDe(event, { ahora: ago(min) });
  for (const r of records) oa.anotar(env.home, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  return records;
}
const sealOf = (question) => oa.selloDeModo(question).sello;
const labels = (box) => box.questions[0].options.map((o) => o.label);
const files = (dir) => { try { return fs.readdirSync(path.join(dir, '.tycon', 'work-mode-choices')); } catch (_) { return []; } };
/** Los renglones numerados de la lista: `{ n, name, rest }`. */
const rows = (list) => String(list).split('\n').map((l) => /^(\d+)\. \*\*(.+?)\*\*(.*)$/.exec(l)).filter(Boolean).map((m) => ({ n: Number(m[1]), name: m[2], rest: m[3] }));
/** El primer cuadro, y el click en «Ver los demás»: lo que devuelve la entrada después. */
function openList(env, o = {}) {
  const box = enter(env, o).cuadro;
  const last = labels(box).pop();
  assert.match(last, /^Ver los demás \(\d+\)$/);
  answer(env, { [box.pregunta]: last }, { min: 3 });
  return { box, seal: box.sello, question: box.pregunta, result: enter(env, o) };
}
/** Nada quedó elegido: ni registro en el repo, ni el predeterminado puesto por no contestar. */
function assertNothingChosen(env, what) {
  assert.deepEqual(files(env.dir), [], `${what}: no escribe el registro`);
  assert.equal(WMC.read({ repo: env.dir, casa: env.home }).vigente, null, `${what}: la rama sigue sin modo`);
}

// --- el primer cuadro ------------------------------------------------------------------------------------------------

test('WorkModeList_CuatroModos_ElCuadroDeSiempre: entran los cuatro y no aparece «Ver los demás»', () => {
  const env = makeEnv(4);
  const box = enter(env).cuadro;
  assert.deepEqual(labels(box), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia']);
  assert.doesNotMatch(JSON.stringify(box.questions), /Ver los demás/);
});

for (const total of SIZES) {
  test(`WorkModeList_${total}Modos_TresYVerLosDemas: el cuadro no pasa de cuatro opciones y la cuarta dice cuántos faltan`, () => {
    const env = makeEnv(total);
    const [question] = enter(env, { historia: '4.12' }).cuadro.questions;
    assert.equal(question.options.length, 4);
    assert.equal(question.options[3].label, `Ver los demás (${total - 3})`);
    assert.equal(new Set(question.options.map((o) => o.label)).size, 4);
    // ninguna opción carga con los nombres que no entraron: están en la lista
    const shown = new Set(labels({ questions: [question] }));
    const hidden = WM.readModes({ tree: env.tree }).active.map((m) => m.name).filter((name) => !shown.has(name));
    for (const o of question.options) {
      assert.ok(o.description.length <= PHONE_LETTERS, `${o.label}: ${o.description.length} letras`);
      assert.ok(!hidden.some((name) => o.description.includes(name)), `${o.label} no nombra los que faltan`);
    }
  });

  test(`WorkModeList_${total}Modos_LaListaEntera: el click en «Ver los demás» no elige y trae todos, numerados y sin recorte`, () => {
    const env = makeEnv(total);
    const { box, result } = openList(env);
    assert.equal(result.ok, false);
    assert.equal(result.cuadro.questions, undefined, 'no se abre otro cuadro encima de la lista');
    // lo que muestran las entradas es el motivo: trae la lista entera y cómo se sigue con lo que conteste
    assert.ok(result.motivo.includes(result.lista), 'el motivo trae la lista');
    assert.match(result.motivo, /work-mode-choice\.js" pick --seal "modo de trabajo · sesión ses-1 · código [0-9a-f]{12}" --answer /);
    // una ejecución con historia no arranca: sin esta pausa, seguiría sin modo como si no faltara elegir
    assert.equal(modoAlArrancar({ eleccion: result }).id, 'modo-sin-elegir');
    const list = rows(result.lista);
    assert.deepEqual(list.map((r) => r.n), Array.from({ length: total }, (_, i) => i + 1));
    const all = WM.readModes({ tree: env.tree }).active.map((m) => m.name);
    assert.deepEqual(list.map((r) => r.name).sort(), [...all].sort(), 'cada modo activo, una vez');
    // los tres del cuadro conservan su lugar; los demás se buscan por el alfabeto
    assert.deepEqual(list.slice(0, 3).map((r) => r.name), labels(box).slice(0, 3));
    const others = list.slice(3).map((r) => r.name);
    assert.deepEqual(others, [...others].sort((a, b) => a.localeCompare(b, 'es')));
    assert.match(result.lista, /número o el nombre/, 'dice cómo se elige');
    assertNothingChosen(env, 'ver la lista');
    // volver a entrar sin otra respuesta sigue dando la lista, no el predeterminado
    assert.equal(rows(enter(env).lista).length, total);
    assertNothingChosen(env, 'volver a entrar');
  });

  test(`WorkModeList_${total}Modos_ElUltimoNumero: el número lleva a un cuadro con el nombre, y ese click vale como cualquiera`, () => {
    const env = makeEnv(total);
    const { question, seal, result } = openList(env);
    const { name } = rows(result.lista)[total - 1];
    const picked = pick(env, seal, String(total));
    assert.equal(picked.ok, true, picked.motivo);
    assert.deepEqual(labels(picked.cuadro), [name, 'Ver los demás']);
    // la misma pregunta con el mismo sello: el gancho anota el click y `record` lo encuentra sin una regla nueva
    assert.equal(picked.cuadro.questions[0].question, question);
    assertNothingChosen(env, 'escribir el número');
    answer(env, { [question]: name });
    const done = enter(env);
    assert.equal(done.ok, true, done.motivo);
    assert.equal(done.registro.nombre, name);
    assert.equal(done.registro.como, 'click');
    assert.equal(done.registro.eligio, 'Dev Uno');
    assert.equal(done.registro.cuadro.via, 'click');
    assert.equal(files(env.dir).length, 1);
    assert.equal(WMC.read({ repo: env.dir, casa: env.home }).vigente.nombre, name, 'la máquina lo acepta');
  });
}

// --- el orden --------------------------------------------------------------------------------------------------------

const SCREEN = () => orgMode('pantalla', 'Pantalla o formulario', { purpose: 'Para una pantalla o un formulario que ya se usa.' });
const REPORT = () => orgMode('reporte', 'Reporte o listado', { purpose: 'Para un listado, un reporte o una exportación.' });
const REQUEST = 'El filtro por fecha en la PANTALLA del listado de facturas';

test('WorkModeList_Orden_LoQueDiceElPedido: el sugerido, y después los que comparten palabras con el pedido, con el porqué', () => {
  const env = makeEnv(20, [SCREEN(), REPORT()]);
  const [question] = enter(env, { historia: '4.12', pedido: REQUEST }).cuadro.questions;
  assert.deepEqual(question.options.slice(0, 3).map((o) => o.label), ['Funcionalidad nueva', 'Pantalla o formulario', 'Reporte o listado']);
  assert.match(question.options[0].description, /^Sugerido: /);
  assert.match(question.options[1].description, /^Va con tu pedido: .*«pantalla»/);
  assert.match(question.options[2].description, /^Va con tu pedido: .*«listado»/);
  for (const o of question.options) assert.ok(o.description.length <= PHONE_LETTERS, `${o.label}: ${o.description.length} letras`);
});

/** Un arreglo de un solo archivo de prueba: el cuadro sugiere el modo con menos pasos. */
const smallFix = (env, reason) => ({ change: { files: [path.join(env.dir, 'tests', 'a.test.js')], risk: { nivel: 'bajo' }, reason } });

for (const total of [4, 5, 10]) {
  test(`WorkModeList_${total}Modos_Sugerido: va primero con su porqué, después el orden de siempre, y sin él ese mismo orden`, () => {
    const env = makeEnv(total);
    const seen = (o) => WMC.askFor({ live: true, ahora: NOW, casa: env.home, repo: env.dir, tree: env.tree, sesion: 'ses-1', cambio: 'wt/a', ...o }).questions[0].options;
    const last = total === 4 ? 'Urgencia' : `Ver los demás (${total - 3})`;
    const suggested = seen({ sugerir: true, ...smallFix(env) });
    assert.deepEqual(suggested.map((o) => o.label), ['Cambio chico', 'Funcionalidad nueva', 'Mejora', last]);
    assert.match(suggested[0].description, /^Sugerido: un solo archivo de prueba, sin programa\. · 4 pasos/);
    assert.doesNotMatch(JSON.stringify(suggested), /predeterminado/, 'con uno sugerido, el predeterminado no se marca');
    const usual = seen();
    assert.deepEqual(usual.map((o) => o.label), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', last]);
    assert.match(usual[0].description, /\(predeterminado\)/);
    assert.doesNotMatch(JSON.stringify(usual), /Sugerido/);
  });
}

test('WorkModeList_Sugerido_LaListaDiceCualEs: es el 1, y el número de cada modo no cambia al buscar el click', () => {
  const env = makeEnv(10);
  const { box, seal, result } = openList(env, smallFix(env));
  const list = rows(result.lista);
  assert.deepEqual(list.slice(0, 3).map((r) => r.name), labels(box).slice(0, 3));
  assert.deepEqual([list[0].name, /es el sugerido/.test(list[0].rest)], ['Cambio chico', true]);
  assert.doesNotMatch(result.lista, /predeterminado/);
  // la entrada que busca el click no sabe qué se sugirió: la lista guardada sigue siendo la que se vio
  WMC.record({ live: true, ahora: NOW, casa: env.home, repo: env.dir, tree: env.tree, sesion: 'ses-1' });
  assert.deepEqual(labels(pick(env, seal, '1').cuadro), ['Cambio chico', 'Ver los demás']);
  assert.doesNotMatch(JSON.stringify(pick(env, seal, '2').cuadro.questions[0].options), /predeterminado/);
});

test('WorkModeList_Orden_ElPredeterminadoSiempreEntra: con el sugerido y dos que van con el pedido, ocupa el tercer lugar', () => {
  const env = makeEnv(10, [SCREEN(), REPORT()]);
  const { box, result } = openList(env, smallFix(env, REQUEST));
  assert.deepEqual(labels(box), ['Cambio chico', 'Pantalla o formulario', 'Funcionalidad nueva', 'Ver los demás (7)']);
  assert.ok(rows(result.lista).slice(3).some((r) => r.name === 'Reporte o listado'), 'el que quedó afuera del cuadro está en la lista');
});

test('WorkModeList_Sugerido_ConsejoDeUrgencia:el modo que nombra el consejo está entre los tres del cuadro', () => {
  const env = makeEnv(10);
  const box = enter(env, smallFix(env, 'La prueba está rota')).cuadro;
  assert.match(box.questions[0].options[0].description, /elegí Urgencia$/);
  assert.deepEqual(labels(box).slice(0, 3), ['Cambio chico', 'Urgencia', 'Funcionalidad nueva']);
  // dos con prioridad, y el nombre de uno adentro del otro: el del consejo es el entero
  const two = makeEnv(10, [orgMode('urgent', 'Urgencia', { priority: true, purpose: 'Para todo lo que no espera.' }),
    orgMode('urgente-datos', 'Urgencia de datos', { from: 'urgent', purpose: 'Para un dato roto.' })]);
  const other = enter(two, smallFix(two, 'La prueba está rota')).cuadro;
  assert.match(other.questions[0].options[0].description, /elegí Urgencia de datos$/);
  assert.deepEqual(labels(other).slice(0, 3), ['Cambio chico', 'Urgencia de datos', 'Funcionalidad nueva']);
});

test('WorkModeList_Orden_SiglasYTildes: una sigla de tres letras acerca un modo, y la tilde vale escrita de las dos formas', () => {
  const env = makeEnv(10, [orgMode('interfaz', 'Cambio de API', { purpose: 'Para un API o un SQL.' }), orgMode('cobros', 'Facturación', { purpose: 'Para los cobros.' })]);
  const second = (pedido) => enter(env, { pedido }).cuadro.questions[0].options[1];
  for (const pedido of ['Agregar un campo a la API', 'agregar un campo al sql']) assert.equal(second(pedido).label, 'Cambio de API', pedido);
  for (const form of ['NFC', 'NFD']) assert.equal(second('Revisar la facturación'.normalize(form)).label, 'Facturación', form);
  assert.equal(second('Una de las tres por las que no va').label, 'Mejora', 'una palabra corta cualquiera no acerca nada');
});

test('WorkModeList_VerLosDemasVencido: haber pedido la lista y no elegir no es una elección que venció', () => {
  const env = makeEnv(5);
  const { pregunta } = enter(env).cuadro;
  answer(env, { [pregunta]: 'Mejora' }, { min: 90 });
  assert.equal(enter(env, { ahora: ago(80) }).registro.nombre, 'Mejora');
  answer(env, { [pregunta]: 'Ver los demás (2)' }, { min: 40 });
  const after = enter(env);
  assert.equal(after.ok, true, after.motivo);
  assert.equal(after.registro.nombre, 'Mejora');
});

test('WorkModeList_Orden_SinPistas: sin nada que lo distinga, el predeterminado y después el orden del perfil', () => {
  const env = makeEnv(20, [SCREEN(), REPORT()]);
  for (const pedido of [undefined, '', 'Arreglar esto']) {
    assert.deepEqual(labels(enter(env, { pedido }).cuadro).slice(0, 3), ['Funcionalidad nueva', 'Mejora', 'Cambio chico'], String(pedido));
  }
});

test('WorkModeList_Orden_HayaHistoriaONo: los mismos modos, en el mismo orden y con la misma lista', () => {
  const texts = orgMode('textos', 'Textos de pantalla', { from: 'small-change', purpose: 'Para corregir palabras.' });
  const seen = [null, '4.12'].map((historia) => {
    const { box, result } = openList(makeEnv(20, [SCREEN(), texts]), { historia, pedido: REQUEST });
    assert.doesNotMatch(result.lista, /(con|sin) historia/i, 'la lista no ordena ni explica por la historia');
    return { labels: labels(box), list: result.lista };
  });
  assert.deepEqual(seen[0], seen[1]);
  assert.deepEqual(seen[0].labels.slice(0, 3), ['Funcionalidad nueva', 'Pantalla o formulario', 'Textos de pantalla']);
});

test('WorkModeList_Orden_PalabrasVacias: lo que dice cualquier pedido no acerca ningún modo ni sale como porqué', () => {
  const prices = orgMode('precios', 'Cambio de precios', { purpose: 'Para algo nuevo que hay que cambiar.' });
  const env = makeEnv(20, [prices, SCREEN()]);
  for (const pedido of ['para', 'cambio', 'algo', 'nuevo', 'Un cambio nuevo para algo', 'CAMBIOS NUEVOS']) {
    const { options } = enter(env, { pedido }).cuadro.questions[0];
    assert.equal(options[3].label, 'Ver los demás (17)');
    assert.deepEqual(options.slice(0, 3).map((o) => o.label), ['Funcionalidad nueva', 'Mejora', 'Cambio chico'], pedido);
    assert.doesNotMatch(JSON.stringify(options), /Va con tu pedido/, pedido);
  }
  // al lado de una palabra que sí distingue, el porqué nombra sólo ésa
  const [, second] = enter(env, { pedido: 'Un cambio nuevo para la pantalla' }).cuadro.questions[0].options;
  assert.equal(second.label, 'Pantalla o formulario');
  assert.deepEqual(second.description.match(/«[^»]+»/g), ['«pantalla»']);
});

// --- lo que escribe la persona ---------------------------------------------------------------------------------------

test('WorkModeList_NumeroQueNoExiste: no elige, dice hasta dónde llega la lista y no abre un cuadro', () => {
  const env = makeEnv(20);
  const { seal } = openList(env);
  for (const text of ['0', '21', '45', '007700']) {
    const r = pick(env, seal, text);
    assert.equal(r.ok, false, text);
    assert.equal(r.cuadro, undefined, text);
    assert.match(r.motivo, /del 1 al 20/, text);
  }
  assertNothingChosen(env, 'un número que no existe');
});

const SECURITY = () => [orgMode('seguridad', 'Arreglo de seguridad', { purpose: 'Para tapar un agujero.' }), orgMode('seguridad-menor', 'Arreglo de seguridad menor', { purpose: 'Para algo sin apuro.' })];

test('WorkModeList_DosNombresParecidos: a medias salen los dos; el nombre entero es uno solo', () => {
  const env = makeEnv(20, SECURITY());
  const { seal, question } = openList(env);
  for (const text of ['seguridad', 'ARREGLO DE SEG', 'arréglo de seguridad m']) {
    const r = pick(env, seal, text);
    assert.equal(r.ok, true, `${text}: ${r.motivo}`);
    const both = ['Arreglo de seguridad', 'Arreglo de seguridad menor'];
    assert.deepEqual(labels(r.cuadro), [...(text.endsWith(' m') ? both.slice(1) : both), 'Ver los demás'], text);
  }
  // el nombre del primero está adentro del segundo: escrito entero, es el primero
  assert.deepEqual(labels(pick(env, seal, 'arreglo de seguridad').cuadro), ['Arreglo de seguridad', 'Ver los demás']);
  assertNothingChosen(env, 'escribir un nombre');
  answer(env, { [question]: 'Arreglo de seguridad menor' });
  assert.equal(enter(env).registro.modo, 'seguridad-menor');
});

test('WorkModeList_SoloCambiaLaTilde: el nombre escrito con su tilde es ése, y sin distinguirlos salen los dos', () => {
  const env = makeEnv(20, [orgMode('sin-tilde', 'Migracion', { purpose: 'Para una.' }), orgMode('con-tilde', 'Migración', { purpose: 'Para otra.' })]);
  const { seal } = openList(env);
  for (const [text, name] of [['Migración', 'Migración'], ['migracion', 'Migracion'], ['MIGRACIÓN', 'Migración']]) {
    assert.deepEqual(labels(pick(env, seal, text).cuadro), [name, 'Ver los demás'], text);
  }
  // en la terminal de Codex lo escrito ya elige: con dos iguales sin la tilde, no es un nombre completo
  assert.deepEqual(WMC.buscarEnLaLista(['Migración', 'Migracíon', 'Otro'], 'migracion'), { hay: [0, 1], entero: false });
  assert.deepEqual(WMC.buscarEnLaLista(['Uno', '2030'], '2030'), { hay: [1], entero: true }, 'un nombre de números que no es un número de la lista');
});

test('WorkModeList_CaminoCortoAbierto: el motivo del arreglo ordena el cuadro, y al volver a entrar sin él la lista es la que se vio', () => {
  // el motivo llega como `why` al abrir, y adentro de `change` al ampliar uno abierto
  for (const o of [{ why: REQUEST }, { change: { files: [], reason: REQUEST } }]) {
    const env = makeEnv(20, [SCREEN(), REPORT()]);
    const box = enter(env, o).cuadro;
    assert.deepEqual(labels(box).slice(0, 3), ['Funcionalidad nueva', 'Pantalla o formulario', 'Reporte o listado'], Object.keys(o)[0]);
    answer(env, { [box.pregunta]: 'Ver los demás (17)' });
    assert.deepEqual(rows(enter(env).lista).slice(0, 3).map((r) => r.name), labels(box).slice(0, 3));
  }
});

test('WorkModeList_VolverALaLista: «Ver los demás» en el cuadro del nombre trae otra vez la lista entera, sin elegir', () => {
  const env = makeEnv(10);
  const { seal, question, result } = openList(env);
  const last = labels(pick(env, seal, '5').cuadro).pop();
  answer(env, { [question]: last }, { min: 1 });
  const again = enter(env);
  assert.equal(again.lista, result.lista);
  assertNothingChosen(env, 'volver a la lista');
});

const listsDir = (env) => path.join(stateDir(env.home), 'work-mode-choices', 'lists');

test('WorkModeList_NoSePudoGuardar: el cuadro sale sin «Ver los demás» y nombra los que faltan', () => {
  const env = makeEnv(6);
  // un archivo donde va la carpeta: no se puede escribir adentro
  fs.mkdirSync(path.dirname(listsDir(env)), { recursive: true });
  fs.writeFileSync(listsDir(env), '');
  const box = enter(env).cuadro;
  assert.deepEqual(labels(box), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Área 01']);
  assert.match(box.questions[0].options[3].description, /Otro modo: escribí su nombre exacto en «Other» \(Área 02, Urgencia\)$/);
  answer(env, { [box.pregunta]: 'Urgencia' });
  assert.equal(enter(env).registro.nombre, 'Urgencia');
});

test('WorkModeList_LaListaNoEsta: al pedirla se dice y sale otro cuadro; la tarea de la coordinadora no se abre', () => {
  const env = makeEnv(6);
  const box = enter(env).cuadro;
  fs.rmSync(listsDir(env), { recursive: true });
  answer(env, { [box.pregunta]: 'Ver los demás (3)' });
  const r = enter(env);
  assert.match(r.motivo, /no encontré la lista de modos de ese cuadro/);
  assert.equal(labels(r.cuadro).length, 4, 'con otro cuadro para elegir');
  assert.equal(rows(enter(env).lista).length, 6, 'y ese cuadro ya tiene su lista');
  const proposed = WMC.proposeModes({ live: true, casa: env.home, tree: env.tree, sesion: 'coord-1', tasks: [{ task: 'uno', mode: 'urgent', why: 'y' }], ahora: ago(9) });
  fs.rmSync(listsDir(env), { recursive: true });
  answer(env, { [proposed.cuadros[0].questions[0].question]: 'Ver los demás (3)' }, { min: 7, session: 'coord-1' });
  const open = WMC.openChoice({ live: true, casa: env.home, tree: env.tree, tarea: proposed.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: env.dir, ahora: ago(6) });
  assert.equal(open.ok, false);
  assert.match(open.motivo, /no encontré la lista/);
  assertNothingChosen(env, 'sin la lista');
});

test('WorkModeList_NombreConControles: en la lista y en la terminal no borra la pantalla ni arma otro renglón', () => {
  const env = makeEnv(6, [orgMode('raro', 'Raro\u001b[2J\n7. **Falso**', { purpose: 'Para probar.' })]);
  const { result } = openList(env);
  assert.equal(rows(result.lista).length, 6);
  assert.doesNotMatch(result.lista, /\u001b/);
  const seal = asCodex(() => enter(env, { sesion: 'codex-1' })).cuadro.sello;
  const { shown } = terminal(env, seal, ['ar', '']);
  for (const text of shown) assert.doesNotMatch(text, /\u001b|^7\. /m);
});

test('WorkModeList_MuchosParecidos:con más de tres salen todos con su número, sin cuadro y sin recorte', () => {
  const env = makeEnv(40);
  const { seal, result } = openList(env);
  const numbers = new Map(rows(result.lista).map((r) => [r.name, r.n]));
  const r = pick(env, seal, 'área');
  assert.equal(r.ok, false);
  assert.equal(r.cuadro, undefined);
  const found = rows(r.lista);
  assert.equal(found.length, 36);
  for (const f of found) assert.equal(f.n, numbers.get(f.name), `${f.name} conserva su número de la lista entera`);
});

test('WorkModeList_NombreQueNoEsta: lo dice con lo que se escribió, sin elegir ni proponer otro', () => {
  const env = makeEnv(7);
  const { seal } = openList(env);
  for (const text of ['facturas', '   ', '']) {
    const r = pick(env, seal, text);
    assert.equal(r.ok, false, JSON.stringify(text));
    assert.equal(r.cuadro, undefined, JSON.stringify(text));
    if (text.trim()) assert.match(r.motivo, /«facturas»/);
  }
  assertNothingChosen(env, 'un nombre que no está');
});

// --- qué modos salen y cómo ------------------------------------------------------------------------------------------

test('WorkModeList_Archivado: no está en el cuadro ni en la lista, no cuenta y no se elige por su nombre', () => {
  const env = makeEnv(7, [orgMode('viejo', 'Modo viejo', { purpose: 'Para lo de antes.', archived: true })]);
  const { box, seal, result } = openList(env);
  assert.equal(labels(box)[3], 'Ver los demás (4)');
  assert.deepEqual(rows(result.lista).map((r) => r.n), [1, 2, 3, 4, 5, 6, 7], 'sin un hueco en la numeración');
  assert.doesNotMatch(result.lista, /Modo viejo/);
  assert.equal(pick(env, seal, 'modo viejo').ok, false);
});

test('WorkModeList_SinFrase: el renglón queda con su nombre y lo que cuesta, sin huecos', () => {
  const env = makeEnv(7, [orgMode('mudo', 'Modo sin frase')]);
  const { result } = openList(env);
  const row = rows(result.lista).find((r) => r.name === 'Modo sin frase');
  const steps = WM.stepsOf(WM.readModes({ tree: env.tree }).active.find((m) => m.id === 'mudo')).length;
  assert.equal(row.rest, ` — ${steps} pasos`);
  assert.doesNotMatch(result.lista, /undefined|null|· ·|— ·/);
});

test('WorkModeList_FraseLarga: en la lista va entera', () => {
  const purpose = `Para ${'un trabajo largo de explicar '.repeat(12)}hasta el final.`;
  const env = makeEnv(7, [orgMode('largo', 'Modo largo', { purpose })]);
  const row = rows(openList(env).result.lista).find((r) => r.name === 'Modo largo');
  assert.ok(row.rest.includes('hasta el final'), row.rest);
});

// --- la firma --------------------------------------------------------------------------------------------------------

test('WorkModeList_EscribirNoFirma: ni el mensaje del chat ni `pick` dejan una elección; sin el click no hay modo', () => {
  const env = makeEnv(20);
  const { seal, result } = openList(env);
  const before = oa.leerSesion(env.home, 'ses-1').length;
  // el gancho no anota un número ni un nombre escritos en el chat
  for (const prompt of ['7', rows(result.lista)[6].name]) {
    assert.deepEqual(hook.registrosDe({ hook_event_name: 'UserPromptSubmit', session_id: 'ses-1', prompt }, { ahora: ago(2) }), []);
  }
  assert.equal(pick(env, seal, '7').ok, true);
  assert.equal(oa.leerSesion(env.home, 'ses-1').length, before, '`pick` no escribe en el registro de aprobaciones');
  const r = enter(env);
  assert.equal(r.ok, false);
  assert.equal(r.registro, undefined);
  assertNothingChosen(env, 'escribir sin el click');
});

test('WorkModeList_CuadroDelNombre_SinContestar: cerrado o vencido por ausencia, no elige', () => {
  for (const extra of [{ afkTimeoutMs: 60000 }, { annotations: { q: { unanswered: true } } }]) {
    const env = makeEnv(20);
    const { seal, question } = openList(env);
    const [name] = labels(pick(env, seal, '9').cuadro);
    const event = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-1', tool_use_id: 'toolu_x', tool_response: { answers: { [question]: name }, ...extra } };
    assert.deepEqual(hook.registrosDe(event, { ahora: ago(1) }), []);
    assert.equal(enter(env).ok, false);
    assertNothingChosen(env, JSON.stringify(extra));
  }
});

test('WorkModeList_EnOther: el nombre exacto elige, como hoy; un número o un nombre a medias pide el click en el nombre', () => {
  const exact = makeEnv(20, SECURITY());
  answer(exact, { [enter(exact).cuadro.pregunta]: 'arreglo de seguridad' });
  assert.equal(enter(exact).registro.modo, 'seguridad');
  for (const [text, expected] of [['20', null], ['seguridad menor', 'Arreglo de seguridad menor']]) {
    const env = makeEnv(20, SECURITY());
    const { pregunta } = enter(env).cuadro;
    answer(env, { [pregunta]: text });
    const r = enter(env);
    assert.equal(r.ok, false, text);
    assert.equal(r.cuadro.questions[0].question, pregunta, text);
    assert.equal(labels(r.cuadro).length, 2, text);
    if (expected) assert.equal(labels(r.cuadro)[0], expected);
    assertNothingChosen(env, `«${text}» en Other`);
  }
});

test('WorkModeList_CambiarDeModo: `choose` da la misma lista, y sin el click sigue el modo de antes', () => {
  const env = makeEnv(20);
  const o = { live: true, ahora: NOW, casa: env.home, repo: env.dir, tree: env.tree, sesion: 'ses-1', base: 'main', packsDir: tmp('wml-packs-') };
  const { pregunta, sello } = WMC.choose(o).cuadro;
  answer(env, { [pregunta]: 'Mejora' }, { min: 9 });
  assert.equal(WMC.choose({ ...o, ahora: ago(8) }).registro.nombre, 'Mejora');
  answer(env, { [pregunta]: 'Ver los demás (17)' }, { min: 5 });
  const asked = WMC.choose(o);
  assert.equal(asked.ok, false);
  assert.equal(asked.cuadro.questions, undefined);
  assert.equal(rows(asked.lista).length, 20);
  assert.equal(WMC.read({ repo: env.dir, casa: env.home }).vigente.nombre, 'Mejora', 'pedir la lista no cambia el modo');
  const picked = pick(env, sello, 'funcionalidad nueva');
  answer(env, { [picked.cuadro.questions[0].question]: 'Funcionalidad nueva' }, { min: 3 });
  assert.equal(WMC.choose(o).registro.nombre, 'Funcionalidad nueva');
});

test('WorkModeList_LineaDeComandos: `pick` da el cuadro por la salida; lo que no existe se dice, sin elegir', () => {
  const env = makeEnv(4);
  // la línea de comandos lee el perfil de la máquina: la lista se guarda con los modos de fábrica y uno más, que ella no ve
  const account = cuentaDePrueba(env.home);
  const run = (extra, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'), 'pick', ...args],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...fakeHomeEnv(env.home), ...account, TYCON_PROFILE: '0', ...extra } });
  const cli = (...args) => run({}, ...args);
  const none = cli('--seal', 'modo de trabajo · sesión ses-1 · código 000000000000', '--answer', '5');
  assert.equal(none.status, 1, none.stderr);
  assert.match(none.stdout, /ese sello no es el de una lista .*Todavía no elegiste/);
  const more = { ...env, tree: makeTree(5) };
  const { seal } = openList(more);
  const changed = cli('--seal', seal, '--answer', '1');
  assert.equal(changed.status, 1, changed.stderr);
  assert.match(changed.stdout, /los modos cambiaron/);
  // con los mismos cinco modos (una precarga le dice de qué carpeta leerlos): el cuadro, solo, por la salida
  const preload = path.join(tmp('wml-pre-'), 'modes.js');
  fs.writeFileSync(preload, `const M = require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'))});\nconst { readModes } = M;\nM.readModes = () => readModes({ tree: ${JSON.stringify(more.tree)} });\n`);
  const same = { NODE_OPTIONS: `${account.NODE_OPTIONS || ''} --require "${preload.replace(/\\/g, '/')}"`.trim() };
  const box = run(same, '--seal', seal, '--answer', '4');
  assert.equal(box.status, 0, box.stdout + box.stderr);
  assert.deepEqual(labels(JSON.parse(box.stdout)), ['Área 01', 'Ver los demás']);
  const wrong = run(same, '--seal', seal, '--answer', '9');
  assert.equal(wrong.status, 1, wrong.stderr);
  assert.match(wrong.stdout, /del 1 al 5\. Todavía no elegiste\. Escribí otro número/);
  assertNothingChosen(env, 'la línea de comandos');
});

test('WorkModeList_LosModosCambiaron: con un modo más, la lista de antes no arma un cuadro cuyo click se perdería', () => {
  const env = makeEnv(20);
  const { seal } = openList(env);
  // la entrada ya hace otra pregunta: el click en la de antes no lo encontraría
  const changed = { ...env, tree: makeTree(21, [orgMode('aaa', 'Aaa', { purpose: 'Para probar.' })]) };
  for (const text of ['5', 'Mejora']) {
    const r = pick(changed, seal, text);
    assert.equal(r.ok, false, text);
    assert.equal(r.cuadro, undefined, text);
    assert.match(r.motivo, /los modos cambiaron desde que salió la lista: volvé a entrar/, text);
  }
  assertNothingChosen(changed, 'con la lista cambiada');
});

test('WorkModeList_SoloAlgunosOfrecidos: un modo activo que el cuadro no ofreció no está en la lista ni se elige', () => {
  const env = makeEnv(10);
  const modos = WM.readModes({ tree: env.tree }).active.filter((m) => m.steps.reviewers.on === true).map((m) => m.id);
  const o = { live: true, ahora: NOW, casa: env.home, repo: env.dir, tree: env.tree, sesion: 'ses-1', modos };
  const box = WMC.askFor({ ...o, sugerir: true });
  assert.equal(box.questions[0].options.length, 4);
  answer(env, { [box.pregunta]: 'Cambio chico' });
  const r = WMC.record(o);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /«Cambio chico» no es un modo de los que ofreció el cuadro/);
  assertNothingChosen(env, 'uno que no se ofreció');
});

test('WorkModeList_OtroSello: `pick` no arma un cuadro con un sello que no dio una lista', () => {
  const env = makeEnv(20);
  openList(env);
  for (const seal of ['modo de trabajo · sesión ses-1 · código 000000000000', '../../x', '', undefined]) {
    const r = pick(env, seal, '5');
    assert.equal(r.ok, false, String(seal));
    assert.equal(r.cuadro, undefined, String(seal));
  }
});

// --- la coordinadora -------------------------------------------------------------------------------------------------

test('WorkModeList_Coordinadora: el propuesto va primero, la tarea contestada sigue y la lista es de la otra', () => {
  const env = makeEnv(20);
  const tasks = [{ task: 'encargo uno', mode: 'improvement', why: 'porque uno' }, { task: 'encargo dos', mode: 'urgent', why: 'porque dos' }];
  const proposed = WMC.proposeModes({ live: true, casa: env.home, tree: env.tree, sesion: 'coord-1', tasks, ahora: ago(9) });
  assert.equal(proposed.ok, true, proposed.motivo);
  const [one, two] = proposed.cuadros[0].questions;
  assert.equal(two.options.length, 4);
  assert.equal(two.options[0].label, 'Urgencia');
  assert.match(two.options[0].description, /Propuesto: porque dos/);
  // con uno propuesto, el predeterminado no se marca, y sigue entre los tres
  assert.doesNotMatch(JSON.stringify(two.options), /predeterminado/);
  assert.ok(two.options.some((o) => o.label === 'Funcionalidad nueva'));
  assert.equal(two.options[3].label, 'Ver los demás (17)');
  const records = answer(env, { [one.question]: 'Mejora', [two.question]: 'Ver los demás (17)' }, { min: 7, session: 'coord-1' });
  // la ficha de la prioridad: la de la tarea contestada, y ningún aviso de falla por la que pidió la lista
  const cards = hook.fichasDeTareas(env.home, records, { live: true, tree: env.tree });
  assert.deepEqual([cards.escritas.length, cards.problemas], [1, []]);
  // y la lista sale con el click, sin esperar a que se abra la sesión
  assert.equal(cards.faltaElegir.length, 1);
  assert.equal(rows(cards.faltaElegir[0]).length, 20);
  assert.ok(cards.faltaElegir[0].includes(`con el click, abrí la tarea con --mode-choice ${proposed.tareas[1].id}`), cards.faltaElegir[0]);
  const open = (i, cwd, min) => WMC.openChoice({ live: true, casa: env.home, tree: env.tree, tarea: proposed.tareas[i].id, coordinadora: 'coord-1', name: `S${i}`, cwd, ahora: ago(min) });
  assert.equal(open(0, makeRepo('wt/uno'), 6).ok, true, 'la contestada se abre');
  const pending = open(1, env.dir, 6);
  assert.equal(pending.ok, false);
  assert.ok(pending.motivo.includes(pending.lista), 'la coordinadora la ve en lo que contesta `open`');
  const list = rows(pending.lista);
  assert.equal(list.length, 20);
  assert.deepEqual([list[0].name, /es el propuesto/.test(list[0].rest)], ['Urgencia', true]);
  const picked = pick(env, sealOf(two.question), '20', { ahora: ago(5) });
  assert.equal(picked.ok, true, picked.motivo);
  assert.equal(picked.cuadro.questions[0].question, two.question);
  answer(env, { [two.question]: list[19].name }, { min: 4, session: 'coord-1' });
  const opened = open(1, env.dir, 3);
  assert.equal(opened.ok, true, opened.motivo);
  const done = enter(env, { sesion: 'nueva-1' });
  assert.equal(done.ok, true, done.motivo);
  assert.deepEqual([done.registro.nombre, done.registro.como, done.registro.propuso], [list[19].name, 'propuesta', 'coordinadora']);
  assert.match(done.registro.nota, /«Urgencia»/, 'queda dicho qué había propuesto');
});

test('WorkModeList_Coordinadora_ModoSumadoDespues: su nombre exacto en «Other» elige, aunque la lista no lo tenga', () => {
  const env = makeEnv(7);
  const proposed = WMC.proposeModes({ live: true, casa: env.home, tree: env.tree, sesion: 'coord-1', tasks: [{ task: 'uno', mode: 'urgent', why: 'y' }], ahora: ago(9) });
  const records = answer(env, { [proposed.cuadros[0].questions[0].question]: 'migración' }, { min: 7, session: 'coord-1' });
  const tree = makeTree(8, [orgMode('migracion', 'Migración', { purpose: 'Para mudar datos.' })]);
  const cards = hook.fichasDeTareas(env.home, records, { live: true, tree });
  assert.deepEqual([cards.escritas.length, cards.problemas, cards.faltaElegir], [1, [], undefined]);
  const open = WMC.openChoice({ live: true, casa: env.home, tree, tarea: proposed.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: env.dir, ahora: ago(6) });
  assert.equal(open.ok, true, open.motivo);
  assert.equal(enter({ ...env, tree }, { sesion: 'nueva-1' }).registro.modo, 'migracion');
});

test('WorkModeList_Coordinadora_ElGanchoLoDice: la lista llega a la sesión con el click, y no queda anotada como una falla', (t) => {
  const env = makeEnv(7);
  const { readModes } = WM;
  WM.readModes = (o) => readModes({ tree: env.tree, ...o });
  t.after(() => { WM.readModes = readModes; });
  const proposed = WMC.proposeModes({ live: true, casa: env.home, tree: env.tree, sesion: 'coord-1', tasks: [{ task: 'uno', mode: 'urgent', why: 'y' }] });
  const click = (text) => {
    const said = [];
    const event = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'coord-1', tool_use_id: `toolu_${text.length}`, tool_response: { answers: { [proposed.cuadros[0].questions[0].question]: text } } };
    withModes(() => hook.atender(event, { casaDe: () => env.home, env: { CLAUDECODE: '1', CLAUDE_PROJECT_DIR: env.home, CLAUDE_PID: '4242' }, escribir: (x) => said.push(x) }));
    return said.length ? JSON.parse(said[0]).hookSpecificOutput.additionalContext : '';
  };
  assert.equal(rows(click('Ver los demás (4)')).length, 7);
  // un número: el cuadro con el nombre, para mostrarlo tal cual
  const box = JSON.parse(click('5').split('\n').pop());
  assert.equal(labels(box).length, 2);
  assert.equal(fs.existsSync(path.join(stateDir(env.home), 'hook-errors.log')), false);
});

test('WorkModeList_Coordinadora_LosModosCambiaron:con uno más la lista vale, y si se archiva uno la sesión no se abre', () => {
  const env = makeEnv(10);
  const proposed = WMC.proposeModes({ live: true, casa: env.home, tree: env.tree, sesion: 'coord-1', tasks: [{ task: 'uno', mode: 'urgent', why: 'y' }], ahora: ago(9) });
  const [{ question }] = proposed.cuadros[0].questions;
  answer(env, { [question]: 'Ver los demás (7)' }, { min: 7, session: 'coord-1' });
  const open = (tree, min) => WMC.openChoice({ live: true, casa: env.home, tree, tarea: proposed.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: env.dir, ahora: ago(min) });
  // la pregunta de la tarea ya está escrita: con un modo más, el click en ella sigue valiendo
  const more = makeTree(11);
  const { lista } = open(more, 6);
  assert.equal(rows(lista).length, 10);
  const picked = pick({ ...env, tree: more }, sealOf(question), '10');
  assert.equal(picked.ok, true, picked.motivo);
  const fewer = open(makeTree(9), 6);
  assert.equal(fewer.ok, false);
  assert.equal(fewer.lista, undefined);
  assert.match(fewer.motivo, /los modos cambiaron desde que salió la lista/);
  answer(env, { [question]: labels(picked.cuadro)[0] }, { min: 5, session: 'coord-1' });
  assert.equal(open(more, 4).ok, true);
});

test('WorkModeList_Coordinadora_UnNumeroEnOther:la sesión no se abre hasta el click en el nombre', () => {
  const env = makeEnv(20, SECURITY());
  for (const text of ['20', 'seguridad menor']) {
    const proposed = WMC.proposeModes({ live: true, casa: env.home, tree: env.tree, sesion: 'coord-1', tasks: [{ task: `encargo ${text}`, mode: 'urgent', why: 'y' }], ahora: ago(9) });
    answer(env, { [proposed.cuadros[0].questions[0].question]: text }, { min: 7, session: 'coord-1' });
    const r = WMC.openChoice({ live: true, casa: env.home, tree: env.tree, tarea: proposed.tareas[0].id, coordinadora: 'coord-1', name: 'S', cwd: env.dir, ahora: ago(6) });
    assert.equal(r.ok, false, text);
    assert.ok(r.motivo.includes(`«${text}»`), r.motivo);
  }
  assertNothingChosen(env, 'un número en el cuadro de la coordinadora');
});

// --- la terminal de Codex --------------------------------------------------------------------------------------------

/** La entrada de una sesión de Codex: la herramienta se reconoce por la variable de su sesión. */
function asCodex(fn) {
  const before = { CODEX_SESSION_ID: process.env.CODEX_SESSION_ID, CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID };
  process.env.CODEX_SESSION_ID = 'codex-1';
  delete process.env.CLAUDE_CODE_SESSION_ID;
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
/** `harness.js sign work-mode` con lo que la persona escribe en su terminal, en orden. → `{ result, shown }`. */
function terminal(env, seal, typed) {
  const shown = [];
  const queue = [...typed];
  const tty = { windows: false, hay: () => true, preguntar: (text) => { shown.push(text); return queue.length ? queue.shift() : ''; } };
  const { workMode } = require(path.join(ROOT, 'scripts', 'lib', 'harness-sign.js'));
  return { shown, result: workMode({ session: 'codex-1', seal, tree: env.tree, casa: env.home, ahora: ago(1), signer: 'Dev Uno', origen: () => ({ ok: true }), tty }) };
}

test('WorkModeList_Codex_LosCuarenta: la terminal los lista todos en el orden del pedido, y el número elige', () => {
  const env = makeEnv(40, [SCREEN()]);
  const o = { sesion: 'codex-1', pedido: REQUEST };
  const seal = asCodex(() => enter(env, o)).cuadro.sello;
  const { shown, result } = terminal(env, seal, ['40']);
  const listed = shown[0].split('\n').map((l) => /^\s*(\d+)\. (.+?)(?: \(predeterminado\))? — /.exec(l)).filter(Boolean);
  assert.deepEqual(listed.map((m) => Number(m[1])), Array.from({ length: 40 }, (_, i) => i + 1));
  assert.deepEqual(listed.slice(0, 2).map((m) => m[2]), ['Funcionalidad nueva', 'Pantalla o formulario']);
  assert.match(shown[0], /1\. Funcionalidad nueva \(predeterminado\) — Sugerido: /, 'la terminal también dice cuál se sugiere');
  assert.equal(result.code, 0, result.lines.join('\n'));
  const done = asCodex(() => enter(env, o));
  assert.equal(done.ok, true, done.motivo);
  assert.deepEqual([done.registro.nombre, done.registro.como], [listed[39][2], 'terminal']);
});

test('WorkModeList_Codex_OtroSugerido: va primero con su porqué, y la marca sigue siendo del predeterminado', () => {
  const env = makeEnv(10);
  const seal = asCodex(() => enter(env, { sesion: 'codex-1', ...smallFix(env) })).cuadro.sello;
  const { shown, result } = terminal(env, seal, ['1']);
  assert.match(shown[0], /^ {2}1\. Cambio chico — Sugerido: un solo archivo de prueba/m);
  assert.match(shown[0], /^ {2}2\. Funcionalidad nueva \(predeterminado\) — /m);
  assert.equal(shown[0].match(/\(predeterminado\)/g).length, 1);
  assert.equal(result.code, 0, result.lines.join('\n'));
  assert.equal(asCodex(() => enter(env, { sesion: 'codex-1' })).registro.nombre, 'Cambio chico');
});

test('WorkModeList_Codex_SeEquivoca:un número que no existe o un nombre a medias vuelve a preguntar; el nombre entero elige', () => {
  const env = makeEnv(20, SECURITY());
  const seal = asCodex(() => enter(env, { sesion: 'codex-1' })).cuadro.sello;
  const { shown, result } = terminal(env, seal, ['45', 'seguridad', 'arreglo de seguridad']);
  assert.equal(shown.length, 3);
  assert.match(shown[1], /del 1 al 20/);
  assert.match(shown[2], /Arreglo de seguridad\b[\s\S]*Arreglo de seguridad menor/, 'nombra los dos parecidos');
  assert.equal(result.code, 0, result.lines.join('\n'));
  assert.equal(asCodex(() => enter(env, { sesion: 'codex-1' })).registro.modo, 'seguridad');
});

test('WorkModeList_Codex_Vacio: sin escribir nada no elige', () => {
  const env = makeEnv(20);
  const seal = asCodex(() => enter(env, { sesion: 'codex-1' })).cuadro.sello;
  assert.equal(terminal(env, seal, ['']).result.code, 1);
  assert.equal(terminal(env, seal, ['45', '']).result.code, 1);
  assert.deepEqual(oa.leerSesion(env.home, 'codex-1'), []);
  assertNothingChosen(env, 'la terminal sin elegir');
});
