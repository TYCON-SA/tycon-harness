'use strict';
// week-map.test.js — the map of the week: who opened what, who picked it up, and what followed what (T-524).
// Every case builds a fake HOME with its own state folder and asks scripts/tools/week-map.js about it.
// Nothing here reads the real HOME.
// stable-data: every row carries a fixed date and the runs pass a fixed --now.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOL = path.join(__dirname, '..', 'tools', 'week-map.js');
const NOW = '2026-12-05T23:00:00.000Z';
const SID = { a: 'aaaaaaaa-0000-0000-0000-000000000001', b: 'bbbbbbbb-0000-0000-0000-000000000002', c: 'cccccccc-0000-0000-0000-000000000003', k: 'kkkkkkkk-0000-0000-0000-000000000009' };
const WT = (n) => `/src/tycon-harness--wt-${n}`;

function home({ doing = [], gates = [], launched = null, live = [] } = {}) {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-')));
  const st = path.join(h, '.tycon', 'state');
  fs.mkdirSync(path.join(st, 'coordination'), { recursive: true });
  if (doing) fs.writeFileSync(path.join(st, 'doing.log'), doing.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (gates.length) fs.writeFileSync(path.join(st, 'gates.log'), gates.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (launched) fs.writeFileSync(path.join(st, 'coordination', 'launched.json'), JSON.stringify(launched));
  fs.mkdirSync(path.join(h, '.claude', 'sessions'), { recursive: true });
  live.forEach((s, i) => fs.writeFileSync(path.join(h, '.claude', 'sessions', `${100 + i}.json`), JSON.stringify(s)));
  return h;
}
const set = (ts, sid, repoPath, text, extra = {}) => ({ ts, sessionId: sid, repoPath, kind: 'DOING_SET', text, ...extra });
const ask = (h, extra = []) => {
  const r = spawnSync(process.execPath, [TOOL, '--now', NOW, '--json', ...extra], { encoding: 'utf8', env: { ...process.env, HOME: h, USERPROFILE: h }, timeout: 30000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { out = null; }
  return { code: r.status, out, stdout: r.stdout, stderr: r.stderr };
};
const item = (out, id) => out.trabajos.find((t) => t.id === id);
const session = (out, nombre) => out.sesiones.find((s) => s.nombre === nombre);

test('T1 AbrioYRetomo @T-524 — the first session that names a task opened it; a later one picked it up', () => {
  const h = home({ doing: [
    set('2026-12-04T12:00:00Z', SID.a, WT('Hornero'), 'T-517: censo de reglas'),
    set('2026-12-05T15:00:00Z', SID.b, WT('Tero'), 'T-517 paso 2: guías citan su freno'),
  ] });
  const r = ask(h);
  assert.strictEqual(r.code, 0, r.stderr);
  const t = item(r.out, 'T-517');
  assert.ok(t, r.stdout);
  assert.strictEqual(t.abrio.nombre, 'Hornero');
  assert.deepStrictEqual(t.retomaron.map((x) => x.nombre), ['Tero']);
});

test('T2 AdopcionCuentaComoRetoma @T-524 — a session that adopted a run picked up that story, even if it never said its id', () => {
  const h = home({
    doing: [set('2026-12-05T10:00:00Z', SID.a, WT('MB-8341'), 'story 8.341: tablero del sitio')],
    gates: [{ ts: '2026-12-05T10:47:58Z', name: 'adopt-session', status: 'ok', story: '8.341', desde: SID.a, a: SID.b, repoPath: WT('Guanaco') }],
  });
  const r = ask(h);
  assert.strictEqual(r.code, 0, r.stderr);
  const t = item(r.out, '8.341');
  assert.strictEqual(t.abrio.nombre, 'MB-8341');
  assert.deepStrictEqual(t.retomaron.map((x) => [x.nombre, x.como]), [['Guanaco', 'adoptó la ejecución']]);
});

test('T3 QueSigueAQue @T-524 — within a session, each task follows the one before it; a task only named in passing is a mention', () => {
  const h = home({ doing: [
    set('2026-12-05T12:00:00Z', SID.a, WT('Guanaco'), 'T-525: informe de la 8.341'),
    set('2026-12-05T13:00:00Z', SID.a, WT('Guanaco'), 'T-525 sigue'),
    set('2026-12-05T16:00:00Z', SID.a, WT('Guanaco'), 'T-526: peek'),
  ] });
  const r = ask(h);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.deepStrictEqual(session(r.out, 'Guanaco').trabajos, ['T-525', 'T-526']);
  assert.deepStrictEqual(item(r.out, 'T-526').despuesDe, ['T-525']);
  assert.deepStrictEqual(item(r.out, 'T-525').menciona, ['8.341']);
});

test('T8 HistoriaPorSuArchivo @T-524 — a row that carries its story file names that story, even if the text does not', () => {
  const h = home({ doing: [
    set('2026-12-05T12:00:00Z', SID.a, '/src/acme/acme-specs', 'implementando el portal', { storyPath: '/src/acme/acme-specs/.specs/stories/R-13-portal-neutro.md' }),
  ] });
  const r = ask(h);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(item(r.out, 'R-13').abrio.nombre, 'acme-specs');
});

test('T4 QuienAbrioLaSesion @T-524 — a session launched by the coordinator says who opened it, by name', () => {
  const h = home({
    doing: [set('2026-12-05T20:00:00Z', SID.c, WT('Lechuza'), 'T-524: mapa de la semana')],
    launched: [{ name: 'Lechuza', cwd: WT('Lechuza'), at: Date.parse('2026-12-05T19:59:00Z'), por: SID.k }],
    live: [{ sessionId: SID.k, name: 'Coordinadora Macbook', cwd: '/src/harness-maintainers' }],
  });
  const r = ask(h);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(session(r.out, 'Lechuza').abiertaPor, 'Coordinadora Macbook');
});

test('T5 SoloLaSemana @T-524 — rows older than the window stay out', () => {
  const h = home({ doing: [
    set('2026-11-20T12:00:00Z', SID.a, WT('Hornero'), 'T-400: viejo'),
    set('2026-12-05T12:00:00Z', SID.b, WT('Tero'), 'T-400: retomado hoy'),
  ] });
  const r = ask(h);
  const t = item(r.out, 'T-400');
  assert.strictEqual(t.abrio.nombre, 'Tero');
  assert.deepStrictEqual(t.retomaron, []);
});

test('T6 SinRegistroNoMedido @T-524 — without doing.log the map says it could not measure and exits 2', () => {
  const h = home({ doing: null });
  const r = spawnSync(process.execPath, [TOOL, '--now', NOW], { encoding: 'utf8', env: { ...process.env, HOME: h, USERPROFILE: h } });
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /no medido/i);
});

test('T7 TextoEnCastellano @T-524 — the plain output names who opened and who picked up', () => {
  const h = home({ doing: [
    set('2026-12-04T12:00:00Z', SID.a, WT('Hornero'), 'T-517: censo'),
    set('2026-12-05T15:00:00Z', SID.b, WT('Tero'), 'T-517 paso 2'),
  ] });
  const r = spawnSync(process.execPath, [TOOL, '--now', NOW], { encoding: 'utf8', env: { ...process.env, HOME: h, USERPROFILE: h } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /T-517.*abrió Hornero.*retomó Tero/);
});

test('T9 SesionViejaNoLaAbrioLaCoordinadora @T-524 — an older session in the same folder was not opened by the coordinator', () => {
  const h = home({
    doing: [
      set('2026-12-02T12:00:00Z', SID.a, WT('Lechuza'), 'T-490: latido'),
      set('2026-12-05T20:00:00Z', SID.c, WT('Lechuza'), 'T-524: mapa'),
    ],
    launched: [{ name: 'Lechuza', cwd: WT('Lechuza'), at: Date.parse('2026-12-05T19:59:00Z'), por: SID.k }],
    live: [{ sessionId: SID.k, name: 'Coordinadora Macbook' }],
  });
  const r = ask(h);
  const lechuzas = r.out.sesiones.filter((s) => s.nombre === 'Lechuza');
  assert.deepStrictEqual(lechuzas.map((s) => [s.trabajos[0], s.abiertaPor]), [['T-490', null], ['T-524', 'Coordinadora Macbook']]);
});

test('T10 ElOrigenDeUnaAdopcionNoLaRetoma @T-524 — the session a run was adopted from does not count as picking it up', () => {
  const h = home({
    doing: [set('2026-12-05T12:00:00Z', SID.b, WT('Tero'), 'R-13: portal')],
    gates: [{ ts: '2026-12-05T15:00:00Z', name: 'adopt-session', status: 'ok', story: 'R-13', desde: SID.a, a: SID.b, sessionId: SID.b, repoPath: WT('Tero') }],
  });
  const r = ask(h);
  const t = item(r.out, 'R-13');
  assert.strictEqual(t.abrio.nombre, 'Tero');
  assert.deepStrictEqual(t.retomaron, []);
  assert.strictEqual(r.out.sesiones.length, 1);
});
