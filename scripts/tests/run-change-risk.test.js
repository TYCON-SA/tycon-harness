#!/usr/bin/env node
'use strict';
/**
 * run-change-risk.test.js — la clase de riesgo del cambio de cada ejecución, en modo aviso.
 *
 * QUÉ CUIDA: que el cambio de la ejecución (`scripts/metrics/run-change.js`) traiga `riesgo`: crítico si la regla de
 * riesgo por ruta del arnés (`skills/tycon-pipeline/scripts/lib/risk-paths.js`) lo dice, trivial con hasta 6 archivos
 * propios, normal con más, y sin clase cuando no cambió nada propio. Lo de `.advisors/` es del pipeline y no cuenta. La
 * clase sólo se anota: la revisión no cambia.
 *
 * Todo en repos efímeros y una HOME de prueba por caso: nunca se lee ni se toca lo de esta máquina. El commit inicial se
 * fecha antes de la ejecución, así que no es de ella; lo que la ejecución «hizo» queda sin commitear.
 *
 * stable-data: las horas son relativas a la corrida de la prueba; ningún commit sale de su carpeta temporal.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'metrics', 'run-change.js');
const ANTES = '2026-01-01T10:00:00';

function corral(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'riesgo-cambio-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  fs.mkdirSync(path.join(raiz, 'home'));
  fs.mkdirSync(path.join(raiz, 'estado'));
  const env = {
    ...process.env,
    HOME: path.join(raiz, 'home'),
    GIT_CONFIG_GLOBAL: path.join(raiz, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@ejemplo.invalid',
    GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@ejemplo.invalid',
  };
  return { raiz, env };
}

function git(env, dir, args, extra = {}) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...env, ...extra } });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

/** Un repo con un commit inicial de antes de la ejecución (no es suyo). */
function repo(c, nombre) {
  const dir = path.join(c.raiz, nombre);
  fs.mkdirSync(dir);
  git(c.env, dir, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'a.js'), 'uno\n');
  git(c.env, dir, ['add', '-A']);
  git(c.env, dir, ['commit', '-qm', 'inicial'], { GIT_AUTHOR_DATE: ANTES, GIT_COMMITTER_DATE: ANTES });
  return dir;
}

function escribir(dir, rel, texto = 'n\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), texto);
}

/** Archiva una ejecución sobre `dir` (arrancó hace 10 min) y devuelve el cambio y la línea de resumen. */
function correr(c, dir) {
  const volcado = path.join(c.raiz, `${path.basename(dir)}.json`);
  const ahora = Date.now();
  fs.writeFileSync(volcado, JSON.stringify({ archivedAt: new Date(ahora + 5000).toISOString(),
    marker: { storyId: '9.9', sessionId: 'sesion-t407', repoPath: dir, startedAt: new Date(ahora - 600000).toISOString(), filesTouched: [] } }));
  const r = spawnSync(process.execPath, [GUION, '--dump', volcado, '--state', path.join(c.raiz, 'estado')], { encoding: 'utf8', env: c.env });
  assert.strictEqual(r.status, 0, `run-change salió ${r.status}: ${r.stderr}`);
  const cambio = JSON.parse(zlib.gunzipSync(fs.readFileSync(volcado.replace(/\.json$/, '.cambio.json.gz'))).toString());
  const resumen = JSON.parse(String(r.stdout).trim().split('\n').pop());
  return { cambio, resumen };
}

test('T1 Riesgo_Trivial_SinContarAdvisors @T-407', (t) => {
  // falla si: no se anota la clase, o lo de .advisors/ cuenta (8 archivos → normal)
  const c = corral(t);
  const dir = repo(c, 'triv');
  escribir(dir, 'a.js', 'uno\ncambio\n');
  for (let i = 1; i <= 7; i++) escribir(dir, `.advisors/pipeline-runs/x/p${i}.md`);
  const { cambio, resumen } = correr(c, dir);
  assert.strictEqual(cambio.estado, 'medido');
  assert.deepStrictEqual(cambio.riesgo, { modo: 'aviso', clase: 'trivial', regla: null, archivo: null, repo: null, archivos: 1, limite_trivial: 6, motivo: null });
  assert.strictEqual(resumen.riesgo, 'trivial', 'la línea de resumen dice la clase');
});

test('T2 Riesgo_Normal_MasDeSeisArchivos @T-407', (t) => {
  // falla si: el límite no es 6 (siete archivos propios sin regla de riesgo son normal)
  const c = corral(t);
  const dir = repo(c, 'norm');
  for (let i = 1; i <= 7; i++) escribir(dir, `m${i}.js`);
  const { cambio } = correr(c, dir);
  assert.strictEqual(cambio.riesgo.clase, 'normal');
  assert.strictEqual(cambio.riesgo.archivos, 7);
});

test('T3 Riesgo_Critico_ConSuReglaArchivoYRepo @T-407', (t) => {
  // falla si: la regla del arnés no se usa (una migración tiene que salir crítica, aunque sea un solo archivo)
  const c = corral(t);
  const dir = repo(c, 'crit');
  escribir(dir, 'db/001.sql', 'ALTER TABLE t ADD c int;\n');
  const { cambio, resumen } = correr(c, dir);
  const r = cambio.riesgo;
  assert.deepStrictEqual([r.modo, r.clase, r.regla, r.archivo, r.repo], ['aviso', 'critico', 'porton-instalador-migracion', 'db/001.sql', 'crit']);
  assert.strictEqual(resumen.riesgo, 'critico');
});

test('T4 Riesgo_SinCambioPropio_SinClase @T-407', (t) => {
  // falla si: «no cambió nada» se publica como trivial
  const c = corral(t);
  const dir = repo(c, 'nada');
  const { cambio, resumen } = correr(c, dir);
  assert.strictEqual(cambio.riesgo.clase, null);
  assert.strictEqual(cambio.riesgo.archivos, 0);
  assert.match(cambio.riesgo.motivo, /no cambió/);
  assert.strictEqual(resumen.riesgo, null);
});
