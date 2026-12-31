'use strict';
// work-mode-pr-text.test.js — el texto del modo de trabajo en el pedido (work-mode-choice.js `prLine`) y su comparación en
// el portón (work-mode-gate.js), para que una persona lo lea de una vez.
//
// Lo que no se puede perder:
//   · un paso sin dato no ocupa un renglón, pero lo que no se pudo leer se dice siempre;
//   · la hora sale en el huso de quien eligió, sin nombrar su zona, y da el mismo texto en cualquier máquina: la CI corre en otra;
//   · un registro escrito antes de guardar el huso sigue valiendo y sale en UTC;
//   · si la rama tuvo dos modos, el texto nombra los dos, y el portón no pide menos por eso.
//
// stable-data: horas fijas, pasadas como argumento; repos y casas temporales, sin red.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const MR = require('../../skills/tycon-pipeline/scripts/tests/lib/mode-run.js');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib');
const WMC = require(path.join(LIB, 'work-mode-choice.js'));
const WMG = require(path.join(LIB, 'work-mode-gate.js'));
const WM = require(path.join(LIB, 'work-modes.js'));
const SRA = require(path.join(LIB, 'signed-record-approval.js'));
const SR = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'step-runners.js'));
const ZONE = 'America/Argentina/Buenos_Aires';
test.after(() => MR.limpiar());

const improvement = WM.FACTORY_MODES.find((m) => m.id === 'improvement');
const newFeature = WM.FACTORY_MODES.find((m) => m.id === 'new-feature');
/** El registro de un modo elegido en `dir`, como lo escribe la entrada, con la máquina en `zone`. */
function chosen(E, nombre, zone = ZONE) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { return MR.elegir({ casa: E.casa, dir: E.dir, tree: null, nombre }); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}
const inZone = (zone, reg) => {
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path.join(LIB, 'work-mode-choice.js'))}).renglonDe(JSON.parse(process.argv[1])))`, JSON.stringify(reg)], { encoding: 'utf8', env: { ...process.env, TZ: zone } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test('PrText_ModeloYEsfuerzo_SinRenglonesVacios', () => {
  assert.deepEqual(SR.prBlock({ copia: improvement, rows: [] }), [], 'sin ningún dato no sale el bloque');
  const row = SR.launchRow({ paso: 'reviewers', agente: 'tycon-plugin-security-basics', herramienta: 'claude', disponible: true, nivel: 'balanced', model: 'sonnet', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' });
  assert.deepEqual(SR.prBlock({ copia: improvement, rows: [row] }), ['Modelo y esfuerzo:', '  · Revisores: equilibrado, esfuerzo medio'], 'sólo el paso con dato');
});

test('PrText_ModeloYEsfuerzo_LoQueNoSePudoLeerSeDice', () => {
  const none = SR.prBlock({ copia: improvement, rows: [], problem: 'archivo cortado' }).join('\n');
  assert.match(none, /Modelo y esfuerzo: no medido \(archivo cortado\)/);
  const row = SR.launchRow({ paso: 'reviewers', agente: 'x', herramienta: 'claude', disponible: true, nivel: 'balanced', model: 'sonnet', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' });
  const some = SR.prBlock({ copia: improvement, rows: [row], problem: 'un renglón cortado' }).join('\n');
  assert.match(some, /Revisores: equilibrado/);
  assert.match(some, /un renglón cortado; puede faltar algún lanzamiento/);
});

test('PrText_LaHora_EnLaZonaDeQuienEligio_YElMismoTextoEnCualquierMaquina', () => {
  const E = MR.entorno();
  const reg = chosen(E, 'Mejora');
  assert.equal(reg.zona, '-03:00', 'queda el huso en el registro, sin el nombre de la zona');
  const local = { ...reg, en: '2026-12-28T21:54:00.000Z' };
  const line = WMC.renglonDe(local);
  assert.match(line, /^Modo de trabajo: Mejora · .* · 2026-12-28 18:54 \(-03:00\)$/);
  for (const zone of ['UTC', 'Asia/Tokyo', ZONE]) assert.equal(inZone(zone, local), line, zone);
});

test('PrText_RegistroSinZona_SigueValiendoYSaleEnUtc', () => {
  const E = MR.entorno();
  const reg = chosen(E, 'Mejora');
  const { zona, cuadro, ...rest } = reg;
  assert.ok(zona);
  const old = { ...rest, cuadro: { ...cuadro } };
  old.cuadro.huella = SRA.huella(old);
  const says = (r) => WMG.verificarRegistro({ texto: JSON.stringify(r) });
  assert.equal(says(reg).ok, true, says(reg).motivo);
  assert.equal(says(old).ok, true, says(old).motivo);
  assert.match(WMC.renglonDe({ ...old, en: '2026-12-28T21:54:00.000Z' }), / · 2026-12-28 21:54 UTC$/);
  // la zona entra en la huella: cambiarla a mano no vale, y una que no existe tampoco
  assert.equal(says({ ...reg, zona: 'Asia/Tokyo' }).ok, false);
  const bad = { ...reg, zona: 'Marte/Olimpo' };
  bad.cuadro = { ...reg.cuadro, huella: SRA.huella(bad) };
  assert.equal(says(bad).ok, false);
  assert.match(says(bad).motivo, /zona/);
});

test('PrText_NombresSimples_YNadaComparaPorEllos', () => {
  const name = (id) => WM.MODE_CHECKS.find((c) => c.id === id).name;
  const names = [name('story_review'), name('coverage_min')];
  assert.deepEqual(names, ['segunda revisión de la historia', 'un mínimo de código probado']);
  const E = MR.entorno();
  chosen(E, 'Mejora');
  assert.ok(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.includes(`Controles que este modo no tiene: ${names.join(', ')}`));
  // el nombre se muestra; la regla va por el id. Los escriben su definición y un aviso de los revisores, que sólo lo dice
  const r = spawnSync('git', ['-C', ROOT, 'grep', '-lF', '-e', names[0], '-e', names[1], '-e', 'revisión adversarial de la historia', '-e', 'cobertura mínima que frena', '--', '*.js', '*.sh', ':!*/tests/*'], { encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter(Boolean).filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n')
    .some((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && [...names, 'revisión adversarial de la historia', 'cobertura mínima que frena'].some((n) => l.split(' // ')[0].includes(n))));
  assert.deepEqual(lines, ['skills/tycon-pipeline/scripts/lib/pipeline-reviewers.js', 'skills/tycon-pipeline/scripts/lib/run-facts.js']);
});

test('PrText_RevisionAFondoSumadaYSalteada_DiceQueNoCorrio', () => {
  const E = MR.entorno();
  chosen(E, 'Mejora');
  const file = path.join(require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(E.casa), 'gates.log');
  const donde = { repo: E.dir, rama: MR.git(E.dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), tanda: null };
  const log = (o) => fs.appendFileSync(file, `${JSON.stringify({ ts: '2026-12-28T20:00:00.000Z', ...donde, ...o })}\n`);
  const added = () => WMC.prLine({ repo: E.dir, casa: E.casa }).lines.filter((l) => l.startsWith('Se sumó: '));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  log({ name: 'rule-added', status: 'ok', paso: 'adversarial-pass', regla: 'base-de-datos', renglon: 'pase: lo pide la regla Base de datos, por db/a.sql', archivo: 'db/a.sql' });
  assert.deepEqual(added(), ['Se sumó: Revisión a fondo — lo pide la regla Base de datos, por db/a.sql'], 'sin salteo, como hoy');
  log({ name: 'adversarial-skip', status: 'ok', storyId: '9.9', rama: 'wt/otra' });
  assert.doesNotMatch(added()[0], /no corrió/, 'el salteo de otra rama no cuenta');
  log({ name: 'adversarial-skip', status: 'ok', storyId: '9.9', firmado: { quien: 'dueño' } });
  assert.deepEqual(added(), ['Se sumó: Revisión a fondo — lo pide la regla Base de datos, por db/a.sql · no corrió']);
  log({ name: 'adversarial-pass', storyId: '9.9', tipo: '5b', veredicto: 'listo' });
  assert.doesNotMatch(added()[0], /no corrió/, 'la que corrió después manda');
});

const LENSES = 'mirada: suposición falsa, mirada: demasiado complicado';
const REVIEWED = 'Qué miró la revisión del plan: ';
const UNMEASURED = `no medido en esta máquina; el modo pide ${LENSES}`;
/**
 * Una rama con «Funcionalidad nueva» y su `gates.log`: `approval` y `review` escriben los renglones que dejan
 * marker-complete-step.js y plan-review.js (el de la revisión no lleva ni el repo ni la rama), a tantos minutos de la
 * elección del modo; `said`, lo que dice el pedido de la revisión del plan.
 */
function reviewedBranch(nombre = 'Funcionalidad nueva') {
  const E = MR.entorno();
  const record = chosen(E, nombre);
  const file = path.join(require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(E.casa), 'gates.log');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const at = (min) => new Date(Date.parse(record.en) + min * 60000).toISOString();
  const log = (o) => fs.appendFileSync(file, `${JSON.stringify(o)}\n`);
  const approval = (min, o = {}) => log({ ts: at(min), sessionId: 's-1', name: 'plan-approval', status: 'ok', story: '9.9', aprobador: 'persona', fuente: 'modo', repo: E.dir, rama: 'wt/a', tanda: null, ...o });
  const review = (min, { started = 1, ...o } = {}) => log({ ts: at(min), name: 'plan-review', status: 'ok', sesion: 's-1', destino: 's-1', story: '9.9', veredicto: 'aprobado', corrida: { storyId: '9.9', startedAt: at(started) }, ...o });
  const launch = (min, { started = 1 } = {}) => log({ ts: at(min), name: 'plan-review-launch', status: 'ok', sesion: 's-1', destino: 's-1', story: '9.9', corrida: { storyId: '9.9', startedAt: at(started) } });
  // la apertura de la corrida se anota segundos después de su inicio (open-runs.js)
  const open = (min) => log({ ts: at(min + 0.05), sessionId: 's-1', name: 'run-open', sesion: 's-1', story: '9.9', repo: E.dir });
  const said = () => WMC.prLine({ repo: E.dir, casa: E.casa }).lines.filter((l) => l.startsWith('Qué miró la revisión del plan')).map((l) => l.replace(REVIEWED, ''));
  return { ...E, record, file, approval, review, launch, open, said };
}

// 🔴 Falla con: una revisión lanzada y nunca anotada de la que se dice que no corrió, o la revisión de la corrida anterior de
// la misma historia contada como la de la reabierta.
test('PrText_LaRevisionDelPlan_LanzadaSinAnotar_YCorridaReabierta @story-9.10 @ac-25', () => {
  const launched = reviewedBranch();
  launched.open(1);
  launched.launch(4);
  launched.approval(6);
  assert.deepEqual(launched.said(), ['no terminó, quedó sin veredicto'], 'lanzada, sin resultado anotado');
  const whole = reviewedBranch();
  whole.open(1);
  whole.launch(4);
  whole.review(5);
  whole.approval(6);
  assert.deepEqual(whole.said(), [LENSES], 'lanzada y anotada, en la corrida que se abrió segundos después de empezar');

  // otra apertura de la misma historia, en la misma sesión: puede ser otra corrida o la misma retomada
  whole.open(30);
  whole.approval(40);
  assert.deepEqual(whole.said(), [UNMEASURED], 'no se sabe si la revisión es de la corrida reabierta');
  whole.launch(41, { started: 30 });
  whole.review(42, { started: 30, veredicto: 'sin-veredicto' });
  whole.approval(43);
  assert.deepEqual(whole.said(), ['no terminó, quedó sin veredicto'], 'la revisión de la corrida nueva manda sobre la de la anterior');
  whole.review(44, { started: 30 });
  whole.approval(45);
  assert.deepEqual(whole.said(), [LENSES]);
});

// 🔴 Falla con: el pedido que nombra las miradas del modo aunque la revisión del plan no haya corrido.
test('PrText_LaRevisionDelPlan_DiceSiCorrio @story-9.10 @ac-25', () => {
  const ran = reviewedBranch();
  ran.review(5);
  ran.approval(6);
  assert.deepEqual(ran.said(), [LENSES], 'corrió: el texto de siempre');
  const rejected = reviewedBranch();
  rejected.review(5, { veredicto: 'rechazado' });
  rejected.review(6, { veredicto: 'sin-veredicto' });
  rejected.approval(7);
  assert.deepEqual(rejected.said(), [LENSES], 'rechazar también es haber mirado, aunque la vuelta siguiente no termine');

  const not = reviewedBranch();
  not.approval(6);
  assert.deepEqual(not.said(), ['nada, la revisión no corrió']);
  const unfinished = reviewedBranch();
  unfinished.review(5, { veredicto: 'sin-veredicto' });
  unfinished.approval(6);
  assert.deepEqual(unfinished.said(), ['no terminó, quedó sin veredicto']);

  const none = reviewedBranch();
  assert.deepEqual(none.said(), [UNMEASURED], 'sin registro de la máquina, como en la CI');
  none.approval(6, { rama: 'wt/otra' });
  assert.deepEqual(none.said(), [UNMEASURED], 'la aprobación de otra rama no cuenta');
  assert.deepEqual(reviewedBranch('Mejora').said(), [], 'un modo que no revisa el plan, sin el renglón');
});

// 🔴 Falla con: la revisión de otra historia o de otra corrida contada como la de este plan, o un «no corrió» dicho sin saberlo.
test('PrText_LaRevisionDelPlan_SoloLaDeEsaCorrida @story-9.10 @ac-25', () => {
  const other = reviewedBranch();
  other.review(5, { story: '9.8' });
  other.review(-9000, { started: -9001, destino: 's-9', sesion: 's-9' });
  other.approval(6);
  assert.deepEqual(other.said(), ['nada, la revisión no corrió'], 'otra historia, y una vieja con el mismo número en otra sesión');
  // la corrida pudo cambiar de sesión después de la revisión
  const moved = reviewedBranch();
  moved.review(5, { destino: 's-0', sesion: 's-0' });
  moved.approval(6);
  assert.deepEqual(moved.said(), [UNMEASURED]);
  // sin la sesión que aprobó no hay con qué atar una revisión
  const noSession = reviewedBranch();
  noSession.approval(6, { sessionId: undefined });
  assert.deepEqual(noSession.said(), [UNMEASURED]);
  // la revisión aprobó el plan: corrió, aunque falte su renglón
  const approved = reviewedBranch();
  approved.approval(6, { aprobador: 'revision' });
  assert.deepEqual(approved.said(), [LENSES]);
  // la persona aprobó sin esperar y la revisión terminó después: es de la misma corrida
  const late = reviewedBranch();
  late.approval(6, { fuente: 'persona-sin-esperar' });
  late.review(8);
  assert.deepEqual(late.said(), [LENSES]);
});

// 🔴 Falla con: la revisión de una tanda contada en la otra, o las miradas del modo de ahora dichas de una revisión que corrió
// con el de antes.
test('PrText_LaRevisionDelPlan_PorTandaYConElModoDeEntonces @story-9.10 @ac-25', () => {
  const E = reviewedBranch();
  const zone = process.env.TZ;
  for (const tanda of ['A', 'B']) MR.elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Funcionalidad nueva', tanda });
  assert.equal(process.env.TZ, zone);
  E.review(5, { started: 4 });
  E.approval(6, { tanda: 'A' });
  E.approval(20, { tanda: 'B' });
  const { lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
  const of = (tanda) => lines[lines.findIndex((l) => l.startsWith(`Modo de trabajo, tanda ${tanda}:`)) + lines.slice(lines.findIndex((l) => l.startsWith(`Modo de trabajo, tanda ${tanda}:`))).findIndex((l) => l.startsWith(REVIEWED))];
  assert.equal(of('A'), `${REVIEWED}${LENSES}`);
  assert.equal(of('B'), `${REVIEWED}nada, la revisión no corrió`);

  // el modo se eligió después de la revisión: no se sabe qué miró
  const before = reviewedBranch();
  before.review(-2, { started: -3 });
  before.approval(6);
  assert.deepEqual(before.said(), [UNMEASURED]);

  // la rama pasó, después de la revisión, a un modo propio que mira todo: lo que corrió es lo del modo de entonces
  const changed = reviewedBranch();
  changed.review(0.5, { started: 0.2 });
  const own = MR.elegir({ casa: changed.casa, dir: changed.dir, tree: MR.perfil({ propio: { name: 'Propio' } }), nombre: 'Propio' });
  assert.equal(own.copia.steps['plan-review'].checks.ac_sin_cubrir, true, 'el modo nuevo tiene otras miradas');
  changed.approval(6);
  assert.deepEqual(changed.said(), [LENSES]);
  // el plan se retocó con el modo nuevo: el juez del cambio anota otro renglón, y las miradas son las de la revisión que corrió
  changed.review(7, { started: 0.2, cambio: true });
  changed.approval(8);
  assert.deepEqual(changed.said(), [LENSES], 'aprobó una persona');
  changed.approval(9, { aprobador: 'revision' });
  assert.deepEqual(changed.said(), [LENSES], 'aprobó la revisión');
  changed.review(10, { started: 0.2 });
  assert.deepEqual(changed.said(), [LENSES], 'una revisión de después no es la que aprobó');
  // el modo cambió mientras la revisión corría: sus miradas quedaron fijas al lanzarla
  const during = reviewedBranch();
  during.launch(0.5, { started: 0.2 });
  MR.elegir({ casa: during.casa, dir: during.dir, tree: MR.perfil({ propio: { name: 'Propio' } }), nombre: 'Propio' });
  during.review(5, { started: 0.2 });
  during.approval(6);
  assert.deepEqual(during.said(), [LENSES], 'aprobó una persona');
  during.approval(7, { aprobador: 'revision' });
  assert.deepEqual(during.said(), [LENSES], 'aprobó la revisión');
  const onlyChange = reviewedBranch();
  onlyChange.review(5, { cambio: true });
  onlyChange.approval(6);
  assert.deepEqual(onlyChange.said(), [UNMEASURED], 'falta el renglón de la revisión que corrió');

  // dos historias en la misma rama: cada una con lo suyo
  const two = reviewedBranch();
  two.review(5);
  two.approval(6);
  two.approval(7, { story: '9.8' });
  assert.deepEqual(two.said(), [`Qué miró la revisión del plan (historia 9.9): ${LENSES}`, 'Qué miró la revisión del plan (historia 9.8): nada, la revisión no corrió']);
});

// 🔴 Falla con: «nada» de una revisión que una regla le sumó a un modo que no la tenía, y «no corrió» o «no terminó» cuando el
// registro tiene un renglón cortado o una fecha que no se puede leer: podía ser el de la revisión.
test('PrText_LaRevisionDelPlan_LoQueNoSePuedeLeer_EsNoMedido @story-9.10 @ac-25', () => {
  const added = reviewedBranch('Mejora');
  assert.notEqual(added.record.copia.steps['plan-review'].on, true, 'el modo no revisa el plan');
  added.review(0.5, { started: 0.2 });
  chosen(added, 'Funcionalidad nueva');
  added.approval(6);
  assert.deepEqual(added.said(), [UNMEASURED], 'la sumó una regla: qué miró no lo dice el modo');

  const cut = reviewedBranch();
  const broken = () => fs.appendFileSync(cut.file, '{"name":"plan-rev\n');
  cut.approval(-60, { story: '9.7', rama: 'wt/otra' });
  broken();
  cut.approval(-50, { story: '9.7', rama: 'wt/otra' });
  cut.approval(6);
  assert.deepEqual(cut.said(), ['nada, la revisión no corrió'], 'un renglón cortado de antes de elegir el modo no cuenta');
  broken();
  assert.deepEqual(cut.said(), [UNMEASURED], 'el último renglón, cortado');
  cut.launch(5);
  assert.deepEqual(cut.said(), [UNMEASURED], 'podía ser el veredicto');
  cut.review(7);
  assert.deepEqual(cut.said(), [LENSES], 'con el veredicto a la vista, no hay duda');

  for (const [what, write] of [
    ['la aprobación', (E) => E.approval(6, { ts: 'ayer' })],
    ['el inicio de la corrida', (E) => { E.review(5, { corrida: { storyId: '9.9', startedAt: 'ayer' } }); E.approval(6); }],
    ['la revisión', (E) => { E.review(5, { ts: 'ayer', corrida: undefined }); E.approval(6); }],
    ['la apertura', (E) => { E.review(5); fs.appendFileSync(E.file, `${JSON.stringify({ ts: 'ayer', name: 'run-open', sesion: 's-1', story: '9.9' })}\n`); E.approval(6); }],
  ]) {
    const E = reviewedBranch();
    write(E);
    assert.deepEqual(E.said(), [UNMEASURED], `una fecha ilegible en ${what}`);
  }
});

// 🔴 Falla con: el portón que compara el renglón de las miradas, o un pedido abierto con el texto de antes que deja de pasar.
test('PrText_LaRevisionDelPlan_ElPortonNoLaLee_YElTextoViejoPasa @story-9.10 @ac-25', () => {
  const E = reviewedBranch();
  E.approval(6);
  const { lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
  assert.ok(lines.includes(`${REVIEWED}nada, la revisión no corrió`), lines.join('\n'));
  MR.git(E.dir, 'add', '-A');
  MR.git(E.dir, 'commit', '-q', '-m', 'el registro');
  const body = path.join(E.casa, 'cuerpo.md');
  const gate = (text) => { fs.writeFileSync(body, text); return WMG.revisarModo({ repo: E.dir, base: 'main', fase: 'freno', prBody: body }); };
  const now = gate(lines.join('\n'));
  assert.equal(now.modo.linea, 'igual', JSON.stringify(now.hallazgos));
  const withReviewed = (text) => lines.map((l) => (l.startsWith(REVIEWED) ? text : l)).filter((l) => l !== null).join('\n');
  assert.deepEqual(gate(withReviewed(`${REVIEWED}${LENSES}`)), now, 'un pedido abierto con el texto de antes sigue pasando');
  for (const text of [`${REVIEWED}cualquier cosa`, null]) assert.deepEqual(gate(withReviewed(text)), now, `el portón decide igual: ${text}`);
});

test('PrText_DosModosEnLaRama_NombraLosDos_YElPortonNoPideMenos', () => {
  const E = MR.entorno();
  const first = chosen(E, 'Mejora');
  const second = chosen(E, 'Funcionalidad nueva');
  const { lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
  const mode = lines.filter((l) => l.startsWith('Modo de trabajo'));
  assert.deepEqual(mode, [WMC.renglonDe(second), WMC.renglonDe(first)], 'el que vale, primero; el de antes, también');
  // el portón acepta los dos renglones del texto, y rechaza uno inventado
  MR.git(E.dir, 'add', '-A');
  MR.git(E.dir, 'commit', '-q', '-m', 'los dos registros');
  const body = path.join(E.casa, 'cuerpo.md');
  const check = (text) => { fs.writeFileSync(body, text); return WMG.revisarModo({ repo: E.dir, base: 'main', fase: 'freno', prBody: body }); };
  const ok = check(lines.join('\n'));
  assert.equal(ok.modo.linea, 'igual', JSON.stringify(ok.hallazgos));
  assert.deepEqual(ok.hallazgos, []);
  assert.equal(check(`${lines.join('\n')}\nModo de trabajo: Urgencia · eligió nadie (click) · 2026-12-28 21:54 UTC`).modo.linea, 'distinta');
  assert.equal(check(WMC.renglonDe(first)).modo.linea, 'distinta', 'con sólo el de antes falta el que vale');
  // lo que se muestra no cambia lo que se pide: decide sólo el que vale
  assert.deepEqual(ok.vigentes.map((v) => v.modo), ['new-feature']);
  for (const p of WMG.PERDONES) for (const rule of p.reglas) assert.equal(WMG.perdona(rule, ok.vigentes), false, rule);
  assert.equal(newFeature.steps['live-check'].on, true);
});

test('PrText_ElMismoModoDosVeces_SaleUnaVez', () => {
  const E = MR.entorno();
  chosen(E, 'Mejora');
  const last = chosen(E, 'Mejora');
  assert.deepEqual(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.filter((l) => l.startsWith('Modo de trabajo')), [WMC.renglonDe(last)]);
});
