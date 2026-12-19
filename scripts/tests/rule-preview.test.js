'use strict';
// rule-preview.test.js — la vista previa de una regla (scripts/lib/rule-preview.js): a cuántas
// corridas de los últimos 30 días les habría sumado controles, leídas del espejo del buzón con el lector de la vista de
// corridas. Lo que no se pudo leer (un repo sin medir, sin su historial de commits, un parche cortado o ausente, un
// detector que necesita la carpeta del repo) nunca cuenta como «no disparó»: va a «no se pudieron medir».
//
// stable-data: sin red; cada prueba arma su buzón (volcados y cambios de git con la forma de run-change.js), su carpeta
// de paquetes y sus repos de git en temporales propias, con las fechas relativas a `NOW`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const CLI = path.join(ROOT, 'scripts', 'lib', 'rule-preview.js');
const RP = () => require(CLI);
const WR = require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const packsLib = require(path.join(LIB, 'packs.js'));
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));

const temps = [];
const ENV_ANTES = process.env.TYCON_PACKS_DEFAULT;
test.before(() => { process.env.TYCON_PACKS_DEFAULT = 'all'; packsLib.resetCache(); });
test.after(() => {
  if (ENV_ANTES === undefined) delete process.env.TYCON_PACKS_DEFAULT; else process.env.TYCON_PACKS_DEFAULT = ENV_ANTES;
  packsLib.resetCache();
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); temps.push(d); return d; };
const clone = (o) => JSON.parse(JSON.stringify(o));

const NOW = '2026-12-11T12:00:00.000Z';
const haceDias = (n) => new Date(Date.parse(NOW) - n * 86400000).toISOString();

// ── los paquetes de prueba ─────────────────────────────────────────────────────────────────────────────────────────
function paquetes(defs) {
  const dir = tmp('rule-preview-packs-');
  for (const [nombre, extra] of Object.entries(defs)) {
    fs.mkdirSync(path.join(dir, nombre, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(dir, nombre, 'agents', `rev-${nombre}.md`), `---\nname: rev-${nombre}\n---\n# rev-${nombre}\n`);
    fs.writeFileSync(path.join(dir, nombre, 'pack.json'), JSON.stringify({ name: nombre, description: 'paquete de la prueba',
      reviewers: [{ agent: `rev-${nombre}`, group: 'base', when: { detection: 'csModified' }, surface: { paths: ['**/*.cs'] }, depth: 'lean', prefixes: [nombre.slice(0, 3).toUpperCase()] }],
      ...extra }));
  }
  packsLib.resetCache();
  return dir;
}
const PAGOS = { id: 'pagos-por-ruta', topic: 'payments', files: ['**/*.cs'], path: '(^|/)[Pp]agos?(/|$)', says: 'una ruta de pagos' };
// la consulta a la base adentro de un .cs: un detector que lee renglones
const CONSULTA = { id: 'consulta-sql', topic: 'database', files: ['**/*.cs'], pattern: 'SELECT .* FROM', says: 'una consulta a la base' };
const conPaquete = () => paquetes({ 'dotnet-prueba': { topicSignals: [PAGOS, CONSULTA] } });

// ── el buzón de prueba ─────────────────────────────────────────────────────────────────────────────────────────────
const parcheDe = (ruta, renglones = ['x']) => [`diff --git a/${ruta} b/${ruta}`, `--- a/${ruta}`, `+++ b/${ruta}`,
  `@@ -0,0 +1,${renglones.length} @@`, ...renglones.map((r) => `+${r}`), ''].join('\n');
/** Una parte de un commit con la forma de run-change.js. */
const parte = (ruta, extra = {}) => ({ ruta, estado: 'M', mas: 1, menos: 0, binario: false, parche: parcheDe(ruta), cortado: 0, ...extra });
/** Un repo medido con sus partes en un commit. */
const repoMedido = (nombre, partes, extra = {}) => ({ nombre, proyecto: null, principal: true, por: ['story'], otras_sesiones: 0, estado: 'medido',
  commits: [{ h: 'abc123', fecha: NOW, asunto: 'cambio', archivos: partes }], sin_commitear: [], sin_commitear_previo: 0, ...extra });
const medido = (repos) => ({ version: 1, estado: 'medido', motivo: null, repos, totales: {} });

let serie = 0;
/**
 * Una corrida en el buzón: su volcado en `<máquina>/<id>.json` y, si viene, su cambio de git al lado. `modo`: el id del
 * modo registrado (sin él, una corrida sin modo); `cambio`: el objeto del cambio, o null para no escribirlo.
 */
function corrida(buzon, { inicio = haceDias(1), modo, cambio = null, maquina = 'macbook-de-ana', sesion, resumen = null, archivedAt } = {}) {
  serie += 1;
  const id = `corrida-${serie}`;
  const dir = path.join(buzon, maquina);
  fs.mkdirSync(dir, { recursive: true });
  const marker = { sessionId: sesion || `s-${serie}`, storyId: '1.1', repoPath: '/r/cobranzas', startedAt: inicio, ...(modo ? { workMode: { id: modo, name: modo } } : {}) };
  const volcado = path.join(dir, `${id}.json`);
  fs.writeFileSync(volcado, JSON.stringify({ archivedAt: archivedAt || inicio, marker }));
  if (cambio) fs.writeFileSync(volcado.replace(/\.json$/, '.cambio.json.gz'), zlib.gzipSync(JSON.stringify(cambio)));
  if (resumen) fs.writeFileSync(volcado.replace(/\.json$/, '.resumen.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, hilo_md5: null, cambio_md5: null, cambios: { estado: 'leido', git: resumen } })));
  return volcado;
}
const buzonNuevo = () => tmp('rule-preview-buzon-');
const regla = (id, extra = {}) => ({ ...clone(WR.FACTORY_RULES.find((r) => r.id === id)), ...extra });
const MODOS = WM.FACTORY_MODES.map(clone);
const medir = (rule, buzon, extra = {}) => RP().preview({ rule, runs: RP().corridasDelBuzon(buzon), modes: MODOS, now: NOW, packsDir: conPaquete(), ...extra });
const cuenta = (r) => ({ total: r.total, disparo: r.disparo, sinModo: r.sinModo, fueraDeModo: r.fueraDeModo, yaLosTenia: r.yaLosTenia, noMedidas: r.noMedidas });

// ── T10-T13: los números ───────────────────────────────────────────────────────────────────────────────────────────

test('T10 RulePreview_CuentaEnLaVentana @story-9.17 @ac-10', () => {
  const b = buzonNuevo();
  const migracion = medido([repoMedido('cobranzas', [parte('db/migrations/0042_alta.sql')])]);
  corrida(b, { inicio: haceDias(2), modo: 'small-change', cambio: migracion });
  corrida(b, { inicio: haceDias(5), modo: 'small-change', cambio: migracion });
  corrida(b, { inicio: haceDias(40), modo: 'small-change', cambio: migracion });
  corrida(b, { inicio: haceDias(3), modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('README.md')])]) });
  const r = medir(regla('base-de-datos'), b);
  assert.equal(r.medido, true);
  assert.deepEqual(cuenta(r), { total: 3, disparo: 2, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
  assert.deepEqual(r.ventana, { desde: haceDias(30), hasta: NOW, dias: 30 });
  assert.deepEqual(r.noMira, []);
});

test('T11 RulePreview_Modos @story-9.17 @ac-11', () => {
  const b = buzonNuevo();
  const cobro = medido([repoMedido('cobranzas', [parte('src/Pagos/Cobro.cs')])]);
  for (const modo of ['small-change', 'new-feature', undefined, 'mio']) corrida(b, { modo, cambio: cobro });
  // `mio` ya tiene revisores y la revisión a fondo, y no tiene plan: la aprobación del plan «no aplica»
  const mio = { ...clone(WM.FACTORY_MODES.find((m) => m.id === 'new-feature')), id: 'mio', name: 'Mío', default: false };
  for (const s of ['plan', 'plan-review', 'approve-plan', 'live-check']) mio.steps[s].on = false;
  const r = medir(regla('pagos', { modes: ['small-change', 'mio'] }), b, { modes: [...MODOS, mio] });
  assert.deepEqual(cuenta(r), { total: 4, disparo: 2, sinModo: 1, fueraDeModo: 1, yaLosTenia: 1, noMedidas: 0 });
  assert.ok(r.disparo + r.yaLosTenia + r.fueraDeModo <= r.total);
  // con el plan prendido, la aprobación por una persona se suma siempre: nunca «ya lo tenía»
  const conPlan = { ...clone(mio), id: 'con-plan', name: 'Con plan' };
  for (const s of ['plan', 'approve-plan']) conPlan.steps[s].on = true;
  const b2 = buzonNuevo();
  corrida(b2, { modo: 'con-plan', cambio: cobro });
  const r2 = medir(regla('pagos', { modes: ['con-plan'] }), b2, { modes: [...MODOS, conPlan] });
  assert.deepEqual(cuenta(r2), { total: 1, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
  // un modo registrado que hoy ya no existe: no se sabe si la regla valía
  const b3 = buzonNuevo();
  corrida(b3, { modo: 'borrado', cambio: cobro });
  assert.deepEqual(cuenta(medir(regla('pagos'), b3)), { total: 1, disparo: 1, sinModo: 1, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
});

test('T12 RulePreview_CarpetaYTamano @story-9.17 @ac-12', () => {
  const b = buzonNuevo();
  const deudas = (nombre, proyecto = null) => repoMedido(nombre, [parte('src/deudas/x.cs')], { proyecto, principal: nombre === 'cobranzas' });
  corrida(b, { modo: 'small-change', cambio: medido([deudas('cobranzas'), deudas('portal')]) });
  corrida(b, { modo: 'small-change', cambio: medido([deudas('portal')]) });
  const carpeta = { version: 1, id: 'deudas', name: 'Deudas', topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/deudas/**' }],
    modes: 'all', adds: ['reviewers'], skippable: false, state: 'applied', source: 'org' };
  assert.deepEqual(cuenta(medir(carpeta, b)), { total: 2, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
  // con proyecto: «proyecto/repo» se compara con el proyecto del cambio
  const b2 = buzonNuevo();
  corrida(b2, { modo: 'small-change', cambio: medido([deudas('cobranzas', 'Cobros')]) });
  corrida(b2, { modo: 'small-change', cambio: medido([deudas('cobranzas', 'Otro')]) });
  const conProyecto = { ...carpeta, params: [{ repo: 'Cobros/cobranzas', glob: 'src/deudas/**' }] };
  assert.deepEqual(cuenta(medir(conProyecto, b2)), { total: 2, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });

  // tamaño: 4 archivos no pasan de 6; 4 y 4 en dos repos, sí
  const b3 = buzonNuevo();
  const cuatro = (nombre) => repoMedido(nombre, ['a', 'b', 'c', 'd'].map((x) => parte(`src/${x}.cs`)), { principal: nombre === 'cobranzas' });
  corrida(b3, { modo: 'small-change', cambio: medido([cuatro('cobranzas')]) });
  corrida(b3, { modo: 'small-change', cambio: medido([cuatro('cobranzas'), cuatro('portal')]) });
  assert.deepEqual(cuenta(medir(regla('tamano'), b3)), { total: 2, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
});

test('T13 RulePreview_NoMedidas @story-9.17 @ac-13', () => {
  const b = buzonNuevo();
  corrida(b, { modo: 'small-change', cambio: { version: 1, estado: 'no_medido', motivo: 'no se pudo mirar el repo de la ejecución', repos: [] } });
  corrida(b, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('src/Repo.cs', { parche: null })])]) });
  corrida(b, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('web/app.ts')])]) });
  // una corrida sin cambio guardado
  corrida(b, { modo: 'small-change' });
  const r = medir(regla('base-de-datos'), b);
  assert.deepEqual(cuenta(r), { total: 1, disparo: 0, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 3 });
  assert.deepEqual(r.noMira, [{ repo: 'portal', terminacion: '.ts', corridas: 1 }]);
  // con otro archivo que dispara, la corrida cuenta el disparo
  const b2 = buzonNuevo();
  corrida(b2, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('src/Repo.cs', { parche: null }), parte('db/alta.sql')])]) });
  assert.deepEqual(cuenta(medir(regla('base-de-datos'), b2)), { total: 1, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
});

test('T13 RulePreview_NoMira_SinLosQueDispararon @story-9.17 @ac-13', () => {
  // pagos marca por la ruta un .ts que su detector no mira: de ese archivo no dice «no mira»
  const b = buzonNuevo();
  corrida(b, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('src/payment/cobro.ts')])]) });
  const r = medir(regla('pagos'), b);
  assert.equal(r.disparo, 1);
  assert.deepEqual(r.noMira, []);
  // otro archivo con la misma terminación que no disparó se sigue diciendo
  corrida(b, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('src/payment/cobro.ts'), parte('src/lista.ts')])]) });
  assert.deepEqual(medir(regla('pagos'), b).noMira, [{ repo: 'portal', terminacion: '.ts', corridas: 1 }]);
  // y el mismo nombre de archivo en otro repo se juzga aparte
  const b2 = buzonNuevo();
  corrida(b2, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('src/payment/cobro.ts')]), repoMedido('web', [parte('src/lista.ts')])]) });
  assert.deepEqual(medir(regla('pagos'), b2).noMira, [{ repo: 'web', terminacion: '.ts', corridas: 1 }]);
});

// ── la regla única: lo que no se leyó nunca cuenta como «no disparó» ────────────────────────────────────────────────

test('T13 RulePreview_ParteSinLeer_NuncaEsNoDisparo @story-9.17 @ac-13', () => {
  // cada caso va con una corrida medida que no dispara (un README): todas sin medir no dan un número (T14)
  const unaCorrida = (cambio, rule) => {
    const b = buzonNuevo();
    corrida(b, { modo: 'small-change', cambio });
    corrida(b, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('README.md')])]) });
    return cuenta(medir(rule, b));
  };
  const sinMedir = { total: 1, disparo: 0, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 1 };
  const disparo = { total: 2, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 };
  const sql = parte('db/alta.sql');
  // un repo medido sin su historial local de commits (sin reflog)
  const sinReflog = (extra = []) => medido([repoMedido('cobranzas', [], { commits: null, commits_motivo: 'esta copia no tiene historial local de git (reflog)', sin_commitear: extra })]);
  assert.deepEqual(unaCorrida(sinReflog(), regla('base-de-datos')), sinMedir, 'sin reflog');
  assert.deepEqual(unaCorrida(sinReflog([sql]), regla('base-de-datos')), disparo, 'sin reflog pero con lo sin commitear que dispara');
  // un repo sin medir dentro de un cambio medido
  const otroSinMedir = { nombre: 'portal', principal: false, estado: 'no_medido', motivo: 'git falló al leer este repo' };
  assert.deepEqual(unaCorrida(medido([repoMedido('cobranzas', [parte('README.md')]), otroSinMedir]), regla('base-de-datos')), sinMedir, 'un repo sin medir');
  assert.deepEqual(unaCorrida(medido([repoMedido('cobranzas', [sql]), otroSinMedir]), regla('base-de-datos')), disparo);
  // un parche cortado o sin texto por el tope, en un tema que lee renglones
  for (const extra of [{ cortado: 1200 }, { parche: null, sin_parche_por_tope: true }, { parche: null, omitido: 'archivo nuevo de más de 1 MB: no se lee' }]) {
    assert.deepEqual(unaCorrida(medido([repoMedido('cobranzas', [parte('src/Repo.cs', extra)])]), regla('base-de-datos')), sinMedir, JSON.stringify(extra));
  }
  // un binario no tiene renglones: no es «sin leer»
  assert.deepEqual(unaCorrida(medido([repoMedido('cobranzas', [parte('src/logo.cs', { binario: true, parche: null })])]), regla('base-de-datos')).total, 2);
  // un pipeline sin la carpeta del repo: el detector de producción no lo pudo leer; no es disparo
  assert.deepEqual(unaCorrida(medido([repoMedido('cobranzas', [parte('azure-pipelines.yml')])]), regla('produccion')), sinMedir, 'pipeline sin carpeta');
  assert.deepEqual(unaCorrida(medido([repoMedido('cobranzas', [parte('azure-pipelines.yml'), parte('.tycon/production.json')])]), regla('produccion')), disparo);
  // pantalla sin la carpeta: código que no es prueba y no se reconoce como pantalla no se pudo juzgar
  const pantalla = { version: 1, id: 'pantalla', name: 'Pantalla', topic: 'screen', params: {}, modes: 'all', adds: ['live-check'], skippable: false, state: 'applied', source: 'org' };
  assert.deepEqual(unaCorrida(medido([repoMedido('portal', [parte('lib/servicio.ts')])]), pantalla), sinMedir, 'pantalla sin carpeta');
  assert.deepEqual(unaCorrida(medido([repoMedido('portal', [parte('web/Boton.tsx')])]), pantalla), disparo);
  assert.deepEqual(unaCorrida(medido([repoMedido('portal', [parte('README.md'), parte('lib/servicio.test.ts')])]), pantalla).total, 2, 'sin código fuera de las pruebas: medida');
});

test('T13 RulePreview_ElResumenDelSitio @story-9.17 @ac-13', () => {
  // el sitio borra el cambio y deja su resumen: los nombres de los archivos, sin parches; el repo que no es el principal
  // lleva su nombre adelante de la ruta
  const modelo = { estado: 'medido', repos: [{ n: 'cobranzas', p: 1, estado: 'medido', motivo: null, commits_motivo: null }, { n: 'portal', p: 0, estado: 'medido', motivo: null, commits_motivo: null }],
    commits: [], archivos: [
      { f: 'src/Repo.cs', r: 0, partes: [{ c: 0, e: 'M', mas: 1, menos: 0, b: 0, x: 1, cor: 0, tope: 0 }] },
      { f: 'portal/src/deudas/x.cs', r: 1, partes: [{ c: 0, e: 'A', mas: 3, menos: 0, b: 0, x: 1, cor: 0, tope: 0 }] },
    ] };
  const leeme = medido([repoMedido('cobranzas', [parte('README.md')])]);
  const b = buzonNuevo();
  corrida(b, { modo: 'small-change', resumen: modelo });
  corrida(b, { modo: 'small-change', cambio: leeme });
  const carpeta = { version: 1, id: 'deudas', name: 'Deudas', topic: 'folder', params: [{ repo: 'portal', glob: 'src/deudas/**' }],
    modes: 'all', adds: ['reviewers'], skippable: false, state: 'applied', source: 'org' };
  assert.deepEqual(cuenta(medir(carpeta, b)), { total: 2, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
  // sin parches, un tema que lee renglones no se puede medir
  assert.deepEqual(cuenta(medir(regla('base-de-datos'), b)), { total: 1, disparo: 0, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 1 });
  // un repo sin su historial en el resumen
  const b2 = buzonNuevo();
  corrida(b2, { modo: 'small-change', cambio: leeme });
  corrida(b2, { modo: 'small-change', resumen: { ...modelo, repos: [modelo.repos[0], { ...modelo.repos[1], commits_motivo: 'sin reflog' }], archivos: [modelo.archivos[0]] } });
  assert.equal(medir(regla('tamano'), b2).noMedidas, 1);
});

test('T13 RulePreview_ElCambioEnOtraCopia @story-9.17 @ac-13', () => {
  // la misma corrida subida por dos carpetas: la nueva sin el cambio, la vieja con él; el cambio vale igual
  const b = buzonNuevo();
  const inicio = haceDias(1);
  corrida(b, { maquina: 'macbook-vieja', sesion: 's-copias', inicio, modo: 'small-change', archivedAt: haceDias(1), cambio: medido([repoMedido('cobranzas', [parte('db/alta.sql')])]) });
  corrida(b, { maquina: 'macbook-nueva', sesion: 's-copias', inicio, modo: 'small-change', archivedAt: NOW });
  assert.deepEqual(cuenta(medir(regla('base-de-datos'), b)), { total: 1, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
});

test('T12 RulePreview_CarpetaNombradaDeDosFormas @story-9.17 @ac-12', () => {
  // una regla de carpeta puede nombrar el mismo repo de dos formas: cada entrada vale, en cualquier orden
  const conB = medido([repoMedido('portal', [parte('b/x.cs')], { proyecto: 'Proj' })]);
  const carpeta = (params) => ({ version: 1, id: 'dos', name: 'Dos', topic: 'folder', params, modes: 'all', adds: ['reviewers'], skippable: false, state: 'applied', source: 'org' });
  for (const params of [[{ repo: 'portal', glob: 'a/**' }, { repo: 'Proj/portal', glob: 'b/**' }], [{ repo: 'Proj/portal', glob: 'b/**' }, { repo: 'portal', glob: 'a/**' }]]) {
    const b = buzonNuevo();
    corrida(b, { modo: 'small-change', cambio: conB });
    assert.equal(medir(carpeta(params), b).disparo, 1, JSON.stringify(params));
  }
  // dos proyectos con un repo del mismo nombre, y un cambio sin proyecto (el resumen del sitio): las dos entradas valen
  const b2 = buzonNuevo();
  corrida(b2, { modo: 'small-change', cambio: medido([repoMedido('api', [parte('b/x.cs')])]) });
  assert.equal(medir(carpeta([{ repo: 'a/api', glob: 'a/**' }, { repo: 'b/api', glob: 'b/**' }]), b2).disparo, 1);
  // el repo se ubica como en la vista de corridas: sin distinguir mayúsculas y con el proyecto decodificado
  const b3 = buzonNuevo();
  corrida(b3, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('src/deudas/x.cs')], { proyecto: 'Main Project' })]) });
  for (const repo of ['Cobranzas', 'main project/cobranzas', 'Main%20Project/cobranzas', 'MAIN PROJECT/COBRANZAS']) {
    assert.equal(medir(carpeta([{ repo, glob: 'src/deudas/**' }]), b3).disparo, 1, repo);
  }
  assert.equal(medir(carpeta([{ repo: 'Otro/cobranzas', glob: 'src/deudas/**' }]), b3).disparo, 0);
});

test('T13 RulePreview_ElCambioDeGitAntesQueElResumen @story-9.17 @ac-13', () => {
  // la copia más nueva tiene sólo el resumen del sitio y otra copia todavía tiene el cambio con sus parches: vale el cambio
  const b = buzonNuevo();
  const inicio = haceDias(1);
  const modelo = { estado: 'medido', repos: [{ n: 'cobranzas', p: 1, estado: 'medido', motivo: null, commits_motivo: null }], commits: [],
    archivos: [{ f: 'src/Repo.cs', r: 0, partes: [{ c: 0, e: 'M', mas: 1, menos: 0, b: 0, x: 1, cor: 0, tope: 0 }] }] };
  const conConsulta = medido([repoMedido('cobranzas', [parte('src/Repo.cs', { parche: parcheDe('src/Repo.cs', ['SELECT a FROM t']) })])]);
  corrida(b, { maquina: 'macbook-vieja', sesion: 's-resumen', inicio, modo: 'small-change', archivedAt: haceDias(1), cambio: conConsulta });
  corrida(b, { maquina: 'macbook-nueva', sesion: 's-resumen', inicio, modo: 'small-change', archivedAt: NOW, resumen: modelo });
  assert.deepEqual(cuenta(medir(regla('base-de-datos'), b)), { total: 1, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
  // una carpeta de máquina que es un enlace: el lector de corridas la sigue, y la búsqueda de copias también
  const b2 = buzonNuevo();
  const afuera = tmp('rule-preview-enlace-');
  corrida(afuera, { maquina: 'copia-real', sesion: 's-enlace', inicio, modo: 'small-change', archivedAt: haceDias(1), cambio: medido([repoMedido('cobranzas', [parte('db/001.sql')])]) });
  fs.symlinkSync(path.join(afuera, 'copia-real'), path.join(b2, 'macbook-de-bea'));
  corrida(b2, { maquina: 'macbook-de-ana', sesion: 's-enlace', inicio, modo: 'small-change', archivedAt: NOW });
  assert.deepEqual(cuenta(medir(regla('base-de-datos'), b2)), { total: 1, disparo: 1, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 0 });
});

test('T13 RulePreview_LoQueNoEsUnaMedicion @story-9.17 @ac-13', () => {
  const pantalla = { version: 1, id: 'pantalla', name: 'Pantalla', topic: 'screen', params: {}, modes: 'all', adds: ['live-check'], skippable: false, state: 'applied', source: 'org' };
  const readme = () => medido([repoMedido('cobranzas', [parte('README.md')])]);
  // pantalla sin la carpeta del repo: estilos y páginas de una carpeta de pantalla declarada tampoco se pudieron juzgar
  const b1 = buzonNuevo();
  corrida(b1, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('mifront/estilos.css'), parte('mifront/index.html')])]) });
  corrida(b1, { modo: 'small-change', cambio: readme() });
  assert.deepEqual(cuenta(medir(pantalla, b1)), { total: 1, disparo: 0, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 1 });
  // lo que el detector toma por pantalla con la carpeta declarada no se juzga sin ella: un .mdx, un .rst, un .adoc, un
  // .markdown y un .md de src/content/; lo que no es pantalla con ninguna carpeta (un guion, un .md suelto) sí se juzga
  const b1b = buzonNuevo();
  for (const f of ['mifront/pagina.mdx', 'mifront/src/content/post.md', 'mifront/doc.rst', 'mifront/doc.adoc', 'mifront/x.markdown']) {
    corrida(b1b, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte(f)])]) });
  }
  corrida(b1b, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('mifront/guia.md')])]) });
  corrida(b1b, { modo: 'small-change', cambio: medido([repoMedido('portal', [parte('scripts/lib/x.js')])]) });
  assert.deepEqual(cuenta(medir(pantalla, b1b)), { total: 2, disparo: 0, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noMedidas: 5 });
  // una regla rota o a medio escribir no se mide: un cero no sería una medición
  const b2 = buzonNuevo();
  for (let i = 0; i < 3; i++) corrida(b2, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', Array.from({ length: 9 }, (_, j) => parte(`src/a${j}.cs`)))]) });
  const base = { version: 1, id: 'x', name: 'X', modes: 'all', adds: ['reviewers'], skippable: false, state: 'applied', source: 'org' };
  const rotas = [
    { ...base, topic: 'size', params: { maxFiles: 0 } },
    { ...base, topic: 'size' },
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: '' }] },
    { ...base, topic: 'folder', params: [{ glob: 'src/**' }] },
    { ...base, topic: 'folder', params: {} },
    // un borrador al que todavía no se le eligió ningún control
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: [] },
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: undefined },
    // un control que no existe (o mal escrito) no está prendido en ningún modo: no cuenta como sumado
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: ['nada'] },
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: ['reviewers', 'reviewer'] },
    // un lugar sin valor, que no llega por JSON pero sí si la lista se arma en código
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: [undefined] },
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: ['reviewers', undefined] },
    { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }], adds: new Array(1) },
  ];
  for (const rule of rotas) {
    const r = medir(rule, b2);
    assert.equal(r.medido, false, JSON.stringify(rule.params));
    assert.match(r.motivo, /^la regla está incompleta o rota/);
  }
  assert.equal(medir({ ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/**' }] }, b2).disparo, 3);
  // una regla que sólo suma la aprobación del plan, en un modo sin plan: no aplica (no es «ya lo tenían»)
  const b3 = buzonNuevo();
  corrida(b3, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('src/deudas/x.cs')])]) });
  const soloPlan = { ...base, topic: 'folder', params: [{ repo: 'cobranzas', glob: 'src/deudas/**' }], adds: ['human-plan'] };
  const r3 = medir(soloPlan, b3);
  assert.deepEqual([r3.total, r3.disparo, r3.yaLosTenia, r3.noAplica], [1, 0, 0, 1]);
  assert.match(RP().texto(soloPlan, r3), /1 no aplican: el modo no tiene el plan que la regla haría aprobar/);
  // volcados que no se pueden leer y carpetas de máquina que no se pueden abrir: se dicen, no desaparecen
  const b4 = buzonNuevo();
  corrida(b4, { modo: 'small-change', cambio: readme() });
  fs.mkdirSync(path.join(b4, 'macbook-de-ana'), { recursive: true });
  fs.writeFileSync(path.join(b4, 'macbook-de-ana', 'cortado.json'), '{"archivedAt": "2026-12-');
  fs.symlinkSync(path.join(b4, 'no-existe'), path.join(b4, 'macbook-rota'));
  const r4 = medir(regla('base-de-datos'), b4);
  assert.deepEqual(r4.sinLeer, { volcados: 1, carpetas: 1 });
  assert.match(RP().texto(regla('base-de-datos'), r4), /1 volcado\(s\) y 1 carpeta\(s\) de máquina no se pudieron leer/);
  // con todo el buzón ilegible no se afirma que no hubo corridas: se dice lo que no se pudo leer
  const b5 = buzonNuevo();
  fs.mkdirSync(path.join(b5, 'macbook-de-ana'), { recursive: true });
  fs.writeFileSync(path.join(b5, 'macbook-de-ana', 'cortado1.json'), '{"archivedAt": "2026-12-');
  fs.writeFileSync(path.join(b5, 'macbook-de-ana', 'cortado2.json'), '{"archivedAt": "2026-11-');
  fs.symlinkSync(path.join(b5, 'no-existe'), path.join(b5, 'macbook-rota'));
  const r5 = medir(regla('base-de-datos'), b5);
  assert.equal(r5.medido, false);
  assert.deepEqual(r5.sinLeer, { volcados: 2, carpetas: 1 });
  assert.match(r5.motivo, /2 volcado\(s\) y 1 carpeta\(s\) de máquina no se pudieron leer/);
  // los mismos números en la salida de «ninguna se pudo medir»
  const b6 = buzonNuevo();
  corrida(b6, { modo: 'small-change' });
  fs.mkdirSync(path.join(b6, 'macbook-de-ana'), { recursive: true });
  fs.writeFileSync(path.join(b6, 'macbook-de-ana', 'cortado.json'), '{"archivedAt": "2026-12-');
  const r6 = medir(regla('base-de-datos'), b6);
  assert.equal(r6.medido, false);
  assert.match(r6.motivo, /ninguna de las ejecuciones/);
  assert.match(r6.motivo, /1 volcado\(s\) y 0 carpeta\(s\) de máquina no se pudieron leer/);
  // un sinLeer armado a mano pasa por la misma cuenta de enteros
  const r7 = RP().preview({ rule: regla('base-de-datos'), runs: { medido: true, runs: [], sinLeer: { volcados: 'dos', carpetas: -1 } }, modes: MODOS, now: NOW, packsDir: conPaquete() });
  assert.equal(r7.medido, false);
  assert.equal(r7.sinLeer, undefined);
  assert.doesNotMatch(r7.motivo, /dos|-1/);
});

test('T13 RulePreview_PantallaLaMismaCuentaQueElDetector @story-9.17 @ac-13', () => {
  // lo que la vista previa no juzga sin la carpeta (`couldBeScreen`) es exactamente lo que el detector de pantalla toma
  // con alguna carpeta declarada: si el detector suma una exclusión, esta prueba lo avisa
  const UI = require(path.join(LIB, 'ui-signal.js'));
  const conCarpetas = (fe) => {
    const d = tmp('rule-preview-fe-');
    fs.mkdirSync(path.join(d, '.tycon'));
    fs.writeFileSync(path.join(d, '.tycon', 'advisors.yaml'), `evidence:\n  fe_paths:\n${fe.map((x) => `    - ${x}`).join('\n')}\n`);
    return d;
  };
  const repos = [conCarpetas(['portal']), conCarpetas(['mifront', 'src', 'docs', 'scripts', 'public', 'app', 'pipelines'])];
  const dirs = ['', 'mifront/', 'src/', 'src/app/', 'src/content/', 'scripts/', 'src/components/scripts/', '.github/workflows/', '.advisors/x/', 'docs/'];
  const archivos = ['x.css', 'x.html', 'x.ts', 'x.json', 'x.md', 'x.mdx', 'x.txt', 'x.rst', 'x.adoc', 'x.markdown', 'x.png', 'x.yml', 'x.py',
    'x.sh', 'x.d.ts', 'tsconfig.json', 'vite.config.ts', 'package.json', 'x.tsx', 'x.vue', 'x.cs', 'Guia de uso.md'];
  const distintas = [];
  // las carpetas de prueba no son repos de git: el lector de la configuración lee la carpeta sin preguntarle a git por
  // cada ruta (cientos de git tardan más de un minuto con la máquina cargada); el yaml que lee es el mismo
  const CS = require(path.join(LIB, 'config-source.js'));
  const leerAmbas = CS.leerAmbas;
  CS.leerAmbas = (raiz) => ({ carpeta: CS.leerCarpeta(raiz), commiteado: null, hayHistoria: false, difieren: false });
  try {
    for (const d of dirs) {
      for (const a of archivos) {
        const rel = d + a;
        if (require(path.join(LIB, 'topics.js')).esDePrueba(rel)) continue;
        const conAlguna = repos.some((r) => UI.fileTouchesUi(rel, r, 'ui', 'portal'));
        if (UI.couldBeScreen(rel) !== conAlguna) distintas.push(`${rel}: puede=${UI.couldBeScreen(rel)} detector=${conAlguna}`);
      }
    }
  } finally {
    CS.leerAmbas = leerAmbas;
  }
  assert.deepEqual(distintas, []);
  assert.ok(UI.couldBeScreen('mifront/x.mdx') && !UI.couldBeScreen('scripts/x.sh'), 'la tabla tiene de los dos lados');
});

test('T13 RulePreview_RenglonesDeUnParcheDeGit @story-9.17 @ac-10', () => {
  // un parche como lo guarda run-change.js: con a/ y b/ y tres renglones de contexto
  const repo = tmp('rule-preview-git-');
  const git = (...a) => {
    // sin las variables de un gancho que lo lance: si no, el commit caería en el repo de quien corre la prueba
    const r = spawnSync('git', ['-C', repo, '-c', 'user.name=p', '-c', 'user.email=p@example.com', ...a], { encoding: 'utf8', env: sinGitDelPadre() });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout;
  };
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.cs'), ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'].join('\n') + '\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(repo, 'a.cs'), ['uno', 'dos', 'tres', 'cuatro', 'CINCO', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once'].join('\n') + '\n');
  git('commit', '-q', '-am', 'cambio');
  const parche = git('show', '--format=', '--no-color', 'HEAD', '--', 'a.cs');
  assert.match(parche, /^diff --git a\/a\.cs b\/a\.cs/);
  assert.deepEqual(RP().renglonesDelParche(parche), [
    { line: 5, borrada: true, texto: 'cinco' },
    { line: 5, borrada: false, texto: 'CINCO' },
    { line: 11, borrada: false, texto: 'once' },
  ]);
  // el encabezado no se lee como renglones, aunque empiece con «---» o «+++»
  assert.deepEqual(RP().renglonesDelParche('--- a/x\n+++ b/x\n@@ -1,1 +1,1 @@\n---old\n+++new\n'), [
    { line: 1, borrada: true, texto: '--old' }, { line: 1, borrada: false, texto: '++new' }]);
});

// ── T14-T15: sin datos y la línea de comandos ──────────────────────────────────────────────────────────────────────

test('T14 RulePreview_SinDatos_NoMedido @story-9.17 @ac-14', () => {
  const sinBuzon = medir(regla('base-de-datos'), path.join(tmp('rule-preview-nada-'), 'no-existe'));
  assert.equal(sinBuzon.medido, false);
  assert.match(sinBuzon.motivo, /no se pudo leer/);
  assert.deepEqual(Object.keys(sinBuzon).sort(), ['medido', 'motivo'], 'ningún número');
  const viejo = buzonNuevo();
  corrida(viejo, { inicio: haceDias(45), modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('db/alta.sql')])]) });
  const r = medir(regla('base-de-datos'), viejo);
  assert.deepEqual(Object.keys(r).sort(), ['medido', 'motivo']);
  assert.match(r.motivo, /ninguna ejecución en los últimos 30 días/);
  // todas sin medir: tampoco un cero
  const sinCambio = buzonNuevo();
  corrida(sinCambio, { modo: 'small-change' });
  const s = medir(regla('base-de-datos'), sinCambio);
  assert.deepEqual([s.medido, Object.keys(s).sort()], [false, ['medido', 'motivo']]);
  assert.match(s.motivo, /ninguna de las ejecuciones de los últimos 30 días se pudo medir/);
  // un tema que marca la historia no se mide
  const declarada = medir(regla('declarada'), viejo);
  assert.equal(declarada.medido, false);
  assert.match(declarada.motivo, /lo marca la historia/);
  // corridas que vienen sin medir (el sitio sin buzón, sin conversaciones o sin disco) pasan su motivo
  assert.deepEqual(RP().preview({ rule: regla('base-de-datos'), runs: { medido: false, motivo: 'el sitio no baja las conversaciones' }, modes: MODOS, now: NOW }),
    { medido: false, motivo: 'el sitio no baja las conversaciones' });
});

test('T15 RulePreview_Cli_Salidas @story-9.17 @ac-15', () => {
  const b = buzonNuevo();
  corrida(b, { modo: 'small-change', cambio: medido([repoMedido('cobranzas', [parte('db/alta.sql')])]) });
  const archivo = path.join(tmp('rule-preview-regla-'), 'regla.json');
  fs.writeFileSync(archivo, JSON.stringify(regla('base-de-datos')));
  const env = { ...process.env, TYCON_PACKS_DIR: paquetes({}), TYCON_PACKS_DEFAULT: 'all' };
  const correr = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env });
  const ok = correr('--mailbox', b, '--rule', archivo, '--now', NOW, '--json');
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual([JSON.parse(ok.stdout).total, JSON.parse(ok.stdout).disparo], [1, 1]);
  const texto = correr('--mailbox', b, '--rule', archivo, '--now', NOW);
  assert.equal(texto.status, 0, texto.stderr);
  assert.match(texto.stdout, /1 de 1 ejecuciones/);
  const vacio = correr('--mailbox', buzonNuevo(), '--rule', archivo, '--now', NOW);
  assert.equal(vacio.status, 3, vacio.stderr);
  assert.match(vacio.stdout + vacio.stderr, /no medido/);
  for (const malos of [['--mailbox', b], ['--mailbox', b, '--rule', archivo, '--now', 'ayer'], ['--rule', archivo], ['--mailbox', b, '--rule', archivo, '--unknown']]) {
    assert.equal(correr(...malos).status, 2, malos.join(' '));
  }
  // una regla que no es JSON, o no es una regla: uso equivocado
  const rota = path.join(path.dirname(archivo), 'rota.json');
  fs.writeFileSync(rota, '{ no es json');
  assert.equal(correr('--mailbox', b, '--rule', rota).status, 2);
  // un perfil cuyos modos no se pueden leer: no se mide contra los de fábrica como si fueran los de la organización
  const perfilRoto = tmp('rule-preview-perfil-roto-');
  fs.writeFileSync(path.join(perfilRoto, 'team-repos.json'), '{ "version": 1, "work_modes": ');
  const sinModos = correr('--mailbox', b, '--rule', archivo, '--now', NOW, '--tree', perfilRoto, '--json');
  assert.equal(sinModos.status, 3, sinModos.stderr);
  assert.equal(JSON.parse(sinModos.stdout).medido, false);
  assert.match(JSON.parse(sinModos.stdout).motivo, /^no se pudieron leer los modos de la organización: /);
});
