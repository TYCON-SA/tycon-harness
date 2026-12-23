'use strict';
/**
 * La designación de la coordinadora y las respuestas a una revisión en el registro común (F2, pedido 2b): los sucesos,
 * su copia en gates.log, la conversión de lo que trae gates.log, el candado, la marca y la mezcla por posición. Cada
 * prueba trabaja en una carpeta de mkdtemp: ninguna toca el estado real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const log = require(path.join(ROOT, 'scripts', 'lib', 'signature-log.js'));
const cw = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
const coord = require(path.join(ROOT, 'scripts', 'lib', 'coordination-writes.js'));
const helper = require(path.join(__dirname, 'lib', 'common-log.js'));
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

const at = (minute) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const newDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signature-events-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const gatesOf = (dir) => path.join(dir, 'gates.log');
// lo que escribe una versión de antes: el renglón suelto en gates.log, sin pasar por el común
const oldWrite = (dir, line) => fs.appendFileSync(gatesOf(dir), `${JSON.stringify(line)}\n`);
const designation = (session, minute) => ({ ts: at(minute), name: 'relay-designation', status: 'ok', sesion: session, rol: 'coordinadora', quien: 'la persona', via: 'click' });
const withdrawal = (session, minute) => ({ ts: at(minute), name: 'relay-designation', status: 'retirada', sesion: session, rol: 'coordinadora', quien: 'la persona', via: 'click' });
const answer = (choice, minute) => ({ ts: at(minute), name: 'review-answer', status: 'ok', sesion: 's-dest', kind: 'plan', choice, quien: 'la persona', huella: 'h1', motivo: null });
const current = (dir) => cw.designacionVigente({ dir });
const commonRows = (dir) => fs.readFileSync(path.join(dir, log.FILE), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

// 🔴 Falla con: la designación sigue saliendo de gates.log, o la copia no queda para una versión de antes.
test('Designation_ConfirmedThenWithdrawn_LeavesNoCoordinator — confirmada y después retirada: nadie coordina, y gates.log tiene las copias', (t) => {
  const dir = newDir(t);
  const d = designation('s-coord', 1);
  log.appendSuceso(dir, 'designation', d);
  log.appendSuceso(dir, 'designation', cw.confirmationRecord(d, at(2)));
  assert.equal(cw.designacionConfirmada({ dir }).sesion, 's-coord');
  log.appendSuceso(dir, 'designation', withdrawal('s-coord', 3));
  assert.equal(current(dir), null);
  // una versión de antes lee la copia de gates.log y ve lo mismo
  const old = cw.vigenteDe(cw.plegarRenglones(cw.estadoInicial(), fs.readFileSync(gatesOf(dir), 'utf8')));
  assert.equal(old, null, 'la versión de antes también ve el retiro');
  assert.equal(fs.readFileSync(gatesOf(dir), 'utf8').split('\n').filter(Boolean).every((l) => JSON.parse(l)[log.EN_COMUN]), true);
});

// 🔴 Falla con: lo que escribió una versión vieja después de la conversión se pierde (volver atrás y avanzar).
test('Designation_WithdrawalWrittenByOldVersion_IsConverted — un retiro que anotó una versión de antes cuenta', (t) => {
  const dir = newDir(t);
  log.appendSuceso(dir, 'designation', designation('s-coord', 1));
  assert.equal(current(dir).sesion, 's-coord');
  oldWrite(dir, withdrawal('s-coord', 2));
  assert.equal(current(dir), null);
  assert.equal(commonRows(dir).filter((c) => c.migrated).length, 1, 'se convirtió una vez');
});

// 🔴 Falla con: la copia de gates.log se convierte otra vez, o la marca perdida repite lo ya convertido.
test('Conversion_CopyAndLostMark_NeverTwice — ni la copia ni lo convertido se repiten, aunque se pierda la marca', (t) => {
  const dir = newDir(t);
  oldWrite(dir, designation('s-a', 1));
  log.appendSuceso(dir, 'designation', designation('s-b', 2));
  for (let i = 0; i < 3; i++) assert.equal(log.sucesos(dir, 'designation').length, 2);
  fs.rmSync(path.join(dir, log.MARCA));
  assert.equal(log.sucesos(dir, 'designation').length, 2, 'sin la marca, la huella evita repetir');
  fs.writeFileSync(path.join(dir, log.MARCA), JSON.stringify({ v: 99, ino: 0, offset: 0, cola: '' }));
  assert.equal(log.sucesos(dir, 'designation').length, 2, 'una marca de otra versión se relee sin repetir');
});

// 🔴 Falla con: vaciar o borrar gates.log saca a la coordinadora; o borrar el común trae de vuelta una designación vieja.
test('Records_DeletingCommon_NoDesignation_DeletingCommonAndMark_Unreadable — borrar el común deja sin designación; con la marca, ilegible', (t) => {
  const dir = newDir(t);
  log.appendSuceso(dir, 'designation', designation('s-coord', 1));
  fs.writeFileSync(gatesOf(dir), '');
  assert.equal(current(dir).sesion, 's-coord', 'vaciar gates.log no la saca');
  const other = newDir(t);
  log.appendSuceso(other, 'designation', designation('s-coord', 1));
  fs.rmSync(path.join(other, log.FILE));
  assert.equal(current(other), null, 'sin el común, nadie, aunque gates.log tenga la copia');
  const third = newDir(t);
  log.appendSuceso(third, 'designation', designation('s-coord', 1));
  log.appendSuceso(third, 'designation', withdrawal('s-coord', 2));
  fs.rmSync(path.join(third, log.FILE));
  fs.rmSync(path.join(third, log.MARCA));
  assert.match(current(third).error, /EINTEGRIDAD/, 'sin común ni marca: no saber qué pasó no es «nadie retiró»');
  assert.throws(() => log.sucesos(third, 'designation'), (e) => e.code === 'EINTEGRIDAD');
  helper.emptyRecords(third);
  assert.equal(current(third), null, 'vaciados los tres, la carpeta queda limpia');
});

// 🔴 Falla con: una conversión que no puede escribir da «nadie coordina» en vez de «no lo sé».
test('Conversion_CannotWrite_EachReaderSaysUnreadable — el común que no se escribe: cada lector lo dice', (t) => {
  const dir = newDir(t);
  oldWrite(dir, designation('s-coord', 1));
  fs.mkdirSync(path.join(dir, log.FILE));
  assert.ok(current(dir).error, 'designacionVigente da error');
  assert.ok(coord.currentCoordinator({ stateDir: dir }).error, 'el freno de la coordinadora da error');
  oldWrite(dir, answer('review', 2));
  const problems = [];
  const pr = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js'));
  assert.equal(pr.respuestaDe({ estado: dir, sesion: 's-dest', kind: 'plan', huella: 'h1', problemas: problems }), null);
  assert.ok(problems.some((p) => /registro común/.test(p)), JSON.stringify(problems));
});

// 🔴 Falla con: la mezcla ordena por hora y un «review» de una versión vieja con la hora corrida queda antes del «skip».
test('Mix_ByPositionNotTime — un «skip» y un «review» posterior de una versión vieja, con la hora al revés, quedan por posición', (t) => {
  const dir = newDir(t);
  oldWrite(dir, { ts: at(1), name: 'review-ask', status: 'ok', sesion: 's-dest', kind: 'plan' });
  log.appendSuceso(dir, 'answer', answer('skip', 5));
  oldWrite(dir, { ts: at(6), name: 'review-ask', status: 'ok', sesion: 's-dest', kind: 'plan' });
  oldWrite(dir, answer('review', 3));
  const rows = log.bitacoraConSucesos(dir, { tipos: ['answer'] }).renglones;
  assert.deepEqual(rows.map((r) => r.choice || r.name), ['review-ask', 'skip', 'review-ask', 'review']);
  assert.equal(rows.filter((r) => r.name === 'review-answer').length, 2, 'la copia no aparece dos veces');
});

// 🔴 Falla con: con gates.log vaciado, un suceso de antes queda después de lo nuevo.
test('Mix_EmptiedGates_OlderEventsFirst — con gates.log vaciado, lo de antes va antes de todo', (t) => {
  const dir = newDir(t);
  oldWrite(dir, { ts: at(1), name: 'story-gate', status: 'ok', reason: 'x'.repeat(200) });
  log.appendSuceso(dir, 'answer', answer('skip', 2));
  fs.writeFileSync(gatesOf(dir), '');
  oldWrite(dir, { ts: at(3), name: 'review-ask', status: 'ok', sesion: 's-dest', kind: 'plan' });
  const rows = log.bitacoraConSucesos(dir, { tipos: ['answer'] }).renglones;
  assert.deepEqual(rows.map((r) => r.choice || r.name), ['skip', 'review-ask']);
});

// 🔴 Falla con: un gates.log recortado se relee y vuelve a sumar lo ya convertido después del retiro (revive a la coordinadora).
test('Conversion_TrimmedGates_DoesNotReviveWithdrawn — recortar gates.log no repite lo convertido ni revive una designación retirada', (t) => {
  const dir = newDir(t);
  const d = designation('s-a', 1);
  oldWrite(dir, { ts: at(0), name: 'story-gate', status: 'ok', reason: 'x'.repeat(300) });
  oldWrite(dir, d);
  oldWrite(dir, cw.confirmationRecord(d, at(2)));
  assert.equal(cw.designacionConfirmada({ dir }).sesion, 's-a');
  log.appendSuceso(dir, 'designation', withdrawal('s-a', 3));
  assert.equal(current(dir), null);
  // se saca el primer renglón, como un recorte: los demás cambian de posición y el archivo es otro
  const rest = fs.readFileSync(gatesOf(dir), 'utf8').split('\n').slice(1).join('\n');
  fs.writeFileSync(`${gatesOf(dir)}.tmp`, rest);
  fs.renameSync(`${gatesOf(dir)}.tmp`, gatesOf(dir));
  assert.equal(current(dir), null, 'sigue retirada');
  assert.equal(log.sucesos(dir, 'designation').length, 3, 'ni un renglón repetido');
});

// 🔴 Falla con: un gates.log reescrito con otra coordinadora, del mismo largo y con el mismo final, no se relee.
test('Conversion_RewrittenSameSizeSameEnd_ReadsNewDesignation — reescrito con el mismo largo y el mismo final, se ve la nueva', (t) => {
  const dir = newDir(t);
  const escribir = (sid) => {
    const d = designation(sid, 1);
    fs.writeFileSync(gatesOf(dir), `${JSON.stringify(d)}\n${JSON.stringify(cw.confirmationRecord(d, at(2)))}\n${JSON.stringify({ ts: at(3), name: 'story-gate', status: 'ok', reason: 'x'.repeat(100) })}\n`);
  };
  escribir('s-aaa');
  assert.equal(current(dir).sesion, 's-aaa');
  const largo = fs.statSync(gatesOf(dir)).size;
  escribir('s-bbb');
  assert.equal(fs.statSync(gatesOf(dir)).size, largo, 'mismo largo');
  assert.equal(current(dir).sesion, 's-bbb');
});

// 🔴 Falla con: con gates.log vaciado y crecido otra vez más allá de la posición vieja, un suceso de antes cae en el medio.
test('Mix_EmptiedThenGrown_OlderEventsStayFirst — vaciado y crecido de nuevo, lo de antes sigue antes de todo', (t) => {
  const dir = newDir(t);
  for (let i = 0; i < 3; i++) oldWrite(dir, { ts: at(0), name: 'story-gate', status: 'ok', reason: 'x'.repeat(100) });
  log.appendSuceso(dir, 'answer', answer('review', 1));
  fs.writeFileSync(gatesOf(dir), '');
  for (let i = 0; i < 20; i++) oldWrite(dir, { ts: at(2), name: 'story-gate', status: 'ok', reason: 'x'.repeat(100) });
  oldWrite(dir, { ts: at(3), name: 'review-ask', status: 'ok', sesion: 's-dest', kind: 'plan' });
  const rows = log.bitacoraConSucesos(dir, { tipos: ['answer'] }).renglones;
  assert.equal(rows[0].choice, 'review', 'la respuesta vieja va primero');
  assert.equal(rows[rows.length - 1].name, 'review-ask');
});

// 🔴 Falla con: una marca que no se puede mover después de escribir los dos renglones se informa como «no se anotó».
test('AppendEvent_MarkCannotMove_StillOk — si la marca no se mueve, el suceso escrito vale y se informa como escrito', (t) => {
  const dir = newDir(t);
  const rename = fs.renameSync;
  fs.renameSync = function (from, to) { if (String(to).endsWith(log.MARCA)) throw Object.assign(new Error('sin permiso'), { code: 'EACCES' }); return rename.call(fs, from, to); };
  let result;
  try { result = log.appendSuceso(dir, 'designation', designation('s-coord', 1)); } finally { fs.renameSync = rename; }
  assert.equal(result.ok, true);
  assert.equal(current(dir).sesion, 's-coord');
});

// 🔴 Falla con: dos sucesos con la misma posición cambian de orden.
test('Mix_SamePosition_CommonOrder — dos sucesos en la misma posición quedan en el orden del común', (t) => {
  const dir = newDir(t);
  const common = path.join(dir, log.FILE);
  fs.writeFileSync(gatesOf(dir), '');
  for (const choice of ['wait', 'review', 'skip']) {
    fs.appendFileSync(common, `${JSON.stringify({ ts: at(1), event: 'answer', answer: answer(choice, 1), gates_at: 0, copia: choice })}\n`);
  }
  assert.deepEqual(log.bitacoraConSucesos(dir, { tipos: ['answer'] }).renglones.map((r) => r.choice), ['wait', 'review', 'skip']);
});

// 🔴 Falla con: la memoria de quién coordina armada sobre gates.log se sigue usando.
test('CoordinatorMemo_BuiltOnGates_NotUsed — una memoria de antes, sobre gates.log, no se usa', (t) => {
  const dir = newDir(t);
  log.appendSuceso(dir, 'designation', designation('s-coord', 1));
  const st = fs.statSync(gatesOf(dir));
  fs.mkdirSync(path.join(dir, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'coordination', coord.MEMO), JSON.stringify({ size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, tail: '', session: 's-vieja', estado: cw.estadoInicial() }));
  assert.equal(coord.currentCoordinator({ stateDir: dir }).session, 's-coord');
});

// 🔴 Falla con: el candado se toma en cada lectura aunque no haya nada que convertir.
test('Conversion_NothingToConvert_NoLock — sin sucesos nuevos en gates.log, la lectura no toma el candado', (t) => {
  const dir = newDir(t);
  log.appendSuceso(dir, 'designation', designation('s-coord', 1));
  assert.equal(current(dir).sesion, 's-coord');
  oldWrite(dir, { ts: at(2), name: 'story-gate', status: 'ok' });
  const open = fs.openSync;
  let locks = 0;
  fs.openSync = function (p, ...rest) { if (String(p).endsWith('signatures-converted.lock')) locks++; return open.call(fs, p, ...rest); };
  try { assert.equal(log.convertirSucesos(dir).convertidos, 0); } finally { fs.openSync = open; }
  assert.equal(locks, 0);
});

// 🔴 Falla con: dos lectores que convierten a la vez duplican los renglones convertidos.
test('Conversion_FourReadersAtOnce_NoDuplicates — cuatro procesos convierten a la vez y cada renglón queda una vez', async (t) => {
  const dir = newDir(t);
  for (let i = 0; i < 200; i++) oldWrite(dir, { ...answer('review', 1), sesion: `s-${i}` });
  const code = `const l=require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'signature-log.js'))});process.stdout.write(String(l.sucesos(${JSON.stringify(dir)},'answer').length))`;
  const outputs = await Promise.all([0, 1, 2, 3].map(() => new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...fakeHomeEnv(dir) } });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.on('close', () => resolve(out));
  })));
  assert.deepEqual(outputs, ['200', '200', '200', '200']);
  assert.equal(commonRows(dir).length, 200);
});

// 🔴 Falla con: un renglón entero sin su fin de renglón se convierte dos veces al completarse.
test('Conversion_LineWithoutNewline_OnceWhenCompleted — un renglón sin fin de renglón cuenta y no se repite al completarse', (t) => {
  const dir = newDir(t);
  fs.writeFileSync(gatesOf(dir), JSON.stringify(designation('s-coord', 1)));
  assert.equal(current(dir).sesion, 's-coord');
  fs.appendFileSync(gatesOf(dir), '\n');
  assert.equal(log.sucesos(dir, 'designation').length, 1);
});

// 🔴 Falla con: un suceso que no es de su clase se anota igual.
test('AppendEvent_WrongClass_Throws — un renglón que no es de la clase no se escribe', (t) => {
  const dir = newDir(t);
  assert.throws(() => log.appendSuceso(dir, 'designation', answer('skip', 1)), (e) => e.code === 'EINVAL');
  assert.throws(() => log.appendSuceso(dir, 'nada', designation('s', 1)), (e) => e.code === 'EINVAL');
  assert.equal(fs.existsSync(gatesOf(dir)), false);
});
