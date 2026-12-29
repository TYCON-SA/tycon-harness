#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * close-and-gate-plan.test.js — la corrida abierta lleva un modo sin plan y el portón de la CI
 * (scripts/ci/tycon-ci-gate.js) pide igual su aprobación: el cierre (lib/pipeline-findings.js
 * `porQueElPortonPideElPlan`) frena por lo mismo, dice por qué y da una salida que anda.
 *
 *   T1   el modo predeterminado sin plan, puesto sin una persona: frena; elegido por una persona, no
 *   T2   una historia en dos partes, la otra con plan: frena; con la firma de una persona, no
 *   T3   la otra parte ya entró en `main` o en `dev` y ésta sigue en la misma rama: no frena
 *   T4   la otra parte va sin plan y se le sumó, o su constancia no se lee: frena
 *   T5   el único modo activo: la salida es sólo la firma, porque no hay qué elegir
 *   T6   sin una persona y con la otra parte con plan, o la otra sin persona: no ofrece elegir el modo, que no alcanzaría
 *   T7   la historia en otro repo, que trae el modo de la otra parte: frena
 *
 * stable-data: sin red; cada caso arma su casa, su perfil y su repo de git en temporales. El reloj es el de la máquina
 * porque el click del modo se mira contra él; ninguna aserción compara contra una fecha.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/close-and-gate-plan.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const MR = require('./lib/mode-run.js');

const { RAIZ, SCRIPTS, git, modo, fabrica } = MR;
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
const approvals = require(path.join(SCRIPTS, 'lib', 'approvals.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
const gate = require(path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
test.after(() => MR.limpiar());

const FALTA = 'sin-registro-de-aprobaciones';
const DEL_PLAN = [FALTA, 'sin-aprobacion-del-plan', 'registro-de-aprobaciones-invalido'];
const SIN_PLAN = modo('improvement', 'sin-plan', 'Sin plan', { plan: { on: false }, 'approve-plan': { on: false, checks: { by_person: false } } });
const MODOS = { 'sin-plan': SIN_PLAN };
const PREDETERMINADO = { 'new-feature': { ...fabrica('new-feature'), default: false }, 'sin-plan': { ...SIN_PLAN, default: true } };
const ROSTER = { version: 1, story: '9.9', implementer: { kind: 'sesion-principal', session_id: 's1' },
  reviewers: [{ agent: 'tycon-plugin-security-basics', kind: 'subagente', model: 'opus' }], iterations: 1, registro_aprobaciones: 1 };
const PLAN = `${JSON.stringify({ que: 'plan', cuando: '2026-12-06T12:00:00Z', tipo: 'manual', quien: 'ana@example.com', via: 'prueba' })}\n`;

/** Abre la corrida de `sid` y la deja con su lista de revisores. */
function abrir(E, sid, extra = []) {
  const a = E.arrancar(sid, extra);
  assert.equal(a.status, 0, a.stderr + a.stdout);
  const marker = E.leer(sid);
  assert.ok(marker.workMode, 'la corrida tomó su modo del registro');
  const runDir = pipeline.resolveRunDir(E.dir, '9.9', true, E.story, { marker });
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), JSON.stringify(ROSTER));
  return { E, sid, runDir };
}
/** El registro del modo predeterminado, puesto por un proceso. Va antes que los clicks de mode-run.js, que empiezan hace 50 minutos. */
function sinPersona(E, tanda = null) {
  // reloj: el registro se ordena contra los clicks, que el guion mira contra la hora de la máquina; no mide cuánto tarda nada
  const w = WMC.record({ live: true, ahora: Date.now() - 55 * 60000, presencia: { causa: 'proceso' }, casa: E.casa, tree: E.tree, sesion: 'ses-mr', cambio: E.rama, tanda, historia: '9.9', repo: E.dir });
  assert.equal(w.ok, true, w.motivo);
  assert.deepEqual([w.registro.como, w.registro.modo], ['sin-persona', 'sin-plan']);
}
const enDos = (story) => fs.writeFileSync(story, fs.readFileSync(story, 'utf8')
  .replace('files_to_modify:', 'pipelines:\n  - name: a\n    status: pending\n  - name: b\n    status: pending\nfiles_to_modify:'));
/** Un repo con la historia en dos partes, cada una con su modo elegido por la persona. */
function enPartes(a, b, modos = MODOS) {
  const E = MR.entorno({ modos });
  enDos(E.story);
  for (const [nombre, tanda] of [[a, 'a'], [b, 'b']]) if (nombre) MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre, tanda });
  return E;
}

const faltasDelCierre = ({ E, sid, runDir }) => {
  const r = pipeline.aprobacionesEnElRepoDeLaStory({ runDir, storyPath: E.story, storyId: '9.9', codeRepo: E.dir, maquetaAprobada: false, marker: E.leer(sid) });
  assert.equal(r.medido, true, r.motivo);
  return r.faltas;
};
/** Lo que piden sobre el plan el cierre de esa corrida y el portón, con la historia pasada a `done` en el mismo pedido. */
function losDos(C, destino = 'main') {
  const { E } = C;
  const repo = E.docs || E.dir;
  const cierre = faltasDelCierre(C).map((f) => f.regla);
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace(/^status: .*$/m, 'status: done'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'la historia');
  const r = gate.revisar({ repo, base: git(repo, 'rev-parse', `origin/${destino}`), modeGate: 'freno' });
  // sin esto, un portón que no miró la historia pasaría por uno que no pide nada
  assert.deepEqual(r.revisadas.map((x) => [x.story, x.a]), [['9.9', 'done']], r.error);
  assert.deepEqual(r.modo.rechazados, []);
  return { cierre, porton: r.hallazgos.map((h) => h.regla).filter((x) => DEL_PLAN.includes(x)) };
}
const FRENAN = { cierre: [FALTA], porton: [FALTA] };
const NO_FRENAN = { cierre: [], porton: [] };
const FIRMAR = 'la sesión corre el comando de abajo y la persona aprueba en la ventana o el cuadro que aparece (si la historia tiene pantalla, con su maqueta).';

/** «Preparar el pull request» con el guion de verdad y todo lo demás hecho: su renglón de esa falta, o null si no frena por ella. */
function renglonDelCierre({ E, sid, runDir }) {
  const m = E.leer(sid);
  E.escribir(sid, { ...m, stepsCompleted: m.workMode.pasos.filter((id) => id !== 'prepare-commit' && !S.byId(id).flag), stepsPending: ['prepare-commit'],
    checks: { tests: 'green', advisors: 'green' }, stepTimings: { reviewers: { completedAt: new Date(Date.now() - 60000).toISOString(), rounds: 1 } } });
  const w = E.correr('pipeline.js', ['write-findings', '--story', E.story, '--findings', '-'], sid, { input: '[]' });
  assert.equal(w.status, 0, w.stderr + w.stdout);
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), JSON.stringify(ROSTER));
  const r = E.correr('marker.js', ['complete-step', 'prepare-commit'], sid);
  const linea = r.stderr.split('\n').find((l) => l.startsWith(`   · ${path.basename(runDir)}: ${FALTA} — `));
  assert.equal(r.status, linea ? 2 : 0, r.stderr);
  if (linea) assert.match(r.stderr, /complete-step approve-plan --approved "<cita>" --out-of-order/, 'el comando de abajo');
  return linea ? linea.split(`${FALTA} — `)[1] : null;
}

test('T1 PredeterminadoSinPlanSinPersona_FrenaYElegirloLoAbre', () => {
  const E = MR.entorno({ modos: PREDETERMINADO });
  sinPersona(E);
  const C = abrir(E, 's-cg1');
  const texto = renglonDelCierre(C);
  const [antes, guion, repo, despues] = texto.split(/`node (.+work-mode-choice\.js) choose --repo (.+?)`/);
  assert.equal(antes, 'falta la aprobación del plan, y el portón la pide aunque «Sin plan» no lleve plan. Es porque ese modo lo puso el arnés y no lo eligió una persona. Salida: la sesión corre ');
  assert.equal(despues, ` y muestra el cuadro que devuelve, donde la persona elige el modo; o ${FIRMAR}`);
  assert.equal(fs.realpathSync(repo), E.dir);
  const elige = spawnSync(process.execPath, [guion, 'choose', '--repo', repo], { encoding: 'utf8', env: E.env('s-cg1'), cwd: E.dir });
  assert.equal(elige.status, 3, elige.stderr);
  assert.ok(JSON.parse(elige.stdout).questions[0].options.length > 1, 'el comando del mensaje devuelve el cuadro');
  const historia = fs.readFileSync(E.story, 'utf8');
  assert.deepEqual(losDos(C), FRENAN);
  fs.writeFileSync(E.story, historia);
  MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan' });
  assert.equal(renglonDelCierre(C), null, 'cerrar de nuevo pone al día la constancia que lee el portón');
  assert.deepEqual(losDos(C), NO_FRENAN);
});

// un modo propio sin plan, y «Cambio chico», el de fábrica, que una persona puede elegir para una historia
for (const segunda of ['Sin plan', 'Cambio chico']) {
  test(`T2 LaOtraParteConPlan_FrenaYLaFirmaLoAbre (${segunda})`, () => {
    const E = enPartes('Mejora', segunda);
    const A = abrir(E, 's-cg2a', ['--batch', 'a']);
    fs.writeFileSync(path.join(A.runDir, approvals.FILE), PLAN);
    const B = abrir(E, 's-cg2b', ['--batch', 'b']);
    assert.notEqual(A.runDir, B.runDir);
    const [f, ...mas] = faltasDelCierre(B);
    assert.deepEqual(mas, []);
    assert.equal(f.detalle, `falta la aprobación del plan, y el portón la pide aunque «${segunda}» no lleve plan. Es porque en la misma rama la parte «a» va con «Mejora», que sí lo lleva, y el portón mira todos los modos de la rama. Salida: ${FIRMAR}`);
    assert.deepEqual(losDos(B), FRENAN);
    // «Cambio chico» no trae revisores y su cierre pide otras cosas: el guion entero, con el modo propio
    if (segunda === 'Sin plan') assert.equal(renglonDelCierre(B), f.detalle, 'el guion, con el click en su máquina, dice lo mismo');
    const v = conVentana({ ...E.env('x'), NODE_OPTIONS: '' }, { via: 'click' });
    const firma = E.correr('marker.js', ['complete-step', 'approve-plan', '--approved', 'va sin plan', '--out-of-order'], B.sid,
      { env: { NODE_OPTIONS: `${v.NODE_OPTIONS} ${E.env('x').NODE_OPTIONS}`, WINDOW_PASSED_VIA: 'click' } });
    assert.equal(firma.status, 0, firma.stderr);
    assert.deepEqual(losDos(B), NO_FRENAN);
  });
}

for (const destino of ['main', 'dev']) {
  test(`T3 LaOtraParteYaEntro_NoFrena (${destino})`, () => {
    const E = enPartes('Mejora', null);
    const A = abrir(E, 's-cg3a', ['--batch', 'a']);
    fs.writeFileSync(path.join(A.runDir, approvals.FILE), PLAN);
    git(E.dir, 'add', '-A');
    git(E.dir, 'commit', '-q', '-m', 'la parte a');
    git(E.dir, 'push', '-q', 'origin', `HEAD:refs/heads/${destino}`);
    MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan', tanda: 'b' });
    assert.deepEqual(losDos(abrir(E, 's-cg3b', ['--batch', 'b']), destino), NO_FRENAN);
  });
}

test('T4 ALaOtraParteSeLeSumoElPlan_Frena', () => {
  const E = enPartes('Sin plan', 'Sin plan');
  const A = abrir(E, 's-cg4a', ['--batch', 'a']);
  fs.writeFileSync(path.join(A.runDir, approvals.FILE), PLAN);
  const B = abrir(E, 's-cg4b', ['--batch', 'b']);
  assert.deepEqual(faltasDelCierre(B), [], 'sin nada sumado, ninguna de las dos partes lleva plan');
  const { file } = RM.stampPath({ storyPath: E.story, tanda: 'a' });
  const constancia = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, constancia.slice(0, 40));
  assert.match(faltasDelCierre(B)[0].detalle, /no se puede leer la constancia del modo de otra parte \([0-9a-f]+\.json\)\. Salida: la sesión corre el comando de abajo/);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(constancia), sumados: ['plan', 'approve-plan'] }));
  assert.match(faltasDelCierre(B)[0].detalle, /la parte «a» va con «Sin plan», y se le sumó el plan, y el portón/);
  assert.deepEqual(losDos(B), FRENAN);
});

test('T5 UnicoModoActivo_LaSalidaEsLaFirma', () => {
  const E = MR.entorno({ modos: { ...Object.fromEntries(['new-feature', 'improvement', 'small-change', 'urgent'].map((id) => [id, { ...fabrica(id), default: false, archived: true }])), 'sin-plan': { ...SIN_PLAN, default: true } } });
  const w = WMC.record({ live: true, presencia: null, casa: E.casa, tree: E.tree, sesion: 'ses-mr', cambio: E.rama, tanda: null, historia: '9.9', repo: E.dir });
  assert.equal(w.registro && w.registro.sin_persona_por, 'only-mode', w.motivo);
  const C = abrir(E, 's-cg5');
  assert.ok(faltasDelCierre(C)[0].detalle.endsWith(`Es porque ese modo lo puso el arnés y no lo eligió una persona. Salida: ${FIRMAR}`));
  assert.deepEqual(losDos(C), FRENAN);
});

test('T6 SinPersonaYLaOtraParteConPlan_NoOfreceElegirElModo', () => {
  const E = enPartes('Mejora', null, PREDETERMINADO);
  sinPersona(E, 'b');
  const [f] = faltasDelCierre(abrir(E, 's-cg6', ['--batch', 'b']));
  assert.match(f.detalle, /la parte «a» va con «Mejora», que sí lo lleva/);
  assert.doesNotMatch(f.detalle, /choose/, 'elegirlo no alcanzaría');
  // el que puso el arnés es el de la otra parte: `choose` elegiría para ésta
  const F = enPartes(null, 'Sin plan', PREDETERMINADO);
  sinPersona(F, 'a');
  const [g] = faltasDelCierre(abrir(F, 's-cg6f', ['--batch', 'b']));
  assert.ok(g.detalle.endsWith(`Es porque el modo de la parte «a» lo puso el arnés y no lo eligió una persona. Salida: ${FIRMAR}`), g.detalle);
});

test('T7 LaHistoriaEnOtroRepoConLaOtraParte_Frena', () => {
  const E = MR.entorno({ modos: MODOS });
  const D = MR.repoDePrueba();
  enDos(D.story);
  MR.elegir({ casa: E.casa, dir: D.dir, tree: E.tree, nombre: 'Mejora', tanda: 'a' });
  MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan', tanda: 'b' });
  const X = { ...E, docs: D.dir, story: D.story, arrancar: (sid, extra) => E.correr('pipeline.js', ['start', '--story', D.story, '--repo', E.dir, '--brief', '--no-autonomous', ...extra], sid) };
  const C = abrir(X, 's-cg7', ['--batch', 'b']);
  assert.match(faltasDelCierre(C)[0].detalle, /la parte «a» va con «Mejora», que sí lo lleva/);
  assert.deepEqual(losDos(C), FRENAN);
});
