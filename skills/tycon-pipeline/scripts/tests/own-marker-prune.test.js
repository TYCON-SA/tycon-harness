#!/usr/bin/env node
'use strict';
// own-marker-prune.test.js — la poda de marcadores viejos no toca el marcador de la sesión que lo está guardando (T-550).
//
// El caso del banco `la-foto-automatica-sigue-pasando-la-guarda` (40-foto-de-iteracion) falló al azar en la CI: su
// marcador tiene fecha de septiembre, y `writeMarker` corre la poda de 24 h ANTES de escribir. La poda borraba el
// marcador de la misma sesión que lo guardaba, lo copiaba a `pruned/`, cerraba su ejecución como «abandonada» y recién
// después el guardado lo volvía a escribir. Un proceso cortado en ese hueco (el tope de 10 s con que el gancho corre
// `snapshot-iter`, el de 20 s del banco, que además reintenta sobre el mismo laboratorio) dejaba la sesión sin marcador:
// la foto no se tomaba y el caso salía rojo con «falta evidencia: active/foto-9.json». En una sesión real que retoma
// después de un día, la ejecución quedaba anotada como abandonada aunque siguiera.
//
// La prueba corta el proceso justo cuando la poda borra el marcador propio (un `--require` que lo mata en ese
// instante): reproduce el corte de la CI sin depender de que la máquina esté cargada.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/own-marker-prune.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const HOOK = path.join(SCRIPTS, 'on-advisor-run.js');

// stable-data: las fechas del marcador y del registro son fijas (las del caso del banco) y siempre más viejas que 24 h
function laboratorio() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'own-marker-prune-'));
  const home = path.join(base, 'home');
  const fx = path.join(base, 'fx');
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(estado, 'advisor-runs'), { recursive: true });
  fs.mkdirSync(path.join(fx, 'src'), { recursive: true });
  fs.mkdirSync(path.join(fx, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(fx, 'src', 'a.js'), 'module.exports = 1;\n');
  const t = Date.parse('2026-09-15T16:40:00.000Z') / 1000;
  fs.utimesSync(path.join(fx, 'src', 'a.js'), t, t);
  fs.writeFileSync(path.join(fx, 'specs', 'story.md'), '---\nstory: "2.5"\nepic: 2\nstatus: in-progress\n---\n# Story 2.5\n');
  const marcador = (sid) => ({
    storyId: '2.5', storyPath: path.join(fx, 'specs', 'story.md'), repoPath: fx, sessionId: sid,
    lastTouch: '2026-09-15T17:03:17.869Z', stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5],
    filesTouched: [path.join(fx, 'src', 'a.js')],
    fileEvents: [{ path: path.join(fx, 'src', 'a.js'), ts: '2026-09-15T16:40:00.000Z' }], iterations: {},
  });
  fs.writeFileSync(path.join(estado, 'active', 'foto-9.json'), JSON.stringify(marcador('foto-9'), null, 2));
  fs.writeFileSync(path.join(estado, 'advisor-runs', 'foto-9.jsonl'), [
    { ts: '2026-09-15T16:52:30.000Z', event: 'step5-start', iter: 1, expected: ['tycon-plugin-tests-coverage', 'tycon-plugin-security-basics'], mode: 'full' },
    { ts: '2026-09-15T16:52:40.000Z', advisor: 'tycon-plugin-tests-coverage', story: '2.5', repo: fx },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  return { base, home, fx, estado, marcador };
}

// En Windows node toma la casa de USERPROFILE, no de HOME: sin ella el gancho escribiría en la casa real. El
// NODE_OPTIONS de afuera se conserva y el de la prueba se le suma.
function lanzarUltimoRevisor(L, extraEnv = {}) {
  const { NODE_OPTIONS: opciones, ...resto } = extraEnv;
  const nodeOptions = [process.env.NODE_OPTIONS, opciones].filter(Boolean).join(' ');
  return spawnSync(process.execPath, [HOOK], {
    cwd: L.fx, encoding: 'utf8', timeout: 60000,
    input: JSON.stringify({ session_id: 'foto-9', tool_name: 'Task', tool_input: { subagent_type: 'tycon-plugin-security-basics', model: 'sonnet' } }),
    env: {
      PATH: process.env.PATH, HOME: L.home, USERPROFILE: L.home, TMPDIR: L.base, GIT_CONFIG_NOSYSTEM: '1', TYCON_GUIDES_DIR: RAIZ, LANG: 'en_US.UTF-8',
      ...(nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}), ...resto,
    },
  });
}

test('T-550: un corte justo cuando la poda borra el marcador propio no deja la sesión sin marcador', () => {
  const L = laboratorio();
  // el corte: el proceso que borra el marcador de foto-9 muere en ese instante, como lo mata un tope de tiempo
  const corte = path.join(L.base, 'corte.js');
  fs.writeFileSync(corte, [
    "const fs = require('fs');",
    'const borrar = fs.unlinkSync;',
    "fs.unlinkSync = function (p) { if (/[\\\\/]active[\\\\/]foto-9\\.json$/.test(String(p))) { borrar.apply(this, arguments); process.kill(process.pid, 'SIGKILL'); } return borrar.apply(this, arguments); };",
  ].join('\n'));
  lanzarUltimoRevisor(L, { NODE_OPTIONS: `--require ${corte}` });
  assert.ok(fs.existsSync(path.join(L.estado, 'active', 'foto-9.json')),
    'la sesión que guarda su marcador se quedó sin él: la poda lo borró antes de reescribirlo');
});

test('T-550: la foto automática sobre un marcador viejo no lo archiva como podado ni toca el de otra sesión viva', () => {
  const L = laboratorio();
  const r = lanzarUltimoRevisor(L);
  assert.strictEqual(r.status, 0, r.stderr);
  const m = JSON.parse(fs.readFileSync(path.join(L.estado, 'active', 'foto-9.json'), 'utf8'));
  assert.ok(m.iterations && m.iterations['1'] && m.iterations['1'].ts, 'la foto de la iteración 1 se tomó');
  assert.ok(!fs.existsSync(path.join(L.estado, 'pruned', 'foto-9.json')),
    'la sesión que sigue trabajando quedó archivada como podada (su ejecución, cerrada como abandonada)');
});

test('T-550: la poda sigue sacando el marcador viejo de OTRA sesión', () => {
  const L = laboratorio();
  fs.writeFileSync(path.join(L.estado, 'active', 'otra-vieja.json'), JSON.stringify(L.marcador('otra-vieja'), null, 2));
  const r = lanzarUltimoRevisor(L);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(L.estado, 'active', 'otra-vieja.json')), 'el marcador viejo de otra sesión sigue podándose');
  assert.ok(fs.existsSync(path.join(L.estado, 'pruned', 'otra-vieja.json')), 'y queda su copia para restaurarlo');
});
