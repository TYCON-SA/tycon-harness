#!/usr/bin/env node
/**
 * modeled-files.test.js — el aviso de la CI cuando un cambio toca un archivo que describe un modelo formal.
 *
 * Cada caso arma un repo de juguete con su lista (docs/signature-model/modeled-files.json). El aviso sale por cada
 * archivo tocado que tiene modelo, nunca frena, y sin la lista sale 2: «no pude mirar» no es «no toca nada». El último
 * caso mira la lista de verdad: cada archivo que nombra existe.
 *
 * Correr: node --test scripts/tests/modeled-files.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'scripts', 'ci', 'modeled-files.js');
const mf = require(TOOL);

const LISTA = { models: { Relay: ['scripts/lib/relay.js', 'scripts/tools/coord.js'], Queue: ['scripts/tools/coord.js'] } };

function repo(t, archivos, lista = LISTA) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'modeled-files-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  const todos = { ...archivos };
  if (lista) todos['docs/signature-model/modeled-files.json'] = JSON.stringify(lista);
  for (const [rel, texto] of Object.entries(todos)) {
    fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true });
    fs.writeFileSync(path.join(r, rel), texto);
  }
  return r;
}

const correr = (r, ...args) => spawnSync(process.execPath, [TOOL, '--root', r, ...args], { encoding: 'utf8' });
// git con fecha fija y sin el mantenimiento automático: el commit de una prueba no depende de la hora ni lanza un gc
const FECHA = '2026-11-05T10:00:00Z';
const git = (r, ...args) => execFileSync('git', ['-C', r, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA },
});

test('M1 un archivo tocado con modelo avisa con sus modelos; uno sin modelo, no', (t) => {
  const r = repo(t, { 'scripts/lib/relay.js': '', 'scripts/tools/coord.js': '', 'scripts/lib/otro.js': '' });
  const con = correr(r, '--files', 'scripts/tools/coord.js', 'scripts/lib/otro.js');
  assert.strictEqual(con.status, 0, 'avisa y nunca frena');
  assert.match(con.stdout, /^⚠️ modeled-files: scripts\/tools\/coord\.js tiene modelo \(Relay, Queue\): ¿sigue valiendo\?/m);
  assert.doesNotMatch(con.stdout, /otro\.js/);
  const sin = correr(r, '--files', 'scripts/lib/otro.js');
  assert.strictEqual(sin.status, 0);
  assert.match(sin.stdout, /no toca ningún archivo con modelo \(2 en la lista\)/);
  assert.doesNotMatch(sin.stdout, /⚠️/);
});

test('M2 con el rango de un pedido: los archivos salen de git diff', (t) => {
  const r = repo(t, { 'scripts/lib/relay.js': 'a\n', 'scripts/lib/otro.js': 'a\n', 'scripts/tools/coord.js': 'a\n' });
  git(r, 'init', '-q', '-b', 'main');
  git(r, '-c', 'user.name=p', '-c', 'user.email=p@p', 'add', '.');
  git(r, '-c', 'user.name=p', '-c', 'user.email=p@p', 'commit', '-q', '-m', 'base');
  const base = git(r, 'rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(r, 'scripts/lib/relay.js'), 'b\n');
  fs.writeFileSync(path.join(r, 'scripts/lib/otro.js'), 'b\n');
  git(r, '-c', 'user.name=p', '-c', 'user.email=p@p', 'commit', '-q', '-am', 'cambio');
  const res = correr(r, '--range', `${base}...HEAD`);
  assert.strictEqual(res.status, 0, res.stdout);
  assert.deepStrictEqual(res.stdout.trim().split('\n').filter((l) => l.startsWith('⚠️')).length, 1, res.stdout);
  assert.match(res.stdout, /scripts\/lib\/relay\.js tiene modelo \(Relay\)/);

  const malo = correr(r, '--range', '-x...HEAD');
  assert.strictEqual(malo.status, 2, 'un rango que empieza con guion no llega a git');
  assert.match(malo.stdout, /no pude mirar: --range pide <base>\.\.\.<punta>/);
  const ausente = correr(r, '--range', 'no-existe...HEAD');
  assert.strictEqual(ausente.status, 2);
  assert.match(ausente.stdout, /no pude mirar: git diff no pudo listar el rango/);
});

test('M3 sin la lista, o con una lista rota, sale 2: no pudo mirar', (t) => {
  const sin = correr(repo(t, { 'a.js': '' }, null), '--files', 'a.js');
  assert.strictEqual(sin.status, 2);
  assert.match(sin.stdout, /no pude mirar: falta docs\/signature-model\/modeled-files\.json/);
  const rota = correr(repo(t, { 'a.js': '' }, { models: { Relay: 'scripts/lib/relay.js' } }), '--files', 'a.js');
  assert.strictEqual(rota.status, 2);
  assert.match(rota.stdout, /«Relay» no es una lista de archivos/);
  assert.strictEqual(correr(repo(t, {}), '--unknown').status, 2);
  assert.strictEqual(correr(repo(t, {})).status, 2, 'sin rango ni archivos no hay qué mirar');
});

test('M4 la lista nombra un archivo que no existe: avisa que el modelo se quedó sin su código', (t) => {
  const r = repo(t, { 'scripts/tools/coord.js': '' });
  const res = correr(r, '--files', 'a.js');
  assert.strictEqual(res.status, 0);
  assert.match(res.stdout, /^⚠️ modeled-files: docs\/signature-model\/modeled-files\.json nombra scripts\/lib\/relay\.js, que no existe: el modelo \(Relay\)/m);
});

test('M5 la lista de verdad: nombra modelos que existen y archivos que existen', () => {
  const lista = mf.leerLista(ROOT);
  assert.ok(lista.size > 0);
  assert.deepStrictEqual(mf.avisos(ROOT, lista, []), [], 'un archivo renombrado o borrado se cambia en la lista en el mismo pedido');
  const modelos = new Set([...lista.values()].flat());
  for (const m of modelos) assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'signature-model', `${m}.tla`)), `${m}.tla`);
});
