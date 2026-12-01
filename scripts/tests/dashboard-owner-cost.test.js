'use strict';
/**
 * dashboard-owner-cost.test.js — la ficha del tablero «Firmas del dueño en los pedidos que entraron a main», armada con
 * scripts/metrics/owner-cost.js sobre los registros de esta máquina.
 *
 * Cada prueba arma su propia casa y su propio repo; ninguna lee la casa de quien corre las pruebas.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const D = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'dashboard.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const SES = 'aaaaaaaa-1111-4111-8111-111111111111';
const jsonl = (filas) => filas.map((f) => JSON.stringify(f)).join('\n') + '\n';

/** Una medición con la forma de owner-cost.js `medir`. */
function medicion({ pedidos, totales = {}, sinPedido = { firmas_del_dueno: 0, clicks_del_dueno: 0, mensajes_del_dueno: 0, motivos: {} }, sinMedir = [], registros = {} }) {
  return {
    desde: '2026-11-01', hasta: '2026-11-30', pedidos, sin_pedido: sinPedido, repos_sin_medir: sinMedir,
    registros: { firmas: { estado: 'ok', malas: 0 }, clicks: { estado: 'ok', malas: 0 }, gates: { estado: 'ok', malas: 0 }, ...registros },
    totales: { pedidos: pedidos.length, pedidos_con_rastro: pedidos.filter((p) => p.con_rastro).length, firmas_del_dueno: 0, clicks_del_dueno: 0, minutos_de_espera: 0, esperas_medidas: 0, esperas_sin_medir: 0, revertidos: 0, ...totales },
  };
}
const pedido = (extra) => ({ con_rastro: true, firmas_del_dueno: 0, constancias_del_dueno: 0, clicks_del_dueno: 0, revertido: false, ...extra });

// 🔴 Falla con: la ficha sin su denominador, las constancias fuera de la cuenta, o el detalle sin clicks, espera ni
//    reversiones.
test('CostoDelDueno_FichaConDenominadorYDetalle', () => {
  const m = medicion({
    pedidos: [pedido({ firmas_del_dueno: 2, constancias_del_dueno: 1 }), pedido({ firmas_del_dueno: 1, revertido: true }), pedido({ con_rastro: false, constancias_del_dueno: 4, firmas_del_dueno: null })],
    totales: { clicks_del_dueno: 5, minutos_de_espera: 12.5, esperas_medidas: 4, esperas_sin_medir: 2, revertidos: 1 },
    sinPedido: { firmas_del_dueno: 3, clicks_del_dueno: 7, mensajes_del_dueno: 0, motivos: {} },
  });
  const f = D.fichaCostoDelDueno(m);
  assert.strictEqual(f.estado, 'medido');
  assert.strictEqual(f.valor, 4);
  assert.strictEqual(f.medidos, 2);
  assert.strictEqual(f.total, 3);
  assert.strictEqual(f.den_etiqueta, D.DENOMINADORES.pedidosAMain);
  assert.match(f.detalle, /3 firmas y 1 constancia/);
  assert.match(f.detalle, /5 clicks/);
  assert.match(f.detalle, /12,5 minutos de espera \(4 medidas, 2 sin medir\)/);
  assert.match(f.detalle, /1 de 3 revertido/);
  assert.match(f.detalle, /sin pedido: 3 firmas del dueño y 7 clicks/);
});

// 🔴 Falla con: una máquina que no trabajó ningún pedido, o sin registro de firmas, publicada como 0 firmas.
test('CostoDelDueno_SinRastroOSinRegistro_NoMedido', () => {
  const sinRastro = D.fichaCostoDelDueno(medicion({ pedidos: [pedido({ con_rastro: false, firmas_del_dueno: null })] }));
  assert.strictEqual(sinRastro.estado, 'no_medido');
  assert.match(sinRastro.motivo, /ninguno de los 1 pedidos/);
  const sinRegistro = D.fichaCostoDelDueno(medicion({ pedidos: [pedido({ firmas_del_dueno: null })], totales: { firmas_del_dueno: null } }));
  assert.strictEqual(sinRegistro.estado, 'no_medido');
  assert.match(sinRegistro.motivo, /registro de firmas/);
  const vacio = D.fichaCostoDelDueno(medicion({ pedidos: [] }));
  assert.strictEqual(vacio.estado, 'no_medido');
  assert.strictEqual(D.fichaCostoDelDueno(null).estado, 'no_medido');
});

// 🔴 Falla con: la ficha que no lee los repos de esta máquina, o que mide fuera de los últimos 30 días.
test('CostoDelDueno_MideLosUltimos30DiasDeLaMaquina', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-owner-cost-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const repo = path.join(casa, 'acme-app');
  fs.mkdirSync(repo, { recursive: true });
  const env = { ...process.env, HOME: casa, GIT_AUTHOR_NAME: 'Dev A', GIT_AUTHOR_EMAIL: 'dev-a@example.com', GIT_COMMITTER_NAME: 'Dev A', GIT_COMMITTER_EMAIL: 'dev-a@example.com', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (args, cuando) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...args], { encoding: 'utf8', env: { ...env, GIT_AUTHOR_DATE: cuando, GIT_COMMITTER_DATE: cuando } });
  git(['init', '-q', '-b', 'main'], '2026-10-01T09:00:00Z');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(['add', '.'], '2026-10-01T09:00:00Z');
  git(['commit', '-q', '-m', 'inicio'], '2026-10-01T09:00:00Z');
  for (const [rama, n, cuando] of [['wt/viejo', 1, '2026-10-05T10:00:00Z'], ['wt/nuevo', 2, '2026-11-20T10:00:00Z']]) {
    git(['checkout', '-q', '-b', rama, 'main'], cuando);
    fs.writeFileSync(path.join(repo, `${n}.txt`), rama);
    git(['add', '.'], cuando);
    git(['commit', '-q', '-m', rama], cuando);
    git(['checkout', '-q', 'main'], cuando);
    git(['merge', '-q', '--no-ff', rama, '-m', `Merge pull request #${n} from acme-org/${rama}`], cuando);
  }
  const estado = stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'gates.log'), jsonl([{ ts: '2026-11-20T08:00:00Z', sessionId: SES, repoPath: `${repo}--wt-nuevo`, name: 'story-gate', status: 'ok' }]));
  fs.writeFileSync(path.join(estado, 'signatures.jsonl'), jsonl([{ ts: '2026-11-20T09:00:00Z', signature: 'plan-approval', via: 'terminal', delegated: false, target: SES, signer: 'dev-a' }]));
  const f = D.costoDelDueno({ repos: [repo], home: casa, hoy: '2026-11-30', dueno: 'dev-a' });
  assert.strictEqual(f.estado, 'medido');
  assert.strictEqual(f.valor, 1);
  assert.strictEqual(f.total, 1);
});

// 🔴 Falla con: repos que no se pudieron leer contados como «ningún pedido entró a main».
test('CostoDelDueno_NingunRepoLeido_NoMedidoConElMotivo', () => {
  const f = D.fichaCostoDelDueno(medicion({ pedidos: [], sinMedir: [{ repo: 'acme-app', motivo: 'no encontré origin/main ni main' }] }));
  assert.strictEqual(f.estado, 'no_medido');
  assert.match(f.motivo, /no se pudo leer ningún repo/);
  assert.match(f.motivo, /acme-app \(no encontré origin\/main ni main\)/);
  assert.doesNotMatch(f.motivo, /ningún pedido entró/);
});

// 🔴 Falla con: un repo de varios que no se leyó, y la ficha que sale «medido» entera con el denominador corto.
test('CostoDelDueno_UnRepoSinLeer_MedidoEnParteYLoNombra', () => {
  const f = D.fichaCostoDelDueno(medicion({ pedidos: [pedido({ firmas_del_dueno: 1 })], sinMedir: [{ repo: 'acme-web', motivo: 'git falló (sin permiso)' }] }));
  assert.strictEqual(f.estado, 'medido');
  assert.strictEqual(f.en_parte, true);
  assert.match(f.detalle, /^medido en parte: falta acme-web \(git falló \(sin permiso\)\)/);
});

// 🔴 Falla con: sin el registro de clicks, «0 clicks» en lo que no tiene pedido.
test('CostoDelDueno_SinRegistroDeClicks_NoDiceCeroClicks', () => {
  const f = D.fichaCostoDelDueno(medicion({
    pedidos: [pedido({ firmas_del_dueno: 2, clicks_del_dueno: null })],
    totales: { clicks_del_dueno: null },
    sinPedido: { firmas_del_dueno: 3, clicks_del_dueno: 0, mensajes_del_dueno: 0, motivos: {} },
    registros: { clicks: { estado: 'ausente', malas: 0 } },
  }));
  assert.strictEqual(f.estado, 'medido');
  assert.match(f.detalle, /sin pedido: 3 firmas del dueño y clicks sin medir/);
  assert.doesNotMatch(f.detalle, /0 clicks/);
});

// 🔴 Falla con: sin gates.log, «ninguno se trabajó desde esta máquina» en vez de decir que no se sabe.
test('CostoDelDueno_SinGatesLog_NoMedidoPorElRegistro', () => {
  for (const estado of ['ausente', 'ilegible']) {
    const f = D.fichaCostoDelDueno(medicion({ pedidos: [pedido({ con_rastro: false, firmas_del_dueno: null })], registros: { gates: { estado, malas: 0, motivo: 'EACCES' } } }));
    assert.strictEqual(f.estado, 'no_medido');
    assert.match(f.motivo, /gates\.log/);
    assert.doesNotMatch(f.motivo, /se trabajó desde esta máquina/);
  }
});

// 🔴 Falla con: la ficha que no llega a la página de la máquina, o que en el nocturno mide en vez de decir «no aplica».
test('CostoDelDueno_Cableado_NocturnoNoAplicaYLaPaginaLaMuestra', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-owner-cost-cable-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const dir = path.join(casa, 'tablero');
  fs.mkdirSync(dir, { recursive: true });
  const noche = D.colectar({ dir, nocturno: true, home: casa }).paneles.local.costo_dueno;
  assert.strictEqual(noche.estado, 'no_medido');
  assert.match(noche.motivo, /no aplica en el nocturno/);
  const d = D.colectar({ dir, home: casa });
  assert.ok(d.paneles.local.costo_dueno && d.paneles.local.costo_dueno.estado, 'la ficha está en el panel de la máquina');
  assert.match(D.render(d), /Firmas del dueño en los pedidos que entraron a main/);
});
