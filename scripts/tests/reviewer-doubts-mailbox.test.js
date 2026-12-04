'use strict';
// stable-data: fechas fijas; no lee el reloj ni crea commits.
/*
 * reviewer-doubts-mailbox.test.js — las dudas repetidas de los revisores, del buzón de corridas (A403).
 *
 * El rubro «dudas de revisores» del resumen de la mañana buscaba las carpetas de corrida en el árbol de la noche, donde
 * no están: nunca se midió. Ahora cada máquina sube, en la serie de hallazgos que ya viajaba al buzón
 * (collect-findings.js → hallazgos.jsonl), el veredicto del verificador de cada hallazgo (sólo la palabra: refutado o
 * reproducido; ni texto ni código). La revisión de las ejecuciones (runs-review.js) junta las dudas de todas las
 * máquinas en su last-run.json, y el resumen las lee de ahí. Máquinas, revisores y reglas inventados; nada habla con la
 * red. Cada caso dice la mutación que lo pone en rojo.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', '..');
const CF = require(path.join(ROOT, 'scripts', 'metrics', 'collect-findings.js'));
const REF = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'refutation.js'));
const RR = require(path.join(ROOT, 'scripts', 'nightly', 'runs-review', 'runs-review.js'));
const RES = require(path.join(ROOT, 'scripts', 'nightly', 'dependencies', 'daily-summary.js'));

const HOY = '2026-10-22';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const VOCAB = { severidad: ['CRITICAL', 'WARNING', 'INFO'], disposicion: ['fixed', 'refuted', 'deferred'] };
const linea = (o) => ({ ts: `${o.fecha || HOY}T10:00:00.000Z`, corrida: o.corrida, regla: o.regla, dueno: o.dueno, severidad: 'WARNING',
  disposicion: o.disposicion || 'refuted', ...(o.veredicto ? { veredicto: o.veredicto } : {}) });

// T1 Serie_LineaConVeredicto
// 🔴 Falla con: rechazar la línea con veredicto (la máquina entera sale «sin medir»), aceptar un veredicto que no es de
//    la lista (entra texto libre), o dejar de aceptar la línea de seis claves de las máquinas sin actualizar.
test('T1 Serie_LineaConVeredicto (A403) — la serie acepta el veredicto del verificador, sólo de su lista', () => {
  const base = linea({ corrida: 'c-aaaaaaaaaaaa', regla: 'R-1', dueno: 'rev-a' });
  assert.strictEqual(CF.formaDeLinea(base), 'hallazgo', 'la de seis claves sigue valiendo');
  assert.strictEqual(CF.formaDeLinea({ ...base, veredicto: 'refutado' }), 'hallazgo');
  assert.strictEqual(CF.formaDeLinea({ ...base, veredicto: 'reproducido' }), 'hallazgo');
  assert.strictEqual(CF.formaDeLinea({ ...base, veredicto: 'el autor dijo que no' }), null, 'un veredicto fuera de la lista');
  assert.strictEqual(CF.formaDeLinea({ ...base, veredicto: 'no_concluyente' }), null, 'sólo los dos que cuentan');
});

// T2 Serie_EscribeElVeredicto
// 🔴 Falla con: no escribir el veredicto (el buzón no tiene con qué contar las dudas de los revisores, que salen sin
//    veredicto), o escribir algo más del hallazgo (el motivo del autor, el archivo, la salida del verificador). Los
//    lectores lo aceptan desde la A403 (2/12); la escritura es la A433.
test('T2 Serie_EscribeElVeredicto (A433) — de cada hallazgo sale la palabra del veredicto y nada más', () => {
  const h = { rule_id: 'R-1', advisor: 'rev-a', severity: 'WARNING', disposition: 'refuted', reason: 'el autor dice X', file: '/home/x/a.js',
    refutation: { verdict: 'refutado', command: 'node p.js', output: 'salida' } };
  const l = CF.lineaDeHallazgo({ ts: `${HOY}T10:00:00.000Z`, corrida: 'c-aaaaaaaaaaaa', dueno: 'rev-a', h, vocab: VOCAB });
  assert.deepStrictEqual(Object.keys(l).sort(), ['corrida', 'disposicion', 'dueno', 'regla', 'severidad', 'ts', 'veredicto']);
  assert.strictEqual(l.veredicto, 'refutado');
  const sin = CF.lineaDeHallazgo({ ts: `${HOY}T10:00:00.000Z`, corrida: 'c-aaaaaaaaaaaa', dueno: 'rev-a', h: { ...h, refutation: { verdict: 'no_concluyente' } }, vocab: VOCAB });
  assert.strictEqual('veredicto' in sin, false, 'un veredicto que no cuenta no viaja');
  const sinVerificar = CF.lineaDeHallazgo({ ts: `${HOY}T10:00:00.000Z`, corrida: 'c-aaaaaaaaaaaa', dueno: 'rev-a', h: { ...h, refutation: undefined }, vocab: VOCAB });
  assert.strictEqual('veredicto' in sinVerificar, false, 'un hallazgo sin verificar sale con sus seis claves');
  assert.strictEqual(CF.formaDeLinea(l), 'hallazgo', 'lo que escribe, lo lee');
});

// T3 Dudas_DeUnaLista
// 🔴 Falla con: contar un solo falso como duda, un «refuted» sin veredicto, uno de fuera de la semana, o cambiar la
//    regla que ya usaba el resumen con las carpetas de corrida.
test('T3 Dudas_DeUnaLista (A403) — la misma regla que las carpetas de corrida, sobre una lista', () => {
  const it = (revisor, regla, fecha, disposicion, veredicto) => ({ revisor, regla, fecha, disposicion, veredicto });
  const valor = REF.doubtsFromList([
    it('rev-a', 'R-1', HOY, 'refuted', 'refutado'), it('rev-a', 'R-1', '2026-10-19', 'refuted', 'refutado'),
    it('rev-b', 'R-2', HOY, 'refuted', 'refutado'),
    it('rev-c', 'R-3', HOY, 'fixed', 'reproducido'), it('rev-c', 'R-3', '2026-10-17', 'fixed', 'reproducido'),
    it('rev-d', 'R-4', HOY, 'refuted', null), it('rev-d', 'R-4', HOY, 'refuted', null),
    it('rev-e', 'R-5', HOY, 'fixed', 'refutado'), it('rev-e', 'R-5', HOY, 'fixed', 'refutado'),
    it('rev-f', 'R-6', '2026-10-02', 'refuted', 'refutado'), it('rev-f', 'R-6', '2026-10-01', 'refuted', 'refutado'),
  ], HOY, 7);
  assert.deepStrictEqual(valor, [
    { revisor: 'rev-a', regla: 'R-1', falsos: 2, desacuerdos: 0 },
    { revisor: 'rev-c', regla: 'R-3', falsos: 0, desacuerdos: 2 },
  ]);
});

/** Un buzón con la serie de hallazgos de cada máquina: `{ <maquina>: [lineas] }` (null: la máquina no la subió). */
function buzon(def) {
  const dir = tmp('dudas-buzon-');
  for (const [maq, lineas] of Object.entries(def)) {
    const r = path.join(dir, maq, 'registros');
    fs.mkdirSync(r, { recursive: true });
    if (!lineas) { fs.writeFileSync(path.join(r, 'cobertura.json'), JSON.stringify({ esquema: 1, fecha: HOY, fuentes: {} })); continue; }
    const hallazgos = { estado: 'medido', fecha: HOY, resumen: { repos: 1, hallazgos: lineas.length, volcados: { medidos: 0 } } };
    fs.writeFileSync(path.join(r, 'cobertura.json'), JSON.stringify({ esquema: 1, fecha: HOY, fuentes: { hallazgos } }));
    fs.writeFileSync(path.join(r, 'hallazgos.jsonl.gz'), zlib.gzipSync(lineas.map((l) => JSON.stringify(l)).join('\n') + '\n'));
  }
  return dir;
}
function ops() {
  const dir = tmp('dudas-ops-');
  fs.writeFileSync(path.join(dir, 'operations.json'), JSON.stringify({ version: 1, owners: { default: 'lead@ejemplo.test' } }));
  return dir;
}
const lastRun = (op) => JSON.parse(fs.readFileSync(path.join(op, 'inbox', 'runs-review', 'last-run.json'), 'utf8'));

// T4 RevisionDeEjecuciones_DudasDelBuzon
// 🔴 Falla con: no escribir las dudas en last-run.json, contar dos veces una corrida que subieron dos máquinas (la
//    evidencia viaja por git), contar una de fuera de la semana, o dejar pasar un nombre con forma rara.
test('T4 RevisionDeEjecuciones_DudasDelBuzon (A403) — runs-review junta las dudas de todas las máquinas', async () => {
  const A = 'c-aaaaaaaaaaaa';
  const mb = buzon({
    'acme-0000aaaa': [
      linea({ corrida: A, regla: 'R-1', dueno: 'rev-a', veredicto: 'refutado' }),
      linea({ corrida: 'c-bbbbbbbbbbbb', regla: 'R-1', dueno: 'rev-a', veredicto: 'refutado', fecha: '2026-10-20' }),
      linea({ corrida: 'c-bbbbbbbbbbbb', regla: 'R-9', dueno: 'rev;raro', veredicto: 'refutado', fecha: '2026-10-20' }),
      linea({ corrida: 'c-bbbbbbbbbbbb', regla: 'R-9', dueno: 'rev;raro', veredicto: 'refutado', fecha: '2026-10-20' }),
    ],
    'acme-0000bbbb': [
      // la misma corrida, desde el clon de otra máquina: ya está contada
      linea({ corrida: A, regla: 'R-1', dueno: 'rev-a', veredicto: 'refutado' }),
      linea({ corrida: 'c-cccccccccccc', regla: 'R-3', dueno: 'rev-c', disposicion: 'fixed', veredicto: 'reproducido' }),
      linea({ corrida: 'c-cccccccccccc', regla: 'R-3', dueno: 'rev-c', disposicion: 'fixed', veredicto: 'reproducido' }),
      linea({ corrida: 'c-dddddddddddd', regla: 'R-4', dueno: 'rev-d', veredicto: 'refutado', fecha: '2026-10-02' }),
      linea({ corrida: 'c-dddddddddddd', regla: 'R-4', dueno: 'rev-d', veredicto: 'refutado', fecha: '2026-10-02' }),
    ],
    'acme-0000cccc': null,
  });
  const op = ops();
  await RR.run({ mailbox: mb, ops: op, today: HOY, noDownload: true });
  const d = lastRun(op).dudas_revisores;
  assert.ok(d, 'last-run.json trae las dudas');
  assert.strictEqual(d.motivo, null);
  assert.deepStrictEqual(d.valor, [
    { revisor: 'rev-a', regla: 'R-1', falsos: 2, desacuerdos: 0 },
    { revisor: 'rev-c', regla: 'R-3', falsos: 0, desacuerdos: 2 },
  ]);
  assert.strictEqual(d.maquinas, 2, 'las dos que subieron su serie medida');
  assert.strictEqual(d.sin_medir, 1, 'y la que no, contada');
  assert.ok(!JSON.stringify(d).includes('raro'), 'un nombre roto no llega ni suma');
  assert.strictEqual(d.nombres_descartados, 2, 'pero se cuenta');
});

// T5 RevisionDeEjecuciones_SinSeriesNoEsCero
// 🔴 Falla con: un buzón sin ninguna serie medida que diga «0 dudas» en vez de null con su motivo.
test('T5 RevisionDeEjecuciones_SinSeriesNoEsCero (A403) — sin ninguna serie medida, null con su motivo', async () => {
  const op = ops();
  await RR.run({ mailbox: buzon({ 'acme-0000aaaa': null }), ops: op, today: HOY, noDownload: true });
  const d = lastRun(op).dudas_revisores;
  assert.strictEqual(d.valor, null);
  assert.match(d.motivo, /ninguna máquina/);
  // series medidas, pero ningún hallazgo con veredicto (las máquinas todavía no lo escriben): no hay con qué contar
  const op2 = ops();
  await RR.run({ mailbox: buzon({ 'acme-0000aaaa': [linea({ corrida: 'c-aaaaaaaaaaaa', regla: 'R-1', dueno: 'rev-a' })] }), ops: op2, today: HOY, noDownload: true });
  const d2 = lastRun(op2).dudas_revisores;
  assert.strictEqual(d2.valor, null, 'sin veredictos no es cero dudas');
  assert.match(d2.motivo, /ningún hallazgo de la ventana trae el veredicto/);
  assert.strictEqual(d2.maquinas, 1);
  assert.match(RES.dudasDeRevisores({ runs: null, runsReview: op2, hoy: HOY }).motivo, /ningún hallazgo de la ventana/, 'y el resumen lo dice así');
});

// T6 Resumen_LeeLasDudasDeLaRevision
// 🔴 Falla con: que el resumen siga buscando las carpetas de corrida del árbol (el rubro sale vacío todas las noches),
//    que lea una pasada de otro día, que una falta diga 0, o que un nombre raro llegue tal cual.
test('T6 Resumen_LeeLasDudasDeLaRevision (A403) — sin --runs, el resumen lee las dudas de last-run.json', () => {
  const op = tmp('dudas-res-');
  const raiz = path.join(op, 'inbox', 'runs-review');
  fs.mkdirSync(raiz, { recursive: true });
  const escribir = (o) => fs.writeFileSync(path.join(raiz, 'last-run.json'), JSON.stringify(o));
  const valor = [{ revisor: 'rev-a', regla: 'R-1', falsos: 2, desacuerdos: 0 }, { revisor: 'rev\nX', regla: 'R-2', falsos: 0, desacuerdos: 3 }];
  escribir({ fecha: HOY, dudas_revisores: { valor, motivo: null, maquinas: 2, sin_medir: 0 } });
  const r = RES.dudasDeRevisores({ runs: null, runsReview: op, hoy: HOY });
  assert.deepStrictEqual(r.valor, [valor[0], { revisor: '?', regla: 'R-2', falsos: 0, desacuerdos: 3 }]);
  assert.strictEqual(r.motivo, null);
  escribir({ fecha: '2026-10-21', dudas_revisores: { valor, motivo: null } });
  assert.strictEqual(RES.dudasDeRevisores({ runs: null, runsReview: op, hoy: HOY }).valor, null, 'la pasada de otro día no vale');
  escribir({ fecha: HOY });
  const sin = RES.dudasDeRevisores({ runs: null, runsReview: op, hoy: HOY });
  assert.strictEqual(sin.valor, null, 'una revisión que no trae las dudas no es 0');
  assert.match(sin.motivo, /no trae las dudas/);
  escribir({ fecha: HOY, dudas_revisores: { valor: null, motivo: 'ninguna máquina subió su serie de hallazgos medida' } });
  assert.match(RES.dudasDeRevisores({ runs: null, runsReview: op, hoy: HOY }).motivo, /ninguna máquina/, 'el motivo de la revisión llega');
  escribir({ fecha: HOY, dudas_revisores: { valor: null, motivo: 'escribime a alguien@ejemplo.test' } });
  assert.strictEqual(RES.dudasDeRevisores({ runs: null, runsReview: op, hoy: HOY }).motivo, 'la revisión de las ejecuciones no las midió', 'un motivo que no es de la lista no pasa');
  fs.rmSync(raiz, { recursive: true, force: true });
  assert.match(RES.dudasDeRevisores({ runs: null, runsReview: op, hoy: HOY }).motivo, /no corrió/);
});
