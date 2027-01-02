#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * modes-launch-open-runs.test.js — un trabajo abierto antes de la fecha de los modos (scripts/lib/modes-launch.js), sin
 * modo, cuando la fecha llega; y uno con modo cuando la fecha se saca.
 *
 * Lo que no se puede perder:
 *   · una historia abierta sin modo no termina pidiendo menos de lo que pedía: su próximo paso pide el modo, con el
 *     predeterminado marcado, y lo hecho queda hecho;
 *   · el modo de un arreglo sin historia en la misma rama no se lo lleva la historia;
 *   · sin la persona, la historia sigue con el predeterminado y queda anotado;
 *   · sacar la fecha no le cambia el modo a lo que está a medio hacer;
 *   · la lista de lo abierto sin modo (`runs-without-mode.js`) no calla un trabajo, ni uno que no pudo leer.
 *
 * stable-data: las fechas se fijan en cada guion con una precarga, lejos de hoy; el reloj es el de la máquina porque el
 * click del modo se mira contra él. Cada prueba arma su casa y su repo en temporales, sin red.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const MR = require('./lib/mode-run.js');

const WMC = require(path.join(MR.RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');
after(() => MR.limpiar());

/** El entorno de los guiones con la fecha de los productos pasada (`on`) o sin ninguna fecha. */
function dates(E, on) {
  const f = path.join(E.casa, `fechas-${on ? 'puestas' : 'vacias'}.js`);
  fs.writeFileSync(f, `${MR.datesCode(on)}\n`);
  return { env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${STUB} --require ${f}`.trim() } };
}
/** Una historia abierta sin fechas, con la validación también cerrada: dos pasos hechos y sin modo. */
function openStory(sid) {
  const E = MR.entorno();
  const r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], sid, dates(E, false));
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const m = E.leer(sid);
  assert.equal(m.workMode, undefined, 'abrió sin modo');
  E.escribir(sid, { ...m, stepsCompleted: ['start', 'validate-story'], stepsPending: m.stepsPending.filter((s) => s !== 'validate-story') });
  return E;
}
function next(E, sid, on) {
  const r = E.correr('pipeline.js', ['next'], sid, dates(E, on));
  assert.equal(r.status, 0, r.stderr);
  const json = E.json(r);
  assert.ok(json && json.note, `\`next\` contestó: ${r.stdout}`);
  return { ...r, json };
}
const asked = (r) => { const p = r.json && r.json.pending_action; return p && p.kind === 'modo-sin-elegir' ? p : null; };

/** `runs-without-mode.js` en la casa de `E`, con la hora de Buenos Aires. */
const listRuns = (E, args = [], program = 'runs-without-mode.js') => spawnSync(process.execPath, [path.join(MR.RAIZ, 'scripts', 'lib', program), ...args],
  { encoding: 'utf8', windowsHide: true, env: { ...E.env('s-mira'), TZ: 'America/Argentina/Buenos_Aires' } });
const NOTHING = 'No hay trabajos abiertos sin modo.\n';

test('OpenRuns_Lista @story-9.24 @ac-28', () => {
  const IO = require(path.join(MR.SCRIPTS, 'lib', 'story-gate-io.js'));
  const empty = listRuns(MR.entorno());
  assert.deepEqual([empty.status, empty.stdout], [0, NOTHING], empty.stderr);
  // una historia abierta de verdad, tocada hace mucho, y dos caminos cortos de una misma sesión, uno en otra copia
  const E = openStory('s-lista');
  E.escribir('s-lista', { ...E.leer('s-lista'), lastTouch: '2026-12-02T12:00:00Z' });
  const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  const lane = (number, reason, extra) => IO.writeAdhoc(E.estado(), number, { reason, cwd: E.dir, allowedFiles: [], declaredAt: ago(30), ...extra });
  // el motivo trae un salto de línea y un código de la terminal que borra el renglón: salen como un espacio
  lane('s-corto', `el pedido\nno guarda${String.fromCharCode(27)}\tla sucursal`, { lastTouch: ago(20) });
  lane('s-corto~abc', 'otro arreglo', { lastTouch: ago(10) });
  // y con modo, una de cada una: no se nombran
  const workMode = { id: 'small-change', nombre: 'Cambio chico', pasos: [] };
  E.escribir('s-con-modo', { ...E.leer('s-lista'), sessionId: 's-con-modo', storyId: '7.7', workMode });
  lane('s-corto-con-modo', 'con su modo', { workMode });
  const lines = () => { const r = listRuns(E); assert.equal(r.status, 1, r.stderr); return r.stdout.trimEnd().split('\n'); };
  const [title, ...works] = lines();
  assert.equal(title, 'Trabajos abiertos sin modo: 3');
  const starts = [`camino corto «otro arreglo» · ${E.dir}`, `camino corto «el pedido no guarda la sucursal» · ${E.dir}`, `historia 9.9 · ${E.leer('s-lista').repoPath}`];
  assert.equal(works.length, starts.length, works.join('\n'));
  starts.forEach((start, i) => assert.ok(works[i].startsWith(`  ${start} · tocado por última vez el `), `primero lo último que se tocó: ${works[i]}`));
  assert.match(works[2], /el 2\/12\/(20)?26,? 09:00$/, 'en la hora de la máquina');
  // un camino corto vencido no es un trabajo abierto: se cuenta aparte, y el que llevaba su modo no se cuenta
  const old = ago(7 * 60);
  lane('s-corto', 'el pedido no guarda la sucursal', { lastTouch: old });
  lane('s-corto-con-modo', 'con su modo', { lastTouch: old, workMode });
  const [after, , , expired, ...more] = lines();
  assert.equal(after, 'Trabajos abiertos sin modo: 2');
  assert.match(expired, /^Caminos cortos vencidos sin modo: 1\. No cuentan/);
  assert.deepEqual(more, []);
  lane('s-corto~abc', 'otro arreglo', { lastTouch: old });
  fs.rmSync(E.activo('s-lista'));
  const none = listRuns(E);
  assert.equal(none.status, 0, 'con vencidos solos no queda ninguno abierto');
  assert.match(none.stdout, /^No hay trabajos abiertos sin modo\.\nCaminos cortos vencidos sin modo: 2\. /);
});

test('OpenRuns_Lista_LoQueNoSeLee_NoEsQueNoHay @story-9.24 @ac-28', () => {
  const E = MR.entorno();
  const at = (...parts) => path.join(E.casa, '.tycon', 'state', ...parts);
  // un archivo cortado, y uno que se lee y no dice de qué trabajo es
  for (const [folder, name, text] of [['active', 'rota.json', '{'], ['adhoc', 'roto.json', '{'], ['active', 'vacia.json', '{}'], ['adhoc', 'vacio.json', '{}']]) {
    fs.mkdirSync(at(folder), { recursive: true });
    fs.writeFileSync(at(folder, name), text);
    const r = listRuns(E);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(r.stdout, `${NOTHING}No pude leer ${at(folder, name)}: puede ser un trabajo sin modo.\n`);
    fs.rmSync(at(folder, name));
  }
  assert.deepEqual([listRuns(E).status, listRuns(E).stdout], [0, NOTHING]);
  for (const args of [['otra-cosa'], ['open-runs'], ['--json']]) {
    const r = listRuns(E, args);
    assert.deepEqual([r.status, r.stdout, r.stderr], [2, '', 'uso: runs-without-mode.js (sin opciones)\n'], args.join(' '));
  }
  // el archivo de las fechas no la lista: llamado como programa dice dónde está, y nunca sale como «no hay ninguno»
  const r = listRuns(E, ['open-runs'], 'modes-launch.js');
  assert.deepEqual([r.status, r.stdout, r.stderr], [2, '', 'la lista de los trabajos abiertos sin modo: node scripts/lib/runs-without-mode.js\n']);
});

test('OpenRuns_SinFechas_LaHistoriaSigueComoHoy @story-9.24 @ac-31', () => {
  const E = openStory('s-hoy');
  const r = next(E, 's-hoy', false);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(asked(r), null);
  assert.doesNotMatch(r.stdout, /modo de trabajo/i);
  assert.equal(E.leer('s-hoy').workMode, undefined);
  assert.equal(fs.existsSync(path.join(E.dir, '.tycon', 'work-mode-choices')), false, 'ningún archivo nuevo');
});

test('OpenRuns_Pipeline_ConPersona @story-9.24 @ac-25', () => {
  const E = openStory('s-con');
  const antes = E.leer('s-con');
  const p = asked(next(E, 's-con', true));
  assert.ok(p, 'el próximo paso pide el modo');
  const q = p.cuadro.questions[0];
  assert.equal(q.options[0].label, 'Funcionalidad nueva', 'el sugerido, primero: con una historia, el de más pasos');
  assert.match(q.options[0].description, /^Sugerido: es una historia\. · 11 pasos$/);
  let m = E.leer('s-con');
  assert.deepEqual([m.workMode, m.stepsCompleted, m.stepsPending], [undefined, antes.stepsCompleted, antes.stepsPending], 'sin el click no cambia nada');
  // con el click, sigue por el modo y lo hecho queda hecho
  MR.clickear(E.casa, 's-con', q.question, 'Funcionalidad nueva', Date.now());
  const r = next(E, 's-con', true);
  assert.equal(asked(r), null, r.stdout);
  m = E.leer('s-con');
  assert.equal(m.workMode.id, 'new-feature');
  assert.deepEqual(m.stepsCompleted, antes.stepsCompleted);
  assert.deepEqual(m.stepsPending, antes.stepsPending, '«Funcionalidad nueva» pide los pasos de hoy');
});

test('OpenRuns_VolverAEntrar_NoPierdeLoHecho @story-9.24 @ac-25', () => {
  const E = openStory('s-entra');
  const antes = E.leer('s-entra');
  const r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], 's-entra', dates(E, true));
  const p = E.json(r).pauses.find((x) => x.id === 'modo-sin-elegir');
  assert.ok(p, r.stdout);
  assert.match(p.cuadro.questions[0].options[0].label, /^Funcionalidad nueva$/);
  assert.deepEqual(E.leer('s-entra').stepsCompleted, antes.stepsCompleted);
});

test('OpenRuns_ElModoDeUnArregloDeLaRama_NoEsElDeLaHistoria @story-9.24 @ac-25', () => {
  const E = openStory('s-arreglo');
  const antes = E.leer('s-arreglo');
  MR.elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', sesion: 's-otra', historia: null });
  const r = next(E, 's-arreglo', true);
  assert.ok(asked(r), `la historia pregunta igual: ${r.stdout}`);
  const m = E.leer('s-arreglo');
  assert.equal(m.workMode, undefined, 'no tomó «Cambio chico»');
  assert.deepEqual(m.stepsPending, antes.stepsPending, 'le falta lo mismo que antes');
});

test('OpenRuns_Pipeline_SinPersona @story-9.24 @ac-26', () => {
  const E = openStory('s-sin');
  const antes = E.leer('s-sin');
  require(path.join(MR.RAIZ, 'scripts', 'lib', 'owner-away.js')).set({ estado: require(path.join(MR.SCRIPTS, 'lib', 'state-dir.js')).stateDir(E.casa), quien: 'coord', frase: 'me voy', ahora: Date.now() });
  const r = next(E, 's-sin', true);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(asked(r), null, 'no espera a nadie');
  const m = E.leer('s-sin');
  assert.equal(m.workMode.id, 'new-feature');
  assert.deepEqual([m.stepsCompleted, m.stepsPending], [antes.stepsCompleted, antes.stepsPending]);
  const { aceptados } = WMC.read({ repo: E.dir, casa: E.casa });
  assert.deepEqual(aceptados.map((x) => [x.como, x.sin_persona_por]), [['sin-persona', 'owner-away']], 'queda anotado por qué');
});

test('OpenRuns_CompleteStep_NoAvanzaSinElModo @story-9.24 @ac-25', () => {
  const E = openStory('s-cierra');
  const antes = E.leer('s-cierra');
  const cerrar = (on) => E.correr('marker.js', ['complete-step', 'plan'], 's-cierra', dates(E, on));
  const r = cerrar(true);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /falta el modo de trabajo de esta corrida/);
  const { questions } = JSON.parse(r.stderr.match(/cuadro: (\{.*\})/)[1]);
  assert.deepEqual(E.leer('s-cierra').stepsCompleted, antes.stepsCompleted);
  // con el click, el mismo comando sigue por sus reglas de siempre
  MR.clickear(E.casa, 's-cierra', questions[0].question, 'Funcionalidad nueva', Date.now());
  assert.doesNotMatch(cerrar(true).stderr, /falta el modo de trabajo/);
  // y sin la fecha nunca lo pide
  const F = openStory('s-hoy2');
  assert.doesNotMatch(F.correr('marker.js', ['complete-step', 'plan'], 's-hoy2', dates(F, false)).stderr, /modo de trabajo/);
});

test('OpenRuns_ConCodigoEscrito_NoBajaDeLoQuePedia @story-9.24 @ac-25', () => {
  const E = openStory('s-baja');
  const antes = E.leer('s-baja');
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 3;\n');
  const elegir = (p, nombre) => MR.clickear(E.casa, 's-baja', p.cuadro.questions[0].question, nombre, Date.now());
  elegir(asked(next(E, 's-baja', true)), 'Cambio chico');
  const otra = asked(next(E, 's-baja', true));
  assert.ok(otra, 'vuelve a preguntar');
  assert.match(otra.message, /bajar de modo sólo vale antes de programar/);
  assert.equal(E.leer('s-baja').workMode, undefined);
  assert.deepEqual(E.leer('s-baja').stepsPending, antes.stepsPending);
  elegir(otra, 'Funcionalidad nueva');
  assert.equal(asked(next(E, 's-baja', true)), null);
  assert.equal(E.leer('s-baja').workMode.id, 'new-feature');
});

test('OpenRuns_VolverAEntrarConCodigoEscrito_TampocoBaja @story-9.24 @ac-25', () => {
  const E = openStory('s-reabre');
  const antes = E.leer('s-reabre');
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 3;\n');
  const entrar = () => E.json(E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], 's-reabre', dates(E, true)));
  const cuadro = (r) => (r.pauses || []).find((x) => x.id === 'modo-sin-elegir');
  const elegir = (p, nombre) => MR.clickear(E.casa, 's-reabre', p.cuadro.questions[0].question, nombre, Date.now());
  elegir(cuadro(entrar()), 'Mejora');
  const otra = cuadro(entrar());
  assert.ok(otra, 'vuelve a preguntar');
  assert.match(otra.detail, /bajar de modo sólo vale antes de programar/);
  assert.equal(E.leer('s-reabre').workMode, undefined);
  assert.deepEqual(E.leer('s-reabre').stepsPending, antes.stepsPending);
  elegir(otra, 'Funcionalidad nueva');
  assert.equal(cuadro(entrar()), undefined);
  assert.equal(E.leer('s-reabre').workMode.id, 'new-feature');
});

test('OpenRuns_HistoriaQueRecienArranca_ValeElModoQueElija @story-9.24 @ac-25', () => {
  // sin marcador no hay nada empezado: aunque la carpeta ya tenga un cambio, el freno de arriba no la alcanza
  const E = MR.entorno();
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 3;\n');
  const entrar = () => E.json(E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], 's-nueva', dates(E, true)));
  const cuadro = (r) => (r.pauses || []).find((x) => x.id === 'modo-sin-elegir');
  MR.clickear(E.casa, 's-nueva', cuadro(entrar()).cuadro.questions[0].question, 'Mejora', Date.now());
  assert.equal(cuadro(entrar()), undefined);
  assert.deepEqual(WMC.read({ repo: E.dir, casa: E.casa }).aceptados.map((x) => x.modo), ['improvement']);
});

test('OpenRuns_Choose_ConUnaHistoriaAbiertaSinModo_TampocoBaja @story-9.24 @ac-25', () => {
  const E = openStory('s-choose');
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 3;\n');
  // lo corre otra sesión, parada en la misma rama
  const choose = (repo = E.dir) => MR.withModes(() => WMC.choose({ repo, casa: E.casa, sesion: 's-otra' }));
  const click = (r, nombre) => MR.clickear(E.casa, 's-otra', r.cuadro.questions[0].question, nombre, Date.now());
  // también con la carpeta escrita con otras mayúsculas, donde el disco no las distingue
  const otraCaja = path.join(path.dirname(E.dir), path.basename(E.dir).toUpperCase());
  assert.notEqual(otraCaja, E.dir);
  for (const carpeta of fs.existsSync(otraCaja) ? [E.dir, otraCaja] : [E.dir]) {
    click(choose(carpeta), 'Mejora');
    const r = choose(carpeta);
    assert.equal(r.ok, false, `${carpeta}: ${r.registro && r.registro.nombre}`);
    assert.match(r.motivo, /bajar de modo sólo vale antes de programar/);
    assert.deepEqual(WMC.read({ repo: E.dir, casa: E.casa }).aceptados, []);
  }
  click(choose(), 'Funcionalidad nueva');
  assert.equal(choose().ok, true);
});

test('OpenRuns_Choose_SinFechas_EligeComoHoy @story-9.24 @ac-31', () => {
  // con los modos apagados `choose` destraba un pedido como siempre: la historia abierta no lo frena
  const E = openStory('s-choose-hoy');
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 3;\n');
  const choose = () => MR.withModes(() => WMC.choose({ repo: E.dir, casa: E.casa, sesion: 's-otra' }), false);
  MR.clickear(E.casa, 's-otra', choose().cuadro.questions[0].question, 'Mejora', Date.now());
  const r = choose();
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.registro.modo, 'improvement');
});

test('OpenRuns_Autonoma_SigueConElPredeterminado @story-9.24 @ac-26', () => {
  const E = openStory('s-auto');
  E.escribir('s-auto', { ...E.leer('s-auto'), autonomous: true });
  const r = next(E, 's-auto', true);
  assert.equal(asked(r), null, r.stdout);
  assert.equal(E.leer('s-auto').workMode.id, 'new-feature');
  assert.deepEqual(WMC.read({ repo: E.dir, casa: E.casa }).aceptados.map((x) => [x.como, x.sin_persona_por]), [['sin-persona', 'proceso']]);
});

test('OpenRuns_SiNoSePudoPedirElModo_LoDice @story-9.24 @ac-25', () => {
  const E = openStory('s-roto');
  // la carpeta de los registros está y no se puede leer
  fs.mkdirSync(path.join(E.dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(E.dir, '.tycon', 'work-mode-choices'), 'no es una carpeta\n');
  for (const r of [next(E, 's-roto', true), E.correr('marker.js', ['complete-step', 'plan'], 's-roto', dates(E, true))]) {
    assert.match(r.stderr, /no pude pedir el modo de trabajo de esta corrida \(no pude leer \.tycon\/work-mode-choices/);
  }
  assert.doesNotMatch(next(E, 's-roto', false).stderr, /modo de trabajo/, 'sin la fecha, nada');
});

test('OpenRuns_ConSuRegistroPerdido_ElDeUnArregloNoLeSacaElModo @story-9.24 @ac-43', () => {
  const E = MR.entorno({ modos: {}, nombre: 'Mejora' });
  const r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], 's-perdido', dates(E, true));
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const abierta = E.leer('s-perdido').workMode;
  const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
  for (const f of fs.readdirSync(carpeta).filter((x) => x.endsWith('.json'))) fs.rmSync(path.join(carpeta, f));
  MR.elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: 'Cambio chico', sesion: 's-otra', historia: null });
  next(E, 's-perdido', true);
  assert.deepEqual(E.leer('s-perdido').workMode, abierta);
});

test('Rollback_CorridaConModo_TerminaYVuelveAdelante @story-9.24 @ac-43', () => {
  const E = MR.entorno({ modos: {}, nombre: 'Mejora' });
  const r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], 's-vuelta', dates(E, true));
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const abierta = E.leer('s-vuelta').workMode;
  assert.equal(abierta.id, 'improvement');
  for (const on of [false, true]) {
    const s = next(E, 's-vuelta', on);
    assert.equal(asked(s), null, `con la fecha ${on ? 'otra vez puesta' : 'sacada'} no pregunta`);
    assert.deepEqual(E.leer('s-vuelta').workMode, abierta);
  }
  // y un trabajo nuevo, sin la fecha, no lo pide
  const F = openStory('s-nuevo');
  assert.equal(asked(next(F, 's-nuevo', false)), null);
});
