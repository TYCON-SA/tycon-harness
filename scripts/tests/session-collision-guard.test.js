'use strict';
// stable-data: los repos de juguete sólo se inicializan (git init), nunca se commitea en ellos; las horas son las de las transcripciones recién escritas.
// session-collision-guard.test.js — which live sessions count as "on this same checkout". A session's transcript folder
// is named after its cwd, so a sibling checkout whose name starts like this one (`…/harness-maintainers--wt-X` next to
// `…/harness-maintainers`) shares the folder-name prefix. What decides is the cwd the transcript recorded; a transcript
// without a readable cwd still counts by its folder. Each case runs the real hook with a toy HOME and toy git repos.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const NA = require('./lib/no-access.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'session-collision-guard.js');

function toy() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scg-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  return { root, home };
}
function repo(t, name) {
  const d = path.join(t.root, name);
  fs.mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', d]);
  return d;
}
// A transcript as Claude Code writes it: in the folder named after `folderOf`, with `cwd` in its first line (or none).
function transcript(t, folderOf, id, cwd) {
  const dir = path.join(t.home, '.claude', 'projects', folderOf.replace(/[/\\:]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const first = { type: 'user', ...(cwd ? { cwd } : {}), message: { role: 'user', content: `pedido de ${id}` } };
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${JSON.stringify(first)}\n`);
}
function run(t, event, cwd, extra = {}) {
  const env = { ...process.env, HOME: t.home, USERPROFILE: t.home };
  for (const k of ['TYCON_SESSION_GUARD', 'TYCON_SESSION_GUARD_MIN', 'TYCON_HOME']) delete env[k];
  const payload = { hook_event_name: event, cwd, session_id: 'la-mia', ...extra };
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), cwd, env, encoding: 'utf8', timeout: 20000 });
}
// quién ve el aviso de llegada: su texto, o vacío si no hay otra
function aviso(t, cwd, extra) {
  const r = run(t, 'SessionStart', cwd, extra);
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

test('T5 Choque_PuestoConPrefijoComun_NoEsElMismoCheckout @story-8.274 @ac-7 @ac-9: la sesión de un puesto no cuenta en el checkout; una sin cwd legible cuenta por la carpeta', () => {
  // 🔴 mutación: volver a contar por el prefijo de la carpeta sin mirar el cwd (avisa por la sesión del puesto), o
  // dejar de contar la transcripción sin cwd (la última parte deja de avisar)
  const t = toy();
  const checkout = repo(t, 'harness-maintainers');
  const puesto = repo(t, 'harness-maintainers--wt-X');
  transcript(t, puesto, 'aaaa1111-del-puesto', puesto);
  assert.strictEqual(aviso(t, checkout), '');
  // el puesto, en su carpeta, sí ve a su propia sesión
  assert.match(aviso(t, puesto), /aaaa1111/);
  // sin cwd legible no se sabe de dónde es: cuenta por la carpeta, como siempre
  transcript(t, puesto, 'bbbb2222-sin-cwd', null);
  const sinCwd = aviso(t, checkout);
  assert.match(sinCwd, /bbbb2222/);
  assert.doesNotMatch(sinCwd, /aaaa1111/, 'la del puesto sigue sin contar');
});

test('T5b Choque_SesionQueSeMudoAUnPuesto_CuentaDondeEstaAhora @story-8.274 @ac-9: manda el último cwd de la transcripción, no el primero', () => {
  // 🔴 mutación: leer sólo el primer cwd (la sesión que arrancó en el checkout y se mudó al puesto deja de contar ahí, y
  // sigue contando en el checkout donde ya no trabaja). Caso del pase adversarial: así quedan las transcripciones de
  // las sesiones que entran a un worktree después de arrancar.
  const t = toy();
  const checkout = repo(t, 'harness-maintainers');
  const puesto = repo(t, 'harness-maintainers--wt-Z');
  const dir = path.join(t.home, '.claude', 'projects', puesto.replace(/[/\\:]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const linea = (cwd) => `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'seguimos' } })}\n`;
  fs.writeFileSync(path.join(dir, 'iiii9999-mudada.jsonl'), linea(checkout) + linea(checkout) + linea(puesto));
  assert.match(aviso(t, puesto), /iiii9999/);
  assert.strictEqual(aviso(t, checkout), '', 'en el checkout ya no trabaja');
});

test('T6 Choque_MismoCheckoutOSubcarpeta_SigueAvisando @story-8.274 @ac-8: otra sesión en el mismo checkout o en una subcarpeta se avisa', () => {
  // 🔴 mutación: comparar el cwd por igualdad sola (la subcarpeta deja de contar)
  const t = toy();
  const checkout = repo(t, 'harness-maintainers');
  transcript(t, checkout, 'cccc3333-misma', checkout);
  const misma = aviso(t, checkout);
  assert.match(misma, /ya hay 1 otra\(s\) sesión\(es\) viva\(s\) sobre este mismo checkout/);
  assert.match(misma, /cccc3333/);

  const t2 = toy();
  const c2 = repo(t2, 'harness-maintainers');
  const sub = path.join(c2, 'scripts');
  fs.mkdirSync(sub);
  transcript(t2, sub, 'dddd4444-subcarpeta', sub);
  assert.match(aviso(t2, c2), /dddd4444/);

  // Codex no ordena por carpeta: la de la propia transcripción mezcla repos y el cwd va en el `payload` del arranque.
  // 🔴 mutación: leer sólo el `cwd` de primer nivel (la de Codex deja de contar)
  const t3 = toy();
  const c3 = repo(t3, 'harness-maintainers');
  const otro = repo(t3, 'harness-maintainers--wt-Y');
  const mezcla = path.join(t3.root, 'codex-sessions');
  fs.mkdirSync(mezcla);
  const meta = (cwd) => `${JSON.stringify({ type: 'session_meta', payload: { cwd } })}\n`;
  fs.writeFileSync(path.join(mezcla, 'la-mia.jsonl'), meta(c3));
  fs.writeFileSync(path.join(mezcla, 'ffff6666-codex-aca.jsonl'), meta(c3));
  fs.writeFileSync(path.join(mezcla, 'gggg7777-codex-puesto.jsonl'), meta(otro));
  const codex = aviso(t3, c3, { transcript_path: path.join(mezcla, 'la-mia.jsonl') });
  assert.match(codex, /ffff6666/);
  assert.doesNotMatch(codex, /gggg7777/);
  // sin cwd legible no se sabe de dónde es: cuenta también en la carpeta que mezcla repos (callarla no avisaría nunca)
  // 🔴 mutación: descartar la transcripción sin cwd en la carpeta mezclada
  fs.writeFileSync(path.join(mezcla, 'hhhh8888-codex-sin-cwd.jsonl'), '{"type":"otra cosa"}\n');
  assert.match(aviso(t3, c3, { transcript_path: path.join(mezcla, 'la-mia.jsonl') }), /hhhh8888/);
});

test('T7 Choque_ClaveQueEmpiezaIgual_NoCuenta @story-8.274 @ac-9: …/repo no ve a una sesión de …/repo-otro', () => {
  // 🔴 mutación: aceptar el cwd como prefijo sin el separador (`…/repo-otro` empieza con `…/repo`)
  const t = toy();
  const r1 = repo(t, 'repo');
  const otro = repo(t, 'repo-otro');
  transcript(t, otro, 'eeee5555-otro', otro);
  assert.strictEqual(aviso(t, r1), '');
  assert.match(aviso(t, otro), /eeee5555/, 'en su propio repo sí cuenta');
});

test('Choque_ElFrenoDeGitYaNoExiste_OtroEventoNoHaceNada: un registro viejo de PreToolUse sale 0 y mudo, con otra sesión viva', () => {
  // 🔴 mutación: atender un evento que no es la apertura (una máquina con el registro viejo del freno volvería a frenar)
  const t = toy();
  const checkout = repo(t, 'producto');
  transcript(t, checkout, 'cccc3333-otra', checkout);
  assert.match(aviso(t, checkout), /cccc3333/);
  const r = run(t, 'PreToolUse', checkout, { tool_name: 'Bash', tool_input: { command: 'git commit -m algo' } });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', '']);
});

// ── el aviso de llegada: siempre registrado, ve subagentes y marcadores, y pide decírselo a la persona ──

const STATE = (t) => path.join(t.home, '.claude', '.tycon-pipeline');
function marcador(t, sid, fields) {
  const dir = path.join(STATE(t), 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ sessionId: sid, storyId: '9.1', stepsPending: ['plan'], lastTouch: new Date().toISOString(), ...fields }));
}
const viejo = (file, min) => { const w = new Date(Date.now() - min * 60000); fs.utimesSync(file, w, w); };

test('SG-A1 SessionStart_Warns_AndAsksToTellPerson @story-8.292 @ac-8', () => {
  // 🔴 mutación: sacar el cierre «Decile a la persona…», el consejo de la copia propia, o volver a prometer el freno
  const t = toy();
  const checkout = repo(t, 'producto');
  transcript(t, checkout, 'aaaa1111-otra', checkout);
  marcador(t, 'aaaa1111-otra', { storyId: '7.7', repoPath: checkout });
  const fuera = run(t, 'SessionStart', checkout);
  assert.strictEqual(fuera.status, 0, fuera.stderr);
  assert.match(fuera.stdout, /aaaa1111/);
  assert.match(fuera.stdout, /historia 7\.7/);
  assert.match(fuera.stdout, /pedido de aaaa1111-otra/);
  assert.match(fuera.stdout, /start.*propia copia/);
  assert.match(fuera.stdout, /Decile a la persona en una línea que hay otra sesión en este checkout/);
  assert.doesNotMatch(fuera.stdout, /este freno te va a parar/);
  // dentro del arnés, el consejo de siempre: una sola sesión toca git
  const arnes = repo(t, 'tycon-harness');
  transcript(t, arnes, 'bbbb2222-otra', arnes);
  const dentro = run(t, 'SessionStart', arnes);
  assert.match(dentro.stdout, /UNA sola sesión toca git/);
  assert.doesNotMatch(dentro.stdout, /propia copia/);
  assert.match(dentro.stdout, /Decile a la persona/);
});

test('SG-A2 HooksList_SessionStartAlways_NoBrake @story-8.292 @ac-9', () => {
  // 🔴 mutación: dejar el SessionStart como opt-in, volver a registrar el freno, o poner el guion entre los superados (el
  // instalador sacaría también el aviso)
  const ROOT = path.join(__dirname, '..', '..');
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
  const filas = list.hooks.filter((h) => h.spec === '@tcg:session-collision-guard.js');
  assert.deepStrictEqual(filas.map((h) => [h.event, h.when]), [['SessionStart', 'always']]);
  assert.ok(!list.superseded.some((x) => /session-collision-guard/.test(x)), 'el guion sigue vivo');
  const t = toy();
  // con la variable en 0 el aviso, registrado, sale mudo
  const checkout = repo(t, 'producto');
  transcript(t, checkout, 'cccc3333-otra', checkout);
  const env = { ...process.env, HOME: t.home, USERPROFILE: t.home, TYCON_SESSION_GUARD: '0' };
  const mudo = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: checkout, session_id: 'la-mia' }), cwd: checkout, env, encoding: 'utf8' });
  assert.strictEqual(mudo.status, 0);
  assert.strictEqual(mudo.stdout, '');
  // el lado Codex lo declara
  const codex = fs.readFileSync(path.join(ROOT, 'adapters', 'codex', 'hooks.json'), 'utf8');
  assert.match(codex, /8\.292/);
});

test('SG-A3 SessionStart_SubagentOrMarker_Detected @story-8.292 @ac-10', () => {
  // 🔴 mutación: mirar sólo la transcripción principal (los dos huecos de hoy)
  const t = toy();
  const checkout = repo(t, 'producto');
  const dir = path.join(t.home, '.claude', 'projects', checkout.replace(/[/\\:]/g, '-'));
  transcript(t, checkout, 'dddd4444-quieta', checkout);
  viejo(path.join(dir, 'dddd4444-quieta.jsonl'), 10);
  const sub = path.join(dir, 'dddd4444-quieta', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-x.jsonl'), '{}\n');
  viejo(path.join(sub, 'agent-x.jsonl'), 1);
  const porSub = run(t, 'SessionStart', checkout);
  assert.match(porSub.stdout, /dddd4444/, porSub.stdout);

  const t2 = toy();
  const c2 = repo(t2, 'producto');
  marcador(t2, 'eeee5555-marcador', { storyId: '3.3', repoPath: c2 });
  const porMarcador = run(t2, 'SessionStart', c2);
  assert.match(porMarcador.stdout, /eeee5555/, porMarcador.stdout);
  assert.match(porMarcador.stdout, /3\.3/);
});

// las dos carpetas tienen que seguir siendo carpetas: un archivo en su lugar (ENOTDIR) es «no hay», no «no pude mirar».
// Se niegan con los permisos, que no frenan como root ni como administrador con el privilegio de respaldo
test('SG-A4 SessionStart_Unreadable_SaysSo @story-8.292 @ac-11', { skip: !NA.frenan() && NA.SIN_FRENO }, () => {
  // 🔴 mutación: callar cuando no pudo mirar, o frenar la apertura
  const t = toy();
  const checkout = repo(t, 'producto');
  const projects = path.join(t.home, '.claude', 'projects');
  const active = path.join(STATE(t), 'active');
  fs.mkdirSync(active, { recursive: true });
  NA.sinLecturaPorPermiso(projects);
  NA.sinLecturaPorPermiso(active);
  try {
    const r = run(t, 'SessionStart', checkout);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /no pude ver si hay otra sesión en este checkout/);
  } finally { NA.devolver(projects); NA.devolver(active); }
});
