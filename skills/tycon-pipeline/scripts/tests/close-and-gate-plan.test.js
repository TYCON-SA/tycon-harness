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
 *   T5   el único modo activo: la salida es sólo la firma, porque no hay qué elegir; con pantalla, suma la maqueta
 *   T6   sin una persona y con la otra parte con plan, o la otra sin persona: no ofrece elegir el modo, que no alcanzaría
 *   T7   la historia en otro repo, que trae el modo de la otra parte: frena
 *   T9   en la rama hay además un modo que no es de ninguna parte, sin una persona o con plan: frena y lo nombra
 *   T8   el modo puesto sin una persona, y en la misma rama un click posterior para otra historia: frena; elegido para ésta, no
 *   T10  las dos partes sin una persona: frena por la otra y no ofrece elegir el modo, sea cual sea la que corre
 *   T11  sigue con el modo que el arnés puso para otra historia de la rama: es el suyo, y elegirlo para ésta lo abre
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
function sinPersona(E, tanda = null, { historia = '9.9', haceMin = 55 } = {}) {
  // reloj: el registro se ordena contra los clicks, que el guion mira contra la hora de la máquina; no mide cuánto tarda nada
  const w = WMC.record({ live: true, ahora: Date.now() - haceMin * 60000, presencia: { causa: 'proceso' }, casa: E.casa, tree: E.tree, sesion: 'ses-mr', cambio: E.rama, tanda, historia, repo: E.dir });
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
const ROJO = ', y el pedido saldría en rojo. Salida: que la persona apruebe el plan con el comando de abajo.';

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
  const [antes, guion, repo, despues] = texto.split(/`node "(.+work-mode-choice\.js)" choose --repo "(.+?)"`/);
  assert.equal(antes, 'falta aprobar el plan. El modo «Sin plan» no lo pide, pero lo puso el arnés y no una persona: así, el pedido saldría en rojo. Dos salidas: que la persona elija el modo (la sesión corre ');
  assert.equal(despues, ' y muestra el cuadro) o que apruebe el plan con el comando de abajo.');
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
    assert.equal(f.detalle, `falta aprobar el plan. «${segunda}» no lo pide, pero la parte «a» de esta historia va con «Mejora», que sí${ROJO}`);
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
    // en Windows, git puede dejarla con otros fines de línea que los de la base
    const { file } = RM.stampPath({ storyPath: E.story, tanda: 'a' });
    const constancia = fs.readFileSync(file, 'utf8');
    MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan', tanda: 'b' });
    const B = abrir(E, 's-cg3b', ['--batch', 'b']);
    fs.writeFileSync(file, constancia.replace(/\n/g, '\r\n'));
    assert.deepEqual(faltasDelCierre(B), []);
    // la que el pedido cambia vuelve a contar, y el nombre que trae no le da órdenes a la terminal
    const c = JSON.parse(constancia);
    fs.writeFileSync(file, JSON.stringify({ ...c, registro: { ...c.registro, nombre: 'Mejora\n\u001b[2J' } }));
    assert.match(faltasDelCierre(B)[0].detalle, /la parte «a» de esta historia va con «Mejora {2}\[2J», que sí,/);
    fs.writeFileSync(file, constancia);
    assert.deepEqual(losDos(B, destino), NO_FRENAN);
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
  // la de otra historia no cuenta, aunque lleve plan
  const deOtra = path.join(path.dirname(file), 'otra.json');
  fs.writeFileSync(deOtra, JSON.stringify({ ...JSON.parse(constancia), historia: 'specs/story-8.8-otra.md', sumados: ['plan'] }));
  assert.deepEqual(faltasDelCierre(B), []);
  fs.rmSync(deOtra);
  fs.writeFileSync(file, '[]');
  assert.match(faltasDelCierre(B)[0].detalle, / no se puede leer la constancia de un modo /, 'JSON que no es una constancia');
  fs.writeFileSync(file, constancia.slice(0, 40));
  assert.match(faltasDelCierre(B)[0].detalle, / no se puede leer la constancia de un modo \([0-9a-f]+\.json\), y el pedido/);
  const historia = fs.readFileSync(E.story, 'utf8');
  assert.deepEqual(losDos(B), FRENAN);
  fs.writeFileSync(E.story, historia);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(constancia), sumados: ['plan', 'approve-plan'] }));
  assert.ok(faltasDelCierre(B)[0].detalle.endsWith(` a la parte «a» de esta historia se le sumó el plan${ROJO}`));
  // la parte que se saca de la lista de la historia deja su constancia, y el portón la cuenta igual
  fs.writeFileSync(E.story, historia.replace('  - name: a\n    status: pending\n', ''));
  assert.deepEqual(losDos(B), FRENAN);
});

test('T5 UnicoModoActivo_LaSalidaEsLaFirma', (t) => {
  const E = MR.entorno({ modos: { ...Object.fromEntries(['new-feature', 'improvement', 'small-change', 'urgent'].map((id) => [id, { ...fabrica(id), default: false, archived: true }])), 'sin-plan': { ...SIN_PLAN, default: true } } });
  // el cierre pregunta por los modos de este arnés, que acá son los de fábrica: la prueba le da los de su perfil
  const modosActivos = WMC.modosActivos;
  t.mock.method(WMC, 'modosActivos', () => modosActivos(E.tree));
  // lo puso un proceso: que sea el único modo lo dice el perfil, no el registro
  sinPersona(E);
  const C = abrir(E, 's-cg5');
  const texto = 'falta aprobar el plan. El modo «Sin plan» no lo pide, pero lo puso el arnés y no una persona: así, el pedido saldría en rojo. Salida: que la persona apruebe el plan con el comando de abajo.';
  assert.equal(faltasDelCierre(C)[0].detalle, texto);
  // con pantalla, el mismo comando pide además la maqueta
  const historia = fs.readFileSync(E.story, 'utf8');
  fs.writeFileSync(E.story, historia.replace('- src/a.js', '- src/a.tsx'));
  assert.equal(faltasDelCierre(C)[0].detalle, `${texto} Con su maqueta.`);
  fs.writeFileSync(E.story, historia);
  assert.deepEqual(losDos(C), FRENAN);
});

test('T6 SinPersonaYLaOtraParteConPlan_NoOfreceElegirElModo', () => {
  const E = enPartes(null, 'Mejora', PREDETERMINADO);
  sinPersona(E, 'a');
  const deE = abrir(E, 's-cg6', ['--batch', 'a']);
  const [f] = faltasDelCierre(deE);
  assert.match(f.detalle, /la parte «b» de esta historia va con «Mejora», que sí,/);
  assert.doesNotMatch(f.detalle, /choose/, 'elegirlo no alcanzaría');
  // el que puso el arnés es el de la otra parte: `choose` elegiría para ésta
  const F = enPartes(null, 'Sin plan', PREDETERMINADO);
  sinPersona(F, 'a');
  const deF = abrir(F, 's-cg6f', ['--batch', 'b']);
  const [g] = faltasDelCierre(deF);
  assert.ok(g.detalle.endsWith(` el modo de la parte «a» de esta historia lo puso el arnés y no una persona${ROJO}`), g.detalle);
  // y la parte con plan puede ser de otra historia de la misma rama
  const H = enPartes(null, 'Sin plan');
  MR.elegir({ casa: H.casa, dir: H.dir, tree: H.tree, nombre: 'Mejora', tanda: 'a', historia: '8.8' });
  const deH = abrir(H, 's-cg6h', ['--batch', 'b']);
  const [h] = faltasDelCierre(deH);
  assert.ok(h.detalle.endsWith(` la parte «a» de la historia 8.8 va con «Mejora», que sí${ROJO}`), h.detalle);
  // el que se eligió para ésta cuenta aunque un click posterior, para otra, sea el último de esa parte
  const K = enPartes('Mejora', 'Sin plan');
  MR.elegir({ casa: K.casa, dir: K.dir, tree: K.tree, nombre: 'Sin plan', tanda: 'a', historia: '8.8' });
  const deK = abrir(K, 's-cg6k', ['--batch', 'b']);
  assert.ok(faltasDelCierre(deK)[0].detalle.endsWith(` la parte «a» de esta historia va con «Mejora», que sí${ROJO}`));
  for (const C of [deE, deF, deH, deK]) assert.deepEqual(losDos(C), FRENAN, C.sid);
});

// con las dos partes sin una persona, elegir el modo de ésta dejaría frenando a la otra, sea cual sea su nombre
for (const [propia, otra] of [['a', 'b'], ['b', 'a']]) {
  test(`T10 LasDosPartesSinPersona_NoOfreceElegirElModo (corre la ${propia})`, () => {
    const E = enPartes(null, null, PREDETERMINADO);
    sinPersona(E, 'a');
    sinPersona(E, 'b');
    const C = abrir(E, `s-cg10${propia}`, ['--batch', propia]);
    assert.equal(faltasDelCierre(C)[0].detalle, `falta aprobar el plan. «Sin plan» no lo pide, pero el modo de la parte «${otra}» de esta historia lo puso el arnés y no una persona${ROJO}`);
    assert.deepEqual(losDos(C), FRENAN);
  });
}

test('T9 UnModoDeLaRamaSinParte_FrenaYLoNombra', () => {
  const E = enPartes(null, 'Sin plan', PREDETERMINADO);
  sinPersona(E);
  const C = abrir(E, 's-cg9', ['--batch', 'b']);
  assert.ok(faltasDelCierre(C)[0].detalle.endsWith(` otro modo de la rama lo puso el arnés y no una persona${ROJO}`));
  // la historia corrió antes sin partes, y a esa corrida se le sumó el plan
  const constancia = (tanda) => RM.stampPath({ storyPath: E.story, tanda }).file;
  const c = JSON.parse(fs.readFileSync(constancia('b'), 'utf8'));
  fs.writeFileSync(constancia(null), JSON.stringify({ ...c, tanda: null, registro: { ...c.registro, tanda: null }, sumados: ['plan'] }));
  assert.ok(faltasDelCierre(C)[0].detalle.endsWith(` en la misma rama también está «Sin plan», con el plan sumado${ROJO}`));
  fs.rmSync(constancia(null));
  MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Mejora' });
  assert.ok(faltasDelCierre(C)[0].detalle.endsWith(` en la misma rama también está «Mejora», que sí${ROJO}`));
  assert.deepEqual(losDos(C), FRENAN);
});

test('T8 SinPersonaYUnClickPosteriorParaOtraHistoria_FrenaYElegirloLoAbre', () => {
  const E = MR.entorno({ modos: PREDETERMINADO });
  sinPersona(E);
  const C = abrir(E, 's-cg8');
  // el vigente de la rama pasa a ser uno que eligió una persona, pero no para esta historia
  MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan', historia: '8.8' });
  assert.match(renglonDelCierre(C) || '', /lo puso el arnés y no una persona: así, .* choose --repo /);
  const historia = fs.readFileSync(E.story, 'utf8');
  assert.deepEqual(losDos(C), FRENAN);
  fs.writeFileSync(E.story, historia);
  MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan' });
  assert.equal(renglonDelCierre(C), null, 'con el que la persona eligió para ella, cierra');
  assert.deepEqual(losDos(C), NO_FRENAN);
  // y si después el arnés le pone el modo a otra historia, frena por ése y no dice que el de ésta no lo eligió nadie
  fs.writeFileSync(E.story, historia);
  sinPersona(E, null, { historia: '8.8', haceMin: 1 });
  assert.ok(faltasDelCierre(C)[0].detalle.endsWith(` otro modo de la rama lo puso el arnés y no una persona${ROJO}`));
  assert.deepEqual(losDos(C), FRENAN);
});

test('T11 SigueConElModoQueElArnesPusoParaOtraHistoria_EsElSuyoYElegirloLoAbre', () => {
  const E = MR.entorno({ modos: PREDETERMINADO });
  sinPersona(E, null, { historia: '8.8' });
  const C = abrir(E, 's-cg11');
  assert.match(renglonDelCierre(C) || '', /^falta aprobar el plan\. El modo «Sin plan» no lo pide, pero lo puso el arnés y no una persona: así, .* Dos salidas: .* choose --repo /);
  const historia = fs.readFileSync(E.story, 'utf8');
  assert.deepEqual(losDos(C), FRENAN);
  fs.writeFileSync(E.story, historia);
  MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan' });
  assert.equal(renglonDelCierre(C), null);
  assert.deepEqual(losDos(C), NO_FRENAN);
});

for (const donde of ['de la historia', 'del código']) {
  test(`T7 LaHistoriaEnOtroRepoConLaOtraParte_Frena (elegida en el repo ${donde})`, () => {
    const E = MR.entorno({ modos: MODOS });
    const D = MR.repoDePrueba();
    enDos(D.story);
    MR.elegir({ casa: E.casa, dir: donde === 'de la historia' ? D.dir : E.dir, tree: E.tree, nombre: 'Mejora', tanda: 'a' });
    MR.elegir({ casa: E.casa, dir: E.dir, tree: E.tree, nombre: 'Sin plan', tanda: 'b' });
    const X = { ...E, docs: D.dir, story: D.story, arrancar: (sid, extra) => E.correr('pipeline.js', ['start', '--story', D.story, '--repo', E.dir, '--brief', '--no-autonomous', ...extra], sid) };
    const C = abrir(X, 's-cg7', ['--batch', 'b']);
    assert.match(faltasDelCierre(C)[0].detalle, /la parte «a» de esta historia va con «Mejora», que sí,/);
    // al abrir el pedido, los registros del código se copian al repo de la historia (`copyTo`), que es el que mira el portón
    fs.cpSync(path.join(E.dir, WMC.CARPETA), path.join(D.dir, WMC.CARPETA), { recursive: true });
    assert.deepEqual(losDos(C), FRENAN);
  });
}
