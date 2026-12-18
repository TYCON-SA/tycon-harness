'use strict';
/**
 * escape-expiry.test.js — los escapes del arnés vencen (scripts/ci/check-escape-expiry.js).
 *
 * Con listas de juguete y la fecha inyectada: un escape sin fecha o sin ficha es rojo; a 14 días o menos avisa; desde
 * su día es rojo; cerrar su ficha con el escape puesto es rojo, también para un hueco de Windows. Las variables que no
 * apagan nada y las que traen su fecha de corte no llevan fecha. Las listas de verdad del repo tienen su forma. Y el
 * guion entero sobre un repo de juguete: lee el rango y sale 1 con un rojo, 0 sin rojos y 2 si no puede leer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'check-escape-expiry.js');
const X = require(SCRIPT);

const turnsOff = (nombre, extra = {}) => ({ nombre, apagan: ['0'], lectores: [], lectura: 'entorno', proceso: 'hook', clase: 'kill-switch', firma: false, noche: false, en_configuracion: null, nota: 'apaga algo', ...extra });
const DAY = '2027-01-10';

// T1 EscapeExpiry_SinFechaOSinFicha_Rojo
test('T1 EscapeExpiry_SinFechaOSinFicha_Rojo', () => {
  const v = X.review({
    switches: [
      turnsOff('TYCON_A'),
      turnsOff('TYCON_B', { until: '2027-13-01', task: 'T-1' }),
      turnsOff('TYCON_C', { until: '2027-03-31', task: 'ficha' }),
      turnsOff('TYCON_OK', { until: '2027-03-31', task: 'T-2' }),
      turnsOff('TYCON_ZERO', { until: '2027-03-31', task: 'T-012' }),
      turnsOff('TYCON_BAD_CUTOFF', { until: '2027-03-31', task: 'T-3', enforce_from: '' }),
      turnsOff('TYCON_NO_CUTOFF', { enforce_from: 'pronto' }),
    ],
    excluded: { 'scripts/tests/x.test.js': { why: 'motivo' } },
  }, { today: DAY });
  assert.deepEqual(v.red, [
    'variable TYCON_A: no trae su fecha de vencimiento (`until`, AAAA-MM-DD) y no trae su ficha (`task`, T-n)',
    'variable TYCON_B: no trae su fecha de vencimiento (`until`, AAAA-MM-DD)',
    'variable TYCON_C: no trae su ficha (`task`, T-n)',
    'variable TYCON_ZERO: no trae su ficha (`task`, T-n)',
    'variable TYCON_NO_CUTOFF: no trae su fecha de vencimiento (`until`, AAAA-MM-DD) y no trae su ficha (`task`, T-n)',
    'suite excluida scripts/tests/x.test.js: no trae su fecha de vencimiento (`until`, AAAA-MM-DD) y no trae su ficha (`task`, T-n)',
  ]);
  assert.equal(v.dated, 8);
});

// T2 EscapeExpiry_SinEscape_NoPideFecha
test('T2 EscapeExpiry_SinEscape_NoPideFecha', () => {
  const v = X.review({
    switches: [
      turnsOff('TYCON_CONFIG', { clase: 'configuracion' }),
      turnsOff('TYCON_DATED', { clase: 'debilita-evidencia', enforce_from: '2026-12-01' }),
    ],
  }, { today: DAY });
  assert.deepEqual(v, { red: [], warnings: [], dated: 0 });
});

// T3 EscapeExpiry_PorVencer_AvisaYVencido_Rojo
test('T3 EscapeExpiry_PorVencer_AvisaYVencido_Rojo', () => {
  const lists = {
    switches: [
      turnsOff('TYCON_FAR', { until: '2027-01-25', task: 'T-3' }),
      turnsOff('TYCON_NEAR', { until: '2027-01-24', task: 'T-4' }),
      turnsOff('TYCON_TOMORROW', { until: '2027-01-11', task: 'T-5' }),
      turnsOff('TYCON_TODAY', { until: DAY, task: 'T-6' }),
    ],
    excluded: { 'scripts/tests/vieja.test.js': { why: 'motivo', until: '2026-12-01', task: 'T-7' } },
  };
  const v = X.review(lists, { today: DAY });
  assert.deepEqual(v.warnings, [
    'variable TYCON_NEAR: vence el 2027-01-24, en 14 día(s) (ficha T-4): sacalo, o renovalo con otra fecha',
    'variable TYCON_TOMORROW: vence el 2027-01-11, en 1 día(s) (ficha T-5): sacalo, o renovalo con otra fecha',
  ]);
  assert.deepEqual(v.red, [
    'variable TYCON_TODAY: venció el 2027-01-10 (ficha T-6): sacalo, o renovalo con otra fecha',
    'suite excluida scripts/tests/vieja.test.js: venció el 2026-12-01 (ficha T-7): sacalo, o renovalo con otra fecha',
  ]);
});

// T4 EscapeExpiry_CerrarLaFichaConElEscapePuesto_Rojo
test('T4 EscapeExpiry_CerrarLaFichaConElEscapePuesto_Rojo', () => {
  const lists = {
    switches: [turnsOff('TYCON_A', { until: '2027-03-31', task: 'T-10' })],
    excluded: { 'scripts/tests/x.test.js': { why: 'motivo', until: '2027-03-31', task: 'T-11' } },
    gaps: [{ id: 'g1', closes: 'T-12' }, { id: 'g2', closes: 'W4' }, { id: 'g3', closes: 'W1', task: 'T-13' }],
  };
  assert.deepEqual(X.review(lists, { today: DAY, closes: ['T-99'] }).red, []);
  assert.deepEqual(X.review(lists, { today: DAY, closes: ['T-10', 'T-11', 'T-12', 'T-13'] }).red, [
    'variable TYCON_A: el pedido cierra su ficha T-10 y el escape sigue en la lista: sacalo en el mismo pedido, o no cierres la ficha',
    'suite excluida scripts/tests/x.test.js: el pedido cierra su ficha T-11 y el escape sigue en la lista: sacalo en el mismo pedido, o no cierres la ficha',
    'hueco de Windows g1: el pedido cierra su ficha T-12 y el hueco sigue en la lista: sacalo en el mismo pedido, o no cierres la ficha',
    'hueco de Windows g3: el pedido cierra su ficha T-13 y el hueco sigue en la lista: sacalo en el mismo pedido, o no cierres la ficha',
  ]);
});

// T5 EscapeExpiry_ListasDelRepo_ConSuForma
// 🔴 Falla con: una variable que apaga un control o una suite excluida sin `until` o sin `task`.
test('T5 EscapeExpiry_ListasDelRepo_ConSuForma', () => {
  const read = X.readLists(ROOT);
  assert.ok(read.ok, read.error);
  const v = X.review(read.lists, { today: '2026-12-17' });
  assert.deepEqual(v.red, []);
  assert.ok(v.dated >= 74, `escapes con fecha: ${v.dated}`);
});

// T6 EscapeExpiry_ElGuion_LeeElRangoYSale1Con0o2
test('T6 EscapeExpiry_ElGuion_LeeElRangoYSale1Con0o2', () => {
  const casa = casaDePrueba('escape-expiry');
  try {
    const repo = path.join(casa.dir, 'repo');
    fs.mkdirSync(path.join(repo, 'scripts', 'lib'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'scripts', 'lib', 'env-switches.json'), JSON.stringify({ entradas: [turnsOff('TYCON_A', { until: '2099-01-01', task: 'T-20' })] }));
    fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'suites-unlisted.json'), JSON.stringify({ suites: {} }));
    const gaps = path.join(repo, 'scripts', 'tests', 'windows', 'known-gaps.json');
    fs.mkdirSync(path.dirname(gaps), { recursive: true });
    fs.writeFileSync(gaps, JSON.stringify({ gaps: [{ id: 'g1', closes: 'T-21' }] }));
    const env = { ...casa.env, GIT_AUTHOR_DATE: '2026-12-17T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-17T12:00:00Z' };
    const git = (...a) => {
      const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, ...a], { encoding: 'utf8', env, windowsHide: true });
      assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
      return r.stdout.trim();
    };
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('commit', '-q', '--allow-empty', '-m', 'arreglo\n\nCierra: T-20');
    const arreglo = git('rev-parse', 'HEAD');
    // una mezcla del pedido que declara otra ficha: también cuenta
    git('checkout', '-q', '-b', 'lado', base);
    git('commit', '-q', '--allow-empty', '-m', 'del costado');
    git('checkout', '-q', '-');
    git('merge', '-q', '--no-ff', 'lado', '-m', 'mezcla\n\nCierra: T-21');
    const run = (...a) => spawnSync(process.execPath, [SCRIPT, '--root', repo, ...a], { encoding: 'utf8', env, windowsHide: true });

    const sinRango = run();
    assert.equal(sinRango.status, 0, sinRango.stdout + sinRango.stderr);
    assert.match(sinRango.stdout, /escape-expiry: 1 escapes con fecha; 0 por vencer; 0 en rojo/);

    // el aviso con el prefijo que public-ci sube al pedido, y el paso sigue en 0
    const porVencer = run('--today', '2098-12-25');
    assert.equal(porVencer.status, 0, porVencer.stdout + porVencer.stderr);
    assert.match(porVencer.stdout, /^⚠️ escape-expiry: variable TYCON_A: vence el 2099-01-01, en 7 día\(s\)/m);
    const vencido = run('--today', '2099-01-01');
    assert.equal(vencido.status, 1, vencido.stdout + vencido.stderr);
    assert.match(vencido.stdout, /^❌ escape-expiry: variable TYCON_A: venció el 2099-01-01/m);

    const raro = run('--sideways');
    assert.equal(raro.status, 2, 'un argumento que no entiende no es verde');
    const malDia = run('--today', 'mañana');
    assert.equal(malDia.status, 2, 'un día que no es fecha no es verde');

    const conRango = run('--range', `${base}...${arreglo}`);
    assert.equal(conRango.status, 1, conRango.stdout + conRango.stderr);
    assert.match(conRango.stdout, /❌ escape-expiry: variable TYCON_A: el pedido cierra su ficha T-20/);

    const conMezcla = run('--range', `${arreglo}...HEAD`);
    assert.equal(conMezcla.status, 1, conMezcla.stdout + conMezcla.stderr);
    assert.match(conMezcla.stdout, /❌ escape-expiry: hueco de Windows g1: el pedido cierra su ficha T-21/);

    const malEscrito = run('--range', base);
    assert.equal(malEscrito.status, 2, malEscrito.stdout + malEscrito.stderr);
    assert.match(malEscrito.stdout, /no pude correr: --range pide <base>\.\.\.<punta>/);

    const sinCommit = run('--range', `${'0'.repeat(40)}...HEAD`);
    assert.equal(sinCommit.status, 2, sinCommit.stdout + sinCommit.stderr);
    assert.match(sinCommit.stdout, /no pude correr: git log no listó el rango/);

    fs.writeFileSync(gaps, '{');
    const huecosRotos = run();
    assert.equal(huecosRotos.status, 2, huecosRotos.stdout + huecosRotos.stderr);
    assert.match(huecosRotos.stdout, /no pude leer scripts\/tests\/windows\/known-gaps\.json/);
    fs.rmSync(gaps);
    const sinHuecos = run();
    assert.equal(sinHuecos.status, 2, 'sin la lista de huecos no mira: no es verde');
    fs.writeFileSync(gaps, '{}');
    const huecosSinClave = run();
    assert.equal(huecosSinClave.status, 2, 'una lista de huecos sin «gaps» no se lee como vacía');
    assert.match(huecosSinClave.stdout, /no pude leer scripts\/tests\/windows\/known-gaps\.json: no trae «gaps»/);
    fs.writeFileSync(gaps, JSON.stringify({ gaps: [] }));

    const switches = path.join(repo, 'scripts', 'lib', 'env-switches.json');
    fs.writeFileSync(switches, '{');
    const variablesRotas = run();
    assert.equal(variablesRotas.status, 2, variablesRotas.stdout + variablesRotas.stderr);
    assert.match(variablesRotas.stdout, /no pude correr: no pude leer scripts\/lib\/env-switches\.json/);
    fs.writeFileSync(switches, JSON.stringify({ entradas: [turnsOff('TYCON_A', { until: '2099-01-01', task: 'T-20' })] }));

    fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'suites-unlisted.json'), '{}');
    const excluidasSinClave = run();
    assert.equal(excluidasSinClave.status, 2, 'una lista de excluidas sin «suites» no se lee como vacía');
    assert.match(excluidasSinClave.stdout, /no pude leer scripts\/tests\/suites-unlisted\.json: no trae «suites»/);
    fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'suites-unlisted.json'), '{');
    const roto = run();
    assert.equal(roto.status, 2, roto.stdout + roto.stderr);
    assert.match(roto.stdout, /no pude correr: no pude leer scripts\/tests\/suites-unlisted\.json/);
  } finally {
    casa.limpiar();
  }
});
