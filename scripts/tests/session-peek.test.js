#!/usr/bin/env node
/**
 * session-peek.test.js — T-526: preguntarle a una sesión en qué está sin interrumpirla (`coordination.js peek <sesión>`).
 *
 * Lo que no se puede perder: la consulta junta lo que la sesión anotó (su nota de «en qué estoy» y su archivo de estado) con
 * lo que dice su conversación (lo último que dijo y sus últimos pasos, con el que todavía corre); avisa cuando lo anotado
 * quedó viejo frente a lo que hace; de un comando muestra su descripción y nunca el comando; y no escribe nada en ningún
 * lado: ni en el buzón de la oficina (que despierta a la sesión) ni en su estado ni en su conversación.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * HOME: cada caso arma la suya, con su carpeta de estado y una conversación de juguete.
 * stable-data: las horas las fija cada caso; `now` va por parámetro.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PEEK = require(path.join(ROOT, 'scripts', 'lib', 'session-peek.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const SID = '11111111-2222-4333-8444-555555555555';
const CWD = '/tmp/repo--wt-Liebre';
const NOW = Date.parse('2026-12-05T20:00:00.000Z');
const at = (min) => new Date(NOW - min * 60000).toISOString();

const asst = (min, content) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content } });
const result = (min, id) => JSON.stringify({ type: 'user', timestamp: at(min), toolUseResult: { stdout: 'ok' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });

/** Una máquina de juguete con la sesión «Liebre»: su estado, su nota de hace 2 h y una conversación que sigue moviéndose. */
function maquina(t, { nota = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'session-peek-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const sdir = stateDir(home);
  fs.mkdirSync(path.join(sdir, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(sdir, 'sessions', `${SID}.json`), JSON.stringify({
    schema: 1, session: SID, tool: 'claude', name: 'Liebre', sentence: 'Trabaja sin pipeline.', step: null, endAt: null,
    endWithoutHour: null, waitingForOwner: false, waitingFor: null, updatedAt: at(1), pid: null, busy: null,
    workingSince: at(90), lastEventAt: at(1),
  }));
  if (nota) {
    fs.mkdirSync(path.join(sdir, 'doing'), { recursive: true });
    fs.writeFileSync(path.join(sdir, 'doing', `${SID}.json`), JSON.stringify({ text: 'T-900: armar el informe', at: at(120), endAt: '2026-12-05T21:30:00.000Z' }));
  }
  const pdir = path.join(claudeDir(home), 'projects', CWD.replace(/[^A-Za-z0-9-]/g, '-'));
  fs.mkdirSync(pdir, { recursive: true });
  const conv = path.join(pdir, `${SID}.jsonl`);
  fs.writeFileSync(conv, `${[
    JSON.stringify({ type: 'user', timestamp: at(100), cwd: CWD, message: { role: 'user', content: 'Encargo: medí el vigilante del buzón.' } }),
    asst(10, [{ type: 'text', text: 'Ya medí el vigilante. Ahora corro su prueba.' }, { type: 'tool_use', id: 'tb', name: 'Bash', input: { command: 'TOKEN=sk-secreto node prueba.js', description: 'Correr la prueba del vigilante' } }]),
    result(9, 'tb'),
    asst(2, [{ type: 'tool_use', id: 'te', name: 'Edit', input: { file_path: '/tmp/repo--wt-Liebre/scripts/lib/vigilante.js', old_string: 'a', new_string: 'b' } }]),
  ].join('\n')}\n`);
  return { root, home, sdir, conv };
}

/** Todo lo que hay bajo una carpeta, con su tamaño y su fecha: para ver que la consulta no escribió nada. */
function foto(dir) {
  const out = {};
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); const st = fs.statSync(p); if (st.isDirectory()) walk(p); else out[p] = `${st.size}:${st.mtimeMs}`; } };
  walk(dir);
  return out;
}

// Mutación: que peek no lea la conversación (sólo el estado) → «pasos» vacío y sin lo último que dijo → rojo.
// Mutación: que el último paso sin resultado no cuente como corriendo → rojo.
test('T1 Peek_JuntaLoAnotadoYLaConversacion @T-526', (t) => {
  const m = maquina(t);
  const r = PEEK.peek({ home: m.home, query: 'liebre', now: NOW });
  assert.strictEqual(r.problem, undefined, r.problem);
  assert.strictEqual(r.sid, SID);
  assert.strictEqual(r.name, 'Liebre');
  assert.strictEqual(r.anotado.text, 'T-900: armar el informe');
  assert.strictEqual(r.dijo, 'Ya medí el vigilante.');
  const ultimo = r.pasos[r.pasos.length - 1];
  assert.strictEqual(ultimo.corriendo, true, JSON.stringify(r.pasos));
  assert.match(ultimo.texto, /Editar · vigilante\.js/);
  assert.strictEqual(r.pasos[r.pasos.length - 2].corriendo, false);
});

// Mutación: mostrar `input.command` en lugar de `input.description` → aparece el secreto → rojo.
test('T2 Peek_DeUnComandoDiceSuDescripcionYNuncaElComando @T-526', (t) => {
  const m = maquina(t);
  const r = PEEK.peek({ home: m.home, query: 'Liebre', now: NOW });
  const comando = r.pasos.find((p) => /Ejecutar un comando/.test(p.texto));
  assert.ok(comando, JSON.stringify(r.pasos));
  assert.match(comando.texto, /Correr la prueba del vigilante/);
  assert.doesNotMatch(PEEK.peekText(r), /sk-secreto|TOKEN=/);
});

// Mutación: que `viejo` no compare la nota con el último paso (siempre false) → rojo.
test('T3 Peek_AvisaQueLoAnotadoQuedoViejo @T-526', (t) => {
  const m = maquina(t);
  const r = PEEK.peek({ home: m.home, query: 'Liebre', now: NOW });
  assert.strictEqual(r.anotado.viejo, true);
  assert.match(PEEK.peekText(r), /anotado hace 2 h/);
});

// Mutación: que peek escriba algo (una marca de «consultada», un mensaje al buzón) → la foto cambia → rojo.
test('T4 Peek_NoEscribeNada @T-526', (t) => {
  const m = maquina(t);
  const antes = foto(m.root);
  PEEK.peekText(PEEK.peek({ home: m.home, query: 'Liebre', now: NOW }));
  assert.deepStrictEqual(foto(m.root), antes);
});

// Mutación: aceptar cualquier sesión cuando el nombre no aparece → rojo.
test('T5 Peek_NombreDesconocidoDiceLasQueHay @T-526', (t) => {
  const m = maquina(t);
  const r = PEEK.peek({ home: m.home, query: 'Zorro', now: NOW });
  assert.match(r.problem, /Zorro/);
  assert.match(r.problem, /Liebre/);
});

// Mutación: buscar sólo por el nombre anotado en el estado → la pestaña que status muestra por su nombre no aparece → rojo.
test('T7 Peek_EncuentraPorElNombreQueMuestraStatus @ficha-T-2058', (t) => {
  const m = maquina(t);
  const anotado = path.join(m.sdir, 'sessions', `${SID}.json`);
  fs.writeFileSync(anotado, JSON.stringify({ ...JSON.parse(fs.readFileSync(anotado, 'utf8')), name: null }));
  const reg = path.join(claudeDir(m.home), 'sessions');
  fs.mkdirSync(reg, { recursive: true });
  fs.writeFileSync(path.join(reg, '4242.json'), JSON.stringify({ sessionId: SID, pid: process.pid, cwd: CWD, name: 'Pestaña del dueño', status: 'idle' }));
  const r = PEEK.peek({ home: m.home, query: 'pestaña del dueño', now: NOW });
  assert.strictEqual(r.problem, undefined, r.problem);
  assert.strictEqual(r.sid, SID);
  assert.strictEqual(r.name, 'Pestaña del dueño');
});

// 🔴 Falla con: buscar sólo por el nombre anotado cuando la sesión tiene uno anotado y otro distinto en la herramienta
test('T7b Peek_ConDosNombres_CualquieraLaEncuentra @ficha-T-2058', (t) => {
  const m = maquina(t);
  const reg = path.join(claudeDir(m.home), 'sessions');
  fs.mkdirSync(reg, { recursive: true });
  fs.writeFileSync(path.join(reg, '4242.json'), JSON.stringify({ sessionId: SID, pid: process.pid, cwd: CWD, name: 'Pestaña del dueño', status: 'idle' }));
  for (const q of ['Liebre', 'pestaña del dueño']) {
    const r = PEEK.peek({ home: m.home, query: q, now: NOW });
    assert.strictEqual(r.problem, undefined, `${q}: ${r.problem}`);
    assert.strictEqual(r.sid, SID, q);
  }
});

// Mutación: volver a tragar el error de la lista de la herramienta (`catch {}`) → ni la búsqueda fallida ni la consulta
// dicen que faltó la lista → rojo.
test('T7c Peek_SinLaListaDeLaHerramienta_LoDice @ficha-T-2058', (t) => {
  const m = maquina(t);
  const wip = require.resolve(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
  const antes = require.cache[wip];
  require.cache[wip] = { id: wip, filename: wip, loaded: true, exports: { sessionsBySid() { throw new Error('lista rota'); } } };
  t.after(() => { if (antes) require.cache[wip] = antes; else delete require.cache[wip]; });
  const ok = PEEK.peek({ home: m.home, query: 'Liebre', now: NOW });
  assert.strictEqual(ok.sid, SID, ok.problem);
  assert.ok(ok.problems.some((p) => /lista de sesiones de la herramienta \(lista rota\)/.test(p)), ok.problems.join(' | '));
  const mal = PEEK.peek({ home: m.home, query: 'Pestaña del dueño', now: NOW });
  assert.match(mal.problem, /no hay una sesión «Pestaña del dueño».*Ojo: no pude leer la lista de sesiones de la herramienta \(lista rota\)/);
});

// Mutación: sacar el subcomando `peek` de coordination.js → sale con 2 y sin el nombre → rojo.
test('T6 Cli_CoordinationPeek @T-526', (t) => {
  const m = maquina(t, { nota: false });
  const env = { ...process.env, HOME: m.home };
  delete env.TYCON_HOME; delete env.CLAUDE_CONFIG_DIR;
  const ok = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'coordination.js'), 'peek', 'Liebre'], { env, encoding: 'utf8' });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Liebre/);
  assert.match(ok.stdout, /corriendo/);
  const mal = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'coordination.js'), 'peek', 'Zorro'], { env, encoding: 'utf8' });
  assert.strictEqual(mal.status, 1);
});
