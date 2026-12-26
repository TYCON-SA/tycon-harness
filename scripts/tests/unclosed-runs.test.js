'use strict';
// unclosed-runs.test.js — a pipeline run whose marker vanished without its close still reaches the mailbox, marked
// «sin cerrar», built only from what its run dir and this machine's gates.log hold. Homes, sessions, repos and logs are
// toys in temporary folders; no network.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const U = require(path.join(ROOT, 'scripts', 'metrics', 'unclosed-runs.js'));
const NOTICE = path.join(ROOT, 'scripts', 'hooks', 'unclosed-runs-notice.js');

const NOW = Date.parse('2026-10-20T12:00:00Z');
const H = 3600 * 1000;
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ID = ['-c', 'user.name=t', '-c', `user.email=t${'@'}acme.example`, '-c', 'maintenance.auto=false'];
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14);

// A toy machine: a home with its sessions folder and its harness state folder.
const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
function machine() {
  const home = tmp('ucr-home-');
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'timing-history'), { recursive: true });
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  return { home, state, projects: path.join(home, '.claude', 'projects') };
}
// A repo with one commit; `ignored` puts .advisors/pipeline-runs/ in its .gitignore, as some products do.
function repo(m, name, { ignored = false } = {}) {
  const dir = path.join(tmp('ucr-repos-'), name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(dir, '.gitignore'), ignored ? '.advisors/pipeline-runs/\n' : 'node_modules/\n');
  execFileSync('git', ['-C', dir, ...ID, 'add', '-A']);
  execFileSync('git', ['-C', dir, ...ID, 'commit', '-qm', 'x'], { env: { ...process.env, GIT_AUTHOR_DATE: '2026-10-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T00:00:00Z' } });
  return dir;
}
// A session of this person whose cwd is the repo. The session folder gets a name that does not look like a temporary
// one (the reader skips those by name before opening them); the cwd inside is the real one.
function session(m, cwd, sid) {
  const d = path.join(m.projects, `-Users-toy-${sid}`);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${sid}.jsonl`), `${JSON.stringify({ type: 'user', cwd, sessionId: sid })}\n`);
}
// A run dir `<key>-<UTC stamp>` started `hoursAgo` before NOW, with optional files; `commit` adds it to git.
function runDir(r, key, hoursAgo, files = {}, { commit = false } = {}) {
  const name = `${key}-${stamp(NOW - hoursAgo * H)}`;
  const dir = path.join(r, '.advisors', 'pipeline-runs', name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  if (!Object.keys(files).length) fs.writeFileSync(path.join(dir, 'approvals.jsonl'), '');
  if (commit) {
    execFileSync('git', ['-C', r, ...ID, 'add', '-f', '.advisors']);
    execFileSync('git', ['-C', r, ...ID, 'commit', '-qm', 'run'], { env: { ...process.env, GIT_AUTHOR_DATE: '2026-10-02T00:00:00Z', GIT_COMMITTER_DATE: '2026-10-02T00:00:00Z' } });
  }
  return name;
}
function gate(m, r, key, sid, hoursAgo, extra = {}) {
  fs.appendFileSync(path.join(m.state, 'gates.log'), `${JSON.stringify({ ts: new Date(NOW - hoursAgo * H).toISOString(), sessionId: sid, repoPath: r, storyPath: path.join(r, 'specs', `story-${key}-algo.md`), check: 'build', status: 'green', ...extra })}\n`);
}
// the toy repos live in the system temp folder, which the session reader leaves out: a different «temp» for the tests
const opts = (m) => ({ home: m.home, stateDir: m.state, projectsDir: m.projects, now: NOW, tmp: path.join(m.home, 'otra-temporal') });
const envOf = (m, extra = {}) => ({ ...process.env, HOME: m.home, USERPROFILE: m.home, TMPDIR: path.join(m.home, 'otra-temporal'), TEMP: path.join(m.home, 'otra-temporal'), TMP: path.join(m.home, 'otra-temporal'), TYCON_UNCLOSED_NOW: new Date(NOW).toISOString(), ...extra });

test('T1 Encuentra_SoloLasSinCerrar @story-2.67 @ac-1: sólo las de esta máquina, sin cierre, sin marcador vivo y de más de 24 h', () => {
  const m = machine();
  const ign = repo(m, 'ignora', { ignored: true });
  const com = repo(m, 'commitea');
  session(m, ign, 's-1'); session(m, com, 's-2');
  const a = runDir(ign, '5.1', 48);                              // ignored by git, no gates: this machine's
  const b = runDir(com, '5.2', 30, {}, { commit: true }); gate(m, com, '5.2', 's-2', 29);   // committed, with gates
  runDir(com, '5.3', 30, {}, { commit: true });                 // committed, no gates: came by merge
  const d = runDir(ign, '5.4', 40);                             // has a close
  fs.writeFileSync(path.join(m.state, 'timing-history', '5.4-x.json'), JSON.stringify({ archivedAt: 'x', marker: { storyId: '5.4', startedAt: new Date(NOW - 40 * H + 60000).toISOString() } }));
  runDir(ign, '5.5', 30);                                       // live marker
  fs.writeFileSync(path.join(m.state, 'active', 's-9.json'), JSON.stringify({ sessionId: 's-9', storyId: '5.5', repoPath: ign }));
  runDir(ign, '5.6', 2);                                        // too young
  const r = U.findUnclosed(opts(m));
  assert.deepStrictEqual(r.runs.map((x) => x.name).sort(), [a, b].sort(), JSON.stringify(r));
  assert.ok(d);
  // what cannot be read is never «absent»: an unreadable close keeps its story undecided, an unreadable marker stops
  // everything, a bad date is not a date; each one is said
  fs.writeFileSync(path.join(m.state, 'timing-history', '5.1-roto.json'), '{ esto no es json');
  const r2 = U.findUnclosed(opts(m));
  assert.ok(!r2.runs.some((x) => x.key === '5.1'), 'con un cierre ilegible de la 5.1, no se toma');
  assert.ok(r2.problems.some((p) => /cierre ilegible.*5\.1/.test(p)), r2.problems.join('\n'));
  fs.writeFileSync(path.join(m.state, 'active', 'roto.json'), '{ roto');
  const r3 = U.findUnclosed(opts(m));
  assert.deepStrictEqual(r3.runs, []);
  assert.ok(r3.problems.some((p) => /marcador ilegible/.test(p)), r3.problems.join('\n'));
  fs.mkdirSync(path.join(ign, '.advisors', 'pipeline-runs', '5.7-20261332000000'));
  fs.rmSync(path.join(m.state, 'active', 'roto.json'));
  assert.ok(!U.findUnclosed(opts(m)).runs.some((x) => x.key === '5.7'), 'el mes 13 no es una fecha');
});

test('T2 Volcado_NoInventa @story-2.67 @ac-2: trae lo del run dir y del gates.log; lo que falta, «no medido» con motivo', () => {
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  const findings = [{ rule_id: 'TEST-W4', severity: 'WARNING', disposition: 'fixed' }];
  const name = runDir(r, '5.1', 48, { 'findings.json': findings });
  gate(m, r, '5.1', 's-77', 47);
  const [run] = U.findUnclosed(opts(m)).runs;
  const d = U.buildDump(run);
  assert.strictEqual(d.sinCerrar, true);
  assert.strictEqual(d.marker.storyId, '5.1');
  assert.strictEqual(d.marker.sessionId, 's-77');
  assert.strictEqual(d.marker.startedAt, new Date(NOW - 48 * H).toISOString().replace(/\.\d{3}Z$/, '.000Z'));
  assert.deepStrictEqual(d.hallazgos, findings);
  assert.strictEqual(d.gates.length, 1);
  for (const k of ['pasos', 'consumo', 'costo', 'revisores']) {
    assert.strictEqual(d.no_medido[k] && typeof d.no_medido[k], 'string', k);
  }
  assert.ok(!('stepTimings' in d.marker), 'sin pasos inventados');
  // without gates: its own id, said as such
  const n = machine();
  const r2 = repo(n, 'y', { ignored: true });
  session(n, r2, 's-1');
  runDir(r2, '5.2', 48);
  const d2 = U.buildDump(U.findUnclosed(opts(n)).runs[0]);
  assert.match(d2.marker.sessionId, /^sin-cerrar-[0-9a-f]{12}$/);
  assert.match(d2.no_medido.sesion, /gates\.log/);
  assert.match(d2.no_medido.gates, /gates\.log/, 'sin renglones: «no medido» con motivo, no una lista vacía muda');
  // only the closed list of fields leaves the machine: no free text from the run dir
  const p = machine();
  const r3 = repo(p, 'z', { ignored: true });
  session(p, r3, 's-1');
  runDir(r3, '5.3', 48, {
    'findings.json': [{ rule_id: 'SEC-W8', severity: 'WARNING', disposition: 'fixed', reason: 'texto libre que no sale' }],
    'approvals.jsonl': `${JSON.stringify({ quote: 'Firmo el plan', by: 'una persona' })}\n`,
    'review-roster.json': { reviewers: [{ agent: 'tycon-story-validator', model: 'haiku' }] },
  });
  gate(p, r3, '5.3', 's-1', 47, { reason: 'otro texto libre' });
  gate(p, r3, '5.3', 's-otra', 46);
  const d3 = U.buildDump(U.findUnclosed(opts(p)).runs[0]);
  assert.deepStrictEqual(d3.hallazgos, [{ rule_id: 'SEC-W8', severity: 'WARNING', disposition: 'fixed' }]);
  // las firmas salen del registro común, no de approvals.jsonl; ni la cuenta ni su ausencia se anotan
  assert.ok(!('aprobaciones' in d3), 'ya no sube la cuenta de approvals.jsonl');
  assert.ok(!('aprobaciones' in d3.no_medido), JSON.stringify(d3.no_medido));
  assert.ok(d3.firmas && typeof d3.firmas.estado === 'string', JSON.stringify(d3.firmas));
  assert.deepStrictEqual(d3.revisores, ['tycon-story-validator']);
  assert.ok(d3.gates.every((g) => g.sessionId === d3.marker.sessionId && !('reason' in g)), JSON.stringify(d3.gates));
  assert.ok(name);
});

test('T3 Volcado_UnaVez @story-2.67 @ac-2 @ac-3: un segundo pase no duplica', () => {
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  runDir(r, '5.1', 48);
  const dest = path.join(m.state, 'timing-history');
  const first = U.materialize({ ...opts(m), dest });
  assert.strictEqual(first.written.length, 1);
  assert.match(path.basename(first.written[0]), /^5\.1-\d{14}-sin-cerrar\.json$/);
  const second = U.materialize({ ...opts(m), dest });
  assert.strictEqual(second.written.length, 0);
  // and its own volcado no longer counts as «without a close» for the finder
  assert.strictEqual(U.findUnclosed(opts(m)).runs.length, 0);
});

test('T4 Upload_LasCuenta @story-2.67 @ac-3: upload-runs deja los volcados antes de contar lo que sube', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js'), 'utf8');
  const sub = src.slice(src.indexOf('async function subir('));
  const llama = sub.indexOf('prepararSinCerrar(');
  assert.ok(llama > 0, 'subir llama a prepararSinCerrar');
  assert.ok(llama < sub.indexOf('res.a_subir = pendientes.length'), 'antes de contar');
  const UP = require(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js'));
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  runDir(r, '5.1', 48);
  const dest = path.join(m.state, 'timing-history');
  const out = UP.prepararSinCerrar({ ...opts(m), origen: dest, log: () => {} });
  assert.strictEqual(out.written.length, 1);
  assert.ok(fs.readdirSync(dest).some((f) => /-sin-cerrar\.json$/.test(f)));
});

test('T5 Vista_DiceSinCerrar @story-2.67 @ac-4: la vista de ejecuciones marca «sin cerrar» en la fila y en el detalle', () => {
  // the real view, over a folder with one «sin cerrar» volcado built by the collector
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  runDir(r, '5.1', 48);
  gate(m, r, '5.1', 's-77', 47);
  const runs = tmp('ucr-runs-');
  U.materialize({ ...opts(m), dest: runs });
  const V = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
  const M = V.modelo(runs, { sinHilos: true });
  assert.strictEqual(M.corridas.length, 1, JSON.stringify(M).slice(0, 400));
  assert.strictEqual(M.corridas[0].sin_cerrar, true);
  const html = V.render(M);
  assert.match(html, /<span class="parcial"[^>]*>sin cerrar<\/span>/, 'la fila');
  // el detalle lo arma el navegador con los textos que la página le pasa: la pieza y su texto
  assert.match(html, /◆<\/span>' \+ T\('sinCerrar'\)/, 'el detalle');
  assert.match(html, /"sinCerrar":"sin cerrar"/, 'el texto del detalle');
});

test('T6 Aviso_UnaVezPorDia @story-2.67 @ac-5: un renglón al arrancar; después calla; apagado calla', () => {
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  runDir(r, '5.1', 48);
  fs.mkdirSync(path.join(m.home, 'otra-temporal'), { recursive: true });
  const env = envOf(m);
  const run = (e) => spawnSync(process.execPath, [NOTICE], { env: e, encoding: 'utf8', input: '{}' });
  const first = run(env);
  assert.strictEqual(first.status, 0, first.stderr);
  assert.match(first.stdout, /1 ejecución\(es\) del pipeline quedaron sin cerrar.*5\.1/);
  assert.match(first.stdout, /se suben al buzón marcadas «sin cerrar»/);
  assert.strictEqual(run(env).stdout.trim(), '', 'el mismo día calla');
  const off = machine();
  const r2 = repo(off, 'x', { ignored: true });
  session(off, r2, 's-1');
  runDir(r2, '5.1', 48);
  fs.mkdirSync(path.join(off.home, 'otra-temporal'), { recursive: true });
  assert.strictEqual(run(envOf(off, { TYCON_UNCLOSED_NOTICE: '0' })).stdout.trim(), '');
});

test('T7 Aviso_SinNadaCalla @story-2.67 @ac-5: sin ejecuciones sin cerrar no dice nada', () => {
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  fs.mkdirSync(path.join(m.home, 'otra-temporal'), { recursive: true });
  const out = spawnSync(process.execPath, [NOTICE], { env: envOf(m), encoding: 'utf8', input: '{}' });
  assert.strictEqual(out.status, 0, out.stderr);
  assert.strictEqual(out.stdout.trim(), '');
  // with something it could not read, it says so instead of keeping quiet
  fs.writeFileSync(path.join(m.state, 'active', 'roto.json'), '{ roto');
  const partial = spawnSync(process.execPath, [NOTICE], { env: envOf(m, { TYCON_UNCLOSED_NOW: new Date(NOW + 30 * H).toISOString() }), encoding: 'utf8', input: '{}' });
  assert.match(partial.stdout, /No pude mirar del todo.*marcador ilegible/);
});

test('T8 Encuentra_ConMayusculasYUnidad @story-2.67 @ac-6: rutas de Windows se comparan sin distinguir mayúsculas', () => {
  assert.strictEqual(U.sameRepo('D:\\Repos\\Acme\\Plugin', 'd:\\repos\\acme\\plugin', 'win32'), true);
  assert.strictEqual(U.sameRepo('/Repos/Acme', '/repos/acme', 'linux'), false);
  assert.strictEqual(U.sameRepo('D:\\Repos\\Acme\\', 'D:\\Repos\\Acme', 'win32'), true);
});

test('T26 Subida_SinCerrar_Abandonada @story-8.93 @ac-14: sube como abandonada; en deuda, conserva la deuda y su motivo', () => {
  const m = machine();
  const r = repo(m, 'x', { ignored: true });
  session(m, r, 's-1');
  runDir(r, '5.1', 48);
  gate(m, r, '5.1', 's-77', 47);
  const d = U.buildDump(U.findUnclosed(opts(m)).runs[0]);
  assert.deepStrictEqual(d.marker.cierre, { estado: 'abandonada', via: 'subida', motivo: 'sesión sin cerrar' });
  // la sesión estaba en deuda cuando murió: gana abandonada, y la deuda viaja
  const m2 = machine();
  const r2 = repo(m2, 'y', { ignored: true });
  session(m2, r2, 's-2');
  runDir(r2, '6.1', 48);
  gate(m2, r2, '6.1', 's-88', 47);
  gate(m2, r2, '6.1', 's-88', 46, { name: 'close-as-debt', deuda: 'DEF-6.1-x', motivo: 'sin versión compatible' });
  const d2 = U.buildDump(U.findUnclosed(opts(m2)).runs[0]);
  assert.deepStrictEqual(d2.marker.cierre, { estado: 'abandonada', via: 'subida', motivo: 'sin versión compatible', deuda: 'DEF-6.1-x' });
  // el texto que escribió el agente sube saneado: sin rutas ni credenciales
  const m3 = machine();
  const r3 = repo(m3, 'z', { ignored: true });
  session(m3, r3, 's-3');
  runDir(r3, '6.2', 48);
  gate(m3, r3, '6.2', 's-99', 47);
  gate(m3, r3, '6.2', 's-99', 46, { name: 'close-as-debt', deuda: 'DEF-6.2-x', motivo: 'falla en /Users/dev/Clientes/AcmeSA/app.ts con Bearer abc123' });
  const d3 = U.buildDump(U.findUnclosed(opts(m3)).runs[0]);
  assert.doesNotMatch(d3.marker.cierre.motivo, /AcmeSA|abc123/, d3.marker.cierre.motivo);
  // y la subida lo lleva tal cual: el volcado que deja para subir trae el cierre
  const UP = require(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js'));
  const dest = path.join(m2.state, 'timing-history');
  UP.prepararSinCerrar({ ...opts(m2), origen: dest, log: () => {} });
  const f = fs.readdirSync(dest).find((x) => /-sin-cerrar\.json$/.test(x));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dest, f), 'utf8')).marker.cierre.estado, 'abandonada');
});

// Un volcado de cierre de juguete, como lo deja `marker.js clear`.
function volcado(dir, nombre, marker) {
  fs.writeFileSync(path.join(dir, `${nombre}.json`), JSON.stringify({ archivedAt: '2026-10-19T12:00:00Z', marker: {
    sessionId: `s-${nombre}`, storyId: nombre, repoPath: '/repos/acme', startedAt: '2026-10-19T10:00:00Z', lastTouch: '2026-10-19T11:00:00Z', ...marker,
  }, gates: [] }));
}

test('T27 Tablero_SoloCompletaCuenta @story-8.93 @ac-14: sólo una ejecución completa cuenta como terminada', () => {
  const dir = tmp('ucr-tablero-');
  const hechos = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'live-check', 'prepare-commit'];
  for (const [n, estado] of [['9.1', 'completa'], ['9.2', 'deuda'], ['9.3', 'abortada'], ['9.4', 'abandonada']]) {
    volcado(dir, n, { stepScheme: 2, stepsCompleted: hechos, stepsPending: [], cierre: { estado, at: '2026-10-19T11:00:00Z' } });
  }
  const V = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
  const M = V.modelo(dir, { sinHilos: true });
  assert.strictEqual(M.corridas.length, 4, JSON.stringify(M.corridas.map((c) => c.story)));
  assert.strictEqual(M.corridas.filter((c) => c.terminada).length, 1);
  assert.deepStrictEqual(M.corridas.filter((c) => c.terminada).map((c) => c.cierre), ['completa']);
  assert.strictEqual(M.corridas.filter((c) => c.llego_al_final).length, 1, 'llegó al final = terminó completa');
  assert.match(V.render(M), /Llegaron al final:<\/b> 1 /);
});

test('T28 Tablero_VolcadoViejo_Incompleta @story-8.93 @ac-14: un volcado sin cierre, archivado con pasos pendientes, sale incompleta', () => {
  const dir = tmp('ucr-viejo-');
  volcado(dir, '7.1', { stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8] });
  volcado(dir, '7.2', { stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7, 8], stepsPending: [9] });
  const V = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
  const M = V.modelo(dir, { sinHilos: true });
  const por = Object.fromEntries(M.corridas.map((c) => [c.story, c]));
  assert.strictEqual(por['7.1'].cierre, 'incompleta');
  assert.strictEqual(por['7.1'].terminada, false);
  assert.strictEqual(por['7.2'].cierre, 'completa', 'el cierre de la historia, después del merge, no cuenta como pendiente');
});

test('T7 2.78-SinCerrar_MismaForma @story-2.78 @ac-7 @ac-13: las firmas de su sesión hasta su corrida siguiente, del registro común', (t) => {
  const { logPath } = require(path.join(ROOT, 'scripts', 'lib', 'signature-log.js'));
  const S = 'bbbbbbbb-0000-4000-8000-0000000000b7';
  const m = machine();
  const r = repo(m, 'firmas', { ignored: true });
  session(m, r, 's-1');
  runDir(r, '5.1', 48);
  gate(m, r, '5.1', S, 47);
  // un renglón de la misma sesión que no nombra ninguna story: no corta la ventana
  fs.appendFileSync(path.join(m.state, 'gates.log'), `${JSON.stringify({ ts: new Date(NOW - 45.5 * H).toISOString(), sessionId: S, repoPath: r, check: 'lint', status: 'green' })}\n`);
  // la corrida siguiente de la sesión: un renglón que nombra otra story
  gate(m, r, '5.9', S, 40);
  // un cierre ilegible de OTRA story: closesOf abre sólo los de la story de cada corrida
  fs.writeFileSync(path.join(m.state, 'timing-history', '5.9-roto.json'), '{ esto no es json');
  // otra corrida sin cerrar, sin renglones: su sesión no se conoce
  const n = machine();
  const r2 = repo(n, 'otra', { ignored: true });
  session(n, r2, 's-1');
  runDir(r2, '5.2', 48);

  const casa = tmp('ucr-firmas-');
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const log = logPath(casa);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const firma = (hoursAgo, reason) => JSON.stringify({ ts: new Date(NOW - hoursAgo * H).toISOString(), signature: 'extra-round', level: 1, covers: ['extra-round'],
    via: 'delegation', delegated: true, signer: 'coordinadora (sesión dddddddd-0000-4000-8000-0000000000d1)', ordered_by: 'dddddddd-0000-4000-8000-0000000000d1', target: S, machine: 'm', reason, source: 'pipeline.js' });
  fs.writeFileSync(log, [firma(46.5, `vuelta extra, ver ${path.join(os.homedir(), 'secreto.txt')}`), firma(45, 'después del renglón sin story'), firma(39, 'de la corrida siguiente')].join('\n') + '\n');

  const found = U.findUnclosed(opts(m));
  const runs = found.runs;
  assert.deepStrictEqual(runs.map((x) => x.key), ['5.1'], JSON.stringify(found));
  const d = U.buildDump(runs[0], { casasFirmas: [casa] });
  assert.strictEqual(d.firmas.estado, 'leido', JSON.stringify(d.firmas));
  // 🔴 Falla con (T-1138): con la casa en la carpeta temporal (la de las pruebas del empuje), el saneador tapa la ruta
  //    como «<carpeta temporal>», no como «<ruta>»: la prueba salía roja siempre ahí y verde corrida sola. Las dos tapan.
  assert.deepStrictEqual(d.firmas.lineas.map((l) => l.razon.replace(/<(ruta|carpeta temporal)>.*$/, '<ruta>')), ['vuelta extra, ver <ruta>', 'después del renglón sin story']);
  assert.ok(!JSON.stringify(d.firmas).includes(os.homedir()), 'saneada');
  assert.strictEqual(d.firmas.lineas[0].delegada, true);
  assert.ok(!('aprobaciones' in d) && !('aprobaciones' in d.no_medido));
  assert.ok(d.gates.every((g) => !('reason' in g) && !('motivo' in g)), 'los portones siguen sin motivos');

  // 🔴 Falla con (T-1138): con la máquina cargada, el git que dice que 5.2 nunca entró a git no contestaba a tiempo, la
  //    corrida quedaba afuera y esto daba «Cannot read properties of undefined». Si vuelve a pasar, el mensaje dice por qué.
  const found2 = U.findUnclosed(opts(n));
  assert.strictEqual(found2.runs.length, 1, JSON.stringify(found2));
  const d2 = U.buildDump(found2.runs[0], { casasFirmas: [casa] });
  assert.strictEqual(d2.firmas.estado, 'no_medido');
  assert.match(d2.firmas.motivo, /la sesión no se conoce/);
  assert.ok(!('aprobaciones' in d2) && !('aprobaciones' in d2.no_medido));
});

// 🔴 Falla con (F21-alto-2, recorrido del sitio real 3/12): con el número de la story repetido en el repo, el run dir se
//    llama `<tema>__<número>-<sello>` y su cierre se guarda con `storyId: <número>`, en `<número>-<fecha>.json`. El
//    buscador buscaba el cierre por la clave del run dir, no lo encontraba y subía una gemela «sin cerrar» vacía de
//    cada ejecución que sí cerró (fdpm-limites__006, rotacion-mensual__004…).
test('F21-2 ConTemaYNumero_ElCierreDelNumeroLaCierra', () => {
  const m = machine();
  const r = repo(m, 'forms', { ignored: true });
  session(m, r, 's-1');
  const cerrada = runDir(r, 'fdpm-limites__006', 40);
  const abierta = runDir(r, 'rotacion-mensual__006', 30);
  const start = NOW - 40 * H;
  fs.writeFileSync(path.join(m.state, 'timing-history', '006-2026-10-19T0000.json'), JSON.stringify({ archivedAt: 'x',
    marker: { storyId: '006', repoPath: r, startedAt: new Date(start + 152).toISOString(), runDir: path.join(r, '.advisors', 'pipeline-runs', cerrada) } }));
  const names = U.findUnclosed(opts(m)).runs.map((x) => x.name);
  assert.ok(!names.includes(cerrada), `la que cerró no sale «sin cerrar»: ${names}`);
  assert.ok(names.includes(abierta), 'el cierre de otro tema con el mismo número no cierra a ésta');
  // 🔴 Falla con: la ejecución viva de una carpeta `<tema>__<número>` (su marcador anota el número solo) que sale
  //    «sin cerrar» y sube como abandonada
  fs.writeFileSync(path.join(m.state, 'active', 's-1.json'), JSON.stringify({ sessionId: 's-1', storyId: '006', repoPath: r }));
  assert.ok(!U.findUnclosed(opts(m)).runs.map((x) => x.name).includes(abierta), 'la viva no sale «sin cerrar»');
});

// 🔴 Falla con (F21-alto-2): las gemelas que ya subieron siguen en el depósito; Ejecuciones las mostraba como otra
//    ejecución «sin cerrar». La que nombra el run dir de un cierre de la misma máquina es la misma corrida.
test('F21-2b Tablero_GemelaSinCerrarDeUnaCerrada_SeJunta', () => {
  const mb = tmp('ucr-buzon-');
  const maq = path.join(mb, 'macbook-de-ana');
  fs.mkdirSync(maq, { recursive: true });
  const carpeta = 'fdpm-limites__006-20261018200000';
  const t0 = '2026-10-18T20:00:00.152Z';
  fs.writeFileSync(path.join(maq, '006-2026-10-19T1239.json'), JSON.stringify({ archivedAt: '2026-10-19T12:39:00Z',
    marker: { sessionId: 'a38a', storyId: '006', repoPath: '/r/forms', startedAt: t0, runDir: `/r/forms/.advisors/pipeline-runs/${carpeta}`, cierre: { estado: 'completa' } } }));
  fs.writeFileSync(path.join(maq, `${carpeta}-sin-cerrar.json`), JSON.stringify({ sinCerrar: true, origen: { runDir: carpeta, porque: 'nunca entró a git' },
    marker: { sessionId: 'sin-cerrar-01ff', storyId: 'fdpm-limites__006', repoPath: '/r/forms', startedAt: '2026-10-18T20:00:00.000Z', cierre: { estado: 'abandonada' } } }));
  fs.writeFileSync(path.join(maq, 'rotacion__004-20261018200000-sin-cerrar.json'), JSON.stringify({ sinCerrar: true, origen: { runDir: 'rotacion__004-20261018200000' },
    marker: { sessionId: 'sin-cerrar-02aa', storyId: 'rotacion__004', repoPath: '/r/forms', startedAt: '2026-10-18T20:00:00.000Z', cierre: { estado: 'abandonada' } } }));
  const V = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
  const reg = V.leerRegistro(null, V.nombresDePasos().nombres, { buzon: mb, soloBuzon: true });
  assert.deepStrictEqual(reg.corridas.map((c) => c.story).sort(), ['006', 'rotacion__004'], 'la gemela se junta; la sin cerrar de verdad queda');
  assert.strictEqual(reg.duplicados, 1, 'y se cuenta como duplicado');
});

// 🔴 Falla con (F21-alto-3): el volcado sin cerrar no traía el repo real; el sitio nombraba la ejecución por la carpeta
//    del clon («th-tope», «hm-run-8203») y la listaba como un producto.
test('F21-3b Volcado_TraeElRepoReal', () => {
  const m = machine();
  const r = repo(m, 'th-tope', { ignored: true });
  execFileSync('git', ['-C', r, 'remote', 'add', 'origin', 'https://github.com/Equipo/tycon-harness.git']);
  session(m, r, 's-1');
  runDir(r, '8.181', 48);
  const d = U.buildDump(U.findUnclosed(opts(m)).runs[0]);
  assert.deepStrictEqual(d.repo && d.repo.remote, 'Equipo/tycon-harness');
});

// 🔴 Falla con (T-1138, 14/12): con la máquina cargada, el git que dice qué ejecuciones conoce un repo no contestaba
//    (no arrancaba o pasaba su tope), y sus ejecuciones sin renglones quedaban fuera por un apretón de la máquina. Un git
//    que no contestó se repite una vez; uno que contestó con error, no.
test('T1138 GitSinContestar_SeRepiteUnaVez', () => {
  const llamadas = [];
  const respuestas = [
    { status: null, error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }), stdout: '', stderr: '' },
    { status: 0, stdout: '.advisors/pipeline-runs/5.2-20261018120000/approvals.jsonl\0', stderr: '' },
  ];
  const spawn = (...args) => { llamadas.push(args); return respuestas[llamadas.length - 1]; };
  const problems = [];
  const names = U.__test.trackedRuns('/repo', problems, { git: spawn });
  assert.strictEqual(llamadas.length, 2, 'se le preguntó otra vez');
  assert.deepStrictEqual([...names], ['5.2-20261018120000']);
  assert.deepStrictEqual(problems, []);
  // un git que contestó con error no se repite, y se dice
  const otra = [];
  const noRepo = (...args) => { otra.push(args); return { status: 128, stdout: '', stderr: 'fatal: not a git repository\n' }; };
  assert.strictEqual(U.__test.trackedRuns('/repo', problems, { git: noRepo }), null);
  assert.strictEqual(otra.length, 1);
  assert.match(problems[0], /not a git repository/);
  // dos veces sin contestar: se dice, sin inventar la lista
  const problems2 = [];
  assert.strictEqual(U.__test.trackedRuns('/repo', problems2, { git: () => respuestas[0] }), null);
  assert.match(problems2[0], /ETIMEDOUT/);
});
