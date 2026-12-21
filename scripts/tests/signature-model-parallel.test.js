#!/usr/bin/env node
/**
 * signature-model-parallel.test.js — docs/signature-model/run.sh corre varios modelos a la vez y dice lo mismo que en
 * fila (T-1734).
 *
 * Lo que no se puede perder: con TYCON_MODEL_PARALLEL=<n>, hasta n modelos corren a la vez (de a uno, los 102 modelos
 * tardaban casi 16 minutos y un tope de 15 los cortaba); los renglones `ok`/`FALLA` salen en el orden de los .cfg, cada
 * uno con su código; y la salida del guion es la cantidad de fallas.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * stable-data: una carpeta de juguete con la copia de run.sh, tres .cfg de mentira y un `java` falso delante en el PATH
 * que no corre TLC: anota cuántos hay corriendo a la vez y sale con el código que dice el nombre del modelo. Espera a
 * su compañero por presencia (un archivo), con un plazo de red; no mide duraciones.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUN = path.join(ROOT, 'docs', 'signature-model', 'run.sh');
const EN_WINDOWS = process.platform === 'win32' && 'run.sh es un guion de bash para Mac y Linux';

function juguete(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'signature-model-parallel-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const modelos = path.join(root, 'modelos');
  const bin = path.join(root, 'bin');
  const corriendo = path.join(root, 'corriendo');
  const vistos = path.join(root, 'vistos');
  for (const d of [modelos, bin, corriendo, vistos]) fs.mkdirSync(d);
  fs.copyFileSync(RUN, path.join(modelos, 'run.sh'));
  fs.chmodSync(path.join(modelos, 'run.sh'), 0o755);
  // A-Uno espera 0 y sale 0; B-Dos espera 12 y sale 12; C-Tres espera 0 y sale 12 (una falla)
  for (const [n, espera] of [['A-Uno', 0], ['B-Dos', 12], ['C-Tres', 0]]) {
    fs.writeFileSync(path.join(modelos, `${n}.cfg`), `\\* espera: ${espera}\nSPECIFICATION Spec\n`);
  }
  for (const m of ['A', 'B', 'C']) fs.writeFileSync(path.join(modelos, `${m}.tla`), '');
  // el java falso: anota que está, espera a ver a otro (o el plazo), anota cuántos vio y sale
  fs.writeFileSync(path.join(bin, 'java'), [
    '#!/bin/sh',
    'case " $* " in *" -help "*) exit 0 ;; esac',
    `touch ${JSON.stringify(corriendo)}/$$`,
    'n=0',
    `while [ "$(ls ${JSON.stringify(corriendo)} | wc -l)" -lt 2 ] && [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done`,
    `ls ${JSON.stringify(corriendo)} | wc -l | tr -d ' ' > ${JSON.stringify(vistos)}/$$`,
    'sleep 0.3',
    `rm -f ${JSON.stringify(corriendo)}/$$`,
    'case "$*" in *A.tla*) exit 0 ;; *) exit 12 ;; esac',
  ].join('\n'));
  fs.chmodSync(path.join(bin, 'java'), 0o755);
  return { root, modelos, bin, vistos };
}

function correr(j, extra, args = []) {
  const env = { ...process.env, PATH: `${j.bin}:${process.env.PATH}`, TMPDIR: j.root, TLA2TOOLS: path.join(j.root, 'tla2tools.jar'), ...extra };
  return spawnSync('bash', [path.join(j.modelos, 'run.sh'), ...args], { env, encoding: 'utf8', timeout: 120000 });
}

const maximoVisto = (j) => Math.max(...fs.readdirSync(j.vistos).map((f) => Number(fs.readFileSync(path.join(j.vistos, f), 'utf8'))));

test('DeADos_CorrenJuntos_YLaSalidaEsLaDeSiempre — dos a la vez, renglones en orden, sale con las fallas', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: volver al `for c in …; do java …; done` en fila (cada java ve sólo a sí mismo: máximo 1).
  // 🔴 mutación: imprimir cada renglón cuando termina su modelo y no en el orden de los .cfg.
  // 🔴 mutación: salir 0 aunque C-Tres no dé lo esperado.
  const j = juguete(t);
  const r = correr(j, { TYCON_MODEL_PARALLEL: '2' });
  const renglones = r.stdout.trim().split('\n');
  assert.deepStrictEqual(renglones, ['ok    A-Uno (0)', 'ok    B-Dos (12)', 'FALLA C-Tres: salió 12, se esperaba 0'], r.stderr);
  assert.strictEqual(r.status, 1);
  const maximo = maximoVisto(j);
  assert.ok(maximo >= 2, `nunca corrieron dos a la vez (máximo ${maximo})`);
});

test('DeAUno_NoCorrenJuntos — TYCON_MODEL_PARALLEL=1 corre en fila', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: ignorar TYCON_MODEL_PARALLEL y lanzar siempre de a varios.
  const j = juguete(t);
  const r = correr(j, { TYCON_MODEL_PARALLEL: '1' });
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.strictEqual(maximoVisto(j), 1);
});

test('PatronSinModelos_SaleEnRojo — un patrón que no toma ningún .cfg no es un verde vacío', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: sacar el renglón que corta cuando la lista de .cfg queda vacía (sale 0 sin correr nada).
  const j = juguete(t);
  const r = correr(j, { TYCON_MODEL_PARALLEL: '2' }, ['NoExisteZZ']);
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^FALLA ningún \.cfg coincide con «NoExisteZZ»/m);
  assert.strictEqual(fs.readdirSync(j.vistos).length, 0, 'no tenía que correr ningún modelo');
});
