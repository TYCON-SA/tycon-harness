#!/usr/bin/env node
'use strict';
// adhoc-codegraph-notice.test.js — T-553: el aviso del índice de código local sale una vez por sesión.
//
// El caso: en un repo con `.codegraph/`, cada lanzamiento de un agente de exploración libre (Explore, general-purpose…)
// decía «[tycon-pipeline] spawn ad-hoc …: este repo tiene índice de código local…» y, con él, «este spawn no declara
// model:». En una sesión que lanza diez agentes, diez veces el mismo aviso. Ahora el del índice sale en el primer
// lanzamiento de la sesión; los demás avisos (el umbral de agentes, el techo de la organización) siguen como siempre.
//
// Corre el gancho real (on-advisor-run.js) con una casa temporal y su evento por la entrada.
// Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-codegraph-notice.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GANCHO = path.join(__dirname, '..', 'on-advisor-run.js');

function mundo(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aviso-indice-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(repo, '.codegraph'), { recursive: true });
  const lanzar = (sesion, { agente = 'Explore', env = {} } = {}) => {
    const evento = { session_id: sesion, cwd: repo, hook_event_name: 'PreToolUse', tool_name: 'Task', tool_input: { subagent_type: agente, prompt: 'buscá dónde se arma el aviso', description: 'buscar' } };
    const r = spawnSync(process.execPath, [GANCHO], {
      input: JSON.stringify(evento), encoding: 'utf8',
      env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '', TYCON_SPAWN_GOVERNANCE: '', TYCON_ADHOC_SPAWN_WARN: '', ...env },
    });
    assert.strictEqual(r.status, 0, r.stderr);
    let salida = null;
    try { salida = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch (_) { salida = null; }
    return (salida && salida.systemMessage) || '';
  };
  return { lanzar };
}

test('T1 AvisoIndice_UnaVezPorSesion', (t) => {
  const m = mundo(t);
  const primero = m.lanzar('ses-a');
  assert.match(primero, /índice de código local/, primero);
  const segundo = m.lanzar('ses-a');
  assert.doesNotMatch(segundo, /índice de código local/, 'el segundo lanzamiento de la misma sesión no lo repite');
  assert.doesNotMatch(segundo, /no declara `model:`/, 'sin el aviso del índice, tampoco el del modelo que venía con él');
  assert.strictEqual(m.lanzar('ses-a', { agente: 'general-purpose' }), '', 'tampoco con otro agente de exploración');
});

test('T2 AvisoIndice_OtraSesion_LoVeDeNuevo', (t) => {
  const m = mundo(t);
  m.lanzar('ses-a');
  assert.match(m.lanzar('ses-b'), /índice de código local/, 'cada sesión lo ve una vez');
});

test('T3 AvisoUmbral_SigueSaliendo', (t) => {
  // el aviso de cuántos agentes van no es el del índice: sale cada vez que se pasa el umbral
  const m = mundo(t);
  m.lanzar('ses-c', { env: { TYCON_ADHOC_SPAWN_WARN: '2' } });
  const segundo = m.lanzar('ses-c', { env: { TYCON_ADHOC_SPAWN_WARN: '2' } });
  assert.match(segundo, /agentes de exploración libre/, segundo);
  assert.doesNotMatch(segundo, /índice de código local/);
  assert.match(segundo, /no declara `model:`/, 'con el umbral pasado, el del modelo sigue');
});
