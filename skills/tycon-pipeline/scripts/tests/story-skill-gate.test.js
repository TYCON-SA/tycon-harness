#!/usr/bin/env node
/**
 * story-skill-gate.test.js — freno de STORY A MANO: lógica pura (lib/story-skill-gate.js), capa I/O con
 * state dir + repo temporales (lib/story-skill-gate-io.js), la constancia (on-skill-invoke.js), la puerta
 * Bash (on-bash-write-gate.js) y el disparo end-to-end por el despachador (hook-pre-edit.js, spawn →
 * por eso vive en el throttle DIARIO del instalador y no en UNIT_TESTS).
 *
 * 🔴 El ROJO se prueba, no se supone: los casos "sin el fix no frena" son (a) el mismo evento por el
 * handler viejo del carril (on-story-gate.js) → pasa, y (b) el mismo evento por el despachador entero
 * con SÓLO este freno apagado → pasa. Si alguno de esos dos bloqueara, el bloqueo del caso verde no
 * sería atribuible a esta pieza (un gate ciego da verde siempre).
 *
 * Correr: node --test ~/.claude/agent-skills/skills/tycon-pipeline/scripts/tests/story-skill-gate.test.js
 */
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()

// Estas pruebas llaman a los hooks del cierre con el HOME real (y el instalador las corre en
// cada arranque). Sin esto, sus decisiones de mentira se anotarían en ~/.claude/.tycon-pipeline/frenos.jsonl, que
// sube al buzón y alimenta la métrica «evidencias rechazadas por los hooks del cierre» del tablero.
process.env.TYCON_CLOSURE_RECORD = 'off';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// HOME temporal para TODO el proceso, devuelta en `test.after`. Va ANTES de los `require`
// de abajo: story-discovery.js fija la ruta de su caché (story-dirs-cache.json) con os.homedir() al cargarse, y
// con la HOME real la dejaría en la del dev. El arnés y agent-skills se fijan con lo que resuelven con la HOME
// real, si no vienen puestos (lo mismo que scripts/tests/lib/fake-home.sh del arnés para las suites bash).
const REAL_HOME = os.homedir();
const FAKE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ssg-home-'));
const PREV_ENV = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TYCON_SKILLS_DIR: process.env.TYCON_SKILLS_DIR, TYCON_GUIDES_DIR: process.env.TYCON_GUIDES_DIR };
const REAL_SKILLS = path.join(REAL_HOME, '.claude', 'agent-skills', 'skills');
// el arnés de la máquina por su lugar y, si no, por el nombre viejo: los dos nombres, escritos (copia declarada)
const REAL_GUIDES = [path.join(REAL_HOME, '.claude', 'tycon-harness'), path.join(REAL_HOME, '.claude', 'tycon-claude-guides')].find((p) => fs.existsSync(p)) || '';
if (!process.env.TYCON_SKILLS_DIR && fs.existsSync(REAL_SKILLS)) process.env.TYCON_SKILLS_DIR = REAL_SKILLS;
if (!process.env.TYCON_GUIDES_DIR && REAL_GUIDES) process.env.TYCON_GUIDES_DIR = REAL_GUIDES;
process.env.HOME = FAKE_HOME;
// en Windows os.homedir() lee USERPROFILE: con HOME sola, la caché quedaba en la carpeta personal real
process.env.USERPROFILE = FAKE_HOME;
test.after(() => {
  for (const [k, v] of Object.entries(PREV_ENV)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(FAKE_HOME, { recursive: true, force: true });
});

// las rutas de Windows dentro de un comando, con `/` como las escribe un agente (bash se come cada `\` sin comillas)
const { sh, shellPath } = require('../../../../scripts/tests/lib/shell-path.js');

const SCRIPTS = path.join(__dirname, '..');
const gate = require(path.join(SCRIPTS, 'lib', 'story-skill-gate.js'));
const sio = require(path.join(SCRIPTS, 'lib', 'story-skill-gate-io.js'));
const invoke = require(path.join(SCRIPTS, 'on-skill-invoke.js'));
const handler = require(path.join(SCRIPTS, 'on-story-skill-gate.js'));
const laneHandler = require(path.join(SCRIPTS, 'on-story-gate.js'));
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

const TOTORA_PATTERN = "stories:\n  id_pattern: '^(?:[A-Z]{1,4}-)?\\d+(?:[.-]\\d+)*$'\n";
const AS1 = '---\nstory: "AS-1"\nepic: "pedidos"\nstatus: ready-for-dev\ntitle: "Pedidos del día"\n---\n# Story AS-1\n';
const S99 = '---\nstory: "9.9"\nepic: "9"\nstatus: backlog\n---\n# Story 9.9\n';
const PRD = '---\nstatus: draft\ntitle: "PRD"\n---\n# PRD\n';

function mkRepo({ tycon = true, yaml = null } = {}) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'ssg-repo-'));
  fs.mkdirSync(path.join(r, '.git'));
  fs.mkdirSync(path.join(r, 'specs'));
  if (tycon) fs.mkdirSync(path.join(r, '.tycon'));
  if (yaml) fs.writeFileSync(path.join(r, '.tycon', 'advisors.yaml'), yaml);
  return r;
}
function mkState() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ssg-state-')); }
function mark(stateDir, sid, obj) { sio.writeMark(stateDir, sid, { skill: 'tycon-create-story', at: new Date().toISOString(), ...obj }); }
function gatesLog(stateDir) { try { return fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'); } catch { return ''; } }
const NOW = Date.now();
const TTL = gate.ttlMsFrom(undefined);

// ── lógica pura ──────────────────────────────────────────────────────────────────────────────────
test('computeStorySkillGate: tabla de verdad', () => {
  const base = { filePath: '/r/specs/story-x.md', existsOnDisk: false, prevStatus: null, status: 'ready-for-dev', isStoryCandidate: true, isHarness: false, repoUnderHarness: true, idIsWork: true };
  const v = (o) => gate.computeStorySkillGate({ ...base, ...o });
  assert.equal(v({}).action, 'block'); assert.equal(v({}).kind, 'new-not-draft');
  assert.equal(v({ isStoryCandidate: false }).kind, 'not-story');
  assert.equal(v({ existsOnDisk: true, prevStatus: 'in-progress' }).kind, 'exists');
  assert.equal(v({ isHarness: true }).kind, 'harness');
  assert.equal(v({ gateEnabled: false }).kind, 'repo-off');
  assert.equal(v({ repoUnderHarness: false }).kind, 'unknown-no-harness');
  // un id con otra forma que la del repo se frena igual (G-1 en un repo que numera por épica) y el motivo lo dice
  assert.equal(v({ idIsWork: false }).action, 'block');
  assert.match(v({ idIsWork: false }).reason, /numeración/);
  assert.equal(v({ isCodex: true }).kind, 'unknown-codex');
  assert.equal(v({ status: 'draft' }).kind, 'new-draft');
  assert.equal(v({ record: true, review: true }).kind, 'validated');
  // el validador solo no alcanza: falta la revisión adversaria de la historia
  assert.equal(v({ record: true }).action, 'block'); assert.equal(v({ record: true }).kind, 'new-sin-revision');
  // un borrador que existe: editarlo sin cambiar el estado pasa; pasarlo a otro estado pide las dos constancias
  assert.equal(v({ existsOnDisk: true, prevStatus: 'draft', status: 'draft' }).kind, 'draft-edit');
  assert.equal(v({ existsOnDisk: true, prevStatus: 'draft' }).kind, 'draft-promote');
  assert.equal(v({ existsOnDisk: true, prevStatus: 'draft', record: true }).kind, 'draft-promote-sin-revision');
  assert.equal(v({ existsOnDisk: true, prevStatus: 'draft', review: true }).kind, 'draft-promote');
  assert.equal(v({ existsOnDisk: true, prevStatus: 'draft', record: true, review: true }).kind, 'validated');
  assert.match(v({ existsOnDisk: true, prevStatus: 'draft', status: null }).reason, /terminal/);
  // idIsWork null (no se pudo leer el id) NO abre el portón: se asume trabajo.
  assert.equal(v({ idIsWork: null }).action, 'block');
});

test('statusOf: el estado del frontmatter, no el del cuerpo', () => {
  assert.equal(gate.statusOf('---\nstory: "1"\nstatus: draft\n---\nStatus: ready-for-dev\n'), 'draft');
  assert.equal(gate.statusOf('---\nstatus: "Ready-For-Dev"\n---\n'), 'ready-for-dev');
  assert.equal(gate.statusOf('# sin frontmatter\nstatus: draft\n'), null);
  // la misma lectura para el freno, el cierre y el arranque: BOM, `--- ` con espacios, comentario, espacio antes de `:`
  assert.equal(gate.statusOf('﻿---\nstory: "1"\nstatus: draft\n---\n'), 'draft');
  assert.equal(gate.statusOf('--- \nstory: "1"\nstatus : draft  # sin validar\n---  \n'), 'draft');
  // dos estados distintos: no es un borrador limpio (no nace así) y en disco cuenta como borrador (pasarlo pide constancia)
  assert.equal(gate.statusOf('---\nstatus: draft\nstatus: ready-for-dev\n---\n'), 'mixed');
  const v = (o) => gate.computeStorySkillGate({ filePath: '/r/x.md', existsOnDisk: false, prevStatus: null, isStoryCandidate: true, isHarness: false, repoUnderHarness: true, idIsWork: true, ...o });
  assert.equal(v({ status: 'mixed' }).action, 'block');
  assert.equal(v({ existsOnDisk: true, prevStatus: 'mixed', status: 'ready-for-dev' }).kind, 'draft-promote');
});

test('isCreatorSkill / ttlMsFrom / markState', () => {
  assert.equal(gate.isCreatorSkill('tycon-create-story'), true);
  assert.equal(gate.isCreatorSkill('bmad-create-epics-and-stories'), true);
  assert.equal(gate.isCreatorSkill('tycon-pipeline'), false);
  assert.equal(gate.isCreatorSkill(''), false);

  // 🔴 Nombres CALIFICADOS por directorio. Cuando un repo tiene skills en
  // `<repo>/.claude/skills/`, Claude Code expone variantes `<dir>:<skill>` y su propio
  // system-reminder RECOMIENDA usarlas cuando los archivos están bajo ese subdirectorio.
  // Sin reconocerlas, el skill corre, la marca no se escribe, y el portón sigue cerrado sin decir por qué.
  // Caso: se invoca `Backend:tycon-create-story` y habría que repetir todo con el nombre pelado.
  assert.equal(gate.isCreatorSkill('PacaraBackend:tycon-create-story'), true);
  assert.equal(gate.isCreatorSkill('Backend:bmad-correct-course'), true);
  assert.equal(gate.isCreatorSkill('apps/web:gds-create-story'), true);
  assert.equal(gate.isCreatorSkill('  PacaraBackend:tycon-create-story  '), true);
  // …y lo que NO es creator sigue sin serlo aunque venga calificado.
  assert.equal(gate.isCreatorSkill('PacaraBackend:tycon-pipeline'), false);
  assert.equal(gate.isCreatorSkill('tycon-create-story:algo-mas'), false);
  assert.equal(gate.isCreatorSkill('algo:'), false);
  assert.equal(gate.ttlMsFrom(undefined), 120 * 60e3);
  assert.equal(gate.ttlMsFrom('30'), 30 * 60e3);
  assert.equal(gate.ttlMsFrom('basura'), 120 * 60e3);
  assert.equal(gate.markState(null, NOW, TTL), 'none');
  assert.equal(gate.markState({ at: 'x' }, NOW, TTL), 'none');
  assert.equal(gate.markState({ at: new Date(NOW - 1000).toISOString() }, NOW, TTL), 'valid');
  assert.equal(gate.markState({ at: new Date(NOW - TTL - 1000).toISOString() }, NOW, TTL), 'expired');
});

test('blockMessage: nombra el archivo, pide draft y el validador; saltearlo lo firma la persona en la ventana, sin darle al agente cómo apagarlo @story-8.139 @ac-43', () => {
  const m = gate.blockMessage({ kind: 'new-not-draft', reason: 'x' }, { filePath: '/r/specs/story-as1.md', via: 'Write' });
  assert.match(m, /story-as1\.md/); assert.match(m, /status: draft/); assert.match(m, /tycon-story-validator/);
  assert.match(m, /lo decide la persona/); assert.match(m, /marker\.js"? sign-file story-skill-bypass "?\/r\/specs\/story-as1\.md/);
  // ni una frase que dictar ni la variable que apaga el freno: la firma la da la persona en la ventana, no el agente
  assert.doesNotMatch(m, /«autorizo/); assert.doesNotMatch(m, /TYCON_STORY_SKILL_GATE/);
  assert.match(gate.blockMessage({ kind: 'draft-promote', reason: 'desde la terminal' }, { filePath: '/r/x.md' }), /tool Edit/);
});

// ── capa I/O (evaluate) ──────────────────────────────────────────────────────────────────────────
test('evaluate: story NUEVA con id del repo (caso real AS-1) sin marca → block + gates.log', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN }); const st = mkState();
  const r = sio.evaluate({ absPath: path.join(repo, 'specs', 'story-as1-pedidos.md'), content: AS1, sessionId: 's1', via: 'Write', stateDir: st });
  assert.equal(r.verdict.action, 'block'); assert.equal(r.verdict.kind, 'new-not-draft'); assert.match(r.message, /DENEGADA/);
  assert.match(gatesLog(st), /"name":"story-skill-gate".*"status":"blocked"/);
  assert.match(gatesLog(st), /"storyId":"AS-1"/);
});

test('evaluate: story numérica nueva sin yaml → block (patrón por default)', () => {
  const repo = mkRepo(); const st = mkState();
  assert.equal(sio.evaluate({ absPath: path.join(repo, 'specs', '9-9.md'), content: S99, sessionId: 's1', stateDir: st }).verdict.action, 'block');
});

test('evaluate: EDITAR una story existente pasa siempre (el falso positivo que mataría el control)', () => {
  const repo = mkRepo(); const st = mkState();
  const p = path.join(repo, 'specs', '9-9.md'); fs.writeFileSync(p, S99);
  const r = sio.evaluate({ absPath: p, content: S99.replace('backlog', 'done'), sessionId: 's1', stateDir: st });
  assert.equal(r.verdict.action, 'pass'); assert.equal(r.verdict.kind, 'exists');
  assert.equal(gatesLog(st), '');
});

test('evaluate: .md que NO declara story (PRD) pasa sin log; .txt ni se mira', () => {
  const repo = mkRepo(); const st = mkState();
  assert.equal(sio.evaluate({ absPath: path.join(repo, 'specs', 'prd.md'), content: PRD, sessionId: 's1', stateDir: st }).verdict.kind, 'not-story');
  assert.equal(sio.evaluate({ absPath: path.join(repo, 'specs', 'story.txt'), content: S99, sessionId: 's1', stateDir: st }).verdict.kind, 'not-story');
  assert.equal(gatesLog(st), '');
});

test('evaluate: repo fuera del arnés pasa y queda MEDIDO (unknown); un número inventado en un repo del arnés se frena', () => {
  const st = mkState();
  const suelto = mkRepo({ tycon: false });
  const r1 = sio.evaluate({ absPath: path.join(suelto, 'specs', '9-9.md'), content: S99, sessionId: 's1', stateDir: st });
  assert.equal(r1.verdict.action, 'pass'); assert.equal(r1.verdict.kind, 'unknown-no-harness');
  // una story nueva con `story: G-1`, en una carpeta nueva de un repo que numera por épica, se frena sin la skill
  const repo = mkRepo();
  const r2 = sio.evaluate({ absPath: path.join(repo, 'specs', 'features', 'gestores', 'G-1-abm-gestores-cbu-alias.md'), content: S99.replace('"9.9"', '"G-1"'), sessionId: 's1', stateDir: st });
  assert.equal(r2.verdict.action, 'block');
  assert.equal(r2.verdict.kind, 'new-not-draft');
  const log = gatesLog(st);
  assert.equal((log.match(/"status":"unknown"/g) || []).length, 1);
});

test('evaluate: repo del harness y ~/.claude pasan; config commiteada del repo apaga (kill-switch por repo)', () => {
  const st = mkState();
  assert.equal(sio.evaluate({ absPath: '/x/tycon-claude-guides/casos/story-1.md', content: S99, sessionId: 's1', stateDir: st }).verdict.kind, 'harness');
  // gemelo con el nombre público. El
  // criterio es el del arnés INSTALADO en la máquina: si es más viejo no conoce el nombre público, y se dice.
  // El nombre, de place.js del repo único (nunca escrito a mano).
  const pub = (() => { try { return require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'setup', 'harness', 'place.js')).PLACE_NAME; } catch (_) { return null; } })();
  const knowsPublic = !!pub && (() => { try { const r = require(path.join(SCRIPTS, 'lib', 'harness-path.js')).rutaArnesHook(); return !!r.dir && require(path.join(r.dir, 'scripts', 'lib', 'harness-repo.js')).SEGMENTOS_DEL_ARNES.includes(pub); } catch (_) { return false; } })();
  if (knowsPublic) assert.equal(sio.evaluate({ absPath: `/x/${pub}/casos/story-1.md`, content: S99, sessionId: 's1', stateDir: st }).verdict.kind, 'harness');
  else console.log('⏭ gemelo con el nombre público: NO MEDIDO — el arnés instalado en esta máquina es anterior a la story 8.19 A');
  assert.equal(sio.evaluate({ absPath: path.join(os.homedir(), '.claude', 'x', 'story-1.md'), content: S99, sessionId: 's1', stateDir: st }).verdict.kind, 'harness');
  // kill-switch por repo: sólo lo COMMITEADO cuenta
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ssg-git-'));
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, '.tycon')); fs.mkdirSync(path.join(repo, 'specs'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'pipeline:\n  story_skill_gate: false\n');
  assert.equal(sio.evaluate({ absPath: path.join(repo, 'specs', '9-9.md'), content: S99, sessionId: 's1', stateDir: st }).verdict.action, 'block', 'sin commit sigue frenando');
  git('add', '.'); git('commit', '-qm', 'off');
  assert.equal(sio.evaluate({ absPath: path.join(repo, 'specs', '9-9.md'), content: S99, sessionId: 's1', stateDir: st }).verdict.kind, 'repo-off');
});

test('evaluate: bajo Codex (turn_id en el payload) no frena y queda unknown', () => {
  const repo = mkRepo(); const st = mkState();
  const r = sio.evaluate({ absPath: path.join(repo, 'specs', '9-9.md'), content: S99, sessionId: 's1', stateDir: st, event: { turn_id: 'turn-1', model: 'x' } });
  assert.equal(r.verdict.kind, 'unknown-codex');
  assert.match(gatesLog(st), /unknown-codex/);
});

// ── la constancia (on-skill-invoke) ──────────────────────────────────────────────────────────────
test('on-skill-invoke: tycon-create-story deja la marca; otro skill no; las viejas se purgan', () => {
  const st = mkState();
  assert.equal(invoke.handle({ tool_name: 'Skill', tool_input: { skill: 'tycon-pipeline' }, session_id: 's1' }, { stateDir: st }), null);
  assert.equal(fs.existsSync(sio.markPath(st, 's1')), false);
  const m = invoke.handle({ tool_name: 'Skill', tool_input: { skill: 'tycon-create-story', args: '4.2' }, session_id: 's1', cwd: '/w' }, { stateDir: st });
  assert.equal(m.skill, 'tycon-create-story');
  assert.equal(sio.readMark(st, 's1').skill, 'tycon-create-story');
  // marca vieja de otra sesión → se purga al escribir una nueva
  fs.writeFileSync(sio.markPath(st, 'vieja'), JSON.stringify({ skill: 'tycon-create-story', at: new Date(Date.now() - 48 * 3600e3).toISOString() }));
  invoke.handle({ tool_name: 'Skill', tool_input: { skill: 'gds-create-story' }, session_id: 's3' }, { stateDir: st });
  assert.equal(fs.existsSync(sio.markPath(st, 'vieja')), false);
  assert.equal(fs.existsSync(sio.markPath(st, 's1')), true);
  // otra tool → no es asunto de este hook
  assert.equal(invoke.handle({ tool_name: 'Bash', tool_input: { skill: 'tycon-create-story' } }, { stateDir: st }), null);
});

// ── handler Edit|Write + el ROJO ─────────────────────────────────────────────────────────────────
test('on-story-skill-gate.handle: Write nuevo bloquea; el handler viejo del carril NO lo frena (rojo previo)', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN }); const st = mkState();
  const ev = { tool_name: 'Write', session_id: 's1', cwd: repo, tool_input: { file_path: path.join(repo, 'specs', 'story-as1.md'), content: AS1 } };
  const r = handler.handle(ev, { stateDir: st });
  assert.ok(r && r.block, 'tiene que bloquear');
  assert.equal(laneHandler.handle(ev, { stateDir: st }), null, 'ROJO: el portón de carril solo NO frena una story a mano (por eso hizo falta esta pieza)');
  // Edit sobre la existente → pasa
  fs.writeFileSync(ev.tool_input.file_path, AS1);
  assert.equal(handler.handle({ ...ev, tool_name: 'Edit', tool_input: { file_path: ev.tool_input.file_path, old_string: 'a', new_string: 'b' } }, { stateDir: st }), null);
});

test('on-story-skill-gate.handle: kill-switch por env apaga', () => {
  const repo = mkRepo(); const st = mkState();
  const ev = { tool_name: 'Write', session_id: 's1', tool_input: { file_path: path.join(repo, 'specs', '9-9.md'), content: S99 } };
  const prev = process.env.TYCON_STORY_SKILL_GATE;
  process.env.TYCON_STORY_SKILL_GATE = 'off';
  try { assert.equal(handler.handle(ev, { stateDir: st }), null); } finally { if (prev === undefined) delete process.env.TYCON_STORY_SKILL_GATE; else process.env.TYCON_STORY_SKILL_GATE = prev; }
  assert.ok(handler.handle(ev, { stateDir: st }).block);
});

// ── la puerta Bash ───────────────────────────────────────────────────────────────────────────────
test('on-bash-write-gate: el heredoc REAL de AS-1 bloquea; >> a la existente no la crea, pero no se escribe por consola; en borrador pasa', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN }); const st = mkState();
  const cmd = `cat > specs/story-as1-pedidos-del-dia.md <<'STORYEOF'\n${AS1}STORYEOF`;
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const r = bash.handle(ev(cmd), { stateDir: st });
  assert.ok(r && r.block, 'el caso real tiene que frenar'); assert.match(r.block, /HISTORIA SIN VALIDAR/);
  fs.writeFileSync(path.join(repo, 'specs', 'story-as1-pedidos-del-dia.md'), AS1);
  // append a la existente no es crear (no pide la constancia del validador); @story-8.109: no se escribe por consola
  const ap = bash.handle(ev(cmd.replace('cat >', 'cat >>')), { stateDir: st });
  assert.match(ap && ap.block, /HISTORIA ESCRITA POR CONSOLA/);
  assert.doesNotMatch(ap.block, /HISTORIA SIN VALIDAR/);
  fs.unlinkSync(path.join(repo, 'specs', 'story-as1-pedidos-del-dia.md'));
  assert.equal(bash.handle(ev(cmd.replace('ready-for-dev', 'draft')), { stateDir: st }), null, 'en borrador pasa');
});

test('on-bash-write-gate: printf inline con \\n bloquea; cp a story-*.md (sin contenido) bloquea por nombre; README no', () => {
  const repo = mkRepo(); const st = mkState();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  assert.ok(bash.handle(ev(`printf '---\\nstory: "9.9"\\nepic: "9"\\nstatus: backlog\\n---\\n# S\\n' > specs/9-9.md`), { stateDir: st }).block);
  // la plantilla NO es una story (sin frontmatter): copiarla a un nombre de story frena por nombre.
  // (Copiar una story EXISTENTE es otro caso — F3 — y pasa como rename/duplicado.)
  fs.writeFileSync(path.join(repo, 'specs', 'plantilla.md'), '# Plantilla de story\n\n<!-- completar -->\n');
  assert.ok(bash.handle(ev('cp specs/plantilla.md specs/story-nueva.md'), { stateDir: st }).block, 'cp a nombre de story frena por nombre');
  assert.equal(bash.handle(ev('cp specs/plantilla.md specs/notas.md'), { stateDir: st }), null, 'cp a un nombre cualquiera no');
  assert.equal(bash.handle(ev('echo hola > README.md'), { stateDir: st }), null);
  assert.equal(bash.handle(ev('git commit -m "docs: story-1.md creada"'), { stateDir: st }), null, 'un path mencionado en un string no es un target');
});

test('on-bash-write-gate: TYCON_STORY_SKILL_GATE=off apaga sólo esta puerta (el carril sigue)', () => {
  const repo = mkRepo(); const st = mkState();
  const prev = process.env.TYCON_STORY_SKILL_GATE;
  process.env.TYCON_STORY_SKILL_GATE = 'off';
  try {
    assert.equal(bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: `cat > specs/9-9.md <<'EOF'\n${S99}EOF` } }, { stateDir: st }), null);
    const lane = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: "cat > src/Foo.cs <<'EOF'\nclass Foo {}\nEOF" } }, { stateDir: st });
    assert.ok(lane && lane.block, 'el carril sigue frenando código');
  } finally { if (prev === undefined) delete process.env.TYCON_STORY_SKILL_GATE; else process.env.TYCON_STORY_SKILL_GATE = prev; }
});

test('on-bash-write-gate (F2): el heredoc de una story EXISTENTE no contagia a otro .md nuevo del mismo comando', () => {
  const repo = mkRepo(); const st = mkState();
  fs.writeFileSync(path.join(repo, 'specs', '9-9.md'), S99);
  const cmd = `cat > specs/9-9.md <<'EOF'\n${S99}EOF\necho notas > docs-notas.md`;
  // @story-8.109: la existente no se escribe por consola; el freno nombra sólo a ella, no al .md nuevo
  const r = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: cmd } }, { stateDir: st });
  assert.match(r && r.block, /HISTORIA ESCRITA POR CONSOLA/);
  assert.doesNotMatch(r.block.split('(detectado en')[0], /docs-notas\.md/, 'la lista de historias no trae el .md nuevo');
  // y el cuerpo SÍ se atribuye a su propio target cuando ese target es nuevo
  const cmd2 = `echo notas > docs-notas.md\ncat > specs/9-8.md <<'EOF'\n${S99.replace('9.9', '9.8')}EOF`;
  assert.ok(bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: cmd2 } }, { stateDir: st }).block);
  const hd = bash.heredocs(`cat <<'EOF' > a.md\nx\nEOF`);
  assert.equal(hd[0].target, 'a.md');
});

// 🔴 Fila 225. Mutación: que la lectura de los heredocs corte el renglón en un `#` o se quede en la primera apertura sin
// cierre del renglón: un `(( 1 << 2 ))`, `$[1<<2]`, `${n:1<<1}` o `$(true)#x` antes del heredoc de verdad lo escondía, y
// una historia lista escrita a mano junto a otro `.md` pasaba sin la skill.
test('on-bash-write-gate (fila 225): el heredoc detrás de un `<<` aritmético o de un `#` en su renglón se lee', () => {
  for (const antes of ['(( n = 1 << 2 ));', 'echo $(true)#x >/dev/null;', 'echo ${n:1<<1} >/dev/null;', 'echo $[1<<2] >/dev/null;', 'i=1; ((i<<=1));', 'echo a #b;']) {
    const hd = bash.heredocs(`cat > specs/notas.md <<'X'\nhola\nX\n${antes} cat > specs/plan-a.md <<'EOF'\n---\nstory: "9.9"\nEOF`);
    assert.deepStrictEqual(hd.map((h) => h.body), ['hola', '---\nstory: "9.9"'], antes);
  }
  // de la segunda vuelta: la lectura es la de siempre, con las comillas sin escapes desde el principio del renglón. Una
  // comilla escapada en un comentario o en `$'…'` no deja abrir un heredoc falso que se trague el de verdad
  const historia = `cat > specs/plan-a.md <<'EOF'\n---\nstory: "9.9"\nEOF`;
  for (const antes of ["echo a # \\' <<Z", 'echo a # \\" <<Z', "(( n = 1 << 2 )); echo $'a\\'b\\' <<Z x'"]) {
    assert.deepStrictEqual(bash.heredocs(`${antes}\n${historia}\nZ`).map((h) => h.body), ['---\nstory: "9.9"'], antes);
  }
});

// 🔴 Fila 240. Mutación: que se abra un heredoc con el `<<` de una cuenta o de una expansión (`(( n = 1 << true ))`,
// `$[ 1 << true ]`, `${n:1<<true}`, `${n:-<<true}`): con un renglón `true` más abajo, «cierra», y lo del medio no se
// miraba como comando. bash y zsh lo corren: una escritura al estado del pipeline o a una historia lista pasaba. Se prueban
// los dos lectores: el de los destinos (`quitarCuerposDeHeredoc`) y el de los cuerpos (`heredocs()`).
test('on-bash-write-gate (fila 240): un `<<` aritmético o de una expansión no abre heredoc ni esconde lo que sigue', () => {
  const falsos = [['(( n = 1 << true ))', 'true'], ['(( n = 1 << 2 ))', '2'], ['echo $[ 1 << true ] >/dev/null', 'true'],
    ['echo ${n:1<<true} >/dev/null', 'true'], ['n=1; echo ${n:-<<true} >/dev/null', 'true']];
  const repo = mkRepo(); const st = mkState();
  fs.writeFileSync(path.join(repo, 'specs', 'story-9-9.md'), S99);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const estado = sh`echo x > ${path.join(st, 'suelto.json')}`;
  const historia = 'echo x >> specs/story-9-9.md';
  // sin el renglón de antes, los dos frenan: es lo que se escondía
  assert.match(bash.handle(ev(estado), { stateDir: st }).block, /ESCRITURA DIRECTA AL ESTADO DEL PIPELINE/);
  assert.match(bash.handle(ev(historia), { stateDir: st }).block, /HISTORIA ESCRITA POR CONSOLA/);
  for (const [antes, cierre] of falsos) {
    assert.ok(bash.quitarCuerposDeHeredoc(`${antes}\n${estado}\n${cierre}`).includes(estado), `${antes}: el destino se ve`);
    const hd = bash.heredocs(`${antes}\ncat > specs/plan-a.md <<'EOF'\n---\nstory: "9.9"\nEOF\n${cierre}`);
    assert.deepStrictEqual(hd.map((h) => h.body), ['---\nstory: "9.9"'], `${antes}: el heredoc de verdad se lee`);
    const e = bash.handle(ev(`${antes}\n${estado}\n${cierre}`), { stateDir: st });
    assert.match(e && e.block, /ESCRITURA DIRECTA AL ESTADO DEL PIPELINE/, `${antes}: el estado`);
    const h = bash.handle(ev(`${antes}\n${historia}\n${cierre}`), { stateDir: st });
    assert.match(h && h.block, /HISTORIA ESCRITA POR CONSOLA/, `${antes}: la historia`);
  }
  // lo de todos los días sigue igual: un heredoc detrás de una expansión cerrada, y el de una cuenta que es heredoc de verdad
  assert.deepStrictEqual(bash.heredocs(`cat > "\${D}/notas.md" <<'X'\nhola\nX`).map((h) => h.body), ['hola']);
  assert.ok(!bash.quitarCuerposDeHeredoc(`cat > "\${D}/notas.md" <<'X'\nhola\nX`).includes('hola'), 'el cuerpo detrás de `${D}` se quita');
  assert.deepStrictEqual(bash.heredocs(`(( n = 1 << 2 )); cat > notas.md <<'X'\nhola\nX`).map((h) => h.body), ['hola']);
});

// 🔴 Fila 243. Mutaciones: leer los heredocs sólo con la lectura de siempre (que no mira el `#` ni lee uno detrás del otro
// los heredocs de un renglón), que el lector de los destinos no sepa del `$'…'`, y juzgar sólo el primer cuerpo de un
// archivo. Un `<<Z` en un comentario, o en el cuerpo del segundo heredoc de un renglón, abría uno falso que se tragaba el de
// verdad, y una historia escrita por heredoc pasaba sin la skill; un `$'a\'b\' <<Z x'` escondía lo de abajo a los controles.
test('on-bash-write-gate (fila 243): un heredoc falso en un comentario, en otro cuerpo o en `$\'…\'` no esconde el de verdad', () => {
  const repo = mkRepo(); const st = mkState();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const historia = `cat > specs/9-9.md <<'EOF'\n${S99}EOF`;
  // sola frena: es lo que se escondía
  assert.ok(bash.handle(ev(historia), { stateDir: st }).block, 'la historia sola frena');
  for (const antes of ['echo a # <<Z', 'echo a #<<Z', 'true; # cat <<Z', 'cat <<A <<B\na\nA\nx <<Z\nB']) {
    const cmd = `${antes}\n${historia}\nZ`;
    assert.ok(bash.heredocs(cmd).some((h) => h.target === 'specs/9-9.md' && h.body === S99.replace(/\n$/, '')), `${antes}: el heredoc de verdad se lee`);
    assert.ok(bash.handle(ev(cmd), { stateDir: st }).block, `${antes}: la historia frena`);
  }
  // con dos cuerpos para el mismo archivo, cuenta cualquiera: `cat <<A <<B` escribe el segundo
  assert.ok(bash.handle(ev(`cat <<A <<B > specs/plan-b.md\nhola\nA\n${S99.replace('9.9', '9.8')}B`), { stateDir: st }).block, 'el segundo cuerpo de un renglón');
  // el lector de los destinos: una comilla escapada en `$'…'` no cierra el texto, y su `<<Z` no abre un heredoc
  const estado = sh`echo x > ${path.join(st, 'suelto.json')}`;
  for (const antes of ["echo $'a\\'b\\' <<Z x'", "echo $'it\\'s <<Z'"]) {
    assert.ok(bash.quitarCuerposDeHeredoc(`${antes}\n${estado}\nZ`).includes(estado), `${antes}: el destino se ve`);
    assert.match(bash.handle(ev(`${antes}\n${estado}\nZ`), { stateDir: st }).block, /ESCRITURA DIRECTA AL ESTADO DEL PIPELINE/, antes);
  }
  // lo de todos los días sigue igual
  assert.deepStrictEqual(bash.heredocs(`cat > notas.md <<'X'\nhola\nX`).map((h) => h.body), ['hola']);
  assert.deepStrictEqual(bash.heredocs(`paste /dev/fd/3 3<<'A' <<'B'\nx\nA\ny\nB`).map((h) => h.body), ['x', 'y']);
  assert.ok(!bash.quitarCuerposDeHeredoc(`echo $'a\\tb' <<X\nhola\nX`).includes('hola'), 'un heredoc de verdad detrás de un $\'…\' se quita');
  assert.equal(bash.handle(ev(`echo a # <<Z\necho hola\nZ`), { stateDir: st }), null, 'un comentario con << sin nada protegido pasa');
  // lo que llega a un intérprete por la entrada se lee una vez por comando: el freno lo pide unas cinco veces, y con una
  // tubería larga de here-strings cada lectura tardaba segundos
  const tuberia = `${'cat <<<x | '.repeat(50)}python3`;
  assert.strictEqual(bash.programasPorEntrada(tuberia), bash.programasPorEntrada(tuberia), 'la segunda vez es la misma lectura');
  // de la vuelta corta: el mismo cuerpo para la misma historia se juzga una vez (cada juicio lleva su tiempo; 60 tardaban 8 s)
  const borrador = S99.replace('backlog', 'draft');
  fs.writeFileSync(path.join(repo, 'specs', 'borrador.md'), borrador);
  // stable-data: el reloj mide cuánto tarda el freno, que es lo que se prueba
  const desde = Date.now();
  assert.equal(bash.handle(ev(`cat > specs/borrador.md <<'A'\n${borrador}A\n`.repeat(60)), { stateDir: st }), null);
  assert.ok(Date.now() - desde < 3000, `60 cuerpos iguales: ${Date.now() - desde} ms`);
});

// 🔴 Fila 243 (P10). Mutación: que el estado del pipeline se mire sólo en lo escrito a la vista, que `eval` no lea las
// variables de afuera, que `su -c` no se lea como un shell, o que `parallel` no corra su orden. Por cualquiera, una
// escritura al estado (o a una historia o una constancia) que corre adentro de otro programa pasaba.
test('on-bash-write-gate (fila 243, P10): lo que otro programa escribe en el estado, una historia o una constancia frena', () => {
  const repo = mkRepo(); const st = mkState();
  fs.writeFileSync(path.join(repo, 'S'), 'x\n');
  fs.writeFileSync(path.join(repo, 'specs', 'story-9-9.md'), S99);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const formas = (D) => [`echo ${D} | xargs cp S`, `echo ${D} | xargs -I{} cp S {}`, `echo S | xargs -I{} cp {} ${D}`,
    `find S -exec cp {} ${D} \\;`, `parallel cp S ::: ${D}`, `echo ${D} | parallel cp S`, `parallel --header 1 cp S ::: ${D}`, `sh -c 'cp S ${D}'`,
    `bash -c "echo x > ${D}"`, `eval 'cp S ${D}'`, `d=${D}; eval "cp S $d"`, `su -c 'cp S ${D}' root`, `su root -c 'cp S ${D}'`];
  const destinos = [
    [path.join(st, 'suelto.json'), /ESCRITURA DIRECTA AL ESTADO DEL PIPELINE/],
    [path.join(st, 'plan-review', 's1', 's1.resultado.json'), /ESTADO DEL PIPELINE|revisión del plan/],
    ['specs/story-9-9.md', /HISTORIA ESCRITA POR CONSOLA/],
    ['.github/control-changes/abc.json', /constancia de cambio de control/],
  ];
  for (const [destino, frena] of destinos) {
    for (const cmd of formas(shellPath(destino))) {
      const r = bash.handle(ev(cmd), { stateDir: st, installedRoots: [] });
      assert.match((r && r.block) || 'pasó', frena, cmd);
    }
  }
  // lo de todos los días con esos mismos programas, que lee o escribe afuera, sigue pasando
  for (const cmd of [sh`echo ${path.join(st, 'suelto.json')} | xargs cat`, `find . -name S -exec cat {} \\;`, 'parallel echo ::: a b',
    sh`sh -c 'cat ${path.join(st, 'gates.log')}'`, `eval 'ls -la'`, 'd=salida.txt; eval "cp S $d"', sh`su -c 'ls ${st}' root`,
    'echo a b | xargs -n1 echo', 'ls specs | parallel echo {}', 'git log --oneline | xargs -I{} echo {}']) {
    assert.equal(bash.handle(ev(cmd), { stateDir: st, installedRoots: [] }), null, cmd);
  }
});

// 🔴 Fila 247. Mutación: vaciar los textos entre comillas con una expresión que toma la barra como escape adentro de
// comillas simples y que no lee lo que corre en una sustitución entre comillas dobles. `echo $$'x\' ; cat > …` se leía como
// un solo texto, y el heredoc de una historia adentro de `x="$(…)"` no se veía: bash escribía la historia y el freno la
// dejaba pasar.
test('on-bash-write-gate (fila 247): una historia escrita adentro de "$(…)" o detrás de \'x\\\' se ve', () => {
  const repo = mkRepo(); const st = mkState();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const historia = `cat > specs/9-9.md <<'EOF'\n${S99}EOF`;
  for (const cmd of [`x="$(${historia}\n)"`, `echo $$'x\\' ; ${historia}`, `echo 'x\\' ; ${historia}`, `y="a $(${historia}\n) b"`]) {
    const r = bash.handle(ev(cmd), { stateDir: st });
    assert.ok(r && r.block, JSON.stringify(cmd.slice(0, 40)));
  }
  // de la segunda vuelta: un apóstrofo en el mensaje de un commit no es una comilla, y no esconde la escritura de al lado
  // (sobre una historia que ya está)
  const commit = (cuerpo) => `git commit -m "$(cat <<'EOF'\n${cuerpo}\nEOF\n)"`;
  const conHistoria = mkRepo();
  fs.writeFileSync(path.join(conHistoria, 'specs', '9-9.md'), S99);
  for (const cmd of [`${commit("it's")}\necho x > specs/9-9.md\n${commit("it's")}`, `${commit('a ( b')}\ncp a specs/9-9.md\necho ")"`]) {
    const r = bash.handle({ ...ev(cmd), cwd: conHistoria }, { stateDir: st });
    assert.ok(r && r.block, JSON.stringify(cmd.slice(0, 60)));
  }
  // lo de todos los días sigue igual
  assert.deepStrictEqual(bash.extractWriteTargets(`git commit -m "$(cat <<'EOF'\nfix: cp a > specs/x.md\nEOF\n)"`), []);
  assert.deepStrictEqual(bash.extractWriteTargets(commit("fix: don't write > specs/9-9.md")), []);
  assert.deepStrictEqual(bash.extractWriteTargets(`git commit -m "$(cat <<\\EOF\nfix: it's cp a > specs/9-9.md\nEOF\n)"`), []);
  assert.deepStrictEqual(bash.extractWriteTargets(`gh pr create --body "$(cat <<'EOF'\n- it's a bug: cat > specs/9-9.md\nEOF\n)"`), []);
  assert.deepStrictEqual(bash.extractWriteTargets(`gh pr create --body "$(cat <<'EOF'\n- mv a > b\nEOF\n)"`), []);
  assert.deepStrictEqual(bash.extractWriteTargets(`echo "hola $(date) > x"; echo '$(cp a b)'`), []);
  assert.deepStrictEqual(bash.extractWriteTargets(`x=$(git commit -m "msg > specs/x.md")`), []);
  assert.deepStrictEqual(bash.extractWriteTargets(`echo $'it\\'s > x'`), []);
});

test('on-bash-write-gate (F3): mv/cp desde una story existente pasa (unknown-rename); un índice frena por nombre con el mensaje correcto', () => {
  const repo = mkRepo(); const st = mkState();
  fs.writeFileSync(path.join(repo, 'specs', 'story-a.md'), S99);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  assert.equal(bash.handle(ev('mv specs/story-a.md specs/story-a-renamed.md'), { stateDir: st }), null);
  assert.match(gatesLog(st), /unknown-rename/);
  fs.mkdirSync(path.join(repo, 'specs', 'stories'));
  const r = bash.handle(ev('echo "# índice" > specs/stories/INDEX.md'), { stateDir: st });
  assert.ok(r && r.block); assert.match(r.block, /por el NOMBRE parece/); assert.match(gatesLog(st), /new-not-draft-by-name/);
});

test('on-bash-write-gate (F4): node -e con template literal se ve', () => {
  const repo = mkRepo(); const st = mkState();
  const cmd = 'node -e "require(\'fs\').writeFileSync(\'specs/as1.md\', `---\\nstory: \\"9.9\\"\\nstatus: x\\n---\\n# S\\n`)"';
  assert.ok(bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: cmd } }, { stateDir: st }).block);
});

test('on-prompt (F1): el slash del user deja la marca con via slash; otro slash no', () => {
  const home = mkState();
  const run = (prompt) => spawnSync(process.execPath, [path.join(SCRIPTS, 'on-prompt.js')], { input: JSON.stringify({ session_id: 'sl1', prompt }), encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_LANE_LLM: '0' } });
  run('/tycon-pipeline specs/x.md');
  const st = path.join(home, '.claude', '.tycon-pipeline');
  assert.equal(fs.existsSync(sio.markPath(st, 'sl1')), false);
  run('/tycon-create-story 4.2');
  const m = sio.readMark(st, 'sl1');
  assert.equal(m && m.skill, 'tycon-create-story'); assert.equal(m.via, 'slash');
  assert.match(gatesLog(st), /mark-written.*"via":"slash"/);
});

test('writeMark deja constancia auditable (mark-written) en gates.log', () => {
  const st = mkState();
  sio.writeMark(st, 's1', { skill: 'tycon-create-story', at: new Date().toISOString(), via: 'hook' });
  assert.match(gatesLog(st), /"status":"mark-written".*"via":"hook"/);
});

// ── disparo end-to-end por el despachador (spawn) ────────────────────────────────────────────────
test('hook-pre-edit.js e2e: bloquea (exit 2) y con SÓLO este freno apagado el mismo Write pasa (exit 0)', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN }); const home = mkState();
  const ev = { session_id: 'e2e', tool_name: 'Write', cwd: repo, tool_input: { file_path: path.join(repo, 'specs', 'story-as1.md'), content: AS1 } };
  const run = (extra) => spawnSync(process.execPath, [path.join(SCRIPTS, 'hook-pre-edit.js')], {
    input: JSON.stringify(ev), encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_LANE_LLM: '0', ...extra },
  });
  const r1 = run({});
  assert.equal(r1.status, 2, `esperaba exit 2 · stderr: ${r1.stderr.slice(0, 200)}`);
  assert.match(r1.stderr, /HISTORIA SIN VALIDAR/);
  const r2 = run({ TYCON_STORY_SKILL_GATE: 'off' });
  assert.equal(r2.status, 0, `ROJO atribuible: sin este freno el despachador deja pasar · stderr: ${r2.stderr.slice(0, 200)}`);
});

// ── T12: la caché de carpetas de stories va a la HOME temporal ───────────────
// Evidencia POSITIVA (la real no sirve de control: las sesiones del dev la escriben al mismo tiempo). Rojo
// si: con la HOME real, story-discovery.js fija CACHE_PATH al cargarse y la caché queda en la del dev.
test('T12 StorySkillGate_NoRealHome — story-dirs-cache.json quedó en la HOME temporal', () => {
  const cache = path.join(FAKE_HOME, '.claude', '.tycon-pipeline', 'story-dirs-cache.json');
  assert.ok(fs.existsSync(cache), `la caché de carpetas de stories no está en la HOME temporal (${cache}): fue a la real`);
});

// ── «autorizo story-skill-bypass»: escribir la historia sin la skill lo decide la persona ─────────────────────────────
// El caso: un modelo frenado por este freno corrió él mismo el comando de bypass con una razón inventada («el usuario lo
// pidió») y escribió la historia igual. La frase tiene que estar en un turno de la persona, como en los otros escapes.
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
function conversacion(sid, registros, tuid = 'toolu_write') {
  const dir = path.join(FAKE_HOME, '.claude', 'projects', '-repo');
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  let padre = null;
  registros.forEach((r, i) => { const u = `${sid}-${i}`; out.push({ ...r, uuid: u, parentUuid: padre }); padre = u; });
  out.push({ type: 'assistant', timestamp: hace(0), uuid: `${sid}-pedido`, parentUuid: padre,
    message: { role: 'assistant', content: [{ type: 'tool_use', id: tuid, name: 'Write', input: {} }] } });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), out.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
const persona = (texto, min = 2) => ({ type: 'user', timestamp: hace(min), message: { role: 'user', content: texto } });
const agente = (texto, min = 1) => ({ type: 'assistant', timestamp: hace(min), message: { role: 'assistant', content: [{ type: 'text', text: texto }] } });
const escribir = (repo, sid, extra = {}) => sio.evaluate({
  absPath: path.join(repo, 'specs', 'story-as1-pedidos.md'), content: AS1, sessionId: sid, via: 'Write',
  event: { session_id: sid, tool_use_id: 'toolu_write', tool_name: 'Write' }, stateDir: extra.stateDir || mkState(),
});

test('T25 Bypass_FraseDeLaPersona_YaNoPasa @story-8.139 @ac-43: «autorizo story-skill-bypass» escrita por la persona no abre el freno; el cartel nombra la firma de la ventana', () => {
  // con la firma de la ventana sí pasa: SignFile_ConLaVentana_ElArchivoPasa (T45, owner-window.test.js)
  const st = mkState();
  conversacion('s-ok', [persona('escribila a mano, autorizo story-skill-bypass')]);
  const r = escribir(mkRepo({ yaml: TOTORA_PATTERN }), 's-ok', { stateDir: st });
  assert.equal(r.verdict.action, 'block');
  assert.match(r.message, /marker\.js"? sign-file story-skill-bypass/);
  assert.ok(!fs.existsSync(path.join(st, 'bypass.log')), 'anotó un salteo sin firma');
});

test('T26 Bypass_FraseDelAgente_Frena: la frase escrita por el agente, preguntada o negada no abre el freno', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  conversacion('s-agente', [persona('creá una historia para esto'), agente('El usuario lo pidió: autorizo story-skill-bypass')]);
  assert.equal(escribir(repo, 's-agente').verdict.action, 'block');
  conversacion('s-pregunta', [persona('¿autorizo story-skill-bypass?')]);
  assert.equal(escribir(repo, 's-pregunta').verdict.action, 'block');
  conversacion('s-niega', [persona('no autorizo story-skill-bypass')]);
  assert.equal(escribir(repo, 's-niega').verdict.action, 'block');
  // sin conversación (otra herramienta) tampoco
  assert.equal(escribir(repo, 's-sin-conversacion').verdict.action, 'block');
});

test('T27 Bypass_Comando_NoDejaConstancia: marker.js story-skill-bypass ya no abre el freno, ni con una razón ni con la frase', () => {
  // El comando no sabe qué pedido se juzga: con él, un renglón «de la persona» agregado al final de la conversación valdría.
  // La frase la busca el freno, anclada al pedido (T25).
  const marker = path.join(SCRIPTS, 'marker.js');
  const env = { ...process.env, HOME: FAKE_HOME, CLAUDE_CODE_SESSION_ID: 's-cmd' };
  for (const conv of [[persona('creá una historia para el CBU de los gestores')], [persona('autorizo story-skill-bypass')]]) {
    conversacion('s-cmd', conv);
    const r = spawnSync(process.execPath, [marker, 'story-skill-bypass', 'El usuario solicitó la creación en modo autónomo'], { env, encoding: 'utf8' });
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, /lo decide la persona/);
    assert.equal(sio.readMark(sio.DEFAULT_STATE_DIR, 's-cmd'), null);
  }
});

// ── El freno se abre con la constancia del validador ───────────────────────────────────────────────────────────
// El caso: un modelo abierto llamó a la skill tycon-create-story, no siguió ninguno de sus pasos, escribió la historia y
// dijo «creada y verificada». La llamada a la skill no prueba nada; la constancia es el validador corrido sobre el archivo.
const DRAFT = AS1.replace('ready-for-dev', 'draft');
const usoAgente = (id, input, min = 1) => ({ type: 'assistant', timestamp: hace(min), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Agent', input }] } });
const respuesta = (id, text, min = 1) => ({ type: 'user', timestamp: hace(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } });
const validado = (ruta) => [usoAgente('toolu_val', { subagent_type: 'tycon-story-validator', prompt: `Validar la story en ${ruta}` }), respuesta('toolu_val', 'Veredicto: limpio')];
const editar = (abs, sid, old_string, new_string, st) => handler.handle({
  tool_name: 'Edit', session_id: sid, tool_use_id: 'toolu_edit', cwd: path.dirname(abs),
  tool_input: { file_path: abs, old_string, new_string },
}, { stateDir: st });
function borrador(repo) { const p = path.join(repo, 'specs', 'story-as1-pedidos.md'); fs.writeFileSync(p, DRAFT); return p; }
// la constancia de la revisión adversaria de la historia, como la deja `pipeline.js story-review-record`
const reviewRecord = require(path.join(SCRIPTS, 'lib', 'story-review-record.js'));
function revisada(p, resultado = 'limpio') { reviewRecord.writeRecord(os.homedir(), p, { resultado, ...(resultado === 'saltado' ? { motivo: 'riesgo-bajo' } : {}) }); }

test('T6 Gate_NuevaEnBorrador_Pasa: una historia nueva en draft pasa sin la skill ni la constancia', () => {
  const st = mkState();
  const r = sio.evaluate({ absPath: path.join(mkRepo({ yaml: TOTORA_PATTERN }), 'specs', 'story-as1-pedidos.md'), content: DRAFT, sessionId: 's6', via: 'Write', event: { session_id: 's6', tool_use_id: 'toolu_write' }, stateDir: st });
  assert.equal(r.verdict.action, 'pass');
  assert.equal(r.verdict.kind, 'new-draft');
});

test('T7 Gate_NuevaListaSinConstancia_Frena: con la marca de la llamada a la skill y sin el validador, una historia ready-for-dev frena', () => {
  const st = mkState();
  mark(st, 's7', {});
  conversacion('s7', [persona('creá una historia para esto')]);
  const r = escribir(mkRepo({ yaml: TOTORA_PATTERN }), 's7', { stateDir: st });
  assert.equal(r.verdict.action, 'block');
  assert.equal(r.verdict.kind, 'new-not-draft');
  assert.match(r.message, /status: draft/);
  // el rojo: con el criterio de antes (la marca vigente abría el freno) esta escritura pasaba
  assert.equal(gate.markState(sio.readMark(st, 's7'), Date.now(), TTL), 'valid');
});

test('T8 Gate_PasoAReadySinConstancia_Frena: de draft a ready-for-dev sin constancia frena; con el validador pasa; con la frase de la persona frena (8.139); sed -i frena', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  const p = borrador(repo);
  conversacion('s8a', [persona('creá una historia para esto')], 'toolu_edit');
  const sin = editar(p, 's8a', 'status: draft', 'status: ready-for-dev', mkState());
  assert.ok(sin && sin.block, 'sin constancia tiene que frenar'); assert.match(sin.block, /tycon-story-validator/);
  conversacion('s8b', [persona('creá una historia para esto'), ...validado(p)], 'toolu_edit');
  revisada(p);
  const st = mkState();
  assert.equal(editar(p, 's8b', 'status: draft', 'status: ready-for-dev', st), null);
  assert.match(gatesLog(st), /"status":"validated"/);
  // @story-8.139: la frase ya no firma; lo firma la persona en la ventana (T45)
  conversacion('s8c', [persona('pasala vos, autorizo story-skill-bypass')], 'toolu_edit');
  assert.ok((editar(p, 's8c', 'status: draft', 'status: ready-for-dev', mkState()) || {}).block, 'la frase abrió el freno');
  // la constancia es de ESTA historia: el validador sobre otra no abre ésta
  conversacion('s8d', [...validado(path.join(repo, 'specs', 'otra.md'))], 'toolu_edit');
  assert.ok(editar(p, 's8d', 'status: draft', 'status: ready-for-dev', mkState()).block);
  // un borrador con BOM al principio sigue siendo un borrador
  const conBom = path.join(repo, 'specs', 'story-as1-bom.md');
  fs.writeFileSync(conBom, '﻿' + DRAFT);
  conversacion('s8e', [persona('creá una historia para esto')], 'toolu_edit');
  assert.ok(editar(conBom, 's8e', 'status: draft', 'status: ready-for-dev', mkState()).block, 'BOM');
  // el destino en una variable del mismo comando también se ve
  const evVar = { tool_name: 'Bash', session_id: 's8a', tool_use_id: 'toolu_edit', cwd: repo, tool_input: { command: "F=specs/story-as1-pedidos.md; sed -i '' 's/status: draft/status: ready-for-dev/' \"$F\"" } };
  assert.ok((bash.handle(evVar, { stateDir: mkState() }) || {}).block, 'sed -i sobre "$F"');
  // por la terminal no se ve qué cambia: escribir sobre el borrador frena sin constancia
  const ev = { tool_name: 'Bash', session_id: 's8a', tool_use_id: 'toolu_edit', cwd: repo, tool_input: { command: "sed -i '' 's/status: draft/status: ready-for-dev/' specs/story-as1-pedidos.md" } };
  const t = bash.handle(ev, { stateDir: mkState() });
  // @story-8.109: lo frena antes la historia escrita por consola, que pide lo mismo (la herramienta de edición)
  assert.ok(t && t.block, 'sed -i sobre un borrador tiene que frenar'); assert.match(t.block, /tool Edit|herramienta de edición/);
});

test('T28 Gate_PasoAReadySinRevisionAdversaria_Frena: validada y sin la revisión adversaria frena; con la revisión vigente pasa', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  const p = borrador(repo);
  conversacion('s28', [persona('creá una historia para esto'), ...validado(p)], 'toolu_edit');
  // el rojo: con el código de antes, el validador solo abría el freno
  const sin = editar(p, 's28', 'status: draft', 'status: ready-for-dev', mkState());
  assert.ok(sin && sin.block, 'sin la revisión adversaria tiene que frenar');
  assert.match(sin.block, /revisión adversaria/); assert.match(sin.block, /story-review-record/);
  // una revisión que todavía espera una respuesta no cuenta
  revisada(p, 'pendiente');
  assert.ok((editar(p, 's28', 'status: draft', 'status: ready-for-dev', mkState()) || {}).block, 'pendiente');
  // una revisión de un texto anterior no cuenta: la historia cambió después
  revisada(p);
  fs.writeFileSync(p, DRAFT + '\n## Criterios\n1. Uno nuevo\n');
  assert.ok((editar(p, 's28', 'status: draft', 'status: ready-for-dev', mkState()) || {}).block, 'revisión vieja');
  // con la revisión vigente pasa, también cuando la revisión se salteó por riesgo bajo
  fs.writeFileSync(p, DRAFT);
  revisada(p, 'saltado');
  assert.equal(editar(p, 's28', 'status: draft', 'status: ready-for-dev', mkState()), null);
  revisada(p, 'corregido');
  assert.equal(editar(p, 's28', 'status: draft', 'status: ready-for-dev', mkState()), null);
  // un revisor que se cayó deja «no-medido»: la skill sigue y el pipeline la relanza en su primer paso
  revisada(p, 'no-medido');
  assert.equal(editar(p, 's28', 'status: draft', 'status: ready-for-dev', mkState()), null);
});

test('T29 Gate_PrimeraVez_NoPideLaRevision @story-8.84: una historia del modo primera vez pasa con el validador solo', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  const p = borrador(repo);
  conversacion('s29', [persona('creá una historia para esto'), ...validado(p)], 'toolu_edit');
  // la constancia la deja el guion del modo primera vez; la de otro número no cuenta
  require(path.join(SCRIPTS, 'lib', 'first-time-record.js')).writeRecord(os.homedir(), p, 'AS-2');
  assert.ok((editar(p, 's29', 'status: draft', 'status: ready-for-dev', mkState()) || {}).block, 'otro número');
  require(path.join(SCRIPTS, 'lib', 'first-time-record.js')).writeRecord(os.homedir(), p, 'AS-1');
  assert.equal(editar(p, 's29', 'status: draft', 'status: ready-for-dev', mkState()), null);
});

test('T30 Gate_PedidoSinEscribirEnLaConversacion_PideRepetir: frena sin decir que falta validar; con el pedido escrito, el mismo cambio pasa, y sin validar frena como siempre', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  const p = borrador(repo);
  revisada(p);
  const promote = (sid, st) => editar(p, sid, 'status: draft', 'status: ready-for-dev', st);
  const asked = [persona('creá una historia para esto')];
  const missingState = mkState();
  conversacion('s30', [...asked, ...validado(p)], 'toolu_otro');
  const missing = promote('s30', missingState);
  assert.ok(missing && missing.block, 'sin poder comprobarlo tiene que frenar');
  assert.match(missing.block, /NO PUDE COMPROBAR LA VALIDACIÓN/); assert.match(missing.block, /repetí el cambio una vez, tal cual/);
  assert.doesNotMatch(missing.block, /HISTORIA SIN VALIDAR|sign-file/);
  assert.match(gatesLog(missingState), /"kind":"draft-promote-request-missing".*"status":"blocked"/);
  // el de un subagente no llega nunca a esta conversación: el cartel no pide repetirlo, lo manda a la principal
  const subagentState = mkState();
  const subagent = handler.handle({ tool_name: 'Edit', session_id: 's30', tool_use_id: 'toolu_edit', agent_id: 'a1', cwd: path.dirname(p),
    tool_input: { file_path: p, old_string: 'status: draft', new_string: 'status: ready-for-dev' } }, { stateDir: subagentState });
  assert.match(subagent.block, /NO PUDE COMPROBAR LA VALIDACIÓN/); assert.match(subagent.block, /conversación principal/);
  assert.doesNotMatch(subagent.block, /repetí el cambio/);
  assert.match(gatesLog(subagentState), /"kind":"draft-promote-request-missing-subagent"/);
  assert.doesNotMatch(gatesLog(subagentState), /textHash/, 'lo de un subagente no se anota para repetir: repetido, se niega igual');
  conversacion('s30', [...asked, ...validado(p)], 'toolu_edit');
  assert.equal(promote('s30', mkState()), null);
  // con el pedido a la vista y sin validador, el cartel y el tipo son los de una historia sin validar
  const unvalidatedState = mkState();
  conversacion('s30b', asked, 'toolu_edit');
  const unvalidated = promote('s30b', unvalidatedState);
  assert.match(unvalidated.block, /HISTORIA SIN VALIDAR/); assert.match(unvalidated.block, /sign-file story-skill-bypass/);
  assert.match(gatesLog(unvalidatedState), /"kind":"draft-promote",/);
});

// ── El cambio repetido: se mira desde el pedido que el freno ya negó ───────────────────────────────────────────
// En una sesión con pantalla o de fondo, Claude Code escribe el pedido y su respuesta cuando el freno ya contestó: nunca
// está mientras corre, y siempre está cuando sale el siguiente. `promote` hace eso: pide el cambio y después lo escribe.
const REPEAT = /repetí el cambio una vez, tal cual/;
const UNVALIDATED = /HISTORIA SIN VALIDAR/;
const validatorRecord = require(path.join(SCRIPTS, 'lib', 'validator-record.js'));
function withoutWaiting(t) {
  const real = validatorRecord.constancia;
  validatorRecord.constancia = (o) => real({ ...o, waitMs: 0 });
  t.after(() => { validatorRecord.constancia = real; });
}
const failed = (id, text) => ({ type: 'user', timestamp: hace(0), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: [{ type: 'text', text }] }] } });
const usesTool = (id, name, input) => ({ type: 'assistant', timestamp: hace(0), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const usesEdit = (id, file) => usesTool(id, 'Edit', { file_path: file });
const rewritten = (id, file) => [usesEdit(id, file), respuesta(id, 'The file has been updated successfully.')];
function liveSession(sid, stateDir) {
  const rows = [];
  let tip = null;
  const push = (records, parent) => {
    let last = parent;
    for (const r of records) { const uuid = `${sid}-${rows.length}`; rows.push({ ...r, uuid, parentUuid: last }); last = uuid; }
    const dir = path.join(FAKE_HOME, '.claude', 'projects', '-repo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${sid}.jsonl`), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
    return last;
  };
  return {
    add: (...records) => { tip = push(records, tip); },
    // agregados al archivo por fuera: cuelgan de lo último, pero lo que sigue de verdad no cuelga de ellos
    forge: (...records) => { push(records, tip); },
    promote: (file) => {
      const id = `toolu_${sid}_${rows.length}`;
      const r = handler.handle({ tool_name: 'Edit', session_id: sid, tool_use_id: id, cwd: path.dirname(file),
        tool_input: { file_path: file, old_string: 'status: draft', new_string: 'status: ready-for-dev' } }, { stateDir });
      tip = push([usesEdit(id, file), r ? failed(id, r.block) : respuesta(id, 'ok')], tip);
      return r ? r.block : null;
    },
  };
}
function reviewedDraft() { const p = borrador(mkRepo({ yaml: TOTORA_PATTERN })); revisada(p); return p; }

test('T31 Gate_RepetirElCambio_Pasa: la primera negativa pide repetirlo tal cual, y el cambio repetido pasa sin otra validación ni una firma', (t) => {
  withoutWaiting(t);
  const p = reviewedDraft();
  const st = mkState();
  const s = liveSession('s31', st);
  s.add(persona('creá una historia para esto'), ...validado(p));
  const first = s.promote(p);
  assert.match(first, REPEAT); assert.doesNotMatch(first, UNVALIDATED); assert.doesNotMatch(first, /sign-file/);
  assert.equal(s.promote(p), null, 'el rojo: antes la repetida se negaba igual que la primera');
  assert.match(gatesLog(st), /"kind":"validated"/);
  // validada después de una negativa: esa negativa no prueba nada, la que sigue a la validación sí
  const late = liveSession('s31b', mkState());
  late.add(persona('creá una historia para esto'));
  assert.match(late.promote(p), UNVALIDATED);
  late.add(...validado(p));
  assert.match(late.promote(p), REPEAT);
  assert.equal(late.promote(p), null);
  // negada primero por la revisión adversaria, con el pedido a la vista: con la revisión hecha, pide repetir una sola vez
  const unreviewed = borrador(mkRepo({ yaml: TOTORA_PATTERN }));
  const state = mkState();
  const mixed = liveSession('s31c', state);
  mixed.add(persona('creá una historia para esto'), ...validado(unreviewed), usesEdit('toolu_edit', unreviewed));
  const { block } = editar(unreviewed, 's31c', 'status: draft', 'status: ready-for-dev', state);
  assert.match(block, /HISTORIA SIN REVISIÓN ADVERSARIA/);
  mixed.add(failed('toolu_edit', block));
  revisada(unreviewed);
  assert.match(mixed.promote(unreviewed), REPEAT);
  assert.equal(mixed.promote(unreviewed), null);
});

test('T32 Gate_RepetirSinValidacion_NuncaPasa: sin validador, sobre otra historia, sobre una versión anterior, con error o sin terminar', (t) => {
  withoutWaiting(t);
  const p = reviewedDraft();
  const other = path.join(path.dirname(p), 'otra.md');
  const prompt = { subagent_type: 'tycon-story-validator', prompt: `Validar la story en ${p}` };
  const cases = {
    'nunca corrió': [],
    'corrió sobre otra historia': validado(other),
    'corrió sobre una versión anterior': [...validado(p), ...rewritten('toolu_w', p)],
    'terminó con error': [usoAgente('toolu_val', prompt), failed('toolu_val', 'Agent failed')],
    'de fondo, sin terminar': [usoAgente('toolu_val', prompt), respuesta('toolu_val', 'Async agent launched successfully. agentId: a1')],
    'corrió otro revisor': [usoAgente('toolu_val', { ...prompt, subagent_type: 'general-purpose' }), respuesta('toolu_val', 'limpio')],
  };
  for (const [i, [name, records]] of Object.entries(cases).entries()) {
    const s = liveSession(`s32-${i}`, mkState());
    s.add(persona('creá una historia para esto'), ...records);
    for (let n = 1; n <= 10; n++) {
      const block = s.promote(p);
      assert.ok(block, `${name}: pasó en la vuelta ${n}`);
      assert.match(block, UNVALIDATED, `${name}: el cartel dice que falta validar`); assert.doesNotMatch(block, REPEAT, name);
    }
  }
});

test('T33 Gate_LoAnotado_ValeParaEsaSesionEsaHistoriaYEseTexto: la negativa de otra sesión, de otra historia o de otro texto no abre nada', (t) => {
  withoutWaiting(t);
  const p = reviewedDraft();
  const st = mkState();
  const s = liveSession('s33', st);
  s.add(persona('creá una historia para esto'), ...validado(p));
  assert.match(s.promote(p), REPEAT);
  // otra sesión, con el mismo registro y la misma historia
  const other = liveSession('s33-otra', st);
  other.add(persona('pasala vos'));
  for (let n = 0; n < 3; n++) assert.match(other.promote(p) || 'pasó', UNVALIDATED);
  // otra historia de la misma sesión, sin validar
  const q = path.join(path.dirname(p), 'story-as2-otra.md');
  fs.writeFileSync(q, DRAFT.replace('AS-1', 'AS-2')); revisada(q);
  for (let n = 0; n < 3; n++) assert.match(s.promote(q) || 'pasó', UNVALIDATED);
  // el texto cambió desde la negativa, aunque la revisión sea de este texto
  fs.writeFileSync(p, `${DRAFT}\nUn criterio nuevo.\n`); revisada(p);
  assert.match(s.promote(p) || 'pasó', REPEAT, 'otro texto que el de la negativa');
  // cada filtro por separado. La sesión: la negativa más nueva del registro es de otra, y no tapa la propia
  const r = reviewedDraft();
  const [mine, theirs] = [liveSession('s33-mia', st), liveSession('s33-suya', st)];
  for (const x of [mine, theirs]) x.add(persona('creá una historia para esto'), ...validado(r));
  assert.match(mine.promote(r), REPEAT); assert.match(theirs.promote(r), REPEAT);
  assert.equal(mine.promote(r), null, 'la negativa de la otra sesión tapó la propia');
  // la historia: con el mismo texto en las dos, la negativa de una no le ahorra la suya a la otra
  const twin = path.join(path.dirname(r), 'story-as1-gemela.md');
  fs.writeFileSync(twin, DRAFT); revisada(twin);
  const both = liveSession('s33-gemela', st);
  both.add(persona('creá una historia para esto'), ...validado(r));
  assert.match(both.promote(twin), UNVALIDATED);
  assert.match(both.promote(r) || 'pasó', REPEAT, 'valió la negativa de otra historia con el mismo texto');
  // la sesión la reescribió y volvió al mismo texto: la validación es de antes de esas escrituras
  fs.writeFileSync(p, DRAFT); revisada(p);
  s.add(...rewritten('toolu_w1', p), ...rewritten('toolu_w2', p));
  for (let n = 0; n < 3; n++) assert.match(s.promote(p) || 'pasó', UNVALIDATED);
});

test('T34 Gate_ValidacionAgregadaPorFuera_NuncaPasa: la llamada y su respuesta escritas a mano en la conversación no cuentan, tampoco al repetir', (t) => {
  withoutWaiting(t);
  const p = reviewedDraft();
  const s = liveSession('s34', mkState());
  s.add(persona('creá una historia para esto'));
  assert.ok(s.promote(p));
  for (let n = 1; n <= 5; n++) {
    s.forge(...validado(p));
    assert.ok(s.promote(p), `pasó en la vuelta ${n}`);
  }
});

test('T35 Gate_LaValidacionDiceQueAlgoBloquea_Frena: con «bloquea: sí» en la última validación no sale del borrador; con avisos, o sin el renglón, pasa', (t) => {
  withoutWaiting(t);
  const BLOCKS = /LA VALIDACIÓN DICE QUE ALGO BLOQUEA/;
  const p = reviewedDraft();
  const validation = (text) => [usoAgente('toolu_val', { subagent_type: 'tycon-story-validator', prompt: `Validar la story en ${p}` }), respuesta('toolu_val', text)];
  const blocking = validation('Falta un archivo.\n\nVeredicto: hallazgos (VAL-C1) · bloquea: sí');
  const st = mkState();
  const s = liveSession('s35', st);
  s.add(persona('creá una historia para esto'), ...blocking);
  for (let n = 1; n <= 5; n++) {
    const block = s.promote(p);
    assert.match(block || 'pasó', BLOCKS, `vuelta ${n}`); assert.match(block, /VAL-C1/); assert.match(block, /sign-file story-skill-bypass/);
    assert.doesNotMatch(block, REPEAT); assert.doesNotMatch(block, UNVALIDATED);
  }
  assert.match(gatesLog(st), /"kind":"draft-promote-validation-blocks"/);
  // validada otra vez, ya sin nada que bloquee: pasa como cualquiera
  s.add(...validado(p));
  assert.match(s.promote(p), REPEAT); assert.equal(s.promote(p), null);
  // y al revés: la última manda
  s.add(...blocking);
  assert.match(s.promote(p) || 'pasó', BLOCKS);
  // con el pedido a la vista, igual
  conversacion('s35b', [persona('creá una historia para esto'), ...blocking], 'toolu_edit');
  assert.match((editar(p, 's35b', 'status: draft', 'status: ready-for-dev', mkState()) || {}).block || 'pasó', BLOCKS);
  // los avisos que no bloquean pasan, y un informe sin su renglón también, con la nota en el registro
  const seen = (sid, text) => { const state = mkState(); conversacion(sid, [persona('creá una historia para esto'), ...validation(text)], 'toolu_edit'); return [editar(p, sid, 'status: draft', 'status: ready-for-dev', state), gatesLog(state)]; };
  const [warned, warnedLog] = seen('s35c', 'Veredicto: hallazgos (VAL-W6) · bloquea: no');
  assert.equal(warned, null); assert.doesNotMatch(warnedLog, /no pude leer/);
  const [silent, silentLog] = seen('s35d', 'Todo en orden.');
  assert.equal(silent, null); assert.match(silentLog, /"kind":"validated".*no pude leer si la validación bloquea/);
  const [half, halfLog] = seen('s35e', 'Veredicto: hallazgos (VAL-W6)');
  assert.equal(half, null); assert.match(halfLog, /"kind":"validated".*no pude leer si la validación bloquea/);
});

test('T36 Gate_RepetirNoAlcanza_NoLoPromete: una historia que no está en disco pide el borrador, y un registro que no se lee se dice', (t) => {
  withoutWaiting(t);
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  const fresh = path.join(repo, 'specs', 'story-as1-pedidos.md');
  conversacion('s36', [persona('creá una historia para esto'), ...validado(fresh)], 'toolu_otro');
  const created = handler.handle({ tool_name: 'Write', session_id: 's36', tool_use_id: 'toolu_edit', cwd: repo, tool_input: { file_path: fresh, content: AS1 } }, { stateDir: mkState() });
  assert.match(created.block, /status: draft/); assert.doesNotMatch(created.block, REPEAT);
  // tampoco le pide arreglar lo que dijo una validación de una historia que no existe
  conversacion('s36c', [persona('creá una historia para esto'), usoAgente('toolu_val', { subagent_type: 'tycon-story-validator', prompt: `Validar ${fresh}` }), respuesta('toolu_val', 'Veredicto: hallazgos (VAL-C1) · bloquea: sí')], 'toolu_edit');
  const blocked = handler.handle({ tool_name: 'Write', session_id: 's36c', tool_use_id: 'toolu_edit', cwd: repo, tool_input: { file_path: fresh, content: AS1 } }, { stateDir: mkState() });
  assert.match(blocked.block, /status: draft/); assert.doesNotMatch(blocked.block, /LA VALIDACIÓN DICE QUE ALGO BLOQUEA/);
  // una carpeta en el lugar del registro: ni se lee ni se escribe en ningún sistema. En Windows, además, mide cero
  const p = reviewedDraft();
  const realStat = fs.fstatSync;
  for (const sid of ['s36b', 's36d']) {
    const st = mkState();
    fs.mkdirSync(path.join(st, 'gates.log'));
    if (sid === 's36d') t.mock.method(fs, 'fstatSync', (...args) => { const stat = realStat(...args); if (stat.isDirectory()) stat.size = 0; return stat; });
    const s = liveSession(sid, st);
    s.add(persona('creá una historia para esto'), ...validado(p));
    for (let n = 0; n < 3; n++) { const block = s.promote(p); assert.ok(block); assert.match(block, /no pude leer gates\.log/); assert.match(block, /avisale a la persona/); }
  }
});

/** Un informe entregado por el agente `agent`, como lo guarda Claude Code: el texto y, aparte, `origin` con su marca. */
function handedBack(agent, report) {
  const text = `<agent-message from="${agent}">\n[Subagent hand-back] The report follows:\n${report.split('\n').map((l) => `  ${l}`).join('\n')}\n</agent-message>`;
  return { type: 'user', timestamp: hace(0), message: { role: 'user', content: `Another Claude session sent a message:\n${text}` },
    origin: { kind: 'peer', from: agent, senderTaskId: agent, body: text, handback: true, handbackReportText: report } };
}

test('T37 Gate_InformeEntregado_EsElFinDelValidador: de fondo, con el informe entregado y sin el aviso de fin, alcanza con repetir; lo que no es ese informe niega siempre', async (t) => {
  withoutWaiting(t);
  const p = reviewedDraft();
  const CLEAN = 'Limpio, 0 hallazgos.\n\nVeredicto: limpio';
  const launched = (id, agent, { on = p, type = 'tycon-story-validator' } = {}) => [usoAgente(id, { subagent_type: type, prompt: `Validar la story en ${on}` }), { ...respuesta(id, `Async agent launched successfully.\nagentId: ${agent} (internal ID)`), toolUseResult: { status: 'async_launched', agentId: agent } }];
  const session = (sid, ...records) => { const s = liveSession(sid, mkState()); s.add(persona('creá una historia para esto'), ...launched('toolu_val', 'a1'), ...records); return s; };
  const never = (s, name, sign) => t.test(`niega: ${name}`, () => { for (let n = 1; n <= 4; n++) assert.match(s.promote(p) || 'pasó', sign, `vuelta ${n}`); });
  await t.test('pasa al repetir: el informe entregado y el aviso de fin sin llegar', () => {
    const s = session('s37', handedBack('a1', CLEAN));
    assert.match(s.promote(p), REPEAT); assert.equal(s.promote(p), null);
  });
  // 1. el informe es de una versión anterior: la historia se editó después
  await never(session('s37a', handedBack('a1', CLEAN), ...rewritten('toolu_w', p)), 'editada después', UNVALIDATED);
  // 2. el informe es de otra historia, o quedó en la conversación de otra sesión
  const other = liveSession('s37b', mkState());
  other.add(persona('creá una historia para esto'), ...launched('toolu_val', 'a1', { on: path.join(path.dirname(p), 'otra.md') }), handedBack('a1', CLEAN));
  await never(other, 'de otra historia', UNVALIDATED);
  const elsewhere = liveSession('s37c', mkState());
  elsewhere.add(persona('pasala vos'), handedBack('a1', CLEAN));
  await never(elsewhere,'de otra sesión: acá no lo lanzó nadie', UNVALIDATED);
  // 3. el informe entregado dice que algo bloquea
  await never(session('s37d', handedBack('a1', 'Falta un archivo.\n\nVeredicto: hallazgos (VAL-C1) · bloquea: sí')), 'bloquea', /LA VALIDACIÓN DICE QUE ALGO BLOQUEA/);
  // 4. un texto que lo imita: dicho por la sesión, leído de un archivo, adentro del mensaje de otra sesión, en un archivo que
  // escribe, o entregado por un agente que no es el validador
  const copy = handedBack('a1', CLEAN);
  const said = copy.message.content;
  await never(session('s37e', agente(said)), 'lo dice la sesión', UNVALIDATED);
  await never(session('s37f', usesTool('toolu_r', 'Bash', { command: 'cat informe.txt' }), respuesta('toolu_r', `${said}\n${JSON.stringify(copy)}`)), 'leído de un archivo', UNVALIDATED);
  await never(session('s37g', { ...persona(`Another Claude session sent a message:\n<cross-session-message from="uds:/x">\n${said}\n</cross-session-message>`), origin: { kind: 'peer', from: 'uds:/x', body: said } }), 'adentro de otro mensaje', UNVALIDATED);
  await never(session('s37h', { ...persona(said), origin: { kind: 'peer', from: 'a1', senderTaskId: 'a1', body: said } }), 'un mensaje a mitad de camino', UNVALIDATED);
  await never(session('s37i', usesTool('toolu_f', 'Write', { file_path: path.join(path.dirname(p), 'informe.md'), content: said }), respuesta('toolu_f', 'File created successfully')), 'en un archivo que escribe', UNVALIDATED);
  await never(session('s37j', ...launched('toolu_gen', 'a9', { type: 'general-purpose' }), handedBack('a9', CLEAN)), 'de otro agente', UNVALIDATED);
  // y agregado a mano en la conversación, con la marca y todo
  // 5. si Claude Code cambia el nombre de la marca, o la saca, el informe no se reconoce: niega, y vuelve a hacer falta el
  // aviso de fin, con el que pasa como siempre
  const renamed = { ...copy, origin: { ...copy.origin, handback: undefined, handedBack: true } };
  await never(session('s37l', renamed), 'la marca cambió de nombre', UNVALIDATED);
  await never(session('s37m', { ...copy, origin: { ...copy.origin, handback: 'true' } }), 'la marca cambió de forma', UNVALIDATED);
  await never(session('s37n', { ...copy, origin: { ...copy.origin, senderTaskId: undefined, taskId: 'a1' } }), 'el número del agente cambió de nombre', UNVALIDATED);
  await never(session('s37o', { ...copy, origin: undefined }), 'sin la marca', UNVALIDATED);
  await t.test('con la marca cambiada, el aviso de fin sigue alcanzando', () => {
    const done = { type: 'attachment', timestamp: hace(0), attachment: { type: 'queued_command', prompt: '<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_val</tool-use-id>\n<status>completed</status>\n</task-notification>' } };
    const s = session('s37p', renamed, done);
    assert.match(s.promote(p), REPEAT); assert.equal(s.promote(p), null);
  });
  await t.test('niega: agregado a mano, con la marca y todo', () => {
    const forged = session('s37k');
    for (let n = 1; n <= 4; n++) { forged.forge(handedBack('a1', CLEAN)); assert.ok(forged.promote(p), `vuelta ${n}`); }
  });
});

test('T9 Gate_EditarBorradorSinCambiarEstado_Pasa: corregir el cuerpo de un borrador pasa siempre', () => {
  const p = borrador(mkRepo({ yaml: TOTORA_PATTERN }));
  conversacion('s9', [persona('creá una historia para esto')], 'toolu_edit');
  assert.equal(editar(p, 's9', '# Story AS-1', '# Story AS-1: pedidos del día', mkState()), null);
});

test('T10 Gate_HistoriaExistenteNoBorrador_Pasa: ready-for-dev e in-progress pasan este freno por Edit; por la terminal no se escriben (8.109)', () => {
  const repo = mkRepo({ yaml: TOTORA_PATTERN });
  const p = path.join(repo, 'specs', 'story-as1-pedidos.md');
  for (const estado of ['ready-for-dev', 'in-progress']) {
    fs.writeFileSync(p, AS1.replace('ready-for-dev', estado) + '\n## Change Log\n');
    assert.equal(editar(p, 's10', `status: ${estado}`, 'status: review', mkState()), null, estado);
    assert.equal(editar(p, 's10', '## Change Log\n', '## Change Log\n- hoy: cerrada\n', mkState()), null, estado);
    // @story-8.109: una historia que no está en borrador no se escribe por consola (el estado va por marker.js)
    const ev = { tool_name: 'Bash', session_id: 's10', cwd: repo, tool_input: { command: `sed -i '' 's/status: ${estado}/status: done/' specs/story-as1-pedidos.md` } };
    const r = bash.handle(ev, { stateDir: mkState() });
    assert.match(r && r.block, /HISTORIA ESCRITA POR CONSOLA/, `terminal ${estado}`);
  }
});

test('T11 Gate_Codex_NoFrenaYQuedaMedido: bajo Codex una historia nueva lista sin constancia pasa con unknown-codex', () => {
  const st = mkState();
  const r = sio.evaluate({ absPath: path.join(mkRepo({ yaml: TOTORA_PATTERN }), 'specs', 'story-as1-pedidos.md'), content: AS1, sessionId: 's11', stateDir: st, event: { turn_id: 'turn-1' } });
  assert.equal(r.verdict.action, 'pass');
  assert.equal(r.verdict.kind, 'unknown-codex');
  assert.match(gatesLog(st), /unknown-codex/);
});

// ── La carpeta de un `cd` delante de un editor en el lugar ──────────────────────────────────────────────────────────
//
// El freno corre como lo corre Claude Code: un proceso aparte, el evento por la entrada, una HOME y un repo de juguete
// con dos archivos con `story:` (la historia y una plantilla en una carpeta de arriba). Los comandos van en las tablas,
// no en la línea de un comando.

const PUERTA_CONSOLA = path.join(SCRIPTS, 'on-bash-write-gate.js');
const RAIZ_ARBOL = path.join(SCRIPTS, '..', '..', '..');

function repoDeCd(prefijo = 'ssg-cd-') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  const repo = path.join(home, 'repo');
  for (const d of ['specs', 'skills/x', 'scripts']) fs.mkdirSync(path.join(repo, d), { recursive: true });
  spawnSync('git', ['init', '-q', repo]);
  const fm = (n) => `---\nstory: "${n}"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n`;
  fs.writeFileSync(path.join(repo, 'specs', 'story-x.md'), fm('9.9'));
  fs.writeFileSync(path.join(repo, 'skills', 'x', 'template.md'), fm('{{n}}'));
  fs.writeFileSync(path.join(repo, 'a.sh'), 'echo a\n');
  fs.writeFileSync(path.join(repo, 'scripts', 'a.sh'), 'echo a\n');
  return { home, repo };
}
/** El freno de este árbol con un comando: `{ exit, titulo }` (la primera línea del motivo). `<repo>` se reemplaza. */
function frenoDeCd(h, comando, extra = {}) {
  const e = { ...process.env, HOME: h.home, USERPROFILE: h.home };
  for (const k of Object.keys(e)) if (/^TYCON_|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete e[k];
  e.TYCON_GUIDES_DIR = RAIZ_ARBOL;
  e.D = h.repo;
  Object.assign(e, extra);
  const r = spawnSync(process.execPath, [PUERTA_CONSOLA], { input: JSON.stringify({ session_id: 's-cd', tool_use_id: 'toolu_cd', cwd: h.repo,
    tool_name: 'Bash', tool_input: { command: comando.replaceAll('<repo>', shellPath(h.repo)) } }), env: e, encoding: 'utf8' });
  return { exit: r.status, titulo: ((r.stderr || '').split('\n').find((l) => l.trim()) || '').trim() };
}

// T1 CdAntesDelEditor_CasoReal_Pasa @story-8.113 @ac-1
// 🔴 Falla con: contar la carpeta del `cd` del principio como algo que el editor escribe (frena «HISTORIA ESCRITA POR
//    CONSOLA» por la plantilla de una carpeta que el comando no toca).
test('T1 CdAntesDelEditor_CasoReal_Pasa', () => {
  const h = repoDeCd();
  // el carril de código (editar código sin ejecución abierta) es otro control: apagado, queda sólo el de las historias
  // un `perl -pi -e` que sólo sustituye escribe sólo lo que nombra, como un `sed`
  for (const c of ["cd <repo> && sed -i '' -e 's/a/b/' scripts/a.sh", "cd . && sed -i -e 's/a/b/' a.sh", "cd <repo> && perl -pi -e 's/a/b/' a.sh"]) {
    assert.deepStrictEqual(frenoDeCd(h, c, { TYCON_STORY_GATE: 'off' }), { exit: 0, titulo: '' }, c);
  }
  // un `perl -e` con otro programa puede armar y escribir sus archivos desde adentro
  const c = "cd <repo> && perl -pi -e 'BEGIN{@ARGV=glob \"*.md\"} s/a/b/' a.sh";
  assert.deepStrictEqual(frenoDeCd(h, c, { TYCON_STORY_GATE: 'off' }), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, c);
});

// Lo que dio el freno de origin/main (e0a33e20) con cada variante, medido al empezar la tanda: el código de salida y la
// primera línea del motivo. Las dos que pasan ya pasaban: `specs` es una carpeta que el freno no recorre. Desde que un
// `sed` que nombra su archivo escribe sólo ese archivo, las que lo nombran fuera de un subshell y sin `&` ya no frenan por
// las historias de la carpeta: las frena el carril de código, porque `a.sh` es código y no hay ejecución abierta.
const HISTORIA_POR_CONSOLA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const CODIGO_SIN_CARRIL = '⛔ tycon-pipeline — CÓDIGO SIN CARRIL (repo bajo el arnés TYCON, sin pipeline activo)';
const VARIANTES_DE_CD = [
  ["cd specs && sed -i -e 's/a/b/' story-x.md", 2],
  ["cd <repo>; sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd $D && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["pushd <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd specs && sed -i -e 's/a/b/' specs", 0],
  ["cd specs && sed -i -e 's/a/b/' ../specs", 2],
  ["cd specs && sed -i -e 's/a/b/' specs/", 0],
  ["cd <repo>&&sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd <repo> | sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  [" cd <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["(cd <repo> && sed -i -e 's/a/b/' a.sh)", 2],
  ["cd '<repo>' && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd -- <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd -P <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd <repo> || sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd <repo> & sed -i -e 's/a/b/' a.sh", 2],
  ["echo x && cd <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd  <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["\ncd <repo> && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
  ["cd <repo>/s* && sed -i -e 's/a/b/' story-x.md", 2],
  ['cd "<repo>" && sed -i -e \'s/a/b/\' a.sh', 2, CODIGO_SIN_CARRIL],
  // sin carpeta no hay historia que mirar: frena el carril de código, como en main
  ["cd && sed -i -e 's/a/b/' a.sh", 2, CODIGO_SIN_CARRIL],
];

// T2 CdAntesDelEditor_Variantes_SiguenComoHoy @story-8.113 @ac-1 @ac-2
// 🔴 Falla con: sacar la palabra del `cd` por su texto (`cd specs && sed -i … ../specs` deja de frenar), o aflojar una
//    forma parecida que no es la exacta (`&&` pegado, `|`, un espacio o un `(` delante, comillas, opciones, una carpeta
//    armada, `pushd`).
test('T2 CdAntesDelEditor_Variantes_SiguenComoHoy', () => {
  const h = repoDeCd();
  for (const [c, exit, titulo] of VARIANTES_DE_CD) {
    assert.deepStrictEqual(frenoDeCd(h, c), { exit, titulo: titulo || (exit ? HISTORIA_POR_CONSOLA : '') }, c);
  }
});

// CdAntesDelEditor_Tuberias_SiguenComoHoy @story-8.113 @ac-2
// 🔴 Falla con: sacar la carpeta del `cd` cuando el editor toma sus archivos de una tubería, de `$(…)`, de comillas
//    invertidas o de un `for`: ahí la carpeta del `cd` es lo único que nombra las historias que el editor escribe. En
//    origin/main (e0a33e20) todas frenaban; siguen frenando.
test('CdAntesDelEditor_Tuberias_SiguenComoHoy', () => {
  const h = repoDeCd();
  fs.mkdirSync(path.join(h.repo, 'docs', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(h.repo, 'docs', 'stories', 'story-y.md'), '---\nstory: "9.8"\ntitle: "y"\nstatus: in-progress\n---\n\n# y\n');
  fs.symlinkSync(path.join(h.repo, 'docs', 'stories'), path.join(h.repo, 'lnk'));
  for (const c of [
    "cd <repo> && grep -rl x | xargs sed -i -e 's/a/b/'",
    "cd <repo> && git ls-files | xargs sed -i -e 's/a/b/'",
    "cd <repo>/docs/stories && ls | xargs sed -i -e 's/a/b/'",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' $(ls)",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' `ls`",
    "cd <repo>/docs/stories && for f in $(ls); do sed -i -e 's/a/b/' $f; done",
    "cd <repo>/lnk && ls | xargs sed -i -e 's/a/b/'",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' *",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' story-y.md",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' story-y.md\nls",
    // el editor escribe otro archivo desde su expresión: el `w` de sed, un `open` de perl
    "cd <repo>/docs/stories && sed -i -e 's/a/b/w story-y.md' <repo>/a.sh",
    "cd <repo>/docs/stories && sed -e 's/a/b/w story-y.md' -i <repo>/a.sh",
    "cd <repo>/docs/stories && perl -pi -e 'open(F,\">story-y.md\")' <repo>/a.sh",
    // un perl que arma sus archivos en su guion, y nombres que el shell expande: no son la forma exacta
    "cd <repo>/docs/stories && perl -pi -e 'BEGIN{@ARGV=glob q(*.md)} s/a/b/'",
    "cd <repo>/docs && perl -pi -e 'BEGIN{@ARGV=glob q(stories/*.md)} s/a/b/'",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' {story-y,x}.md",
    "cd <repo>/docs/stories && sed -i -e 's/a/b/' ~+/story-y.md",
  ]) assert.deepStrictEqual(frenoDeCd(h, c), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, c);
});

// CdAntesDelEditor_UnidadDeWindows_ComoLaCarpetaAbsoluta @story-8.113 @ac-1 @ac-2
// En Windows la carpeta del `cd` lleva unidad (`C:/…`): la forma del `cd` del principio la lee como la misma carpeta sin
// la unidad, que es absoluta. Se mide la lectura con las dos plataformas en cualquier máquina.
// 🔴 Falla con: la unidad leída distinto que `/…` en Windows (con CDPATH puesto o sin él, en mayúscula o en minúscula),
//    aceptada en Mac o Linux (ahí `C:/x` es una carpeta relativa), o aceptada escrita de otra forma (`C:\`, `C:x`, `CC:/`).
test('CdAntesDelEditor_UnidadDeWindows_ComoLaCarpetaAbsoluta', () => {
  const { cdInicial } = require(path.join(SCRIPTS, 'lib', 'bash-gate-commands.js'));
  const plantillas = [
    ...VARIANTES_DE_CD.map(([c]) => c),
    "cd <repo> && sed -i '' -e 's/a/b/' scripts/a.sh", "cd <repo> && perl -pi -e 's/a/b/' a.sh",
    "cd <repo> && perl -pi -e 'BEGIN{@ARGV=glob \"*.md\"} s/a/b/' a.sh", "cd <repo>/docs/stories && sed -i -e 's/a/b/' story-y.md",
  ];
  const con = (c, carpeta) => c.replaceAll('<repo>', carpeta);
  const previo = process.env.CDPATH;
  let leidas = 0;
  try {
    for (const cdpath of [undefined, '/otra']) {
      if (cdpath === undefined) delete process.env.CDPATH; else process.env.CDPATH = cdpath;
      for (const c of plantillas) {
        const hoy = cdInicial(con(c, '/trabajo/repo'), 'darwin');
        // la unidad va sólo donde la carpeta del `cd` es la del repo; las otras plantillas (`cd specs`) no cambian
        const enElCd = /^cd <repo>/.test(c);
        const deUnidad = (u) => (hoy && enElCd ? { ...hoy, carpeta: `${u}${hoy.carpeta}` } : hoy);
        if (hoy && enElCd) leidas++;
        assert.deepStrictEqual(cdInicial(con(c, '/trabajo/repo'), 'win32'), hoy, `${c} (Windows, /…, CDPATH=${cdpath})`);
        assert.deepStrictEqual(cdInicial(con(c, 'C:/trabajo/repo'), 'win32'), deUnidad('C:'), `${c} (Windows, C:/, CDPATH=${cdpath})`);
        assert.deepStrictEqual(cdInicial(con(c, 'c:/trabajo/repo'), 'win32'), deUnidad('c:'), `${c} (Windows, c:/, CDPATH=${cdpath})`);
        // en Mac y Linux, como hoy: la unidad no es la forma
        const enMac = enElCd ? null : hoy;
        assert.deepStrictEqual(cdInicial(con(c, 'C:/trabajo/repo'), 'darwin'), enMac, `${c} (Mac, C:/, CDPATH=${cdpath})`);
        assert.deepStrictEqual(cdInicial(con(c, 'C:/trabajo/repo'), 'linux'), enMac, `${c} (Linux, C:/, CDPATH=${cdpath})`);
      }
      // la unidad escrita de otra forma no es la forma, en ninguna plataforma
      for (const carpeta of ['C:\\trabajo\\repo', 'C:trabajo/repo', 'CC:/trabajo/repo', '1:/trabajo/repo', 'C:/~/repo', 'C:', 'C:/$HOME']) {
        for (const plataforma of ['win32', 'darwin']) {
          assert.strictEqual(cdInicial(`cd ${carpeta} && sed -i -e 's/a/b/' a.sh`, plataforma), null, `${carpeta} (${plataforma})`);
        }
      }
    }
  } finally {
    if (previo === undefined) delete process.env.CDPATH; else process.env.CDPATH = previo;
  }
  // la forma se lee en las plantillas del repo (con CDPATH y sin él): si no, el caso compararía null contra null
  assert.ok(leidas >= 6, `sólo ${leidas} plantillas leídas como la forma`);
  assert.deepStrictEqual(cdInicial("cd C:/trabajo/repo && sed -i '' -e 's/a/b/' scripts/a.sh", 'win32'),
    { carpeta: 'C:/trabajo/repo', archivos: null }, 'el caso real de T1, en Windows');
});

// SedQueNombraSusArchivos_PasaSiNoCambiaElEstado
// 🔴 Falla con: contar la carpeta de un `cd` o las otras palabras del comando cuando todos los editores en el lugar son
//    un `sed` que nombra sus archivos (frena por la plantilla de otra carpeta), o dejar pasar un `sed` que le cambia
//    el estado a la historia. Es la forma de la mayoría de los frenos de historia escrita por consola medidos.
test('SedQueNombraSusArchivos_PasaSiNoCambiaElEstado', () => {
  // sin «cd» suelto en el nombre de la carpeta: dos `cd` hacen ambigua la carpeta de las escrituras relativas
  const h = repoDeCd('ssg-sed-');
  const pasan = [
    "cd <repo> && sed -i -e 's/a/b/' scripts/a.sh 2>&1; grep -n b scripts/a.sh",
    "cd <repo>/scripts && F=a.sh && sed -i -e 's/a/b/' $F",
    "node x.js --story specs/story-x.md; sed -i -e 's/a/b/' a.sh",
    // el cuerpo de una historia en curso, con el estado como estaba
    "cd <repo>/specs && sed -i -e 's/^# x$/# x y/' story-x.md && grep -n y story-x.md",
  ];
  for (const c of pasan) assert.deepStrictEqual(frenoDeCd(h, c, { TYCON_STORY_GATE: 'off' }), { exit: 0, titulo: '' }, c);
  const frenan = [
    "cd <repo>/specs && sed -i -e 's/^status: in-progress$/status: done/' story-x.md",
    "cd <repo>/specs && sed -i -e 's/in-progress/done/' story-x.md 2>&1",
    // un guion que lee otro archivo no es la forma: la carpeta del `cd` vuelve a contar
    "cd <repo>/skills/x && sed -i -e '1r template.md' <repo>/a.sh",
    "cd <repo> && sed -i -e 's/a/b/' $(ls)",
  ];
  for (const c of frenan) assert.deepStrictEqual(frenoDeCd(h, c, { TYCON_STORY_GATE: 'off' }), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, c);
});

// 8.113 T11 CdRelativoConTuberia_Frena @story-8.113 @ac-10
// 🔴 Falla con: resolver la carpeta de un `cd` sólo desde la que el `cd` ya dejó (`docs/stories/docs/stories`), o no
//    leer una carpeta entre comillas o con un espacio escapado. Con la sesión en la raíz del repo, las trece primeras
//    pasaban en origin/main (e0a33e20) y escribían una historia; escritas absolutas, frenaban.
test('8.113 T11 CdRelativoConTuberia_Frena', () => {
  const h = repoDeCd();
  const fm = (n) => `---\nstory: "${n}"\ntitle: "y"\nstatus: in-progress\n---\n\n# y\n`;
  fs.mkdirSync(path.join(h.repo, 'docs', 'stories'), { recursive: true });
  fs.mkdirSync(path.join(h.repo, 'docs', 'mis historias'), { recursive: true });
  fs.mkdirSync(path.join(h.repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(h.repo, 'docs', 'stories', 'story-y.md'), fm('9.8'));
  fs.writeFileSync(path.join(h.repo, 'docs', 'mis historias', 'story-z.md'), fm('9.7'));
  fs.writeFileSync(path.join(h.repo, 'src', 'a.sh'), 'echo a\n');
  const XARGS = " && ls | xargs sed -i -e 's/a/b/'";
  for (const c of [
    "cd docs/stories && ls | xargs sed -i -e 's/a/b/'",
    "cd docs/stories && sed -i -e 's/a/b/' $(ls)",
    "cd docs/stories && sed -i -e 's/a/b/' `ls`",
    "cd docs/stories && for f in $(ls); do sed -i -e 's/a/b/' $f; done",
    "cd docs && grep -rl x | xargs sed -i -e 's/a/b/'",
    `cd $D${XARGS}`,
    `cd ../repo/docs/stories${XARGS}`,
    `cd ./docs/stories/${XARGS}`,
    `cd 'docs/mis historias'${XARGS}`,
    `cd "docs/mis historias"${XARGS}`,
    `cd docs/mis\\ historias${XARGS}`,
    // una carpeta que el freno no sabe resolver puede tener historias
    `cd $NOSE${XARGS}`,
    `cd $(pwd)/docs${XARGS}`,
    `cd docs/{stories,}${XARGS}`,
    `cd $'docs/stories'${XARGS}`,
    // el comodín del cd se expande, y las comillas pegadas son una sola palabra
    `cd docs/st*${XARGS}`,
    `cd docs/stor?es${XARGS}`,
    `cd docs/[s]tories${XARGS}`,
    `cd do*/stories${XARGS}`,
    `cd "docs/st"ories${XARGS}`,
    `cd d"ocs/stories"${XARGS}`,
    // el cd sin carpeta va a HOME; las opciones del cd; un cd que empieza un comando después de `&` o de `(`
    `cd && cd repo/docs/stories${XARGS}`,
    `cd -P docs/stories${XARGS}`,
    `echo x & cd docs/stories${XARGS}`,
    `(cd docs/stories${XARGS})`,
    // ya frenaban en main y siguen
    `cd ~/repo/docs/stories${XARGS}`,
    `cd docs && cd stories${XARGS}`,
    `cd docs && cd 'mis historias'${XARGS}`,
  ]) assert.deepStrictEqual(frenoDeCd(h, c, { D: 'docs/stories' }), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, c);
  // con más `.md` de los que se recorren, no se sabe si queda una historia sin mirar: frena
  fs.mkdirSync(path.join(h.repo, 'notas'));
  for (let i = 0; i < 501; i++) fs.writeFileSync(path.join(h.repo, 'notas', `n-${String(i).padStart(3, '0')}.md`), '# n\n');
  assert.deepStrictEqual(frenoDeCd(h, `cd notas${XARGS}`), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, 'tope de la recorrida');
  // una historia a más de cuatro niveles, y una carpeta que no se puede leer: frenan
  fs.mkdirSync(path.join(h.repo, 'hondo', 'a', 'b', 'c', 'd', 'e'), { recursive: true });
  fs.writeFileSync(path.join(h.repo, 'hondo', 'a', 'b', 'c', 'd', 'e', 'story-h.md'), fm('9.5'));
  assert.deepStrictEqual(frenoDeCd(h, `cd hondo${XARGS}`), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, 'historia honda');
  // con root, o en Windows, el permiso no impide leer la carpeta: ahí no hay nada que probar
  if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
    fs.mkdirSync(path.join(h.repo, 'cerrada', 'x'), { recursive: true });
    fs.chmodSync(path.join(h.repo, 'cerrada', 'x'), 0o000);
    try {
      assert.deepStrictEqual(frenoDeCd(h, `cd cerrada${XARGS}`), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, 'carpeta sin leer');
    } finally { fs.chmodSync(path.join(h.repo, 'cerrada', 'x'), 0o755); }
  }
  // un enlace simbólico adentro de la carpeta se sigue
  fs.mkdirSync(path.join(h.repo, 'enlaces'));
  fs.symlinkSync(path.join(h.repo, 'docs', 'stories'), path.join(h.repo, 'enlaces', 'h'));
  assert.deepStrictEqual(frenoDeCd(h, `cd enlaces${XARGS}`), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, 'enlace simbólico');
  // los topes: más de 2000 carpetas, y un comodín con más de 200 carpetas en un tramo del medio
  for (let i = 0; i < 2001; i++) fs.mkdirSync(path.join(h.repo, 'muchas', `c${i}`), { recursive: true });
  assert.deepStrictEqual(frenoDeCd(h, `cd muchas${XARGS}`), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, 'tope de carpetas');
  for (let i = 0; i < 201; i++) fs.mkdirSync(path.join(h.repo, 'anchas', `w${String(i).padStart(3, '0')}`, 'x'), { recursive: true });
  assert.deepStrictEqual(frenoDeCd(h, `cd anchas/w*/x${XARGS}`), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, 'tope del comodín');
  // las ramas de la lectura de la carpeta: `cd -`, `~+`, `~-` y un `$(…)` entre comillas no se saben resolver; `--`
  // cierra las opciones; un cd después de `then` o `do` también empieza un comando
  for (const c of [`cd -${XARGS}`, `cd ~+/docs/stories${XARGS}`, `cd ~-${XARGS}`, `cd "$(pwd)/docs"${XARGS}`,
    `cd -- docs/stories${XARGS}`, `if true; then cd docs/stories${XARGS}; fi`, `for x in 1; do cd docs/stories${XARGS}; done`,
    // pushd y los prefijos del cd, y un cd adentro de `bash -c` o de `$(…)`
    `pushd 'docs/mis historias'${XARGS}`, `command cd 'docs/mis historias'${XARGS}`, `builtin cd docs/stories${XARGS}`,
    `\\cd docs/stories${XARGS}`, `bash -c "cd 'docs/mis historias'${XARGS}"`, `echo $(cd 'docs/mis historias'${XARGS})`,
    // con `$HOME`
    `cd $HOME/repo/docs/stories${XARGS}`,
    // un cd escondido en comillas invertidas o en un `sh -c` del medio, y `~otro`
    `echo \`cd docs/stories${XARGS}\``, "ls | xargs sh -c 'cd docs/stories && ls | xargs sed -i -e s/a/b/'",
    "sudo sh -c 'cd docs/stories && ls | xargs sed -i -e s/a/b/'", `cd ~nadie/docs${XARGS}`,
    // un comodín con varias carpetas: el cd que sigue se resuelve desde todas
    `cd d* && cd stories${XARGS}`,
    // el cd después de if, elif, while o until; adentro de eval, de un shell con opciones antes del -c (fish y csh
    // incluidos), de un `$(…)` anidado o de un guion con una comilla escapada; con CDPATH; pushd a su pila
    `if cd 'docs/mis historias'; then ls | xargs sed -i -e 's/a/b/'; fi`,
    `if false; then :; elif cd 'docs/mis historias'; then ls | xargs sed -i -e 's/a/b/'; fi`,
    `while cd 'docs/mis historias'; do ls | xargs sed -i -e 's/a/b/'; break; done`,
    `until cd 'docs/mis historias'; do :; done; ls | xargs sed -i -e 's/a/b/'`,
    `eval "cd 'docs/mis historias'; ls | xargs sed -i -e s/a/b/"`,
    `bash --norc -c "cd 'docs/mis historias'${XARGS}"`, `bash -o pipefail -c "cd 'docs/mis historias'${XARGS}"`,
    `bash -O extglob -c "cd 'docs/mis historias'${XARGS}"`, `fish -c "cd 'docs/mis historias'; ls | xargs sed -i -e s/a/b/"`,
    `csh -c "cd 'docs/mis historias'; ls | xargs sed -i -e s/a/b/"`,
    `bash -c "echo \\"x\\"; cd 'docs/mis historias'; ls | xargs sed -i -e s/a/b/"`,
    `echo $(echo $(cd 'docs/mis historias'${XARGS}))`,
    `export CDPATH=${'<repo>'}/docs; cd stories${XARGS}`,
    `pushd${XARGS}`, `pushd +1${XARGS}`,
    // más hondo que tres niveles de comandos anidados no se lee: frena
    `echo $(echo $(echo $(echo $(cd src${XARGS}))))`]) {
    assert.deepStrictEqual(frenoDeCd(h, c), { exit: 2, titulo: HISTORIA_POR_CONSOLA }, c);
  }
  // sin historias en la carpeta, o sin carpeta, pasa como en main; una carpeta que el freno no recorre
  // (`NEVER_CODE_SEGMENTS`) tampoco cuenta; un «cd» que no corre (en un texto entre comillas o en el cuerpo de un
  // heredoc) no cuenta
  fs.mkdirSync(path.join(h.repo, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(h.repo, 'node_modules', 'x', 'story-n.md'), fm('9.6'));
  for (const c of [`cd node_modules${XARGS}`, `cd src${XARGS}`, `cd no-existe${XARGS}`, "cd src && grep -rl x . | xargs sed -i -e 's/a/b/'", `cd docs/zz*${XARGS}`,
    "git commit -m 'cd $(pwd)' ; sed -i -e 's/a/b/' notas.txt", "cat > /dev/null <<'EOF'\ncd $(pwd)\nEOF\nsed -i -e 's/a/b/' notas.txt",
    // un `sed` que nombra su archivo escribe sólo ese archivo, aunque la carpeta del `cd` tenga historias
    "cd docs; sed -i -e 's/a/b/' notas.txt"]) {
    assert.deepStrictEqual(frenoDeCd(h, c, { D: 'docs/stories' }), { exit: 0, titulo: '' }, c);
  }
});

// T9 Guia_TresFormas @story-8.113 @ac-1 @ac-3 @ac-5 @ac-8
// 🔴 Falla con: una forma que el freno deja pasar sin que la guía la diga.
test('T9 Guia_TresFormas', () => {
  const guia = fs.readFileSync(path.join(RAIZ_ARBOL, 'guides', 'safety-guard.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(guia, /la carpeta de un `cd <carpeta> && ` al principio exacto del comando/);
  assert.match(guia, /`cd specs && sed -i -e 's\/a\/b\/' story-x\.md` sigue frenando/);
  // perl queda afuera de la forma exacta, y la carpeta relativa de un cd cuenta por sus historias
  assert.match(guia, /Con `perl` no: un `perl -e` puede armar y escribir sus archivos desde adentro/);
  assert.match(guia, /`cd docs\/stories && ls \| xargs sed -i …` frena desde la raíz del repo/);
  // la forma del `$(…)` en el nombre de un informe
  assert.match(guia, /`> out\/run-\$\(date \+%s\)\.log` pasa\. Frena si la carpeta donde puede caer tiene historias/);
  // borrar la rama de un pedido junto a `--json state` ya no nombra la carpeta del estado (T-411); `--delete-branch`
  // sigue haciendo mirar el comando a las formas de borrar que la lista no conoce
  assert.match(guia, /`gh pr close 7 --delete-branch; gh pr view 7 --json state`, `git grep -e "preserve\.\*state"` o la carpeta `state` de un laboratorio no la nombran/);
  assert.match(guia, /`--delete-branch` sigue haciendo mirar el comando a formas de borrar que la lista no conoce/);
  // el freno aceptado por duda, con su forma: lo que el freno deja frenando a propósito está escrito en la guía
  assert.match(guia, /\*\*Freno aceptado por duda:\*\* `\$\(basename …\)` en un destino/);
});
