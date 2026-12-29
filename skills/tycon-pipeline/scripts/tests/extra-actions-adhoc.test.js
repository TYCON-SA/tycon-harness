#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * extra-actions-adhoc.test.js — las acciones extra de un modo de trabajo en un arreglo sin historia (lib/extra-actions.js).
 *
 * Las que miran el comienzo corren una vez por arreglo; las que miran el cambio, en cada repo cambiado, y su resultado
 * vale mientras no cambie lo que se guarda, el modo ni la acción. La acción de prueba busca una clave escrita en los
 * archivos del repo, como la usaría una organización, y anota cada vez que corre.
 *
 * stable-data: crea repos de git, una casa y un paquete en carpetas temporales; el reloj sólo fecha la apertura del
 * arreglo y ninguna aserción lo compara; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/extra-actions-adhoc.test.js < /dev/null
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const lib = (n) => path.join(SCRIPTS, 'lib', n);
const { casaDePrueba } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));

// la casa de este archivo: la carpeta del estado y la configuración de los paquetes salen de ella
const CASA = casaDePrueba('extra-actions-adhoc');
test.after(CASA.limpiar);
Object.assign(process.env, CASA.env);
fs.mkdirSync(path.join(CASA.home, '.claude'), { recursive: true });
fs.writeFileSync(path.join(CASA.home, '.claude', 'tycon.json'), JSON.stringify({ packs: { default: 'all' } }));

const EA = require(lib('extra-actions.js'));
const base = require(lib('adhoc-base.js'));
const RM = require(lib('run-mode.js'));
const packs = require(lib('packs.js'));
const { FACTORY_MODES } = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const escribir = (dir, rel, txt) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };

// la acción: falla si algún archivo del repo trae «CLAVE=»; anota su momento, su repo y lo que recibió
const BUSCAR = `'use strict';
const fs = require('fs');
const path = require('path');
const ctx = JSON.parse(fs.readFileSync(process.env.TYCON_ACTION_CONTEXT, 'utf8'));
fs.appendFileSync(process.env.TEST_ACTION_LOG, JSON.stringify({ id: process.argv[2], ...ctx }) + '\\n');
const mira = (d) => fs.readdirSync(d, { withFileTypes: true }).some((e) => e.name !== '.git'
  && (e.isDirectory() ? mira(path.join(d, e.name)) : fs.readFileSync(path.join(d, e.name), 'utf8').includes('CLAVE=')));
process.exit(mira(process.env.TYCON_REPO_DIR) ? 1 : 0);
`;
const PAQUETES = path.join(CASA.dir, 'paquetes');
const PAQUETE = path.join(PAQUETES, 'buscador');
const IDS = ['al-empezar', 'del-plan', 'antes-de-programar', 'buscar-claves', 'antes-de-guardar', 'al-terminar'];
escribir(PAQUETE, 'pack.json', JSON.stringify({ name: 'buscador', description: 'paquete de prueba',
  extraActions: IDS.map((id) => ({ id, name: id.replace(/-/g, ' '), run: ['node', 'TYCON_PACK_DIR/buscar.js', id] })) }));
escribir(PAQUETE, 'buscar.js', BUSCAR);
packs.harnessPacksDir = () => PAQUETES;

const frena = (id) => ({ action: `buscador/${id}`, stop_on_fail: true });
const avisa = (id) => ({ action: `buscador/${id}`, stop_on_fail: false });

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
  escribir(dir, 'datos.json', '{}\n');
  escribir(dir, 'specs/nota.md', 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'remote', 'set-head', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', 'wt/arreglo');
  return fs.realpathSync(dir);
}

/** «Cambio chico» con las acciones `{ '<paso>.<momento>': [renglones] }` y los pasos de `prendidos`, como queda en el arreglo. */
function modoCon(acciones, { prendidos = [], id = 'con-acciones' } = {}) {
  const m = { ...JSON.parse(JSON.stringify(FACTORY_MODES.find((x) => x.id === 'small-change'))), id, name: 'Con acciones' };
  for (const p of prendidos) m.steps[p].on = true;
  for (const [clave, renglones] of Object.entries(acciones)) {
    const [paso, momento] = clave.split('.');
    m.steps[paso].actions[momento] = renglones;
  }
  return RM.workModeOf({ copia: m, huella_modo: 'h', modo: m.id, nombre: m.name, en: '', tanda: null }, { log() {} });
}

/** Un arreglo abierto en `repos`, cada uno con `src/a.js` cambiado, y cómo correr sus acciones y preguntar qué falta. */
function arreglo(acciones, { nombres = ['producto'], opciones = {}, extra = {} } = {}) {
  const repos = nombres.map(repo);
  const ts = new Date(Date.now() - 60000).toISOString();
  const carril = { reason: `arreglo ${cuenta}`, allowedFiles: repos.flatMap((r) => ['src/a.js', 'datos.json', 'specs/nota.md'].map((f) => path.join(r, f))), files: [],
    declaredAt: ts, firmadaEn: ts, llevaDesde: ts, cwd: repos[0], workMode: modoCon(acciones, opciones),
    bases: Object.fromEntries(repos.map((r) => [r, { sha: git(r, 'rev-parse', 'origin/main'), traida: true, origen: git(r, 'remote', 'get-url', 'origin') }])), ...extra };
  const registro = path.join(CASA.dir, `corridas-${cuenta}.jsonl`);
  const renglones = [];
  const corridas = () => { try { return fs.readFileSync(registro, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
  const correr = (cuales = ['start', 'change']) => {
    process.env.TEST_ACTION_LOG = registro;
    return EA.laneRun({ carril, cuales, sesion: 'ses-1', log: (l) => renglones.push(l) });
  };
  const falta = () => EA.laneOwed(carril);
  const cambiar = (rel, txt, r = repos[0]) => { escribir(r, rel, txt); git(r, 'add', '-A'); };
  for (const r of repos) cambiar('src/a.js', 'module.exports = 2;\n', r);
  return { carril, dir: repos[0], repos, corridas, correr, falta, cambiar, renglones };
}

test('T23 Carril_PasoQueNoHace_LaAccionCorreIgual @story-9.14 @ac-23', () => {
  const e = arreglo({ 'implement.before': [frena('antes-de-programar')], 'plan.after': [avisa('del-plan')], 'start.after': [frena('al-empezar')] },
    { opciones: { prendidos: ['plan'] } });
  const r = e.correr(['start']);
  assert.equal(r.frenada, null, r.lineas.join('\n'));
  assert.deepEqual(e.corridas().map((c) => c.id), ['al-empezar', 'del-plan', 'antes-de-programar'], 'en el orden de los pasos');
  assert.deepEqual(e.corridas().map((c) => [c.historia, c.modo.id, c.rama, c.sesion]), Array(3).fill([null, 'con-acciones', 'wt/arreglo', 'ses-1']));
  assert.deepEqual(e.correr(['start']).lineas, [], 'la segunda vez no se repite ninguna');
  assert.equal(e.corridas().length, 3);
});

test('T24 Carril_VariosRepos_UnaPorRepo @story-9.14 @ac-24', () => {
  const e = arreglo({ 'start.before': [avisa('al-empezar')], 'implement.after': [frena('buscar-claves')] }, { nombres: ['producto', 'otro'] });
  e.correr();
  assert.deepEqual(e.corridas().map((c) => [c.id, path.basename(c.repo)]), [['al-empezar', 'producto'], ['buscar-claves', 'producto'], ['buscar-claves', 'otro']]);
  assert.deepEqual(e.falta(), []);
  // cambia uno: vence sólo el suyo
  e.cambiar('src/a.js', 'module.exports = 3;\n', e.repos[1]);
  assert.equal(e.falta().length, 1);
  e.correr();
  assert.deepEqual(e.corridas().slice(3).map((c) => path.basename(c.repo)), ['otro']);
  // otro arreglo no toma sus resultados
  assert.equal(EA.laneOwed({ ...e.carril, declaredAt: new Date().toISOString() }).length, 2);
});

test('T25 Carril_AccionQueFrena_FaltaHastaQueSaleBien @story-9.14 @ac-25', () => {
  const e = arreglo({ 'implement.after': [frena('buscar-claves')], 'prepare-commit.before': [avisa('antes-de-guardar')] });
  assert.deepEqual(e.falta(), [{ nombre: 'buscar claves (después de Implementar)', motivo: 'no corrió todavía' }], 'la que no frena no falta');
  e.cambiar('datos.json', '{"x":"CLAVE=1"}\n');
  const r = e.correr();
  assert.equal(r.frenada.nombre, 'buscar claves');
  assert.deepEqual(e.corridas().map((c) => c.id), ['buscar-claves'], 'la que frena corta las que siguen');
  assert.deepEqual(e.falta().map((f) => f.motivo), ['salió 1']);
  e.cambiar('datos.json', '{}\n');
  assert.equal(e.correr().frenada, null);
  assert.deepEqual(e.falta(), []);
  assert.deepEqual(e.renglones.map((l) => [l.name, l.accion, l.rama]), [['extra-action-failed', 'buscador/buscar-claves', 'wt/arreglo'],
    ['extra-action-ok', 'buscador/buscar-claves', 'wt/arreglo'], ['extra-action-ok', 'buscador/antes-de-guardar', 'wt/arreglo']]);
});

test('T27 Carril_ModoSinAcciones_NoMideNada @story-9.14 @ac-27', (t) => {
  const medir = base.medirLoPropio;
  t.after(() => { base.medirLoPropio = medir; });
  base.medirLoPropio = () => { throw new Error('no tenía que medir'); };
  const conAcciones = modoCon({ 'implement.after': [frena('buscar-claves')] });
  for (const [que, carril] of [['sin arreglo', null], ['sin modo', { cwd: '.' }], ['un modo sin acciones', { cwd: '.', workMode: modoCon({}) }],
    ['el arreglo de un rojo de la CI', { cwd: '.', ciRojo: { pedido: 1 }, workMode: conAcciones }]]) {
    assert.deepEqual(EA.laneOwed(carril), [], que);
    assert.deepEqual(EA.laneRun({ carril, cuales: ['start', 'change', 'end'] }), { lineas: [], frenada: null }, que);
  }
});

test('T43 Vigencia_CambiaLoQueSeGuarda_Vence @story-9.14 @ac-43', async (t) => {
  const conBuscar = () => { const e = arreglo({ 'implement.after': [frena('buscar-claves')] }); e.correr(); assert.deepEqual(e.falta(), []); return e; };
  const vencen = {
    Vigencia_CambiaUnJson_Vence: (e) => e.cambiar('datos.json', '{"x":1}\n'),
    Vigencia_CambiaUnMdDeSpecs_Vence: (e) => e.cambiar('specs/nota.md', 'y\n'),
    Vigencia_OtroModo_Vence: (e) => { e.carril.workMode = modoCon({ 'implement.after': [frena('buscar-claves')] }, { id: 'otro' }); },
    Vigencia_CambiaElPaquete_Vence: () => fs.appendFileSync(path.join(PAQUETE, 'buscar.js'), '// otra versión\n'),
    Vigencia_NoSePuedeComparar_Vence: (e) => fs.renameSync(path.join(e.dir, '.git', 'HEAD'), path.join(e.dir, '.git', 'HEAD.x')),
  };
  for (const [nombre, hacer] of Object.entries(vencen)) {
    await t.test(nombre, () => {
      const e = conBuscar();
      hacer(e);
      const faltan = e.falta();
      // sin poder medir, el freno de guardar frena antes por la medida
      if (nombre === 'Vigencia_NoSePuedeComparar_Vence') { assert.ok(base.medirLoPropio(e.carril).fallas.length, 'la medida dice que falló'); return; }
      assert.deepEqual(faltan.map((f) => f.motivo), ['lo que se guarda, el modo o la acción cambió después de correrla']);
    });
  }
  await t.test('Vigencia_PreparadoDistintoDeLaCarpeta_Vence', () => {
    const e = arreglo({ 'implement.after': [frena('buscar-claves')] });
    escribir(e.dir, 'datos.json', '{"x":"CLAVE=1"}\n');
    git(e.dir, 'add', 'datos.json');
    escribir(e.dir, 'datos.json', '{"x":2}\n');
    assert.equal(e.correr().frenada, null, 'en la carpeta la clave ya no está');
    assert.match(e.falta()[0].motivo, /preparados que cambiaron después/);
    git(e.dir, 'add', 'datos.json');
    assert.deepEqual(e.falta(), []);
  });
  const siguen = {
    Vigencia_CapturaSuelta_NoVence: (e) => escribir(e.dir, 'captura.txt', 'x'),
    Vigencia_LoQueEscribeElArnes_NoVence: (e) => { escribir(e.dir, '.advisors/x.json', '{}'); escribir(e.dir, '.tycon/work-mode-choices/x.json', '{}'); escribir(e.dir, '.github/control-changes/x.json', '{}'); git(e.dir, 'add', '-A'); },
    Vigencia_LoDeMain_NoVence: (e) => {
      const otra = path.join(path.dirname(e.dir), 'otra');
      execFileSync('git', ['clone', '-q', git(e.dir, 'remote', 'get-url', 'origin'), otra], { windowsHide: true });
      escribir(otra, 'src/de-otro.js', '1;\n');
      git(otra, 'add', '.');
      git(otra, 'commit', '-qm', 'de otro pedido');
      git(otra, 'push', '-q', 'origin', 'main');
      git(e.dir, 'commit', '-qam', 'lo mío');
      git(e.dir, 'fetch', '-q', 'origin');
      git(e.dir, 'merge', '-q', '--no-edit', 'origin/main');
      // el freno de guardar trae main otra vez antes de frenar
      Object.assign(e.carril, base.conBasesAlDia(e.carril).adhoc);
    },
    Vigencia_GuardarEnDosPartes_NoVence: (e) => { git(e.dir, 'commit', '-qam', 'una parte'); },
  };
  for (const [nombre, hacer] of Object.entries(siguen)) {
    await t.test(nombre, () => {
      const e = conBuscar();
      hacer(e);
      assert.deepEqual(e.falta(), []);
    });
  }
});

test('T44 Vigencia_AntesDeProgramar_NoVence @story-9.14 @ac-44', () => {
  const e = arreglo({ 'implement.before': [frena('antes-de-programar')] });
  e.correr();
  e.cambiar('src/a.js', 'module.exports = 9;\n');
  assert.deepEqual(e.falta(), [], 'miró el comienzo: sigue valiendo');
});

test('T26 AdhocClear_SeGuardoAlgo @story-9.14 @ac-26', () => {
  const e = arreglo({ 'prepare-commit.after': [avisa('al-terminar')] });
  assert.equal(EA.laneSaved(e.carril), false, 'sin un commit propio');
  git(e.dir, 'commit', '-qam', 'el arreglo');
  assert.equal(EA.laneSaved(e.carril), true);
  e.correr(['end']);
  assert.deepEqual(e.corridas().map((c) => [c.id, c.paso, c.momento]), [['al-terminar', 'prepare-commit', 'after']]);
});
