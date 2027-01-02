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
function arreglo(acciones, { nombres = ['producto'], opciones = {}, extra = {}, herramienta = 'clockify' } = {}) {
  const repos = nombres.map(repo);
  const ts = new Date(Date.now() - 60000).toISOString();
  const carril = { reason: `arreglo ${cuenta}`, maxFiles: 5, allowedFiles: repos.map((r) => path.join(r, 'src', 'a.js')), files: [], lastTouch: new Date().toISOString(),
    declaredAt: ts, firmadaEn: ts, llevaDesde: ts, cwd: repos[0], datos: 'sin-cambio', workMode: modoCon(acciones, opciones),
    bases: Object.fromEntries(repos.map((r) => [r, { sha: git(r, 'rev-parse', 'origin/main'), traida: true, origen: git(r, 'remote', 'get-url', 'origin') }])), ...extra };
  const registro = path.join(CASA.dir, `corridas-${cuenta}.jsonl`);
  const avisos = path.join(CASA.dir, `avisos-${cuenta}.jsonl`);
  const sid = `ses-${cuenta}`;
  const correr = (o) => { process.env.TEST_ACTION_LOG = registro; return EA.laneRun(carril, { ...o, log() {} }); };
  const comando = (...args) => { io.writeAdhoc(ESTADO, sid, io.carrilVigente(ESTADO, sid) || carril); return comandoSolo(...args); };
  const comandoSolo = (...args) => {
    return spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'adhoc', ...args], { cwd: repos[0], encoding: 'utf8', input: '', windowsHide: true,
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid, TEST_ACTION_LOG: registro, TEST_NOTICE_LOG: avisos, TYCON_TEST_HARNESS_PACKS: PAQUETES, TYCON_TEST_ACCOUNT_HOME: CASA.home,
        TYCON_GUIDES_DIR: RAIZ, TYCON_TIME_TRACKING: herramienta, // clockify sólo dice qué tiene que hacer el agente, y solidtime sin su token falla: ninguna sale a la red
        NODE_OPTIONS: ['account-home-stub.js', 'harness-packs-stub.js'].map((f) => `--require ${path.join(__dirname, 'lib', f)}`).concat(`--require ${CANALES}`).join(' ') } });
  };
  const cambiar = (txt = 'module.exports = 2;\n') => { for (const r of repos) { escribir(r, 'src/a.js', txt); git(r, 'add', '-A'); } };
  return { carril, sid, dir: repos[0], repos, correr, comando, comandoSolo, cambiar, corridas: () => renglonesDe(registro).map((c) => c.id), contextos: () => renglonesDe(registro), avisos: () => renglonesDe(avisos),
    falta: () => EA.laneOwed(carril), abierto: () => Boolean(io.carrilVigente(ESTADO, sid)) };
}

test('T23 Carril_PasoQueNoHace_LaAccionCorreIgual @story-9.14 @ac-23 @ac-45', () => {
  const e = arreglo({ 'implement.before': [frena('tres')], 'plan.after': [avisa('dos')], 'start.after': [frena('uno')] }, { opciones: { prendidos: ['plan'] } });
  const r = e.correr();
  assert.equal(r.frenada, null, r.lineas.join('\n'));
  assert.deepEqual(e.corridas(), ['uno', 'dos', 'tres'], 'en el orden de los pasos');
  assert.deepEqual(e.contextos().map((c) => [c.historia, c.modo.id, c.rama]), Array(3).fill([null, 'con-acciones', 'wt/arreglo']));
  assert.deepEqual(e.correr().lineas, [], 'la segunda vez no se repite ninguna');
  // el orden es el de los pasos, aunque el modo los escriba en otro
  const alReves = (wm) => EA.laneMoments({ ...e.carril, workMode: { ...wm, acciones: Object.fromEntries(Object.entries(wm.acciones).reverse()) } }).map((x) => x.join('.'));
  assert.deepEqual(alReves(e.carril.workMode), ['start.after', 'plan.after', 'implement.before']);
  assert.deepEqual(alReves(modoCon({ 'plan-review.before': [avisa('uno')], 'approve-plan.before': [avisa('dos')] }, { prendidos: ['plan', 'plan-review', 'approve-plan'] })), ['plan-review.before', 'approve-plan.before']);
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
  EA.laneRun({ ...e.carril, declaredAt: new Date().toISOString() }, { log() {} });
  assert.deepEqual(e.corridas().slice(4), ['uno', 'dos', 'tres', 'cuatro'], 'otro arreglo no toma sus resultados: corre las suyas');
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
  assert.deepEqual(MO.falta(e.carril), [], 'no es un paso: el pedido, que lee esta lista, la dice por su lado');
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
    assert.deepEqual(EA.laneOwed(carril), [], que);
    // con un modo, el freno de guardar mide igual: lo piden las reglas de la organización
    if (que !== 'un modo sin acciones') assert.deepEqual(MO.falta(carril), [], que);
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
  // abandonado con las horas abiertas, se cierran igual
  const h = arreglo({}, { opciones: { casillas: { time_tracking: true, close_notice: true } } });
  assert.equal(h.comando('actions').status, 0);
  assert.match(h.comando('clear').stderr, /Horas: sumá las entradas/);
  assert.deepEqual(h.avisos(), []);
  const sinArreglo = h.comandoSolo('actions');
  assert.equal(sinArreglo.status, 1);
  assert.match(sinArreglo.stderr, /no tiene un camino corto abierto/);
  // con algo guardado y el aviso apagado en el modo, corre la acción y no avisa
  const f = arreglo({ 'prepare-commit.after': [avisa('uno')] }, { opciones: { casillas: { close_notice: false } } });
  f.cambiar();
  git(f.dir, 'commit', '-qm', 'el arreglo');
  assert.equal(f.comando('clear').status, 0);
  assert.deepEqual([f.corridas(), f.avisos()], [['uno'], []]);
});

// 🔴 Falla con: git que no contesta tomado por «no guardó nada»: el arreglo cierra sin correr lo que frena y sin decirlo.
test('T26c AdhocClear_GitNoContesta_LoDiceYCorreLoDelCierre @story-9.14 @ac-26', () => {
  const e = arreglo({ 'prepare-commit.after': [frena('uno')] }, { opciones: { casillas: { close_notice: true } } });
  e.cambiar();
  git(e.dir, 'commit', '-qm', 'el arreglo');
  e.carril.bases[e.dir].sha = 'f'.repeat(40); // un commit que no está: git log falla
  assert.equal(EA.laneSaved(e.carril), null);
  const r = e.comando('clear');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /no pude saber si este arreglo guardó algo/);
  assert.deepEqual([e.corridas(), e.avisos()], [['uno'], []], 'corre lo que frena, y no avisa de algo que no sabe');
  // una base que no es un commit no llega a git, que la tomaría por una opción
  const salida = path.join(CASA.tmp, 'salida-de-git');
  assert.equal(EA.laneSaved({ ...e.carril, bases: { [e.dir]: { sha: `--output=${salida}` } } }), true);
  assert.equal(fs.existsSync(salida), false);
  // la carpeta que ya no está no tiene dónde correr nada, y no deja el arreglo abierto para siempre
  assert.equal(EA.laneSaved({ ...e.carril, bases: { [path.join(CASA.tmp, 'no-esta')]: {} } }), false);
});

// 🔴 Falla con: un arreglo abandonado que sólo trajo main y avisa «Terminado y guardado»; o uno guardado, ya en main, que no avisa.
test('T26d LaneSaved_TraerMainNoEsGuardar @story-9.14 @ac-26', () => {
  /** Otro pedido entra a main desde otra copia, y el arreglo lo trae: de un salto, o con una mezcla. */
  const traerMain = (e, antes = () => {}, mezclar = ['--ff-only']) => {
    const otra = path.join(path.dirname(e.dir), 'otra');
    execFileSync('git', ['clone', '-q', path.join(path.dirname(e.dir), 'producto.git'), otra], { windowsHide: true });
    antes(otra);
    escribir(otra, 'src/b.js', 'module.exports = 5;\n');
    git(otra, 'add', '.');
    git(otra, 'commit', '-qm', 'otro pedido');
    git(otra, 'push', '-q', 'origin', 'main');
    git(e.dir, 'fetch', '-q', 'origin', 'main');
    git(e.dir, 'merge', '-q', ...mezclar, 'origin/main');
  };
  const e = arreglo({});
  traerMain(e);
  assert.equal(EA.laneSaved(e.carril), false, 'sólo trajo main');
  e.cambiar();
  git(e.dir, 'commit', '-qm', 'el arreglo');
  assert.equal(EA.laneSaved(e.carril), true, 'con algo propio encima');
  // con una mezcla; y después, el trabajo de otra copia, que llega también por una mezcla
  const m = arreglo({});
  traerMain(m, (otra) => {
    git(otra, 'checkout', '-q', '-b', 'wt/otra-copia');
    escribir(otra, 'src/c.js', 'module.exports = 6;\n');
    git(otra, 'add', '.');
    git(otra, 'commit', '-qm', 'desde otra copia');
    git(otra, 'push', '-q', 'origin', 'HEAD');
    git(otra, 'checkout', '-q', 'main');
  }, ['--no-ff', '--no-edit']);
  assert.equal(EA.laneSaved(m.carril), false, 'sólo mezcló main');
  git(m.dir, 'fetch', '-q', 'origin', 'wt/otra-copia');
  git(m.dir, 'merge', '-q', '--no-ff', '--no-edit', 'FETCH_HEAD');
  assert.equal(EA.laneSaved(m.carril), true, 'lo de otra copia es del arreglo');
  // una mezcla guardada a mano puede llevar choques resueltos: cuenta
  const h = arreglo({});
  traerMain(h, undefined, ['--no-ff', '--no-commit']);
  git(h.dir, 'commit', '-qm', 'trae main');
  assert.equal(EA.laneSaved(h.carril), true, 'mezcla guardada a mano');
  // lo propio ya entró a main, y la rama quedó parada en él
  const f = arreglo({});
  f.cambiar();
  git(f.dir, 'commit', '-qm', 'el arreglo');
  git(f.dir, 'push', '-q', 'origin', 'HEAD');
  traerMain(f, (otra) => git(otra, 'merge', '-q', '--no-ff', '-m', 'entra', 'origin/wt/arreglo'));
  assert.equal(EA.laneSaved(f.carril), true);
});

// 🔴 Falla con: un modo con acciones que nadie corrió y el pedido no lo dice, o que nombra las que quizá no le tocan.
test('T48 Carril_AlAbrir_NombraLasAccionesSinCorrer @story-9.14 @ac-22', () => {
  const notas = (e) => renglonesDe(path.join(ESTADO, 'gates.log')).filter((l) => l.repo === e.dir).map((l) => [l.name, `${l.paso}.${l.momento}`, l.accion]);
  const e = arreglo({ 'start.before': [avisa('uno')], 'adversarial-pass.after': [avisa('dos')], 'prepare-commit.after': [avisa('tres')] }, { opciones: { prendidos: ['adversarial-pass'], casillas: { time_tracking: false } } });
  EA.laneOpened(e.carril, { tool: true });
  assert.deepEqual(notas(e), [['extra-action-not-run', 'start.before', 'avisos/uno']]);
  assert.equal(e.comando('actions').status, 0);
  assert.deepEqual(notas(e).pop(), ['extra-action-ok', 'start.before', 'avisos/uno'], 'corrida, la última palabra es que salió bien');
  // en el arreglo de un rojo de la CI no corre nada, y tampoco se dice que falta
  const f = arreglo({ 'start.before': [avisa('uno')] }, { opciones: { casillas: { time_tracking: true } }, extra: { ciRojo: { pedido: 1, control: 'bench' } } });
  EA.laneOpened(f.carril, { tool: true });
  assert.deepEqual(notas(f), []);
});

// 🔴 Falla con: el aviso de «plan aprobado» que sale antes de que alguien apruebe el plan del arreglo.
test('T44 Carril_ModoConPlan_LoDeDespuesEsperaLaAprobacion @story-9.14 @ac-24', () => {
  const SP = require(lib('storyless-plan.js'));
  const e = arreglo({ 'start.before': [avisa('uno')], 'plan-review.before': [avisa('dos')], 'approve-plan.after': [avisa('tres')], 'implement.before': [frena('cuatro')] },
    { opciones: { prendidos: ['plan', 'plan-review', 'approve-plan'] } });
  const correr = () => e.correr({ numero: e.sid });
  correr();
  assert.deepEqual(e.corridas(), ['uno', 'dos'], 'sin plan, sólo las de antes');
  const plan = SP.planPath(e.dir, e.sid);
  escribir(path.dirname(plan), path.basename(plan), '# Plan\n');
  correr();
  assert.deepEqual(e.corridas(), ['uno', 'dos'], 'escrito y sin aprobar, esperan');
  const aprobacion = SP.approvalPath(ESTADO, e.sid);
  escribir(path.dirname(aprobacion), path.basename(aprobacion), JSON.stringify({ via: 'click', planSha: require('crypto').createHash('sha256').update('# Plan\n').digest('hex'),
    repo: e.dir, rama: 'wt/arreglo', carrilFirmado: e.carril.declaredAt }));
  correr();
  assert.deepEqual(e.corridas(), ['uno', 'dos', 'tres', 'cuatro'], 'aprobado, corren');
  const f = arreglo({ 'implement.before': [frena('uno')] }, { opciones: { prendidos: ['plan', 'approve-plan'] } });
  f.cambiar();
  assert.equal(f.falta().length, 1, 'con código cambiado, el freno de guardar la pide');
  f.correr();
  assert.deepEqual(f.corridas(), ['uno']);
});

// 🔴 Falla con: un arreglo abierto con su comando de verdad que no deja dicho que faltan las horas. El modo entra al repetir
//    el comando después del click, con el arreglo ya abierto: con la misma lista o con una más larga, que son dos caminos.
test('T47b AdhocSet_ConModo_ElPedidoDiceQueFaltanLasHoras @story-9.14 @ac-22', () => abrirYElegirElModo('misma', ['src/a.js']));
test('T47c AdhocSet_ConModoAlAmpliarLaLista_ElPedidoDiceQueFaltanLasHoras @story-9.14 @ac-22', () => abrirYElegirElModo('ampliada', ['src/a.js', 'src/b.js']));
test('T47d AdhocSet_SinHerramientaDeHoras_NoDiceQueFaltan @story-9.14 @ac-22', () => {
  assert.deepEqual(abrirYElegirElModo('ninguna', ['src/a.js'], 'none'), { anotadas: 0, manda: false });
  assert.deepEqual(abrirYElegirElModo('inventada', ['src/a.js'], 'inventada'), { anotadas: 1, manda: true }, 'una elección que no se puede usar sí se dice');
});
/** Con `herramienta`, sólo abre y elige el modo: cuántas veces quedó anotado que faltan las horas, y si manda a abrirlas. */
function abrirYElegirElModo(que, conElModo, herramienta = null) {
  const L = require('./lib/mode-run.js');
  const WMC = require(compartida('work-mode-choice.js'));
  const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
  const { sinLaMaquina } = require(compartida('lab-home.js'));
  // en la temporal: account-home-stub.js no toma otra carpeta, y sin él el comando leería la cuenta de verdad
  const nueva = (n) => { const d = path.join(CASA.tmp, `${n}-t47b-${que}`); fs.mkdirSync(d, { recursive: true }); return fs.realpathSync(d); };
  // la casa de la cuenta, aparte de la del comando: el click se busca en ella
  const [casa, cuenta, dir] = [nueva('casa'), nueva('cuenta'), repo('producto')];
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const env = conVentana({ ...sinLaMaquina(process.env, casa), CLAUDE_CODE_SESSION_ID: 's-t47b', TYCON_TEST_ACCOUNT_HOME: cuenta, TYCON_LANE_LLM: '0', TYCON_REPOS_ROOT: nueva('repos'),
    TYCON_GUIDES_DIR: RAIZ, TYCON_TIME_TRACKING: herramienta || 'clockify', NODE_OPTIONS: `${L.llave({ dir: nueva('llave'), prendida: true }).NODE_OPTIONS} --require ${path.join(__dirname, 'lib', 'account-home-stub.js')}` });
  const abrir = (allowedFiles) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del combo', datos: 'sin-cambio', allowedFiles })],
      { cwd: dir, encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stderr;
  };
  const horas = () => renglonesDe(path.join(estado, 'gates.log')).filter((l) => l.accion === 'time_tracking').map((l) => [l.name, l.motivo, l.rama]);
  abrir(['src/a.js']);
  assert.deepEqual(horas(), [], 'sin modo todavía, no hay nada que decir');
  const ahora = Date.now(); // el click vence a los minutos, y el comando lo mira contra la hora de la máquina
  const cuadro = WMC.askFor({ live: true, ahora, presencia: null, casa: cuenta, tree: L.perfil({}), sesion: 's-t47b', cambio: 'wt/arreglo', tanda: null, historia: null, repo: dir });
  L.clickear(cuenta, 's-t47b', cuadro.pregunta, 'Cambio chico', ahora - 5000);
  if (herramienta) { const manda = /el registro de horas\. Corré/.test(abrir(conElModo)); return { anotadas: horas().length, manda }; }
  assert.match(abrir(conElModo), /por el modo «Cambio chico»: el registro de horas\. Corré .* adhoc actions al empezar y antes de guardar/);
  assert.deepEqual(horas(), [['extra-action-not-run', 'no se abrió el registro de horas', 'wt/arreglo']]);
  abrir(conElModo);
  abrir([...conElModo, 'README.md']);
  assert.equal(horas().length, 1, 'con el modo ya puesto, ni repetir el comando ni ampliar la lista lo dicen de nuevo');
  // y así lo dice el pedido, que lee ese registro
  const deLaCuenta = path.join(cuenta, '.claude', '.tycon-pipeline');
  fs.mkdirSync(deLaCuenta, { recursive: true });
  fs.copyFileSync(path.join(estado, 'gates.log'), path.join(deLaCuenta, 'gates.log'));
  const { lines } = WMC.prLine({ repo: dir, casa: cuenta, live: true });
  assert.ok(lines.includes('Acciones extra sin correr: Abrir el registro de horas (después de Arranque): no se abrió el registro de horas'), lines.join('\n'));
  // abiertas las horas, ampliar la lista no las vuelve a abrir
  const correr = () => spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'adhoc', 'actions'], { cwd: dir, encoding: 'utf8', env, windowsHide: true }).stderr;
  assert.match(correr(), /Horas: abrí la entrada/);
  abrir([...conElModo, 'README.md', 'NOTAS.md']);
  assert.doesNotMatch(correr(), /Horas:/);
}

// 🔴 Falla con: un arreglo que tenía que abrir las horas, no las abrió, y el pedido no lo dice; o que lo dice cuando la
//    entrada está abierta.
test('T47 Carril_Horas_ElPedidoDiceSiNoSeAbrieron @story-9.14 @ac-22', () => {
  const horas = (e) => renglonesDe(path.join(ESTADO, 'gates.log')).filter((l) => l.accion === 'time_tracking' && l.repo === e.dir).map((l) => [l.name, l.motivo]);
  const conHoras = { opciones: { casillas: { time_tracking: true } } };
  const e = arreglo({}, conHoras);
  EA.laneOpened(e.carril, { tool: true });
  assert.deepEqual(horas(e), [['extra-action-not-run', 'no se abrió el registro de horas']], 'al abrir el arreglo, hasta que se abran');
  // la entrada la abre el agente: hasta que queda anotada, no consta
  assert.equal(e.comando('actions').status, 0);
  assert.deepEqual(horas(e).pop(), ['extra-action-not-run', 'no consta que se abriera el registro de horas']);
  const entrada = spawnSync(process.execPath, [path.join(RAIZ, 'integrations', 'clockify', 'scripts', 'state.js'), 'open', '--entry', 'abc123', '--workspace', 'w', '--project', 'p', '--description', 'x', '--cwd', e.dir],
    { cwd: e.dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, CLAUDE_CODE_SESSION_ID: e.sid } });
  assert.equal(entrada.status, 0, entrada.stdout + entrada.stderr);
  assert.equal(e.comando('actions').status, 0);
  assert.equal(horas(e).pop()[0], 'extra-action-ok', 'con la entrada anotada, el pedido no dice nada');
  // una herramienta que falla: se dice, no frena, y se vuelve a pedir la próxima vez
  const g = arreglo({}, { ...conHoras, herramienta: 'solidtime' });
  for (const vez of [1, 2]) {
    const r = g.comando('actions');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /solidtime: .*sigo sin registrar/, `vez ${vez}`);
    assert.deepEqual(horas(g).pop(), ['extra-action-not-run', 'no se abrió el registro de horas: la herramienta falló']);
  }
  // sin la casilla, o sin una herramienta elegida, no hay nada que decir
  for (const [opciones, tool] of [[{ opciones: { casillas: { time_tracking: false } } }, true], [conHoras, false]]) {
    const f = arreglo({}, opciones);
    EA.laneOpened(f.carril, { tool });
    assert.deepEqual(horas(f), []);
  }
});
