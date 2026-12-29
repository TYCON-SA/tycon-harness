#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * extra-actions-adhoc.test.js — las acciones extra, las horas y el aviso de cierre de un modo de trabajo en un arreglo sin
 * historia (lib/extra-actions.js `laneMoments`, lib/mode-owed.js y `marker.js adhoc actions` y `adhoc clear`).
 *
 * Cada acción corre una vez por arreglo, cuando le toca; una que falló se repite hasta que sale bien, y la que dice «frena
 * si falla» no deja guardar. La acción de prueba anota cada vez que corre, y falla si el repo trae un archivo ROTO.
 *
 * stable-data: crea repos de git, una casa y un paquete en carpetas temporales; el reloj sólo fecha la apertura del
 * arreglo y ninguna aserción lo compara; nunca toca el repo real. Los canales del aviso los contesta una pieza de prueba.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/extra-actions-adhoc.test.js < /dev/null
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const lib = (n) => path.join(SCRIPTS, 'lib', n);
const compartida = (n) => path.join(RAIZ, 'scripts', 'lib', n);
const { casaDePrueba } = require(compartida('lab-home.js'));

// la casa de este archivo: la carpeta del estado y la configuración de los paquetes salen de ella
const CASA = casaDePrueba('extra-actions-adhoc');
test.after(CASA.limpiar);
Object.assign(process.env, CASA.env);
fs.mkdirSync(path.join(CASA.home, '.claude'), { recursive: true });
fs.writeFileSync(path.join(CASA.home, '.claude', 'tycon.json'), JSON.stringify({ packs: { default: 'all' } }));

const EA = require(lib('extra-actions.js'));
const MO = require(lib('mode-owed.js'));
const base = require(lib('adhoc-base.js'));
const io = require(lib('story-gate-io.js'));
const RM = require(lib('run-mode.js'));
const packs = require(lib('packs.js'));
const { FACTORY_MODES } = require(compartida('work-modes.js'));
const ESTADO = require(lib('state-dir.js')).stateDir();

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const escribir = (dir, rel, txt) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };
const renglonesDe = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

const PAQUETES = path.join(CASA.tmp, 'paquetes'); // en la temporal: harness-packs-stub.js no toma otra carpeta
const PAQUETE = path.join(PAQUETES, 'avisos');
const IDS = ['uno', 'dos', 'tres', 'cuatro'];
escribir(PAQUETE, 'pack.json', JSON.stringify({ name: 'avisos', description: 'paquete de prueba',
  extraActions: IDS.map((id) => ({ id, name: `aviso ${id}`, run: ['node', 'TYCON_PACK_DIR/avisar.js', id] })) }));
escribir(PAQUETE, 'avisar.js', `'use strict';
const fs = require('fs');
const path = require('path');
const ctx = JSON.parse(fs.readFileSync(process.env.TYCON_ACTION_CONTEXT, 'utf8'));
fs.appendFileSync(process.env.TEST_ACTION_LOG, JSON.stringify({ id: process.argv[2], ...ctx }) + '\\n');
process.exit(fs.existsSync(path.join(process.env.TYCON_REPO_DIR, 'ROTO')) ? 1 : 0);
`);
packs.harnessPacksDir = () => PAQUETES;
// los canales del aviso cuando corre el comando de verdad: anotan, y no hablan con nadie
const CANALES = escribir(CASA.dir, 'canales.js', `'use strict';
Object.assign(require(${JSON.stringify(compartida('notify.js'))}), { canalesListos: () => ({ canales: ['prueba'] }),
  avisar: ({ texto }) => { require('fs').appendFileSync(process.env.TEST_NOTICE_LOG, JSON.stringify(texto) + '\\n'); return { resultados: [] }; } });
`);

const frena = (id) => ({ action: `avisos/${id}`, stop_on_fail: true });
const avisa = (id) => ({ action: `avisos/${id}`, stop_on_fail: false });

let cuenta = 0;
function repo(nombre) {
  const raiz = path.join(CASA.repos, `caso-${cuenta += 1}`);
  const origen = path.join(raiz, `${nombre}.git`);
  const dir = path.join(raiz, nombre);
  fs.mkdirSync(raiz, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  escribir(dir, 'src/a.js', 'module.exports = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'remote', 'set-head', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', 'wt/arreglo');
  return fs.realpathSync(dir);
}

/** «Cambio chico» con las acciones `{ '<paso>.<momento>': [renglones] }` y los pasos de `prendidos`, como queda en el arreglo. */
function modoCon(acciones, { prendidos = [], casillas = {} } = {}) {
  const m = { ...JSON.parse(JSON.stringify(FACTORY_MODES.find((x) => x.id === 'small-change'))), id: 'con-acciones', name: 'Con acciones' };
  for (const p of prendidos) m.steps[p].on = true;
  for (const [clave, renglones] of Object.entries(acciones)) {
    const [paso, momento] = clave.split('.');
    m.steps[paso].actions[momento] = renglones;
  }
  const wm = RM.workModeOf({ copia: m, huella_modo: 'h', modo: m.id, nombre: m.name, en: '', tanda: null }, { log() {} });
  return { ...wm, checks: { ...wm.checks, ...casillas } };
}

/** Un arreglo abierto en `nombres` repos, todavía sin cambios, y cómo correr sus acciones, preguntar qué falta y usar el comando. */
function arreglo(acciones, { nombres = ['producto'], opciones = {}, extra = {} } = {}) {
  const repos = nombres.map(repo);
  const ts = new Date(Date.now() - 60000).toISOString();
  const carril = { reason: `arreglo ${cuenta}`, maxFiles: 5, allowedFiles: repos.map((r) => path.join(r, 'src', 'a.js')), files: [], lastTouch: new Date().toISOString(),
    declaredAt: ts, firmadaEn: ts, llevaDesde: ts, cwd: repos[0], datos: 'sin-cambio', workMode: modoCon(acciones, opciones),
    bases: Object.fromEntries(repos.map((r) => [r, { sha: git(r, 'rev-parse', 'origin/main'), traida: true, origen: git(r, 'remote', 'get-url', 'origin') }])), ...extra };
  const registro = path.join(CASA.dir, `corridas-${cuenta}.jsonl`);
  const avisos = path.join(CASA.dir, `avisos-${cuenta}.jsonl`);
  const sid = `ses-${cuenta}`;
  const correr = (o) => { process.env.TEST_ACTION_LOG = registro; return EA.laneRun(carril, { ...o, log() {} }); };
  const comando = (...args) => {
    io.writeAdhoc(ESTADO, sid, io.carrilVigente(ESTADO, sid) || carril);
    return spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'adhoc', ...args], { cwd: repos[0], encoding: 'utf8', input: '', windowsHide: true,
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid, TEST_ACTION_LOG: registro, TEST_NOTICE_LOG: avisos, TYCON_TEST_HARNESS_PACKS: PAQUETES, TYCON_TEST_ACCOUNT_HOME: CASA.home,
        TYCON_TIME_TRACKING: 'clockify', // sólo dice qué tiene que hacer el agente: no sale a la red
        NODE_OPTIONS: ['account-home-stub.js', 'harness-packs-stub.js'].map((f) => `--require ${path.join(__dirname, 'lib', f)}`).concat(`--require ${CANALES}`).join(' ') } });
  };
  const cambiar = (txt = 'module.exports = 2;\n') => { for (const r of repos) { escribir(r, 'src/a.js', txt); git(r, 'add', '-A'); } };
  return { carril, sid, dir: repos[0], repos, correr, comando, cambiar, corridas: () => renglonesDe(registro).map((c) => c.id), contextos: () => renglonesDe(registro), avisos: () => renglonesDe(avisos),
    falta: () => EA.laneOwed(carril), abierto: () => Boolean(io.carrilVigente(ESTADO, sid)) };
}

test('T23 Carril_PasoQueNoHace_LaAccionCorreIgual @story-9.14 @ac-23 @ac-45', () => {
  const e = arreglo({ 'implement.before': [frena('tres')], 'plan.after': [avisa('dos')], 'start.after': [frena('uno')] }, { opciones: { prendidos: ['plan'] } });
  const r = e.correr();
  assert.equal(r.frenada, null, r.lineas.join('\n'));
  assert.deepEqual(e.corridas(), ['uno', 'dos', 'tres'], 'en el orden de los pasos');
  assert.deepEqual(e.contextos().map((c) => [c.historia, c.modo.id, c.rama]), Array(3).fill([null, 'con-acciones', 'wt/arreglo']));
  assert.deepEqual(e.correr().lineas, [], 'la segunda vez no se repite ninguna');
});

test('T24 Carril_VariosRepos_UnaPorTrabajo @story-9.14 @ac-24', () => {
  const e = arreglo({ 'start.before': [avisa('uno')], 'implement.after': [avisa('dos')], 'reviewers.before': [avisa('tres')], 'reviewers.after': [avisa('cuatro')] },
    { nombres: ['producto', 'otro'], opciones: { prendidos: ['reviewers'] } });
  e.correr();
  assert.deepEqual(e.corridas(), ['uno'], 'sin cambios, sólo las de antes de «Implementar»');
  e.cambiar();
  e.correr();
  assert.deepEqual(e.corridas(), ['uno', 'dos', 'tres'], 'una vez cada una, aunque cambien dos repos; la de después de los revisores espera');
  e.carril.revisores = { at: 'x' };
  e.correr();
  assert.deepEqual(e.corridas(), ['uno', 'dos', 'tres', 'cuatro']);
  assert.deepEqual(EA.laneMoments({ ...e.carril, declaredAt: new Date().toISOString() }).length, 4, 'otro arreglo no toma sus resultados');
  // las de la revisión a fondo y las de «Probar en vivo», según lo que quedó anotado
  const f = arreglo({ 'adversarial-pass.before': [avisa('uno')], 'adversarial-pass.after': [avisa('dos')], 'live-check.after': [avisa('tres')] }, { opciones: { prendidos: ['reviewers', 'adversarial-pass', 'live-check'] } });
  f.cambiar();
  const toca = (extra) => EA.laneMoments({ ...f.carril, ...extra }).map((x) => x.join('.'));
  assert.deepEqual(toca({}), ['adversarial-pass.before']);
  assert.deepEqual(toca({ pase: { at: 'x' }, enVivo: { paso: false } }), ['adversarial-pass.before', 'adversarial-pass.after']);
  assert.deepEqual(toca({ pase: { salteado: true }, enVivo: { paso: true } }), ['live-check.after'], 'salteada, no corren');
});

test('T25 Carril_AccionQueFrena_NoGuardaHastaCorrerla @story-9.14 @ac-25', () => {
  const e = arreglo({ 'implement.after': [frena('uno')], 'prepare-commit.before': [avisa('dos')] });
  assert.equal(MO.freno(e.carril), null, 'sin cambios no hay qué guardar');
  e.cambiar();
  const texto = MO.freno(e.carril).texto;
  assert.match(texto, /falta la acción extra avisos\/uno \(después de Implementar\)\. Lo pide el modo «Con acciones»/);
  assert.match(texto, /no corrió todavía/);
  assert.match(texto, /1\. node \S+marker\.js\S* adhoc actions/);
  assert.doesNotMatch(texto, /avisos\/dos|hay que repetirlo/, 'la que no frena no falta, y nada vence al cambiar código');
  const roto = escribir(e.dir, 'ROTO', 'x');
  git(e.dir, 'add', '-A');
  assert.equal(e.correr().frenada.nombre, 'aviso uno');
  assert.deepEqual(e.corridas(), ['uno'], 'la que frena corta las que siguen');
  assert.deepEqual(e.falta(), [{ nombre: 'aviso uno (después de Implementar)', motivo: 'salió 1' }]);
  fs.rmSync(roto);
  assert.equal(e.correr().frenada, null);
  assert.equal(MO.freno(e.carril), null);
});

test('T43 Carril_CambiaElCodigo_NoSeRepite @story-9.14 @ac-43', () => {
  const e = arreglo({ 'implement.before': [frena('uno')], 'implement.after': [frena('dos')] });
  e.cambiar();
  e.correr();
  e.cambiar('module.exports = 9;\n');
  assert.deepEqual(e.falta(), []);
  e.correr();
  assert.deepEqual(e.corridas(), ['uno', 'dos'], 'una vez por arreglo, aunque el código cambie después');
});

test('T27 Carril_ModoSinAcciones_NoMideNada @story-9.14 @ac-27 @ac-45', (t) => {
  const medir = base.medirLoPropio;
  t.after(() => { base.medirLoPropio = medir; });
  base.medirLoPropio = () => { throw new Error('no tenía que medir'); };
  const conAcciones = modoCon({ 'implement.after': [frena('uno')] });
  for (const [que, carril] of [['sin arreglo', null], ['sin modo', { cwd: '.' }], ['un modo sin acciones', { cwd: '.', workMode: modoCon({}) }],
    ['el arreglo de un rojo de la CI', { cwd: '.', ciRojo: { pedido: 1 }, workMode: conAcciones }]]) {
    assert.deepEqual(EA.laneRun(carril, { cerrar: true }), { lineas: [], frenada: null }, que);
    assert.deepEqual(MO.falta(carril), [], que);
  }
});

test('T26 AdhocActions_YClear_DePuntaAPunta @story-9.14 @story-9.15 @ac-22 @ac-26', () => {
  const e = arreglo({ 'start.before': [avisa('uno')], 'prepare-commit.after': [frena('dos')] }, { opciones: { casillas: { time_tracking: true, close_notice: true } } });
  let r = e.comando('actions');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /✓ aviso uno \(antes de Arranque\): salió bien/);
  assert.match(r.stderr, new RegExp(`Horas: abrí la entrada .*«Story arreglo-[0-9a-f]{8} — ${e.carril.reason}»`));
  r = e.comando('actions');
  assert.match(r.stdout, /no hay acciones extra que correr ahora/);
  assert.doesNotMatch(r.stderr, /Horas:/, 'las horas se abren una vez');
  // con algo guardado, cerrar corre la de después; si frena y falla, sigue abierto y no avisa
  e.cambiar();
  git(e.dir, 'commit', '-qm', 'el arreglo');
  escribir(e.dir, 'ROTO', 'x');
  r = e.comando('clear');
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /✗ aviso dos \(después de Preparar el pull request\): salió 1[\s\S]*sigue abierto/);
  assert.ok(e.abierto());
  assert.doesNotMatch(r.stderr, /Horas:/);
  assert.deepEqual(e.avisos(), []);
  fs.rmSync(path.join(e.dir, 'ROTO'));
  r = e.comando('clear');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!e.abierto());
  assert.deepEqual(e.corridas(), ['uno', 'dos', 'dos']);
  assert.match(r.stderr, /Horas: sumá las entradas/);
  assert.deepEqual(e.avisos(), [`Arreglo sin historia · ${e.carril.reason}\nTerminado y guardado.`]);
});

test('T26b AdhocClear_SinGuardar_NiAccionesNiAviso @story-9.14 @story-9.15 @ac-26', () => {
  const e = arreglo({ 'prepare-commit.after': [frena('uno')] }, { opciones: { casillas: { time_tracking: false, close_notice: true } } });
  assert.match(e.comando('actions').stdout, /no hay acciones extra que correr ahora/);
  e.cambiar();
  const r = e.comando('clear');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!e.abierto());
  assert.doesNotMatch(r.stderr, /Horas:/);
  assert.deepEqual([e.corridas(), e.avisos()], [[], []], 'abandonado: ni acciones, ni horas, ni aviso');
});
