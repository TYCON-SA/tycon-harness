'use strict';
/**
 * plan-written.test.js — «Armar el plan» no cierra sin el plan escrito, y el cuadro de aprobarlo no se arma.
 *
 * Una aprobación sin plan escrito no deja programar: si la persona se entera después de su click, ese click se pierde.
 *
 *   T1  sin el archivo, el paso no cierra y dice dónde va; escrito ahí, el mismo comando cierra
 *   T2  con el archivo vacío, tampoco
 *   T3  con el plan en otra carpeta o con otro nombre, tampoco; movido a su lugar, cierra
 *   T4  un plan que no se puede leer no es «no está»: lo dice
 *   T5  una ejecución con la numeración vieja de los pasos cierra como siempre; su cuadro sí pide el plan
 *   T6  un modo que no arma el plan no pide nada
 *   T7  una ejecución abierta con la versión anterior, con el paso ya cerrado y sin plan: el cuadro no se arma y dice dónde
 *       va; con el plan escrito, sí
 *   T8  la carpeta de la ejecución ya no está: el plan de otra ejecución de la misma historia no cuenta
 *   T9  la carpeta que falta es de otro repo: escrito donde dice el mensaje, el paso cierra y el cuadro se arma
 *   T10 la carpeta de las ejecuciones no se puede leer: no dice que el plan no está
 *   T11 un marcador que no dice su repo, mirado desde otra carpeta: la carpeta borrada se nota igual
 *   T12 la carpeta donde va el plan no se puede crear: lo dice, con el error
 *
 * Corre: node --test skills/tycon-pipeline/scripts/tests/plan-written.test.js
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const MR = require('./lib/mode-run.js');

const PR = require(path.join(MR.SCRIPTS, 'lib', 'plan-review.js'));
const SOURCES = require(path.join(MR.RAIZ, 'scripts', 'lib', 'signature-sources.js'));
after(() => MR.limpiar());

const PLAN = ['# Plan', '', '## Qué hace', 'Cambia el número que exporta.', '', '## Archivos', '- src/a.js', '', '## Suposiciones sobre el código', '- `src/a.js:1` — exporta un número', ''].join('\n');
const APPROVE = ['marker.js', 'complete-step', 'approve-plan', '--approved', 'sí'];

/** Una ejecución recién abierta, sin modo de trabajo, con «Armar el plan» como el paso que sigue. */
function opened(sid) {
  const E = MR.entorno({ env: MR.llave({ dir: MR.tmp('plan-written-'), prendida: false }) });
  const s = E.arrancar(sid);
  assert.strictEqual(s.status, 0, s.stderr + s.stdout);
  const m = E.leer(sid);
  E.escribir(sid, { ...m, stepsCompleted: [...new Set([...m.stepsCompleted, 'validate-story'])], stepsPending: m.stepsPending.filter((p) => p !== 'validate-story') });
  const planFile = path.join(m.runDir, 'step-02-bmad-plan.md');
  return { E, planFile, close: () => E.correr('marker.js', ['complete-step', 'plan'], sid), done: () => E.leer(sid).stepsCompleted.includes('plan'), marker: () => E.leer(sid) };
}
/** El paso no cerró, y el mensaje dice `what` y la ruta donde va el plan. */
function refused(L, what) {
  const r = L.close();
  assert.strictEqual(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, what);
  assert.ok(r.stderr.includes(L.planFile), `dice dónde va: ${r.stderr}`);
  assert.ok(!L.done(), 'el paso sigue abierto');
  return r;
}
function closes(L) {
  const r = L.close();
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.ok(L.done(), 'el paso cerró');
}

// 🔴 Falla con: cerrar «Armar el plan» sin mirar si el plan está.
test('T1 CompleteStepPlan_WithoutPlan_Refuses_AndSaysWhere', () => {
  const L = opened('s-pw1');
  const r = refused(L, /el plan no está escrito/);
  assert.match(r.stderr, /repetí este comando/);
  const log = fs.readFileSync(path.join(L.E.estado(), 'gates.log'), 'utf8');
  assert.match(log, /"name":"plan-not-written","status":"blocked"/, 'el freno queda anotado');
  fs.writeFileSync(L.planFile, PLAN);
  closes(L);
});

test('T2 CompleteStepPlan_EmptyPlan_Refuses', () => {
  const L = opened('s-pw2');
  for (const empty of ['', ' \n\t\n']) {
    fs.writeFileSync(L.planFile, empty);
    refused(L, /el archivo del plan está vacío/);
  }
});

// 🔴 Falla con: buscar el plan en otro lugar que el que lee la aprobación.
test('T3 CompleteStepPlan_PlanSomewhereElse_Refuses_UntilMoved', () => {
  const L = opened('s-pw3');
  const elsewhere = path.join(path.dirname(path.dirname(L.planFile)), 'otra-carpeta', 'step-02-bmad-plan.md');
  fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
  fs.writeFileSync(elsewhere, PLAN);
  refused(L, /el plan no está escrito/);
  const otherName = path.join(path.dirname(L.planFile), 'step-03-plan.md');
  fs.writeFileSync(otherName, PLAN);
  refused(L, /Si lo escribiste en otro lado, pasalo ahí/);
  fs.renameSync(otherName, L.planFile);
  closes(L);
});

test('T4 CompleteStepPlan_UnreadablePlan_SaysItCouldNotRead', () => {
  const L = opened('s-pw4');
  fs.mkdirSync(L.planFile);
  const r = refused(L, /no pude leer el plan \(E[A-Z]+\)/);
  assert.doesNotMatch(r.stderr, /no está escrito|Escribilo en/);
});

// 🔴 Falla con: decir que el plan no está cuando lo que no se pudo leer es la carpeta de las ejecuciones: la sesión
// escribía otra vez un plan que quizá ya estaba.
test('T10 CompleteStepPlan_UnreadableRunsFolder_DoesNotSayItIsMissing', () => {
  const L = opened('s-pw10');
  const runs = path.dirname(path.dirname(L.planFile));
  fs.rmSync(runs, { recursive: true });
  fs.writeFileSync(runs, 'no es una carpeta');
  const { runDir, ...m } = L.marker();
  assert.ok(runDir);
  L.E.escribir('s-pw10', m);
  const r = L.close();
  assert.strictEqual(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /no pude leer el plan \(no puedo leer .*pipeline-runs/);
  assert.match(r.stderr, /puede que el plan esté/);
  assert.doesNotMatch(r.stderr, /no está escrito|Escribilo en|no da una clave/);
  assert.ok(!L.done(), 'el paso sigue abierto');
});

// 🔴 Falla con: decir «puede que el plan esté» cuando falta de verdad y lo que no se pudo fue crear su carpeta.
// En Windows y como root, el permiso de la carpeta no frena a mkdir: ahí no se mide.
test('T12 CompleteStepPlan_FolderCannotBeCreated_SaysThat', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, (t) => {
  const L = opened('s-pw12');
  const runs = path.dirname(path.dirname(L.planFile));
  fs.rmSync(path.dirname(L.planFile), { recursive: true });
  fs.chmodSync(runs, 0o555);
  t.after(() => fs.chmodSync(runs, 0o755));
  const r = L.close();
  assert.strictEqual(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /el plan no está escrito/);
  assert.match(r.stderr, /No pude preparar la carpeta donde va \(EACCES/);
  assert.doesNotMatch(r.stderr, /puede que el plan esté|Escribilo en/);
});

// 🔴 Falla con: buscar el repo de la ejecución en la carpeta del proceso cuando el marcador no lo dice: la carpeta borrada
// no se detectaba y valía el plan de otra ejecución.
test('T11 RunFolderGone_MarkerWithoutRepo_SeenFromAnotherFolder', () => {
  const L = opened('s-pw11');
  const runDir = path.dirname(L.planFile);
  const previous = `${runDir.replace(/\d{14}$/, '')}20200101000000`;
  fs.mkdirSync(previous, { recursive: true });
  fs.writeFileSync(path.join(previous, 'step-02-bmad-plan.md'), PLAN);
  fs.rmSync(runDir, { recursive: true });
  const { repoPath, ...m } = L.marker();
  assert.ok(repoPath);
  // este proceso corre en el repo del arnés, no en el de la ejecución
  const card = SOURCES.partesDe({ firma: 'plan-approval', palabras: APPROVE, marcador: m });
  assert.match(card.error || '', /el plan no está escrito/, JSON.stringify(card));
});

// 🔴 Falla con: pedirle el plan a una ejecución de antes, que lo tiene con otro nombre o no lo guardaba.
test('T5 CompleteStep_OldNumbering_ClosesAsBefore', () => {
  const L = opened('s-pw5');
  const m = { ...L.marker(), stepsCompleted: [0, 1], stepsPending: [2, 3, 4, 5, 6, 7, 8] };
  delete m.stepScheme;
  L.E.escribir('s-pw5', m);
  const r = L.E.correr('marker.js', ['complete-step', '2'], 's-pw5');
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.ok(L.marker().stepsCompleted.map(String).includes('2'), 'el paso cerró');
  // el cuadro sí mira el plan: con esa numeración, aprobar sin él tampoco deja programar
  const card = () => SOURCES.partesDe({ firma: 'plan-approval', palabras: APPROVE, marcador: L.marker() });
  assert.match(card().error || '', /el plan no está escrito/);
  fs.writeFileSync(L.planFile, PLAN);
  assert.ok(!card().error, card().error);
});

test('T6 ModeWithoutPlan_AsksNothing', () => {
  const L = opened('s-pw6');
  const withMode = (pasos) => ({ ...L.marker(), workMode: { id: 'x', nombre: 'X', pasos } });
  assert.strictEqual(PR.missingPlan(withMode(['start', 'implement', 'run-tests', 'prepare-commit'])), null);
  assert.ok(PR.missingPlan(withMode(['start', 'plan', 'approve-plan', 'implement'])), 'con el paso, sí lo pide');
});

// 🔴 Falla con: armar el cuadro sin plan, o con un plan vacío, y que la persona gaste su click.
test('T7 OpenRunFromBefore_CardIsNotBuilt_UntilThePlanIsWritten', () => {
  const L = opened('s-pw7');
  const m = L.marker();
  L.E.escribir('s-pw7', { ...m, stepsCompleted: [...m.stepsCompleted, 'plan'], stepsPending: m.stepsPending.filter((p) => p !== 'plan') });
  const card = () => SOURCES.partesDe({ firma: 'plan-approval', palabras: APPROVE, marcador: L.marker() });
  for (const [write, what] of [[() => {}, /el plan no está escrito/], [() => fs.writeFileSync(L.planFile, '\n'), /el archivo del plan está vacío/]]) {
    write();
    const r = card();
    assert.match(r.error || '', what);
    assert.ok(r.error.includes(L.planFile), r.error);
    assert.match(r.error, /volvé a pedir la firma/);
  }
  fs.writeFileSync(L.planFile, PLAN);
  const r = card();
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.queHace, ['Cambia el número que exporta.']);
});

// 🔴 Falla con: tomar por escrito el plan de otra ejecución de la misma historia.
test('T8 RunFolderGone_AnotherRunsPlanDoesNotCount', () => {
  const L = opened('s-pw8');
  const runDir = path.dirname(L.planFile);
  const previous = `${runDir.replace(/\d{14}$/, '')}20200101000000`;
  fs.mkdirSync(previous, { recursive: true });
  fs.writeFileSync(path.join(previous, 'step-02-bmad-plan.md'), PLAN);
  fs.rmSync(runDir, { recursive: true });
  const card = SOURCES.partesDe({ firma: 'plan-approval', palabras: APPROVE, marcador: L.marker() });
  assert.ok((card.error || '').includes(L.planFile), JSON.stringify(card));
  refused(L, /el plan no está escrito/);
  fs.writeFileSync(L.planFile, PLAN);
  closes(L);
});

// 🔴 Falla con: dar por faltante el plan porque falta una carpeta de otro repo, que el cierre no usa ni nombra: la sesión
// escribía el plan donde le decían y el paso seguía sin cerrar.
test('T9 RunFolderOfAnotherRepoGone_WritingWhereItSaysCloses', () => {
  const L = opened('s-pw9');
  const runs = path.dirname(path.dirname(L.planFile));
  fs.rmSync(runs, { recursive: true });
  L.E.escribir('s-pw9', { ...L.marker(), runDir: path.join(MR.tmp('plan-written-otro-'), '.advisors', 'pipeline-runs', '9.9-20200101000000') });
  const r = L.close();
  assert.strictEqual(r.status, 2, r.stderr + r.stdout);
  const where = (/Escribilo en (.+?step-02-bmad-plan\.md)/.exec(r.stderr) || [])[1];
  assert.ok(where && fs.realpathSync(path.dirname(where)).startsWith(fs.realpathSync(L.E.dir)), `la ruta es del repo de la ejecución: ${r.stderr}`);
  fs.writeFileSync(where, PLAN);
  closes(L);
  const card = SOURCES.partesDe({ firma: 'plan-approval', palabras: APPROVE, marcador: L.marker() });
  assert.ok(!card.error, card.error);
});
