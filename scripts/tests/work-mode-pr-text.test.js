'use strict';
// work-mode-pr-text.test.js — el texto del modo de trabajo en el pedido (work-mode-choice.js `prLine`) y su comparación en
// el portón (work-mode-gate.js), para que una persona lo lea de una vez.
//
// Lo que no se puede perder:
//   · un paso sin dato no ocupa un renglón, pero lo que no se pudo leer se dice siempre;
//   · la hora sale en la zona de quien eligió, y da el mismo texto en cualquier máquina: la CI corre en otra;
//   · un registro escrito antes de guardar la zona sigue valiendo y sale en UTC;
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
  assert.deepEqual(SR.prBlock({ copia: improvement, rows: [row] }), ['Modelo y esfuerzo:', '  · Revisores automáticos: equilibrado, esfuerzo medio'], 'sólo el paso con dato');
});

test('PrText_ModeloYEsfuerzo_LoQueNoSePudoLeerSeDice', () => {
  const none = SR.prBlock({ copia: improvement, rows: [], problem: 'archivo cortado' }).join('\n');
  assert.match(none, /Modelo y esfuerzo: no medido \(archivo cortado\)/);
  const row = SR.launchRow({ paso: 'reviewers', agente: 'x', herramienta: 'claude', disponible: true, nivel: 'balanced', model: 'sonnet', esfuerzo_pedido: 'medium', esfuerzo_lanzado: 'medium' });
  const some = SR.prBlock({ copia: improvement, rows: [row], problem: 'un renglón cortado' }).join('\n');
  assert.match(some, /Revisores automáticos: equilibrado/);
  assert.match(some, /un renglón cortado; puede faltar algún lanzamiento/);
});

test('PrText_LaHora_EnLaZonaDeQuienEligio_YElMismoTextoEnCualquierMaquina', () => {
  const E = MR.entorno();
  const reg = chosen(E, 'Mejora');
  // la misma zona con su nombre de antes o el de ahora, según la versión de Node
  assert.match(reg.zona, /^America\/(Argentina\/)?Buenos_Aires$/, 'la zona queda en el registro');
  const local = { ...reg, en: '2026-12-28T21:54:00.000Z' };
  const line = WMC.renglonDe(local);
  assert.match(line, /^Modo de trabajo: Mejora · .* · 2026-12-28 18:54 \(hora de Buenos Aires\)$/);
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
