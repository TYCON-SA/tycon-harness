#!/usr/bin/env node
'use strict';
/**
 * marker-clear-usage.test.js — `marker.js clear` con `--help` o con una opción que no conoce no cierra la ejecución.
 *
 * Antes las ignoraba: `clear --help` archivaba y borraba el marcador, que es cerrar la ejecución. Ahora muestra el uso
 * (sale 0) o dice qué opción no entiende (sale 2), y el marcador queda como estaba. Las opciones que ya leía
 * (`--replaced-by`, `--no-pr`, `--reason`) y `--discard`, que pasan otras pruebas, siguen andando.
 *
 * 🔴 Falla con: un `clear --help` o `clear --<desconocida>` que borra o archiva el marcador, o que sale 0 ante lo que no
 *    entiende; o un `clear --discard` que sale 2.
 * Corre con una HOME de prueba: nunca la casa real.
 * Correr: node --test marker-clear-usage.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MARKER = path.join(__dirname, '..', 'marker.js');
const SID = 'sesion-uso-clear';

function corral(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clear-uso-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const home = path.join(raiz, 'home');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  fs.mkdirSync(path.join(raiz, 'projects'), { recursive: true });
  const guias = path.join(raiz, 'guides');
  fs.mkdirSync(path.join(guias, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(guias, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\n');
  const correr = (args) => spawnSync(process.execPath, [MARKER, ...args], {
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      CLAUDE_CODE_SESSION_ID: SID,
      TYCON_GUIDES_DIR: guias,
      TYCON_PROJECTS_DIR: path.join(raiz, 'projects'),
      TYCON_NO_THREAD_RESCUE: '1',
      TYCON_LANE_LLM: '0',
    },
  });
  const activos = () => fs.readdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active')).filter((f) => f.endsWith('.json'));
  const historia = () => {
    const d = path.join(home, '.claude', '.tycon-pipeline', 'timing-history');
    return fs.existsSync(d) ? fs.readdirSync(d) : [];
  };
  // una ejecución completa (sin pasos pendientes), como la deja el pipeline al terminar
  const r = correr(['set', JSON.stringify({ storyId: '2.19-prueba', storyPath: path.join(raiz, 'story.md'), repoPath: raiz, sessionId: SID, stepsPending: [] })]);
  assert.strictEqual(r.status, 0, `marker set falló: ${r.stderr}`);
  assert.ok(activos().length > 0, 'el marcador quedó escrito');
  return { correr, activos, historia };
}

test('T1 MarkerClear_Ayuda_NoBorra @story-10.2 @ac-14', (t) => {
  for (const ayuda of ['--help', '-h']) {
    const L = corral(t);
    const antes = L.activos();
    const r = L.correr(['clear', ayuda]);
    assert.strictEqual(r.status, 0, `${ayuda}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /Uso: marker\.js clear/, ayuda);
    for (const op of ['--replaced-by', '--no-pr', '--reason', '--discard']) assert.ok(r.stdout.includes(op), `${ayuda}: el uso nombra ${op}`);
    assert.deepStrictEqual(L.activos(), antes, `${ayuda}: el marcador sigue`);
    assert.deepStrictEqual(L.historia(), [], `${ayuda}: no se archivó nada`);
  }
});

test('T2 MarkerClear_OpcionDesconocida_NoBorra @story-10.2 @ac-15', (t) => {
  for (const [args, motivo] of [
    [['clear', '--force'], /no conozco la opción --force/],
    [['clear', '--replaced-by=abc'], /no conozco la opción --replaced-by=abc/],
    [['clear', '--no-pr'], /--no-pr necesita un valor/],
    [['clear', '--reason', '--discard'], /--reason necesita un valor/],
    [['clear', 'algo-suelto'], /no esperaba «algo-suelto»/],
  ]) {
    const L = corral(t);
    const antes = L.activos();
    const r = L.correr(args);
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, motivo, args.join(' '));
    assert.deepStrictEqual(L.activos(), antes, `${args.join(' ')}: el marcador sigue`);
    assert.deepStrictEqual(L.historia(), [], `${args.join(' ')}: no se archivó nada`);
  }
  // `--discard` la pasan otras pruebas y no la frena el lector: el cierre corre como siempre
  const L = corral(t);
  const r = L.correr(['clear', '--discard']);
  assert.ok(!/no conozco la opción/.test(r.stderr), r.stderr);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
});
