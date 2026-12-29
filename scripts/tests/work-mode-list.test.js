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
const { modoAlArrancar } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const { cuentaDePrueba } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));

const NOW = Date.parse('2026-12-06T13:00:00Z');
const ago = (min) => NOW - min * 60000;
const SIZES = [5, 7, 20, 40];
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
  const active = named.filter((m) => !m.archived).length;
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
    const [question] = enter(env).cuadro.questions;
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

test('WorkModeList_Orden_LoQueDiceElPedido: primero los que comparten palabras con el pedido, con el porqué, y el predeterminado adentro', () => {
  const env = makeEnv(20, [SCREEN(), REPORT()]);
  const [question] = enter(env, { pedido: REQUEST }).cuadro.questions;
  assert.deepEqual(question.options.slice(0, 3).map((o) => o.label), ['Pantalla o formulario', 'Reporte o listado', 'Funcionalidad nueva']);
  assert.match(question.options[0].description, /^Va con tu pedido: .*«pantalla»/);
  assert.match(question.options[1].description, /^Va con tu pedido: .*«listado»/);
  assert.doesNotMatch(question.options[2].description, /Va con tu pedido/, 'el porqué sale sólo si lo hay');
  for (const o of question.options) assert.ok(o.description.length <= PHONE_LETTERS, `${o.label}: ${o.description.length} letras`);
});

test('WorkModeList_Orden_SinPistas: sin nada que lo distinga, el predeterminado y después el orden del perfil', () => {
  const env = makeEnv(20, [SCREEN(), REPORT()]);
  for (const pedido of [undefined, '', 'Arreglar esto']) {
    assert.deepEqual(labels(enter(env, { pedido }).cuadro).slice(0, 3), ['Funcionalidad nueva', 'Mejora', 'Cambio chico'], String(pedido));
  }
});

test('WorkModeList_Orden_HayaHistoriaONo: los mismos modos, en el mismo orden y con el mismo texto', () => {
  const texts = orgMode('textos', 'Textos de pantalla', { from: 'small-change', purpose: 'Para corregir palabras.' });
  const seen = [null, '4.12'].map((historia) => {
    const { box, result } = openList(makeEnv(20, [SCREEN(), texts]), { historia, pedido: REQUEST });
    assert.doesNotMatch(JSON.stringify(box.questions[0].options) + result.lista, /(con|sin) historia/, 'el cuadro no ordena ni explica por la historia');
    return { options: box.questions[0].options, list: result.lista };
  });
  assert.deepEqual(seen[0], seen[1]);
  assert.deepEqual(seen[0].options.slice(0, 3).map((o) => o.label), ['Pantalla o formulario', 'Textos de pantalla', 'Funcionalidad nueva']);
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
  const [first] = enter(env, { pedido: 'Un cambio nuevo para la pantalla' }).cuadro.questions[0].options;
  assert.equal(first.label, 'Pantalla o formulario');
  assert.deepEqual(first.description.match(/«[^»]+»/g), ['«pantalla»']);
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

test('WorkModeList_CaminoCortoAbierto: al volver a entrar sin el motivo, la lista sigue el orden del cuadro que se vio', () => {
  const env = makeEnv(20, [SCREEN(), REPORT()]);
  const box = enter(env, { why: REQUEST }).cuadro;
  answer(env, { [box.pregunta]: 'Ver los demás (17)' });
  const { lista } = enter(env);
  assert.deepEqual(rows(lista).slice(0, 3).map((r) => r.name), labels(box).slice(0, 3));
  assert.deepEqual(enter({ ...env, home: tmp('wml-home-') }).cuadro.questions[0].options.length, 4, 'sin una lista de antes, el cuadro sale igual');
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
  const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'), 'pick', ...args],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...fakeHomeEnv(env.home), ...cuentaDePrueba(env.home), TYCON_PROFILE: '0' } });
  const none = cli('--seal', 'modo de trabajo · sesión ses-1 · código 000000000000', '--answer', '5');
  assert.equal(none.status, 1, none.stderr);
  assert.match(none.stdout, /ese sello no es el de una lista .*Todavía no elegiste/);
  const more = { ...env, tree: makeTree(5) };
  const { seal } = openList(more);
  const changed = cli('--seal', seal, '--answer', '1');
  assert.equal(changed.status, 1, changed.stderr);
  assert.match(changed.stdout, /los modos cambiaron/);
  assertNothingChosen(env, 'la línea de comandos');
});

test('WorkModeList_LosModosCambiaron:un número de la lista de antes no lleva a otro modo', () => {
  const env = makeEnv(20);
  const { seal, result } = openList(env);
  const { name } = rows(result.lista)[4];
  // el perfil suma uno que corre los números: «Aaa» es el primero del alfabeto
  const changed = { ...env, tree: makeTree(21, [orgMode('aaa', 'Aaa', { purpose: 'Para probar.' })]) };
  const r = pick(changed, seal, '5');
  if (r.ok) assert.equal(labels(r.cuadro)[0], name, 'el que la persona leyó con ese número');
  else assert.match(r.motivo, /cambi/, 'o dice que la lista cambió');
  assertNothingChosen(changed, 'con la lista cambiada');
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
  // el propuesto va primero, y la marca sigue siendo del predeterminado
  assert.deepEqual(two.options.filter((o) => /\(predeterminado\)/.test(o.description)).map((o) => o.label), ['Funcionalidad nueva']);
  assert.equal(two.options[3].label, 'Ver los demás (17)');
  const records = answer(env, { [one.question]: 'Mejora', [two.question]: 'Ver los demás (17)' }, { min: 7, session: 'coord-1' });
  // la ficha de la prioridad: la de la tarea contestada, y ningún aviso de falla por la que pidió la lista
  const cards = hook.fichasDeTareas(env.home, records, { live: true, tree: env.tree });
  assert.deepEqual([cards.escritas.length, cards.problemas], [1, []]);
  const open = (i, cwd, min) => WMC.openChoice({ live: true, casa: env.home, tree: env.tree, tarea: proposed.tareas[i].id, coordinadora: 'coord-1', name: `S${i}`, cwd, ahora: ago(min) });
  assert.equal(open(0, makeRepo('wt/uno'), 6).ok, true, 'la contestada se abre');
  const pending = open(1, env.dir, 6);
  assert.equal(pending.ok, false);
  assert.ok(pending.motivo.includes(pending.lista), 'la coordinadora la ve en lo que contesta `open`');
  const list = rows(pending.lista);
  assert.equal(list.length, 20);
  assert.equal(list[0].name, 'Urgencia');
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

test('WorkModeList_Coordinadora_UnNumeroEnOther: la sesión no se abre hasta el click en el nombre', () => {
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
  assert.deepEqual(listed.slice(0, 2).map((m) => m[2]), ['Pantalla o formulario', 'Funcionalidad nueva']);
  assert.equal(result.code, 0, result.lines.join('\n'));
  const done = asCodex(() => enter(env, o));
  assert.equal(done.ok, true, done.motivo);
  assert.deepEqual([done.registro.nombre, done.registro.como], [listed[39][2], 'terminal']);
});

test('WorkModeList_Codex_SeEquivoca: un número que no existe o un nombre a medias vuelve a preguntar; el nombre entero elige', () => {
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
