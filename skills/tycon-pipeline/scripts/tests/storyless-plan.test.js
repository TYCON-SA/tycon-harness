#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * storyless-plan.test.js — el plan de un cambio sin historia (lib/storyless-plan.js): en un modo que trae «Aprobar el
 * plan», el camino corto no deja escribir código hasta que una persona aprueba el plan.
 *
 *   T1   sin modo, el freno de edición decide lo mismo que antes, caso por caso
 *   T2   un modo sin plan («Cambio chico») no pide nada
 *   T3   con plan y sin plan escrito, el código frena y la salida dice dónde escribirlo; lo que no es código pasa
 *   T4   con el plan escrito y sin aprobar, frena; aprobado por una persona, pasa
 *   T5   sólo una persona: la delegación, la revisión, la firma de trámite y la firma para otra sesión no aprueban
 *   T6   el plan que cambia después de aprobado, o la rama que cambia, vuelve a frenar
 *   T7   un modo del camino corto que no se entiende no es «sin plan»: frena y dice cómo volver a abrirlo
 *   T8   sólo cuenta el modo del camino corto: el registro de la rama no decide
 *   T9   sin historia se miden dependencias nuevas y concurrencia
 *   T10  lo que todavía no corre sin historia sale de mode-owed.js (un doble acá); sin esa tabla, se dice que no se sabe
 *   T11  con historia abierta, nada cambia: el freno mira la corrida y no el camino corto
 *   T12  el arreglo de un rojo de CI no lo mira
 *   T13  los topes del camino corto siguen: la lista cerrada y el cupo frenan aunque el plan esté aprobado
 *   T14  el cuadro de la firma muestra «Qué hace», los archivos, las reglas y lo que no corre
 *   T15  la aprobación vive en su propia carpeta: los carriles de la sesión siguen siendo los mismos (la vuelta atrás)
 *   T16  de punta a punta: complete-step approve-plan sin corrida aprueba con la ventana, y por delegación no
 *   T17  el pedido no dice «aprobó» de un plan que cambió, y nombra el código que el plan no nombra
 *   T18  un camino corto abierto con la versión de antes (sin el modo) sigue «sin modo» al actualizar
 *   T19  en la terminal la persona aprueba nombrando la sesión
 *   T20  el cuadro de la firma, sin corrida, muestra el plan del camino corto
 *   T21  un camino corto cerrado y abierto otra vez con el mismo número no hereda la aprobación; ampliarlo, sí
 *   T22  sin ver el plan no se aprueba (ventana, «aprobado» escrito, terminal) y el mensaje lo muestra entero; por el cuadro, sí
 *   T23  el freno real (story-gate-io evaluate) frena con el plan pendiente y deja pasar aprobado
 *   T24  las ramas de aprobar que no aprueban (sin cita, sin secciones, plan que cambia, vía sin persona, otro repo) y el «ya aprobó»
 *   T25  un modo con plan y un repo que no se encuentra frena: git que falla no es «sin plan»
 *   T26  manifiestos sueltos en la raíz, carpetas del plan y «./»
 *   T27  el flujo entero: freno, plan, cuadro, firma real en otro proceso, freno otra vez, plan que cambia y pedido
 *   T28  una ruta del plan que sale del repo («../») no es del plan
 *
 * stable-data: cada prueba arma su casa, su repo de git y su estado en temporales; nunca toca la casa real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/storyless-plan.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const SP = require(path.join(SCRIPTS, 'lib', 'storyless-plan.js'));
const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
const { sinLaMaquina } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const MARKER = path.join(SCRIPTS, 'marker.js');
const CUENTA = path.join(__dirname, 'lib', 'account-home-stub.js');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

/** Un repo de producto con `main` y la rama de trabajo. */
function repo(rama = 'wt/arreglo') {
  const dir = tmp('slp-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tycon', 'README.md'), 'x\n');
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'switch', '-q', '-c', rama);
  return dir;
}

/** El modo de fábrica `id` como lo lleva un carril (run-mode.js workModeOf). */
function modo(id) {
  const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
  return RM.workModeOf({ copia, modo: copia.id, nombre: copia.name, huella_modo: sha(JSON.stringify(copia)), tanda: null });
}
const CON_PLAN = 'new-feature';
const SIN_PLAN = 'small-change';

/** Un carril firmado de la sesión `sid` en `estado`, sobre `dir`, con `extra` (el modo, la lista). */
function carril(estado, sid, dir, extra = {}) {
  fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const a = path.join(dir, 'src', 'a.js');
  const c = { reason: 'arreglo del combo de clientes', maxFiles: 5, allowedFiles: [a], files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', cwd: dir, ...extra };
  fs.writeFileSync(path.join(estado, 'adhoc', `${sid}.json`), JSON.stringify(c));
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return c;
}

const PLAN = '# Plan\n\n## Qué hace\n\n- cambia el combo de clientes\n\n## Archivos\n\n- src/a.js\n';
function escribirPlan(dir, numero, texto = PLAN) {
  const f = SP.planPath(dir, numero);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, texto);
  return f;
}

/** Aprobar en proceso con la firma que devuelve `via` (y que pasa por `antes`, como la ventana). */
function aprobarCon(estado, sid, dir, via, o = {}) {
  let llamada = null;
  const r = SP.aprobar({ stateDir: estado, sesion: sid, paso: 'approve-plan', cita: 'sí, va', cwd: dir, conversacion: () => ({ legible: true, mostrado: true }), ...o,
    firmar: (resumen, antes) => {
      llamada = { resumen };
      const n = antes(via);
      if (n && n.codigo) return { negada: n };
      return { via, constancia: { via } };
    } });
  return { r, llamada };
}

/** El veredicto del freno para `archivo` con el carril de la sesión y el freno del plan calculado como el borde. */
function decidir(estado, sid, dir, archivo, { marker = null, conPlan = true } = {}) {
  const adhoc = io.readAdhoc(estado, sid);
  const storylessPlan = conPlan && adhoc && !(marker && marker.storyId) && gate.isCodeFile(archivo)
    ? SP.frenoDeEdicion({ stateDir: estado, numero: sid, adhoc, abs: archivo }) : null;
  return gate.computeStoryGate({ filePath: archivo, stateDir: estado, homeDir: os.homedir(), repoRoot: dir, repoHasTycon: true, repoHasStories: false,
    marker, adhoc, isHarness: false, adhocRepoRoot: dir, listGateEnabled: true, storylessPlan });
}

test('T1 SinModo_ElFrenoDecideComoAntes', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's1', dir);
  const casos = [path.join(dir, 'src', 'a.js'), path.join(dir, 'src', 'b.js'), path.join(dir, 'README.md'), path.join(dir, 'src', 'a.test.js')];
  for (const f of casos) {
    const antes = decidir(estado, 's1', dir, f, { conPlan: false });
    const despues = decidir(estado, 's1', dir, f);
    assert.deepEqual(despues, antes, `mismo veredicto para ${path.basename(f)}`);
  }
  assert.equal(SP.frenoDeEdicion({ stateDir: estado, numero: 's1', adhoc: io.readAdhoc(estado, 's1'), abs: casos[0] }), null);
});

test('T2 ModoSinPlan_NoPideNada', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's2', dir, { workMode: modo(SIN_PLAN) });
  assert.equal(SP.frenoDeEdicion({ stateDir: estado, numero: 's2', adhoc: io.readAdhoc(estado, 's2'), abs: path.join(dir, 'src', 'a.js') }), null);
  assert.equal(decidir(estado, 's2', dir, path.join(dir, 'src', 'a.js')).action, 'pass');
});

test('T3 ConPlanSinEscribir_FrenaYDiceDonde', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's3', dir, { workMode: modo(CON_PLAN) });
  const v = decidir(estado, 's3', dir, path.join(dir, 'src', 'a.js'));
  assert.equal(v.action, 'block');
  assert.equal(v.kind, 'storyless-plan');
  assert.match(v.reason, /«Armar el plan» falta/);
  const texto = gate.blockMessage(v, { filePath: path.join(dir, 'src', 'a.js') });
  assert.ok(texto.includes(SP.planPath(dir, 's3').split(path.sep).join('/')) || texto.includes(SP.planPath(dir, 's3')), texto);
  assert.match(texto, /complete-step approve-plan --approved/);
  const alPlan = decidir(estado, 's3', dir, SP.planPath(dir, 's3'));
  assert.equal(alPlan.action, 'pass', `escribir el plan pasa: ${JSON.stringify(alPlan)}`);
});

test('T4 PlanSinAprobarFrena_AprobadoPorUnaPersonaPasa', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's4', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's4');
  const a = path.join(dir, 'src', 'a.js');
  const v = decidir(estado, 's4', dir, a);
  assert.equal(v.kind, 'storyless-plan');
  assert.match(v.reason, /«Aprobar el plan» sigue pendiente/);
  const { r } = aprobarCon(estado, 's4', dir, 'click');
  assert.equal(r.codigo, 0, r.mensajes.join('\n'));
  assert.equal(decidir(estado, 's4', dir, a).action, 'pass');
  const ap = JSON.parse(fs.readFileSync(SP.approvalPath(estado, 's4'), 'utf8'));
  assert.equal(ap.via, 'click');
  assert.equal(ap.planSha, sha(PLAN));
  assert.equal(ap.rama, 'wt/arreglo');
  // el renglón del pedido, con las palabras de una historia: limpio no nombra las medidas; otra rama no lo ve
  const doble = { noCorreSinHistoria: () => [{ id: 'plan-review', nombre: 'Revisar el plan' }] };
  assert.deepEqual(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['src/a.js', 'src/a.test.js'], owed: doble }),
    ['Aprobó el plan: una persona', 'Revisar el plan: todavía no corre sin historia']);
  assert.deepEqual(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/otra', owed: doble }), []);
  assert.deepEqual(SP.lineasDelPedido({ stateDir: tmp('slp-vacio-'), repo: dir, rama: 'wt/arreglo', owed: doble }), []);
});

test('T17 ElPedidoNoDiceAproboDeOtroPlan', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's17', dir, { workMode: modo(CON_PLAN), allowedFiles: [path.join(dir, 'src', 'a.js'), path.join(dir, 'src', 'b.js'), path.join(dir, 'package.json')] });
  fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
  escribirPlan(dir, 's17', '## Qué hace\n\n- cambia el combo\n\n## Archivos\n\n- src/a.js\n- package.json\n');
  assert.equal(aprobarCon(estado, 's17', dir, 'click').r.codigo, 0);
  const doble = { noCorreSinHistoria: () => [] };
  // el código tocó un archivo que el plan no nombra (dentro de la lista del camino corto): se dice
  const deMas = SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['src/a.js', 'src/b.js'], owed: doble });
  assert.deepEqual(deMas, ['Aprobó el plan: una persona; el código toca además lo que el plan no nombra: src/b.js', 'cambia dependencias (package.json)']);
  // el plan cambió después de aprobado: no dice «aprobó» a secas
  escribirPlan(dir, 's17', '## Qué hace\n\n- otra cosa\n\n## Archivos\n\n- src/a.js\n');
  assert.equal(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['src/a.js'], owed: doble })[0],
    'Aprobó el plan: una persona, pero el plan cambió después: así no lo aprobó nadie');
});

test('T5 SoloUnaPersona_NingunaOtraViaAprueba', () => {
  for (const via of ['delegacion', 'revision', 'automatica', 'avisado']) {
    const estado = tmp('slp-estado-');
    const dir = repo();
    carril(estado, 's5', dir, { workMode: modo(CON_PLAN) });
    escribirPlan(dir, 's5');
    const { r } = aprobarCon(estado, 's5', dir, via);
    assert.notEqual(r.codigo, 0, `${via} no aprueba`);
    assert.equal(fs.existsSync(SP.approvalPath(estado, 's5')), false, `${via}: no quedó aprobación`);
    assert.equal(decidir(estado, 's5', dir, path.join(dir, 'src', 'a.js')).kind, 'storyless-plan');
  }
  // para otra sesión (la coordinadora con --for-session): ni se pide la firma
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's5b', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's5b');
  const { r, llamada } = aprobarCon(estado, 's5b', dir, 'click', { paraOtra: true });
  assert.equal(r.codigo, 2);
  assert.equal(llamada, null, 'no pidió la firma');
  assert.match(r.mensajes[0], /lo aprueba la persona en la sesión del cambio/);
});

test('T6 PlanOTramaCambiados_FrenaOtraVez', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's6', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's6');
  assert.equal(aprobarCon(estado, 's6', dir, 'ventana').r.codigo, 0);
  const a = path.join(dir, 'src', 'a.js');
  assert.equal(decidir(estado, 's6', dir, a).action, 'pass');
  escribirPlan(dir, 's6', `${PLAN}\n- src/b.js\n`);
  const v = decidir(estado, 's6', dir, a);
  assert.equal(v.kind, 'storyless-plan');
  assert.match(v.reason, /el plan cambió desde que se aprobó/);
  escribirPlan(dir, 's6');
  assert.equal(decidir(estado, 's6', dir, a).action, 'pass', 'el plan aprobado otra vez igual');
  git(dir, 'switch', '-q', '-c', 'wt/otra');
  assert.match(decidir(estado, 's6', dir, a).reason, /otra rama/);
});

test('T7 ModoQueNoSeEntiende_FrenaYDiceComoVolverAAbrir', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  for (const roto of [{ id: CON_PLAN, nombre: 'Funcionalidad nueva' }, 'new-feature', 7]) {
    carril(estado, 's7', dir, { workMode: roto });
    const v = decidir(estado, 's7', dir, path.join(dir, 'src', 'a.js'));
    assert.equal(v.action, 'block', `${JSON.stringify(roto)} no es «sin plan»`);
    assert.equal(v.kind, 'storyless-mode-unread');
    assert.match(v.reason, /lleva un modo de trabajo que no entiendo/);
    const texto = gate.blockMessage(v, { filePath: path.join(dir, 'src', 'a.js') });
    assert.match(texto, /marker\.js adhoc clear/);
    assert.match(texto, /lo firma ella/);
  }
});

test('T8 SoloElModoDelCaminoCorto_ElRegistroDeLaRamaNoDecide', () => {
  // un carril sin modo es «sin modo», aunque la rama tenga un modo con plan de una historia (no se lee el registro)
  assert.deepEqual(SP.modoDelCarril({ adhoc: { reason: 'x' } }), { workMode: null, fuente: null });
  assert.deepEqual(SP.modoDelCarril({ adhoc: { reason: 'x', workMode: null } }), { workMode: null, fuente: null });
  const m = SP.modoDelCarril({ adhoc: { workMode: modo(CON_PLAN) } });
  assert.equal(m.workMode.id, CON_PLAN);
  assert.equal(m.fuente, 'carril');
  const fuente = fs.readFileSync(path.join(SCRIPTS, 'lib', 'storyless-plan.js'), 'utf8');
  assert.doesNotMatch(fuente, /\.modeOf\(|writtenRecord|work-mode-choices/, 'la pieza no lee el registro de la rama');
});

test('T9 SinHistoria_MideDependenciasYConcurrencia', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'src', 'cola.js'), "const { Worker } = require('worker_threads');\nmodule.exports = () => new Worker('x');\n");
  fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
  const texto = '## Qué hace\n\n- suma una cola\n\n## Archivos\n\n- src/cola.js\n- package.json\n';
  const m = SP.medirReglas({ repo: dir, texto, adhoc: { allowedFiles: [] }, pasos: modo(CON_PLAN).pasos });
  assert.equal(m.dependencias.archivo, 'package.json');
  assert.equal(m.concurrencia.archivo, 'src/cola.js');
  assert.ok(m.lineas.some((l) => /^dependencias nuevas: puede traer una, por package\.json/.test(l)), m.lineas.join('\n'));
  assert.ok(m.lineas.some((l) => /^concurrencia: src\/cola\.js/.test(l)), m.lineas.join('\n'));
  const limpio = SP.medirReglas({ repo: dir, texto: '## Archivos\n\n- src/a.js\n', adhoc: {}, pasos: null });
  assert.ok(limpio.lineas.includes('dependencias nuevas: ninguna en los archivos del plan'));
  assert.ok(limpio.lineas.includes('concurrencia: ninguna en los archivos del plan'));
});

test('T10 LoQueNoCorre_SaleDeModeOwed', () => {
  const doble = { noCorreSinHistoria: () => [{ id: 'plan-review', nombre: 'Revisar el plan' }] };
  assert.deepEqual(SP.lineasDeLoQueNoCorre(SP.loQueNoCorre(modo(CON_PLAN), { owed: doble })), ['Revisar el plan: todavía no corre sin historia']);
  const roto = { noCorreSinHistoria: () => { throw new Error('tabla rota'); } };
  assert.match(SP.lineasDeLoQueNoCorre(SP.loQueNoCorre(modo(CON_PLAN), { owed: roto }))[0], /no pude saber qué no corre sin historia \(tabla rota\)/);
});

test('T11 ConHistoria_NadaCambia', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's11', dir, { workMode: modo(CON_PLAN) });
  const marker = { storyId: '9.9', repoPath: dir, stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement'] };
  const v = decidir(estado, 's11', dir, path.join(dir, 'src', 'a.js'), { marker });
  assert.equal(v.action, 'pass');
  assert.match(v.reason, /carril story/);
});

test('T12 RojoDeCI_NoLoMira', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's12', dir, { workMode: modo(CON_PLAN), ciRojo: { pedido: 1 } });
  assert.equal(SP.frenoDeEdicion({ stateDir: estado, numero: 's12', adhoc: io.readAdhoc(estado, 's12'), abs: path.join(dir, 'src', 'a.js') }), null);
});

test('T13 LosTopesSiguen_ConElPlanAprobado', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  // el mismo camino corto (misma apertura), ampliado con otra firma: la aprobación sigue valiendo
  const declaredAt = '2026-12-28T10:00:00.000Z';
  carril(estado, 's13', dir, { workMode: modo(CON_PLAN), declaredAt, firmadaEn: declaredAt });
  escribirPlan(dir, 's13');
  assert.equal(aprobarCon(estado, 's13', dir, 'click').r.codigo, 0);
  assert.equal(decidir(estado, 's13', dir, path.join(dir, 'src', 'fuera.js')).kind, 'adhoc-out-of-list');
  const lleno = Array.from({ length: 5 }, (_, i) => path.join(dir, 'src', `x${i}.js`));
  carril(estado, 's13', dir, { workMode: modo(CON_PLAN), declaredAt, firmadaEn: '2026-12-28T11:00:00.000Z', allowedFiles: [...lleno, path.join(dir, 'src', 'a.js')], files: lleno });
  assert.equal(decidir(estado, 's13', dir, path.join(dir, 'src', 'a.js')).kind, 'adhoc-cap');
});

test('T14 ElCuadro_MuestraQueHaceArchivosReglasYLoQueNoCorre', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's14', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's14');
  const doble = { noCorreSinHistoria: () => [{ id: 'plan-review', nombre: 'Revisar el plan' }] };
  const p = SP.partesDelCuadro({ estado, destino: 's14', cwd: dir, cita: 'sí, va', owed: doble });
  assert.deepEqual(p.queHace, ['cambia el combo de clientes']);
  assert.deepEqual(p.archivos, ['src/a.js']);
  assert.equal(p.cita, 'sí, va');
  assert.match(p.nota, /Lo aprueba una persona/);
  assert.match(p.nota, /dependencias nuevas: ninguna/);
  assert.match(p.nota, /Revisar el plan: todavía no corre sin historia/);
  assert.ok(p.fuente.startsWith(PLAN), 'la huella del click cubre el plan entero');
  // sin modo con plan, el cuadro sigue como siempre
  carril(estado, 's14b', dir, { workMode: modo(SIN_PLAN) });
  assert.equal(SP.partesDelCuadro({ estado, destino: 's14b', cwd: dir }), null);
});

test('T15 LaAprobacionVivaAparte_LosCarrilesNoCambian', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's15', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's15');
  const antes = io.carrilesQueLleva(estado, 's15').carriles.map((c) => c.numero);
  assert.equal(aprobarCon(estado, 's15', dir, 'click').r.codigo, 0);
  assert.ok(!SP.approvalPath(estado, 's15').includes(`${path.sep}adhoc${path.sep}`), 'fuera de la carpeta de los carriles');
  assert.deepEqual(io.carrilesQueLleva(estado, 's15').carriles.map((c) => c.numero), antes);
  assert.equal(io.carrilesQueLleva(estado, 's15').ilegibles.length, 0);
});

/** El entorno de marker.js en una casa de prueba, con la casa de la cuenta aparte. */
function entorno(h, sid) {
  const cuenta = tmp('slp-cuenta-');
  const env = { ...sinLaMaquina(process.env, h), CLAUDE_CODE_SESSION_ID: sid, TYCON_TEST_ACCOUNT_HOME: cuenta, TYCON_LANE_LLM: '0',
    TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };
  env.NODE_OPTIONS = `--require ${CUENTA}`;
  return env;
}
const estadoDe = (h) => path.join(h, '.claude', '.tycon-pipeline');

test('T16 DePuntaAPunta_ConLaVentanaApruebaYPorDelegacionNo', () => {
  const h = tmp('slp-casa-');
  const dir = repo();
  const estado = estadoDe(h);
  carril(estado, 's16', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's16');
  const correr = (env) => spawnSync(process.execPath, [MARKER, 'complete-step', 'approve-plan', '--approved', 'sí, va'], { cwd: dir, encoding: 'utf8', env, windowsHide: true, input: '' });
  const delegada = correr(conVentana(entorno(h, 's16'), { delegadaPor: 'coord-1' }));
  assert.notEqual(delegada.status, 0, delegada.stdout + delegada.stderr);
  assert.equal(fs.existsSync(SP.approvalPath(estado, 's16')), false);
  const r = correr(conVentana(entorno(h, 's16')));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /plan del cambio sin historia aprobado por una persona/);
  assert.equal(JSON.parse(fs.readFileSync(SP.approvalPath(estado, 's16'), 'utf8')).via, 'ventana');
  // sin camino corto con plan, el mensaje de siempre
  const sinCarril = spawnSync(process.execPath, [MARKER, 'complete-step', 'approve-plan', '--approved', 'x'], { cwd: dir, encoding: 'utf8', env: entorno(tmp('slp-casa-'), 's16b'), windowsHide: true, input: '' });
  assert.match(sinCarril.stderr, /no hay marker activo para esta sesión/);
});

test('T18 CaminoCortoDeLaVersionDeAntes_SigueSinModoAlActualizar', () => {
  // abierto con la versión de antes: el carril no trae workMode (ni las claves nuevas); la máquina se actualiza en el medio
  const estado = tmp('slp-estado-');
  const dir = repo();
  fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
  const viejo = { reason: 'arreglo de antes', maxFiles: 5, allowedFiles: [path.join(dir, 'src', 'a.js')], files: [], declaredAt: '2026-12-27T10:00:00.000Z', lastTouch: '2026-12-27T10:00:00.000Z' };
  fs.writeFileSync(path.join(estado, 'adhoc', 's18.json'), JSON.stringify(viejo));
  const a = path.join(dir, 'src', 'a.js');
  const adhoc = io.readAdhoc(estado, 's18');
  assert.equal(SP.frenoDeEdicion({ stateDir: estado, numero: 's18', adhoc, abs: a }), null);
  assert.deepEqual(decidir(estado, 's18', dir, a), decidir(estado, 's18', dir, a, { conPlan: false }), 'decide como antes');
  // aprobar no aplica (null: el comando dice lo de siempre) y no deja nada escrito
  const r = SP.aprobar({ stateDir: estado, sesion: 's18', paso: 'approve-plan', cita: 'sí', cwd: dir, firmar: () => assert.fail('no pide firma') });
  assert.equal(r, null);
  assert.equal(fs.existsSync(path.join(estado, SP.CARPETA)), false);
  assert.equal(SP.partesDelCuadro({ estado, destino: 's18', cwd: dir }), null);
  assert.deepEqual(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo' }), []);
});

test('T19 EnLaTerminal_LaPersonaApruebaNombrandoLaSesion', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's19', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's19');
  const { r } = aprobarCon(estado, 's19', dir, 'terminal', { cita: null, enTerminal: true, paraOtra: false });
  assert.equal(r.codigo, 0, r.mensajes.join('\n'));
  const ap = JSON.parse(fs.readFileSync(SP.approvalPath(estado, 's19'), 'utf8'));
  assert.equal(ap.via, 'terminal');
  assert.equal(ap.cita, 'firmado en la terminal');
});

test('T21 CaminoCortoCerradoYAbiertoOtraVez_LaAprobacionAnteriorNoSirve', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  const a = path.join(dir, 'src', 'a.js');
  carril(estado, 's21', dir, { workMode: modo(CON_PLAN), declaredAt: '2026-12-28T10:00:00.000Z' });
  escribirPlan(dir, 's21');
  assert.equal(aprobarCon(estado, 's21', dir, 'click').r.codigo, 0);
  assert.equal(decidir(estado, 's21', dir, a).action, 'pass');
  // adhoc clear y otro camino corto con el mismo número: el plan viejo sigue en la carpeta, la aprobación no le sirve
  carril(estado, 's21', dir, { workMode: modo(CON_PLAN), declaredAt: '2026-12-28T12:00:00.000Z' });
  const v = decidir(estado, 's21', dir, a);
  assert.equal(v.kind, 'storyless-plan');
  assert.match(v.reason, /de un camino corto anterior/);
  // y aprobarlo otra vez lo pide de nuevo a una persona, no dice «ya lo aprobó»
  assert.equal(aprobarCon(estado, 's21', dir, 'click').r.codigo, 0);
  assert.equal(decidir(estado, 's21', dir, a).action, 'pass');
});

test('T22 SinVerElPlan_NoSeAprueba_YElMensajeLoMuestra', () => {
  const noLoVio = () => ({ legible: true, mostrado: false });
  for (const via of ['mensaje', 'ventana', 'terminal']) {
    const estado = tmp('slp-estado-');
    const dir = repo();
    carril(estado, 's22', dir, { workMode: modo(CON_PLAN) });
    escribirPlan(dir, 's22');
    const log = [];
    const { r } = aprobarCon(estado, 's22', dir, via, { conversacion: noLoVio, log: (l) => log.push(l) });
    assert.equal(r.codigo, 1, `${via}: sin ver el plan no se aprueba`);
    assert.match(r.mensajes[0], /la persona no vio el plan/);
    assert.ok(r.salida.join('\n').includes(PLAN.trim()), `${via}: el mensaje muestra el plan entero`);
    assert.match(r.salida.join('\n'), /complete-step approve-plan --approved/);
    assert.equal(fs.existsSync(SP.approvalPath(estado, 's22')), false);
    assert.ok(log.some((l) => l.status === 'blocked'), 'queda anotado');
  }
  // por el cuadro, el plan está a la vista: se aprueba aunque no esté en la conversación
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's22b', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's22b');
  assert.equal(aprobarCon(estado, 's22b', dir, 'click', { conversacion: noLoVio }).r.codigo, 0);
  // una conversación que no se lee no frena, como con historia, pero queda anotado
  const otro = tmp('slp-estado-');
  carril(otro, 's22c', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's22c');
  const log = [];
  const r = aprobarCon(otro, 's22c', dir, 'ventana', { conversacion: () => ({ legible: false, motivo: 'otra herramienta' }), log: (l) => log.push(l) }).r;
  assert.equal(r.codigo, 0);
  assert.ok(log.some((l) => l.status === 'skipped' && /no pude saber si la persona vio el plan \(otra herramienta\)/.test(l.motivo)));
  // sin la lectura de la conversación (quien llama no la pasó) no se aprueba: no se adivina
  const sinLectura = tmp('slp-estado-');
  carril(sinLectura, 's22d', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's22d');
  const rd = aprobarCon(sinLectura, 's22d', dir, 'ventana', { conversacion: null }).r;
  assert.equal(rd.codigo, 1);
  assert.match(rd.mensajes[0], /no tengo cómo saber si la persona vio el plan/);
  // y la lectura de la conversación la carga quien llama, no esta pieza (person-ok.js la cargan sólo piezas fijas)
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'lib', 'storyless-plan.js'), 'utf8'), /require\([^)]*person-ok/);
});

test('T23 ElFrenoReal_ConPlanPendiente_FrenaYAprobadoPasa', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  const a = path.join(dir, 'src', 'a.js');
  carril(estado, 's23', dir, { workMode: modo(CON_PLAN) });
  const real = () => io.evaluate({ filePath: a, sessionId: 's23', cwd: dir, stateDir: estado, installedRoots: [] });
  // el borde de verdad (story-gate-io), no la condición repetida en la prueba
  assert.equal(real().verdict.kind, 'storyless-plan');
  escribirPlan(dir, 's23');
  assert.equal(real().verdict.kind, 'storyless-plan', 'con el plan escrito y sin aprobar, sigue frenado');
  assert.equal(aprobarCon(estado, 's23', dir, 'click').r.codigo, 0);
  assert.notEqual(real().verdict.kind, 'storyless-plan', 'aprobado, el plan no frena');
  // sin modo, el freno real no mira el plan
  const otro = tmp('slp-estado-');
  carril(otro, 's23b', dir);
  assert.notEqual(io.evaluate({ filePath: a, sessionId: 's23b', cwd: dir, stateDir: otro, installedRoots: [] }).verdict.kind, 'storyless-plan');
});

test('T24 Aprobar_LasRamasQueNoApruebanYElYaAprobado', () => {
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's24', dir, { workMode: modo(CON_PLAN) });
  // sin la cita y sin la terminal: no hay aprobación que pedir
  escribirPlan(dir, 's24');
  assert.match(aprobarCon(estado, 's24', dir, 'click', { cita: null }).r.mensajes[0], /falta la aprobación de la persona/);
  // un plan sin sus secciones no se aprueba
  escribirPlan(dir, 's24', '# Plan\n\nhago cosas\n');
  assert.equal(aprobarCon(estado, 's24', dir, 'click').r.codigo, 1);
  // el plan que cambia mientras se pide la firma no se aprueba
  escribirPlan(dir, 's24');
  // (la firma de verdad sale con lo que contesta el chequeo previo: acá se mira esa respuesta)
  let cambio = null;
  SP.aprobar({ stateDir: estado, sesion: 's24', paso: 'approve-plan', cita: 'sí', cwd: dir, conversacion: () => ({ legible: true, mostrado: true }),
    firmar: (_r, antes) => { escribirPlan(dir, 's24', `${PLAN}- src/b.js\n`); cambio = antes('click'); return cambio && cambio.codigo ? { negada: cambio } : { via: 'click' }; } });
  assert.equal(cambio && cambio.codigo, 1);
  assert.match(cambio.motivo, /el plan cambió mientras se pedía la firma/);
  assert.equal(fs.existsSync(SP.approvalPath(estado, 's24')), false);
  // el chequeo previo niega solo una vía sin persona, antes de gastar el pedido
  escribirPlan(dir, 's24');
  let previo = null;
  SP.aprobar({ stateDir: estado, sesion: 's24', paso: 'approve-plan', cita: 'sí', cwd: dir, conversacion: () => ({ legible: true, mostrado: true }),
    firmar: (_r, antes) => { previo = antes('delegacion'); return { via: 'click' }; } });
  assert.equal(previo && previo.codigo, 2, 'el chequeo previo niega la delegación');
  // aprobado y sin cambios: no se pide otra firma
  fs.rmSync(SP.approvalPath(estado, 's24'), { force: true });
  assert.equal(aprobarCon(estado, 's24', dir, 'click').r.codigo, 0);
  const otraVez = aprobarCon(estado, 's24', dir, 'click');
  assert.equal(otraVez.llamada, null, 'no se pide otra firma');
  assert.match(otraVez.r.mensajes[0], /ya lo aprobó una persona/);
  // una aprobación de otro repo no vale
  const ap = JSON.parse(fs.readFileSync(SP.approvalPath(estado, 's24'), 'utf8'));
  fs.writeFileSync(SP.approvalPath(estado, 's24'), JSON.stringify({ ...ap, repo: tmp('slp-otro-') }));
  assert.match(decidir(estado, 's24', dir, path.join(dir, 'src', 'a.js')).reason, /de otro repo o de otra rama/);
});

test('T25 ModoConPlan_SinRepo_Frena', () => {
  const estado = tmp('slp-estado-');
  const suelto = tmp('slp-suelto-'); // no es un repo de git
  const f = path.join(suelto, 'a.js');
  carril(estado, 's25', suelto, { workMode: modo(CON_PLAN), cwd: path.join(suelto, 'no-existe') });
  const v = SP.frenoDeEdicion({ stateDir: estado, numero: 's25', adhoc: io.readAdhoc(estado, 's25'), abs: f });
  assert.equal(v && v.kind, 'storyless-plan', 'git que no encuentra el repo no es «sin plan»');
  assert.match(v.reason, /no encuentro el repo del camino corto/);
  // una aprobación que no se lee: el pedido dice que no sabe quién aprobó, no calla
  fs.mkdirSync(path.join(estado, 'storyless-plan'), { recursive: true });
  fs.writeFileSync(SP.approvalPath(estado, 's25'), '{ roto');
  assert.deepEqual(SP.lineasDelPedido({ stateDir: estado, repo: suelto, rama: 'wt/x' }), ['Aprobó el plan: no se pudo leer quién (1 aprobación(es) ilegible(s))']);
  // sin modo con plan, sin repo sigue como hoy
  carril(estado, 's25b', suelto, { cwd: path.join(suelto, 'no-existe') });
  assert.equal(SP.frenoDeEdicion({ stateDir: estado, numero: 's25b', adhoc: io.readAdhoc(estado, 's25b'), abs: f }), null);
});

test('T26 RutasDelPlan_ManifiestosSueltosCarpetasYPuntoBarra', () => {
  const dir = repo();
  // un archivo de dependencias suelto en la raíz, sin extensión conocida, cuenta (el pase lo encontró sin medir)
  for (const m of ['go.mod', 'Gemfile', 'requirements.txt', 'pom.xml', 'build.gradle', 'pyproject.toml']) {
    const r = SP.medirReglas({ repo: dir, texto: `# Plan\n\n## Qué hace\n\n- x\n\n## Archivos\n\n- ${m}\n`, adhoc: null });
    assert.equal(r.dependencias.archivo, m, `${m} es un archivo de dependencias`);
  }
  // «./» del principio no cuenta
  assert.deepEqual(SP.archivosDelPlan({ texto: '# Plan\n\n## Archivos\n\n- ./src/a.js\n', repo: dir, adhoc: null }), ['src/a.js']);
  // el pedido: una carpeta del plan nombra lo que tiene adentro, y «./» no la vuelve otra ruta
  for (const [i, renglon] of ['- src/', '- ./src/a.js', '- ./src/'].entries()) {
    const estado = tmp('slp-estado-');
    const sid = `s26-${i}`;
    carril(estado, sid, dir, { workMode: modo(CON_PLAN) });
    escribirPlan(dir, sid, `# Plan\n\n## Qué hace\n\n- cambia el combo\n\n## Archivos\n\n${renglon}\n`);
    assert.equal(aprobarCon(estado, sid, dir, 'click').r.codigo, 0);
    assert.equal(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['src/a.js'] })[0], 'Aprobó el plan: una persona', `«${renglon}» nombra src/a.js`);
    // y lo que está fuera de la carpeta sí se nombra
    assert.match(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['lib/b.js'] })[0], /no nombra: lib\/b\.js/);
    // una aprobación ilegible junto a la de este cambio: el pedido avisa que puede haber otra más nueva
    if (i === 0) {
      fs.writeFileSync(path.join(estado, 'storyless-plan', 'otra.json'), '{ roto');
      assert.ok(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: [] }).some((l) => /1 aprobación\(es\) que no se pudieron leer/.test(l)));
    }
    fs.rmSync(SP.planPath(dir, sid), { force: true });
  }
});

test('T27 ElFlujoEntero_FrenoPlanCuadroFirmaRealYPedido', () => {
  // de punta a punta, como lo vive la persona: el freno real, el plan, el cuadro, la firma en otro proceso por la
  // ventana, el freno otra vez, el plan que cambia y lo que dice el pedido
  const SS = require(path.join(RAIZ, 'scripts', 'lib', 'signature-sources.js'));
  const h = tmp('slp-casa-');
  const dir = repo();
  const estado = estadoDe(h);
  const a = path.join(dir, 'src', 'a.js');
  carril(estado, 's27', dir, { workMode: modo(CON_PLAN) });
  const freno = () => io.evaluate({ filePath: a, sessionId: 's27', cwd: dir, stateDir: estado, installedRoots: [] }).verdict;
  // 1. sin plan, el código frena y la salida dice dónde escribirlo
  const v1 = freno();
  assert.equal(v1.kind, 'storyless-plan');
  assert.match(v1.reason, /«Armar el plan» falta/);
  // 2. con el plan, el cuadro lo muestra y el código sigue frenado hasta la firma
  escribirPlan(dir, 's27');
  const palabras = ['complete-step', 'approve-plan', '--approved', 'sí, va'];
  const cuadro = SS.partesDe({ firma: 'plan-approval', palabras, cwd: dir, marcador: null, estado, destino: 's27' });
  assert.deepEqual(cuadro.queHace, ['cambia el combo de clientes']);
  assert.match(freno().reason, /«Aprobar el plan» sigue pendiente/);
  // 3. la firma de verdad, en otro proceso: marker.js con la ventana de permiso
  const r = spawnSync(process.execPath, [MARKER, ...palabras], { cwd: dir, encoding: 'utf8', env: conVentana(entorno(h, 's27')), windowsHide: true, input: '' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // 4. aprobado, el freno deja pasar y el pedido lo dice
  assert.notEqual(freno().kind, 'storyless-plan');
  assert.equal(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['src/a.js'] })[0], 'Aprobó el plan: una persona');
  // 5. el plan cambia después: el código vuelve a frenar y el pedido no dice «aprobó» a secas
  escribirPlan(dir, 's27', `${PLAN}- src/b.js\n`);
  assert.match(freno().reason, /el plan cambió desde que se aprobó/);
  assert.match(SP.lineasDelPedido({ stateDir: estado, repo: dir, rama: 'wt/arreglo', tocados: ['src/a.js'] })[0], /el plan cambió después/);
});

test('T28 RutaDelPlanQueSaleDelRepo_NoEsDelPlan', () => {
  const dir = repo();
  const texto = '# Plan\n\n## Archivos\n\n- ../otro/package.json\n- src/../../fuera.js\n- src/a.js\n';
  assert.deepEqual(SP.archivosDelPlan({ texto, repo: dir, adhoc: null }), ['src/a.js']);
  // y un archivo de dependencias de afuera no cuenta como «cambia dependencias»
  assert.equal(SP.medirReglas({ repo: dir, texto, adhoc: null }).dependencias.archivo, null);
});

test('T20 ElCuadroDeLaFirma_SinCorrida_MuestraElPlanDelCaminoCorto', () => {
  const SS = require(path.join(RAIZ, 'scripts', 'lib', 'signature-sources.js'));
  const estado = tmp('slp-estado-');
  const dir = repo();
  carril(estado, 's20', dir, { workMode: modo(CON_PLAN) });
  escribirPlan(dir, 's20');
  const palabras = ['complete-step', 'approve-plan', '--approved', 'sí, va'];
  const p = SS.partesDe({ firma: 'plan-approval', palabras, cwd: dir, marcador: null, estado, destino: 's20' });
  assert.deepEqual(p.queHace, ['cambia el combo de clientes']);
  assert.deepEqual(p.archivos, ['src/a.js']);
  assert.equal(p.cita, 'sí, va');
  assert.match(p.nota, /Sin historia \(modo .+\)\. Lo aprueba una persona\./);
  // sin modo con plan, el cuadro de siempre: sin corrida no hay plan que mostrar
  carril(estado, 's20b', dir);
  const siempre = SS.partesDe({ firma: 'plan-approval', palabras, cwd: dir, marcador: null, estado, destino: 's20b' });
  assert.doesNotMatch(String(siempre && siempre.nota), /Sin historia/);
});
