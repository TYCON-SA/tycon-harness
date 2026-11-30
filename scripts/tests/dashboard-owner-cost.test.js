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
function medicion({ pedidos, totales = {}, sinPedido = { firmas_del_dueno: 0, clicks_del_dueno: 0, mensajes_del_dueno: 0, motivos: {} } }) {
  return {
    desde: '2026-11-01', hasta: '2026-11-30', pedidos, sin_pedido: sinPedido, repos_sin_medir: [],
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
  assert.match(f.detalle, /sin pedido: 3 firmas y 7 clicks/);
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
