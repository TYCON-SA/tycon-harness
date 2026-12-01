'use strict';
/**
 * adhoc-spawn-motive.test.js — el registro de lanzamientos guarda el motivo de cada agente y quién lo pidió, y lo que
 * pide un paso no cuenta para el aviso de agentes de exploración libre (on-advisor-run.js).
 *
 * POR QUÉ. La regla define un agente ad-hoc por quién lo pidió («no lo pide un paso, una skill, una guía ni la
 * persona») y el gancho lo contaba por tipo de agente: el verificador de un hallazgo, que lo pide el pipeline, sumaba
 * para el aviso del tope. Y el renglón no guardaba el motivo, así que el ahorro de la regla no se podía medir (A344, m3).
 *
 * QUÉ MIDE. Que el primer renglón del pedido, `Motivo: …` o `Lo pide: …`, queda en el renglón del registro (T1); que lo
 * que pide un paso no suma ni recibe el aviso (T2); que un `Motivo:` que no está en el primer renglón no cuenta (T3); y
 * que el pedido que arma el pipeline para el verificador de un hallazgo empieza con su `Lo pide:` (T4).
 *
 * Correr:   node --test skills/tycon-pipeline/scripts/tests/adhoc-spawn-motive.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'on-advisor-run.js');
const { stateDir } = require('../lib/state-dir.js');
const SID = 'sesion-de-prueba-motivo';

function lab(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-motivo-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'advisor-runs'), { recursive: true });
  return { home, log: path.join(state, 'advisor-runs', `${SID}.jsonl`) };
}

/** Lanza el gancho con un spawn de `general-purpose` y devuelve el aviso (o '' si no avisó). */
function lanzar(l, prompt) {
  const env = { ...process.env, HOME: l.home, USERPROFILE: l.home, TYCON_ADHOC_SPAWN_WARN: '2', CLAUDE_CODE_SESSION_ID: SID, TYCON_SESSION_ID: SID, TYCON_AUTO_SNAPSHOT: '0', TYCON_REVIEW_ROSTER: '0' };
  for (const k of ['TYCON_SPAWN_GOVERNANCE', 'TYCON_GUIDES_DIR', 'NODE_TEST_CONTEXT']) delete env[k];
  const event = { tool_name: 'Agent', session_id: SID, cwd: l.home, tool_input: { subagent_type: 'general-purpose', prompt, model: 'haiku' } };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return '';
  return JSON.parse(r.stdout).systemMessage || '';
}

const renglones = (l) => fs.readFileSync(l.log, 'utf8').trim().split('\n').map((x) => JSON.parse(x));

// 🔴 Falla con: el renglón sin `motivo` ni `lo_pide`: el ahorro de la regla no se puede medir
test('T1 el primer renglón del pedido queda en el registro: el motivo y quién lo pidió', (t) => {
  const l = lab(t);
  lanzar(l, 'Motivo: exploración\nbuscá dónde se arma el sello y devolvé la lista');
  lanzar(l, '  \nLo pide: el paso de revisión (verificar un hallazgo)\nverificá esto');
  lanzar(l, 'buscá dónde se define la función');
  const [a, b, c] = renglones(l);
  assert.strictEqual(a.motivo, 'exploración');
  assert.strictEqual(a.lo_pide, undefined);
  assert.strictEqual(b.lo_pide, 'el paso de revisión (verificar un hallazgo)');
  assert.strictEqual(c.motivo, undefined, 'sin motivo, el renglón no lo inventa');
});

// 🔴 Falla con: lo que pide un paso suma para el aviso de exploración libre, como si fuera propio
test('T2 lo que pide un paso no suma ni recibe el aviso; lo propio sí', (t) => {
  const l = lab(t);
  for (let i = 0; i < 3; i++) assert.doesNotMatch(lanzar(l, 'Lo pide: el pipeline (verificar un hallazgo)\nverificá'), /exploración libre/);
  assert.doesNotMatch(lanzar(l, 'Motivo: exploración\nbuscá'), /exploración libre/, 'uno propio: van 1, debajo del umbral');
  assert.match(lanzar(l, 'Motivo: exploración\nbuscá otra cosa'), /van 2 agentes de exploración libre/, 'los tres que pidió un paso no cuentan');
});

test('T3 un «Motivo:» o un «Lo pide:» que no está en el primer renglón no cuenta, y uno larguísimo se corta', (t) => {
  const l = lab(t);
  lanzar(l, 'buscá esto\nMotivo: exploración');
  lanzar(l, 'hacé esto\nLo pide: el pipeline');
  lanzar(l, `Motivo: ${'x'.repeat(500)}`);
  const [a, b, c] = renglones(l);
  assert.strictEqual(a.motivo, undefined);
  assert.strictEqual(b.lo_pide, undefined);
  assert.ok(c.motivo.length <= 120, `el motivo se corta: ${c.motivo.length}`);
});

// 🔴 Falla con: la skill de historias invita a abrir subagentes sin motivo («UTILIZE SUBPROCESSES AND SUBAGENTS … Leave
// no stone unturned»): la regla del motivo los deja en el hilo (A344, M5)
test('T5 la skill de historias no invita a abrir subagentes sin motivo', () => {
  const skill = path.join(__dirname, '..', '..', '..', 'tycon-create-story');
  for (const f of ['workflow.md', 'checklist.md']) {
    const texto = fs.readFileSync(path.join(skill, f), 'utf8');
    assert.doesNotMatch(texto, /UTILIZE SUBPROCESSES|Use research subagents, subprocesses/i, f);
    assert.match(texto, /Motivo: …/, `${f} nombra el motivo`);
  }
});

// 🔴 Falla con: el pedido del verificador sin su «Lo pide:»: el gancho lo cuenta como exploración libre
test('T4 el pedido del verificador de un hallazgo empieza con su «Lo pide:», y el resto no cambia', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-motivo-hallazgo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archivo = path.join(dir, 'h.json');
  fs.writeFileSync(archivo, JSON.stringify({ reviewer: 'tycon-silent-failure-hunter', rule: 'SILENT-C2', file: 'src/a.js', line: 12, summary: 's', author_reason: 'el catch registra' }));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'pipeline.js'), 'verify-finding', '--finding', archivo, '--repo', dir, '--model', 'opus'],
    { encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  assert.strictEqual(r.status, 0, r.stderr);
  const lanzamiento = JSON.parse(r.stdout);
  assert.match(lanzamiento.prompt.split('\n')[0], /^Lo pide: /);
  assert.match(lanzamiento.prompt, /REPRODUCIRLO/, 'el pedido de siempre sigue después');
});
