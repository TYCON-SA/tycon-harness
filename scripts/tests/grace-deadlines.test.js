'use strict';
/**
 * grace-deadlines.js — los plazos de gracia del núcleo y qué rompe cuando vencen (A437).
 *
 *   T1 GraceDeadlines_List_FindsTheCoreDeadlines   — encuentra los plazos de verdad del núcleo, con su archivo y su regla
 *   T2 GraceDeadlines_Check_NamesWhatBreaks        — en un repo de juguete, nombra las suites que usan la fecha del día
 *                                                     (en Node y con el `date` del shell), no la que fija su fecha
 *                                                     ni la que está rota con cualquier reloj, ni la que rompe sólo
 *                                                     porque el reloj se corrió (mira la fecha de un archivo)
 *   T3 GraceDeadlines_Check_OutsideTheWindow       — un plazo fuera de la ventana no corre nada
 *   T4 GraceDeadlines_Into_TheNightlyReport        — lo anota en el reporte de las suites nocturnas, sin pisar lo demás
 *   T5 GraceDeadlines_TwoDeadlines_EachItsOwn      — con dos plazos, cada rota va al suyo, aunque la alcance a dos niveles;
 *                                                     y una que ya daba rojo de noche no se mira
 *   T6 GraceDeadlines_MovedCutoffs_AlwaysRestored  — los cortes corridos vuelven: si la prueba falla, si matan al proceso
 *                                                     con una señal, y en la corrida siguiente si murió sin poder; sin
 *                                                     diario, no mide en vez de tomar el corte corrido por el de verdad
 *   T7 GraceDeadlines_Cli_ExitCodes                — sale 1 si algo rompe y 2 si no pudo medir, y lo anota así
 *   T8 GraceDeadlines_Clock_BehavesLikeDate        — el reloj corrido: Date() sin new da texto y las fechas de Node
 *                                                     siguen siendo Date
 *   T9 GraceDeadlines_Cli_CutByATimeout_NotMeasured — cortada por un tope de la noche, la anota como no medida y deja
 *                                                     el árbol como estaba
 *   T10 GraceDeadlines_TempPathWithSpaces_StillMeasures — con la carpeta temporal en una ruta con espacios, mide igual
 *   T13 GraceDeadlines_ClockAhead_NeverTouchesTheMachine — con el reloj adelantado, nada se escribe ni se borra en el
 *                                                     estado de la máquina: cada suite tiene su cuenta de prueba
 *
 * 🔴 Falla con: una prueba de una regla con fecha de arranque que lee la fecha del día (main rojo el 3/12, por
 *    EXEMPT_REASON_FROM): la herramienta tiene que nombrarla una semana antes. Y con el `date` del shell sin adelantar.
 * stable-data: las fechas de juguete van en 2030 y `hoy` se pasa a mano; el reloj real sólo se usa para adelantarlo.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const G = require(path.join(__dirname, '..', 'tools', 'grace-deadlines.js'));
const ROOT = path.join(__dirname, '..', '..');

function repoDeJuguete(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-toy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const escribir = (rel, texto) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), texto); };
  escribir('scripts/lib/toy-rule.js', [
    "'use strict';",
    '// la regla de juguete: avisa hasta esta fecha y frena desde ella',
    "const TOY_FROM = '2030-01-10';",
    "const API_VERSION = '2030-01-08';",
    'const frena = (hoy) => hoy >= TOY_FROM;',
    'module.exports = { TOY_FROM, frena };',
    '',
  ].join('\n'));
  // usa la fecha del día: la bomba
  escribir('scripts/tests/toy-rule-today.test.js', [
    "const test = require('node:test'); const assert = require('node:assert');",
    "const R = require('../lib/toy-rule.js');",
    "test('avisa y no frena', () => assert.strictEqual(R.frena(new Date().toISOString().slice(0, 10)), false));",
    '',
  ].join('\n'));
  // fija la fecha: un caso antes y otro después del corte
  escribir('scripts/tests/toy-rule-fixed.test.js', [
    "const test = require('node:test'); const assert = require('node:assert');",
    "const R = require('../lib/toy-rule.js');",
    "test('antes avisa, desde el corte frena', () => { assert.strictEqual(R.frena('2030-01-09'), false); assert.strictEqual(R.frena('2030-01-10'), true); });",
    '',
  ].join('\n'));
  // la bomba en el shell: compara el `date` del día con el corte que lee de toy-rule.js
  escribir('scripts/tests/toy-rule-shell.test.sh', [
    '#!/bin/bash',
    "CORTE=$(node -p \"require('../lib/toy-rule.js').TOY_FROM\")",
    'HOY=$(date -u +%Y-%m-%d)',
    'if [[ "$HOY" < "$CORTE" ]]; then echo ok; exit 0; else echo "frena el $HOY"; exit 1; fi',
    '',
  ].join('\n'));
  // rota con cualquier reloj (a esta máquina le falta algo): no es del plazo
  escribir('scripts/tests/toy-rule-broken.test.js', [
    "const test = require('node:test'); const assert = require('node:assert');",
    "const R = require('../lib/toy-rule.js');",
    "test('rota siempre', () => assert.ok(R.TOY_FROM && false));",
    '',
  ].join('\n'));
  // rompe por cuánto se corrió el reloj, no por el corte: mira la fecha de su propio archivo (el reloj no la adelanta)
  escribir('scripts/tests/toy-rule-age.test.js', [
    "const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs');",
    "const R = require('../lib/toy-rule.js');",
    "test('archivo reciente', () => assert.ok(R.TOY_FROM && Date.now() - fs.statSync(__filename).mtimeMs < 86400000));",
    '',
  ].join('\n'));
  // no la alcanza: no nombra la regla
  escribir('scripts/tests/other.test.js', "require('node:test')('otra', () => {});\n");
  escribir('scripts/tests/suites.json', JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/toy-rule-today.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/toy-rule-fixed.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/toy-rule-shell.test.sh', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/toy-rule-broken.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/toy-rule-age.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/other.test.js', requiere: [] },
  ], semanales: [] }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

test('T1 GraceDeadlines_List_FindsTheCoreDeadlines — encuentra los plazos de verdad del núcleo', () => {
  const p = G.plazos(ROOT);
  const nombres = p.map((x) => x.nombre);
  for (const n of ['EXEMPT_REASON_FROM', 'STRICT_EVIDENCE_FROM', 'EVIDENCE_BOUND_FROM', 'INTENT_NOTICE_UNTIL']) assert.ok(nombres.includes(n), `falta ${n}`);
  const e = p.find((x) => x.nombre === 'EXEMPT_REASON_FROM');
  assert.strictEqual(e.archivo, 'scripts/ci/tycon-ci-gate.js');
  assert.match(e.regla, /exención sin su razón/);
  assert.ok(!nombres.some((n) => /VERSION/.test(n)), 'una versión de API no es un plazo');
  assert.ok(p.every((x) => !/(^|\/)tests?\//.test(x.archivo)), 'las pruebas no tienen plazos');
});

// 🔴 Falla con: la fecha que sólo se anuncia vuelve a medirse (la noche corre por ella 190 pruebas y se corta por tiempo), sale
//    de la lista, o la excepción se ensancha y tapa la que prende los productos u otra con un nombre parecido.
test('T12 GraceDeadlines_AnnouncedDate_ListedAndNotMeasured — la prevista se lista y no se mide; la que prende los productos, sí', async (t) => {
  const dir = repoDeJuguete(t);
  const nombres = ['MODES_FROM_PRODUCTS', 'MODES_PLANNED_PRODUCTS', 'MODES_PLANNED_PRODUCTS_FROM'];
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'toy-launch.js'), nombres.map((n) => `const ${n} = '2030-01-05';\n`).join(''));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  assert.deepStrictEqual(G.plazos(dir).map((x) => x.nombre).sort(), [...nombres, 'TOY_FROM']);
  const r = await G.revisar({ root: dir, hoy: '2030-01-01', dias: 7 });
  assert.deepStrictEqual(r.plazos.map((x) => x.nombre).sort(), ['MODES_FROM_PRODUCTS', 'MODES_PLANNED_PRODUCTS_FROM']);
});

// 🔴 Falla con: el programa se toma a sí mismo por un corte sin reponer (la fecha lejana es una constante suya) y no mide
//    nada; o, para no verse, saltea su archivo entero. Con una copia: `check` corre fechas en el árbol de verdad.
test('T11 GraceDeadlines_ItsOwnFile_IsNotAMovedCutoff — su propia constante no cuenta, y un corte corrido ahí sí', (t) => {
  const dir = repoDeJuguete(t);
  const copia = path.join(dir, 'scripts', 'tools', 'grace-deadlines.js');
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'tools', 'grace-deadlines.js'), copia);
  execFileSync('git', ['add', '-A'], { cwd: dir });
  assert.deepStrictEqual(G.cortesSinReponer(dir), []);
  fs.appendFileSync(copia, "const TOY_FROM = '9999-12-31';\n");
  assert.match(G.cortesSinReponer(dir).join(), /^scripts\/tools\/grace-deadlines\.js:\d+ \(TOY_FROM\)$/);
});

test('T2 GraceDeadlines_Check_NamesWhatBreaks — nombra las suites que usan la fecha del día, en Node y en el shell', async (t) => {
  const dir = repoDeJuguete(t);
  assert.deepStrictEqual(G.plazos(dir).map((x) => [x.nombre, x.fecha]), [['TOY_FROM', '2030-01-10']]);
  const r = await G.revisar({ root: dir, hoy: '2030-01-05', dias: 7, jobs: 2 });
  assert.strictEqual(r.reloj, '2030-01-11', 'el día siguiente al corte');
  assert.strictEqual(r.plazos.length, 1);
  assert.strictEqual(r.plazos[0].suites, 5, 'las cinco que nombran la regla; la otra no');
  assert.deepStrictEqual(r.plazos[0].rompen.sort(), ['tests/toy-rule-shell.test.sh', 'tests/toy-rule-today.test.js'], 'ni la rota con cualquier reloj ni la que rompe por cuánto se corrió el reloj son del plazo');
  assert.deepStrictEqual(r.sinMedir.sort(), ['tests/toy-rule-age.test.js', 'tests/toy-rule-broken.test.js'], 'las que rompen igual quedan no medidas, no verdes');
  assert.deepStrictEqual(r.combinadas, []);
});

test('T3 GraceDeadlines_Check_OutsideTheWindow — un plazo fuera de la ventana no corre nada', async (t) => {
  const dir = repoDeJuguete(t);
  const r = await G.revisar({ root: dir, hoy: '2030-01-01', dias: 7 });
  assert.deepStrictEqual(r, { hoy: '2030-01-01', hasta: '2030-01-08', reloj: null, plazos: [], combinadas: [], sinMedir: [] });
  const vencido = await G.revisar({ root: dir, hoy: '2030-01-11', dias: 7 });
  assert.deepStrictEqual(vencido.plazos, [], 'uno ya vencido tampoco');
  const deHoy = await G.revisar({ root: dir, hoy: '2030-01-10', dias: 7 });
  assert.deepStrictEqual(deHoy.plazos, [], 'el de hoy ya rige: lo miden las suites de la noche con el reloj de verdad');
});

test('T4 GraceDeadlines_Into_TheNightlyReport — lo anota en el reporte de las suites nocturnas sin pisar lo demás', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-rep-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rep = path.join(dir, 'ultimo-suites.json');
  fs.writeFileSync(rep, JSON.stringify({ kind: 'bash-tests', failures: ['a.test.js', 'plazo:VIEJO'], motivos: { 'a.test.js': 'x', 'plazo:VIEJO': 'y' }, ran: ['a.test.js'] }));
  const r = { reloj: '2030-01-11', plazos: [
    { nombre: 'TOY_FROM', fecha: '2030-01-10', archivo: 'scripts/lib/toy-rule.js', linea: 3, rompen: ['tests/toy-rule-today.test.js'] },
    { nombre: 'OTRO_FROM', fecha: '2030-01-09', archivo: 'scripts/lib/otro.js', linea: 1, rompen: [] },
  ] };
  G.anotar(rep, r, null);
  const d = JSON.parse(fs.readFileSync(rep, 'utf8'));
  assert.deepStrictEqual(d.failures, ['a.test.js', 'plazo:TOY_FROM'], 'el plazo que rompe, sin el de ayer ni el que no rompe');
  assert.match(d.motivos['plazo:TOY_FROM'], /vence el 2030-01-10 .*toy-rule\.js:3.*2030-01-11.*toy-rule-today\.test\.js/);
  assert.strictEqual(d.motivos['a.test.js'], 'x');
  assert.deepStrictEqual(d.ran, ['a.test.js']);
  // no pudo medir: no medido, nunca verde
  G.anotar(rep, null, 'sin suites.json');
  const n = JSON.parse(fs.readFileSync(rep, 'utf8'));
  assert.ok(n.failures.includes('plazo:no-medido') && n.unmeasured.includes('plazo:no-medido'));
  assert.match(n.motivos['plazo:no-medido'], /^no medida: /);
});

// una regla más, que la suite alcanza a dos niveles (suite → toy-top → toy-mid → toy-deep): el alcance de un nivel no la ve
function conSegundoPlazo(dir) {
  const escribir = (rel, texto) => fs.writeFileSync(path.join(dir, rel), texto);
  escribir('scripts/lib/toy-deep.js', "'use strict';\n// avisa hasta esta fecha\nconst DEEP_UNTIL = '2030-01-12';\nmodule.exports = { avisa: (hoy) => hoy < DEEP_UNTIL };\n");
  escribir('scripts/lib/toy-mid.js', "module.exports = require('./toy-deep.js');\n");
  escribir('scripts/lib/toy-top.js', "module.exports = require('./toy-mid.js');\n");
  escribir('scripts/tests/toy-two.test.js', [
    "const test = require('node:test'); const assert = require('node:assert');",
    "const R = require('../lib/toy-rule.js'); const T = require('../lib/toy-top.js');",
    "test('fija la regla de juguete y lee el día para la otra', () => { assert.strictEqual(R.frena('2030-01-09'), false); assert.ok(T.avisa(new Date().toISOString().slice(0, 10))); });",
    '',
  ].join('\n'));
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'scripts/tests/suites.json'), 'utf8'));
  s.diarias.push({ raiz: 'arnes', ruta: 'tests/toy-two.test.js', requiere: [] });
  escribir('scripts/tests/suites.json', JSON.stringify(s));
  execFileSync('git', ['add', '-A'], { cwd: dir });
}

test('T5 GraceDeadlines_TwoDeadlines_EachItsOwn — con dos plazos, cada rota va al suyo', async (t) => {
  const dir = repoDeJuguete(t);
  conSegundoPlazo(dir);
  const r = await G.revisar({ root: dir, hoy: '2030-01-05', dias: 7, jobs: 3, yaRojas: ['toy-rule-shell.test.sh'] });
  assert.strictEqual(r.reloj, '2030-01-13');
  const de = (n) => r.plazos.find((p) => p.nombre === n);
  assert.deepStrictEqual(de('DEEP_UNTIL').rompen, ['tests/toy-two.test.js'], 'la suite llega a la regla por dos niveles: igual es suya');
  assert.deepStrictEqual(de('TOY_FROM').rompen, ['tests/toy-rule-today.test.js'], 'la otra no es de este plazo, y la que ya daba rojo de noche no se mira');
  assert.deepStrictEqual(r.combinadas, []);
});

/** Un proceso que corre los cortes y se manda `senal` a sí mismo, con algo que lo mantiene vivo, como una suite que corre. */
const hijoQueSeMata = (dir, senal) => spawnSync(process.execPath, ['-e', `
  const G = require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'grace-deadlines.js'))});
  const [p] = G.plazos(${JSON.stringify(dir)});
  G.conCortesCorridos(${JSON.stringify(dir)}, [p], () => { setInterval(() => {}, 1000); process.kill(process.pid, '${senal}'); return new Promise(() => {}); });
`], { encoding: 'utf8', timeout: 30000 });
// Lo que sí pasa en Windows con un corte (queda el diario y la corrida siguiente repone) lo mide T6 también ahí.
const SIN_SENAL_DE_CIERRE = process.platform === 'win32'
  && "NO MEDIDO en Windows: no tiene una señal de cierre que el proceso pueda atender (kill('SIGTERM') lo termina sin limpiar, como SIGKILL); lo que sí pasa ahí lo mide T6";

test('T6 GraceDeadlines_MovedCutoffs_AlwaysRestored — los cortes corridos siempre vuelven', async (t) => {
  const dir = repoDeJuguete(t);
  const regla = path.join(dir, 'scripts/lib/toy-rule.js');
  const original = fs.readFileSync(regla, 'utf8');
  const [plazo] = G.plazos(dir);
  // la prueba falla adentro: vuelve igual
  await assert.rejects(G.conCortesCorridos(dir, [plazo], async () => { assert.match(fs.readFileSync(regla, 'utf8'), /'9999-12-31'/); throw new Error('adentro'); }), /adentro/);
  assert.strictEqual(fs.readFileSync(regla, 'utf8'), original, 'con un error adentro');
  const diario = path.join(fs.realpathSync(dir), '.git', 'grace-deadlines-restore.json');
  assert.ok(!fs.existsSync(diario), 'sin diario después');
  // un proceso que corre los cortes y se mata con SIGKILL, que no se atiende: queda el diario
  hijoQueSeMata(dir, 'SIGKILL');
  assert.match(fs.readFileSync(regla, 'utf8'), /'9999-12-31'/, 'SIGKILL no se atiende: el corte queda corrido');
  assert.ok(fs.existsSync(diario), 'y queda el diario');
  assert.strictEqual(G.reponerPendiente(dir).length, 1, 'la corrida siguiente lo repone');
  assert.strictEqual(fs.readFileSync(regla, 'utf8'), original);
  // sin diario no adivina: no mide
  fs.writeFileSync(regla, original.replace("'2030-01-10'", "'9999-12-31'"));
  await assert.rejects(G.revisar({ root: dir, hoy: '2030-01-05', dias: 7 }), /sin reponer y sin diario: scripts\/lib\/toy-rule\.js:3 \(TOY_FROM\)/);
});

test('T6b GraceDeadlines_MovedCutoffs_SigtermRestoresBeforeExit — con una señal que se atiende, vuelve antes de salir', { skip: SIN_SENAL_DE_CIERRE }, (t) => {
  const dir = repoDeJuguete(t);
  const regla = path.join(dir, 'scripts/lib/toy-rule.js');
  const original = fs.readFileSync(regla, 'utf8');
  const term = hijoQueSeMata(dir, 'SIGTERM');
  assert.strictEqual(term.status, 143, term.stderr);
  assert.strictEqual(fs.readFileSync(regla, 'utf8'), original, 'con SIGTERM vuelve antes de salir');
  assert.ok(!fs.existsSync(path.join(fs.realpathSync(dir), '.git', 'grace-deadlines-restore.json')), 'y sin diario: ya volvió');
});

test('T7 GraceDeadlines_Cli_ExitCodes — sale 1 si algo rompe y 2 si no pudo medir', (t) => {
  const dir = repoDeJuguete(t);
  const rep = path.join(dir, 'rep.json');
  fs.writeFileSync(rep, JSON.stringify({ failures: [], ran: [] }));
  const cli = (args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'grace-deadlines.js'), ...args], { encoding: 'utf8', timeout: 300000 });
  const uno = cli(['check', '--root', dir, '--today', '2030-01-05', '--days', '7', '--into', rep, '--jobs', '3']);
  assert.strictEqual(uno.status, 1, uno.stderr);
  const d = JSON.parse(fs.readFileSync(rep, 'utf8'));
  assert.deepStrictEqual(d.failures.sort(), ['plazo:TOY_FROM', 'plazo:sin-medir']);
  assert.deepStrictEqual(d.unmeasured, ['plazo:sin-medir']);
  assert.match(d.motivos['plazo:sin-medir'], /^no medida: .*toy-rule-broken/);
  fs.rmSync(path.join(dir, 'scripts/tests/suites.json'));
  const dos = cli(['check', '--root', dir, '--today', '2030-01-05', '--days', '7', '--into', rep]);
  assert.strictEqual(dos.status, 2, dos.stdout);
  const n = JSON.parse(fs.readFileSync(rep, 'utf8'));
  assert.ok(n.failures.includes('plazo:no-medido') && n.unmeasured.includes('plazo:no-medido'), 'no pudo medir: no medido, nunca verde');
});

test('T9 GraceDeadlines_Cli_CutByATimeout_NotMeasured — cortada por un tope, queda no medida y el árbol como estaba', { skip: SIN_SENAL_DE_CIERRE }, async (t) => {
  const dir = repoDeJuguete(t);
  // una suite lenta de la regla: el tope llega mientras corre
  fs.writeFileSync(path.join(dir, 'scripts/tests/toy-slow.test.js'), "require('../lib/toy-rule.js'); require('node:test')('lenta', () => new Promise((r) => setTimeout(r, 20000)));\n");
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'scripts/tests/suites.json'), 'utf8'));
  s.diarias.push({ raiz: 'arnes', ruta: 'tests/toy-slow.test.js', requiere: [] });
  fs.writeFileSync(path.join(dir, 'scripts/tests/suites.json'), JSON.stringify(s));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  const rep = path.join(dir, 'rep.json');
  fs.writeFileSync(rep, JSON.stringify({ failures: [], ran: [] }));
  const regla = path.join(dir, 'scripts/lib/toy-rule.js');
  const original = fs.readFileSync(regla, 'utf8');
  const hijo = require('child_process').spawn(process.execPath, [path.join(__dirname, '..', 'tools', 'grace-deadlines.js'), 'check', '--root', dir,
    '--today', '2030-01-05', '--days', '7', '--into', rep, '--jobs', '7'], { stdio: 'ignore' });
  const fin = new Promise((res) => hijo.on('close', (code) => res(code)));
  await new Promise((res) => setTimeout(res, 3000));
  hijo.kill('SIGTERM');
  assert.strictEqual(await fin, 143);
  const d = JSON.parse(fs.readFileSync(rep, 'utf8'));
  assert.ok(d.failures.includes('plazo:no-medido') && d.unmeasured.includes('plazo:no-medido'), 'cortada: no medida, nunca verde');
  assert.match(d.motivos['plazo:no-medido'], /cortada por SIGTERM/);
  assert.strictEqual(fs.readFileSync(regla, 'utf8'), original, 'el árbol como estaba');
});

test('T10 GraceDeadlines_TempPathWithSpaces_StillMeasures @ficha-T-2125 — con la carpeta temporal en una ruta con espacios, mide igual', async (t) => {
  // 🔴 mutación: la ruta del reloj va sin comillas en NODE_OPTIONS (Node la corta en el espacio), o con comillas y sin
  // escapar la barra invertida (Node la borra): ninguna suite de Node arranca y quedan todas sin medir
  const dir = repoDeJuguete(t);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-tmp-'));
  const temporal = path.join(base, process.platform === 'win32' ? 'casa con espacio' : 'casa con espacio\\y barra');
  fs.mkdirSync(temporal);
  // lo que NODE_OPTIONS ya traía llega a la suite: sin eso, ésta rompe con cualquier reloj y queda sin medir
  fs.appendFileSync(path.join(dir, 'scripts/tests/toy-rule-fixed.test.js'), "test('opciones', () => assert.match(process.env.NODE_OPTIONS, /--no-deprecation --require/));\n");
  const antes = ['TMPDIR', 'TMP', 'TEMP', 'NODE_OPTIONS'].map((k) => [k, process.env[k]]);
  for (const k of ['TMPDIR', 'TMP', 'TEMP']) process.env[k] = temporal;
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --no-deprecation`.trim();
  t.after(() => {
    for (const [k, v] of antes) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(base, { recursive: true, force: true });
  });
  const r = await G.revisar({ root: dir, hoy: '2030-01-05', dias: 7, jobs: 2 });
  assert.deepStrictEqual(r.plazos[0].rompen.sort(), ['tests/toy-rule-shell.test.sh', 'tests/toy-rule-today.test.js']);
  assert.deepStrictEqual(r.sinMedir.sort(), ['tests/toy-rule-age.test.js', 'tests/toy-rule-broken.test.js']);
});

// 🔴 Falla con: las suites corren con la cuenta de quien mide, o la recuperan al cambiar su carpeta temporal (ahí el cambio
//    de casa de las pruebas no vale). Con el reloj días adelante, preguntar si la persona está ausente borra su marca de
//    verdad por vencida y anota en su registro (T-2742). O con una cuenta suya cuya marca lleva la hora de verdad: ya
//    venció, y la prueba que abre una ejecución espera a que una persona elija y queda «sin medir».
// La cuenta «de la máquina» es de mentira, también si el caso da rojo: un arranque cambia la base de usuarios.
test('T13 GraceDeadlines_ClockAhead_NeverTouchesTheMachine @ficha-T-2742 — con el reloj adelantado, el estado de la máquina queda igual', (t) => {
  const dir = repoDeJuguete(t);
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'grace-machine-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const maquina = path.join(raiz, 'maquina');
  const estado = path.join(maquina, '.tycon', 'state');
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'owner-away.json'), JSON.stringify({ setAt: new Date().toISOString(), quien: 's', frase: 'me voy' }));
  fs.writeFileSync(path.join(estado, 'gates.log'), '{"name":"de antes"}\n');
  const arranque = path.join(raiz, 'maquina.js');
  fs.writeFileSync(arranque, "const os = require('os'); const de = os.userInfo; os.userInfo = (...a) => ({ ...de.apply(os, a), homedir: require('path').join(__dirname, 'maquina') });\n");
  const foto = () => fs.readdirSync(maquina, { recursive: true }).map(String).sort()
    .map((f) => { const p = path.join(maquina, f); return [f, fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null]; });
  const antes = foto();
  // lo que hace una prueba que abre una ejecución: pregunta si la persona está (eso borra una marca vencida) y anota
  // texto fijo: dónde está el arnés de verdad va al lado, como dato
  fs.writeFileSync(path.join(dir, 'scripts/lib/toy-harness.json'), JSON.stringify({ scripts: path.join(ROOT, 'scripts') }));
  fs.writeFileSync(path.join(dir, 'scripts/lib/toy-touch.js'), [
    "const L = (n) => require(require('path').join(require('./toy-harness.json').scripts, n));",
    "const cuenta = L('lib/real-home.js').casaDeLaCuenta();",
    "const estado = L('setup/harness/tycon-home.js').stateDir(cuenta);",
    "const ausente = L('lib/work-mode-choice.js').sinPersonaDe({ casa: cuenta, sesion: 's-1' }) === 'owner-away';",
    "require('fs').mkdirSync(estado, { recursive: true });",
    "require('fs').appendFileSync(require('path').join(estado, 'gates.log'), 'de la prueba\\n');",
    'process.exitCode = ausente ? 0 : 3;',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'scripts/tests/toy-account.test.js'), [
    "const test = require('node:test'); const assert = require('node:assert'); const path = require('path');",
    "require('../lib/toy-rule.js');",
    "const correr = (env) => require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'lib', 'toy-touch.js')], { env: { ...process.env, ...env } }).status;",
    "test('la persona no está', () => assert.strictEqual(correr({}), 0));",
    "test('tampoco con otra carpeta temporal', () => {",
    "  const otra = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'otra-'));",
    '  assert.strictEqual(correr({ TMPDIR: otra, TEMP: otra, TMP: otra }), 0);',
    '});',
    // sin la variable, o con una cuenta que todavía no existe: una vacía, donde la persona está (sale 3), nunca la de la máquina
    "test('sin la variable, una vacía', () => assert.strictEqual(correr({ TYCON_TEST_ACCOUNT_HOME: '' }), 3));",
    "test('una que todavía no existe', () => assert.strictEqual(correr({ TYCON_TEST_ACCOUNT_HOME: path.join(require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'sin-')), 'nueva') }), 3));",
    "test('una que es un enlace a otra carpeta', () => {",
    "  const fs = require('fs'); const t = fs.mkdtempSync(path.join(require('os').tmpdir(), 'enlace-'));",
    "  for (const d of ['sub', 'lejos', 'lejos/cuenta']) fs.mkdirSync(path.join(t, d));",
    "  fs.symlinkSync(path.join(t, 'lejos', 'cuenta'), path.join(t, 'sub', 'cuenta'), 'junction');",
    "  assert.strictEqual(correr({ TYCON_TEST_ACCOUNT_HOME: path.join(t, 'sub', 'cuenta') }), 3);",
    '});',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'scripts/tests/suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/toy-account.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/toy-rule-today.test.js', requiere: [] },
  ], semanales: [] }));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  const rep = path.join(raiz, 'rep.json');
  // suelta, y con el cambio de casa ya cargado antes que el reloj, como cuando la lanza una suite
  const pide = (f) => `--require "${f.replace(/\\/g, '/')}"`;
  const cambio = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js');
  for (const [como, opciones] of [['suelta', pide(arranque)], ['con el cambio de casa antes', `${pide(arranque)} ${pide(cambio)}`]]) {
    fs.writeFileSync(rep, JSON.stringify({ failures: [], ran: [] }));
    const env = { ...process.env, NODE_OPTIONS: opciones };
    delete env.TYCON_TEST_ACCOUNT_HOME;
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'grace-deadlines.js'), 'check', '--root', dir,
      '--today', '2030-01-05', '--days', '7', '--into', rep, '--jobs', '2'], { encoding: 'utf8', timeout: 120000, env });
    assert.deepStrictEqual(foto(), antes, `${como}: ni la marca, ni el registro, ni nada nuevo en la carpeta de la máquina`);
    assert.strictEqual(r.status, 1, `${como}: ${r.stderr}`);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(rep, 'utf8')).failures, ['plazo:TOY_FROM'], `${como}: la que mira su cuenta mide, y la que rompe el plazo se sigue nombrando`);
  }
});

// 🔴 Falla con: la suite deja en su carpeta temporal algo que no se puede borrar y la herramienta se muere ahí: sale 1, como si
//    un plazo rompiera, no anota nada en el reporte y puede dejar los cortes corridos.
test('T14 GraceDeadlines_UndeletableLeftover_StillMeasures — lo que no se puede borrar no corta la medición', {
  skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'chmod no saca el permiso acá' }, (t) => {
  const dir = repoDeJuguete(t);
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-locked-'));
  t.after(() => { spawnSync('chmod', ['-R', 'u+rwx', temporal]); fs.rmSync(temporal, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(dir, 'scripts/tests/toy-locked.test.js'), [
    "const fs = require('fs'); const path = require('path'); require('../lib/toy-rule.js');",
    "require('node:test')('deja una carpeta cerrada', () => { const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cerrada-')); fs.writeFileSync(path.join(d, 'x'), ''); fs.chmodSync(d, 0o500); });",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'scripts/tests/suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/toy-locked.test.js', requiere: [] },
  ], semanales: [] }));
  execFileSync('git', ['add', '-A'], { cwd: dir });
  const rep = path.join(dir, 'rep.json');
  fs.writeFileSync(rep, JSON.stringify({ failures: [], ran: [] }));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'grace-deadlines.js'), 'check', '--root', dir, '--today', '2030-01-05', '--days', '7', '--into', rep],
    { encoding: 'utf8', timeout: 120000, env: { ...process.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /✅ TOY_FROM .* no rompen/);
  assert.match(r.stderr, /no pude borrar/, 'y lo dice');
});

test('T8 GraceDeadlines_Clock_BehavesLikeDate — el reloj corrido se porta como Date', (t) => {
  const r = G.relojAdelantado(Date.parse('2031-06-15T12:00:00Z'));
  t.after(() => fs.rmSync(r.dir, { recursive: true, force: true }));
  const out = execFileSync(process.execPath, ['--require', r.require, '-e',
    "const fs = require('fs'); console.log(JSON.stringify([typeof Date(), new Date().getUTCFullYear(), fs.statSync('.').mtime instanceof Date, new Date(0).toISOString(), Date.UTC(2000, 0, 1)]))"], { encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(out), ['string', 2031, true, '1970-01-01T00:00:00.000Z', 946684800000]);
});

// 🔴 mutación: buscar el diario en otro lugar cuando el árbol no es un repo de git.
test('T15 GraceDeadlines_OutsideARepo_NoJournal — fuera de un repo de git no hay diario: no mide y no escribe ningún archivo', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-out-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const [root, temporal] = ['arbol', 'tmp'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
  const nota = path.join(base, 'nota.txt');
  fs.writeFileSync(nota, 'como estaba\n');
  const huella = require('crypto').createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 12);
  const diario = path.join(temporal, `grace-deadlines-restore-${huella}.json`);
  fs.writeFileSync(diario, JSON.stringify({ [nota]: 'otra cosa\n' }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'grace-deadlines.js'), 'check', '--root', root, '--today', '2030-01-05'], {
    encoding: 'utf8', env: { ...process.env, TMPDIR: temporal, TMP: temporal, TEMP: temporal, GIT_CEILING_DIRECTORIES: `${base}${path.delimiter}${fs.realpathSync(base)}` } });
  assert.strictEqual(fs.readFileSync(nota, 'utf8'), 'como estaba\n');
  assert.ok(fs.existsSync(diario), 'lo que había en la temporal queda');
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no pude medir/);
});
