'use strict';
/**
 * monthly-report.test.js — el informe de un mes armado con los registros de la carpeta de estado.
 *
 * Cada prueba arma su propia casa con renglones adentro y afuera del mes; ninguna lee la casa de quien corre las pruebas.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'metrics', 'monthly-report.js');
const mr = require(GUION);

const MES = '2026-11';
const AHORA = '2026-12-05T00:00:00.000Z';
// los bordes del mes: el último instante de adentro y los dos primeros de afuera
const ANTES = '2026-10-31T23:59:59.999Z';
const PRIMERO = '2026-11-01T00:00:00.000Z';
const ULTIMO = '2026-11-30T23:59:59.999Z';
const DESPUES = '2026-12-01T00:00:00.000Z';

const jsonl = (filas) => filas.map((f) => (typeof f === 'string' ? f : JSON.stringify(f))).join('\n') + '\n';

/** Una casa con los registros dados (`nombre → renglones`) y los latidos dados (`nombre → contenido`). */
function casaNueva(t, registros = {}, latidos = null) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-report-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  for (const [archivo, filas] of Object.entries(registros)) fs.writeFileSync(path.join(estado, archivo), jsonl(filas));
  if (latidos) {
    fs.mkdirSync(path.join(estado, 'dashboard'));
    for (const [archivo, d] of Object.entries(latidos)) fs.writeFileSync(path.join(estado, 'dashboard', archivo), typeof d === 'string' ? d : JSON.stringify(d));
  }
  return { casa, estado };
}

const freno = (ts, nombre, regla, veredicto, sha256) => ({ ts, freno: nombre, regla, veredicto, ...(sha256 ? { sha256 } : {}) });
const FRENOS = [
  freno(ANTES, 'safety-guard', 'GIT-C1', 'bloqueo', 'h-octubre'),
  freno(PRIMERO, 'safety-guard', 'GIT-C1', 'bloqueo', 'h-nunca'),                    // no se repite
  freno('2026-11-05T10:00:00Z', 'safety-guard', 'ESC-C3', 'bloqueo', 'h-firma'),
  freno('2026-11-05T10:01:00Z', 'safety-guard', 'ESC-C3', 'escape', 'h-firma'),      // pasó después con firma
  freno('2026-11-06T10:00:00Z', 'test-scope-guard', 'suite-completa', 'bloqueo', 'h-sola'),
  freno('2026-11-06T10:01:00Z', 'test-scope-guard', 'suite-completa', 'paso', 'h-sola'), // pasó después sin firma
  freno('2026-11-07T10:00:00Z', 'test-scope-guard', 'suite-completa', 'bloqueo'),    // sin huella
  freno('2026-11-08T10:00:00Z', 'test-scope-guard', 'suite-completa', 'escape', 'h-escape'),
  freno('2026-11-09T10:00:00Z', 'push-referencia-fantasma', 'referencia-fantasma', 'aviso', 'h-aviso'),
  freno(ULTIMO, 'safety-guard', 'GIT-C1', 'bloqueo', 'h-ultimo'),                    // no se repite
  freno(DESPUES, 'safety-guard', 'GIT-C1', 'bloqueo', 'h-diciembre'),
  freno('2026-12-02T10:00:00Z', 'safety-guard', 'GIT-C1', 'escape', 'h-diciembre'),
  { freno: 'safety-guard', regla: 'GIT-C1', veredicto: 'bloqueo', sha256: 'h-sin-fecha' },
];
const GATES = [
  { ts: ANTES, name: 'story-gate', status: 'blocked' },
  { ts: PRIMERO, name: 'story-gate', status: 'blocked' },
  { ts: '2026-11-10T10:00:00Z', name: 'story-gate', status: 'ok' },
  { ts: '2026-11-11T10:00:00Z', name: 'ledger-visible', action: 'bloqueo' },
  { ts: '2026-11-12T10:00:00Z', name: 'solo-ok', status: 'ok' },
  { ts: ULTIMO, name: 'story-gate', status: 'blocked' },
  { ts: DESPUES, name: 'story-gate', status: 'blocked' },
];
const FIRMAS = [
  { ts: ANTES, signature: 'save', via: 'relay', delegated: true },
  { ts: PRIMERO, signature: 'save', via: 'window', delegated: false },
  { ts: '2026-11-10T10:00:00Z', signature: 'save', via: 'delegation', delegated: true },
  { ts: ULTIMO, signature: 'extra-round', via: 'window', delegated: false },                 // la misma vía en otra firma
  { ts: DESPUES, signature: 'extra-round', via: 'relay', delegated: true },
];
const BYPASS = [
  { ts: ANTES, type: 'FULL_SUITE_RUN', command: 'npm test --prefix acme-octubre' },
  { ts: PRIMERO, type: 'FULL_SUITE_RUN', command: 'npm test --prefix acme-secreto' },
  { ts: '2026-11-10T10:00:00Z', type: 'SESSION_GUARD_OK', command: 'git push acme-secreto' },
  { ts: '2026-11-11T10:00:00Z', type: 'borrar todo acme-secreto', command: 'x' },      // no es una constante: «otro»
  { ts: ULTIMO, type: 'FULL_SUITE_RUN', command: 'npm test --prefix acme-secreto' },
  { ts: DESPUES, type: 'FULL_SUITE_RUN', command: 'npm test --prefix acme-diciembre' },
  'no es json',
];
const FALLAS = [
  `[${ANTES}] safety-guard FAILED OPEN: de octubre`,
  `[${PRIMERO}] on-bash-write-gate FAILED OPEN: SyntaxError`,
  '[2026-11-10T10:01:00.000Z] safety-guard ERR-FAIL-OPEN: no pude leer',
  '[2026-11-10T10:02:00.000Z] on-bash-write-gate FAILED CLOSED: algo',
  '[2026-11-10T10:03:00.000Z] un-control: no pude leer su lista',
  '[2026-11-10T10:03:30.000Z] safety-guard FAILED OPEN: otra',
  '[2026-11-10T10:04:00.000Z] safety-guard LENTO: tardó 12 s, con un tope de 20 s',
  `[${ULTIMO}] session-cap-guard FRENÓ POR FALLA: no pude contar`,
  `[${DESPUES}] safety-guard FAILED OPEN: de diciembre`,
];
const LATIDOS = {
  'metrics-2026-10-31-acme-8-8-aaaaaaa.json': { ts: ANTES, story_id: '8.8' },
  'metrics-2026-11-01-acme-1-2-bbbbbbb.json': { ts: PRIMERO, story_id: '1.2' },
  'metrics-2026-11-15-acme-adhoc-ccccccc.json': { ts: '2026-11-15T10:00:00.000Z', story_id: null },
  'metrics-2026-11-30-acme-3-4-ddddddd.json': { ts: ULTIMO, story_id: '3.4' },
  'metrics-2026-12-01-acme-9-9-eeeeeee.json': { ts: DESPUES, story_id: '9.9' },
  'metrics-2026-11-20-acme-roto-fffffff.json': '{ no es json',
  'otra-cosa.json': { ts: '2026-11-15T10:00:00.000Z', story_id: '7.7' },
};

/** La casa con todos los registros, y el informe de noviembre. */
function casaCompleta(t) {
  const c = casaNueva(t, { 'frenos.jsonl': FRENOS, 'gates.log': GATES, 'signatures.jsonl': FIRMAS, 'bypass.log': BYPASS }, LATIDOS);
  fs.writeFileSync(path.join(c.estado, 'hook-errors.log'), FALLAS.join('\n') + '\n');
  return c;
}
const sinModelo = () => ({ model: null });
const informeDe = (casa, mes = MES) => mr.informe({ home: casa, mes, ahora: AHORA, modelOf: sinModelo });
const numero = (md, n) => md.split('\n').find((l) => l.startsWith(`${n}. `));

const correr = (casa, args = []) => spawnSync(process.execPath, [GUION, '--home', casa, ...args], { cwd: casa, encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEMP_SWEEP: '0', TYCON_PRODUCTION_AUTOINSTALL: '0' } });
// cada ruta relativa con `/`, también en Windows (readdirSync las da con `\`)
const contenido = (d) => fs.readdirSync(d, { recursive: true }).map((f) => f.split(path.sep).join('/')).sort().map((f) => {
  const p = path.join(d, f);
  return fs.statSync(p).isFile() ? `${f}:${fs.readFileSync(p, 'base64')}` : `${f}/`;
});

// 🔴 Falla con: un bloqueo de otro mes contado, una marca en la columna de otra, o los bloqueos de un freno en otro.
test('MonthlyReport_Frenos_BloqueosYSusMarcas', (t) => {
  const { casa } = casaCompleta(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.frenos, {
    bloqueos: 5, noSeRepitieron: 2, pasaronConFirma: 1, pasaronSinFirma: 1, sinHuella: 1,
    porFreno: [{ freno: 'safety-guard', bloqueos: 3 }, { freno: 'test-scope-guard', bloqueos: 2 }],
  });
  assert.strictEqual(numero(r.md, 1), '1. **Frenos que frenaron: 5 bloqueo(s).** No se repitieron: 2. Pasaron después con firma: 1. Pasaron después sin firma: 1. Sin huella para seguirlos: 1. Por freno: safety-guard 3, test-scope-guard 2.');
});

// 🔴 Falla con: un control que no frenó listado en rojo, un rojo por `action` sin contar, o uno de otro mes contado.
test('MonthlyReport_Pipeline_ControlesEnRojoPorControl', (t) => {
  const { casa } = casaCompleta(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.pipeline, { enRojo: 3, porControl: [{ control: 'ledger-visible', enRojo: 1 }, { control: 'story-gate', enRojo: 2 }] });
  assert.strictEqual(numero(r.md, 2), '2. **Controles del pipeline en rojo: 3.** Por control: ledger-visible 1, story-gate 2.');
});

// 🔴 Falla con: una firma de otro mes contada, una delegada contada como de la persona, o las vías sin sumar entre firmas.
test('MonthlyReport_Firmas_TotalViasYDelegadas', (t) => {
  const { casa } = casaCompleta(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.firmas, { total: 3, delegadas: 1, porVia: { window: 2, delegation: 1 } });
  assert.strictEqual(numero(r.md, 3), '3. **Firmas: 3, de las cuales 1 delegada(s).** Por vía: delegation 1, window 2.');
});

// 🔴 Falla con: los escapes de un registro sumados a los del otro, un renglón de bypass.log de otro mes contado, un tipo
//    sin forma de constante impreso tal cual, o un comando o una huella de los registros en el informe.
test('MonthlyReport_Escapes_PorFrenoYPorTipo_SinContenido', (t) => {
  const { casa } = casaCompleta(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.escapes.frenos, { total: 2, porFrenoYRegla: [
    { freno: 'safety-guard', regla: 'ESC-C3', escapes: 1 }, { freno: 'test-scope-guard', regla: 'suite-completa', escapes: 1 }] });
  assert.deepStrictEqual(r.numeros.escapes.bypass, { total: 4, porTipo: { FULL_SUITE_RUN: 2, SESSION_GUARD_OK: 1, otro: 1 }, ilegibles: 1, sinFecha: 0 });
  assert.strictEqual(numero(r.md, 4), '4. **Escapes: 2 anotado(s) por los frenos; 4 en bypass.log.** Un mismo escape puede estar en los dos registros: no se suman. De los frenos, por freno y regla: safety-guard/ESC-C3 1, test-scope-guard/suite-completa 1. De bypass.log, por tipo: FULL_SUITE_RUN 2, SESSION_GUARD_OK 1, otro 1. 1 ilegible(s), aparte.');
  const todo = r.md + JSON.stringify(r.numeros);
  for (const prohibido of ['acme-secreto', 'npm test', 'git push', 'borrar todo', 'h-firma', 'h-nunca']) assert.ok(!todo.includes(prohibido), `el informe lleva «${prohibido}»`);
});

// 🔴 Falla con: una falla que frena contada como que deja pasar, una sin marca perdida, un freno lento contado como
//    falla, o una falla de otro mes contada.
test('MonthlyReport_Fallas_DejaronPasarYFrenaron', (t) => {
  const { casa } = casaCompleta(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.fallas, { total: 6, dejaronPasar: 3, frenaron: 2, sinMarca: 1 });
  assert.strictEqual(numero(r.md, 5), '5. **Fallas del propio arnés: 6.** Dejaron pasar: 3. Frenaron por la falla: 2. Sin marca: 1.');
});

// 🔴 Falla con: un latido de otro mes contado, uno sin historia contado como con historia, un archivo que no es un
//    latido contado, o uno ilegible que rompe la cuenta.
test('MonthlyReport_Merges_ConSuLatidoYConHistoria', (t) => {
  const { casa } = casaCompleta(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.merges, { total: 3, conHistoria: 2, ilegibles: 1, sinFecha: 0 });
  assert.strictEqual(numero(r.md, 6), '6. **Merges con su latido: 3, de los cuales 2 con historia.** 1 ilegible(s), aparte.');
});

// 🔴 Falla con: un latido viejo (sin `ts`) que no se cuenta aunque diga su fecha en `generated_at`, en `captured_at` o
//    en el nombre del archivo; el del primer día del mes dejado afuera; o su historia (`story`) perdida.
test('MonthlyReport_Merges_LatidosViejosConSuFechaEnOtroCampo', (t) => {
  const { casa, estado } = casaCompleta(t);
  const dash = path.join(estado, 'dashboard');
  const escribir = (f, d) => fs.writeFileSync(path.join(dash, f), JSON.stringify(d));
  escribir('metrics-viejo-a.json', { generated_at: '2026-11-10T08:00:00Z', story: 'acme-1.2' });
  escribir('metrics-viejo-b.json', { captured_at: '2026-11-01' });
  escribir('metrics-2026-11-30-acme.json', { project: 'acme' });
  escribir('metrics-2026-12-01-acme.json', { project: 'acme' });
  escribir('metrics-viejo-c.json', { project: 'acme' });
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros.merges, { total: 6, conHistoria: 3, ilegibles: 1, sinFecha: 1 });
});

// 🔴 Falla con: el primer instante del mes siguiente contado en el mes, el último instante del mes perdido, diciembre que
//    no pasa al año siguiente, o un mes que no existe aceptado.
test('MonthlyReport_CorteDelMes_UltimoInstanteAdentroPrimeroDelSiguienteAfuera', (t) => {
  assert.deepStrictEqual(mr.periodoDe('2026-11'), { desde: '2026-11-01', hasta: '2026-12-01' });
  assert.deepStrictEqual(mr.periodoDe('2026-12'), { desde: '2026-12-01', hasta: '2027-01-01' });
  assert.deepStrictEqual(mr.periodoDe('2026-09'), { desde: '2026-09-01', hasta: '2026-10-01' });
  for (const malo of ['2026-13', '2026-00', '2026-1', '26-11', '2026-11-01', 'noviembre', '', undefined]) assert.strictEqual(mr.periodoDe(malo), null, String(malo));
  assert.strictEqual(mr.informe({ home: os.tmpdir(), mes: '2026-13' }), null);

  // un renglón en cada borde, y nada más: cada registro cuenta los dos de adentro y ninguno de afuera
  const bordes = [ANTES, PRIMERO, ULTIMO, DESPUES];
  const { casa, estado } = casaNueva(t, {
    'frenos.jsonl': bordes.map((ts, i) => freno(ts, 'safety-guard', 'GIT-C1', 'bloqueo', `h${i}`)),
    'gates.log': bordes.map((ts) => ({ ts, name: 'story-gate', status: 'blocked' })),
    'signatures.jsonl': bordes.map((ts) => ({ ts, signature: 'save', via: 'window' })),
    'bypass.log': bordes.map((ts) => ({ ts, type: 'FULL_SUITE_RUN' })),
  }, Object.fromEntries(bordes.map((ts, i) => [`metrics-acme-${i}.json`, { ts, story_id: '1.2' }])));
  fs.writeFileSync(path.join(estado, 'hook-errors.log'), bordes.map((ts) => `[${ts}] safety-guard FAILED OPEN: algo`).join('\n') + '\n');
  const cuentas = (n) => [n.frenos.bloqueos, n.pipeline.enRojo, n.firmas.total, n.escapes.bypass.total, n.fallas.total, n.merges.total];
  assert.deepStrictEqual(cuentas(informeDe(casa, '2026-11').numeros), [2, 2, 2, 2, 2, 2]);
  // octubre cuenta sólo su último instante; diciembre, sólo su primero
  assert.deepStrictEqual(cuentas(informeDe(casa, '2026-10').numeros), [1, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual(cuentas(informeDe(casa, '2026-12').numeros), [1, 1, 1, 1, 1, 1]);
  assert.match(informeDe(casa).md, /del 2026-11-01 al 2026-12-01 \(sin incluir ese día\)/);
});

// 🔴 Falla con: un registro que no está dicho como cero, o una carpeta dashboard/ sin latidos dicha como «0 merges».
test('MonthlyReport_RegistroAusente_DiceNoMedido', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = informeDe(casa);
  assert.deepStrictEqual(r.numeros, {
    frenos: { noMedido: 'no hay frenos.jsonl' },
    pipeline: { noMedido: 'no hay gates.log' },
    firmas: { noMedido: 'no hay signatures.jsonl' },
    escapes: { frenos: { noMedido: 'no hay frenos.jsonl' }, bypass: { noMedido: 'no hay bypass.log' } },
    fallas: { noMedido: 'no hay hook-errors.log' },
    merges: { noMedido: 'no hay ningún metrics-*.json en dashboard/' },
    termometro: {
      arreglos: { noMedido: 'sin --repo: no sé de qué repos contar los commits' },
      consumo: { noMedido: 'no hay timing-history/' },
      dueno: { noMedido: 'sin --repo: el costo del dueño se mide por pedido' },
    },
  });
  for (const que of ['Arreglos', 'Consumo de las ejecuciones', 'Costo del dueño']) assert.match(r.md, new RegExp(`- \\*\\*${que}: no medido\\*\\* \\(`), que);
  for (let n = 1; n <= 6; n++) {
    assert.match(numero(r.md, n), /no medido/, `el número ${n}`);
    assert.doesNotMatch(numero(r.md, n), /\b0\b/, `el número ${n} no dice cero`);
  }
  assert.strictEqual(numero(r.md, 4), '4. **Escapes: anotados por los frenos, no medido (no hay frenos.jsonl); en bypass.log, no medido (no hay bypass.log).** Un mismo escape puede estar en los dos registros: no se suman.');

  // sólo falta uno: los demás se miden, y un registro vacío sí es cero
  fs.writeFileSync(path.join(estado, 'frenos.jsonl'), '');
  fs.mkdirSync(path.join(estado, 'dashboard'));
  fs.writeFileSync(path.join(estado, 'dashboard', 'informe-2026-10.md'), 'un informe anterior\n');
  const s = informeDe(casa);
  assert.strictEqual(s.numeros.frenos.bloqueos, 0);
  assert.strictEqual(s.numeros.escapes.frenos.total, 0);
  assert.deepStrictEqual(s.numeros.escapes.bypass, { noMedido: 'no hay bypass.log' });
  assert.deepStrictEqual(s.numeros.merges, { noMedido: 'no hay ningún metrics-*.json en dashboard/' }, 'una carpeta sin latidos no es un mes sin merges');
});

// 🔴 Falla con: el informe sin la tabla de controles abajo, con la tabla de todos los meses en vez de la del mes, o con
//    dos títulos de primer nivel.
test('MonthlyReport_AbajoVaLaTablaDeControlesDelMes', (t) => {
  const { casa } = casaCompleta(t);
  const { md } = informeDe(casa);
  assert.strictEqual(md.split('\n').filter((l) => l.startsWith('# ')).length, 1);
  assert.ok(md.indexOf('## Los seis números') < md.indexOf('## Tabla de controles'), md);
  assert.match(md, /Armada el 2026-12-05T00:00:00\.000Z con los registros de esta máquina, desde el 2026-11-01, hasta el 2026-12-01 \(sin incluirlo\)/);
  // la fila de la tabla trae los del mes: 2 bloqueos de GIT-C1, no los 5 que hay en el registro
  assert.match(md, /\| safety-guard \| GIT-C1 \| 2 \| 0 \| 0 \| 0 \| 0 \| no medido \|/);
  assert.match(md, /### Por freno y por modelo/);
  // un mes que no terminó lo dice
  assert.match(mr.informe({ home: casa, mes: MES, ahora: '2026-11-20T10:00:00.000Z', modelOf: sinModelo }).md, /El mes no terminó: los números llegan hasta el 2026-11-20T10:00:00\.000Z\./);
  assert.doesNotMatch(md, /El mes no terminó/);
});

// 🔴 Falla con: sin --out, el informe que no queda en dashboard/, que no dice la ruta, o cualquier otro cambio en la
//    carpeta de estado; con --out, algo escrito en la carpeta de estado, o `--out -` tomado como un archivo.
test('MonthlyReport_SinOut_EscribeSoloElInformeEnDashboard', (t) => {
  const { casa, estado } = casaCompleta(t);
  const antes = contenido(estado);
  const destino = path.join(estado, 'dashboard', 'informe-2026-11.md');

  // a la salida: no escribe ningún archivo
  const salida = correr(casa, ['--month', MES, '--out', '-']);
  assert.strictEqual(salida.status, 0, salida.stderr);
  assert.match(salida.stdout, /^# Informe del arnés — 2026-11\n/);
  assert.match(salida.stdout, /^1\. \*\*Frenos que frenaron: 5 bloqueo\(s\)\.\*\*/m);
  assert.deepStrictEqual(contenido(estado), antes, '--out - no escribe nada');
  assert.deepStrictEqual(fs.readdirSync(casa), ['.claude'], '--out - no deja un archivo en la carpeta de trabajo');

  // a un archivo pedido: la carpeta de estado queda igual
  const afuera = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-report-out-')), 'i.md');
  t.after(() => fs.rmSync(path.dirname(afuera), { recursive: true, force: true }));
  const pedido = correr(casa, ['--month', MES, '--out', afuera]);
  assert.strictEqual(pedido.status, 0, pedido.stderr);
  assert.match(fs.readFileSync(afuera, 'utf8'), /^# Informe del arnés — 2026-11\n/);
  assert.deepStrictEqual(contenido(estado), antes, '--out <archivo> no toca la carpeta de estado');

  // sin --out: el informe en dashboard/, la ruta dicha, y nada más cambia
  const r = correr(casa, ['--month', MES]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  assert.ok(r.stderr.includes(`el informe quedó en ${destino}`), r.stderr);
  const md = fs.readFileSync(destino, 'utf8');
  assert.match(md, /^6\. \*\*Merges con su latido: 3, de los cuales 2 con historia\.\*\*/m);
  const nuevo = `dashboard/informe-2026-11.md:${Buffer.from(md).toString('base64')}`;
  assert.deepStrictEqual(contenido(estado), [...antes, nuevo].sort(), 'lo único nuevo es el informe');

  // sin carpeta dashboard/, la crea para dejar el informe y nada más
  const vacia = casaNueva(t, { 'frenos.jsonl': FRENOS });
  const antesVacia = contenido(vacia.estado);
  assert.strictEqual(correr(vacia.casa, ['--month', MES]).status, 0);
  assert.deepStrictEqual(contenido(vacia.estado).filter((f) => !antesVacia.includes(f)).map((f) => f.split(':')[0]), ['dashboard/', 'dashboard/informe-2026-11.md']);
});

// 🔴 Falla con: un argumento que no se entiende que sale 0 o arma un informe igual, un informe que no se pudo escribir
//    que sale 0, o --json que no trae los seis números.
test('MonthlyReport_CodigosDeSalida_YJson', (t) => {
  const { casa, estado } = casaCompleta(t);
  const antes = contenido(estado);
  const dos = (args, motivo) => {
    const r = correr(casa, args);
    assert.strictEqual(r.status, 2, `${JSON.stringify(args)}: ${r.stderr}`);
    assert.match(r.stderr, motivo);
    assert.strictEqual(r.stdout, '');
  };
  dos([], /falta --month/);
  dos(['--month'], /--month va con un valor/);
  dos(['--month', '2026-13'], /--month va con un mes AAAA-MM/);
  dos(['--month', 'noviembre'], /--month va con un mes AAAA-MM/);
  dos(['--month', MES, '--out'], /--out va con un valor/);
  dos(['--month', MES, '--out', '--json'], /--out va con un valor/);
  dos(['--month', MES, '--mes', '2026-10'], /no entiendo "--mes"/);
  dos(['--month', MES, 'suelto'], /no entiendo "suelto"/);
  dos(['--month', MES, '--json', '--out', '-'], /no van juntos/);
  dos(['--month', MES, '--out', path.join(casa, 'no', 'existe', 'i.md')], /no pude escribir/);
  assert.deepStrictEqual(contenido(estado), antes, 'un argumento que no se entiende no escribe nada');
  const sinCasa = correr(casa, ['--month', MES, '--home', path.join(casa, 'no-existe')]);
  assert.strictEqual(sinCasa.status, 2, sinCasa.stderr);
  assert.ok(!fs.existsSync(path.join(casa, 'no-existe')), 'no crea una casa que no existe');

  // el informe no se pudo escribir en dashboard/: sale 2
  const tapada = casaNueva(t, { 'frenos.jsonl': FRENOS });
  fs.writeFileSync(path.join(tapada.estado, 'dashboard'), 'un archivo donde va la carpeta\n');
  const r2 = correr(tapada.casa, ['--month', MES]);
  assert.strictEqual(r2.status, 2, r2.stderr);
  assert.match(r2.stderr, /no pude escribir/);

  // --json: los seis números a la salida, y el informe donde diga --out
  const afuera = path.join(casa, 'i.md');
  const j = correr(casa, ['--month', MES, '--json', '--out', afuera]);
  assert.strictEqual(j.status, 0, j.stderr);
  const n = JSON.parse(j.stdout);
  assert.deepStrictEqual([n.mes, n.desde, n.hasta], ['2026-11', '2026-11-01', '2026-12-01']);
  assert.deepStrictEqual([n.frenos.bloqueos, n.pipeline.enRojo, n.firmas.total, n.escapes.frenos.total, n.escapes.bypass.total, n.fallas.total, n.merges.total], [5, 3, 3, 2, 4, 6, 3]);
  assert.match(fs.readFileSync(afuera, 'utf8'), /^# Informe del arnés — 2026-11\n/);
});

// ── el termómetro (T-1416, T-1419) ────────────────────────────────────────────────────────────────────────────────────

/** Un repo de juguete con rama main y los commits dados (`[asunto, fecha]`), con esa fecha de commit. */
function repoDeJuguete(t, commits) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-report-repo-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  const git = (args, fecha) => spawnSync('git', ['-C', r, '-c', 'user.name=p', '-c', 'user.email=p@p', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], {
    encoding: 'utf8', env: { ...process.env, ...(fecha ? { GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } : {}) },
  });
  git(['init', '-q', '-b', 'main']);
  commits.forEach(([mensaje, fecha], i) => {
    fs.writeFileSync(path.join(r, `f${i}.txt`), `${i}\n`);
    git(['add', '.']);
    const c = git(['commit', '-q', '-m', mensaje], fecha);
    assert.strictEqual(c.status, 0, c.stderr);
  });
  return r;
}

// 🔴 Falla con: contar los commits de afuera del mes, contar «fixture» como arreglo, no contar el «Revert "…"» de git
//    revert, o contar como encontrado por la revisión un arreglo que no la nombra.
test('MonthlyReport_Termometro_ArreglosDeGit', (t) => {
  const { casa } = casaNueva(t);
  const repo = repoDeJuguete(t, [
    ['chore: de octubre', '2026-10-31T23:59:59Z'],
    ['feat: algo nuevo', '2026-11-01T00:00:00Z'],
    ['fix(freno): el caso de la barra\n\nLo encontró el pase adversarial.', '2026-11-06T10:00:00Z'],
    ['fix: el aviso sin fecha', '2026-11-07T10:00:00Z'],
    ['Revert "feat: algo nuevo"\n\nThis reverts commit 0123456789abcdef0123456789abcdef01234567.', '2026-11-08T10:00:00Z'],
    ['fixture: una casa de prueba', '2026-11-30T23:59:59Z'],
    ['fix: de diciembre', '2026-12-01T00:00:00Z'],
  ]);
  const r = mr.informe({ home: casa, mes: MES, ahora: AHORA, modelOf: sinModelo, repos: [repo] });
  const a = r.numeros.termometro.arreglos;
  assert.deepStrictEqual({ commits: a.commits, arreglos: a.arreglos, porcentaje: a.porcentaje, deRevision: a.deRevision, porcentajeDeRevision: a.porcentajeDeRevision, revertidos: a.revertidos },
    { commits: 5, arreglos: 3, porcentaje: 60, deRevision: 1, porcentajeDeRevision: 33, revertidos: 1 });
  assert.deepStrictEqual(a.base, { fecha: '2026-11-10', arreglos: 48, objetivoArreglos: 35, deRevision: 19 });
  assert.match(r.md, /- \*\*Arreglos: 60 % de 5 commit\(s\)\*\*, 3 \(auditoría: 48 %; objetivo: menos de 35 %\)\. Nombran al pase adversarial o a la revisión: 33 % de los arreglos, 1 \(auditoría: 19 %\)\. Revierten otro commit: 1\./);
  assert.match(r.md, /- \*\*Costo del dueño en los 0 pedido\(s\) que entraron a main:\*\* firmas no medido, clicks no medido/);

  // un repo que no se puede leer va aparte; si es el único, el número no se midió
  const sinMain = fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-report-vacio-'));
  t.after(() => fs.rmSync(sinMain, { recursive: true, force: true }));
  const dos = mr.leerArreglos([repo, sinMain], '2026-11-01', '2026-12-01');
  assert.strictEqual(dos.commits, 5);
  assert.deepStrictEqual(dos.reposSinMedir, [{ repo: path.basename(sinMain), motivo: 'no encontré origin/main ni main' }]);
  assert.match(mr.leerArreglos([sinMain], '2026-11-01', '2026-12-01').noMedido, /^no pude leer ningún repo/);

  // ningún repo medido: el costo del dueño tampoco es «0 pedidos»
  const soloSinMain = mr.informe({ home: casa, mes: MES, ahora: AHORA, modelOf: sinModelo, repos: [sinMain] });
  assert.match(soloSinMain.numeros.termometro.dueno.noMedido, /^no pude medir ningún repo/);
  assert.match(soloSinMain.md, /- \*\*Costo del dueño: no medido\*\* \(no pude medir ningún repo/);
});

// 🔴 Falla con: un paso viejo que junta implementar y correr las pruebas contado como crear o como verificar, una
//    corrida de otro mes o sin cerrar dentro del reparto, o una corrida sin su consumo contada como cero.
test('MonthlyReport_Termometro_ConsumoPorClase', (t) => {
  const { casa, estado } = casaNueva(t);
  const dir = path.join(estado, 'timing-history');
  fs.mkdirSync(dir);
  const volcado = (nombre, d) => fs.writeFileSync(path.join(dir, nombre), typeof d === 'string' ? d : JSON.stringify(d));
  volcado('a.json', { archivedAt: '2026-11-10T10:00:00.000Z', consumo: { por_paso: { 2: 100, implement: 300, 'run-tests': 200, '5+6': 100, start: 50, 'prepare-commit': 150, 4: 100, 'otro-paso': 0 } } });
  volcado('b.json', { archivedAt: DESPUES, consumo: { por_paso: { implement: 9999 } } });
  volcado('c.json', { archivedAt: '2026-11-11T10:00:00.000Z', consumo: { estado: 'borrada' } });
  volcado('d-sin-cerrar.json', { archivedAt: null, consumo: { por_paso: { implement: 9999 } } });
  volcado('e.json', '{ no es json');
  volcado('a.hilo.jsonl.gz', 'no es un volcado');
  const c = informeDe(casa).numeros.termometro.consumo;
  assert.deepStrictEqual(c, {
    corridas: 1, sinConsumo: 1, ilegibles: 1, total: 1000,
    tokens: { crear: 400, verificar: 300, tramite: 200, sinClase: 100 },
    porcentajes: { crear: 40, verificar: 30, tramite: 20, sinClase: 10 },
  });
  assert.match(informeDe(casa).md, /- \*\*Consumo de las ejecuciones: crear 40 %, verificar 30 %, trámite 20 %\*\* \(1 ejecución\(es\), 0,0 M de tokens sin las lecturas del caché; sin clase, 10 %; 1 ejecución\(es\) sin su consumo, aparte; 1 ilegible\(s\), aparte\)/);

  assert.strictEqual(mr.claseDelPaso('plan'), 'crear');
  assert.strictEqual(mr.claseDelPaso('0'), 'tramite');
  assert.strictEqual(mr.claseDelPaso('7c'), 'verificar');
  assert.strictEqual(mr.claseDelPaso('9'), 'tramite');
  assert.strictEqual(mr.claseDelPaso('5+6+7'), 'verificar');
  assert.strictEqual(mr.claseDelPaso('4'), null, 'el 4 viejo era implementar y correr las pruebas');
  assert.strictEqual(mr.claseDelPaso('1+2'), null, 'validar la historia y armar el plan son de clases distintas');
  assert.strictEqual(mr.claseDelPaso('zzz'), null);
  // la clase sale de los datos de los pasos: ninguno queda sin ella
  const pasos = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.json'));
  for (const s of [...pasos.steps, pasos.close]) assert.ok(['crear', 'verificar', 'tramite'].includes(mr.claseDelPaso(s.id)), s.id);

  // ninguna corrida del mes con su consumo: no es «0 %»
  const vacia = casaNueva(t);
  fs.mkdirSync(path.join(vacia.estado, 'timing-history'));
  assert.match(informeDe(vacia.casa).md, /- \*\*Consumo de las ejecuciones: ninguna ejecución del mes trae su consumo por paso\*\*\./);
});

// 🔴 Falla con: --repo que no se repite (sólo cuenta el último) o que acepta ir sin valor.
test('MonthlyReport_Termometro_RepoPorConsola', (t) => {
  const { casa } = casaNueva(t);
  const uno = repoDeJuguete(t, [['fix: uno', '2026-11-06T10:00:00Z']]);
  const otro = repoDeJuguete(t, [['feat: otro', '2026-11-06T10:00:00Z']]);
  const r = correr(casa, ['--month', MES, '--repo', uno, '--repo', otro, '--out', '-']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Arreglos: 50 % de 2 commit\(s\)\*\*, 1 /);
  assert.match(r.stdout, new RegExp(`Por repo: ${path.basename(uno)} 100 % de 1, ${path.basename(otro)} 0 % de 1\\.`));
  const sin = correr(casa, ['--month', MES, '--repo']);
  assert.strictEqual(sin.status, 2);
  assert.match(sin.stderr, /--repo va con un valor/);
});

// 🔴 Falla con: la sección que no sale, un «cerrala» para una ficha arriba de su meta, un «no medido» sin el motivo, o la
// sección cuando no se pidió la medida (informe() no mide por su cuenta: la medida la pide el comando).
test('T5 MonthlyReport_CalidadAlTocar_NumerosMetaYFicha @story-10.36 @ac-4', (t) => {
  const { casa } = casaNueva(t);
  const calidad = {
    filas: [
      { ficha: 'T-1438', estado: 'bajo', valor: 590, base: 7118, meta: 600, sinMeta: false },
      { ficha: 'T-1439', estado: 'igual', valor: 5880, base: 5880, meta: 600, sinMeta: false },
      { ficha: 'T-1440', estado: 'noMedido', motivo: 'no está scripts/site/tabs/findings.js', base: 3, meta: 0, sinMeta: false },
      { ficha: 'T-1441', estado: 'igual', valor: 308, base: 308, meta: null, sinMeta: true },
    ],
    total: { valor: 9 },
  };
  const r = mr.informe({ home: casa, mes: MES, ahora: AHORA, modelOf: sinModelo, calidad });
  const md = r.md;
  const desde = md.indexOf('## Calidad al tocar');
  assert.ok(desde > md.indexOf('## El termómetro'), 'debajo del termómetro');
  const seccion = md.slice(desde, md.indexOf('\n## ', desde + 1));
  assert.match(seccion, /T-1438\*\*: 590 \(base 7118, meta 600\)/);
  assert.match(seccion, /T-1438 llegó a su meta: cerrala/);
  assert.match(seccion, /T-1439\*\*: 5880 \(base 5880, meta 600\)/);
  assert.doesNotMatch(seccion, /T-1439 llegó/, 'arriba de su meta no se cierra');
  assert.match(seccion, /T-1440: no medido\*\* \(no está scripts\/site\/tabs\/findings\.js\)/);
  assert.match(seccion, /T-1441\*\*: 308 \(base 308, sin meta\)/);
  assert.doesNotMatch(seccion, /T-1441 llegó/);
  assert.match(seccion, /todos los \.js \(sin meta\): 9/);
  assert.deepStrictEqual(r.numeros.calidad, calidad, 'el --json la lleva');

  // una línea de base rota: las filas salen sin base y el informe dice por qué, no sólo «sin base»
  const arbol = fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-report-calidad-'));
  t.after(() => fs.rmSync(arbol, { recursive: true, force: true }));
  for (const [rel, texto] of Object.entries({
    'scripts/tools/coordination.js': '1;\n', 'scripts/setup/harness.js': '1;\n', 'scripts/metrics/quality-on-touch.json': '{roto',
  })) {
    fs.mkdirSync(path.dirname(path.join(arbol, rel)), { recursive: true });
    fs.writeFileSync(path.join(arbol, rel), texto);
  }
  const rota = mr.calidadDelArnes(arbol);
  assert.match(rota.sinBase, /quality-on-touch\.json no se deja leer/);
  const renglones = mr.lineasDeCalidad(rota).join('\n');
  assert.match(renglones, /Línea de base: no medido\*\* \(scripts\/metrics\/quality-on-touch\.json no se deja leer/);

  const sin = informeDe(casa);
  assert.ok(!sin.md.includes('## Calidad al tocar'), 'sin la medida no sale ni se mide');
  assert.strictEqual(sin.numeros.calidad, undefined);

  // el comando la pide sobre el arnés donde vive el guion, no sobre los --repo
  const cli = correr(casa, ['--month', MES, '--out', '-']);
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /## Calidad al tocar[\s\S]*T-1438\*\*: \d+ \(base \d+, meta 600\)/);
});
