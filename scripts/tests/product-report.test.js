'use strict';
// product-report.test.js — el parte del producto de la semana, armado con lo que entró a main (T-523).
// Cada caso arma un repo de juguete con merges de pedidos en fechas fijas y le pide el parte a
// scripts/tools/product-report.js. Nada lee la HOME real ni el repo real.
// stable-data: las fechas de los commits son fijas y el período se pasa siempre con --since y --until.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOL = path.join(__dirname, '..', 'tools', 'product-report.js');
const ID = { GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid' };
const git = (dir, fecha, ...a) => {
  const env = { ...process.env, ...ID, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha };
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...a], { encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const BASE = '2026-11-20T12:00:00Z';

function repoNuevo() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'parte-')));
  git(repo, BASE, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), 'hola\n');
  git(repo, BASE, 'add', '-A');
  git(repo, BASE, 'commit', '-qm', 'base');
  return repo;
}
let n = 0;
// un pedido que entra por merge, como lo deja GitHub: «Merge pull request #N from …» y el título abajo
function pedido(repo, numero, titulo, fecha) {
  const rama = `rama-${++n}`;
  git(repo, fecha, 'checkout', '-q', '-b', rama);
  fs.writeFileSync(path.join(repo, `${rama}.txt`), `${titulo}\n`);
  git(repo, fecha, 'add', '-A');
  git(repo, fecha, 'commit', '-qm', titulo);
  git(repo, fecha, 'checkout', '-q', 'main');
  git(repo, fecha, 'merge', '-q', '--no-ff', rama, '-m', `Merge pull request #${numero} from org/${rama}`, '-m', titulo);
}
// un pedido que entra aplastado: un solo commit en main, con el número al final del asunto
function aplastado(repo, numero, titulo, fecha) {
  fs.writeFileSync(path.join(repo, `aplastado-${numero}.txt`), `${titulo}\n`);
  git(repo, fecha, 'add', '-A');
  git(repo, fecha, 'commit', '-qm', `${titulo} (#${numero})`);
}
const parte = (args) => {
  const r = spawnSync(process.execPath, [TOOL, '--since', '2026-11-29', '--until', '2026-12-05', ...args], { encoding: 'utf8', env: { ...process.env, ...ID }, timeout: 60000 });
  let json = null;
  if (args.includes('--json')) { try { json = JSON.parse(r.stdout); } catch { json = null; } }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
};

function semana() {
  const repo = repoNuevo();
  pedido(repo, 9, 'feat(viejo, T-1): lo de la semana pasada', '2026-11-25T12:00:00Z');
  pedido(repo, 10, 'feat(tablero, T-2): el tablero muestra las corridas trabadas', '2026-12-01T12:00:00Z');
  pedido(repo, 11, 'fix(coordinación, T-541, T-535): el cierre no cobra lo ajeno', '2026-12-02T12:00:00Z');
  aplastado(repo, 12, 'docs(guías): la guía de git dice cómo poner dev al día', '2026-12-03T12:00:00Z');
  pedido(repo, 13, 'chore(deps): sube una dependencia', '2026-12-04T12:00:00Z');
  pedido(repo, 14, 'feat(fuera): esto entra después del período', '2026-12-07T12:00:00Z');
  return repo;
}

test('T1 Parte_PedidosDelPeriodo_PorTipo @T-523', () => {
  const repo = semana();
  const r = parte(['--repo', repo, '--json']);
  assert.strictEqual(r.code, 0, r.err);
  const [rep] = r.json.repos;
  assert.strictEqual(rep.medido, true);
  assert.deepStrictEqual(rep.pedidos.map((p) => p.numero), [10, 11, 12, 13], 'sólo los del período, en orden');
  const porTipo = Object.fromEntries(rep.pedidos.map((p) => [p.numero, p.tipo]));
  assert.deepStrictEqual(porTipo, { 10: 'nuevo', 11: 'arreglo', 12: 'documentacion', 13: 'mantenimiento' });
  // lo que se lee: el título sin el prefijo técnico
  assert.strictEqual(rep.pedidos[0].resumen, 'el tablero muestra las corridas trabadas');
});

test('T2 Parte_HistoriasQueAvanzaron @T-523', () => {
  const repo = semana();
  const r = parte(['--repo', repo, '--json']);
  assert.strictEqual(r.code, 0, r.err);
  const historias = Object.fromEntries(r.json.historias.map((h) => [h.id, h.pedidos]));
  assert.deepStrictEqual(historias, { 'T-2': [10], 'T-541': [11], 'T-535': [11] });
});

test('T3 Parte_Borrador_EnCastellanoLlano @T-523', () => {
  const repo = semana();
  const r = parte(['--repo', repo]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /Borrador/);
  assert.match(r.out, /29\/11 al 5\/12/);
  assert.match(r.out, /4 pedidos/);
  assert.match(r.out, /## Lo nuevo[\s\S]*el tablero muestra las corridas trabadas \(#10\)/);
  assert.match(r.out, /## Arreglos[\s\S]*el cierre no cobra lo ajeno \(#11\)/);
  assert.doesNotMatch(r.out, /#9\b|#14\b/, 'nada fuera del período');
  assert.doesNotMatch(r.out, /feat\(|fix\(/, 'sin los prefijos técnicos');
});

test('T4 Parte_RepoQueNoSeLee_DiceNoMedido @T-523', () => {
  const repo = semana();
  const falta = path.join(os.tmpdir(), 'parte-no-existe-xyz');
  const r = parte(['--repo', repo, '--repo', falta, '--json']);
  assert.strictEqual(r.code, 0, r.err);
  const otro = r.json.repos.find((x) => x.repo === falta);
  assert.strictEqual(otro.medido, false);
  const md = parte(['--repo', repo, '--repo', falta]);
  assert.match(md.out, /parte-no-existe-xyz[^\n]*no medido/);
  // ninguno se pudo leer: no hay parte, y no es «una semana sin cambios»
  const nada = parte(['--repo', falta]);
  assert.strictEqual(nada.code, 2);
});

test('T5 Parte_Out_EscribeElArchivo @T-523', () => {
  const repo = semana();
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'parte-out-')), 'parte.md');
  const r = parte(['--repo', repo, '--out', out]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(fs.readFileSync(out, 'utf8'), /## Lo nuevo/);
  assert.match(r.out, /parte\.md/);
});

test('T6 Parte_UnaHistoriaVariosPedidos_UnRenglon @T-523', () => {
  const repo = semana();
  pedido(repo, 15, 'fix(coordinación, T-541): el aviso del freno es sólo de la persona', '2026-12-05T12:00:00Z');
  const r = parte(['--repo', repo]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /- T-541: el cierre no cobra lo ajeno \(#11, #15\)/);
  assert.doesNotMatch(r.out, /el aviso del freno es sólo de la persona/, 'el segundo pedido va en el renglón del primero');
});

test('T7 Parte_Mantenimiento_SoloLaCuenta @T-523', () => {
  const repo = semana();
  const r = parte(['--repo', repo]);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /1 de mantenimiento/);
  assert.doesNotMatch(r.out, /## Mantenimiento|sube una dependencia/);
});

test('T8 Parte_JsonPorTubo_Entero @T-523', () => {
  const repo = semana();
  for (let i = 0; i < 30; i++) aplastado(repo, 100 + i, `fix(x, T-${900 + i}): ${'un arreglo largo '.repeat(150)}`, '2026-12-03T12:00:00Z');
  const r = spawnSync('sh', ['-c', `"${process.execPath}" "${TOOL}" --repo "${repo}" --since 2026-11-29 --until 2026-12-05 --json | cat`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).repos[0].pedidos.length, 34);
});
