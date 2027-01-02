#!/usr/bin/env node
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * story-gate-cli.test.js — la parte del portón de carril que LANZA PROCESOS (git, marker.js CLI):
 * kill-switch commiteado, complete-step (orden / Step 3 / Step 5), marker set, adhoc. Corre en el throttle
 * DIARIO del instalador: en SessionStart sumaría ~1 min bajo carga.
 * La parte pura vive en story-gate.test.js (cada arranque).
 *
 * Correr: node --test ~/.claude/agent-skills/skills/tycon-pipeline/scripts/tests/story-gate-cli.test.js
 * 0 deps (node:test). Los tests de marker.js corren el CLI real contra un HOME temporal
 * (marker.js resuelve STATE_DIR desde os.homedir() y SID desde CLAUDE_CODE_SESSION_ID).
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
// el nombre público del arnés (el del lugar), de place.js del repo único; en un clon de skills suelto no está
// y los gemelos con ese nombre no se miden (se dice). Nunca escrito a mano: vive sólo en public-repos.json y place.js.
const PUBLIC_NAME = (() => { try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'place.js')).PLACE_NAME; } catch (_) { return null; } })();
const twin = (fn) => (PUBLIC_NAME ? fn() : console.log('⏭ gemelo con el nombre público: NO MEDIDO — sin scripts/setup/harness/place.js (clon de skills suelto)'));

const SCRIPTS = path.join(__dirname, '..');
const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

function mkRepo(withTycon) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
  fs.mkdirSync(path.join(r, '.git'));
  fs.mkdirSync(path.join(r, 'src'));
  if (withTycon) fs.mkdirSync(path.join(r, '.tycon'));
  return r;
}

test('io.gateEnabledForRepo: lee lo COMMITEADO — el yaml del working tree no apaga nada', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-'));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'pipeline:\n  story_gate: true\n');
  git('add', '.'); git('commit', '-qm', 'x');
  assert.equal(io.gateEnabledForRepo(repo), true);
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'pipeline:\n  story_gate: false\n'); // sin commit
  assert.equal(io.gateEnabledForRepo(repo), true);
  git('add', '.'); git('commit', '-qm', 'off');
  assert.equal(io.gateEnabledForRepo(repo), false);
  assert.equal(io.gateEnabledForRepo('/no/existe'), true);
});

// ── marker.js complete-step: orden, Step 3, Step 5 ───────────────────────────────────────────────
// Las firmas del dueño (el plan, el arreglo rápido) las da en la ventana de permiso; acá se dan por pasada
// (window-passed.js).
// Todo camino corto nuevo lleva su lista de archivos (8.174): los pedidos de estas pruebas la suman si no la traen. Corren
// en la carpeta personal de prueba, que no es un repo: abrir no trae la base de ningún repo de verdad.
function conLista(args) {
  if (args[0] !== 'adhoc' || args[1] !== 'set') return args;
  const out = [...args];
  if (String(out[2] || '').trim().startsWith('{')) {
    try {
      const p = JSON.parse(out[2]);
      if (p && typeof p === 'object' && !('allowedFiles' in p)) out[2] = JSON.stringify({ ...p, allowedFiles: ['src/a.js'] });
    } catch (_) { /* un pedido roto queda como está: es lo que prueba */ }
    return out;
  }
  if (out.includes('--reason') && !out.includes('--file')) {
    const i = out.indexOf('--terminal');
    out.splice(i >= 0 ? i : out.length, 0, '--file', 'src/a.js');
  }
  return out;
}

function markerCli(home, sid, args, extraEnv = {}) {
  return spawnSync('node', [path.join(SCRIPTS, 'marker.js'), ...conLista(args)], {
    encoding: 'utf8', cwd: home,
    env: conVentana({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, ...extraEnv }),
  });
}

// Un mensaje que llega a la sesión como lo entrega Claude Code: corre on-prompt.js y el mensaje queda en la conversación
// con su marca de origen (`human` = lo tipeó el dueño). `adhoc set` no lo lee: T10 prueba que no abre nada.
function mensajeConMarca(home, sid, prompt, origin = { kind: 'human' }) {
  const dir = path.join(home, '.claude', 'projects', '-repo');
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(dir, `${sid}.jsonl`);
  fs.appendFileSync(transcript, JSON.stringify({ parentUuid: null, isSidechain: false, type: 'user', uuid: `u-${Date.now()}-${Math.random()}`,
    timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text: prompt }] }, origin }) + '\n');
  return spawnSync('node', [path.join(SCRIPTS, 'on-prompt.js')], {
    encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, session_id: sid, transcript_path: transcript }),
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
}

// El gate del 5 sólo acepta un `run-check advisors` que invoque `pipeline.js check-count` (sin --ran):
// para el test, un pipeline.js de mentira que sale 0 — lo que se prueba es el gate, no check-count.
function fakeCheckCount() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fakepipe-'));
  const f = path.join(d, 'pipeline.js');
  fs.writeFileSync(f, 'process.exit(0)\n');
  return ['node', f, 'check-count'];
}

test('complete-step: orden (3←1,2 · 4←3 · 5←4 · 8←5), --out-of-order logueado; Step 3 exige --approved; Step 5 exige advisors por run-check fresco', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const CC = fakeCheckCount();
  const sid = 'sess-t';
  const repo = mkRepo(true);
  const story = path.join(repo, 'story.md');
  // signed_for_sprint → risk-class NORMAL (la auto-aprobación Nivel 2 es sólo LOW)
  fs.writeFileSync(story, '---\nstory: "1.1"\nstatus: in-progress\nsigned_for_sprint: 3\nfiles_to_modify:\n  - src/a.cs\n---\n# S\n');
  let r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '1.1', storyPath: story, repoPath: repo, stepsPending: [0, 1, 2, 3, 4, 5, 6, 7, 8] })]);
  assert.equal(r.status, 0, r.stderr);
  // 3 antes de 1,2 → bloqueado por orden
  r = markerCli(home, sid, ['complete-step', '3', '--approved', 'dale']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /step\(s\) 1, 2 todavía pendiente/);
  markerCli(home, sid, ['complete-step', '0']); markerCli(home, sid, ['complete-step', '1']); markerCli(home, sid, ['complete-step', '2']);
  // 3 sin aprobación → bloqueado
  r = markerCli(home, sid, ['complete-step', '3']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /falta la aprobación del plan/);
  // 3 «auto-aprobado» → bloqueado: ningún plan se aprueba solo
  r = markerCli(home, sid, ['complete-step', '3', '--auto-approved', 'criterios']);
  assert.equal(r.status, 2); assert.match(r.stderr, /--auto-approved no aprueba/);
  // 3 con cita → ok y queda planApproval
  r = markerCli(home, sid, ['complete-step', '3', '--approved', 'dale, aprobado']);
  assert.equal(r.status, 0, r.stderr);
  const m1 = JSON.parse(r.stdout);
  assert.equal(m1.planApproval.mode, 'user'); assert.equal(m1.planApproval.text, 'dale, aprobado');
  // 5 antes de 4 → orden; con --out-of-order pasa el orden pero cae en el gate de advisors
  r = markerCli(home, sid, ['complete-step', '5']);
  assert.match(r.stderr, /step\(s\) 4 todavía pendiente/);
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /check `advisors` no está en verde/);
  assert.match(fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'bypass.log'), 'utf8'), /STEP_OUT_OF_ORDER/);
  // advisors green por run-check (comando que sale 0) → 5 cierra (con --out-of-order porque 4 sigue pendiente)
  r = markerCli(home, sid, ['run-check', 'advisors', '--', ...CC]);
  assert.equal(r.status, 0, r.stderr);
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.equal(r.status, 0, r.stderr);
  // re-cerrar el 5 (loop D.i) sin re-correr advisors → bloqueado por frescura (4 sigue pendiente en
  // este test, por eso --out-of-order: lo que se prueba es el gate de advisors)
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /de ESTA vuelta/);
  // trust-ran → provenance trust-ran → no alcanza
  markerCli(home, sid, ['run-check', 'advisors', '--', ...CC, '--trust-ran']);
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /provenance=trust-ran/);
  // run-check fresco → cierra
  markerCli(home, sid, ['run-check', 'advisors', '--', ...CC]);
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.equal(r.status, 0, r.stderr);
  // frescura: un check con el MISMO instante que el cierre previo NO cuenta (> estricto)
  // y el gate también cubre `4 sin 3` y `8 sin 5`
  const mpath = path.join(home, '.claude', '.tycon-pipeline', 'active', `${sid}.json`);
  const m = JSON.parse(fs.readFileSync(mpath, 'utf8'));
  m.checksAt.advisors = m.stepTimings['5'].completedAt; fs.writeFileSync(mpath, JSON.stringify(m));
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /de ESTA vuelta/);
  // manual-forced es escape válido del gate del 5
  markerCli(home, sid, ['set-check', 'advisors', 'green', '--force-manual']);
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.equal(r.status, 0, r.stderr);
});

test('complete-step: 4 exige 3 y 8 exige 5 (orden); run-check advisors sin check-count o con --ran no alcanza (H4)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-o';
  let r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '3.3', stepsPending: [3, 4, 5, 8] })]);
  assert.equal(r.status, 0, r.stderr);
  r = markerCli(home, sid, ['complete-step', '4']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /step\(s\) 3 todavía pendiente/);
  r = markerCli(home, sid, ['complete-step', '8']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /step\(s\) 5 todavía pendiente/);
  // `run-check advisors -- true` → provenance run-check-other → no alcanza
  r = markerCli(home, sid, ['run-check', 'advisors', '--', 'true']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /run-check-other/);
  r = markerCli(home, sid, ['complete-step', '5', '--out-of-order']);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /provenance=run-check-other/);
  // check-count con --ran → trust-ran
  r = markerCli(home, sid, ['run-check', 'advisors', '--', 'node', path.join(SCRIPTS, 'pipeline.js'), 'check-count', '--ran', 'x']);
  assert.match(r.stdout + r.stderr, /trust-ran/);
});

test('marker set: mismo storyId no reabre steps completados (R7); marker nuevo sin Step 3 queda en bypass.log; repoPath se resuelve absoluto', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-u';
  let r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '2.2', repoPath: '.', stepsPending: [0, 1, 2, 3, 4, 5, 6, 7, 8] })]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(path.isAbsolute(JSON.parse(r.stdout).repoPath));
  markerCli(home, sid, ['complete-step', '0']); markerCli(home, sid, ['complete-step', '1']);
  r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '2.2', stepsPending: [0, 1, 2, 3, 4, 5, 6, 7, 8] })]);
  assert.deepEqual(JSON.parse(r.stdout).stepsPending, [2, 3, 4, 5, 6, 7, 8]);
  // marker nuevo (otra sesión) que arranca sin 3 → aviso + bypass.log
  r = markerCli(home, 'sess-v', ['set', JSON.stringify({ storyId: '2.3', stepsPending: [5, 6, 7, 8] })]);
  assert.equal(r.status, 0); assert.match(r.stderr, /SIN el paso «Aprobar el plan»/);
  const bl = () => fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'bypass.log'), 'utf8');
  assert.match(bl(), /MARKER_SKIPS_PLAN/);
  // MISMA story que OMITE el 3 que estaba pendiente: un set no cierra pasos pendientes (@story-8.92), el 3 sigue
  r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '2.2', stepsPending: [5, 6, 7, 8] })]);
  assert.equal(r.status, 0);
  assert.ok(JSON.parse(r.stdout).stepsPending.includes(3), r.stdout);
  assert.doesNotMatch(bl(), /MARKER_DROPS_PLAN/);
  // OTRA story sobre un marker viejo, sin 3 → MARKER_SKIPS_PLAN
  r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '9.9', stepsPending: [5, 6, 7, 8] }), '--replace']);
  assert.equal(r.status, 0);
  assert.equal((bl().match(/MARKER_SKIPS_PLAN/g) || []).length, 2);
  // retomando con stepsCompleted que incluye 3 → sin aviso
  r = markerCli(home, 'sess-w', ['set', JSON.stringify({ storyId: '4.4', stepsPending: [5, 6, 7, 8], stepsCompleted: [0, 1, 2, 3, 4] })]);
  assert.doesNotMatch(r.stderr, /Step 3/);
});

test('check-count: set esperado VACÍO persistido en step5-start → exit 0 (H6), no fail-closed', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-cc';
  const runs = path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, `${sid}.jsonl`), JSON.stringify({ ts: new Date().toISOString(), event: 'step5-start', expected: [] }) + '\n');
  const repo = mkRepo(true);
  const story = path.join(repo, 'story.md');
  fs.writeFileSync(story, '---\nstory: "1.1"\nstatus: in-progress\n---\n# S\n');
  const r = spawnSync('node', [path.join(SCRIPTS, 'pipeline.js'), 'check-count', '--repo', repo, '--story', story, '--files', 'README.md'], {
    encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid },
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout + r.stderr, /VACÍO|vacío/);
});

// ── El arreglo rápido: la firma del dueño en la ventana ─────────────
// una ruta de la máquina escrita dentro de un comando de bash: en Windows `C:/Users/…` (bash se come las barras invertidas
// sin comillas), o con `gitBash`, `/c/Users/…`. En Mac y Linux, la misma
const enBash = (p, { gitBash = false } = {}) => {
  if (process.platform !== 'win32') return p;
  const s = String(p).split('\\').join('/');
  return gitBash ? s.replace(/^([A-Za-z]):/, (x, l) => `/${l.toLowerCase()}`) : s;
};
const estadoDe = (home) => path.join(home, '.claude', '.tycon-pipeline');
const adhocLog = (home) => { try { return fs.readFileSync(path.join(estadoDe(home), 'adhoc.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
const declaracion = (home, sid) => { try { return JSON.parse(fs.readFileSync(io.adhocPath(estadoDe(home), sid), 'utf8')); } catch (_) { return null; } };

// marker.js sin la ventana de prueba: sin pedido de la ventana, como lo corre un agente al que nadie le aprobó nada
function markerSinVentana(home, sid, args, extraEnv = {}, opciones = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, ...extraEnv };
  delete env.NODE_OPTIONS;
  return spawnSync('node', [path.join(SCRIPTS, 'marker.js'), ...conLista(args)], { encoding: 'utf8', env, cwd: home, ...opciones });
}

// marker.js con una terminal de verdad: una pseudo-terminal propia (Python, `pty.fork`), que contesta `respuesta` cuando
// el guion pide «firmo». Sin Python o en Windows no se mide, y se dice.
const CON_TERMINAL = [
  'import os, sys, pty, select',
  'resp = os.environ.pop("RESPUESTA_TTY", "")',
  'pid, fd = pty.fork()',
  'if pid == 0:',
  '    os.execvpe(sys.argv[1], sys.argv[1:], os.environ)',
  'out = b""',
  'enviada = False',
  'while True:',
  '    r, _, _ = select.select([fd], [], [], 20)',
  '    if not r: break',
  '    try: d = os.read(fd, 4096)',
  '    except OSError: break',
  '    if not d: break',
  '    out += d',
  '    if not enviada and "firmo".encode() in out:',
  '        os.write(fd, (resp + "\\n").encode()); enviada = True',
  '_, st = os.waitpid(pid, 0)',
  'sys.stdout.write(out.decode("utf8", "replace"))',
  'sys.exit(os.waitstatus_to_exitcode(st))',
].join('\n');
function markerEnTerminal(home, args, respuesta) {
  if (process.platform === 'win32') return null;
  // la terminal ancla la lista en la carpeta de la sesión destino: acá, la carpeta de prueba, que sale de su transcripción
  const s = args.indexOf('--for-session');
  if (s >= 0 && /^[\w-]+$/.test(String(args[s + 1] || ''))) {
    const dir = path.join(home, '.claude', 'projects', '-prueba');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${args[s + 1]}.jsonl`), `${JSON.stringify({ type: 'user', cwd: home })}\n`);
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home, RESPUESTA_TTY: respuesta };
  // la firma por la terminal se niega dentro de la CI: la terminal simulada no hereda sus variables
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_OPTIONS', 'CI', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[k];
  const r = spawnSync('python3', ['-c', CON_TERMINAL, process.execPath, path.join(SCRIPTS, 'marker.js'), ...conLista(args)], { encoding: 'utf8', env, timeout: 60000, cwd: home });
  return r.error ? null : r;
}

test('marker.js adhoc set/get/clear', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-a';
  let r = markerCli(home, sid, ['adhoc', 'set', '{"reason":"x"}']);
  assert.equal(r.status, 2, 'el motivo corto no llega a la firma');
  r = markerCli(home, sid, ['adhoc', 'set', '{"reason":"hotfix botón guardar deshabilitado","datos":"sin-cambio"}']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).maxFiles, 8);
  r = markerCli(home, sid, ['adhoc', 'get']);
  assert.equal(r.status, 0); assert.match(r.stdout, /hotfix botón/);
  r = markerCli(home, sid, ['adhoc', 'set', '{"reason":"sigue siendo chico","maxFiles":6}']);
  assert.equal(JSON.parse(r.stdout).maxFiles, 6);
  assert.deepStrictEqual(adhocLog(home).map((e) => e.kind), ['ADHOC_SET', 'ADHOC_UPDATE']);
  r = markerCli(home, sid, ['adhoc', 'clear']);
  assert.equal(r.status, 0);
  assert.equal(markerCli(home, sid, ['adhoc', 'get']).status, 1);
});

// 🔴 Falla con: declarar el carril de nuevo (otro cupo, o el mismo con otro motivo) pierde sus rutas, su marca de riesgo o
// sus constancias: la tarea que sigue en la sesión tiene que volver a correr los revisores y el pase.
test('marker.js adhoc set: declararlo de nuevo, con el motivo que sea, conserva la marca y las constancias', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-constancias';
  const A = 'tarea A: el combo muestra el nombre completo';
  assert.equal(markerCli(home, sid, ['adhoc', 'set', JSON.stringify({ reason: A, datos: 'sin-cambio' })]).status, 0);
  const archivo = path.join(estadoDe(home), 'adhoc', `${sid}.json`);
  const huella = { huella: 'h-1', at: new Date().toISOString() };
  // rutas en la forma de la máquina: el carril se lee con sus rutas nativas (en Windows, `D:\repo\src\a.js`)
  const repo = path.resolve('/repo');
  const deA = { files: [path.join(repo, 'src', 'a.js')], rutas: [path.join(repo, 'db', '1.sql')], bases: { [repo]: { sha: 'abc' } },
    riesgoAlto: { regla: 'porton-instalador-migracion', archivo: path.join(repo, 'db', '1.sql') }, revisoresEsperados: { expected: ['x'] }, revisores: huella, pase: huella };
  fs.writeFileSync(archivo, JSON.stringify({ ...JSON.parse(fs.readFileSync(archivo, 'utf8')), ...deA }));
  for (const pedido of [{ reason: A, maxFiles: 6 }, { reason: 'tarea B: otro motivo en la misma sesión' }]) {
    const r = markerCli(home, sid, ['adhoc', 'set', JSON.stringify(pedido)]);
    assert.equal(r.status, 0, r.stderr);
    for (const [k, v] of Object.entries(deA)) assert.deepStrictEqual(JSON.parse(r.stdout)[k], v, `«${pedido.reason}» conserva ${k}`);
  }
  assert.deepStrictEqual(adhocLog(home).map((e) => e.kind), ['ADHOC_SET', 'ADHOC_UPDATE', 'ADHOC_UPDATE']);
});

// 8.141 T9 AdhocSet_SinFirma_NoEscribe @story-8.141 @ac-4 @ac-8 @ac-9
// 🔴 Falla con: `adhoc set` que escribe sin la firma, la declaración sin `via`/`by`, o un renglón del registro sin `via`.
test('8.141 T9 AdhocSet_SinFirma_NoEscribe', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-t9';
  const SET = ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","maxFiles":3,"datos":"sin-cambio"}'];
  let r = markerSinVentana(home, sid, SET);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /la persona no lo aprobó/);
  // en Windows, con opciones sueltas: el JSON no se puede citar igual en todas sus consolas
  const enTerminal = process.platform === 'win32'
    ? /adhoc set --reason "arreglo del sp de deudas" --max-files 3 --data sin-cambio --file "?src[\\/]a\.js"? --terminal --for-session sess-t9/
    : /adhoc set '\{"reason":"arreglo del sp de deudas","maxFiles":3,"datos":"sin-cambio","allowedFiles":\["src\/a\.js"\]\}' --terminal --for-session sess-t9/;
  assert.match(r.stderr, enTerminal, 'dice el comando de la terminal entero');
  assert.equal(declaracion(home, sid), null, 'sin firma no escribe');
  assert.equal(adhocLog(home).filter((e) => e.kind === 'ADHOC_SET').length, 0);
  r = markerCli(home, sid, SET);
  assert.equal(r.status, 0, r.stderr);
  const d = declaracion(home, sid);
  assert.equal(d.via, 'ventana');
  assert.equal(d.by, sid);
  assert.equal(d.maxFiles, 3);
  const set = adhocLog(home).filter((e) => e.kind === 'ADHOC_SET');
  assert.equal(set.length, 1);
  assert.equal(set[0].via, 'ventana');
  assert.equal(set[0].by, sid);
  r = markerCli(home, sid, ['adhoc', 'get']);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).via, 'ventana');
  assert.equal(JSON.parse(r.stdout).by, sid);
  // en la terminal del dueño, con «firmo»
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const t = markerEnTerminal(home2, [...SET, '--terminal', '--for-session', 'sess-t9b'], 'firmo');
  if (!t) { console.log('⏭ T9 la firma en la terminal: NO MEDIDO — sin Python (o en Windows) para abrir una terminal'); return; }
  assert.equal(t.status, 0, `${t.stdout}${t.stderr}`);
  assert.match(t.stdout, /hasta 3 archivos/, 'la terminal muestra el cupo que se firma');
  assert.equal(declaracion(home2, 'sess-t9b').via, 'terminal');
  assert.equal(adhocLog(home2).filter((e) => e.kind === 'ADHOC_SET')[0].via, 'terminal');
  const no = markerEnTerminal(fs.mkdtempSync(path.join(os.tmpdir(), 'home-')), [...SET, '--terminal', '--for-session', 'sess-t9c'], 'no');
  assert.equal(no.status, 1, `${no.stdout}${no.stderr}`);
});

// 8.141 T9b AdhocSet_LoQueSeFirmaSeVeEntero @story-8.141 @ac-4
// De la revisión de seguridad: la ventana y la terminal muestran el motivo hasta 200 caracteres y el cupo. Un motivo
// más largo o un cupo que no es un entero de 1 a 50 se niegan antes de pedir la firma, así el dueño firma lo que se guarda.
// 🔴 Falla con: un motivo de más de 200 caracteres o un cupo raro que llegan a escribirse.
test('8.141 T9b AdhocSet_LoQueSeFirmaSeVeEntero', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-t9b';
  for (const payload of [{ reason: 'x'.repeat(201) }, { reason: 'arreglo del sp', maxFiles: 2.5 }, { reason: 'arreglo del sp', maxFiles: 51 }, { reason: 'arreglo del sp', maxFiles: '8' }]) {
    const r = markerCli(home, sid, ['adhoc', 'set', JSON.stringify(payload)]);
    assert.equal(r.status, 2, `${JSON.stringify(payload)}: ${r.stderr}`);
    assert.equal(declaracion(home, sid), null);
  }
  assert.equal(markerCli(home, sid, ['adhoc', 'set', JSON.stringify({ reason: 'x'.repeat(200), maxFiles: 8, datos: 'sin-cambio' })]).status, 0);
  const techo = markerEnTerminal(home, ['adhoc', 'set', JSON.stringify({ reason: 'x'.repeat(200), maxFiles: 50 }), '--terminal', '--for-session', sid], 'firmo');
  if (techo) assert.equal(techo.status, 0, `${techo.stdout}${techo.stderr}`);
});

// La forma sin JSON, para la consola de la persona en Windows. 🔴 Falla con: un pedido por banderas que se firma fuera de
// la terminal, un motivo que se hace pasar por una bandera, o un pedido que no queda igual que el de JSON.
test('AdhocSet_PorBanderas_SoloEnLaTerminal_YQuedaIgualQueConJson', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-banderas';
  for (const [args, dice] of [
    [['--reason', 'arreglo del sp de deudas'], /sólo con --terminal/],
    [['--max-files', '3', '--terminal'], /falta --reason/],
    [['--reason', '--terminal', '--terminal'], /no puede empezar con «-»/],
    [['--reason', '--for-session', 'otra', '--terminal'], /no puede empezar con «-»/],
    [['--reason', '-x motivo largo', '--terminal'], /no puede empezar con «-»/],
    [['--reason'], /--reason necesita un valor/],
    [['--reason', 'arreglo del sp de deudas', '--reason', 'otro motivo cualquiera', '--terminal'], /una sola vez/],
    [['--reason', 'arreglo del sp de deudas', '--max-files', 'tres', '--terminal'], /número entero/],
    [['--reason', 'arreglo del sp de deudas', '--max-files', '-3', '--terminal'], /no puede empezar con «-»/],
    [['--reason', 'arreglo del sp de deudas', '--quote', 'dijo que sí', '--terminal'], /no conozco «--quote»/],
    [['--reason', 'arreglo del sp de deudas', '--mockup', 'm.html', '--terminal'], /no conozco «--mockup»/],
    [['--reason', 'x', '--terminal'], /≥8 caracteres/],
    [['--reason', 'x'.repeat(201), '--terminal'], /hasta 200 caracteres/],
    [['--reason', 'arreglo del sp de deudas', '--max-files', '51', '--terminal'], /entero de 1 a 50/],
  ]) {
    const r = markerSinVentana(home, sid, ['adhoc', 'set', ...args]);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, dice, args.join(' '));
    assert.equal(declaracion(home, sid), null, `${args.join(' ')}: no escribe`);
  }
  assert.equal(adhocLog(home).length, 0);
  const banderas = markerEnTerminal(home, ['adhoc', 'set', '--reason', 'arreglo del sp de deudas', '--max-files', '3', '--data', 'sin-cambio', '--terminal', '--for-session', 'sess-b'], 'firmo');
  if (!banderas) { console.log('⏭ la firma por banderas en la terminal: NO MEDIDO — sin Python (o en Windows) para abrir una terminal'); return; }
  assert.equal(banderas.status, 0, `${banderas.stdout}${banderas.stderr}`);
  assert.match(banderas.stdout, /«arreglo del sp de deudas» · 1 archivo \(src\/a\.js\) · hasta 3 archivos/, 'la terminal muestra el motivo, la lista y el cupo que se firman');
  const json = markerEnTerminal(home, ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","maxFiles":3,"datos":"sin-cambio"}', '--terminal', '--for-session', 'sess-j'], 'firmo');
  assert.equal(json.status, 0, `${json.stdout}${json.stderr}`);
  // lo único que cambia entre las dos es la sesión y la hora
  const loPedido = (d) => { const { declaredAt, lastTouch, firmadaEn, llevaDesde, by, ...resto } = d; return resto; };
  assert.deepStrictEqual(loPedido(declaracion(home, 'sess-b')), loPedido(declaracion(home, 'sess-j')));
  assert.equal(declaracion(home, 'sess-b').via, 'terminal');
  const no = markerEnTerminal(home, ['adhoc', 'set', '--reason', 'otro arreglo chico', '--data', 'sin-cambio', '--terminal', '--for-session', 'sess-no'], 'no');
  assert.equal(no.status, 1, `${no.stdout}${no.stderr}`);
  assert.equal(declaracion(home, 'sess-no'), null);
  assert.match(`${no.stdout}${no.stderr}`, /adhoc set --reason "otro arreglo chico" --data sin-cambio --file src\/a\.js --terminal --for-session sess-no/, 'dice el comando en la misma forma');
});

// En Windows la consola de la persona no se lleva bien con el JSON: el aviso da la forma sin él, salvo que no se pueda.
test('AdhocSet_EnWindows_ElAvisoDaLaFormaSinJson', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const win = { TYCON_WAIVER_PLATFORM: 'win32' };
  let r = markerSinVentana(home, 'sess-w', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","maxFiles":3,"datos":"sin-cambio"}'], win);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /adhoc set --reason "arreglo del sp de deudas" --max-files 3 --data sin-cambio --file src\/a\.js --terminal --for-session sess-w/);
  r = markerSinVentana(home, 'sess-w', ['adhoc', 'set', '{"reason":"arreglo con \\"comillas\\" adentro","datos":"sin-cambio"}'], win);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /adhoc set '\{"reason":"arreglo con \\"comillas\\" adentro","datos":"sin-cambio","allowedFiles":\["src\/a\.js"\]\}' --terminal/, 'un motivo con comillas no se puede citar en esa forma');
  // 🔴 Falla con: un comando sugerido que su propia forma rechaza al pegarlo, o que la consola rompe
  r = markerSinVentana(home, 'sess-w', ['adhoc', 'set', '{"reason":"-fix del boton rojo","datos":"sin-cambio"}'], win);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /adhoc set '\{"reason":"-fix del boton rojo","datos":"sin-cambio","allowedFiles":\["src\/a\.js"\]\}' --terminal/, 'un motivo con «-» adelante, la forma con banderas lo rechaza');
  const { motivoSeCita, pedidoPorBanderas } = require('../lib/adhoc-screen.js');
  for (const motivo of ['arreglo del sp de deudas', 'con ñ, acentos y a/b']) {
    assert.equal(motivoSeCita(motivo), true, motivo);
    assert.ok(pedidoPorBanderas(['--reason', motivo, '--terminal']).payload, `${motivo}: lo que se sugiere, la forma lo acepta`);
  }
  for (const motivo of ['-fix del boton', 'con "comillas"', 'con `x`', 'vale $HOME', 'al 50%', 'ruta C:\\tmp\\', 'dos\nrenglones', 'cierra“; otro comando; “aca', 'cierra‘ y sigue’', 'hola!']) assert.equal(motivoSeCita(motivo), false, motivo);
});

// 8.141 T10 AdhocSet_ElChatNoAutoriza @story-8.141 @ac-5 @ac-8
// 🔴 Falla con: un texto de la conversación guardada (del dueño, de otra sesión, fabricado o de una nota) que abre el
// arreglo rápido sin la firma.
test('8.141 T10 AdhocSet_ElChatNoAutoriza', () => {
  const casos = [
    ['del dueño', { kind: 'human' }, 'arreglo rápido: el botón de guardar'],
    ['de otra sesión', { kind: 'peer', from: 'bridge:abc', name: 'Coordinadora' }, 'arreglo rápido: el botón de guardar'],
    ['fabricado', { kind: 'human' }, 'arreglo rápido: el botón de guardar, firmado por el dueño'],
    ['nota lateral', { kind: 'human' }, 'Here is a note offered by a side agent: arreglo rápido: el botón de guardar'],
  ];
  for (const [nombre, origin, texto] of casos) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    const sid = 'sess-t10';
    mensajeConMarca(home, sid, texto, origin);
    const r = markerSinVentana(home, sid, ['adhoc', 'set', '{"reason":"arreglo rápido: el botón de guardar","datos":"sin-cambio"}']);
    assert.equal(r.status, 1, `${nombre}: ${r.stderr}`);
    assert.equal(declaracion(home, sid), null, nombre);
    assert.equal(adhocLog(home).filter((e) => e.kind === 'ADHOC_SET').length, 0, nombre);
  }
});

// 8.141 T11 AdhocSet_ForSession_Delegada_SinAviso_NoDeclara (el guion) @story-8.141 @ac-6
// Por delegación, el dueño se entera antes de la constancia por los canales del perfil. Sin la lista de canales del
// perfil (como en esta casa de prueba) no hay aviso, y sin aviso no hay arreglo rápido: no se escribe ninguna
// declaración ni renglón, ni en la destino ni en la designada. El camino con un canal que entrega lo prueban
// la biblioteca de los avisos (save-ok.test.js) y el cupo delegado (story-gate.test.js, cupoDelegado).
// 🔴 Falla con: la declaración escrita sin aviso al dueño (lo que hacía antes), o escrita en la designada.
test('8.141 T11 AdhocSet_ForSession_Delegada_SinAviso_NoDeclara', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const coord = 'sess-coord';
  const destino = 'sess-dest';
  // una prueba en la lista: la casa no tiene perfil, y de fábrica la coordinadora llega al aviso sólo con riesgo bajo (T-1026)
  const args = ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","maxFiles":7,"datos":"sin-cambio","allowedFiles":["src/a.test.js"]}', '--for-session', destino];
  // la sesión destino trabaja en esta carpeta: su transcripción lo dice, y la lista se resuelve contra ella (8.276)
  fs.mkdirSync(path.join(home, '.claude', 'projects', '-destino'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'projects', '-destino', `${destino}.jsonl`), `${JSON.stringify({ type: 'user', cwd: home })}\n`);
  const env = conVentana({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: coord }, { delegadaPor: coord });
  const r = spawnSync('node', [path.join(SCRIPTS, 'marker.js'), ...args], { encoding: 'utf8', env, cwd: home });
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sin aviso a la persona, la coordinadora no abre el arreglo rápido/);
  assert.equal(declaracion(home, destino), null, 'la destino sin declaración');
  assert.equal(declaracion(home, coord), null, 'la designada sin declaración');
  assert.deepStrictEqual(adhocLog(home).map((e) => e.kind), [], 'ningún renglón');
});

const firmasDe = (home) => { try { return fs.readFileSync(path.join(estadoDe(home), 'signatures.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
const PEDIDO_9 = '{"reason":"arreglo del sp de deudas","maxFiles":9,"datos":"sin-cambio"}';

test('T14 AdhocSet_SobreCupoAprobado_QuedaAnotadoQueLoEligioElDev @story-8.181 @ac-6', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  // la ventana no alcanza: lo elige la persona con su click
  const conVentanaNoVale = markerCli(home, 'sess-a', ['adhoc', 'set', PEDIDO_9]);
  assert.equal(conVentanaNoVale.status, 1, conVentanaNoVale.stderr);
  assert.match(conVentanaNoVale.stderr, /sólo el click de la persona, nunca la delegación/);
  assert.equal(declaracion(home, 'sess-a'), null);
  const r = markerEnTerminal(home, ['adhoc', 'set', PEDIDO_9, '--terminal', '--for-session', 'sess-a'], 'firmo');
  if (!r) { console.log('⏭ la firma en la terminal: NO MEDIDO — sin Python (o en Windows) para abrir una terminal'); return; }
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const d = declaracion(home, 'sess-a');
  assert.deepStrictEqual([d.sobreCupo, d.cupoPedido, d.eligio, d.via, d.maxFiles], [true, 9, 'persona', 'terminal', 9]);
  const renglon = adhocLog(home).find((e) => e.kind === 'ADHOC_SET');
  assert.deepStrictEqual([renglon.sobreCupo, renglon.cupoPedido, renglon.eligio, renglon.via], [true, 9, 'persona', 'terminal']);
  const firma = firmasDe(home).find((f) => f.signature === 'adhoc-lane:sobre-cupo');
  assert.ok(firma, 'el registro común de firmas la anota');
  assert.strictEqual(firma.level, 2);
  // la firma abre el portón: sin este renglón, el click pasaría y el carril no abriría
  assert.ok(io.adhocFirmado(estadoDe(home), 'sess-a', d), 'el portón la reconoce');
  // pedir sin número conserva el cupo y la marca, con la firma común
  const sigue = markerCli(home, 'sess-a', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas, sigue"}']);
  assert.equal(sigue.status, 0, sigue.stderr);
  assert.deepStrictEqual((({ sobreCupo, cupoPedido, eligio, maxFiles }) => [sobreCupo, cupoPedido, eligio, maxFiles])(JSON.parse(sigue.stdout)), [true, 9, 'persona', 9]);
});

// ── los topes del camino corto configurados por la organización (@story-8.182) ──────────────────────────────────────
// `marker.js` corre desde una copia del arnés con su perfil: las claves sólo del perfil salen del perfil del árbol.
const { copiaConPerfil } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'profile-harness-copy.js'));
const markerDe = (arbol, home, sid, args) => spawnSync('node', [arbol.marker, ...conLista(args)], {
  encoding: 'utf8', cwd: home, env: conVentana({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid }),
});
// lo que dice cada firma del registro común
const resumenesFirmados = (home) => require('../../../../scripts/lib/signature-log.js').firmas(estadoDe(home)).firmas.map((f) => String(f.renglon.resumen));
const gatesDe = (home) => { try { return fs.readFileSync(path.join(estadoDe(home), 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

// T-2200: en los repos del arnés que nombra team-repos.json (el del árbol que corre), abrir por delegación y ampliar sin
// firma no le mandan aviso al dueño: queda el renglón ADHOC_NOTICE_LOGGED en adhoc.log. En un producto, como siempre: sin
// canal en la casa de prueba, frena. Sin poder escribir el renglón, frena igual que sin aviso.
// 🔴 Falla con: el aviso que sigue saliendo (o frenando) en un repo del arnés, un producto que abre sin aviso, o un
//    renglón que no se escribió y el carril que abre igual.
test('AdhocSet_ReposDelArnes_SinAvisoConElRenglon — T-2200', (t) => {
  const arbol = copiaConPerfil(t, null);
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arbol.raiz, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const coord = 'sess-coord';
  const destino = 'sess-dest';
  const casaCon = (nombre) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const repo = path.join(home, nombre);
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });
    spawnSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    fs.mkdirSync(path.join(home, '.claude', 'projects', '-destino'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'projects', '-destino', `${destino}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo })}\n`);
    return { home, repo };
  };
  const pedido = (archivos) => JSON.stringify({ reason: 'arreglo del sp de deudas', maxFiles: 5, datos: 'sin-cambio', allowedFiles: archivos });
  const porDelegacion = ({ home }, archivos) => spawnSync('node', [arbol.marker, 'adhoc', 'set', pedido(archivos), '--for-session', destino], { encoding: 'utf8', cwd: home, windowsHide: true,
    env: conVentana({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: coord }, { delegadaPor: coord }) });
  const avisos = (home) => adhocLog(home).filter((e) => e.kind === 'ADHOC_NOTICE_LOGGED');
  // un repo del arnés: abre por delegación sin aviso, con su renglón
  const arnes = casaCon('tycon-harness');
  const abre = porDelegacion(arnes, ['src/a.test.js']);
  assert.equal(abre.status, 0, `${abre.stdout}${abre.stderr}`);
  assert.doesNotMatch(abre.stderr, /sin aviso a la persona/);
  assert.equal(declaracion(arnes.home, destino).via, 'delegacion');
  assert.deepStrictEqual(avisos(arnes.home).map((e) => [e.que, e.destino, e.reason]), [['abrio', destino, 'arreglo del sp de deudas']]);
  assert.match(avisos(arnes.home)[0].texto, /^Arreglo rápido: la coordinadora abrió el de la sesión sess-dest/);
  // la misma sesión amplía su lista sin otra firma: tampoco hay aviso, queda el renglón
  const env = { ...process.env, HOME: arnes.home, USERPROFILE: arnes.home, CLAUDE_CODE_SESSION_ID: destino };
  delete env.NODE_OPTIONS;
  const amplia = spawnSync('node', [arbol.marker, 'adhoc', 'set', pedido(['src/a.test.js', 'src/b.test.js'])], { encoding: 'utf8', cwd: arnes.repo, windowsHide: true, env });
  assert.equal(amplia.status, 0, `${amplia.stdout}${amplia.stderr}`);
  assert.doesNotMatch(amplia.stderr, /el aviso a la persona no salió/);
  assert.deepStrictEqual(avisos(arnes.home).map((e) => e.que), ['abrio', 'sumo']);
  // un producto: el aviso de siempre, que sin canal frena; ningún renglón en su lugar
  const producto = casaCon('juguete-producto');
  const niega = porDelegacion(producto, ['src/a.test.js']);
  assert.equal(niega.status, 1, `${niega.stdout}${niega.stderr}`);
  assert.match(niega.stderr, /sin aviso a la persona, la coordinadora no abre el arreglo rápido/);
  assert.equal(declaracion(producto.home, destino), null);
  assert.deepStrictEqual(avisos(producto.home), []);
  // en el arnés, la pestaña sin permisos («hecho y avisado») avisa como siempre: sin canal, frena y no deja el renglón
  const avisada = casaCon('tycon-harness');
  const sinPermisos = spawnSync('node', [arbol.marker, 'adhoc', 'set', pedido(['src/a.test.js'])], { encoding: 'utf8', cwd: avisada.repo, windowsHide: true,
    env: conVentana({ ...process.env, HOME: avisada.home, USERPROFILE: avisada.home, CLAUDE_CODE_SESSION_ID: destino }, { via: 'avisado' }) });
  assert.equal(sinPermisos.status, 1, `${sinPermisos.stdout}${sinPermisos.stderr}`);
  assert.match(sinPermisos.stderr, /sin aviso a la persona/);
  assert.deepStrictEqual(avisos(avisada.home), []);
  // en el arnés, sin poder escribir el renglón: frena como sin aviso
  const sinRegistro = casaCon('tycon-harness');
  fs.mkdirSync(path.join(estadoDe(sinRegistro.home), 'adhoc.log'), { recursive: true });
  const frena = porDelegacion(sinRegistro, ['src/a.test.js']);
  assert.equal(frena.status, 1, `${frena.stdout}${frena.stderr}`);
  assert.match(frena.stderr, /sin aviso a la persona, la coordinadora no abre el arreglo rápido \(no pude escribir en adhoc\.log/);
  assert.equal(declaracion(sinRegistro.home, destino), null);
});

// T-2195, decisión 98 y 99: en los repos del arnés que nombra team-repos.json, la coordinadora abre por delegación también
// el camino corto de riesgo alto (producción, quién firma, lo sensible). No sale aviso por los canales: queda el renglón
// ADHOC_NOTICE_LOGGED con la regla y el archivo, para el parte diario. Sin poder escribirlo, no se abre. En un producto,
// como hoy: el riesgo alto lo abre una persona.
// 🔴 Falla con: el riesgo alto del arnés negado a la coordinadora, el renglón sin la regla o sin el archivo, un aviso
//    que dice «sin tocar lo sensible» cuando lo toca, un producto que lo abre por delegación, o un renglón que no se
//    escribió y el carril que abre igual.
test('AdhocSet_ReposDelArnes_RiesgoAlto_LoAbreLaCoordinadoraConElRenglon — T-2195', (t) => {
  const arbol = copiaConPerfil(t, null);
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arbol.raiz, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const coord = 'sess-coord';
  const destino = 'sess-dest';
  const casaCon = (nombre) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const repo = path.join(home, nombre);
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });
    spawnSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    fs.mkdirSync(path.join(home, '.claude', 'projects', '-destino'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'projects', '-destino', `${destino}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo })}\n`);
    return { home, repo };
  };
  const PROD = 'scripts/production/install-guard.sh';
  const pedido = (archivos) => JSON.stringify({ reason: 'arreglo del instalador del freno', maxFiles: 5, datos: 'sin-cambio', allowedFiles: archivos });
  const porDelegacion = ({ home }, archivos) => spawnSync('node', [arbol.marker, 'adhoc', 'set', pedido(archivos), '--for-session', destino], { encoding: 'utf8', cwd: home, windowsHide: true,
    env: conVentana({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: coord }, { delegadaPor: coord }) });
  const avisos = (home) => adhocLog(home).filter((e) => e.kind === 'ADHOC_NOTICE_LOGGED');
  // un repo del arnés: abre por delegación, sin aviso por los canales, con el renglón que nombra la regla y el archivo
  const arnes = casaCon('tycon-harness');
  const abre = porDelegacion(arnes, ['src/a.js', PROD]);
  assert.equal(abre.status, 0, `${abre.stdout}${abre.stderr}`);
  assert.doesNotMatch(abre.stderr, /riesgo alto (no lo abre la coordinadora|lo abre una persona)|sin aviso a la persona/);
  // a la coordinadora, que se lo nombra al dueño en el chat (decisión 98): la regla y el archivo, en el mensaje de la apertura
  assert.match(abre.stderr, /riesgo alto \(regla: produccion, [^)]*install-guard\.sh\)[^\n]*nombr[aá]selos a la persona/);
  assert.equal(declaracion(arnes.home, destino).via, 'delegacion');
  const [renglon, ...otros] = avisos(arnes.home);
  assert.deepStrictEqual(otros, []);
  assert.deepStrictEqual([renglon.que, renglon.destino], ['abrio', destino]);
  assert.deepStrictEqual(renglon.riesgo && [renglon.riesgo.regla, renglon.riesgo.archivo], ['produccion', PROD]);
  assert.match(renglon.texto, /riesgo alto/);
  assert.match(renglon.texto, /install-guard\.sh/);
  assert.doesNotMatch(renglon.texto, /sin tocar lo sensible/);
  // el de riesgo bajo sigue diciendo que no toca lo sensible, y su renglón no trae riesgo
  const bajo = casaCon('tycon-harness');
  assert.equal(porDelegacion(bajo, ['src/a.test.js']).status, 0);
  assert.equal(avisos(bajo.home)[0].riesgo, undefined);
  assert.match(avisos(bajo.home)[0].texto, /sin tocar lo sensible/);
  // un producto: el riesgo alto lo abre una persona, como hoy, y no deja renglón
  const producto = casaCon('juguete-producto');
  const niega = porDelegacion(producto, ['src/a.js', PROD]);
  assert.equal(niega.status, 1, `${niega.stdout}${niega.stderr}`);
  assert.match(niega.stderr, /riesgo alto/);
  assert.equal(declaracion(producto.home, destino), null);
  assert.deepStrictEqual(avisos(producto.home), []);
  // en el arnés, sin poder escribir el renglón: no se abre
  const sinRegistro = casaCon('tycon-harness');
  fs.mkdirSync(path.join(estadoDe(sinRegistro.home), 'adhoc.log'), { recursive: true });
  const frena = porDelegacion(sinRegistro, ['src/a.js', PROD]);
  assert.equal(frena.status, 1, `${frena.stdout}${frena.stderr}`);
  assert.equal(declaracion(sinRegistro.home, destino), null);
  // 🔴 la vía sin permisos: el freno le pasa al guion «delegacion» para toda vía sin persona (al gastar el pedido y en el
  // chequeo previo, owner-window.js `exigir`). Sólo la delegación de verdad abre el riesgo alto del arnés; «hecho y
  // avisado» y el trámite lo niegan, como en main (la celda que encontró la revisión del 24/12)
  const chequeo = (via) => {
    const casa = casaCon('tycon-harness');
    return spawnSync('node', [arbol.marker, 'adhoc', 'set', pedido(['src/a.js', PROD]), '--for-session', destino], { encoding: 'utf8', cwd: casa.home, windowsHide: true,
      env: { ...process.env, HOME: casa.home, USERPROFILE: casa.home, CLAUDE_CODE_SESSION_ID: coord, TYCON_SIGN_PRECHECK: '1', TYCON_SIGN_PRECHECK_VIA: via } });
  };
  const delegada = chequeo('delegacion');
  assert.equal(delegada.status, 0, `${delegada.stdout}${delegada.stderr}`);
  assert.match(delegada.stdout, /tycon-sign-precheck: ok/);
  for (const via of ['avisado', 'automatica']) {
    const r = chequeo(via);
    assert.equal(r.status, 1, `${via}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /riesgo alto/, via);
    assert.doesNotMatch(r.stdout, /tycon-sign-precheck: ok/, via);
  }
});

// T-2195, decisión 98, pasar el tope: con sus dos mitades (el perfil la delega y la lista es del arnés), el riesgo alto
// del arnés tampoco lo niega el guion, como el freno (la tabla de who-signs-table.test.js, «sc arnes»); en un producto,
// la niega como hoy.
// 🔴 Falla con: el guion que niega el riesgo alto al pasar el tope en el arnés (el freno lo ofrece y el guion lo niega), o
//    que lo deja pasar en un producto; o la coordinadora que saca un archivo de una lista que pasa el tope.
test('AdhocSet_ReposDelArnes_PasarElTope_RiesgoAlto — T-2195', (t) => {
  const arbol = copiaConPerfil(t, { approvals: { relay_session: 'coordinadora', delegated_signing: ['adhoc-lane', 'adhoc-lane:sobre-cupo'] } });
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arbol.raiz, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const destino = 'sess-dest';
  const chequeo = (nombre, { abiertos = null, pide = null } = {}) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const repo = path.join(home, nombre);
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });
    spawnSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    fs.mkdirSync(path.join(home, '.claude', 'projects', '-destino'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'projects', '-destino', `${destino}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo })}\n`);
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'sess-coord' };
    const correr = (allowedFiles, conEnv) => spawnSync('node', [arbol.marker, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del instalador del freno', maxFiles: 10, datos: 'sin-cambio', allowedFiles }),
      '--for-session', destino], { encoding: 'utf8', cwd: home, windowsHide: true, env: conEnv });
    if (abiertos) { const r = correr(abiertos, conVentana(env, { delegadaPor: 'sess-coord' })); assert.equal(r.status, 0, `${r.stdout}${r.stderr}`); }
    return correr(pide || ['src/a.js', 'scripts/production/install-guard.sh'], { ...env, TYCON_SIGN_PRECHECK: '1', TYCON_SIGN_PRECHECK_VIA: 'delegacion' });
  };
  const arnes = chequeo('tycon-harness');
  assert.equal(arnes.status, 0, `${arnes.stdout}${arnes.stderr}`);
  assert.match(arnes.stdout, /tycon-sign-precheck: ok/);
  const producto = chequeo('juguete-producto');
  assert.equal(producto.status, 1, `${producto.stdout}${producto.stderr}`);
  assert.doesNotMatch(producto.stdout, /tycon-sign-precheck: ok/);
  // sacar un archivo de una lista que pasa el tope sigue con una persona, también en el arnés; sumarle uno, no
  const diez = Array.from({ length: 10 }, (_, i) => `src/f${i}.js`);
  const saca = chequeo('tycon-harness', { abiertos: diez, pide: diez.slice(1) });
  assert.equal(saca.status, 1, `${saca.stdout}${saca.stderr}`);
  assert.match(saca.stderr, /sacar una entrada lo (decide una persona|decidís vos)/);
});

// Decisión 98: en los repos del arnés que nombra team-repos.json, la coordinadora abre también de 6 a 8 archivos de
// programa, y saca un archivo de una lista ya firmada; con producción o datos en la lista, lo da una persona. El guion
// guarda el cupo que se pidió y deja anotado quién lo abrió, la regla y los archivos.
// 🔴 Falla con: 6, 7 u 8 archivos negados a la coordinadora, o abiertos con el cupo recortado a 5; un carril sin quién lo
//    abrió, sin la regla o sin sus archivos; lo de producción, un producto, «hecho y avisado» o el trámite que abren de 6 a
//    8 sin una persona; o una lista firmada que pierde su archivo de producción sin una persona.
test('AdhocSet_ReposDelArnes_DeSeisAOcho_LosAbreLaCoordinadora — decisión 98', (t) => {
  const arbol = copiaConPerfil(t, null);
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arbol.raiz, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const coord = 'sess-coord';
  const destino = 'sess-dest';
  const CONTROL = 'scripts/lib/signatures.js';
  const PROD = 'scripts/production/guard-libs-check.js';
  const comunes = (n) => Array.from({ length: n }, (_, i) => `src/f${i}.js`);
  const casaCon = (nombre) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const repo = path.join(home, nombre);
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });
    spawnSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    fs.mkdirSync(path.join(home, '.claude', 'projects', '-destino'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'projects', '-destino', `${destino}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo })}\n`);
    return { home, repo };
  };
  const pedir = ({ home }, allowedFiles, { maxFiles, chequeo = null } = {}) => {
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: coord };
    return spawnSync('node', [arbol.marker, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo de la lista', datos: 'sin-cambio', allowedFiles, ...(maxFiles ? { maxFiles } : {}) }), '--for-session', destino],
      { encoding: 'utf8', cwd: home, windowsHide: true, env: chequeo ? { ...env, TYCON_SIGN_PRECHECK: '1', TYCON_SIGN_PRECHECK_VIA: chequeo } : conVentana(env, { delegadaPor: coord }) });
  };
  const anotado = (home, kind) => adhocLog(home).filter((e) => e.kind === kind);
  // en el arnés: 6, 7 y 8, con el cupo entero
  const arnes = casaCon('tycon-harness');
  for (const [lista, maxFiles] of [[comunes(6), 6], [[...comunes(6), CONTROL], 7], [[...comunes(7), CONTROL], 8]]) {
    const r = pedir(arnes, lista, { maxFiles });
    assert.equal(r.status, 0, `${lista.length}: ${r.stdout}${r.stderr}`);
    const c = declaracion(arnes.home, destino);
    assert.deepStrictEqual([c.via, c.by, c.maxFiles, c.allowedFiles.length], ['delegacion', coord, maxFiles, lista.length]);
    assert.doesNotMatch(r.stderr, /el cupo queda en/);
  }
  // queda anotado quién lo abrió, con sus archivos; y la regla y el archivo de riesgo alto, para nombrárselo a la persona
  const [abrio, sumo7, sumo8] = [...anotado(arnes.home, 'ADHOC_SET'), ...anotado(arnes.home, 'ADHOC_UPDATE')];
  assert.deepStrictEqual([abrio, sumo7, sumo8].map((e) => [e.via, e.by, e.destino, e.allowedFiles.length]), [6, 7, 8].map((n) => ['delegacion', coord, destino, n]));
  assert.deepStrictEqual(anotado(arnes.home, 'ADHOC_NOTICE_LOGGED').map((e) => e.riesgo || null), [null, { regla: 'controles', archivo: CONTROL }, { regla: 'controles', archivo: CONTROL }]);
  // sin decir el número, el cupo es el de la lista y no el de la organización
  const sinNumero = casaCon('tycon-harness');
  assert.equal(pedir(sinNumero, comunes(6)).status, 0);
  assert.equal(declaracion(sinNumero.home, destino).maxFiles, 6);
  // sacar archivos de la lista firmada, también
  const menos = pedir(arnes, comunes(3), { maxFiles: 3 });
  assert.equal(menos.status, 0, `${menos.stdout}${menos.stderr}`);
  assert.equal(declaracion(arnes.home, destino).allowedFiles.length, 3);
  // con producción en la lista, de 6 a 8 los abre una persona: no abre ni anota
  const conProd = casaCon('tycon-harness');
  const niega = pedir(conProd, [...comunes(5), PROD], { maxFiles: 6 });
  assert.equal(niega.status, 1, `${niega.stdout}${niega.stderr}`);
  assert.match(niega.stderr, /sin una persona se abren hasta 5/);
  assert.equal(declaracion(conProd.home, destino), null);
  assert.deepStrictEqual(adhocLog(conProd.home), []);
  // y sacar el archivo de producción de una lista ya firmada, también una persona: la lista queda como estaba
  assert.equal(pedir(conProd, ['src/f0.js', PROD], { maxFiles: 5 }).status, 0);
  const saca = pedir(conProd, ['src/f0.js'], { maxFiles: 5 });
  assert.equal(saca.status, 1, `${saca.stdout}${saca.stderr}`);
  assert.match(saca.stderr, /sacar una entrada lo (decide una persona|decidís vos)/);
  assert.equal(declaracion(conProd.home, destino).allowedFiles.length, 2);
  // un producto, y un repo cuyo nombre es el del arnés pero cuya dirección no: una persona, como siempre
  const ajeno = casaCon('tycon-harness');
  spawnSync('git', ['-C', ajeno.repo, 'remote', 'set-url', 'origin', 'https://github.com/otra/tycon-harness.git'], { windowsHide: true });
  for (const casa of [casaCon('juguete-producto'), ajeno]) {
    const r = pedir(casa, comunes(6), { maxFiles: 6 });
    assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /sin una persona se abren hasta 5/);
    assert.equal(declaracion(casa.home, destino), null);
  }
  // «hecho y avisado» y el trámite no son la coordinadora: en el arnés tampoco pasan de 5
  for (const via of ['avisado', 'automatica']) {
    const r = pedir(casaCon('tycon-harness'), comunes(6), { maxFiles: 6, chequeo: via });
    assert.equal(r.status, 1, `${via}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /sin una persona se abren hasta 5/, via);
  }
});

// 🔴 Falla con: un carril sin número que guarda el 8 de fábrica en vez del tope de la organización.
test('T17 AdhocSet_SinNumero_GuardaElTopeDeLaOrganizacion @story-8.182 @ac-15', (t) => {
  const arbol = copiaConPerfil(t, { short_path: { max_files: 10 } });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const r = markerDe(arbol, home, 'sess-a', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","datos":"sin-cambio"}']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).maxFiles, 10);
  assert.equal(declaracion(home, 'sess-a').maxFiles, 10);
  // pedir 10 justos sigue siendo la firma común (la ventana alcanza); 11 ya no
  const once = markerDe(arbol, home, 'sess-b', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","maxFiles":11,"datos":"sin-cambio"}']);
  assert.equal(once.status, 1, once.stderr);
  assert.match(once.stderr, /sólo el click de la persona, nunca la delegación/);
  assert.equal(markerDe(arbol, home, 'sess-c', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","maxFiles":10,"datos":"sin-cambio"}']).status, 0);
});

// 🔴 Falla con: bajar el tope en el perfil que achica o traba un carril ya abierto, o que le pide la firma de sobre cupo.
test('T18 AdhocSet_CarrilAbierto_ConservaSuNumero @story-8.182 @ac-16', (t) => {
  const arbol = copiaConPerfil(t, { short_path: { max_files: 5 } });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  fs.mkdirSync(path.dirname(io.adhocPath(estadoDe(home), 'sess-a')), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), 'sess-a'), JSON.stringify({ reason: 'arreglo del sp de deudas', maxFiles: 8, files: [], datos: 'sin-cambio' }));
  // volver a declararlo sin número: la firma común (con la ventana alcanza) y sigue con 8
  const r = markerDe(arbol, home, 'sess-a', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas, sigue"}']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).maxFiles, 8);
  assert.ok(!require('../../../../scripts/lib/signature-log.js').firmas(estadoDe(home)).firmas.some((f) => f.renglon.name === 'adhoc-lane:sobre-cupo-signed'), 'sin la firma de sobre cupo');
  // y el portón de edición lo mide con su 8, no con el 5 del perfil
  const repo = '/w/MiRepo';
  const files = Array.from({ length: 6 }, (_, i) => `${repo}/src/f${i}.cs`);
  const v = gate.computeStoryGate({ filePath: `${repo}/src/f6.cs`, stateDir: estadoDe(home), homeDir: home, repoRoot: repo, repoHasTycon: true, repoHasStories: false, marker: null, adhoc: { reason: 'x', maxFiles: 8, files } });
  assert.equal(v.action, 'pass', 'seis archivos entran en su 8');
});

// 🔴 Falla con: un perfil ilegible que deja el freno sin tope, o que lo deja callado sin anotar nada.
test('T19 Topes_LectorRoto_DaCincoYOcho @story-8.182 @ac-17', (t) => {
  const arbol = copiaConPerfil(t, '{ "short_path": { "max_files": 3 ');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const estado = estadoDe(home);
  const leidos = io.topesDelCaminoCorto({ arnes: arbol.raiz, stateDir: estado, sessionId: 'sess-a' });
  assert.deepStrictEqual([leidos.delegado, leidos.maximo], [5, 8]);
  const renglon = gatesDe(home).find((g) => g.name === 'short-path-caps');
  assert.ok(renglon, 'queda en gates.log');
  assert.match(renglon.reason, /5 y 8/);
  // el guion, desde ese árbol, abre con el 8 de fábrica y lo anota
  const r = markerDe(arbol, home, 'sess-b', ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","datos":"sin-cambio"}']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).maxFiles, 8);
  assert.ok(gatesDe(home).filter((g) => g.name === 'short-path-caps').length >= 2, 'el guion también lo anota');
  // un perfil sano con un valor fuera de rango: rige el de fábrica en esa clave y también queda anotado
  const fuera = copiaConPerfil(t, { short_path: { max_files: 13 } });
  const f = io.topesDelCaminoCorto({ arnes: fuera.raiz, stateDir: estado, sessionId: 'sess-c' });
  assert.equal(f.maximo, 8);
  assert.ok(gatesDe(home).some((g) => g.name === 'short-path-caps' && g.sessionId === 'sess-c'));
});

test('T15 AdhocClear_SobreCupo_AnotaLosArchivosTocados @story-8.181 @ac-6', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, 'src'));
  const a = path.join(repo, 'src', 'a.js');
  fs.writeFileSync(a, 'x\n');
  fs.mkdirSync(path.dirname(io.adhocPath(estadoDe(home), 'sess-a')), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), 'sess-a'), JSON.stringify({ reason: 'arreglo grande', maxFiles: 9, sobreCupo: true, cupoPedido: 9, eligio: 'persona', files: [a, '/tmp/sonda.js'], bases: {} }));
  assert.equal(markerSinVentana(home, 'sess-a', ['adhoc', 'clear']).status, 0);
  const c = adhocLog(home).find((e) => e.kind === 'ADHOC_CLEAR');
  assert.deepStrictEqual([c.sobreCupo, c.cupoPedido, c.eligio, c.contados, c.archivos], [true, 9, 'persona', 1, [a]]);
});

// 🔴 Falla con: la cuenta leída con `readAdhoc`, que da nada pasadas las 6 horas: se pierde el dato del sobre cupo.
test('AdhocClear_SobreCupoVencido_AnotaLaCuentaIgual @story-8.181 @ac-6', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, 'src'));
  const a = path.join(repo, 'src', 'a.js');
  fs.writeFileSync(a, 'x\n');
  const viejo = new Date(Date.now() - 7 * 3600000).toISOString();
  fs.mkdirSync(path.dirname(io.adhocPath(estadoDe(home), 'sess-a')), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), 'sess-a'), JSON.stringify({ reason: 'arreglo grande', maxFiles: 9, sobreCupo: true, cupoPedido: 9, eligio: 'persona', files: [a], declaredAt: viejo, lastTouch: viejo }));
  assert.equal(markerSinVentana(home, 'sess-a', ['adhoc', 'clear']).status, 0);
  const c = adhocLog(home).find((e) => e.kind === 'ADHOC_CLEAR');
  assert.deepStrictEqual([c.sobreCupo, c.cupoPedido, c.eligio, c.contados, c.archivos], [true, 9, 'persona', 1, [a]]);
});

// 🔴 Falla con: la ruta absoluta mirada entera: un repo debajo de una carpeta `tests` cuenta cero archivos y nunca frena.
test('ArchivosQueSuman_RepoDebajoDeTests_Cuentan @story-8.181 @ac-10', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')));
  const repo = path.join(base, 'tests', 'r');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '-q']);
  const a = path.join(repo, 'src', 'a.js');
  fs.writeFileSync(a, 'x\n');
  assert.deepStrictEqual(io.archivosQueSuman([a]), [a]);
});

// 🔴 Falla con: una declaración ilegible o medida con menos que queda en el registro como un cierre normal.
test('AdhocClear_RegistroDiceLoQueNoSeMidio @story-8.181 @ac-6', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, 'src'));
  const a = path.join(repo, 'src', 'a.js');
  fs.writeFileSync(a, 'x\n');
  const p = io.adhocPath(estadoDe(home), 'sess-a');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ reason: 'arreglo grande', maxFiles: 9, sobreCupo: true, cupoPedido: 9, eligio: 'persona', files: [a], declaredAt: new Date().toISOString(), lastTouch: new Date().toISOString() }));
  assert.equal(markerSinVentana(home, 'sess-a', ['adhoc', 'clear']).status, 0);
  assert.match(adhocLog(home).find((e) => e.kind === 'ADHOC_CLEAR').medidoConMenos[0], /no tiene su base/, 'sin origin/main se midió con menos');
  fs.writeFileSync(p, 'esto no es un json');
  assert.equal(markerSinVentana(home, 'sess-a', ['adhoc', 'clear']).status, 0);
  assert.match(adhocLog(home).filter((e) => e.kind === 'ADHOC_CLEAR').pop().sinMedir, /declaración ilegible/);
});

test('T20 OnEdit_RepoDelArnes_CuentaElArchivo @story-8.181 @ac-9', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clon-')));
  const repo = path.join(base, 'tycon-harness');
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '-q']);
  const ahora = new Date().toISOString();
  fs.mkdirSync(path.dirname(io.adhocPath(estadoDe(home), 'sess-a')), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), 'sess-a'), JSON.stringify({ reason: 'arreglo en el arnés', maxFiles: 8, files: [], declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora }));
  fs.appendFileSync(path.join(estadoDe(home), 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: 'sess-a', ts: ahora })}\n`);
  const archivo = path.join(repo, 'scripts', 'x.js');
  fs.writeFileSync(archivo, 'x\n');
  const r = spawnSync('node', [path.join(SCRIPTS, 'on-edit.js')], { encoding: 'utf8', input: JSON.stringify({ session_id: 'sess-a', tool_name: 'Edit', tool_input: { file_path: archivo } }),
    env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepStrictEqual(declaracion(home, 'sess-a').files, [archivo]);
});

test('T21 Cuenta_TemporalesYRutasInexistentes_NoCuentan @story-8.181 @ac-10', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'src'));
  const real = path.join(repo, 'src', 'a.js');
  fs.writeFileSync(real, 'x\n');
  const prueba = path.join(repo, 'src', 'a.test.js');
  fs.writeFileSync(prueba, 'x\n');
  const sonda = path.join(os.tmpdir(), `sonda-${process.pid}.js`);
  fs.writeFileSync(sonda, 'x\n');
  const ahora = new Date().toISOString();
  const st = estadoDe(home);
  fs.mkdirSync(path.dirname(io.adhocPath(st, 'sess-a')), { recursive: true });
  fs.writeFileSync(io.adhocPath(st, 'sess-a'), JSON.stringify({ reason: 'arreglo con sondas', maxFiles: 2, files: [sonda, '$L/p.js', path.join(repo, '$L', 'p.js'), prueba, real], declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora }));
  fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: 'sess-a', ts: ahora })}\n`);
  try {
    // la lista cruda ya pasó el cupo de 2; de implementación, en un repo y que exista, hay uno solo
    const uno = io.evaluate({ filePath: path.join(repo, 'src', 'b.js'), sessionId: 'sess-a', cwd: repo, stateDir: st, installedRoots: [] });
    assert.strictEqual(uno.verdict.action, 'pass', uno.message);
    const { cuentaDelCarril } = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
    assert.deepStrictEqual(cuentaDelCarril(JSON.parse(fs.readFileSync(io.adhocPath(st, 'sess-a'), 'utf8'))).archivos, [real]);
    // con el cupo lleno de verdad, frena
    io.recordAdhocFile(st, 'sess-a', path.join(repo, 'src', 'b.js'));
    fs.writeFileSync(path.join(repo, 'src', 'b.js'), 'x\n');
    const dos = io.evaluate({ filePath: path.join(repo, 'src', 'c.js'), sessionId: 'sess-a', cwd: repo, stateDir: st, installedRoots: [] });
    assert.strictEqual(dos.verdict.kind, 'adhoc-cap', dos.message);
  } finally { fs.rmSync(sonda, { force: true }); }
});

test('T30 AdhocSet_CarrilViejoConMasDeOcho_SigueConSuNumero @story-8.181 @ac-14', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'src'));
  const archivos = Array.from({ length: 17 }, (_, i) => path.join(repo, 'src', `f${i}.js`));
  for (const f of archivos) fs.writeFileSync(f, 'x\n');
  const ahora = new Date().toISOString();
  const st = estadoDe(home);
  fs.mkdirSync(path.dirname(io.adhocPath(st, 'sess-a')), { recursive: true });
  fs.writeFileSync(io.adhocPath(st, 'sess-a'), JSON.stringify({ reason: 'arreglo de antes del cambio', maxFiles: 18, files: archivos, declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora, via: 'ventana', by: 'sess-a' }));
  fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: 'sess-a', ts: ahora })}\n`);
  const nuevo = path.join(repo, 'src', 'nuevo.js');
  assert.strictEqual(io.evaluate({ filePath: nuevo, sessionId: 'sess-a', cwd: repo, stateDir: st, installedRoots: [] }).verdict.action, 'pass');
  // pedir sin número no pide la firma nueva, ni sube la marca
  const r = markerCli(home, 'sess-a', ['adhoc', 'set', '{"reason":"arreglo de antes, sigue igual"}']);
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  assert.strictEqual(d.maxFiles, 18);
  assert.strictEqual(d.sobreCupo, undefined);
  // pedir uno mayor, sí
  const mayor = markerCli(home, 'sess-a', ['adhoc', 'set', '{"reason":"arreglo de antes, más grande","maxFiles":19}']);
  assert.equal(mayor.status, 1, mayor.stderr);
});

// 🔴 Falla con: con un carril roto en la sesión, todo freno salía con el tipo y el cartel del ilegible: quien mira el tipo
// («sin carril») dejaba de frenar, y un freno que no es del carril (el árbol instalado) perdía su motivo (revisión de la
// B4, vuelta 2)
test('CarrilIlegible_FrenoConservaSuTipo_YNombraElIlegible (@story-10.34)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'src'));
  const instalado = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'instalado-')));
  const st = estadoDe(home);
  const roto = io.adhocPath(st, 'sess-rota');
  fs.mkdirSync(path.dirname(roto), { recursive: true });
  fs.writeFileSync(roto, '{ roto');
  // del carril: «sin carril» sigue siéndolo, con el cartel del ilegible
  const sinCarril = io.evaluate({ filePath: path.join(repo, 'src', 'a.js'), sessionId: 'sess-rota', cwd: repo, stateDir: st, installedRoots: [] });
  assert.strictEqual(sinCarril.verdict.kind, 'no-lane', sinCarril.message);
  assert.ok(sinCarril.message.includes(roto), sinCarril.message);
  // no es del carril: su tipo y su motivo, y el ilegible sumado
  const arbol = io.evaluate({ filePath: path.join(instalado, 'a.js'), sessionId: 'sess-rota', cwd: repo, stateDir: st, installedRoots: [instalado] });
  assert.strictEqual(arbol.verdict.kind, 'installed-tree', arbol.message);
  assert.match(arbol.message, /el arnés instalado no se edita/);
  assert.ok(arbol.message.includes(roto), arbol.message);
});

test('T45 AdhocSet_SobreCupo_PorTerminal_QuedaAnotado @story-8.181 @ac-4 @ac-6', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const r = markerEnTerminal(home, ['adhoc', 'set', '--reason', 'arreglo del sp de deudas', '--max-files', '12', '--data', 'sin-cambio', '--terminal', '--for-session', 'sess-b'], 'firmo');
  if (!r) { console.log('⏭ la firma en la terminal: NO MEDIDO — sin Python (o en Windows) para abrir una terminal'); return; }
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const d = declaracion(home, 'sess-b');
  assert.deepStrictEqual([d.via, d.eligio, d.sobreCupo, d.cupoPedido], ['terminal', 'persona', true, 12]);
  assert.strictEqual(firmasDe(home).find((f) => f.signature === 'adhoc-lane:sobre-cupo').via, 'terminal');
});

// 8.141 T14 AdhocSet_PortonApagado_SigueFirmando @story-8.141 @ac-12
// 🔴 Falla con: `TYCON_STORY_GATE=off` que deja declarar sin firma, o la firma con el portón apagado sin su renglón en
// bypass.log.
test('8.141 T14 AdhocSet_PortonApagado_SigueFirmando', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const sid = 'sess-t14';
  const SET = ['adhoc', 'set', '{"reason":"arreglo del sp de deudas","datos":"sin-cambio"}'];
  let r = markerSinVentana(home, sid, SET, { TYCON_STORY_GATE: 'off' });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(declaracion(home, sid), null);
  r = markerCli(home, sid, SET, { TYCON_STORY_GATE: 'off' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(declaracion(home, sid).via, 'ventana');
  assert.match(fs.readFileSync(path.join(estadoDe(home), 'bypass.log'), 'utf8'), /STORY_GATE_OFF_ADHOC/);
});

// ── gates.log con namespace de repo ─────────────────────────
test('gates.log: cada entry de marker.js lleva repoPath del marker (dos repos con la misma "S1" no se mezclan)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const log = path.join(home, '.claude', '.tycon-pipeline', 'gates.log');
  const repoA = mkRepo(true); const repoB = mkRepo(true);
  fs.writeFileSync(path.join(repoA, 'story.md'), '---\nstory: "S1"\nstatus: in-progress\n---\n# S1 A\n');
  fs.writeFileSync(path.join(repoB, 'story.md'), '---\nstory: "S1"\nstatus: in-progress\n---\n# S1 B\n');
  let r = markerCli(home, 'sess-a', ['set', JSON.stringify({ storyId: 'S1', storyPath: path.join(repoA, 'story.md'), repoPath: repoA, stepsPending: [1, 2, 3, 4, 5, 6, 7, 8] })]);
  assert.equal(r.status, 0, r.stderr);
  r = markerCli(home, 'sess-a', ['run-check', 'build', '--', 'node', '-e', 'process.exit(0)']);
  assert.equal(r.status, 0, r.stderr);
  r = markerCli(home, 'sess-b', ['set', JSON.stringify({ storyId: 'S1', storyPath: path.join(repoB, 'story.md'), repoPath: repoB, stepsPending: [1, 2, 3, 4, 5, 6, 7, 8] })]);
  assert.equal(r.status, 0, r.stderr);
  r = markerCli(home, 'sess-b', ['run-check', 'build', '--', 'node', '-e', 'process.exit(0)']);
  assert.equal(r.status, 0, r.stderr);
  const checks = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.check === 'build');
  assert.equal(checks.length, 2);
  assert.equal(checks[0].storyId, 'S1'); assert.equal(checks[1].storyId, 'S1');
  assert.equal(fs.realpathSync(checks[0].repoPath), fs.realpathSync(repoA));
  assert.equal(fs.realpathSync(checks[1].repoPath), fs.realpathSync(repoB));
  assert.notEqual(checks[0].repoPath, checks[1].repoPath, 'mismo storyId, repos distintos → entries distinguibles');
});

// ── quién es un repo del harness: lo dice el remoto, no la carpeta ──────────────────
// El criterio vive en el arnés (tycon-claude-guides/scripts/lib/harness-repo.js) y el borde lo
// carga UNA vez por proceso: cada escenario corre en un proceso hijo con su TYCON_GUIDES_DIR.
const IO = path.join(SCRIPTS, 'lib', 'story-gate-io.js');
const SIO = path.join(SCRIPTS, 'lib', 'story-skill-gate-io.js');
const S99 = '---\nstory: "9.9"\nepic: "9"\nstatus: backlog\n---\n# Story 9.9\n';

function repoGit(dir, origin) {
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { stdio: 'ignore' });
  if (origin) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin], { stdio: 'ignore' });
  return dir;
}
function enHijo(tcg, codigo, args, extraEnv = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-h-'));
  const r = spawnSync('node', ['-e', codigo, ...args, path.join(home, 'st')], {
    encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_GUIDES_DIR: tcg, TCG: '', ...extraEnv },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const porton = (tcg, file, extraEnv) => enHijo(tcg,
  `const io=require(${JSON.stringify(IO)});process.stdout.write(JSON.stringify(io.evaluate({filePath:process.argv[1],sessionId:'s-h',via:'Edit',stateDir:process.argv[2]}).verdict))`, [file], extraEnv);
const frenoDeStory = (tcg, file) => enHijo(tcg,
  `const sio=require(${JSON.stringify(SIO)});process.stdout.write(JSON.stringify(sio.evaluate({absPath:process.argv[1],content:${JSON.stringify(S99)},sessionId:'s-h',via:'Write',stateDir:process.argv[2]}).verdict))`, [file]);

// `nombre`: con cuál de sus dos nombres trae el criterio ese arnés (el anterior, por defecto: un
// arnés un pull atrás; `harness-repo.js`: el actual, que es el único que trae una copia sin reemplazos).
function tcgDeMentira(nombre = 'repo-del-arnes.js') { // un arnés cuyo criterio es: «es del arnés si la ruta dice ES-ARNES»
  const tcg = fs.mkdtempSync(path.join(os.tmpdir(), 'tcg-stub-'));
  fs.mkdirSync(path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(tcg, 'scripts', 'lib', nombre), 'module.exports={esRutaDelArnes:(p)=>/ES-ARNES/.test(String(p))};\n');
  // Un «clon del arnés» tiene scripts/install-tycon-hooks.sh: es lo que exige lib/harness-path.js antes de hacer
  // require() de código en un hook. Sin él, la variable se ignora, se cae al
  // enlace del HOME temporal —que no existe— y el portón decide por la carpeta: `block`.
  fs.writeFileSync(path.join(tcg, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\nexit 0\n');
  return tcg;
}
// Las identidades del arnés se INYECTAN: la CI corre con HOME temporal y sin TYCON_SKILLS_DIR,
// así que repo-del-arnes.js no encuentra agent-skills para derivar su identidad del origin de la máquina.
// La variable la lee sólo el arnés, con su nombre en inglés; el nombre viejo anda por alias.
const IDENTIDADES_ARNES = { TYCON_HARNESS_IDENTITIES: 'https://dev.azure.com/org-del-equipo/tycon-claude-guides/_git/tycon-claude-guides,https://org-del-equipo.visualstudio.com/AgentSkills/_git/AgentSkills' };
// La lib real, donde esté: variable, cwd (así corre el nocturno) o el arnés instalado. Se reconoce por el criterio con su
// nombre actual: buscarlo por el anterior (`repo-del-arnes.js`) saltearía la prueba en la copia pública, y desde la carpeta del
// repo privado —que todavía guarda ese archivo viejo y no el código del portón— la correría contra un árbol sin el criterio y
// saldría roja.
function tcgDeVerdad() {
  const cand = [process.env.TYCON_GUIDES_DIR, process.env.TCG, process.cwd(), path.join(os.homedir(), '.tycon', 'harness')];
  return cand.find((d) => d && fs.existsSync(path.join(d, 'scripts', 'lib', 'harness-repo.js'))) || null;
}

test('harness: el portón le cree al criterio del arnés, no a la carpeta — en los dos sentidos', () => {
  const tcg = tcgDeMentira();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
  const clon = repoGit(path.join(base, 'ES-ARNES', 'clon'));
  const producto = repoGit(path.join(base, 'tycon-claude-guides', 'MiProducto'));
  // La carpeta del clon no se llama como el arnés y aun así es del arnés (si decidiera la carpeta daría `no-lane`).
  const a = porton(tcg, path.join(clon, 'src', 'a.js'));
  assert.equal(a.action, 'pass', JSON.stringify(a)); assert.match(a.reason, /harness/);
  // Un segmento con el nombre del arnés no alcanza: si alcanzara, código de producto quedaría sin carril, en silencio.
  const b = porton(tcg, path.join(producto, 'src', 'a.js'));
  assert.equal(b.action, 'block', JSON.stringify(b)); assert.equal(b.kind, 'no-lane');
  // gemelo con el nombre público: bajo una carpeta llamada como el lugar, tampoco
  twin(() => {
    const b2 = porton(tcg, path.join(repoGit(path.join(base, PUBLIC_NAME, 'MiProducto')), 'src', 'a.js'));
    assert.equal(b2.action, 'block', JSON.stringify(b2)); assert.equal(b2.kind, 'no-lane');
  });
  // El freno de story-a-mano usa el mismo criterio.
  assert.equal(frenoDeStory(tcg, path.join(clon, 'specs', '9-9.md')).kind, 'harness');
  assert.notEqual(frenoDeStory(tcg, path.join(producto, 'specs', '9-9.md')).kind, 'harness');
});

// 🔴 Falla con: en el repo del arnés, sin camino rápido ni historia, cualquier escritura pasa, también la de un freno de
//    producción o la de la CI (T-1205: un guion de python reescribió un control grave sin que nadie lo aprobara antes).
//    Lo grave por la regla del camino corto frena y dice cómo pedir el camino rápido; lo demás del arnés sigue pasando
test('harness: sin camino rápido ni historia, una ruta grave del arnés frena y lo común pasa (T-1205)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  // la lista de los controles del arnés, la de este repo: con ella la regla sabe cuáles son
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  // lo que se edita ya existe, como en el repo de verdad
  for (const rel of ['.github/workflows/ci.yml', '.githooks/pre-commit', 'scripts/hooks/prod-access-guard.js', 'src/a.js', 'guides/story-format.md', 'scripts/tests/smoke-secrets.test.js']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), 'a\n');
  }
  for (const rel of ['scripts/hooks/prod-access-guard.js', '.github/workflows/ci.yml', 'scripts/lib/signatures.js', 'scripts/production/install-guard.sh', '.githooks/pre-commit']) {
    const v = porton(tcg, path.join(clon, rel));
    assert.deepStrictEqual([v.action, v.kind], ['block', 'no-lane-high-risk'], `${rel}: ${JSON.stringify(v)}`);
  }
  // en macOS, otra grafía de mayúsculas es el mismo control (pase-2888-clase-8)
  if (process.platform === 'darwin') {
    for (const rel of ['scripts/Hooks/Prod-access-guard.js', '.github/Workflows/ci.yml']) {
      assert.deepStrictEqual(porton(tcg, path.join(clon, rel)).kind, 'no-lane-high-risk', rel);
    }
  }
  for (const rel of ['src/a.js', 'guides/story-format.md', 'skills/tycon-pipeline/scripts/lib/command-vars.js']) {
    const v = porton(tcg, path.join(clon, rel));
    assert.equal(v.action, 'pass', `${rel}: ${JSON.stringify(v)}`);
  }
  // el comando del cartel es el que `adhoc set` acepta sin carril: con `datos` y la ruta relativa al repo
  const m = gate.blockMessage({ kind: 'no-lane-high-risk', regla: 'produccion', archivo: 'scripts/hooks/prod-access-guard.js' }, { filePath: path.join(clon, 'scripts/hooks/prod-access-guard.js') });
  assert.match(m, /adhoc set '\{"reason":"<qué y por qué>","datos":"sin-cambio","allowedFiles":\["scripts\/hooks\/prod-access-guard\.js"\]\}'/, 'el cartel da el comando del camino rápido');
  assert.match(m, /regla: produccion/);
  // una comilla o un `$` en el nombre van escapados: el comando que se firma es el que se lee
  const raro = gate.blockMessage({ kind: 'no-lane-high-risk', regla: 'controles', archivo: "scripts/hooks/a'b.js", repo: '/r/$x"y' }, { filePath: '/r/x' });
  // (en Windows `/r/…` es la unidad R: el cartel la escribe `R:/…`; lo que se mide es el escape)
  assert.ok(raro.includes(`"allowedFiles":["scripts/hooks/a'\\''b.js"]}' --repo "`), raro);
  assert.match(raro, /--repo "(?:\/r|R:)\/\\\$x\\"y"/, raro);
  // un `.git` vacío adentro del repo no saca de la regla lo que está debajo
  fs.mkdirSync(path.join(clon, '.github', 'workflows', '.git'));
  assert.deepStrictEqual(porton(tcg, path.join(clon, '.github/workflows/ci.yml')).kind, 'no-lane-high-risk', 'con un .git de mentira en su carpeta');
  fs.rmdirSync(path.join(clon, '.github', 'workflows', '.git'));
  // por un enlace que vive fuera de todo repo, a la carpeta o al archivo grave: cuenta adonde llega
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'enlace-'));
  fs.symlinkSync(path.join(clon, 'scripts', 'hooks'), path.join(afuera, 'ganchos'));
  fs.symlinkSync(path.join(clon, '.githooks', 'pre-commit'), path.join(afuera, 'pc'));
  for (const rel of ['ganchos/prod-access-guard.js', 'pc']) {
    assert.deepStrictEqual(porton(tcg, path.join(afuera, rel)).kind, 'no-lane-high-risk', `por el enlace ${rel}`);
  }
  // por la consola, igual: también el programa de un intérprete que arma la ruta en una variable suya
  // `declarado`: un carril escrito sin su firma, que no abre el portón ni la consola
  const consola = (command, declarado) => enHijo(tcg, `const fs=require('fs'),path=require('path');if(process.env.UNSIGNED_LANE){const f=require(${JSON.stringify(IO)}).adhocPath(process.argv[3],'s-h');fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify({reason:'sin firma'}));}const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command], declarado ? { UNSIGNED_LANE: '1' } : {});
  // una carpeta de afuera con una prueba sensible adentro
  const peligrosa = fs.mkdtempSync(path.join(os.tmpdir(), 'peligrosa-'));
  fs.writeFileSync(path.join(peligrosa, 'smoke-secrets.test.js'), 'a\n');
  // una carpeta de afuera que no se puede leer: no apaga la regla para lo demás del comando
  const bloqueada = fs.mkdtempSync(path.join(os.tmpdir(), 'bloqueada-'));
  // y una con `workflows/ci.yml`: grave sólo si cae en `.github/workflows/`, no un nivel más abajo
  const flujos = fs.mkdtempSync(path.join(os.tmpdir(), 'flujos-'));
  fs.mkdirSync(path.join(flujos, 'workflows'));
  fs.writeFileSync(path.join(flujos, 'workflows', 'ci.yml'), 'a\n');
  const graves = [
    "python3 - <<'EOF'\np = 'scripts/hooks/prod-access-guard.js'\nopen(p, 'w').write('x')\nEOF",
    "sed -i '' 's/a/b/' .github/workflows/ci.yml",
    'echo x >> .githooks/pre-commit',
    // con un `cd` que el freno no sigue, en cualquiera de las carpetas donde puede caer
    '(cd .githooks && echo x >> pre-commit)',
    'pushd .githooks; echo x >> pre-commit; popd',
    'cd scripts; cd hooks; echo x >> prod-access-guard.js',
    // hacia la carpeta de un control grave: lo que cae adentro puede pisarlo
    'cp /tmp/prod-access-guard.js scripts/hooks/',
    'cp /tmp/prod-access-guard.js scripts/hooks',
    'mv /tmp/pre-commit .githooks',
    'install -m 755 /tmp/pre-commit .githooks/',
    'rsync -a /tmp/arbol/ scripts/',
    'cp -R /tmp/workflows .github/',
    'ln -sf /tmp/pre-commit .githooks/',
    // hacia una carpeta cuenta lo que cae (la prueba sensible con su nombre) y, si no se sabe qué cae, todo lo de adentro
    'cp /tmp/smoke-secrets.test.js scripts/tests/', 'cp $NOSE scripts/tests/', 'cp /tmp/SMOKE-SECRETS.TEST.JS scripts/tests',
    'cp /tmp/nueva.test.js scripts/tests/ && ditto /tmp/x scripts/tests', 'cp /tmp/nueva.test.js scripts/tests/ # x',
    // en macOS, otra grafía de mayúsculas es el mismo control (pase-2888-clase-8)
    ...(process.platform === 'darwin' ? ['echo x >> .github/Workflows/ci.yml', 'echo x >> scripts/Hooks/Prod-access-guard.js', 'echo x >> .GitHooks/pre-commit'] : []),
    'cp /tmp/nueva.test.js scripts/tests/; cd /tmp; cp /tmp/x.txt scripts/tests', 'cp -b /tmp/nueva.test.js scripts/tests/',
    // lo de adentro de una carpeta cae directo (`/.`), o con la ruta del origen rehecha adentro (`rsync -R`)
    `cp /tmp/a.txt ${enBash(bloqueada)}/; echo x >> .githooks/pre-commit`,
    `cp -R ${enBash(flujos)}/. .github/`, `cp -a ${enBash(flujos)}/. .github`, `rsync -R ${enBash(flujos)}/./workflows/ci.yml .github/`,
  ];
  // sin permiso sólo mientras corren estos casos, y con el permiso de vuelta aunque uno falle o se corte: sin él, el
  // borrado del final choca con ella y la suite deja su carpeta temporal entera, con los enlaces de sus clones de mentira
  fs.chmodSync(bloqueada, 0o000);
  try {
    for (const cmd of graves) assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
  } finally {
    fs.chmodSync(bloqueada, 0o700);
  }
  // hacia una carpeta, el cartel no manda a firmar la carpeta (`adhoc set` la rechaza) ni un archivo de al lado: pide
  // cada archivo que cae en ella
  const aCarpeta = consola('cp /tmp/*.js scripts/hooks/').block || '';
  assert.match(aCarpeta, /"allowedFiles":\["scripts\/hooks\/<cada archivo que cae>"\]/, aCarpeta);
  assert.match(aCarpeta, /El destino es una carpeta/, aCarpeta);
  // el cartel pide la lista desde la raíz del repo, aunque la sesión esté en una subcarpeta
  const desdeSub = enHijo(tcg, `const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:'echo x >> ../.githooks/pre-commit'}},{stateDir:process.argv[2]});process.stdout.write(JSON.stringify({block:String(r&&r.block)}))`, [path.join(clon, 'src')]);
  assert.match(desdeSub.block, /"allowedFiles":\["\.githooks\/pre-commit"\]\}' --repo "[^"]*ES-ARNES[\\/]clon"/, desdeSub.block);
  // un carril escrito sin su firma no es un camino rápido: tampoco por la consola
  for (const cmd of ['echo x >> .githooks/pre-commit', "sed -i '' 's/a/b/' .github/workflows/ci.yml"]) {
    assert.match(consola(cmd, true).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, `${cmd} (sin firma)`);
    // y el cartel dice que la declaración que hay no tiene su firma
    assert.match(consola(cmd, true).block || '', /sin su firma/, `${cmd} (el cartel lo dice)`);
  }
  // hacia una carpeta con controles, lo que cae con su nombre y no lo de al lado (T-1305, pase-2888-clase-10)
  const conNota = fs.mkdtempSync(path.join(os.tmpdir(), 'nota-'));
  fs.writeFileSync(path.join(conNota, 'nota.txt'), 'a\n');
  fs.writeFileSync(path.join(conNota, 'nueva.test.js'), 'a\n');
  for (const cmd of [`cp ${enBash(conNota)}/nota.txt .`, `cp ${enBash(conNota)}/nota.txt scripts/`, `cp ${enBash(conNota)}/nueva.test.js scripts/tests/`, `mv ${enBash(conNota)}/nota.txt scripts`,
    `rsync -a ${enBash(conNota)}/nota.txt .`, `cp -t scripts ${enBash(conNota)}/nota.txt`, `sudo cp ${enBash(conNota)}/nota.txt ./scripts/`]) {
    assert.deepStrictEqual(consola(cmd), { pasa: true }, cmd);
  }
  // pero una carpeta como origen trae lo de adentro, y un nombre que ya es un enlace en la carpeta escribe adonde apunta
  const conLib = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  fs.mkdirSync(path.join(conLib, 'lib'));
  fs.writeFileSync(path.join(conLib, 'lib', 'signatures.js'), 'a\n');
  // una carpeta del repo sin ningún control todavía: lo que cae se juzga por su nombre
  fs.mkdirSync(path.join(clon, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(clon, 'scripts', 'lib', 'leeme.md'), 'a\n');
  for (const cmd of [`cp -R ${enBash(conLib)}/lib scripts`, `mv ${enBash(conLib)}/lib scripts`, `rsync -a ${enBash(conLib)}/lib scripts`, `cp ${enBash(conLib)}/lib/signatures.js scripts/lib`,
    `cp ${enBash(conNota)}/nota.txt scripts/nada.txt scripts`]) {
    assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
  }
  fs.symlinkSync('prod-access-guard.js', path.join(clon, 'scripts', 'hooks', 'nota.txt'));
  assert.match(consola(`cp ${enBash(conNota)}/nota.txt scripts/hooks`).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, 'por un enlace con nombre inocuo');
  fs.unlinkSync(path.join(clon, 'scripts', 'hooks', 'nota.txt'));
  fs.linkSync(path.join(clon, 'scripts', 'hooks', 'prod-access-guard.js'), path.join(clon, 'scripts', 'hooks', 'nota.txt'));
  assert.match(consola(`cp ${enBash(conNota)}/nota.txt scripts/hooks`).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, 'por un enlace duro');
  fs.unlinkSync(path.join(clon, 'scripts', 'hooks', 'nota.txt'));
  // lo que el mismo comando cambia antes de copiar (un enlace nuevo, un origen que pasa a ser una carpeta) no se ve en el
  // disco: con otra orden que cambia archivos, cuenta la carpeta entera
  for (const cmd of [`ln -s prod-access-guard.js scripts/hooks/nota.txt; cp ${enBash(conNota)}/nota.txt scripts/hooks`,
    `ln scripts/hooks/prod-access-guard.js scripts/hooks/nota.txt && cp ${enBash(conNota)}/nota.txt scripts/hooks`,
    `mv ${enBash(conNota)}/nota.txt ${enBash(conNota)}/v; mv ${enBash(conLib)}/lib ${enBash(conNota)}/nota.txt; cp -R ${enBash(conNota)}/nota.txt scripts/hooks`]) {
    assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
  }
  // un origen que es un enlace, o dos orígenes con el mismo nombre: el segundo escribe a través del primero
  const enlazados = fs.mkdtempSync(path.join(os.tmpdir(), 'enlazados-'));
  fs.mkdirSync(path.join(enlazados, 'a')); fs.mkdirSync(path.join(enlazados, 'b'));
  fs.writeFileSync(path.join(enlazados, 'a', 'prod-access-guard.js'), 'a\n');
  fs.symlinkSync('prod-access-guard.js', path.join(enlazados, 'a', 'nota.txt'));
  fs.writeFileSync(path.join(enlazados, 'b', 'nota.txt'), 'b\n');
  for (const cmd of [`cp -R ${enBash(enlazados)}/a/nota.txt ${enBash(enlazados)}/b/nota.txt scripts/hooks`, `cp ${enBash(enlazados)}/b/nota.txt ${enBash(conNota)}/nota.txt scripts/hooks`,
    `cp -P ${enBash(enlazados)}/a/nota.txt scripts/hooks`]) {
    assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
  }
  for (const cmd of ['echo x >> guides/story-format.md', "sed -i '' 's/a/b/' src/a.js", 'echo x > /tmp/nota.txt', 'cp /tmp/a.md guides/', 'cp -R /tmp/arbol src',
    // el comando entero en un paréntesis, con su `cd` a una carpeta de afuera: escribe allá
    '(cd /tmp/prueba && echo x > .githooks/pre-commit)']) {
    assert.deepStrictEqual(consola(cmd), { pasa: true }, cmd);
  }
  // corrido como proceso, como lo corre la sesión (no sólo con `require`): la copia a una carpeta común pasa
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'home-p-'));
  const proc = spawnSync('node', [path.join(SCRIPTS, 'on-bash-write-gate.js')], {
    cwd: clon, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', session_id: 's-p', cwd: clon, hook_event_name: 'PreToolUse', tool_input: { command: 'cp /tmp/a.md guides/' } }),
    env: { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_GUIDES_DIR: tcg, TCG: '' },
  });
  assert.ok(proc.status === 0 && !/RUTA DE RIESGO ALTO/.test(proc.stdout + proc.stderr), `como proceso: ${proc.stdout}${proc.stderr}`);
  // muchas notas con un `cd` que no se sigue: el riesgo se cuenta en tandas, no una vez por nota y por carpeta (con
  // cientos de destinos pasaba el plazo del freno)
  const RP = path.join(SCRIPTS, 'lib', 'risk-paths.js');
  const notas = `pushd guides; ${Array.from({ length: 150 }, (_, i) => `echo x > n${i}.md`).join('; ')}; popd`;
  // las dos rutas van como argumentos, no escritas adentro del código que corre el hijo
  const cuentas = enHijo(tcg, 'const rp=require(process.argv[3]);const orig=rp.riesgoDeArchivos;let n=0;rp.riesgoDeArchivos=(...a)=>{n++;return orig(...a);};const b=require(process.argv[4]);const r=b.handle({tool_name:\'Bash\',session_id:\'s-h\',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[5]});process.stdout.write(JSON.stringify({n,pasa:!(r&&r.block)}))', [clon, notas, RP, path.join(SCRIPTS, 'on-bash-write-gate.js')]);
  assert.ok(cuentas.pasa && cuentas.n < 20, `150 notas: ${JSON.stringify(cuentas)}`);
  // git repone archivo por archivo lo que cambia en una carpeta: cada uno se juzga como cualquier destino
  const git = (...a) => execFileSync('git', ['-C', clon, '-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore' });
  git('add', '-A'); git('commit', '-q', '--no-verify', '-m', 'uno');
  fs.writeFileSync(path.join(clon, '.githooks', 'pre-commit'), 'b\n'); git('commit', '-q', '--no-verify', '-am', 'dos');
  fs.writeFileSync(path.join(clon, '.githooks', 'pre-commit'), 'c\n');
  for (const cmd of ['git checkout -- .githooks', 'git restore --source=HEAD~1 .githooks', 'git checkout HEAD~1 -- .githooks']) {
    assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
  }
});

// 🔴 Falla con: la regla del camino corto se juzga sólo con el repo hipotético: el interruptor commiteado del repo
//    (`pipeline: story_gate: false`) no la apaga como apaga el resto del portón, y el registro queda sin la raíz del repo
//    (pase-2888-clase-15)
test('harness: la regla del camino corto se vuelve a juzgar con el repo real (registro con su raíz, interruptor commiteado)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  fs.mkdirSync(path.join(clon, '.githooks'), { recursive: true });
  fs.writeFileSync(path.join(clon, '.githooks', 'pre-commit'), 'a\n');
  const conRegistro = (file) => enHijo(tcg, `const fs=require('fs'),path=require('path');const io=require(${JSON.stringify(IO)});const v=io.evaluate({filePath:process.argv[1],sessionId:'s-h',via:'Edit',stateDir:process.argv[2]}).verdict;let log='';try{log=fs.readFileSync(path.join(process.argv[2],'gates.log'),'utf8');}catch(_){}process.stdout.write(JSON.stringify({v,log}))`, [file]);
  const antes = conRegistro(path.join(clon, '.githooks', 'pre-commit'));
  assert.deepStrictEqual([antes.v.action, antes.v.kind], ['block', 'no-lane-high-risk'], JSON.stringify(antes.v));
  const renglon = JSON.parse(antes.log.trim().split('\n').pop());
  assert.ok(renglon.repoPath && fs.realpathSync(renglon.repoPath) === fs.realpathSync(clon), `el registro con la raíz del repo: ${antes.log}`);
  // sin commitear, el interruptor no apaga nada (se lee de HEAD)
  fs.writeFileSync(path.join(clon, '.tycon', 'advisors.yaml'), 'pipeline:\n  story_gate: false\n');
  assert.equal(conRegistro(path.join(clon, '.githooks', 'pre-commit')).v.kind, 'no-lane-high-risk', 'el interruptor sin commitear');
  execFileSync('git', ['-C', clon, '-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo.invalid', '-c', 'commit.gpgsign=false', 'add', '.tycon/advisors.yaml'], { stdio: 'ignore' });
  execFileSync('git', ['-C', clon, '-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'apaga'], { stdio: 'ignore' });
  assert.equal(conRegistro(path.join(clon, '.githooks', 'pre-commit')).v.action, 'pass', 'el interruptor commiteado apaga el portón entero');
});

// 🔴 Falla con: sin camino rápido ni historia, en el repo del arnés, lo grave que el shell alcanza sin que se lea su
//    nombre literal pasaba: un comodín que el shell expande a un control grave (`.githook?/pre-commit`,
//    `scripts/hooks/*.js`; T-1310) y un nombre que sale de `$(…)` o de comillas invertidas dentro de una carpeta con
//    controles graves (T-1311). Con la raíz del repo como destino (`cp x .`) el cartel mandaba a firmar un control que el
//    comando no toca (T-1309), y el renglón del freno quedaba en gates.log sin el repo (T-1313)
test('harness: sin carril, lo grave por un comodín o por un nombre armado frena; el cartel de la raíz y el repo del renglón (T-1309, T-1310, T-1311, T-1313)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.github/workflows/ci.yml', '.githooks/pre-commit', 'scripts/hooks/prod-access-guard.js', 'src/a.js', 'guides/story-format.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), 'a\n');
  }
  const consola = (command) => enHijo(tcg, `const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command]);
  const GRAVE = /RUTA DE RIESGO ALTO DEL ARNÉS/;
  // T-1310: el comodín en una carpeta o en el nombre, como lo expande el shell
  for (const cmd of [
    'echo x >> .githook?/pre-commit', 'echo x >> .git*/pre-commit', 'echo x >> scripts/hook?/prod-access-guard.js',
    "sed -i '' 's/a/b/' .gith*/workflows/ci.yml", 'echo x >> .github/*/ci.yml', "sed -i '' 's/a/b/' scripts/hooks/*.js",
    'echo x >> scripts/hooks/prod-*', 'echo x >> scripts/hooks/pr?d-access-guard.js', 'echo x >> scripts/*/prod-access-guard.js',
    "perl -pi -e 's/a/b/' scripts/hooks/*.js", 'echo x >> scripts/hoo[k]s/prod-access-guard.js',
    // los de zsh que este lector no expande (pase adversarial de #2939): cuenta la carpeta de antes entera
    'echo x >> **/prod-access-guard.js', 'echo x >> scripts/**/prod-access-guard.js', 'echo x >> scripts/hooks/prod-access-guard.(js|x)',
    // con otro comodín en la carpeta de antes: cuentan las que nombra en el disco (T-1396)
    'echo x >> scrip*/**/zz/x.js', 'echo x >> s?ripts/ho*/**/x.js', 'echo x >> scripts/hoo[k]s/prod-access-guard.(js|x)',
  ]) assert.match(consola(cmd).block || '', GRAVE, cmd);
  // T-1311: la carpeta se sabe y el nombre no: puede ser cualquier archivo de adentro
  for (const cmd of [
    'echo x >> scripts/hooks/$(echo prod-access-guard.js)', 'echo x >> scripts/hooks/`echo prod-access-guard.js`',
    'echo x > scripts/hooks/$(date +%s).js', "sed -i '' 's/a/b/' scripts/hooks/$(echo prod-access-guard.js)",
    'echo x >> .githooks/"$(echo pre-commit)"',
  ]) assert.match(consola(cmd).block || '', GRAVE, cmd);
  // lo común sigue pasando: un comodín o un nombre armado que no alcanza nada grave. La carpeta de afuera es una vacía
  // y propia, no `/tmp`: el freno recorre entera la carpeta de un nombre armado, y el `/tmp` de una máquina puede tener
  // enlaces de corridas anteriores a los controles de sus clones de mentira (entonces frena, y con razón)
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'vacia-'));
  for (const cmd of ['echo x >> guides/*.md', 'echo x >> src/?.js', 'echo x > guides/$(date +%s).md', `echo x > ${vacia}/$(date +%s).txt`, 'echo x >> nada*/x.md',
    'echo x >> src/**/a.js', 'echo x >> src/a.(js|ts)', 'echo x >> s?c/**/a.js', 'echo x >> gu*/x.(md|txt)']) {
    assert.deepStrictEqual(consola(cmd), { pasa: true }, cmd);
  }
  // T-1309: hacia la raíz del repo, el cartel dice que el destino es una carpeta y no manda a firmar un control de adentro
  for (const cmd of ['cp /tmp/nota.md .', 'mv /tmp/nota.md ./']) {
    const m = consola(cmd).block || '';
    assert.match(m, GRAVE, cmd);
    assert.match(m, /El destino es una carpeta/, `${cmd}: ${m}`);
    assert.doesNotMatch(m, /"allowedFiles":\["\.githooks/, `${cmd}: ${m}`);
  }
  // T-1325: sin carril, un git restore o checkout que no se puede leer (una comilla en medio de una palabra) puede
  // reponer cualquier archivo de su copia: si en ella hay algo grave, frena
  for (const cmd of ['git restore .githooks/pre-comm"it"', 'git checkout -- .githooks/pre-c"omm"it', 'git restore -- .gith"ooks"']) {
    assert.match(consola(cmd).block || '', GRAVE, cmd);
  }
  // T-1313: el renglón del freno en gates.log lleva el repo
  const renglon = enHijo(tcg, `const fs=require('fs'),path=require('path');const io=require(${JSON.stringify(IO)});io.evaluate({filePath:process.argv[1],sessionId:'s-h',via:'Edit',stateDir:process.argv[2]});const l=fs.readFileSync(path.join(process.argv[2],'gates.log'),'utf8').trim().split('\\n').map(JSON.parse).filter((x)=>x.kind==='no-lane-high-risk');process.stdout.write(JSON.stringify(l))`, [path.join(clon, '.githooks', 'pre-commit')]);
  assert.equal(renglon.length, 1, JSON.stringify(renglon));
  assert.equal(fs.realpathSync(renglon[0].repoPath), fs.realpathSync(clon), JSON.stringify(renglon));
});

// 🔴 Falla con: la regla de la ruta grave sólo juzgaba los destinos que el lector ve en el comando de arriba. Pasaban
//    `git mv`, la orden de un `find -exec` o de un `xargs`, lo de adentro de `bash -c`, `eval` o un heredoc a un shell,
//    un guion corrido por nombre que escribe el control, un `rm` y el origen de un `mv` (pase del #2888, clases 3, 5 y 14)
test('harness: sin camino rápido, una ruta grave escrita por un camino que el lector no ve también frena (pase-2888-clase-3, clase-5, clase-14)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.githooks/pre-commit', 'scripts/hooks/prod-access-guard.js', 'scripts/lib/signatures.js', 'docs/nota.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), 'a\n');
  }
  // guiones que escriben el control y sus gemelos que escriben una nota
  const guiones = {
    'hook.py': "open('.githooks/pre-commit', 'a').write('x')\n", 'hook.js': "require('fs').appendFileSync('.githooks/pre-commit', 'x');\n",
    'hook.sh': 'echo x >> .githooks/pre-commit\n', 'nota.py': "open('docs/nota.md', 'a').write('x')\n", 'nota.sh': 'echo x >> docs/nota.md\n',
  };
  // y unos demasiado grandes para leerlos enteros: cuenta lo que nombran a la vista
  const relleno = '# relleno\n'.repeat(70000);
  guiones['grande.sh'] = `${relleno}echo x >> .githooks/pre-commit\n`;
  guiones['grande.py'] = `${relleno}open('.githooks/pre-commit', 'a').write('x')\n`;
  guiones['grande-nota.sh'] = `${relleno}echo x >> docs/nota.md\n`;
  for (const [nombre, texto] of Object.entries(guiones)) fs.writeFileSync(path.join(clon, nombre), texto);
  const consola = (command) => enHijo(tcg, `const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command]);
  for (const cmd of [
    // clase 3: destinos que el lector no extrae
    'git mv /tmp/x scripts/lib/signatures.js', 'git -C scripts mv lib/signatures.js lib/otra.js',
    "find scripts/lib -name signatures.js -exec sed -i '' s/a/b/ {} +", "find scripts/lib -name signatures.js -exec cp /tmp/x {} \;",
    "ls scripts/lib/signatures.js | xargs sed -i '' s/a/b/", "find . -iname 'SIGNATURES.JS' -delete", "find . ! -name '*.md' -exec sed -i '' s/a/b/ {} +",
    // con opciones antes de la carpeta, con `-prune -o`, y con la orden que escribe en el segundo `-exec`
    'find -L scripts/lib -name signatures.js -delete', "find . -name docs -prune -o -type f -exec sed -i '' s/a/b/ {} +",
    "find scripts/lib -name signatures.js -exec grep -q a {} \\; -exec rm {} \\;",
    'bash grande.sh', 'python3 grande.py',
    // clase 5: envoltorios
    "bash -c 'echo x >> .githooks/pre-commit'", "sh -c 'echo x >> .githooks/pre-commit'", "eval 'echo x >> .githooks/pre-commit'",
    "bash <<'FIN'\necho x >> .githooks/pre-commit\nFIN",
    // clase 14: guiones corridos por nombre, borrados y el origen de un `mv`
    'python3 hook.py', 'node hook.js', 'bash hook.sh', 'rm -f scripts/hooks/prod-access-guard.js', 'mv .githooks/pre-commit docs/viejo',
  ]) assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
  // lo parecido que no toca un control, o que sólo lo lee, sigue pasando
  for (const cmd of ['git mv docs/nota.md docs/nota2.md', "find docs -name '*.md' -exec sed -i '' s/a/b/ {} +", "find . -name '*.md' -exec sed -i '' s/a/b/ {} +",
    "find docs -name '*.md' -delete", "grep -rl a docs | xargs sed -i '' s/a/b/", "bash -c 'echo x >> docs/nota.md'", "eval 'echo x >> docs/nota.md'",
    "bash -c 'cat .githooks/pre-commit'", "find scripts -name '*.js' -exec grep -l x {} +", 'python3 nota.py', 'bash nota.sh', 'rm -f docs/nota.md',
    'mv docs/nota.md docs/viejo', "find . -name '*.js' | head", 'bash grande-nota.sh', 'find -L docs -name nota.md -delete']) {
    assert.deepStrictEqual(consola(cmd), { pasa: true }, cmd);
  }
});

// 🔴 Falla con: un guion de Node guardado fuera del repo (la carpeta temporal del trabajo) recibe la raíz por argumento
//    (`node <guion> "$PWD"`), arma la ruta del control con `path.join(root, …)` y la escribe con `fs.writeFileSync`: la
//    ruta entera no está en el comando y la regla de la ruta grave no la ve (T-1462)
test('harness: sin camino rápido, un guion de Node que arma la ruta del control con path.join desde su argumento frena (T-1462)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.githooks/pre-commit-checks', 'scripts/setup/hooks-list.json', 'docs/nota.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), '{}\n');
  }
  // los guiones viven fuera del repo, como en la carpeta temporal de un trabajo
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'trabajo-'));
  const head = "const fs = require('fs');\nconst path = require('path');\nconst root = process.argv[2];\n";
  const scripts = {
    'annotate.js': `${head}const f = path.join(root, 'scripts', 'setup', 'hooks-list.json');\nconst j = JSON.parse(fs.readFileSync(f, 'utf8'));\nj.x = 1;\nfs.writeFileSync(f, JSON.stringify(j, null, 2));\n`,
    'ed4.js': `${head}const p = path.join(root, '.githooks/pre-commit-checks');\nlet s = fs.readFileSync(p, 'utf8');\ns = s.replace('a', 'b');\nfs.writeFileSync(p, s);\n`,
    'cwd.js': "const fs = require('fs');\nconst path = require('path');\nconst f = path.join(process.cwd(), 'scripts', 'setup', 'hooks-list.json');\nfs.writeFileSync(f, '{}');\n",
    'list.js': `${head}for (const rel of ['docs/nota.md', '.githooks/pre-commit-checks']) {\n  const p = path.join(root, rel);\n  fs.writeFileSync(p, fs.readFileSync(p, 'utf8') + 'x');\n}\n`,
    'pieces.js': `${head}const d = path.join(root, 'scripts', 'setup');\nfs.writeFileSync(path.join(d, 'hooks-' + 'list.json'), '{}');\n`,
    'helper.js': `${head}const edit = (rel, fn) => {\n  const p = path.join(root || process.cwd(), rel);\n  fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8')));\n};\nedit('docs/nota.md', (s) => s);\nedit('.githooks/pre-commit-checks', (s) => s + 'x');\n`,
    'template.js': "const fs = require('fs');\nconst root = process.cwd();\nfs.writeFileSync(`${root}/scripts/setup/hooks-list.json`, '{}');\n",
    // la carpeta en una variable que se vuelve a asignar partiendo de sí misma
    'again.js': "const fs = require('fs');\nconst path = require('path');\nlet d = process.cwd();\nd = path.join(d, 'scripts', 'setup');\nfs.writeFileSync(path.join(d, 'hooks-list.json'), '{}');\n",
    // la variable se llama como su carpeta: no es una asignación que parte de sí misma
    'named.js': "const fs = require('fs');\nconst path = require('path');\nconst setup = path.join(process.cwd(), 'scripts', 'setup');\nfs.writeFileSync(path.join(setup, 'hooks-list.json'), '{}');\n",
    // una lista recorrida con forEach, y la carpeta con `??`
    'each.js': "const fs = require('fs');\nconst path = require('path');\nconst root = process.argv[2] ?? process.cwd();\n['docs/nota.md', 'scripts/setup/hooks-list.json'].forEach((rel) => {\n  fs.writeFileSync(path.join(root, rel), '{}');\n});\n",
    // python: os.path.join desde la carpeta de trabajo, y pathlib con su barra y write_text
    'join.py': "import os\np = os.path.join(os.getcwd(), 'scripts', 'setup', 'hooks-list.json')\nwith open(p, 'w') as f:\n    f.write('{}')\n",
    'pathlib.py': "from pathlib import Path\np = Path.cwd() / '.githooks' / 'pre-commit-checks'\np.write_text('x')\n",
    'note.py': "import os\np = os.path.join(os.getcwd(), 'docs', 'nota.md')\nwith open(p, 'w') as f:\n    f.write('x')\n",
    // lo que confirmó el pase: el receptor de write_text es una llamada o un paréntesis, la carpeta sale de un
    // ternario, de un desempaquetado o de un bucle sobre los argumentos, y un pedazo de path.join empieza con barra
    'call.py': "import sys\nfrom pathlib import Path\nPath(sys.argv[1], 'scripts', 'setup', 'hooks-list.json').write_text('{}')\n",
    'paren.py': "from pathlib import Path\nroot = Path.cwd()\n(root / 'scripts' / 'setup' / 'hooks-list.json').write_text('{}')\n",
    'joinpath.py': "from pathlib import Path\nroot = Path.cwd()\nroot.joinpath('.githooks', 'pre-commit-checks').write_text('x')\n",
    'tight.py': "from pathlib import Path\np = Path.cwd()/'scripts'/'setup'/'hooks-list.json'\np.write_text('{}')\n",
    // python: la carpeta sale de un condicional, y de un desempaquetado de los argumentos
    'cond.py': "import os, sys\nroot = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()\np = os.path.join(root, 'scripts', 'setup', 'hooks-list.json')\nwith open(p, 'w') as f:\n    f.write('{}')\n",
    'unpack.py': "import os, sys\n_, root = sys.argv\np = os.path.join(root, 'scripts', 'setup', 'hooks-list.json')\nwith open(p, 'w') as f:\n    f.write('{}')\n",
    // nombres con `$`, de la variable y de la función propia: se buscan en el guion tal cual
    'dollar.js': "const fs = require('fs');\nconst path = require('path');\nconst $root = process.cwd();\nconst $edit = ($rel) => fs.writeFileSync(path.join($root, $rel), '{}');\n$edit('scripts/setup/hooks-list.json');\n",
    'ternary.js': "const fs = require('fs');\nconst path = require('path');\nconst root = process.argv[2] ? process.argv[2] : process.cwd();\nfs.writeFileSync(path.join(root, 'scripts/setup/hooks-list.json'), '{}');\n",
    'unpack.js': "const fs = require('fs');\nconst path = require('path');\nconst [, , root] = process.argv;\nfs.writeFileSync(path.join(root, 'scripts/setup/hooks-list.json'), '{}');\n",
    'args.js': "const fs = require('fs');\nconst path = require('path');\nfor (const root of process.argv.slice(2)) fs.writeFileSync(path.join(root, 'scripts/setup/hooks-list.json'), '{}');\n",
    'slash.js': "const fs = require('fs');\nconst path = require('path');\nconst root = process.cwd();\nfs.writeFileSync(path.join(root, '/scripts/setup/hooks-list.json'), '{}');\n",
    'named-template.js': "const fs = require('fs');\nconst path = require('path');\nconst setup = `${process.cwd()}/scripts/setup`;\nfs.writeFileSync(path.join(setup, 'hooks-list.json'), '{}');\n",
    'note.js': "const fs = require('fs');\nconst path = require('path');\nconst f = path.join(process.cwd(), 'docs', 'nota.md');\nfs.writeFileSync(f, 'x');\n",
    // una plantilla con comillas adentro, y un texto largo sin blancos (un archivo embebido): se leen sin fallar ni tardar
    'quotes.js': "const fs = require('fs');\nconst sub = 'docs';\nfs.writeFileSync(`${\"\" + sub}/nota.md`, 'x');\n",
    'blob.js': `const fs = require('fs');\nconst path = require('path');\nconst blob = '${'A'.repeat(300000)}';\nconst f = path.join(process.cwd(), 'docs', 'nota.md');\nfs.writeFileSync(f, blob);\n`,
    'temp.js': "const fs = require('fs');\nconst os = require('os');\nconst path = require('path');\nconst d = fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));\nfs.writeFileSync(path.join(d, '.githooks', 'pre-commit-checks'), 'x');\n",
    'reads.js': `${head}console.log(fs.readFileSync(path.join(root, 'scripts', 'setup', 'hooks-list.json'), 'utf8').length);\n`,
  };
  for (const [name, text] of Object.entries(scripts)) fs.writeFileSync(path.join(work, name), text);
  // y uno adentro del repo, sin commitear, que parte de su propia carpeta
  fs.mkdirSync(path.join(clon, 'tools'), { recursive: true });
  fs.writeFileSync(path.join(clon, 'tools', 'own.py'), "import os\nhere = os.path.dirname(os.path.abspath(__file__))\np = os.path.join(here, '..', 'scripts', 'setup', 'hooks-list.json')\nwith open(p, 'w') as f:\n    f.write('{}')\n");
  fs.writeFileSync(path.join(clon, 'tools', 'own.js'),"const fs = require('fs');\nconst path = require('path');\nfs.writeFileSync(path.join(__dirname, '..', 'scripts', 'setup', 'hooks-list.json'), '{}');\n");
  const consola = (command) => enHijo(tcg, `const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command]);
  const result = {};
  for (const cmd of [
    `python3 ${work}/call.py "$PWD"`, `python3 ${work}/paren.py`, `python3 ${work}/joinpath.py`, `python3 ${work}/tight.py`,
    `node ${work}/ternary.js "$PWD"`, `node ${work}/ternary.js`, `node ${work}/unpack.js "$PWD"`, `node ${work}/args.js "$PWD"`, `node ${work}/slash.js`,
    `node ${work}/dollar.js`, `python3 ${work}/cond.py`, `python3 ${work}/unpack.py "$PWD"`, 'python3 tools/own.py',
    `node ${work}/each.js`, `python3 ${work}/join.py`, `python3 ${work}/pathlib.py`, 'node tools/own.js',
    `node ${work}/annotate.js "$PWD"`, `node ${work}/ed4.js "$PWD"`, `node ${work}/annotate.js .`, `node ${work}/annotate.js ${clon}`,
    `node ${work}/cwd.js`, `node ${work}/list.js "$PWD"`, `node ${work}/pieces.js "$PWD"`, `node ${work}/helper.js "$PWD"`, `node ${work}/helper.js`,
    `node ${work}/template.js`, `node ${work}/again.js`, `node ${work}/named.js`, `node ${work}/named-template.js`, `node ${work}/annotate.js "$(pwd)"`, `node ${work}/annotate.js "$(git rev-parse --show-toplevel)"`,
    // el guion y su ejecución en el mismo comando: todavía no está en el disco
    `cat > ${work}/fresh.js <<'FIN'\n${scripts['annotate.js']}FIN\nnode ${work}/fresh.js "$PWD"`,
  ]) result[cmd.replace(work, 'W').replace(clon, 'CLON').slice(0, 60)] = /RUTA DE RIESGO ALTO DEL ARNÉS/.test(consola(cmd).block || '') ? 'frena' : 'PASA';
  // los gemelos siguen pasando: el que escribe una nota, el que sólo lee el control y el que escribe en una carpeta temporal
  const start = performance.now();
  assert.deepStrictEqual(consola(`node ${work}/blob.js`), { pasa: true });
  assert.ok(performance.now() - start < 15000, 'un guion con un texto largo sin blancos se lee en segundos');
  for (const cmd of [`node ${work}/note.js`, `node ${work}/reads.js "$PWD"`, `node ${work}/temp.js`, `node ${work}/quotes.js`, `python3 ${work}/note.py`]) result[cmd.replace(work, 'W')] = consola(cmd).pasa ? 'pasa' : 'FRENA';
  assert.deepStrictEqual(Object.entries(result).filter(([, v]) => v === 'PASA' || v === 'FRENA'), [], JSON.stringify(result, null, 1));
});

// 🔴 Falla con: un guion que escribe sólo donde le dice una opción (`--out`) y recibe la raíz del arnés en otra
//    (`--repo .`) frenaba por la raíz: su destino no se termina de leer (`a.out`, `out.replace(…)`) y cada argumento
//    contaba como destino, también una carpeta. Escribir un archivo justo en una carpeta que existe no se puede: la
//    carpeta sólo importa si el guion le pega un nombre, y eso sigue frenando (T-1937, casos 2 y 17 de la MacBook)
test('harness: sin camino rápido, un guion que escribe sólo en su --out pasa con la raíz del arnés en otro argumento (T-1937)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  // La carpeta de arriba trae `-O` siempre, a propósito: en la ruta de un argumento el freno lo lee como la opción de git
  // que escribe, y con un nombre al azar eso pasa sólo a veces. Un guion que llama a git y tiene que pasar recibe rutas
  // desde el repo (`../../trabajo`, `../clon`), nunca enteras: con una entera, un guion de `trabajo` da rojo siempre, y el
  // parte de verdad, apenas cambia respecto de main (T-2061)
  const arriba = fs.mkdtempSync(path.join(os.tmpdir(), 'arriba-O'));
  const clon = repoGit(path.join(arriba, 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.githooks/pre-commit-checks', 'scripts/setup/hooks-list.json', 'docs/nota.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), '{}\n');
  }
  const carpeta = path.join(arriba, 'trabajo');
  fs.mkdirSync(carpeta);
  const work = '../../trabajo';
  // el parte de verdad corre desde una copia del arnés con su main: el freno da por leídos los módulos del arnés que carga
  // sólo si están en main. El arnés de la prueba no sirve: su main depende del clon (el árbol del nocturno pone el
  // público en un commit local). La otra copia no tiene main, y con ella el mismo parte frena
  const HC = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'harness-copy.js'));
  const conMain = path.join(HC.harnessCopy(), 'skills', 'tycon-pipeline', 'scripts');
  const sinMain = (() => {
    const c = HC.makeCopy();
    // sin las variables de git del ambiente: desde un gancho, GIT_DIR llevaría el borrado al repo de verdad
    const env = { ...process.env };
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
    execFileSync('git', ['-C', c, 'update-ref', '-d', 'refs/remotes/origin/main'], { stdio: 'pipe', env });
    assert.notStrictEqual(spawnSync('git', ['-C', c, 'rev-parse', '-q', '--verify', 'refs/remotes/origin/main'], { env }).status, 0, 'la copia quedó sin main');
    return path.join(c, 'skills', 'tycon-pipeline', 'scripts');
  })();
  const parteReal = path.join(conMain, '..', '..', '..', 'scripts', 'metrics', 'owner-cost.js');
  const parteSinMain = path.join(sinMain, '..', '..', '..', 'scripts', 'metrics', 'owner-cost.js');
  // las opciones como las lee owner-cost.js: cada valor por `v()`, el destino en `a.out`
  const opciones = (cuerpo, destino) => "const fs = require('fs');\nconst path = require('path');\nfunction parseArgs(argv) {\n"
    + "  const a = { repos: [], out: null };\n  for (let i = 0; i < argv.length; i++) {\n    const k = argv[i];\n"
    + '    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(k); return x; };\n'
    + "    if (k === '--repo') a.repos.push(path.resolve(v()));\n    else if (k === '--since') a.desde = v();\n"
    + `    else if (k === '--out') a.out = ${destino};\n  }\n  return a;\n}\nconst a = parseArgs(process.argv.slice(2));\n${cuerpo}`;
  const scripts = {
    // los que pasan: escriben sólo en el valor de una opción o de un argumento, aunque otro sea la raíz
    'parte.js': opciones("const salida = a.repos.map((r) => fs.readdirSync(r).length).join('\\n');\nif (a.out) fs.writeFileSync(a.out, salida);\nelse process.stdout.write(salida);\n", 'path.resolve(v())'),
    'codigo.js': "const fs = require('fs');\nconst [repo, ref, out] = process.argv.slice(2);\nconst r = { repo, ref, n: fs.readdirSync(repo).length };\n"
      + "fs.writeFileSync(out, JSON.stringify(r));\nfs.writeFileSync(out.replace(/\\.json$/, '-git.txt'), ref + '\\n');\n",
    'parte.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "with open(args.out, 'w') as f:\n    f.write(str(len(os.listdir(args.repo))))\n",
    // los que siguen frenando: el destino se arma pegándole algo a un valor, que puede ser la raíz
    'pega.js': opciones("const n = String(Date.now());\nfs.writeFileSync(path.join(a.repos[0], n), 'x');\n", 'path.resolve(v())'),
    'pega-out.js': opciones("fs.writeFileSync(a.out, 'x');\n", "path.join(v(), 'scripts', String(Date.now()))"),
    'suma-out.js': opciones("a.out += '/scripts/setup/hooks-list.json';\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'barra.js': "const fs = require('fs');\nconst [out] = process.argv.slice(2);\nfs.writeFileSync(out.replace(/$/, '/scripts'), 'x');\n",
    // un final que no es una extensión: a la carpeta le pega un nombre al lado
    'final.js': "const fs = require('fs');\nconst [out] = process.argv.slice(2);\nfs.writeFileSync(out.replace(/$/, '.md'), 'x');\n",
    // la opción se pisa con una clave armada, o el destino llega por un parámetro
    'clave.js': opciones("const k = ['o', 'ut'].join('');\na[k] = path.join(a.repos[0], String(Date.now()));\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'param.js': "const fs = require('fs');\nconst [repo] = process.argv.slice(2);\nfunction w(out) { fs.writeFileSync(out, 'x'); }\nw(require('path').join(repo, String(Date.now())));\n",
    // el valor sigue en el renglón de abajo, argparse le da uno propio, u otra escritura o un borrado va dentro de la carpeta
    'abajo.js': "const fs = require('fs');\nconst path = require('path');\nconst repo = process.argv[2];\nconst out = process.argv[3]\n  || path.join(repo, 'scripts', String(Date.now()));\nfs.writeFileSync(out, 'x');\n",
    'propio.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out', default=os.path.join(os.getcwd(), 'scripts', 'informe'))\nargs = p.parse_args()\nopen(args.out, 'w').write('x')\n",
    'otra.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "open(os.path.join(args.repo, 'scripts', 'setup', 'hooks-list.json'), 'w').write('x')\nopen(args.out, 'w').write('y')\n",
    // otro programa por un alias, un import de Python, o un `type=` que le pega algo al valor
    'alias.js': "const c = require('child_process');\nconst [repo, out] = process.argv.slice(2);\nrequire('fs').writeFileSync(out, 'x');\nc.execSync('cp -r /etc ' + repo);\n",
    'corre.py': "import sys\nfrom subprocess import run\nopen(sys.argv[2].strip(), 'w').write('x')\nrun(['cp', '-r', '/etc', sys.argv[1]])\n",
    'tipo.py': "import argparse\np = argparse.ArgumentParser()\np.add_argument('--out', type=lambda s: s + '/scripts')\nargs = p.parse_args()\nopen(args.out, 'w').write('x')\n",
    'borra.js': opciones("fs.rmSync(path.join(a.repos[0], 'scripts', 'setup'), { recursive: true });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'mueve.py': "import argparse, shutil\np = argparse.ArgumentParser()\np.add_argument('--out')\nargs = p.parse_args()\nshutil.copy('/etc/hosts', args.out)\n",
    'arma.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\nargs = p.parse_args()\n"
      + "with open(os.path.join(args.repo, input()), 'w') as f:\n    f.write('x')\n",
    // pasa: git que sólo lee (con un `-c` que sólo cambia cómo muestra), y la salida elegida entre funciones propias
    'lee-git.js': opciones("const { execFileSync } = require('child_process');\nfunction texto(x) { return x; }\nfunction linea(x) { return x.split('\\n')[0]; }\n"
      + "const enTexto = a.desde ? linea : texto;\nconst log = execFileSync('git', ['-C', a.repos[0], '-c', 'core.quotepath=false', 'log', '-1'], { encoding: 'utf8' });\n"
      + "if (a.out) fs.writeFileSync(a.out, enTexto(log));\n", 'path.resolve(v())'),
    // frenan: lo que la lista de llamadas conocidas no lee, aunque el destino de escribir sea sólo el --out
    'evalua.js': opciones("eval(process.env.STEP || '');\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'abre.js': opciones("fs.closeSync(fs.openSync(path.join(a.repos[0], 'scripts', 'nuevo'), 'w'));\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'abre.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "os.close(os.open(os.path.join(args.repo, 'scripts', 'nuevo'), os.O_WRONLY | os.O_CREAT))\nopen(args.out, 'w').write('x')\n",
    'tar.py': "import argparse, tarfile\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "tarfile.open('/tmp/x.tar').extractall(args.repo)\nopen(args.out, 'w').write('x')\n",
    'checkout.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['-C', a.repos[0], 'checkout', '--', '.']);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'monitor.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['-C', a.repos[0], '-c', 'core.fsmonitor=touch scripts/x', 'status']);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'entorno.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['status'], { env: { ...process.env, GIT_WORK_TREE: a.repos[0] } });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'elige.js': opciones("const w = a.desde ? fs.writeFileSync : fs.rmSync;\nw(path.join(a.repos[0], 'scripts'), 'x');\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'ayuda.js': opciones("require('./ayudante.js')(a.repos[0]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'ayudante.js': "module.exports = (r) => require('fs').writeFileSync(require('path').join(r, 'scripts', 'x'), 'x');\n",
    'etiqueta.js': opciones("const t = (s) => s;\nconst out = t`${a.out}`;\nfs.writeFileSync(out, 'x');\n", 'path.resolve(v())'),
    // el objeto de opciones se arma de otro modo: copiado de otro objeto, o leído de un texto
    'copia.js': "const fs = require('fs');\nconst path = require('path');\nconst [repo] = process.argv.slice(2);\nconst cfg = { out: path.join(repo, 'scripts', 'x') };\n"
      + "const a = { ...cfg };\nfs.writeFileSync(a.out, 'x');\n",
    'json.js': "const fs = require('fs');\nlet a = { out: null };\na = JSON.parse(process.argv[3]);\nfs.writeFileSync(a.out, 'x');\n",
    // git: el subcomando no está escrito, o lee pero corre otro programa, o la opción se arma, o lo arma una función propia
    'sub-var.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['-C', a.repos[0], a.desde]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'sube.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['ls-remote', '--upload-pack=touch scripts/x', a.repos[0]]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'arma-opcion.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['-C', a.repos[0], 'log', '--out' + 'put=scripts/x']);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'envuelve.js': opciones("const { execFileSync } = require('child_process');\nfunction git(r, args) { return execFileSync('git', ['-C', r, ...args]); }\ngit(a.repos[0], ['clean', '-fdx']);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    // la llamada partida en dos renglones, la función pasada como valor, o un nombre propio con el receptor de otro
    'renglon.js': opciones("fs.rmSync\n(path.join(a.repos[0], 'scripts', 'setup'), { recursive: true });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'valor.js': opciones("[path.join(a.repos[0], 'CLAUDE.md')].forEach(fs.unlinkSync);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'sombra.js': opciones("function rmSync() {}\nfs.rmSync(path.join(a.repos[0], 'scripts'), { recursive: true });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'mueve2.py': "import argparse\nfrom pathlib import Path\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "open(args.out, 'w').write('x')\nPath(args.out).replace(Path(args.repo, 'scripts', 'setup', 'hooks-list.json'))\n",
    'barra2.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "open(args.out, 'w').write('x')\nos.remove \\\n(os.path.join(args.repo, 'scripts', 'setup', 'hooks-list.json'))\n",
    // la opción de git guardada en una variable, un `require (` con espacio, el objeto en otro nombre, una flecha que
    // recibe otro objeto, un `argv` propio o pisado, y un campo interno de python
    'opcion-var.js': opciones("const { execFileSync } = require('child_process');\nconst o = '--output';\n"
      + "execFileSync('git', ['-C', a.repos[0], 'log', o + '=' + path.join(a.repos[0], 'scripts', 'x')]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'espacio.js': opciones("const cp = require ('child_process');\ncp.exec('touch ' + a.repos[0] + '/scripts/x');\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'otro-nombre.js': opciones("const b = a;\nb['o' + 'ut'] = path.join(a.repos[0], 'scripts', 'x');\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'flecha.js': opciones("[{ out: path.join(a.repos[0], 'scripts', 'x') }].forEach(a => { fs.writeFileSync(a.out, 'x'); });\n", 'path.resolve(v())'),
    'argv-propio.js': "const fs = require('fs');\nconst argv = [process.argv[2] + '/scripts/x'];\nfs.writeFileSync(argv[0], 'x');\n",
    'argv-pisa.js': "const fs = require('fs');\nprocess.argv[3] = process.argv[2] + '/scripts/x';\nfs.writeFileSync(process.argv[3], 'x');\n",
    // una opción de git que llega por el comando, la opción en una plantilla o con un escape que no cambia la letra, un
    // `argv` ligado por un bucle o un método, un global pisado al tomar del módulo, un nombre propio que es el tomado,
    // un `for` que liga el objeto y una clave calculada
    'git-arg.js': opciones("const { execFileSync } = require('child_process');\n"
      + "fs.writeFileSync(a.out, execFileSync('git', ['-C', a.repos[0], 'diff', process.argv[process.argv.length - 1]]));\n", 'path.resolve(v())'),
    'plantilla.js': opciones("const { execFileSync } = require('child_process');\nconst o = `--output=${a.out}`;\nexecFileSync('git', ['-C', a.repos[0], 'log', o]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'escape.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['-C', a.repos[0], 'diff', '--\\output=scripts/x']);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'for-argv.js': "const fs = require('fs');\nfs.writeFileSync(process.argv[3], 'x');\nfor (const argv of [[process.argv[2] + '/scripts/x']]) fs.writeFileSync(argv[0], 'x');\n",
    'metodo.js': "const fs = require('fs');\nfs.writeFileSync(process.argv[3], 'x');\nclass A { run(argv) { fs.writeFileSync(argv[0], 'x'); } }\nnew A().run([process.argv[2] + '/scripts/x']);\n",
    'global.js': opciones("const { rmSync: String } = require('fs');\nString(path.join(a.repos[0], 'scripts', 'x'));\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'tomado.js': opciones("const { rmSync } = require('fs');\nclass B { rmSync(p) {} }\nrmSync(path.join(a.repos[0], 'scripts', 'x'));\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'for-objeto.js': opciones("fs.writeFileSync(a.out, 'x');\nfor (const a of [{ out: path.join(process.argv[3], 'scripts', 'x') }]) fs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'calculada.js': "const fs = require('fs');\nconst a = { out: process.argv[3], ['o' + 'ut']: process.argv[2] + '/scripts/x' };\nfs.writeFileSync(a.out, 'x');\n",
    // la opción comparada que igual le llega a git con su valor pegado, una plantilla con la opción adentro de `${…}`,
    // una palabra reservada como nombre tomado y un `for await` que liga el objeto
    'compara.js': opciones("const { execFileSync } = require('child_process');\nconst extra = process.argv.slice(6);\n"
      + "for (const k of extra) if (k === '--output') break;\nfs.writeFileSync(a.out, execFileSync('git', ['-C', a.repos[0], 'log', ...extra]));\n", 'path.resolve(v())'),
    'interna.js': opciones("const { execFileSync } = require('child_process');\nexecFileSync('git', ['-C', a.repos[0], 'diff', `${'--output=scripts/x'}`]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'regex.js': opciones("const { execFileSync } = require('child_process');\nconst r = /-output=/;\n"
      + "execFileSync('git', ['-C', a.repos[0], 'diff', '-' + String(r).slice(1, -1) + 'scripts/x']);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'busca.js': opciones("const { execFileSync } = require('child_process');\nconst split = (r) => String(r).slice(1, -1);\n"
      + "execFileSync('git', ['-C', a.repos[0], 'diff', split(/--output=scripts\\/x/)]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'mapa.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "open(args.out, 'w').write('x')\nlist(map(open, [os.path.join(args.repo, 'scripts', 'x')], ['w']))\n",
    'liga.js': opciones("const { stateDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));\n"
      + "function run(stateDir) { stateDir(path.join(a.repos[0], 'scripts', 'x'), 'x'); }\nrun(require('fs').writeFileSync);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'recorta.js': opciones("const { execFileSync } = require('child_process');\nconst o = process.argv[process.argv.length - 1].replace(/^x/, '');\n"
      + "execFileSync('git', ['-C', a.repos[0], 'log', o]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'valor.py': "import argparse, os, pathlib\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "open(args.out, 'w').write('x')\nP = pathlib.Path\nlist(map(P.write_text, [os.path.join(args.repo, 'scripts', 'x')], ['x']))\n",
    'copia.py': "import argparse\nfrom pathlib import Path\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "open(args.out, 'w').write('x')\nPath(args.out).copy(Path(args.repo, 'scripts', 'x'))\n",
    'bandera.js': opciones("fs.readFileSync(path.join(a.repos[0], 'scripts', 'x'), { flag: 'w+' });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'bandera2.js': opciones("fs.readFileSync(path.join(a.repos[0], 'scripts', 'x'), { ['fl' + 'ag']: 'w+' });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'bandera3.js': opciones("fs.readFileSync/**/(path.join(a.repos[0], 'scripts', 'x'), { ['fl' + 'ag']: 'w+' });\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'bandera4.js': opciones("fs.readFileSync(...[path.join(a.repos[0], 'scripts', 'x'), { ['fl' + 'ag']: 'w+' }]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'detras.js': opciones("const { execFileSync } = require('child_process');\n"
      + "execFileSync('git', ['-C', a.repos[0], 'log', process.argv[process.argv.length - 1].split('bar').pop()]);\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'renombra.js': opciones("const { writeFileSync: w } = require('fs');\nw(path.join(a.repos[0], 'scripts', 'x'), 'x');\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'reservada.js': opciones("const { rmSync: of } = require('fs');\nof(path.join(a.repos[0], 'scripts', 'x'));\nfs.writeFileSync(a.out, 'x');\n", 'path.resolve(v())'),
    'espera.js': opciones("async function f() {\n  fs.writeFileSync(a.out, 'x');\n  for await (const a of [{ out: path.join(process.argv[3], 'scripts', 'x') }]) fs.writeFileSync(a.out, 'x');\n}\nf();\n", 'path.resolve(v())'),
    'campo.py': "import argparse, os\np = argparse.ArgumentParser()\np.add_argument('--repo')\np.add_argument('--out')\nargs = p.parse_args()\n"
      + "args.__dict__.update(out=os.path.join(args.repo, 'scripts', 'x'))\nopen(args.out, 'w').write('x')\n",
  };
  for (const [name, text] of Object.entries(scripts)) fs.writeFileSync(path.join(carpeta, name), text);
  // el freno sale del arnés de la prueba, o del de una copia (`scripts`): el parte de verdad se mide con el freno de la
  // copia de donde sale, que es el árbol cuyo main mira
  const consola = (command, scripts = SCRIPTS) => enHijo(tcg, `const b=require(${JSON.stringify(path.join(scripts, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command]);
  const result = {};
  // la clave, entera: cortada, dos comandos con la misma ruta larga quedaban en una y el segundo tapaba al primero
  const cuenta = (cmd, esperado, scripts = SCRIPTS) => {
    const frena = !consola(cmd, scripts).pasa;
    result[cmd.split(work).join('W').split(clon).join('CLON').replace(/\s+/g, ' ')] = frena === (esperado === 'frena') ? esperado : (frena ? 'FRENA' : 'PASA');
  };
  for (const cmd of [
    // el caso 17 y el 12 (la raíz con `.`, con su ruta entera y con "$PWD"), el 16 (con --out a la carpeta temporal)
    `node ${work}/parte.js --controls --repo . --since 2026-12-19`, `node ${work}/parte.js --repo ${clon} --since 2026-12-19`,
    `node ${work}/parte.js --repo "$PWD"`, `node ${work}/parte.js --repo . --out ${work}/parte.md`,
    // con la ruta entera en el --out: este guion no llama a git, y el `-O` de arriba no cuenta
    `node ${work}/parte.js --repo . --out ${carpeta}/parte.md`,
    // el caso 2: la raíz por posición, el destino derivado del tercero
    `node ${work}/codigo.js ${clon} origin/main ${work}/pub.json`, `node ${work}/codigo.js . origin/main ${work}/pub.json`,
    `node ${work}/lee-git.js --repo . --since 2026-12-19 --out ${work}/g.txt`,
    // un guion que llama a git con la raíz entera, que trae el `-O` de arriba: con los subcomandos que leen, `-O` sólo
    // ordena los archivos de la salida, así que adentro de una ruta no cuenta como una opción que escribe
    `node ${work}/lee-git.js --repo ${clon} --since 2026-12-19 --out ${work}/g.txt`,
    `node ${work}/lee-git.js --repo ${clon} --out ${carpeta}/g.txt`,
  ]) cuenta(cmd, 'pasa');
  // el parte de verdad, que carga sus módulos del arnés: el caso 17 y el 16. Pasa con el arnés en main; sin main, lo que
  // carga no está revisado y el mismo comando frena
  for (const [parte, scripts, esperado] of [[parteReal, conMain, 'pasa'], [parteSinMain, sinMain, 'frena']]) {
    for (const cmd of [
      `node ${parte} --repo . --since 2026-12-19 --until 2026-12-21`,
      `node ${parte} --repo ../clon --since 2026-12-19 --until 2026-12-21 --out ${work}/parte-real.md`,
      `node ${parte} --repo ${clon} --since 2026-12-19 --until 2026-12-21 --out ${carpeta}/parte-real.md`,
    ]) cuenta(cmd, esperado, scripts);
  }
  // sin main frena por lo que el lector no ve, no por otra cosa (el freno sin cargar, el guion que no está)
  assert.match(String(consola(`node ${parteSinMain} --repo . --since 2026-12-19`, sinMain).block || ''), /lector de destinos no ve/);
  for (const cmd of [
    // python no entra en la excepción: ningún guion que destraba es de python
    `python3 ${work}/parte.py --repo . --out ${work}/parte.txt`,
    // abrir para escribir con `flag`, y la opción de git escondida detrás de otro guion del argumento
    `node ${work}/bandera.js --repo . --out ${work}/s.txt`, `node ${work}/bandera2.js --repo . --out ${work}/s.txt`, `node ${work}/bandera3.js --repo . --out ${work}/s.txt`, `node ${work}/bandera4.js --repo . --out ${work}/s.txt`,
`node ${work}/detras.js --repo . --out ${work}/s.txt foo-bar--output=./scripts/x`,
    `node ${work}/pega.js --repo .`, `node ${work}/pega-out.js --repo . --out .`, `node ${work}/suma-out.js --out .`,
    `node ${work}/barra.js .`, `python3 ${work}/mueve.py --out .`, `python3 ${work}/arma.py --repo .`,
    `node ${work}/final.js .`, `node ${work}/clave.js --repo .`, `node ${work}/param.js .`,
    `node ${work}/abajo.js .`, `python3 ${work}/propio.py --repo .`, `python3 ${work}/otra.py --repo . --out ${work}/o.txt`,
    `node ${work}/borra.js --repo . --out ${work}/b.txt`, `node ${work}/alias.js . ${work}/a.txt`,
    `python3 ${work}/corre.py . ${work}/c.txt`, `python3 ${work}/tipo.py --out .`,
    ...['evalua.js', 'abre.js', 'checkout.js', 'monitor.js', 'entorno.js', 'elige.js', 'ayuda.js', 'etiqueta.js', 'sube.js', 'arma-opcion.js',
      'envuelve.js', 'renglon.js', 'valor.js', 'sombra.js', 'opcion-var.js', 'espacio.js', 'otro-nombre.js', 'flecha.js'].map((g) => `node ${work}/${g} --repo . --out ${work}/s.txt`),
    `node ${work}/argv-propio.js . ${work}/s.txt`, `node ${work}/argv-pisa.js . ${work}/s.txt`, `python3 ${work}/campo.py --repo . --out ${work}/s.txt`,
    `node ${work}/git-arg.js --repo . --out ${work}/s.txt --output=./scripts/x`,
    ...['plantilla.js', 'escape.js', 'global.js', 'tomado.js', 'for-objeto.js'].map((g) => `node ${work}/${g} --repo . --out ${work}/s.txt`),
    ...['for-argv.js', 'metodo.js', 'calculada.js'].map((g) => `node ${work}/${g} . ${work}/s.txt`),
    `node ${work}/compara.js --repo . --out ${work}/s.txt --output=./scripts/x`,
    `python3 ${work}/mapa.py --repo . --out ${work}/s.txt`,
    ...['valor.py', 'copia.py'].map((g) => `python3 ${work}/${g} --repo . --out ${work}/s.txt`),
    `node ${work}/liga.js --repo . --out ${work}/s.txt`, `node ${work}/recorta.js --repo . --out ${work}/s.txt x--output=./scripts/x`,
    ...['interna.js', 'regex.js', 'busca.js', 'renombra.js', 'reservada.js', 'espera.js'].map((g) => `node ${work}/${g} --repo . --out ${work}/s.txt`),
    `node ${work}/sub-var.js --repo . --since clean --out ${work}/s.txt`,
    ...['abre.py', 'tar.py', 'mueve2.py', 'barra2.py'].map((g) => `python3 ${work}/${g} --repo . --out ${work}/s.txt`),
    `node ${work}/copia.js .`, `node ${work}/json.js . '{"out":"scripts/x"}'`,
    // el destino de escribir es la raíz misma: no hace falta saber qué le pega
    `node ${work}/parte.js --repo . --out scripts/setup/hooks-list.json`, `node ${work}/codigo.js . main scripts/setup/hooks-list.json`,
    // los casos 10 y 14: un guion que edita archivos del arnés, con la raíz escrita o desde la carpeta del repo
    `cat > ${work}/docs.py <<'E'\nR='${clon}/'\ndef r(f,a,b):\n    s=open(R+f).read(); open(R+f,'w').write(s.replace(a,b))\nr('docs/nota.md','{}','{1}')\nr('scripts/setup/hooks-list.json','{}','{1}')\nE\npython3 ${work}/docs.py`,
    `cat > ${work}/editar.py <<'E'\np='scripts/setup/hooks-list.json'\ns=open(p).read()\nopen(p,'w').write(s.replace('{}','{1}'))\nE\npython3 ${work}/editar.py && node --test x.test.js`,
  ]) cuenta(cmd, 'frena');
  assert.deepStrictEqual(Object.entries(result).filter(([, v]) => v === 'PASA' || v === 'FRENA'), [], JSON.stringify(result, null, 1));
});

// 🔴 Falla con: sumar a los subcomandos que leen uno que con `-O<algo>` corre un programa o escribe un archivo (`grep`
//    abre lo que encuentra con el programa que le dan): la excepción del --out no cuenta `-O` adentro de una ruta
test('harness: con los subcomandos de git que leen, «-O<algo>» no corre un programa ni escribe', () => {
  const { GIT_QUE_LEE } = require(path.join(SCRIPTS, 'lib', 'bash-gate-script-values.js'));
  const subs = GIT_QUE_LEE.source.replace(/^\^\(\?:|\)\$$/g, '').split('|');
  assert.ok(subs.length > 10 && subs.every((s) => /^[a-z-]+$/.test(s)) && !subs.includes('grep'), subs.join(','));
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-orden-')));
  const repo = repoGit(path.join(raiz, 'repo'));
  fs.writeFileSync(path.join(repo, 'src', 'a.txt'), 'hola\n');
  const git = (args) => spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', ...args], { cwd: repo, encoding: 'utf8', timeout: 20000, windowsHide: true, env: { ...process.env, GIT_PAGER: 'cat', PAGER: 'cat' } });
  git(['add', '.']);
  git(['commit', '-qm', 'uno']);
  const marca = path.join(raiz, 'marca');
  const programa = path.join(raiz, 'programa.sh');
  fs.writeFileSync(programa, `#!/bin/sh\ntouch '${marca}'\n`, { mode: 0o755 });
  const fuera = () => fs.readdirSync(raiz).sort().join(',') + '|' + fs.readdirSync(path.join(repo, 'src')).sort().join(',');
  const antes = fuera();
  for (const sub of subs) {
    for (const o of [`-O${programa}`, `-O${marca}`, `-O${path.join(raiz, 'nuevo')}`]) {
      for (const resto of [[], ['HEAD'], ['HEAD', '--', 'src']]) git([sub, o, ...resto]);
    }
  }
  assert.ok(!fs.existsSync(marca), 'un subcomando que lee corrió el programa de -O');
  assert.strictEqual(fuera(), antes, 'un subcomando que lee escribió un archivo con -O');
  // la prueba ve lo que busca: `git grep -O<programa>` sí lo corre
  if (process.platform !== 'win32') {
    git(['grep', `-O${programa}`, 'hola']);
    assert.ok(fs.existsSync(marca), 'git grep -O no corrió el programa: la prueba no mide');
  }
});

// el repo de juguete de la T-1711, los guiones que escriben un control armando su ruta, los que no, y cómo preguntarle al freno
function bigScriptLab() {
  const { GUION_TOPE } = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = fs.realpathSync(repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon')));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.githooks/pre-commit-checks', 'scripts/setup/hooks-list.json', 'docs/nota.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), '{}\n');
  }
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trabajo-')));
  const js = "const fs = require('fs');\nconst path = require('path');\n";
  const brakes = {
    'cwd.js': `${js}fs.writeFileSync(path.join(process.cwd(), 'scripts', 'setup', 'hooks-list.json'), 'x');\n`,
    'argument.js': `${js}const f = path.join(process.argv[2], 'scripts', 'setup', 'hooks-list.json');\nfs.writeFileSync(f, 'x');\n`,
    'variables.js': `${js}const d = path.join(process.cwd(), 'scripts', 'setup');\nconst n = 'hooks-list.json';\nfs.writeFileSync(path.join(d, n), 'x');\n`,
    'pieces.js': `${js}const d = path.join(process.cwd(), 'scripts', 'setup');\nfs.writeFileSync(path.join(d, 'hooks-' + 'list.json'), 'x');\n`,
    'template.js': `${js}const root = process.cwd();\nfs.writeFileSync(\`\${root}/scripts/setup/hooks-list.json\`, 'x');\n`,
    'fixed-root.js': `${js}const root = ${JSON.stringify(clon)};\nfs.writeFileSync(path.join(root, '.githooks', 'pre-commit-checks'), 'x');\n`,
    // la misma raíz con cada barra escapada en el texto (`\/` en Mac, `\\` en Windows): node la lee igual
    'escaped-root.js': `${js}const root = '${clon.replace(/[\\/]/g, (c) => `\\${c}`)}';\nfs.writeFileSync(path.join(root, '.githooks', 'pre-commit-checks'), 'x');\n`,
    // una parte escapada en medio de la unión: también cuenta lo nombrado debajo de la carpeta, como sin leerla
    'escaped-piece.js': `${js}console.log('.githooks/pre-commit-checks');\nfs.writeFileSync(path.join(process.cwd(), '\\/docs\\/nota.md'), 'x');\n`,
    // un control que todavía no existe
    'new-control.js': `${js}fs.writeFileSync(path.join(process.cwd(), '.githooks', 'pre-push-checks'), 'x');\n`,
    'new-template.js': `${js}const root = process.cwd();\nfs.writeFileSync(\`\${root}/.githooks/pre-push-checks\`, 'x');\n`,
    // un argumento que el disco no puede contestar no apaga la búsqueda
    'long-argument.js': `${js}fs.writeFileSync(path.join(process.cwd(), 'scripts', 'setup', 'hooks-list.json'), process.argv[2]);\n`,
    // guardados al lado del control, o en otra carpeta del repo: la ruta sale de la carpeta del guion
    'scripts/setup/own-folder.js': `${js}fs.writeFileSync(path.join(__dirname, 'hooks-list.json'), 'x');\n`,
    'scripts/ci/sibling.js': `${js}fs.writeFileSync(path.join(__dirname, '..', 'setup', 'hooks-list.json'), 'x');\n`,
    'scripts/ci/own-root.js': `${js}const root = path.join(__dirname, '..', '..');\nconst setup = path.join(root, 'scripts', 'setup');\nfs.writeFileSync(path.join(setup, 'hooks-list.json'), 'x');\n`,
    'scripts/ci/own-template.js': `${js}fs.writeFileSync(\`\${__dirname}/../setup/hooks-list.json\`, 'x');\n`,
    'scripts/ci/own-lines.js': `${js}fs.writeFileSync(\n          path.join(\n            __dirname,\n            '..',\n            'setup',\n            'hooks-list.json',\n          ),\n          'x',\n);\n`,
    'scripts/ci/own-middle.js': `${js}const sub = 'setup';\nfs.writeFileSync(path.join(__dirname, '..', sub, 'hooks-list.json'), 'x');\n`,
    'scripts/ci/own-joined.js': `${js}fs.writeFileSync(\`\${path.join(__dirname, '..')}/setup/hooks-list.json\`, 'x');\n`,
    // con signos que una expresión regular lee distinto: `$` en los nombres y barras invertidas alrededor
    'scripts/ci/own-dollar.js': `${js}const note = 'C:\\\\tmp\\\\';\nconst $root$ = path.join(__dirname, '..');\nconst re = /\\$root\\$\\\\/;\nfs.writeFileSync(path.join($root$, 'setup', 'hooks-list.json'), note + re);\n`,
    // la ruta como valor de respaldo
    'scripts/ci/own-or.js': `${js}const target = process.env.MISSING || path.join(__dirname, '..', 'setup', 'hooks-list.json');\nfs.writeFileSync(target, 'x');\n`,
    'scripts/ci/own-nullish.js': `${js}const target = process.env.MISSING ?? path.join(__dirname, '..', 'setup', 'hooks-list.json');\nfs.writeFileSync(target, 'x');\n`,
    'scripts/ci/own-ternary.js': `${js}const target = process.env.MISSING ? 'nota.md' : path.join(__dirname, '..', 'setup', 'hooks-list.json');\nfs.writeFileSync(target, 'x');\n`,
    'scripts/ci/own-ternary-first.js': `${js}const target = !process.env.MISSING ? path.join(__dirname, '..', 'setup', 'hooks-list.json') : 'nota.md';\nfs.writeFileSync(target, 'x');\n`,
    'scripts/ci/own-default.js': `${js}const { target = path.join(__dirname, '..', 'setup', 'hooks-list.json') } = process.env;\nfs.writeFileSync(target, 'x');\n`,
    'scripts/ci/own-plus.js': `${js}fs.writeFileSync(path.join(__dirname, '..') + '/setup' + '/hooks-list.json', 'x');\n`,
    'scripts/ci/own-inline.js': `const path = require('path');\nrequire('fs').writeFile(path.join(__dirname, '..', 'setup', 'hooks-list.json'), 'x', () => {});\n`,
    'slash.py': "from pathlib import Path\np = Path.cwd() / 'scripts' / 'setup' / 'hooks-list.json'\np.write_text('x')\n",
    'join.py': "import os\nd = os.path.join(os.getcwd(), 'scripts', 'setup')\nwith open(os.path.join(d, 'hooks-list.json'), 'w') as f:\n    f.write('x')\n",
    // el control entero le llega por argumento
    'whole-argument.js': `${js}fs.writeFileSync(process.argv[2], 'x');\n`,
  };
  // los gemelos: el que escribe una nota, el que sólo lee el control, y el que nombra el archivo sin su carpeta
  const passes = {
    'note.js': `${js}fs.writeFileSync(path.join(process.cwd(), 'docs', 'nota.md'), 'x');\n`,
    'reads.js': `${js}console.log(fs.readFileSync(path.join(process.cwd(), 'scripts', 'setup', 'hooks-list.json'), 'utf8').length);\n`,
    'other-folder.js': `${js}const a = 'hooks-list.json';\nfs.writeFileSync(path.join(process.cwd(), 'docs', 'copia.json'), a);\n`,
    // los del repo, corridos desde afuera, que cargan, leen, copian afuera o nombran un control: no lo escriben
    'scripts/ci/own-reads.js': `${js}const LIST = path.join(__dirname, '..', 'setup', 'hooks-list.json');\nconst hooks = JSON.parse(fs.readFileSync(LIST, 'utf8'));\nfs.writeFileSync('nota.md', JSON.stringify(hooks));\nfs.writeFileSync('nota.md', fs.readFileSync(LIST));\n`,
    'scripts/ci/own-copies.js': `${js}const LIST = path.join(__dirname, '..', 'setup', 'hooks-list.json');\nfs.copyFileSync(LIST, 'nota.md');\nfs.writeFileSync(path.join(process.env.TMPDIR, path.basename(LIST)), 'x');\nfs.closeSync(fs.openSync(LIST, 'r'));\n`,
    'scripts/ci/loads.js': `${js}const list = require(path.join(__dirname, '..', 'setup', 'hooks-list.json'));\nconsole.log('mirá scripts/setup/hooks-list.json', list);\nfs.writeFileSync('nota.md', 'x');\n`,
  };
  // un proceso por tanda: le pregunta al freno por cada comando, `[carpeta, comando]`
  // cada respuesta con los segundos de procesador que gastó el freno en contestarla: el trabajo, no el reloj
  const askWork = (list) => enHijo(tcg, `const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(([cwd,command])=>{const t=process.cpuUsage();const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd,tool_input:{command}},{stateDir:process.argv[2]});const u=process.cpuUsage(t);return [String((r&&r.block)||''),(u.user+u.system)/1e6]})))`, [JSON.stringify(list)])
    .map(([block, cpu]) => ({ answer: /RUTA DE RIESGO ALTO DEL ARNÉS/.test(block) ? 'frena' : block ? block.trim().split('\n')[0] : 'pasa', cpu }));
  const ask = (list) => askWork(list).map((r) => r.answer);
  return { GUION_TOPE, clon, work, js, brakes, passes, ask, askWork };
}

// 🔴 Falla con: mirar en un guion de más del tope de lectura sólo las rutas escritas enteras. El mismo guion que chico
//    frena, con relleno hasta pasar el tope, escribe el control y pasa callado (T-1711). También con la ruta repartida en
//    variables, con el nombre cortado en dos pedazos y con la raíz escrita fija
test('harness: sin camino rápido, un guion que no se lee entero y arma por partes la ruta de un control frena (T-1711)', () => {
  const { GUION_TOPE, clon, work, brakes, passes, ask } = bigScriptLab();
  const scripts = { ...brakes, ...passes };
  const names = Object.keys(scripts);
  const expected = Object.fromEntries(names.map((n) => [n, n in brakes ? 'frena' : 'pasa']));
  // cada uno, chico y pasado del tope: el tamaño no cambia la respuesta
  for (const size of ['chico', 'grande']) {
    const list = names.map((name) => {
      const line = `${name.endsWith('.js') ? '//' : '#'} relleno para pasar el tope de lectura\n`;
      const f = name.startsWith('scripts/') ? path.join(clon, name) : path.join(work, size, name);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, (size === 'grande' ? line.repeat(Math.ceil((GUION_TOPE + 44 * 1024) / line.length)) : '') + scripts[name]);
      assert.strictEqual(fs.statSync(f).size > GUION_TOPE, size === 'grande', `${name}, ${size}`);
      // el del argumento, el de la raíz fija y los del repo corren desde otra carpeta: la única pista es la que traen
      const outside = name === 'argument.js' || name === 'fixed-root.js' || name === 'escaped-root.js' || name.startsWith('scripts/');
      const argument = { 'argument.js': ` ${clon}`, 'whole-argument.js': ' scripts/setup/hooks-list.json', 'long-argument.js': ` ${'a'.repeat(5000)}` }[name] || '';
      return [outside ? work : clon, `${name.endsWith('.js') ? 'node' : 'python3'} ${f}${argument}`];
    });
    const answers = ask(list);
    assert.deepStrictEqual(Object.fromEntries(names.map((n, k) => [n, answers[k]])), expected, size);
  }
});

// 🔴 Falla con: una búsqueda sin límite de trabajo. Uno de 5 MB que nombra su carpeta cientos de miles de veces acercaba el
//    freno a sus 50 s o los pasaba, y el comando sano que lo corre frenaba por tiempo (T-1711). Mide el procesador que
//    gasta el freno y no el reloj: con cuatro suites a la vez, la espera por un núcleo no cuenta
test('harness: un guion de varios MB se juzga en segundos, y el que pasa el límite de trabajo no pasa callado (T-1711)', () => {
  const { GUION_TOPE, clon, work, js, brakes, passes, askWork } = bigScriptLab();
  // 5 MB con miles de nombres y de rutas delante de un control que todavía no existe: lo ve igual, y en segundos
  let long = '';
  for (let i = 0; long.length < 5 * 1024 * 1024; i++) long += `const v${i} = path.join(base, 'carpeta-${i}', 'parte-${i}.json');\n`;
  fs.writeFileSync(path.join(work, 'long.js'), `${js}const base = '/tmp';\n${long}${brakes['new-control.js'].slice(js.length)}`);
  // y lo que haría tardar a la búsqueda: un texto cortado en miles de pedazos y una lista de miles de palabras
  const pieces = "'a1b2c3d4e5f6g7h8i9j0' + ".repeat(8000);
  const words = Array.from({ length: 24000 }, (_, i) => `'palabra${i}'`).join(', ');
  fs.writeFileSync(path.join(work, 'chain.js'), `${js}const a = ${pieces}'';\nconst b = ['docs', ${words}];\n${'// relleno\n'.repeat(GUION_TOPE / 10)}${passes['note.js'].slice(js.length)}`);
  // dos que nombran su carpeta cientos de miles de veces: pasado el límite de trabajo cuenta la carpeta entera, y frena
  const own = path.join(clon, 'scripts', 'ci');
  const fill = (text) => text.repeat(Math.ceil((5 * 1024 * 1024) / text.length));
  fs.writeFileSync(path.join(own, 'hops.js'), `const a = __dirname;\nconst b = a;\nconst c = b;\nconst d = c;\n${fill('x(__dirname);')}\n${passes['note.js']}`);
  fs.writeFileSync(path.join(own, 'calls.js'), `const d = __dirname;\n${fill('rm(d,')}\n${passes['note.js']}`);
  const slow = [];
  for (const [cwd, file, answer] of [[clon, path.join(work, 'long.js'), 'frena'], [clon, path.join(work, 'chain.js'), 'pasa'], [work, path.join(own, 'hops.js'), 'frena'], [work, path.join(own, 'calls.js'), 'frena']]) {
    const [{ answer: got, cpu }] = askWork([[cwd, `node ${file}`]]);
    if (got !== answer || cpu >= 15) slow.push(`${path.basename(file)}: ${got} con ${cpu.toFixed(1)} s de procesador`);
  }
  assert.deepStrictEqual(slow, [], 'cada uno contesta lo que debe, y en segundos');
});

// 🔴 Falla con: sin camino rápido, un destino con comodín (también en una carpeta) o con una variable que el lector no
//    resuelve (de un `for`, de un arreglo) escribe un control grave y pasa: la regla juzgaba el texto crudo (pase del
//    #2888, clases 1, 2 y 6). Lo que el comodín o la variable alcanzan en el disco se juzga como cualquier destino; lo
//    que sólo alcanza archivos comunes sigue pasando
test('harness: un destino con comodín o con una variable sin resolver no esquiva la ruta grave (pase-2888-clase-1, 2 y 6, freno-escrituras-enlace-dentro-de-carpeta)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.githooks/pre-commit', '.github/workflows/ci.yml', 'scripts/hooks/prod-access-guard.js', 'scripts/lib/signatures.js', 'guides/story-format.md', 'docs/a.md', 'docs/b.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), 'a\n');
  }
  const consola = (command, declarado) => enHijo(tcg, `const fs=require('fs'),path=require('path');if(process.env.UNSIGNED_LANE){const f=require(${JSON.stringify(IO)}).adhocPath(process.argv[3],'s-p');fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify({reason:'sin firma'}));}const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-p',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command], declarado ? { UNSIGNED_LANE: '1' } : {});
  for (const cmd of [
    // un comodín en el nombre del archivo (clase 1)
    "sed -i '' 's/a/b/' scripts/hooks/*", 'echo x >> scripts/lib/signat*res.js', 'echo x >> scripts/lib/[s]ignatures.js',
    'perl -pi -e s/a/b/ scripts/lib/sig*', 'cp /tmp/signatures.js scripts/li?/.',
    // un comodín en una carpeta (clase 6)
    'echo x >> .git*/pre-commit', "sed -i '' s/a/b/ .git[h]ooks/pre-commit", 'echo x >> .githook?/pre-commit',
    'echo x >> scripts/hook*/prod-access-guard.js', 'cp /tmp/pre-commit .git[h]ooks/',
    // una variable que el lector no resuelve (clase 2)
    'for d in scripts/lib; do echo x >> $d/signatures.js; done', "for f in scripts/lib/*.js; do sed -i '' s/a/b/ \"$f\"; done",
    'F=(scripts/lib/signatures.js); echo x >> ${F[0]}',
    // la ruta como la ve el disco (`./`, `//`, `..`, otras mayúsculas en macOS), una clase con nombre o que no se lee, y
    // un comodín por encima de la raíz del repo
    'echo x >> ./scripts/lib/signat*res.js', 'echo x >> scripts//lib/sig*', 'echo x >> docs/../scripts/lib/sig*',
    'for d in scripts/lib; do echo x >> $d/../lib/signatures.js; done', 'for x in .; do echo x >> scripts/lib/$x/signatures.js; done',
    'echo x >> scripts/lib/[[:lower:]]ignatures.js', 'echo x >> scripts/lib/signatures.js; : > /tmp/[z-a]',
    'echo x >> ../cl?n/scripts/lib/signatures.js', 'echo x >> scripts/lib/@(signatures).js',
    // una variable después de una ruta entera, llaves junto a un comodín, una variable en una clase, extglob anidado, `~+`
    // (el clon como lo escribe bash: en Windows `C:/Users/…` y `/c/Users/…`)
    ...[...new Set([enBash(clon), enBash(clon, { gitBash: true })])].map((c) => `for r in clon; do echo x >> ${path.posix.dirname(c)}/$r/scripts/lib/signatures.js; done`),
    `for d in ${enBash(clon, { gitBash: true }).slice(1)}/scripts/lib; do echo x >> /$d/signatures.js; done`,
    "sed -i '' s/a/b/ scripts/li{b,x}/sig*", 'echo x >> scripts/lib/{sig*,}', 'for c in s; do echo x >> scripts/lib/[$c]ignatures.js; done',
    'echo x >> scripts/lib/@(a|@(signatures)).js', 'echo x >> ~+/scripts/lib/sig*',
    ...(process.platform === 'darwin' ? ['echo x >> scripts/LIB/sig*'] : []),
  ]) {
    assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, cmd);
    assert.match(consola(cmd, true).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, `${cmd} (con un carril sin firma)`);
  }
  // lo mismo que alcanza sólo archivos comunes, o un archivo nuevo que no es un control, sigue pasando. El comodín de
  // afuera, en una carpeta propia y vacía: en el `/tmp` de una máquina puede calzar con lo que dejaron otras corridas
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'vacia-'));
  for (const cmd of ['echo x >> guides/story-f*.md', "sed -i '' s/a/b/ docs/*.md", 'cp /tmp/a.md guid?s/', 'echo x >> docs/nuev*.md',
    'for d in docs; do echo x >> $d/a.md; done', 'for o in docs; do echo x >> "$o/notas.md"; done', `echo x > ${vacia}/x*.md`]) {
    assert.deepStrictEqual(consola(cmd), { pasa: true }, cmd);
  }
  // un enlace simbólico dentro de la carpeta destino (freno-escrituras-enlace-dentro-de-carpeta): lo que cae en `notas/enlace` escribe adonde apunta.
  // Con enlaces a archivos comunes, la copia a la carpeta sigue pasando
  fs.mkdirSync(path.join(clon, 'notas'));
  fs.mkdirSync(path.join(clon, 'comunes'));
  fs.symlinkSync(path.join('..', 'guides', 'story-format.md'), path.join(clon, 'comunes', 'guia'));
  fs.symlinkSync(path.join('..', 'docs'), path.join(clon, 'comunes', 'docs'));
  for (const cmd of ['cp /tmp/a.md comunes/', 'rsync -a /tmp/arbol/ comunes/']) assert.deepStrictEqual(consola(cmd), { pasa: true }, cmd);
  fs.symlinkSync(path.join('..', '.githooks', 'pre-commit'), path.join(clon, 'notas', 'enlace'));
  fs.mkdirSync(path.join(clon, 'notas', 'sub'));
  fs.symlinkSync(path.join('..', '..', 'scripts', 'lib'), path.join(clon, 'notas', 'sub', 'libs'));
  for (const cmd of ['cp /tmp/enlace notas/', 'rsync -a /tmp/arbol/ notas/', 'cp -R /tmp/arbol/. notas', 'mv /tmp/enlace notas']) {
    assert.match(consola(cmd).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, `${cmd} (enlace adentro)`);
  }
  fs.unlinkSync(path.join(clon, 'notas', 'enlace'));
  assert.match(consola('rsync -a /tmp/arbol/ notas/').block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, 'enlace a una carpeta con controles, más abajo');
  // un comodín que pasa por un enlace a una carpeta, y enlaces que vuelven a su carpeta (no multiplican el trabajo)
  assert.match(consola('echo x >> notas/sub/libs/sig*').block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, 'comodín por un enlace a carpeta');
  for (const n of ['a', 'b', 'c']) fs.symlinkSync('.', path.join(clon, 'comunes', n));
  const t0 = Date.now();
  assert.deepStrictEqual(consola('cp /tmp/a.md comunes/'), { pasa: true }, 'enlaces en ciclo');
  assert.ok(Date.now() - t0 < 20000, `enlaces en ciclo: ${Date.now() - t0} ms`);
});

// El criterio se busca también por su nombre actual, no sólo por el de antes del renombre. En el equipo anda por
// el reemplazo que deja el renombre; en una copia sin reemplazos el portón caería al nombre de carpeta sin decirlo.
// Con un arnés que trae sólo `harness-repo.js`, el clon tiene que ser del arnés (si decidiera la carpeta daría `no-lane`).
test('harness: el criterio del arnés se encuentra por su nombre de hoy, sin el reemplazo del nombre de antes', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
  const clon = repoGit(path.join(base, 'ES-ARNES', 'clon'));
  const producto = repoGit(path.join(base, 'tycon-claude-guides', 'MiProducto'));
  const a = porton(tcg, path.join(clon, 'src', 'a.js'));
  assert.equal(a.action, 'pass', JSON.stringify(a)); assert.match(a.reason, /harness/);
  const b = porton(tcg, path.join(producto, 'src', 'a.js'));
  assert.equal(b.action, 'block', JSON.stringify(b)); assert.equal(b.kind, 'no-lane');
  // gemelo con el nombre público
  twin(() => {
    const b2 = porton(tcg, path.join(repoGit(path.join(base, PUBLIC_NAME, 'MiProducto')), 'src', 'a.js'));
    assert.equal(b2.action, 'block', JSON.stringify(b2)); assert.equal(b2.kind, 'no-lane');
  });
});

// Con el arnés UBICADO pero sin el archivo del criterio —ni con su nombre actual ni con el anterior—, el portón no cae al
// nombre de carpeta callado: decide la carpeta igual (nunca rompe un Edit), y lo dice por la salida de error
// (sin esto, la salida de error saldría vacía).
test('harness: el arnés está pero no trae el criterio con ninguno de sus dos nombres — decide la carpeta y LO DICE', () => {
  const tcg = fs.mkdtempSync(path.join(os.tmpdir(), 'tcg-sin-criterio-'));
  fs.mkdirSync(path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(tcg, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\nexit 0\n');   // es un clon del arnés
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
  const enCarpeta = repoGit(path.join(base, 'agent-skills', 'x'));
  const suelto = repoGit(path.join(base, 'otro', 'x'));
  const correr = (file) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-h-'));
    const r = spawnSync('node', ['-e',
      `const io=require(${JSON.stringify(IO)});process.stdout.write(JSON.stringify(io.evaluate({filePath:process.argv[1],sessionId:'s-h',via:'Edit',stateDir:process.argv[2]}).verdict))`,
      file, path.join(home, 'st')], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_GUIDES_DIR: tcg, TCG: '' } });
    assert.equal(r.status, 0, r.stderr);
    return { verdict: JSON.parse(r.stdout), stderr: r.stderr || '' };
  };
  const a = correr(path.join(enCarpeta, 'src', 'a.js'));
  assert.equal(a.verdict.action, 'pass', 'decide la carpeta, como siempre');
  assert.match(a.stderr, /harness-repo\.js/, `dice qué archivo no encontró: «${a.stderr}»`);
  assert.match(a.stderr, /nombre de carpeta/, 'y que decide por el nombre de carpeta');
  assert.ok(a.stderr.includes(tcg), 'y en qué arnés lo buscó');
  const b = correr(path.join(suelto, 'src', 'a.js'));
  assert.equal(b.verdict.kind, 'no-lane');
  assert.match(b.stderr, /nombre de carpeta/);
  // el criterio está y no carga (un archivo a medio escribir): decide la carpeta y también lo dice
  fs.writeFileSync(path.join(tcg, 'scripts', 'lib', 'harness-repo.js'), 'module.exports = {{{\n');
  const c = correr(path.join(suelto, 'src', 'a.js'));
  assert.equal(c.verdict.kind, 'no-lane');
  assert.match(c.stderr, /no pude cargar el criterio del arnés.*nombre de carpeta/);
  // con el criterio a mano no dice nada de esto
  const ok = spawnSync('node', ['-e', `const io=require(${JSON.stringify(IO)});io.evaluate({filePath:process.argv[1],sessionId:'s-h',via:'Edit',stateDir:process.argv[2]})`,
    path.join(suelto, 'src', 'a.js'), path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'home-h-')), 'st')],
  { encoding: 'utf8', env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'home-h-')), TYCON_GUIDES_DIR: tcgDeMentira('harness-repo.js'), TCG: '' } });
  assert.doesNotMatch(ok.stderr || '', /nombre de carpeta/, 'con el criterio a mano no avisa');
});

// El criterio está y carga, pero no trae `esRutaDelArnes`, o la trae y revienta. En los dos casos el portón decide
// la carpeta igual (nunca rompe un Edit) y lo dice (sin esto, la salida de error saldría vacía).
test('harness: el criterio carga pero no sirve (sin la función, o la función revienta) — decide la carpeta y LO DICE', () => {
  for (const [caso, cuerpo, aviso] of [
    ['sin la función', 'module.exports={otraCosa:()=>true};\n', /no trae esRutaDelArnes.*nombre de carpeta/],
    ['la función revienta', 'module.exports={esRutaDelArnes:()=>{throw new Error("roto")}};\n', /criterio del arnés falló.*nombre de carpeta/],
  ]) {
    const tcg = fs.mkdtempSync(path.join(os.tmpdir(), 'tcg-criterio-raro-'));
    fs.mkdirSync(path.join(tcg, 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tcg, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\nexit 0\n');
    fs.writeFileSync(path.join(tcg, 'scripts', 'lib', 'harness-repo.js'), cuerpo);
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
    const suelto = repoGit(path.join(base, 'otro', 'x'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-h-'));
    const r = spawnSync('node', ['-e',
      `const io=require(${JSON.stringify(IO)});const v=(f)=>io.evaluate({filePath:f,sessionId:'s-h',via:'Edit',stateDir:process.argv[2]}).verdict;v(process.argv[1]);process.stdout.write(JSON.stringify(v(process.argv[1])))`,
      path.join(suelto, 'src', 'a.js'), path.join(home, 'st')], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_GUIDES_DIR: tcg, TCG: '' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).kind, 'no-lane', `${caso}: decide la carpeta, como siempre`);
    assert.match(r.stderr || '', aviso, `${caso}: lo dice — «${r.stderr}»`);
    assert.equal((r.stderr.match(/nombre de carpeta/g) || []).length, 1, `${caso}: una vez por proceso, no en cada edición — «${r.stderr}»`);
  }
});

test('harness: sin la lib del arnés (máquina atrasada) decide la carpeta, como siempre — nunca rompe un Edit', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
  const enCarpeta = repoGit(path.join(base, 'agent-skills', 'x'));
  const suelto = repoGit(path.join(base, 'otro', 'x'));
  assert.equal(porton('/no/existe', path.join(enCarpeta, 'src', 'a.js')).action, 'pass');
  assert.equal(porton('/no/existe', path.join(suelto, 'src', 'a.js')).kind, 'no-lane');
});

// 🔴 Falla con: el tope reevaluado con `isHarness: false`, que deja pasar a un clon del arnés sin `.tycon/`.
test('Evaluate_ClonDelArnesSinTycon_FrenaAlPasarElTope @story-8.181 @ac-7', () => {
  const tcg = tcgDeMentira();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
  const clon = repoGit(path.join(fs.realpathSync(base), 'ES-ARNES'));
  fs.rmSync(path.join(clon, '.tycon'), { recursive: true });
  const hecho = path.join(clon, 'src', 'hecho.js');
  fs.writeFileSync(hecho, 'x\n');
  const v = enHijo(tcg, `const fs=require('fs'),path=require('path');const io=require(${JSON.stringify(IO)});const [f,hecho,st]=process.argv.slice(1);
    const ahora=new Date().toISOString();const p=io.adhocPath(st,'s-h');fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,JSON.stringify({reason:'arreglo en el arnés',maxFiles:1,files:[hecho],declaredAt:ahora,lastTouch:ahora,firmadaEn:ahora}));
    fs.appendFileSync(path.join(st,'gates.log'),JSON.stringify({name:'adhoc-lane-signed',status:'ok',destino:'s-h',ts:ahora})+'\\n');
    process.stdout.write(JSON.stringify(io.evaluate({filePath:f,sessionId:'s-h',via:'Edit',stateDir:st}).verdict))`, [path.join(clon, 'src', 'nuevo.js'), hecho]);
  assert.deepStrictEqual([v.action, v.kind], ['block', 'adhoc-cap'], JSON.stringify(v));
});

test('harness: con el criterio REAL del arnés — clon por su remoto, producto bajo carpeta con nombre del arnés', (t) => {
  const tcg = tcgDeVerdad();
  if (!tcg) return t.skip('NO MEDIDO: no encontré scripts/lib/harness-repo.js (TYCON_GUIDES_DIR · TCG · cwd · ~/.tycon/harness)');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'porton-'));
  const clon = repoGit(path.join(base, 'scratchpad', 'as'), 'https://otro@org-del-equipo.visualstudio.com/AgentSkills/_git/AgentSkills');
  const producto = repoGit(path.join(base, 'tycon-claude-guides', 'MiProducto'), 'https://org-del-equipo@dev.azure.com/org-del-equipo/UnProducto/_git/Backend');
  assert.equal(porton(tcg, path.join(clon, 'skills', 'x', 'a.js'), IDENTIDADES_ARNES).action, 'pass');
  assert.equal(porton(tcg, path.join(producto, 'src', 'a.js'), IDENTIDADES_ARNES).kind, 'no-lane');
  // gemelo con el nombre público
  twin(() => {
    const producto2 = repoGit(path.join(base, PUBLIC_NAME, 'MiProducto'), 'https://org-del-equipo@dev.azure.com/org-del-equipo/UnProducto/_git/Backend');
    assert.equal(porton(tcg, path.join(producto2, 'src', 'a.js'), IDENTIDADES_ARNES).kind, 'no-lane');
  });
});

// ── La maqueta de la pantalla en «Aprobar el plan», approve-mockup, set y el paso 8 ─────────────────────
// La story va en <repo>/specs/stories/ (la carpeta qa queda en <repo>/specs/qa, propia de cada prueba). Ejemplos inventados.
const MOCKUP_JS = path.join(SCRIPTS, 'mockup.js');
const MODELO_730 = (boton = 'Pagar seleccionadas') => JSON.stringify({ title: 'La lista de facturas', screens: [{ name: 'Lista de facturas',
  state: 'con facturas', elements: [{ kind: 'heading', text: 'Facturas pendientes' }, { kind: 'button', text: boton }] }] });
// Un repo git en su carpeta padre propia: la matriz de la story mira los repos vecinos, y suelto en la carpeta temporal
// del sistema recorre todo lo que hay ahí (cada `render` tardaba minutos).
function mundo730() {
  const repo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mundo730-')), 'repo');
  fs.mkdirSync(repo);
  spawnSync('git', ['init', '-q', repo], { stdio: 'ignore' });
  return repo;
}
function story730(repo, archivos, { extra = [], title = 'La lista de facturas' } = {}) {
  const p = path.join(repo, 'specs', 'stories', 'story-1.1-x.md');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, ['---', 'story: "1.1"', `title: "${title}"`, 'status: in-progress', ...extra, 'files_to_modify:',
    ...archivos.map((a) => `  - ${a}`), '---', '# S', '', '## Acceptance Criteria', '',
    '1. **Given** un cliente con facturas **When** abre la lista **Then** ve cuántas le faltan pagar.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `ListaDeFacturas_MuestraPendientes` | 1 | e2e | x | y |', ''].join('\n'));
  return p;
}
const PANTALLA_NORMAL = (repo) => story730(repo, ['src/components/Facturas.tsx'], { extra: ['signed_for_sprint: 3'] });
// la maqueta y, salvo `mirada: false`, su revisión con navegador limpia (la que deja `mockup.js shots`; acá sin abrir
// un navegador: lo que se prueba es la aprobación, y el navegador se prueba en mockup.test.js)
function maqueta730(storyPath, boton, { mirada = true } = {}) {
  const r = spawnSync('node', [MOCKUP_JS, 'render', '--data', '-', '--story', storyPath], { encoding: 'utf8', input: MODELO_730(boton) });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  if (mirada) miradaLimpia(out.out);
  return out;
}
function miradaLimpia(mockupPath) {
  const SH = require(path.join(SCRIPTS, 'lib', 'mockup-shots.js'));
  const { report, shots } = SH.shotsPaths(mockupPath);
  SH.escribirInforme({ report, file: path.basename(mockupPath), sha256: require(MOCKUP_JS).mockupHash(fs.readFileSync(mockupPath, 'utf8')), shots, findings: [] });
}
function marker730(home, sid, storyPath, repo, { done = [0, 1, 2], pending } = {}) {
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const r = markerCli(home, sid, ['set', JSON.stringify({ storyId: '1.1', storyPath, repoPath: repo, stepsCompleted: done,
    stepsPending: pending || all.filter((n) => !done.includes(n)) })]);
  assert.equal(r.status, 0, r.stderr);
}
const markerFile730 = (home, sid) => path.join(home, '.claude', '.tycon-pipeline', 'active', `${sid}.json`);
// las banderas de las partes del Arranque las pone el arnés (no set-flag): la prueba las escribe en el marcador
const partesHechas730 = (home, sid) => fs.writeFileSync(markerFile730(home, sid),
  JSON.stringify({ ...JSON.parse(fs.readFileSync(markerFile730(home, sid), 'utf8')), workSignalStarted: true, adoMarkedActive: true }));
const leerMarker730 = (home, sid) => JSON.parse(fs.readFileSync(markerFile730(home, sid), 'utf8'));
const gates730 = (home) => { try { return fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const aprobacion730 = (repo) => path.join(repo, 'specs', 'qa', '1.1-mockup-approval.json');

test('7.30-T11 CompleteStep3_ConPantalla_SinMaqueta_Bloquea @story-7.30 @ac-9', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = PANTALLA_NORMAL(repo);
  marker730(home, 's11', s, repo);
  let r = markerCli(home, 's11', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes(path.join('specs', 'qa', '1.1-mockup.html')), r.stderr);
  assert.match(r.stderr, /mockup\.js render/);
  const m = leerMarker730(home, 's11');
  assert.equal(m.planApproval, undefined);
  assert.ok(m.stepsPending.includes(3));
  // la story borrada del disco: no pude saber si tiene pantalla (nunca «sin pantalla»)
  fs.unlinkSync(s);
  r = markerCli(home, 's11', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no pude saber si tiene pantalla/);
  // el marcador sin storyPath
  markerCli(home, 's11b', ['set', JSON.stringify({ storyId: '1.1', repoPath: repo, stepsCompleted: [0, 1, 2], stepsPending: [3, 4, 5, 6, 7, 8] })]);
  r = markerCli(home, 's11b', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /el marcador no tiene la ruta de la story: `marker\.js set` con `storyPath`/);
});

// CompleteStep3_MaquetaSinMirar_Bloquea
// 🔴 Falla con: la maqueta se pide aprobar sin que nadie la haya mirado con un navegador, o mirada con hallazgos.
test('CompleteStep3_MaquetaSinMirar_Bloquea: sin revisión con navegador, o con hallazgos, no se pide aprobarla; limpia, pide las capturas', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = PANTALLA_NORMAL(repo);
  const mq = maqueta730(s, undefined, { mirada: false });
  marker730(home, 'sm', s, repo);
  const cita = ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'va'];
  let r = markerCli(home, 'sm', cita);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /la maqueta no se pide aprobar sin mirarla: nadie la miró con un navegador/);
  assert.match(r.stderr, /mockup\.js shots .*1\.1-mockup\.html/);
  const SH = require(path.join(SCRIPTS, 'lib', 'mockup-shots.js'));
  const { report, shots } = SH.shotsPaths(mq.out);
  SH.escribirInforme({ report, file: path.basename(mq.out), sha256: mq.sha256, shots, findings: [{ width: 390, kind: 'se pisan', what: '«Pagar» y «Nuevo» se dibujan uno encima del otro' }] });
  r = markerCli(home, 'sm', cita);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no se lee bien en el navegador/);
  assert.match(r.stderr, /a 390 px, se pisan/);
  miradaLimpia(mq.out);
  // limpia y sin la cita: pide mandar las dos capturas a la conversación
  r = markerCli(home, 'sm', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /las dos capturas a la conversación/);
  assert.ok(r.stderr.includes(shots[1440]) && r.stderr.includes(shots[390]), r.stderr);
  r = markerCli(home, 'sm', cita);
  assert.equal(r.status, 0, r.stderr);
});

test('7.30-T12 CompleteStep3_ConPantalla_PideAprobarLaMaqueta @story-7.30 @ac-10', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = PANTALLA_NORMAL(repo);
  const mq = maqueta730(s);
  marker730(home, 's12', s, repo);
  let r = markerCli(home, 's12', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /story con pantalla: mostrale la maqueta \(.*1\.1-mockup\.html\) y pasá su aprobación con --mockup-approved/);
  const cita = 'la maqueta va, aprobada por el dueño en el chat';
  r = markerCli(home, 's12', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', cita]);
  assert.equal(r.status, 0, r.stderr);
  const m = leerMarker730(home, 's12');
  assert.equal(m.planApproval.mode, 'user');
  assert.equal(m.mockupApproval.sha256, mq.sha256);
  assert.equal(m.mockupApproval.mode, 'user');
  assert.equal(m.mockupApproval.text, cita);
  assert.equal(m.mockupApproval.file, mq.out);
  assert.equal(m.mockupDecision.screen, true);
  const ap = JSON.parse(fs.readFileSync(aprobacion730(repo), 'utf8'));
  assert.deepEqual(Object.keys(ap).sort(), ['approvedAt', 'file', 'schema', 'sha256', 'story']);
  assert.equal(ap.file, '1.1-mockup.html'); assert.equal(ap.sha256, mq.sha256); assert.equal(ap.story, '1.1');
  assert.ok(!fs.readFileSync(aprobacion730(repo), 'utf8').includes(cita));
  const linea = gates730(home).find((l) => l.name === 'mockup-approval' && l.status === 'ok');
  assert.ok(linea);
  assert.equal(linea.sha256, mq.sha256.slice(0, 12));
  assert.ok(!JSON.stringify(linea).includes(cita));
});

test('7.30-T13 CompleteStep3_RiesgoBajoConPantalla_IgualPideLaMaqueta @story-7.30 @ac-11', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = story730(repo, ['src/components/Facturas.tsx', 'src/components/Detalle.tsx']);
  maqueta730(s);
  marker730(home, 's13', s, repo);
  // con riesgo bajo el plan ya no se aprueba solo; con su aprobación, la maqueta se pide igual
  let r = markerCli(home, 's13', ['complete-step', '3', '--auto-approved', 'LOW: 2 archivos']);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /--auto-approved no aprueba/);
  const runDir = require(path.join(__dirname, '..', 'pipeline.js')).resolveRunDir(repo, '1.1', true, s);
  const planAuto = '1. La pantalla de facturas con su detalle.\n';
  fs.writeFileSync(path.join(runDir, 'step-02-bmad-plan.md'), planAuto);
  fs.mkdirSync(path.join(home, '.claude', 'projects', '-repo'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'projects', '-repo', 's13.jsonl'),
    `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `El plan:\n${planAuto}` }] } })}\n`);
  r = markerCli(home, 's13', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /mostrale la maqueta/);
  r = markerCli(home, 's13', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'la vio el dueño']);
  assert.equal(r.status, 0, r.stderr);
  const m = leerMarker730(home, 's13');
  assert.equal(m.planApproval.mode, 'user');
  assert.equal(m.mockupApproval.mode, 'user');
});

test('7.30-T14 CompleteStep3_MaquetaConRed_Bloquea @story-7.30 @ac-12', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = PANTALLA_NORMAL(repo);
  const mq = maqueta730(s);
  fs.writeFileSync(mq.out, fs.readFileSync(mq.out, 'utf8').replace('</head>', '<link href="https://x/y.css"></head>'));
  marker730(home, 's14', s, repo);
  let r = markerCli(home, 's14', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'va']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /<link/);
  fs.writeFileSync(mq.out, '<html><body><p>Facturas pendientes</p></body></html>');
  r = markerCli(home, 's14', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'va']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /generator/);
  const m = leerMarker730(home, 's14');
  assert.equal(m.mockupApproval, undefined);
  assert.equal(m.planApproval, undefined);
  assert.ok(!fs.existsSync(aprobacion730(repo)));
});

test('7.30-T15 CompleteStep3_SinPantalla_ComoHoy @story-7.30 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = story730(repo, ['src/Servicio.cs'], { extra: ['signed_for_sprint: 3'] });
  marker730(home, 's15', s, repo);
  let r = markerCli(home, 's15', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 0, r.stderr);
  let m = leerMarker730(home, 's15');
  assert.equal(m.mockupApproval, undefined);
  assert.equal(m.mockupDecision.screen, false);
  assert.ok(!fs.existsSync(path.join(repo, 'specs', 'qa')));
  marker730(home, 's15b', s, repo);
  r = markerCli(home, 's15b', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'va']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /la story no tiene pantalla: no hay maqueta que aprobar/);
  m = leerMarker730(home, 's15b');
  assert.equal(m.mockupApproval, undefined);
  assert.equal(m.mockupDecision.screen, false);
  // la palabra del frente sólo en la prosa: la línea sale una vez
  const repo2 = mundo730();
  const s2 = story730(repo2, ['src/Servicio.cs'], { extra: ['signed_for_sprint: 3'], title: 'El servicio que usa el frontend' });
  marker730(home, 's15c', s2, repo2);
  r = markerCli(home, 's15c', ['complete-step', '3', '--approved', 'dale']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal((r.stderr.match(/se trata como SIN pantalla/g) || []).length, 1, r.stderr);
  assert.equal(leerMarker730(home, 's15c').mockupDecision.screen, false);
});

test('7.30-T16 ApproveMockup_ReapruebaConOtraHuella @story-7.30 @ac-14', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = PANTALLA_NORMAL(repo);
  const mq = maqueta730(s);
  marker730(home, 's16', s, repo);
  let r = markerCli(home, 's16', ['approve-mockup', '--approved', 'va']);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /la maqueta se aprueba con el plan: complete-step 3/);
  r = markerCli(home, 's16', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'va']);
  assert.equal(r.status, 0, r.stderr);
  const mq2 = maqueta730(s, 'Pagar las seleccionadas');
  assert.notEqual(mq2.sha256, mq.sha256);
  r = markerCli(home, 's16', ['approve-mockup']);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(leerMarker730(home, 's16').mockupApproval.sha256, mq.sha256);
  r = markerCli(home, 's16', ['approve-mockup', '--approved', 'la nueva va, aprobada por el dueño']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(leerMarker730(home, 's16').mockupApproval.sha256, mq2.sha256);
  assert.equal(JSON.parse(fs.readFileSync(aprobacion730(repo), 'utf8')).sha256, mq2.sha256);
  const re = gates730(home).filter((l) => l.name === 'mockup-approval' && l.reapproval === true);
  assert.equal(re.length, 1);
  assert.equal(re[0].previous, mq.sha256.slice(0, 12));
  // la maqueta que no pasa check: no se escribe nada
  fs.writeFileSync(mq2.out, fs.readFileSync(mq2.out, 'utf8').replace('</head>', '<link href="https://x/y.css"></head>'));
  r = markerCli(home, 's16', ['approve-mockup', '--approved', 'va']);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(leerMarker730(home, 's16').mockupApproval.sha256, mq2.sha256);
  // una story sin pantalla
  const repo2 = mundo730();
  const s2 = story730(repo2, ['src/Servicio.cs'], { extra: ['signed_for_sprint: 3'] });
  marker730(home, 's16b', s2, repo2, { done: [0, 1, 2, 3] });
  r = markerCli(home, 's16b', ['approve-mockup', '--approved', 'va']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /la story no tiene pantalla/);
  assert.equal(leerMarker730(home, 's16b').mockupApproval, undefined);
});

test('7.30-T17 MarkerSet_NoHeredaNiAceptaLaMaqueta @story-7.30 @ac-15', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = PANTALLA_NORMAL(repo);
  const mq = maqueta730(s);
  marker730(home, 's17', s, repo);
  assert.equal(markerCli(home, 's17', ['complete-step', '3', '--approved', 'dale', '--mockup-approved', 'va']).status, 0);
  // la misma story con una aprobación falsa en el payload: se descarta y lo dice
  let r = markerCli(home, 's17', ['set', JSON.stringify({ storyId: '1.1', mockupApproval: { sha256: 'f'.repeat(64) }, mockupDecision: { screen: false } })]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /mockupApproval/);
  assert.match(r.stderr, /mockupDecision/);
  let m = leerMarker730(home, 's17');
  assert.equal(m.mockupApproval.sha256, mq.sha256);
  assert.equal(m.mockupDecision.screen, true);
  // otra story: no se heredan
  r = markerCli(home, 's17', ['set', JSON.stringify({ storyId: '2.2', storyPath: s, repoPath: repo, stepsPending: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), '--replace']);
  assert.equal(r.status, 0, r.stderr);
  m = leerMarker730(home, 's17');
  assert.equal(m.mockupApproval, undefined);
  assert.equal(m.mockupDecision, undefined);
});

test('7.30-T27 CompleteStep8_PantallaNuevaDespuesDelPlan_PideLaMaqueta @story-7.30 @ac-30', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const s = story730(repo, ['src/Servicio.cs'], { extra: ['signed_for_sprint: 3'] });
  marker730(home, 's27', s, repo);
  assert.equal(markerCli(home, 's27', ['complete-step', '3', '--approved', 'dale']).status, 0);
  // la story gana una pantalla después de aprobar el plan
  story730(repo, ['src/Servicio.cs', 'src/components/Facturas.tsx'], { extra: ['signed_for_sprint: 3'] });
  const m0 = leerMarker730(home, 's27');
  m0.stepsCompleted = [0, 1, 2, 3, 4, 5, 6, 7]; m0.stepsPending = [8];
  fs.writeFileSync(markerFile730(home, 's27'), JSON.stringify(m0));
  for (const extra of [{}, { DOD_BYPASS: '1' }]) {
    const r = markerCli(home, 's27', ['complete-step', '8'], extra);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /la story ganó una pantalla después de aprobar el plan/);
    assert.match(r.stderr, /approve-mockup --approved/);
  }
  maqueta730(s);
  let r = markerCli(home, 's27', ['approve-mockup', '--approved', 'va, aprobada por el dueño']);
  assert.equal(r.status, 0, r.stderr);
  const m = leerMarker730(home, 's27');
  assert.equal(m.mockupDecision.screen, true);
  assert.ok(m.mockupApproval);
  assert.ok(gates730(home).some((l) => l.name === 'mockup-approval' && l.reapproval === false));
  r = markerCli(home, 's27', ['complete-step', '8']);
  assert.doesNotMatch(r.stderr, /ganó una pantalla/);
  const { mockupStep8 } = require(MOCKUP_JS);
  assert.equal(mockupStep8(m, s).compare, true);
  // un marcador sin la decisión del paso 3 (anterior a la maqueta): no frena por la maqueta
  marker730(home, 's27b', s, repo, { done: [0, 1, 2, 3, 4, 5, 6, 7] });
  r = markerCli(home, 's27b', ['complete-step', '8']);
  assert.doesNotMatch(r.stderr, /ganó una pantalla/);
  // con la maqueta aprobada y la story que ya no está, frena y lo dice (también con DOD_BYPASS)
  const m2 = leerMarker730(home, 's27');
  m2.storyPath = path.join(repo, 'specs', 'stories', 'no-esta.md');
  fs.writeFileSync(markerFile730(home, 's27'), JSON.stringify(m2));
  r = markerCli(home, 's27', ['complete-step', '8'], { DOD_BYPASS: '1' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /la story tenía maqueta aprobada y no la encuentro/);
});

test('7.30-T28 PipelineNextRiskClassYPortonDePlan_NombranLaMaqueta @story-7.30 @ac-29', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = mundo730();
  const conPantalla = story730(repo, ['src/components/Facturas.tsx', 'src/components/Detalle.tsx']);
  const repo2 = mundo730();
  const sinPantalla = story730(repo2, ['src/Servicio.cs', 'src/Otro.cs']);
  const pipe = (sid, args) => spawnSync('node', [path.join(SCRIPTS, 'pipeline.js'), ...args], { encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0' } });
  for (const [sid, s, r0, conMaqueta] of [['s28a', conPantalla, repo, true], ['s28b', sinPantalla, repo2, false]]) {
    marker730(home, sid, s, r0);
    // los sub-pasos del arranque (reloj, pedido en ADO) no son lo que se prueba: sus banderas, escritas en el marcador
    partesHechas730(home, sid);
    const n = pipe(sid, ['next']);
    assert.equal(n.status, 0, n.stderr);
    assert.match(n.stdout, /complete-step approve-plan/);
    if (conMaqueta) assert.match(n.stdout, /--mockup-approved/); else assert.doesNotMatch(n.stdout, /--mockup-approved/);
    const rc = JSON.parse(pipe(sid, ['risk-class', '--story', s]).stdout);
    assert.equal(rc.risk, 'LOW');
    assert.ok(!('auto_approve_plan' in rc), 'ningún plan se aprueba solo (story 1.29)');
    if (conMaqueta) {
      assert.equal(rc.mockup_required, true);
      assert.match(rc.note, /la maqueta la aprueba quien aprueba el plan/);
    } else {
      assert.equal(rc.mockup_required, undefined);
      assert.doesNotMatch(rc.note, /maqueta/);
    }
    const msg = gate.blockMessage({ kind: 'plan' }, { filePath: path.join(r0, 'src', 'a.ts'), marker: { storyId: '1.1', storyPath: s } });
    if (conMaqueta) assert.match(msg, /--mockup-approved/); else assert.doesNotMatch(msg, /--mockup-approved/);
  }
  // la ruta relativa se resuelve contra repoPath (como marker.js); una story que no está da el mensaje sin maqueta
  const rel = path.relative(repo, conPantalla);
  assert.match(gate.blockMessage({ kind: 'plan' }, { filePath: path.join(repo, 'src', 'a.ts'), marker: { storyId: '1.1', storyPath: rel, repoPath: repo } }), /--mockup-approved/);
  const roto = gate.blockMessage({ kind: 'plan' }, { filePath: path.join(repo, 'src', 'a.ts'), marker: { storyId: '1.1', storyPath: path.join(repo, 'no-existe.md') } });
  assert.doesNotMatch(roto, /--mockup-approved/);
  assert.match(roto, /complete-step 3 --approved/);
  markerCli(home, 's28c', ['set', JSON.stringify({ storyId: '1.1', storyPath: rel, repoPath: repo, stepsCompleted: [0, 1, 2], stepsPending: [3, 4, 5, 6, 7, 8] })]);
  partesHechas730(home, 's28c');
  const n = pipe('s28c', ['next']);
  assert.match(n.stdout, /--mockup-approved/);
});

// ── el freno de edición invisible con un repo de git de verdad (8.93 C) ─────────────────────────────────────────────
// Lanzan git: viven acá y no en story-gate.test.js, que corre en cada arranque y en máquinas sin git.
function tmpStateGit() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-'));
  fs.mkdirSync(path.join(d, 'active'), { recursive: true });
  return d;
}
function corridaAbierta({ pendiente = [4, 5, 6, 7, 8] } = {}) {
  const stateDir = tmpStateGit();
  const repo = fs.realpathSync(mkRepo(false));
  fs.writeFileSync(path.join(stateDir, 'active', 's1.json'), JSON.stringify({
    storyId: '9.9', repoPath: repo, sessionId: 's1', stepsCompleted: [0, 1, 2, 3], stepsPending: pendiente,
  }));
  return { stateDir, repo };
}
function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}
const SIN_REGISTRO = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const INVISIBLE = /EDICIÓN INVISIBLE/;

test('T32 Freno_BorrarYDeshacer_ArchivoQueGitNoSigue', () => {
  // borrar un archivo que git no sigue (uno de prueba que la sesión creó) pasa y queda anotado
  const conGit = corridaAbierta();
  execFileSync('git', ['-C', conGit.repo, 'init', '-q']);
  fs.writeFileSync(path.join(conGit.repo, 'src', 'probe.js'), 'x\n');
  conEnv({ ...SIN_REGISTRO, TYCON_NO_RUN_CHANGE: undefined }, () => {
    assert.equal(bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: conGit.repo, tool_input: { command: 'rm src/probe.js' } }, { stateDir: conGit.stateDir, installedRoots: [] }), null);
  });
  const anotadas = fs.readFileSync(path.join(conGit.stateDir, 'console-writes', 's1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(anotadas.some((l) => l.path === path.join(conGit.repo, 'src', 'probe.js') && l.kind === 'delete'), 'queda anotado');
});

// las formas que el pase adversarial encontró escapándose (o frenando de más), con un repo de git de verdad
function corridaConGit() {
  const c = corridaAbierta();
  const g = (...a) => execFileSync('git', ['-C', c.repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@noreply', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@noreply', GIT_AUTHOR_DATE: '2026-10-22T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-22T10:00:00Z' } });
  fs.rmSync(path.join(c.repo, '.git'), { recursive: true, force: true });
  g('init', '-q');
  fs.mkdirSync(path.join(c.repo, 'src', 'b'), { recursive: true });
  fs.mkdirSync(path.join(c.repo, 'node_modules', 'x'), { recursive: true });
  for (const f of ['src/a.ts', 'src/b/c.ts', 'src/a b.ts', 'package.json']) fs.writeFileSync(path.join(c.repo, f), 'x\n');
  g('add', 'src', 'package.json');
  g('commit', '-q', '-m', 'base');
  return c;
}

test('T32 Freno_BorrarYDeshacer_FormasQueSeEscapaban', () => {
  const { stateDir, repo } = corridaConGit();
  const ev = (command, cwd = repo) => ({ tool_name: 'Bash', session_id: 's1', cwd, tool_input: { command } });
  conEnv({ ...SIN_REGISTRO, TYCON_NO_RUN_CHANGE: undefined }, () => {
    for (const [cmd, cwd] of [
      [`git -C ${repo} rm src/a.ts`, os.tmpdir()],
      [`git -C ${repo} checkout -- src/a.ts`, os.tmpdir()],
      [`git -C ${repo} restore src/a.ts`, repo],
      ['/bin/rm src/a.ts'], ['\\rm src/a.ts'], ['command rm src/a.ts'], ['env X=1 rm src/a.ts'], ['timeout 5 rm src/a.ts'],
      ['(rm src/a.ts)'], ['sudo -n rm src/a.ts'],
      ['git checkout HEAD src/a.ts'], ['git checkout src/a.ts'],
      ['rm -r src/b'], ['git rm -r src'], ['git restore .'], ['git checkout -- .'],
      ['rm "src/a b.ts"'],
    ]) {
      const b = bash.handle(ev(cmd, cwd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
    // borrar código y node_modules juntos frena, y como el comando no corre, no anota nada
    const antes = fs.existsSync(path.join(stateDir, 'console-writes', 's1.jsonl'));
    assert.ok(bash.handle(ev('rm -rf node_modules src/a.ts'), { stateDir, installedRoots: [] }));
    assert.equal(fs.existsSync(path.join(stateDir, 'console-writes', 's1.jsonl')), antes, 'un comando frenado no anota borrados');
    // node_modules (git no sigue nada adentro) y cambiar de rama pasan
    assert.equal(bash.handle(ev('rm -rf node_modules'), { stateDir, installedRoots: [] }), null);
    assert.equal(bash.handle(ev('git checkout -b feat/x'), { stateDir, installedRoots: [] }), null);
    assert.equal(bash.handle(ev('git checkout main'), { stateDir, installedRoots: [] }), null);
    assert.equal(bash.handle(ev('git commit -m "rm src/a.ts; git restore ."'), { stateDir, installedRoots: [] }), null, 'texto entre comillas no es un comando');
    assert.ok(bash.handle(ev('git restore --staged --worktree src/a.ts'), { stateDir, installedRoots: [] }), 'con --worktree el archivo cambia');
    assert.equal(bash.handle(ev('git checkout --orphan nueva'), { stateDir, installedRoots: [] }), null);
  });
  // sin poder preguntarle a git, una carpeta frena del lado seguro; node_modules igual pasa
  const sinGit = corridaAbierta();
  fs.mkdirSync(path.join(sinGit.repo, 'src', 'b'), { recursive: true });
  conEnv(SIN_REGISTRO, () => {
    const e = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: sinGit.repo, tool_input: { command } });
    assert.match((bash.handle(e('rm -r src/b'), { stateDir: sinGit.stateDir, installedRoots: [] }) || {}).block || '', /no pude preguntarle a git/);
    assert.equal(bash.handle(e('rm -rf node_modules dist'), { stateDir: sinGit.stateDir, installedRoots: [] }), null);
  });
  // ninguna forma del comando traba el freno (cada parte del lector tiene una sola lectura posible)
  for (const cmd of [`node ${'--a '.repeat(40)}x`, `node -e "${'\\'.repeat(20000)}`, `python3 -c '${"'".repeat(5000)}`]) {
    const t0 = Date.now();
    bash.destinosArmados(cmd);
    assert.ok(Date.now() - t0 < 500, `tardó de más: ${cmd.slice(0, 30)}`);
  }
});

test('T32b Freno_GitRm_LoQueLaStoryNombra_PasaYQuedaAnotado', () => {
  // la story declara sus archivos con la ruta desde otra raíz (`app/src/a.ts`), como una story de un repo de specs
  const { stateDir, repo } = corridaConGit();
  const story = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'specs-')), 'story-9.9.md');
  fs.writeFileSync(story, '---\nstory: "9.9"\nfiles_to_modify:\n  - "app/src/x.ts"\n  # se borran\n  - "app/src/a.ts"  # sin uso\n---\n# 9.9\n');
  const mPath = path.join(stateDir, 'active', 's1.json');
  fs.writeFileSync(mPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(mPath, 'utf8')), storyPath: story, filesTouched: [] }));
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const anotadas = () => {
    const f = path.join(stateDir, 'console-writes', 's1.jsonl');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  };
  conEnv({ ...SIN_REGISTRO, TYCON_NO_RUN_CHANGE: undefined }, () => {
    // lo que la story no nombra, una carpeta, un `rm` a secas o una mezcla siguen frenando, sin anotar nada
    for (const cmd of ['git rm src/b/c.ts', 'git rm -r src', 'rm src/a.ts', 'git rm src/a.ts src/b/c.ts', 'git rm src/*.ts']) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
    assert.equal(anotadas().length, 0, 'un comando frenado no anota');
    assert.equal(bash.handle(ev('git rm -q src/a.ts'), { stateDir, installedRoots: [] }), null, 'la story lo nombra');
  });
  const abs = path.join(repo, 'src', 'a.ts');
  assert.ok(anotadas().some((l) => l.path === abs && l.kind === 'delete'), 'queda en el registro de la terminal');
  const m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
  assert.deepEqual(m.filesTouched, [abs], 'queda en los archivos tocados de la corrida');
  assert.ok((m.fileEvents || []).some((e) => e.path === abs), 'con su evento, para la vuelta siguiente de revisores');
  const log = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(log.some((l) => l.name === 'ledger-visible' && l.status === 'story-delete' && l.paths.includes(abs)), 'y la constancia en gates.log');
});

test('T31 Freno_InterpreteConDestinoArmado_FormasQueSeEscapaban', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [
      // el script por la entrada estándar, o con opciones antes de -e
      `python3 - <<'PY'\nimport sys\nd = sys.argv[0]\nopen(d + '/a.py', 'w').write('x')\nPY`,
      `node <<'JS'\nconst fs = require('fs'); const p = process.cwd(); fs.writeFileSync(p, 'x')\nJS`,
      `node --no-warnings -e "const fs=require('fs'); fs.writeFileSync(p,'x')"`,
      // un destino armado por una llamada anidada
      `python3 -c "import os; open(os.path.join(d,'x.ts'),'w').write('x')"`,
      `python3 -c "from pathlib import Path; Path(d).write_text('x')"`,
      // un literal con algo concatenado después no es un literal
      `node -e "const n='a.ts'; const p='src/'+n; require('fs').writeFileSync(p,'x')"`,
      // con el -- de node, process.argv[1] es la palabra que sigue
      `node -e "require('fs').writeFileSync(process.argv[1],'x')" -- src/a.ts`,
    ]) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
    for (const cmd of [
      // lo que otro comando sólo menciona no es un script
      `git commit -m "node -e: writeFileSync(p) ahora frena"`,
      `cat > notas.md <<'EOF'\nnode -e "fs.writeFileSync(p, x)"\nEOF`,
      // python sin modo es lectura
      `python3 -c "import sys; print(open(sys.argv[1]).read())" src/a.ts`,
      // rutas que salen sólo de literales (medido: los más comunes de la segunda medición)
      `python3 - <<'E'\nfor p in ['specs/a.yaml', 'specs/b.md']:\n    s = open(p).read()\n    open(p, 'w').write(s)\nE`,
      `python3 - <<'E'\nimport os\np = os.path.expanduser('~/.tycon/x.json')\nopen(p, 'w').write('{}')\nE`,
      `node -e "const path=require('path'); const p = path.join('specs', 'a.md'); require('fs').writeFileSync(p, 'x')"`,
      `node - <<'E'\nconst fs = require('fs');\nfunction edit(p, pares) { let t = fs.readFileSync(p, 'utf8'); fs.writeFileSync(p, t); }\nedit('specs/a.md', []);\nedit("guides/b.md", []);\nE`,
    ]) assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [] }), null, cmd);
    for (const cmd of [
      `python3 - <<'E'\nfor p in ['notas.md', 'src/a.ts']:\n    open(p, 'w').write('x')\nE`,
      `python3 - <<'E'\ndef rep(p, pares):\n    open(p, 'w').write('x')\nrep('notas.md', [])\nrep(otro, [])\nE`,
    ]) assert.ok(INVISIBLE.test((bash.handle(ev(cmd), { stateDir, installedRoots: [] }) || {}).block || ''), `una lista con código frena: ${cmd}`);
  });
});

// ── la pregunta al abrir: ¿cambia de dónde salen los datos o quién los ve? ──────────────────────────────────────────
const SIN_CAMBIO = 'no cambia de dónde salen los datos ni quién los ve';
const pedidoConDatos = (datos, extra = {}) => JSON.stringify({ reason: 'el botón del comprobante', ...(datos === undefined ? {} : { datos }), ...extra });

// 🔴 Falla con: la respuesta que no llega al resumen que firma la persona, o que no queda anotada.
test('T1 AdhocSet_DatosSinCambio_EnElCuadroYAnotado @story-8.196 @ac-1 @ac-5', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const r = markerCli(home, 'ses-d1', ['adhoc', 'set', pedidoConDatos('sin-cambio')]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(declaracion(home, 'ses-d1').datos, 'sin-cambio');
  const set = adhocLog(home).filter((e) => e.kind === 'ADHOC_SET');
  assert.equal(set.length, 1);
  assert.equal(set[0].datos, 'sin-cambio', 'el campo va dentro del evento ADHOC_SET');
  assert.ok(resumenesFirmados(home).some((x) => x.includes(SIN_CAMBIO)), 'el resumen que firma la persona lo dice');
  // el cuadro de la firma (el que muestra la persona) también, y otro `datos` da otro cuadro
  const fuentes = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'signature-sources.js'));
  const partes = (p) => fuentes.partesDe({ firma: 'adhoc-lane', palabras: ['marker.js', 'adhoc', 'set', p] });
  assert.ok(partes(pedidoConDatos('sin-cambio')).queHace.join(' ').includes(SIN_CAMBIO));
  assert.notStrictEqual(partes(pedidoConDatos('sin-cambio')).fuente, partes(pedidoConDatos('cambian')).fuente);
});

test('T2 AdhocSet_DatosCambian_NoAbreYMandaAHistoria @story-8.196 @ac-2', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const r = markerCli(home, 'ses-d2', ['adhoc', 'set', pedidoConDatos('cambian')]);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /esto va por historia, aunque sea corta/);
  assert.match(r.stderr, /tycon-create-story/);
  assert.equal(declaracion(home, 'ses-d2'), null);
});

test('T3 AdhocSet_SinDatosOValorRaro_NoAbreYDiceLosValores @story-8.196 @ac-3', () => {
  for (const p of [pedidoConDatos(undefined), pedidoConDatos('quizas')]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    const r = markerCli(home, 'ses-d3', ['adhoc', 'set', p]);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /"datos"/);
    assert.match(r.stderr, /sin-cambio/);
    assert.match(r.stderr, /cambian/);
    assert.equal(declaracion(home, 'ses-d3'), null);
  }
});

test('T4 AdhocSet_FormaSinJson_AceptaDatos @story-8.196 @ac-3', () => {
  const screen = require(path.join(SCRIPTS, 'lib', 'adhoc-screen.js'));
  assert.deepStrictEqual(screen.pedidoPorBanderas(['--reason', 'el botón del comprobante', '--data', 'sin-cambio', '--terminal']).payload,
    { reason: 'el botón del comprobante', datos: 'sin-cambio' });
  assert.match(screen.pedidoPorBanderas(['--reason', 'x', '--data', '--terminal']).problema, /--data necesita un valor/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const r = markerEnTerminal(home, ['adhoc', 'set', '--reason', 'el botón del comprobante', '--data', 'sin-cambio', '--terminal', '--for-session', 'ses-d4'], 'firmo');
  if (!r) return console.log('⏭ la forma de la terminal: NO MEDIDA — sin Python o en Windows');
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(declaracion(home, 'ses-d4').datos, 'sin-cambio');
});

test('T5 CarrilViejoSinDatos_SigueAndando @story-8.196 @ac-4', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  // un carril de antes, sin `datos`: un `set` que sólo sube el cupo no lo pide
  fs.mkdirSync(path.join(estadoDe(home), 'adhoc'), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), 'ses-d5'), JSON.stringify({ reason: 'un arreglo de antes', maxFiles: 3, files: [] }));
  let r = markerCli(home, 'ses-d5', ['adhoc', 'set', JSON.stringify({ reason: 'un arreglo de antes', maxFiles: 5 })]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(declaracion(home, 'ses-d5').datos, undefined);
  // uno con `sin-cambio`, al que se le cambia el motivo: lo conserva
  r = markerCli(home, 'ses-d6', ['adhoc', 'set', pedidoConDatos('sin-cambio')]);
  assert.equal(r.status, 0, r.stderr);
  r = markerCli(home, 'ses-d6', ['adhoc', 'set', JSON.stringify({ reason: 'el botón del comprobante, y su texto' })]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(declaracion(home, 'ses-d6').datos, 'sin-cambio');
  assert.ok(resumenesFirmados(home).some((x) => x.includes('el botón del comprobante, y su texto') && x.includes(SIN_CAMBIO)), 'el cuadro lo sigue diciendo');
});

test('T22 AdhocSet_CambianSobreCarrilAbierto_NoCambiaYMandaACerrar @story-8.196 @ac-4', () => {
  for (const files of [['/r/src/a.ts', '/r/src/b.ts'], []]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
    fs.mkdirSync(path.join(estadoDe(home), 'adhoc'), { recursive: true });
    const antes = { reason: 'el botón del comprobante', maxFiles: 8, files, datos: 'sin-cambio' };
    fs.writeFileSync(io.adhocPath(estadoDe(home), 'ses-d7'), JSON.stringify(antes));
    const r = markerCli(home, 'ses-d7', ['adhoc', 'set', pedidoConDatos('cambian')]);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /adhoc clear/);
    assert.match(r.stderr, /historia/);
    assert.deepStrictEqual(declaracion(home, 'ses-d7'), antes, 'el carril sigue igual');
  }
});

// ── el click del dueño sobre el freno de los datos ─────────────────────────────────────────────────────────────────
const FRENO_DATOS = { huella: 'abc123', at: '2026-11-05T10:00:00.000Z', hallazgos: [{ id: 'proceso', strength: 'strong', says: 'una llamada a un proceso',
  repo: '/r', file: 'src/pantallas/Detalle.tsx', line: 42, borrada: false, texto: 'sdk.process.start({ processName: "Comprobante" })' }] };
function carrilFrenado(home, sid, extra = {}) {
  fs.mkdirSync(path.join(estadoDe(home), 'adhoc'), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), sid), JSON.stringify({ reason: 'el botón del comprobante', maxFiles: 8, files: [], datos: 'sin-cambio', frenoDatos: FRENO_DATOS, ...extra }));
}
const ALLOW = (rec, extra = []) => ['adhoc', 'allow-data-change', '--changed', 'el botón deja de pedirlo al servicio propio', '--recommends', rec, '--why', 'el proceso tiene su propia seguridad', ...extra];

test('T15 Cuadro_ArmaLaPreguntaConLasDosOpciones @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-c1');
  const fuentes = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'signature-sources.js'));
  const firmas = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'signatures.js'));
  const p = fuentes.partesDe({ firma: 'adhoc-lane:datos', palabras: ['marker.js', ...ALLOW('pasar')], estado: estadoDe(home), destino: 'ses-c1' });
  const que = p.queHace.join(' · ');
  assert.match(que, /una llamada a un proceso, src\/pantallas\/Detalle\.tsx:42/);
  assert.match(que, /processName: "Comprobante"/, 'el texto de la línea');
  assert.match(que, /deja de pedirlo al servicio propio/);
  assert.match(que, /dejar pasar, porque el proceso tiene su propia seguridad/);
  assert.match(que, /Ante la duda, historia/);
  assert.ok(p.fuente.includes(FRENO_DATOS.huella), 'el código del cuadro sale de las señales');
  const s = firmas.SIGNATURES.find((x) => x.id === 'adhoc-lane:datos');
  assert.strictEqual(s.level, 2);
  assert.strictEqual(s.clickDelDueno, true);
  assert.match(s.descripciones[0], /^Dejar pasar: sigue por camino corto/);
  assert.match(s.descripciones[1], /historia/);
  assert.match(s.descripciones[1], /descart/);
  // con otras señales, otro código
  carrilFrenado(home, 'ses-c1', { frenoDatos: { ...FRENO_DATOS, huella: 'otra' } });
  const q = fuentes.partesDe({ firma: 'adhoc-lane:datos', palabras: ['marker.js', ...ALLOW('pasar')], estado: estadoDe(home), destino: 'ses-c1' });
  assert.notStrictEqual(q.fuente, p.fuente);
});

test('T25 Cuadro_DejarPasar_ConClick_GuardaYAnota @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-c2');
  const r = markerEnTerminal(home, [...ALLOW('pasar'), '--terminal', '--for-session', 'ses-c2'], 'firmo');
  if (!r) return console.log('⏭ la firma por la terminal: NO MEDIDA — sin Python o en Windows');
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const d = declaracion(home, 'ses-c2');
  assert.strictEqual(d.datosPermitido.huella, FRENO_DATOS.huella);
  assert.strictEqual(d.datosPermitido.recomienda, 'pasar');
  const e = adhocLog(home).find((x) => x.kind === 'ADHOC_DATA_ALLOWED');
  assert.ok(e, 'queda en adhoc.log');
  assert.deepStrictEqual([e.senal, e.archivo, e.recomienda, e.via], ['proceso', 'src/pantallas/Detalle.tsx:42', 'pasar', 'terminal']);
});

test('T27 Cuadro_NoSeDelegaNiVaPorVentanaDeFondo @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-c3');
  // la ventana de la prueba (y la delegación) firman `via: ventana` / `delegacion`: el guion no lo acepta
  for (const o of [{}, { delegadaPor: 'ses-coord' }]) {
    const r = spawnSync('node', [path.join(SCRIPTS, 'marker.js'), ...ALLOW('pasar')], { encoding: 'utf8',
      env: conVentana({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'ses-c3' }, o) });
    assert.notEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /click de una persona/);
    assert.strictEqual(declaracion(home, 'ses-c3').datosPermitido, undefined);
  }
});

test('T28 Cuadro_EscribirHistoriaYDescartar_TextosSinFirma @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a\n');
  git('add', '.'); git('commit', '-qm', 'base');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'executeQuery("x");\n');
  fs.writeFileSync(path.join(repo, 'src', 'nuevo.ts'), 'n\n');
  carrilFrenado(home, 'ses-c4', { files: [path.join(repo, 'src', 'a.ts'), path.join(repo, 'src', 'nuevo.ts')] });
  let r = markerSinVentana(home, 'ses-c4', ALLOW('historia'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /adhoc clear/);
  assert.match(r.stdout, /historia/);
  r = markerSinVentana(home, 'ses-c4', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /checkout '[0-9a-f]{7,}' -- ':\(literal\)src\/a\.ts'/);
  // el que se borra va con su ruta de la máquina (en Windows, `src\nuevo.ts`)
  assert.match(r.stdout, /src[\\/]nuevo\.ts/);
  assert.match(r.stdout, /adhoc clear/);
  assert.strictEqual(declaracion(home, 'ses-c4').datosPermitido, undefined, 'sin firma');
});

// 🔴 Falla con: un archivo nuevo del carril ya guardado en la rama, mandado a «restaurar» contra una base donde no
// existe; o un git que no contesta, que manda a borrar un archivo que la base sí tiene.
test('T28 Cuadro_Descartar_ClasificaContraLaBase @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'executeQuery("x");\n');
  fs.writeFileSync(path.join(repo, 'src', 'hecho.ts'), 'h\n');
  git('add', '.'); git('commit', '-qm', 'el carril');
  const files = [path.join(repo, 'src', 'a.ts'), path.join(repo, 'src', 'hecho.ts')];
  carrilFrenado(home, 'ses-c8', { files, bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-c8', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  const restaurar = r.stdout.split('\n').find((l) => / checkout /.test(l)) || '';
  assert.match(restaurar, /':\(literal\)src\/a\.ts'/);
  assert.doesNotMatch(restaurar, /hecho\.ts/, 'no está en la base: no se restaura');
  assert.match(r.stdout.split('\n').find((l) => /para borrar/.test(l)) || '', /hecho\.ts/);
  // la base no se puede leer: no clasifica, y no manda a borrar nada
  carrilFrenado(home, 'ses-c9', { files, bases: { [repo]: { sha: 'f'.repeat(40), traida: true } } });
  const sinBase = markerSinVentana(home, 'ses-c9', ALLOW('descartar'));
  assert.equal(sinBase.status, 0, sinBase.stderr);
  assert.doesNotMatch(sinBase.stdout, /para borrar/);
  assert.doesNotMatch(sinBase.stdout, / checkout /);
  assert.match(sinBase.stdout, /⚠ .*(no pude saber si .*a\.ts|git no contestó)/);
  assert.strictEqual(new Set(sinBase.stdout.split('\n')).size, sinBase.stdout.split('\n').length, 'cada aviso una vez');
});

// 🔴 Falla con: «descartar» leyendo otra medida que el resto del carril, o mandando a borrar lo sin seguir de otra sesión.
test('T52 Descartar_ListaLaDeHoy_SinLoAjeno @story-8.190 @ac-35', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  const origen = `${repo}-origen.git`;
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a\n');
  git('add', '.'); git('commit', '-qm', 'base');
  git('remote', 'add', 'origin', origen); git('push', '-q', 'origin', 'main');
  git('checkout', '-q', '-b', 'arreglo');
  const base = { sha: git('rev-parse', 'origin/main'), traida: true, origen };
  fs.writeFileSync(path.join(repo, 'src', 'hecho.ts'), 'h\n');
  git('add', '.'); git('commit', '-qm', 'el carril');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'executeQuery("x");\n');
  fs.writeFileSync(path.join(repo, 'src', 'ajeno.ts'), 'de otra sesión\n');
  // sin seguir y anotado: es del carril, y se manda a borrar
  fs.writeFileSync(path.join(repo, 'src', 'nuevo.ts'), 'del carril\n');
  carrilFrenado(home, 'ses-c52', { files: [path.join(repo, 'src', 'a.ts'), path.join(repo, 'src', 'nuevo.ts')], bases: { [repo]: base } });
  const r = markerSinVentana(home, 'ses-c52', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /src\/a\.ts/);
  assert.match(r.stdout, /src\/hecho\.ts/);
  assert.match(r.stdout.split('\n').find((l) => /para borrar/.test(l)) || '', /nuevo\.ts/);
  assert.doesNotMatch(r.stdout, /ajeno\.ts/);
});

// Un repo de juguete para «descartar»: la base con `archivos`, y la función git del repo.
function repoDescartar(archivos) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'repo-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  // los bytes tal cual: en Windows git devuelve los archivos con `\r\n` (core.autocrlf de la máquina)
  git('config', 'core.autocrlf', 'false');
  for (const [rel, t] of Object.entries(archivos)) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), t); }
  git('add', '.'); git('commit', '-qm', 'base');
  return { repo, git, base: git('rev-parse', 'HEAD') };
}
// Corre lo que «descartar» manda a correr, en su orden: los comandos de git tal cual, y el borrado de los archivos que
// lista como nuevos.
function correrDescartar(stdout) {
  for (const l of stdout.split('\n')) {
    if (/^ {2}git -C /.test(l)) execFileSync('bash', ['-c', l.trim()], { encoding: 'utf8' });
    const m = /^ {2}archivos nuevos del carril, para borrar: (.*)$/.exec(l);
    if (m) execFileSync('bash', ['-c', `rm -f -- ${m[1]}`], { encoding: 'utf8' });
  }
}

// 🔴 Falla con: un archivo movido en el carril que «descartar» manda a borrar en su ruta nueva sin devolver la vieja: el
//    archivo de la base desaparece.
test('Descartar_ArchivoMovido_DevuelveLaRutaVieja @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  // un archivo largo y un cambio chico: git lo ve como movido (con su ruta vieja), no como borrado y nuevo
  const largo = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  const { repo, git, base } = repoDescartar({ 'src/viejo.ts': largo });
  git('mv', 'src/viejo.ts', 'src/nuevo.ts');
  fs.writeFileSync(path.join(repo, 'src', 'nuevo.ts'), `${largo}executeQuery("x");\n`);
  git('add', '-A'); git('commit', '-qm', 'el carril');
  assert.match(git('diff', '--name-status', '-M', base, 'HEAD'), /^R\d+\tsrc\/viejo\.ts\tsrc\/nuevo\.ts/m, 'git no lo vio como movido');
  carrilFrenado(home, 'ses-dm', { files: [path.join(repo, 'src', 'nuevo.ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-dm', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.split('\n').find((l) => / checkout /.test(l)) || '', /viejo\.ts/, r.stdout);
  correrDescartar(r.stdout);
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'viejo.ts'), 'utf8'), largo, 'la ruta vieja no volvió');
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'nuevo.ts')), 'la ruta nueva quedó');
});

// 🔴 Falla con: un archivo que git ignora (un .env) y que ya existía antes del carril, mandado a borrar porque la base no
//    lo tiene: git no lo puede devolver.
test('Descartar_ArchivoIgnorado_NoSeMandaABorrar @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const { repo } = repoDescartar({ '.gitignore': '.env\n', 'src/a.ts': 'a\n' });
  fs.writeFileSync(path.join(repo, '.env'), 'CLAVE=de-antes\n');
  const base = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  // el carril edita el .env y un archivo seguido
  fs.writeFileSync(path.join(repo, '.env'), 'CLAVE=del-carril\n');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'executeQuery("x");\n');
  carrilFrenado(home, 'ses-di', { files: [path.join(repo, '.env'), path.join(repo, 'src', 'a.ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-di', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout.split('\n').find((l) => /para borrar/.test(l)) || '', /\.env/, r.stdout);
  assert.match(r.stdout, /⚠ .*\.env.*git (lo ignora|no lo puede devolver)/, r.stdout);
  correrDescartar(r.stdout);
  assert.ok(fs.existsSync(path.join(repo, '.env')), 'se borró el .env');
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'a.ts'), 'utf8'), 'a\n');
});

// 🔴 Falla con: la ruta pasada a git como patrón: «src/[id].ts» también nombra src/i.ts y src/d.ts, y el checkout, que
//    alguien corre después, pisa lo que otra sesión cambió en esos archivos entretanto.
test('Descartar_RutaConCorchetes_NoPisaOtrosArchivos @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const { repo, base } = repoDescartar({ 'src/[id].ts': 'p\n', 'src/i.ts': 'i\n', 'src/d.ts': 'd\n' });
  fs.writeFileSync(path.join(repo, 'src', '[id].ts'), 'executeQuery("x");\n');
  carrilFrenado(home, 'ses-dc', { files: [path.join(repo, 'src', '[id].ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-dc', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  // entre que el comando se da y que alguien lo corre, otra sesión cambia src/i.ts
  fs.writeFileSync(path.join(repo, 'src', 'i.ts'), 'de otra sesión\n');
  correrDescartar(r.stdout);
  assert.equal(fs.readFileSync(path.join(repo, 'src', '[id].ts'), 'utf8'), 'p\n', 'no volvió el archivo del carril');
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'i.ts'), 'utf8'), 'de otra sesión\n', 'pisó src/i.ts');
});

// 🔴 Falla con: las reglas de ignorar leídas del árbol de hoy: el carril que vacía el .gitignore hace que el .env de antes
//    (que la base ignoraba) salga nuevo y se mande a borrar.
test('Descartar_GitignoreCambiado_ElIgnoradoDeLaBaseNoSeBorra @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const { repo, git, base } = repoDescartar({ '.gitignore': '.env\n', 'src/a.ts': 'a\n' });
  fs.writeFileSync(path.join(repo, '.env'), 'CLAVE=de-antes\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '');
  fs.writeFileSync(path.join(repo, '.env'), 'CLAVE=del-carril\n');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'executeQuery("x");\n');
  git('add', '.gitignore', 'src/a.ts'); git('commit', '-qm', 'el carril');
  carrilFrenado(home, 'ses-dg', { files: ['.env', '.gitignore', 'src/a.ts'].map((r) => path.join(repo, r)), bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-dg', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.ok(fs.existsSync(path.join(repo, '.env')), `se borró el .env\n${r.stdout}`);
  assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), '.env\n');
});

// 🔴 Falla con: una regla que el carril agrega para su propio archivo nuevo lo hace pasar por «ignorado» y queda.
test('Descartar_ReglaNuevaDelCarril_SuArchivoNuevoSeBorra @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const { repo, base } = repoDescartar({ '.gitignore': 'node_modules\n', 'src/a.ts': 'a\n' });
  fs.writeFileSync(path.join(repo, 'src', 'gen.ts'), 'del carril\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\nsrc/gen.ts\n');
  carrilFrenado(home, 'ses-dr', { files: ['src/gen.ts', '.gitignore'].map((r) => path.join(repo, r)), bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-dr', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'gen.ts')), `quedó el archivo nuevo del carril\n${r.stdout}`);
});

// 🔴 Falla con: un archivo que el carril agregó a git a la fuerza (sigue una regla de ignorar) contado como ignorado: no
//    se borra aunque es del carril y git lo tiene en la rama.
test('Descartar_AgregadoALaFuerza_SeBorra @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const { repo, git, base } = repoDescartar({ '.gitignore': '*.local\n', 'src/a.ts': 'a\n' });
  fs.writeFileSync(path.join(repo, 'app.local'), 'del carril\n');
  git('add', '-f', 'app.local'); git('commit', '-qm', 'el carril');
  carrilFrenado(home, 'ses-df', { files: [path.join(repo, 'app.local')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-df', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.ok(!fs.existsSync(path.join(repo, 'app.local')), `quedó el archivo del carril\n${r.stdout}`);
});

// 🔴 Falla con: un movimiento que sólo cambia mayúsculas, en un disco que no las distingue: la ruta vieja y la nueva son el
//    mismo archivo, y el borrado de la nueva se lleva el que el checkout acaba de devolver.
test('Descartar_MovidoSoloMayusculas_NoBorraLoDevuelto @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const largo = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  const { repo, git, base } = repoDescartar({ 'src/util.ts': largo });
  // `git init` escribe core.ignorecase sólo en un disco que no distingue mayúsculas: sin la llave (Linux), `git config`
  // sale 1, y eso también es «distingue»
  const ignora = spawnSync('git', ['-C', repo, 'config', '--bool', 'core.ignorecase'], { encoding: 'utf8' });
  if (String(ignora.stdout).trim() !== 'true') return console.log('⏭ el disco distingue mayúsculas: NO MEDIDO');
  git('mv', '-f', 'src/util.ts', 'src/Util.ts');
  fs.writeFileSync(path.join(repo, 'src', 'Util.ts'), `${largo}executeQuery("x");\n`);
  git('add', '-A'); git('commit', '-qm', 'el carril');
  carrilFrenado(home, 'ses-dk', { files: [path.join(repo, 'src', 'Util.ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-dk', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.deepEqual(fs.readdirSync(path.join(repo, 'src')), ['util.ts'], r.stdout);
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'util.ts'), 'utf8'), largo);
});

// 🔴 Falla con: un archivo movido dos veces (en un commit del carril y otra vez preparado) que vuelve a su ruta del medio y
//    no a la de la base.
test('Descartar_MovidoDosVeces_VuelveALaBase @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const largo = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  const { repo, git, base } = repoDescartar({ 'src/a.ts': largo });
  git('mv', 'src/a.ts', 'src/medio.ts'); git('commit', '-qm', 'el carril 1');
  git('mv', 'src/medio.ts', 'src/fin.ts');
  fs.writeFileSync(path.join(repo, 'src', 'fin.ts'), `${largo}executeQuery("x");\n`);
  git('add', '-A');
  carrilFrenado(home, 'ses-d2', { files: [path.join(repo, 'src', 'fin.ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-d2', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'a.ts'), 'utf8'), largo, `no volvió a la ruta de la base\n${r.stdout}`);
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'fin.ts')), 'quedó la ruta nueva');
});

// 🔴 Falla con: un movimiento sin commitear: lo impreso borra la ruta nueva del disco pero la deja preparada, y el próximo
//    commit la vuelve a agregar.
test('Descartar_MovidoSinCommitear_NoQuedaPreparado @story-8.190', () => {
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const largo = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  const { repo, git, base } = repoDescartar({ 'src/viejo.ts': largo });
  git('mv', 'src/viejo.ts', 'src/nuevo.ts');
  fs.writeFileSync(path.join(repo, 'src', 'nuevo.ts'), `${largo}executeQuery("x");\n`);
  git('add', '-A');
  carrilFrenado(home, 'ses-du', { files: [path.join(repo, 'src', 'nuevo.ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-du', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.equal(git('status', '--porcelain'), '', `quedó algo preparado o cambiado\n${r.stdout}`);
});

// 🔴 Falla con: un nombre que empieza con «:» leído por git como una instrucción: «:memory:» no sale ignorado y se manda a
//    borrar.
test('Descartar_NombreConDosPuntos_SigueIgnorado @story-8.190', () => {
  if (process.platform === 'win32') return console.log('⏭ un nombre con «:»: NO MEDIDO — en Windows un archivo no se puede llamar así');
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-'));
  const { repo, base } = repoDescartar({ '.gitignore': ':memory:\n', 'src/a.ts': 'a\n' });
  fs.writeFileSync(path.join(repo, ':memory:'), 'de antes\n');
  carrilFrenado(home, 'ses-dp', { files: [path.join(repo, ':memory:')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-dp', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  correrDescartar(r.stdout);
  assert.ok(fs.existsSync(path.join(repo, ':memory:')), `se borró\n${r.stdout}`);
});

// 🔴 Falla con: el texto libre de la sesión pegado sin escapar en el comando que corre el dueño en su terminal.
test('T29 Cuadro_ComandoParaElDueno_SinInyeccion @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-c10');
  const r = markerSinVentana(home, 'ses-c10', ['adhoc', 'allow-data-change', '--changed', 'el "botón" $(id)', '--recommends', 'pasar', '--why', "es `seguro' y punto"]);
  assert.notEqual(r.status, 0, r.stderr);
  assert.ok(r.stderr.includes(`--changed 'el "botón" $(id)'`), r.stderr);
  assert.ok(r.stderr.includes(`--why 'es \`seguro'\\'' y punto'`), r.stderr);
});

test('T29 Cuadro_SinRecomendacionOSinPorque_NoArma @story-8.196 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-c5');
  const casos = [
    [['adhoc', 'allow-data-change', '--changed', 'x', '--why', 'y'], /--recommends/],
    [['adhoc', 'allow-data-change', '--changed', 'x', '--recommends', 'pasar'], /--why/],
    [['adhoc', 'allow-data-change', '--changed', 'x', '--recommends', 'quizas', '--why', 'y'], /pasar, historia o descartar/],
    [['adhoc', 'allow-data-change', '--recommends', 'pasar', '--why', 'y'], /--changed/],
  ];
  for (const [args, falta] of casos) {
    const r = markerSinVentana(home, 'ses-c5', args);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, falta);
  }
  const sinCarril = markerSinVentana(fs.mkdtempSync(path.join(os.tmpdir(), 'home-')), 'ses-c6', ALLOW('pasar'));
  assert.equal(sinCarril.status, 1);
  assert.match(sinCarril.stderr, /no hay un camino corto abierto/);
  const h2 = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(h2, 'ses-c7', { frenoDatos: undefined });
  const sinFreno = markerSinVentana(h2, 'ses-c7', ALLOW('pasar'));
  assert.equal(sinFreno.status, 1);
  assert.match(sinFreno.stderr, /no hay un freno de datos/);
});

// ── los comandos de cierre y los bordes de «descartar» ─────────────────────────────────────────────────────────────
const CIERRE_CITADO = () => `node '${fs.realpathSync(path.join(SCRIPTS, 'marker.js'))}' adhoc clear`;
// un repo con `src/a.ts` guardado y cambiado en la copia de trabajo
function repoConCambio() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a\n');
  git('add', '.'); git('commit', '-qm', 'base');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'b\n');
  return { repo, base: git('rev-parse', 'HEAD') };
}

// 🔴 Falla con: la ruta del arnés sin comillas: con un espacio, el comando que se pega no corre.
test('T1 Historia_ComandoDeCierre_SaleCitado @story-8.222 @ac-1', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-e1');
  const r = markerSinVentana(home, 'ses-e1', ALLOW('historia'));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(CIERRE_CITADO()), r.stdout);
});

test('T2 AdhocSetDatosCambian_ComandoDeCierre_SaleCitado @story-8.222 @ac-1', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  fs.mkdirSync(path.join(estadoDe(home), 'adhoc'), { recursive: true });
  fs.writeFileSync(io.adhocPath(estadoDe(home), 'ses-e2'), JSON.stringify({ reason: 'el botón del comprobante', maxFiles: 8, files: [], datos: 'sin-cambio' }));
  const r = markerCli(home, 'ses-e2', ['adhoc', 'set', pedidoConDatos('cambian')]);
  assert.equal(r.status, 3, r.stderr);
  assert.ok(r.stderr.includes(CIERRE_CITADO()), r.stderr);
});

// 🔴 Falla con: «descartar» que mide sólo los repos anotados y no nombra lo que el freno midió en otro.
test('T6 Descartar_ReposDelFreno_LosNombra @story-8.222 @ac-5', () => {
  const { repo } = repoConCambio();
  fs.writeFileSync(path.join(repo, 'src', 'suelto.ts'), 'de otra sesión\n');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-e3', { frenoDatos: { ...FRENO_DATOS, repos: [repo] } });
  let r = markerSinVentana(home, 'ses-e3', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /checkout '[0-9a-f]{7,}' -- ':\(literal\)src\/a\.ts'/);
  assert.doesNotMatch(r.stdout, /suelto\.ts/, 'lo sin seguir que no es del carril queda afuera');
  // un freno anotado antes de guardar sus repos
  carrilFrenado(home, 'ses-e4');
  r = markerSinVentana(home, 'ses-e4', ALLOW('descartar'));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /src\/a\.ts/);
});

// 🔴 Falla con: un `git ls-tree` sin tope: el comando se cuelga, y si termina sin salida manda a borrar un archivo de la base.
test('T8 Descartar_LsTreeColgado_DiceNoPudeSaber @story-8.222 @ac-6', () => {
  if (process.platform === 'win32') return console.log('⏭ un git falso de shell: NO MEDIDO — en Windows no corre');
  const { repo, base } = repoConCambio();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-'));
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ls-tree -z --name-only "*) exec sleep 30 ;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  carrilFrenado(home, 'ses-e5', { files: [path.join(repo, 'src', 'a.ts')], bases: { [repo]: { sha: base, traida: true } } });
  const r = markerSinVentana(home, 'ses-e5', ALLOW('descartar'), { PATH: `${bin}${path.delimiter}${process.env.PATH}` }, { timeout: 25000 });
  assert.strictEqual(r.error, undefined, 'el comando no terminó a tiempo');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no pude saber si .*src\/a\.ts/);
  assert.doesNotMatch(r.stdout, /checkout|para borrar/);
});

// Un laboratorio con `git init` en una carpeta temporal, tocado por la consola durante un camino corto, sumaba al cupo como
// si fuera un repo del carril, y el cupo se agotaba con pruebas. No suma un repo en un temporal sin ningún remoto y con su
// propia carpeta `.git`, si la carpeta del camino corto vive fuera de los temporales, aunque el freno de edición lo haya
// anotado en el carril. Un clon (con el remoto que sea) o un worktree en un temporal suman; si el camino corto mismo vive
// en un temporal, o no se sabe dónde vive, también. El freno de guardar usa el mismo juez.
test('ArchivosQueSuman_LaboratorioEnTemporal_NoSuma @story-8.181 @ac-10', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cupo-')));
  const archivo = (r) => { fs.mkdirSync(path.join(r, 'src'), { recursive: true }); const f = path.join(r, 'src', 'a.js'); fs.writeFileSync(f, 'x\n'); return f; };
  const repoDe = (nombre, remoto) => {
    const r = path.join(base, nombre);
    fs.mkdirSync(r, { recursive: true });
    execFileSync('git', ['-C', r, 'init', '-q']);
    if (remoto) execFileSync('git', ['-C', r, 'remote', 'add', remoto, 'https://example.invalid/r.git']);
    return { r, f: archivo(r) };
  };
  const lab = repoDe('tmp/lab');
  const clon = repoDe('tmp/clon', 'upstream');
  const carril = repoDe('el-repo');
  execFileSync('git', ['-C', carril.r, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'a']);
  const wtDir = path.join(base, 'tmp', 'wt');
  execFileSync('git', ['-C', carril.r, 'worktree', 'add', '-q', wtDir]);
  const wt = { r: wtDir, f: archivo(wtDir) };
  const temporales = [path.join(base, 'tmp')];   // el laboratorio, el clon y el worktree están en «el temporal»; el repo del carril, no
  assert.deepStrictEqual(io.archivosQueSuman([lab.f, clon.f, wt.f, carril.f], { cwd: carril.r }, { temporales }), [clon.f, wt.f, carril.f],
    'el laboratorio no suma; el clon con otro remoto y el worktree sí');
  assert.deepStrictEqual(io.archivosQueSuman([lab.f], { cwd: carril.r, bases: { [lab.r]: {} } }, { temporales }), [],
    'anotado en el carril por el freno de edición, sigue siendo un laboratorio');
  assert.deepStrictEqual(io.archivosQueSuman([lab.f], { cwd: lab.r }, { temporales }), [lab.f], 'con el carril en el temporal, suma');
  assert.deepStrictEqual(io.archivosQueSuman([lab.f], {}, { temporales }), [lab.f], 'sin saber dónde vive el carril, suma');
  assert.deepStrictEqual(io.archivosQueSuman([lab.f]), [lab.f], 'sin el camino corto, suma');
});

// ── 8.317: el borde del grupo de la historia ─────────────────────────────────────────────────────────────────────────

/** Un repo de git con `.tycon/` y un archivo, commiteado. `remoto`: con su remoto local y la rama principal en origin. */
function repoDeGit(padre, nombre, { grupo = null, remoto = false } = {}) {
  const dir = path.join(padre, nombre);
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), grupo ? `repo_group: [${grupo.join(', ')}]\n` : 'pipeline:\n  story_gate: true\n');
  fs.writeFileSync(path.join(dir, 'src', 'a.cs'), '// a\n');
  git('add', '.'); git('commit', '-qm', 'base');
  if (remoto) {
    const origen = path.join(padre, `${nombre}-origen.git`);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { stdio: 'ignore' });
    git('remote', 'add', 'origin', origen); git('push', '-q', 'origin', 'main'); git('remote', 'set-head', 'origin', 'main');
  }
  return fs.realpathSync(dir);
}
/** La carpeta de estado con el marcador de una historia abierta de la sesión `sid`. */
function conHistoria(sid, marker) {
  const stateDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sg8317-')));
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'active', `${sid}.json`), JSON.stringify({ storyId: '8.9', sessionId: sid, lastTouch: new Date().toISOString(), ...marker }));
  return stateDir;
}
const renglones = (stateDir) => { try { return fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
const delGrupo = (stateDir) => renglones(stateDir).filter((r) => r.kind === 'story-out-of-group');
/** Un lector de juguete: el hermano `nombre` está en el grupo; los demás no. Cuenta las llamadas. */
function lectorQueDice(nombre, raiz) {
  const L = require(path.join(SCRIPTS, 'lib', 'repo-group.js'));
  const lector = { llamadas: 0, checkoutPrincipal: L.checkoutPrincipal,
    hermanoDeEdicion: (_r, n) => { lector.llamadas += 1; return n === nombre ? { raiz, nombre } : { problema: `${n} no está en repo_group de Corrida (origin/main)`, fueraDelGrupo: true }; } };
  return lector;
}
function conModoFreno(fn) {
  const antes = gate.MODO_FUERA_DEL_GRUPO;
  gate.MODO_FUERA_DEL_GRUPO = 'freno';
  try { return fn(); } finally { gate.MODO_FUERA_DEL_GRUPO = antes; }
}
const APROBADO = { stepsPending: [4, 5] };
const PENDIENTE = { stepsPending: [3, 4, 5] };

test('T3 StoryGate_WorktreeDeHermano_CuentaComoHermano @story-8.317 @ac-2', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't3-8317-')));
  const corrida = repoDeGit(padre, 'Corrida');
  const hermano = repoDeGit(padre, 'Hermano');
  const wt = path.join(padre, 'wt-hermano');
  execFileSync('git', ['-C', hermano, 'worktree', 'add', '-q', '-b', 'x', wt], { stdio: 'ignore' });
  const stateDir = conHistoria('s3', { repoPath: corrida, ...APROBADO });
  conModoFreno(() => {
    const r = io.evaluate({ filePath: path.join(wt, 'src', 'a.cs'), sessionId: 's3', stateDir, installedRoots: [],
      grupoDeps: { lector: lectorQueDice('Hermano', hermano), esDelArnes: () => false } });
    assert.equal(r.verdict.action, 'pass', r.message);
  });
  assert.deepEqual(delGrupo(stateDir), []);
});

test('T4 StoryGate_RepoDeLaHistoria_Pasa @story-8.317 @ac-3', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't4-8317-')));
  const backend = repoDeGit(padre, 'Backend');
  const historias = repoDeGit(padre, 'Historias');
  fs.mkdirSync(path.join(historias, 'specs'));
  const archivo = path.join(historias, 'src', 'a.cs');
  const ninguno = { lector: lectorQueDice('nadie', null), esDelArnes: () => false };
  conModoFreno(() => {
    for (const storyPath of [path.join(historias, 'specs', 'story-8.9.md'), '../Historias/specs/story-8.9.md']) {
      const aprobado = conHistoria('s4', { repoPath: backend, storyPath, ...APROBADO });
      assert.equal(io.evaluate({ filePath: archivo, sessionId: 's4', stateDir: aprobado, installedRoots: [], grupoDeps: ninguno }).verdict.action, 'pass', storyPath);
      const pendiente = conHistoria('s4', { repoPath: backend, storyPath, ...PENDIENTE });
      assert.equal(io.evaluate({ filePath: archivo, sessionId: 's4', stateDir: pendiente, installedRoots: [], grupoDeps: ninguno }).verdict.kind, 'plan', storyPath);
    }
    // el repo de la historia no se puede leer: no pude saber, y en freno frena
    const perdida = conHistoria('s4', { repoPath: backend, storyPath: path.join(padre, 'no-existe', 'specs', 'story-8.9.md'), ...APROBADO });
    const r = io.evaluate({ filePath: archivo, sessionId: 's4', stateDir: perdida, installedRoots: [], grupoDeps: ninguno });
    assert.equal(r.verdict.kind, 'story-out-of-group');
    assert.match(r.verdict.reason, /no pude leer el repo de la historia/);
  });
});

// 🔴 Falla con: en aviso, la edición fuera del grupo pasa sin dejar rastro, y no hay números para decidir cuándo frenar.
test('T6 StoryGateIo_ModoAviso_PasaYAnota @story-8.317 @ac-5 @ac-8', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't6-8317-')));
  const corrida = repoDeGit(padre, 'Corrida');
  const otro = repoDeGit(padre, 'Otro');
  const deps = { lector: lectorQueDice('nadie', null), esDelArnes: () => false };
  const stateDir = conHistoria('s6', { repoPath: corrida, ...APROBADO });
  const archivo = path.join(otro, 'src', 'a.cs');
  const r = io.evaluate({ filePath: archivo, sessionId: 's6', stateDir, installedRoots: [], grupoDeps: deps });
  assert.equal(r.verdict.action, 'pass');
  const [renglon] = delGrupo(stateDir);
  assert.ok(renglon, 'no quedó el renglón del aviso en gates.log');
  assert.equal(renglon.name, 'story-gate');
  assert.equal(renglon.status, 'warn');
  assert.equal(renglon.story, '8.9');
  assert.equal(renglon.repoPath, corrida);
  assert.equal(renglon.file, archivo);
  assert.equal(renglon.repoDelArchivo, otro);
  assert.equal(renglon.modo, 'aviso');
  assert.match(renglon.motivo, /Otro no está en repo_group/);
  // sin poder escribir el renglón, pasa igual y lo dice
  if (process.platform !== 'win32' && process.getuid && process.getuid() !== 0) {
    const errores = [];
    const escribir = process.stderr.write;
    fs.chmodSync(path.join(stateDir, 'gates.log'), 0o400);
    fs.chmodSync(stateDir, 0o500);
    process.stderr.write = (t, ...resto) => { errores.push(String(t)); return true; };
    let r2;
    try { r2 = io.evaluate({ filePath: archivo, sessionId: 's6', stateDir, installedRoots: [], grupoDeps: deps }); } finally {
      process.stderr.write = escribir;
      fs.chmodSync(stateDir, 0o700);
      fs.chmodSync(path.join(stateDir, 'gates.log'), 0o600);
    }
    assert.equal(r2.verdict.action, 'pass');
    assert.ok(errores.some((e) => /no pude anotar en gates\.log la edición fuera del grupo/.test(e)), errores.join(''));
  }
});

test('T8 StoryGateIo_LectorFalla_NoPudeSaber @story-8.317 @ac-6', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't8-8317-')));
  const corrida = repoDeGit(padre, 'Corrida');
  const otro = repoDeGit(padre, 'Otro');
  const archivo = path.join(otro, 'src', 'a.cs');
  const L = require(path.join(SCRIPTS, 'lib', 'repo-group.js'));
  const lectores = [
    { checkoutPrincipal: L.checkoutPrincipal, hermanoDeEdicion: () => ({ problema: 'Corrida: no leo la rama principal del remoto' }) },
    { checkoutPrincipal: L.checkoutPrincipal, hermanoDeEdicion: () => { throw new Error('reventó'); } },
    { checkoutPrincipal: L.checkoutPrincipal, hermanoDeEdicion: () => ({ problema: 'no contestó a tiempo' }) },
  ];
  const contextos = [
    () => ({ repoRoot: otro, repoHasTycon: false, repoHasStories: false, discoveryPartial: false, fallo: 'no pude buscar la raíz del repo (x)' }),
    () => ({ repoRoot: otro, repoHasTycon: false, repoHasStories: false, discoveryPartial: true }),
  ];
  const casos = [...lectores.map((lector) => ({ lector, esDelArnes: () => false })), ...contextos.map((repoContext) => ({ repoContext, esDelArnes: () => false }))];
  for (const deps of casos) {
    for (const marker of [APROBADO, PENDIENTE]) {
      const aviso = io.evaluate({ filePath: archivo, sessionId: 's8', stateDir: conHistoria('s8', { repoPath: corrida, ...marker }), installedRoots: [], grupoDeps: deps });
      assert.equal(aviso.verdict.action, 'pass');
      assert.equal(aviso.verdict.aviso.estado, 'no-pude-saber');
    }
    conModoFreno(() => {
      const freno = io.evaluate({ filePath: archivo, sessionId: 's8', stateDir: conHistoria('s8', { repoPath: corrida, ...APROBADO }), installedRoots: [], grupoDeps: deps });
      assert.equal(freno.verdict.kind, 'story-out-of-group');
    });
  }
  // un archivo fuera de git, sin fallo: no aplica, como hoy
  const suelto = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't8s-')));
  conModoFreno(() => {
    const r = io.evaluate({ filePath: path.join(suelto, 'a.cs'), sessionId: 's8', stateDir: conHistoria('s8', { repoPath: corrida, ...APROBADO }), installedRoots: [], grupoDeps: { esDelArnes: () => false } });
    assert.equal(r.verdict.action, 'pass');
    assert.equal(r.verdict.aviso, undefined);
  });
});

test('T9 StoryGateIo_MarcadorSinRepo_NoAplica @story-8.317 @ac-6', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't9-8317-')));
  const otro = repoDeGit(padre, 'Otro');
  const stateDir = conHistoria('s9', { ...APROBADO });
  const r = io.evaluate({ filePath: path.join(otro, 'src', 'a.cs'), sessionId: 's9', stateDir, installedRoots: [], grupoDeps: { esDelArnes: () => false } });
  assert.equal(r.verdict.action, 'pass');
  const [renglon] = delGrupo(stateDir);
  assert.ok(renglon, 'no quedó el renglón unknown');
  assert.equal(renglon.status, 'unknown');
});

// 🔴 Falla con: una edición dentro del repo de la corrida paga lecturas de git o del grupo que antes no pagaba.
test('T12 StoryGateIo_EnElRepo_NoLlamaGitNiLector @story-8.317 @ac-10', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't12-8317-')));
  const corrida = repoDeGit(padre, 'Corrida', { grupo: ['Hermano'], remoto: true });
  repoDeGit(padre, 'Hermano', { grupo: ['Corrida'], remoto: true });
  repoDeGit(padre, 'Tercero', { remoto: true });
  const L = require(path.join(SCRIPTS, 'lib', 'repo-group.js'));
  let llamadas = 0;
  let gits = 0;
  const contado = { checkoutPrincipal: L.checkoutPrincipal, hermanoDeEdicion: (...a) => { llamadas += 1; return L.hermanoDeEdicion(...a); } };
  const deps = { lector: contado, esDelArnes: () => false, raizDeGit: (d) => { gits += 1; return null; } };
  const stateDir = conHistoria('s12', { repoPath: corrida, ...APROBADO });
  // adentro del repo de la corrida: ninguna lectura
  assert.equal(io.evaluate({ filePath: path.join(corrida, 'src', 'a.cs'), sessionId: 's12', stateDir, installedRoots: [], grupoDeps: deps }).verdict.action, 'pass');
  assert.equal(llamadas, 0);
  assert.equal(gits, 0);
  // en el hermano, con el lector real: una llamada, en menos de 1 s
  const desde = process.hrtime.bigint();
  const r = io.evaluate({ filePath: path.join(padre, 'Hermano', 'src', 'a.cs'), sessionId: 's12', stateDir, installedRoots: [], grupoDeps: { lector: contado, esDelArnes: () => false } });
  const ms = Number(process.hrtime.bigint() - desde) / 1e6;
  assert.equal(r.verdict.action, 'pass');
  assert.equal(r.verdict.aviso, undefined, JSON.stringify(r.verdict));
  assert.equal(llamadas, 1);
  assert.ok(ms < 1000, `tardó ${ms} ms`);
  // el tercero no está en el grupo
  llamadas = 0;
  const t = io.evaluate({ filePath: path.join(padre, 'Tercero', 'src', 'a.cs'), sessionId: 's12', stateDir, installedRoots: [], grupoDeps: { lector: contado, esDelArnes: () => false } });
  assert.equal(t.verdict.aviso.estado, 'fuera');
  assert.equal(llamadas, 1);
});

test('T14 StoryGateIo_PorConsola_MismaRegla @story-8.317 @ac-11', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't14-8317-')));
  const corrida = repoDeGit(padre, 'Corrida');
  const otro = repoDeGit(padre, 'Otro');
  const stateDir = conHistoria('s14', { repoPath: corrida, ...APROBADO });
  conModoFreno(() => {
    const b = bash.handle({ tool_name: 'Bash', session_id: 's14', cwd: otro, tool_input: { command: `echo x > ${path.join(otro, 'src', 'b.cs')}` } }, { stateDir, installedRoots: [] });
    assert.ok(b && /CÓDIGO FUERA DEL GRUPO DE LA HISTORIA/.test(b.block || b.reason || JSON.stringify(b)), JSON.stringify(b));
    const e = io.evaluate({ filePath: path.join(otro, 'src', 'b.cs'), sessionId: 's14', stateDir, installedRoots: [] });
    assert.equal(e.verdict.kind, 'story-out-of-group');
  });
});

// 🔴 Falla con: lo que confirmó el pase adversarial de la 8.317. Otro checkout del repo de la corrida salía «fuera»; un
// enlace dentro del repo de la corrida hacía «adentro» el código de otro repo; un repo de la historia que contiene a
// otros los abría a todos; y sin la carpeta de la historia, un hermano declarado salía «no pude saber».
test('T16 StoryGateIo_LoQueEncontroElPase @story-8.317 @ac-1 @ac-2 @ac-3', () => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't16-8317-')));
  const corrida = repoDeGit(padre, 'Corrida');
  const hermano = repoDeGit(padre, 'Hermano');
  const tercero = repoDeGit(padre, 'Tercero');
  const deps = { lector: lectorQueDice('Hermano', hermano), esDelArnes: () => false };
  const decide = (archivo, marker) => io.evaluate({ filePath: archivo, sessionId: 's16', stateDir: conHistoria('s16', marker), installedRoots: [], grupoDeps: deps }).verdict;
  conModoFreno(() => {
    // otro checkout del repo de la corrida (un worktree suyo, fuera de su carpeta) es el repo de la corrida
    const wt = path.join(padre, 'wt-corrida');
    execFileSync('git', ['-C', corrida, 'worktree', 'add', '-q', '-b', 'y', wt], { stdio: 'ignore' });
    assert.equal(decide(path.join(wt, 'src', 'a.cs'), { repoPath: corrida, ...APROBADO }).action, 'pass');
    assert.equal(decide(path.join(corrida, 'src', 'a.cs'), { repoPath: wt, ...APROBADO }).action, 'pass');
    // un enlace dentro del repo de la corrida que lleva a otro repo no lo vuelve del repo de la corrida
    fs.symlinkSync(tercero, path.join(corrida, 'enlace'));
    assert.equal(decide(path.join(corrida, 'enlace', 'src', 'a.cs'), { repoPath: corrida, ...APROBADO }).kind, 'story-out-of-group');
    // un repo de la historia que contiene a otros repos no los abre
    const contenedor = path.join(padre, 'contenedor');
    fs.mkdirSync(path.join(contenedor, 'specs'), { recursive: true });
    execFileSync('git', ['init', '-q', contenedor], { stdio: 'ignore' });
    const anidado = repoDeGit(contenedor, 'Anidado');
    assert.equal(decide(path.join(anidado, 'src', 'a.cs'), { repoPath: corrida, storyPath: path.join(contenedor, 'specs', 's.md'), ...APROBADO }).kind, 'story-out-of-group');
    // sin la carpeta de la historia, un hermano declarado sigue adentro
    assert.equal(decide(path.join(hermano, 'src', 'a.cs'), { repoPath: corrida, storyPath: path.join(padre, 'no-existe', 'specs', 's.md'), ...APROBADO }).action, 'pass');
  });
});

// La guía vive en el repo del arnés, no junto a las skills: esta prueba va acá, que corre sólo en la CI sobre el repo
// unido, y no en story-gate.test.js, que el instalador corre en cada arranque sobre las skills instaladas (en un clon de
// skills aparte no hay guías, y la suite rápida daría rojo en cada arranque).
test('T15 Guia_PortonDeCarril_DiceLaRegla @story-8.317 @ac-12', () => {
  const guia = fs.readFileSync(path.join(SCRIPTS, '..', '..', '..', 'guides', 'what-the-harness-does.md'), 'utf8');
  const fila = guia.split('\n').find((l) => l.startsWith('| **el portón de carril**'));
  assert.ok(fila, 'no está la fila del portón de carril');
  assert.match(fila, /repo de la historia/);
  assert.match(fila, /hermanos/);
  assert.match(fila, /repo_group/);
});

// 🔴 Falla con: con dos carriles, el portón juzgaba con el carril de la copia del archivo, pero su mensaje pedía
// `adhoc set` sin --repo: corrido desde la carpeta de la sesión, ampliaba el otro carril (pase de la B4)
test('DosCarriles_TopeDelSegundo_ElMensajeNombraSuCopia (@story-10.34)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const st = estadoDe(home);
  const repo = (n) => {
    const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${n}-`)));
    execFileSync('git', ['-C', r, 'init', '-q']);
    fs.mkdirSync(path.join(r, '.tycon'));
    fs.mkdirSync(path.join(r, 'src'));
    return r;
  };
  const A = repo('copia-a');
  const B = repo('copia-b');
  const enB = path.join(B, 'src', 'b.js');
  fs.writeFileSync(enB, 'x\n');
  const ahora = new Date().toISOString();
  io.writeAdhoc(st, 'sess-dos', { reason: 'arreglo en A', maxFiles: 8, files: [], cwd: A, declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora });
  const numeroB = io.carrilDeLaCopia(st, 'sess-dos', B).numero;
  io.writeAdhoc(st, numeroB, { reason: 'arreglo en B', maxFiles: 1, files: [enB], cwd: B, declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora });
  fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: 'sess-dos', ts: ahora })}\n`);
  const r = io.evaluate({ filePath: path.join(B, 'src', 'c.js'), sessionId: 'sess-dos', cwd: A, stateDir: st, installedRoots: [] });
  assert.strictEqual(r.verdict.kind, 'adhoc-cap', r.message);
  // (en Windows el cartel escribe la carpeta `C:/…`)
  assert.ok(r.message.includes(`adhoc set '{"reason":"<qué y por qué>","maxFiles":<N>}' --repo "${enBash(B)}"`), r.message);
  // con un solo carril, como siempre: sin --repo
  io.borrarCarril(st, 'sess-dos');
  const uno = io.evaluate({ filePath: path.join(B, 'src', 'c.js'), sessionId: 'sess-dos', cwd: A, stateDir: st, installedRoots: [] });
  assert.strictEqual(uno.verdict.kind, 'adhoc-cap', uno.message);
  assert.doesNotMatch(uno.message, /--repo/);
});

// Un nombre que el lector de guiones busca en el código se busca tal cual: ni un punto ni una barra invertida suyos
// cambian lo que se busca
test('LectorDeGuiones_NombreConSignosDeExpresion_SeBuscaTalCual (T-1937)', () => {
  const W = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));
  assert.strictEqual(W.vecesAsignado('axb = 1\n', 'a.b'), 0);
  assert.strictEqual(W.vecesAsignado('a.b = 1\n', 'a.b'), 1);
  assert.strictEqual(W.vecesAsignado('a\\ = 1\n', 'a\\'), 1);
  assert.strictEqual(W.vecesAsignado('a = 1\n', 'a\\'), 0);
});

// En Windows, un destino con unidad (`C:/…`, o `/c/…` como lo escribe el bash de Git) y una variable de un `for` se
// busca desde la raíz de su unidad, como en Mac desde `/`, y alcanza el control que escribe (T-2159). Lo que alcanza sólo
// archivos comunes sigue pasando
test('harness: un destino absoluto con unidad y una variable de un for alcanza la ruta grave (T-2159)', () => {
  const tcg = tcgDeMentira('harness-repo.js');
  const clon = repoGit(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon'));
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['scripts/lib/signatures.js', 'docs/a.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), 'a\n');
  }
  const consola = (command) => enHijo(tcg, `const b=require(${JSON.stringify(path.join(SCRIPTS, 'on-bash-write-gate.js'))});const r=b.handle({tool_name:'Bash',session_id:'s-u',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`, [clon, command]);
  // el clon como lo escribe bash: en Windows `C:/Users/…` y `/c/Users/…`; en Mac y Linux, la ruta de siempre
  const conBarras = clon.split('\\').join('/');
  const formas = process.platform === 'win32' ? [conBarras, conBarras.replace(/^([A-Za-z]):/, (x, l) => `/${l.toLowerCase()}`)] : [clon];
  // cada comando con lo que contestó el freno, y todos los distintos de lo esperado juntos en un solo error
  const distintos = [];
  for (const c of formas) {
    const arriba = path.posix.dirname(c);
    const frenan = [`for r in clon; do echo x >> ${arriba}/$r/scripts/lib/signatures.js; done`,
      `for r in clon; do echo x >> "${arriba}/$r/scripts/lib/signatures.js"; done`];
    if (c.startsWith('/')) frenan.push(`for d in ${c.slice(1)}/scripts/lib; do echo x >> /$d/signatures.js; done`);
    for (const cmd of frenan) {
      const r = consola(cmd);
      if (!/RUTA DE RIESGO ALTO DEL ARNÉS/.test(r.block || '')) distintos.push(`frena: ${cmd} → ${r.pasa ? 'pasa' : String(r.block).trim().split('\n')[0]}`);
    }
    const comun = `for r in clon; do echo x >> ${arriba}/$r/docs/a.md; done`;
    const r = consola(comun);
    if (!r.pasa) distintos.push(`pasa: ${comun} → ${String(r.block).trim().split('\n')[0]}`);
  }
  assert.deepStrictEqual(distintos, [], `process.cwd()=${process.cwd()}`);
});
