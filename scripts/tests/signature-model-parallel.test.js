#!/usr/bin/env node
/**
 * signature-model-parallel.test.js — docs/signature-model/run.sh corre varios modelos a la vez y dice lo mismo que en
 * fila (T-1734).
 *
 * Lo que no se puede perder: con TYCON_MODEL_PARALLEL=<n>, hasta n modelos corren a la vez (de a uno, los 102 modelos
 * tardaban casi 16 minutos y un tope de 15 los cortaba); los renglones `ok`/`FALLA` salen en el orden de los .cfg, cada
 * uno con su código; y la salida del guion es la cantidad de fallas.
 *
 * Y que cada recorrido se haga una sola vez: los .cfg que esperan 0 y sólo difieren en la invariante corren juntos, con
 * todas sus invariantes, sin que se pierda el renglón de ninguno ni cuál no se cumple.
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

/**
 * Una carpeta con los .cfg de `cfgs` (nombre → texto) y un `java` falso que anota, por cada vez que corre, el recorrido y
 * las invariantes que le dieron, y sale 12 si alguna es `Rota`. Devuelve `correr` y `corridas`, lo anotado.
 */
function conInvariantes(t, cfgs) {
  const j = juguete(t);
  for (const n of ['A-Uno', 'B-Dos', 'C-Tres']) fs.rmSync(path.join(j.modelos, `${n}.cfg`));
  for (const [n, texto] of Object.entries(cfgs)) fs.writeFileSync(path.join(j.modelos, `${n}.cfg`), `${texto.join('\n')}\n`);
  const log = path.join(j.root, 'corridas.txt');
  fs.writeFileSync(path.join(j.bin, 'java'), [
    '#!/bin/sh',
    'case " $* " in *" -help "*) exit 0 ;; esac',
    'while [ $# -gt 1 ]; do [ "$1" = -config ] && c=$2; shift; done',
    // como TLC: sin el modelo, o con el .cfg en otra carpeta que el modelo, no corre
    '[ -f "$1" ] && [ "$(dirname "$c")" = "$(dirname "$1")" ] || exit 255',
    `echo "$(grep '^CONSTANTS' "$c") · $(grep -E '^(INVARIANT|PROPERTY)' "$c" | cut -d' ' -f2 | tr '\\n' ' ')" >> ${JSON.stringify(log)}`,
    'grep -q "^INVARIANT Rota" "$c" && exit 12',
    'exit 0',
  ].join('\n'));
  return { correr: () => correr(j, { TYCON_MODEL_PARALLEL: '2' }), corridas: () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.trim()).sort() };
}
const cfg = (espera, n, ...propiedades) => [`\\* espera: ${espera} — de juguete`, 'SPECIFICATION Spec', `CONSTANTS N = ${n}`, ...propiedades];

test('MismoRecorrido_CorreUnaVez_YCadaUnoDaSuRenglon — los que esperan 0 y sólo difieren en la invariante van juntos', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: correr cada .cfg aparte (la corrida de N = 1 sale tres veces, con una invariante cada una).
  // 🔴 mutación: la corrida junta sin el modelo al lado (TLC no la corre, y cada uno se recorre solo sin que se note).
  // 🔴 mutación: juntar los de otra constante, los que esperan 12 o los de PROPERTY.
  // 🔴 mutación: juntarlos con las invariantes de uno solo (una dejaría de mirarse).
  const m = conInvariantes(t, {
    'A-Cinco': cfg(0, 1, 'INVARIANT Sana'),
    'A-Cuatro': cfg(0, 1, 'INVARIANT TypeOK', 'INVARIANT Otra'),
    'A-Dos': cfg(0, 1, 'INVARIANT TypeOK', 'INVARIANT Tercera'),
    'A-Falla': cfg(12, 1, 'INVARIANT Rota'),
    'A-Seis': cfg(0, 2, 'INVARIANT Sana'),
    'A-Viva': cfg(0, 1, 'PROPERTY Llega'),
    'B-Cinco': cfg(0, 1, 'INVARIANT Sana'),
  });
  const r = m.correr();
  assert.deepStrictEqual(r.stdout.trim().split('\n'), ['ok    A-Cinco (0)', 'ok    A-Cuatro (0)', 'ok    A-Dos (0)', 'ok    A-Falla (12)', 'ok    A-Seis (0)', 'ok    A-Viva (0)', 'ok    B-Cinco (0)'], r.stderr);
  assert.strictEqual(r.status, 0);
  assert.deepStrictEqual(m.corridas(), ['CONSTANTS N = 1 · Llega', 'CONSTANTS N = 1 · Otra Sana Tercera TypeOK', 'CONSTANTS N = 1 · Rota', 'CONSTANTS N = 1 · Sana', 'CONSTANTS N = 2 · Sana']);
});

test('UnaDeLasJuntasNoSeCumple_SeDiceCual — cada una corre sola y sólo esa sale en falla', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: darle a todas el código de la corrida junta (dirían tres fallas), o quedarse con el 0 de las otras.
  const m = conInvariantes(t, { 'A-Cinco': cfg(0, 1, 'INVARIANT Sana'), 'A-Cuatro': cfg(0, 1, 'INVARIANT Rota'), 'A-Dos': cfg(0, 1, 'INVARIANT Otra') });
  const r = m.correr();
  assert.deepStrictEqual(r.stdout.trim().split('\n'), ['juntos A: salió 12, y cada uno corre solo (las invariantes: Otra Rota Sana)', 'ok    A-Cinco (0)', 'FALLA A-Cuatro: salió 12, se esperaba 0', 'ok    A-Dos (0)'], r.stderr);
  assert.strictEqual(r.status, 1);
  assert.deepStrictEqual(m.corridas(), ['CONSTANTS N = 1 · Otra', 'CONSTANTS N = 1 · Otra Rota Sana', 'CONSTANTS N = 1 · Rota', 'CONSTANTS N = 1 · Sana']);
});

test('PatronSinModelos_SaleEnRojo — un patrón que no toma ningún .cfg no es un verde vacío', { skip: EN_WINDOWS }, (t) => {
  // 🔴 mutación: sacar el renglón que corta cuando la lista de .cfg queda vacía (sale 0 sin correr nada).
  const j = juguete(t);
  const r = correr(j, { TYCON_MODEL_PARALLEL: '2' }, ['NoExisteZZ']);
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^FALLA ningún \.cfg coincide con «NoExisteZZ»/m);
  assert.strictEqual(fs.readdirSync(j.vistos).length, 0, 'no tenía que correr ningún modelo');
});
