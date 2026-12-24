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

// ── `--messages`: los mensajes entre la coordinadora y sus sesiones ──────────────────────────────────────────────────
// Cada caso arma su casa con el registro común de las designaciones y la conversación de la coordinadora, y la borra al
// terminar.
const COORD = 'cccccccc-1111-0000-0000-000000000001';
const GONE = 'dddddddd-2222-0000-0000-000000000002';
const HIDDEN_TEXT = 'texto que nunca sale en la tabla';
const confirmed = (sesion, ts) => ({ ts, name: 'relay-designation-confirmed', status: 'ok', sesion });
const writeSignatures = (h, list) => fs.writeFileSync(path.join(h, '.tycon', 'state', 'signatures.jsonl'), list.map((d) => JSON.stringify({ ts: d.ts, event: 'designation', designation: d })).join('\n') + '\n');
const writeConversation = (h, rows) => {
  const dir = path.join(h, '.claude', 'projects', '-src-coordinadora');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${COORD}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
};
function messagesHome(t, { designations, conversation }) {
  const h = home({ doing: [set('2026-12-05T10:00:00Z', SID.a, WT('Lechuza'), 'T-1 arranca')] });
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  if (designations) writeSignatures(h, designations);
  if (conversation) writeConversation(h, conversation);
  return h;
}
const peerOrigin = (ts, name, body) => ({ kind: 'peer', name, from: `uds:socks/${name}.sock`, msg_id: `m-${ts}`, body });
const peer = (ts, name, body) => ({ type: 'user', uuid: `u-${ts}`, timestamp: ts, origin: peerOrigin(ts, name, body), message: { role: 'user', content: body } });
const queued = (ts, name, body) => ({ type: 'attachment', uuid: `q-${ts}`, timestamp: ts, attachment: { type: 'queued_command', prompt: body, origin: peerOrigin(ts, name, body) } });
const send = (ts, to, message, summary) => ({ type: 'assistant', uuid: `a-${ts}`, timestamp: ts, message: { role: 'assistant', content: [{ type: 'tool_use', id: `tu-${ts}`, name: 'SendMessage', input: { to, message, summary } }] } });
const typed = (ts, text, extra = {}) => ({ type: 'user', uuid: `h-${ts}`, timestamp: ts, origin: { kind: 'human' }, message: { role: 'user', content: text }, ...extra });
const plainRun = (h, extra = []) => spawnSync(process.execPath, [TOOL, '--now', NOW, ...extra], { encoding: 'utf8', env: { ...process.env, HOME: h, USERPROFILE: h }, timeout: 30000 });
const row = (out, sesion) => out.filas.find((f) => f.sesion === sesion);

test('T11 ResumenNoEsLaPersona @E11-76 — an automatic summary or a message from another session is not the person writing', (t) => {
  const h = messagesHome(t, {
    designations: [confirmed(COORD, '2026-12-05T08:00:00Z')],
    conversation: [
      typed('2026-12-05T09:00:00Z', 'seguí con lo de ayer'),
      typed('2026-12-05T09:10:00Z', 'This session is being continued from a previous conversation', { isCompactSummary: true }),
      { type: 'user', uuid: 'h-sin-origen', timestamp: '2026-12-05T09:11:00Z', isCompactSummary: true, message: { role: 'user', content: 'resumen' } },
      peer('2026-12-05T09:20:00Z', 'Lechuza', 'sigo con el informe'),
    ],
  });
  const r = ask(h, ['--messages']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.deepStrictEqual(r.out.persona.map((p) => p.mensajes), [1]);
  assert.strictEqual(row(r.out, 'Lechuza').deLaSesion.total, 1);
});

test('T12 SinTextoDeLosMensajes @E11-76 — each message counts once, by class and direction, and its text never shows', (t) => {
  const h = messagesHome(t, {
    designations: [confirmed(COORD, '2026-12-05T08:00:00Z')],
    conversation: [
      queued('2026-12-05T10:00:00Z', 'Lechuza', `Pido la firma de la constancia ${HIDDEN_TEXT}`),
      peer('2026-12-05T10:00:00Z', 'Lechuza', `Pido la firma de la constancia ${HIDDEN_TEXT}`),
      peer('2026-12-05T10:05:00Z', 'Lechuza', `Traspasé el pedido 12 al cuidador ${HIDDEN_TEXT}`),
      peer('2026-12-05T10:06:00Z', 'Lechuza', `Sigo con el trabajo de las pruebas ${HIDDEN_TEXT}`),
      send('2026-12-05T10:07:00Z', 'uds:socks/Lechuza.sock', `El lugar es tuyo ${HIDDEN_TEXT}`, 'Tenés el turno'),
      send('2026-12-05T10:08:00Z', 'a0123456789abcdef', `a un agente propio ${HIDDEN_TEXT}`),
    ],
  });
  const r = ask(h, ['--messages']);
  const plain = plainRun(h, ['--messages']);
  assert.strictEqual(r.code, 0, r.stderr);
  const l = row(r.out, 'Lechuza');
  assert.deepStrictEqual(l.deLaSesion, { estado: 1, firma: 1, traba: 0, decision: 0, traspaso: 1, total: 3 });
  assert.deepStrictEqual(l.deLaCoordinadora, { estado: 0, firma: 0, traba: 0, decision: 1, traspaso: 0, total: 1 });
  assert.strictEqual(r.out.filas.length, 1, 'un agente propio no es una sesión');
  for (const out of [plain.stdout, r.stdout]) assert.ok(!out.includes(HIDDEN_TEXT), out);
  assert.match(plain.stdout, /Lechuza: de la sesión 3 \(estado 1 · firma 1 · traba 0 · decisión 0 · traspaso 1\)/);
});

test('T13 ConversacionQueFaltaNoMedido @E11-76 — a coordinator without its conversation, or no designation record, says «no medido» and exits 2', (t) => {
  const h = messagesHome(t, {
    designations: [confirmed(GONE, '2026-12-03T08:00:00Z'), confirmed(COORD, '2026-12-05T08:00:00Z')],
    conversation: [peer('2026-12-05T10:00:00Z', 'Lechuza', 'sigo')],
  });
  const r = ask(h, ['--messages']);
  assert.strictEqual(r.code, 2);
  assert.deepStrictEqual(r.out.faltan.map((f) => f.coordinadora), [GONE.slice(0, 8)]);
  assert.strictEqual(row(r.out, 'Lechuza').deLaSesion.total, 1, 'lo medido sale igual');
  const plain = plainRun(h, ['--messages']);
  assert.strictEqual(plain.status, 2);
  assert.match(plain.stdout, /no medido: no está la conversación de la coordinadora dddddddd/);
  fs.rmSync(path.join(h, '.tycon', 'state', 'signatures.jsonl'));
  const sin = ask(h, ['--messages']);
  assert.strictEqual(sin.code, 2);
  assert.match(sin.out.noMedido, /signatures\.jsonl/);
  writeSignatures(h, [confirmed(COORD, '2026-11-01T08:00:00Z'), { ts: '2026-11-02T08:00:00Z', name: 'relay-designation', status: 'retirada', sesion: COORD }]);
  const nadie = ask(h, ['--messages']);
  assert.strictEqual(nadie.code, 2);
  assert.match(nadie.out.noMedido, /ninguna coordinadora designada en la ventana/);
  writeSignatures(h, [confirmed(COORD, '2026-12-05T08:00:00Z')]);
  const dir = path.join(h, '.claude', 'projects', '-src-coordinadora');
  fs.writeFileSync(path.join(dir, `${COORD}.jsonl`), [JSON.stringify(peer('2026-12-05T09:00:00Z', 'Lechuza', 'sigo')), '{"type":"user","origin":{"kind":"peer"', JSON.stringify(peer('2026-12-05T10:00:00Z', 'Lechuza', 'sigo'))].join('\n') + '\n');
  const roto = ask(h, ['--messages']);
  assert.strictEqual(roto.code, 2);
  assert.strictEqual(roto.out.faltan[0].ilegibles, 1);
  assert.strictEqual(row(roto.out, 'Lechuza').deLaSesion.total, 2);
});

test('T15 TramoDeCadaCoordinadora @E11-76 — a designation without confirmation counts, and only messages inside its stretch count', (t) => {
  const h = messagesHome(t, {
    designations: [
      { ts: '2026-12-05T08:00:00Z', name: 'relay-designation', status: 'ok', sesion: COORD, via: 'click' },
      { ts: '2026-12-05T12:00:00Z', name: 'relay-designation', status: 'retirada', sesion: COORD },
    ],
    conversation: [
      peer('2026-12-05T06:00:00Z', 'Lechuza', 'sigo'),
      peer('2026-12-05T10:00:00Z', 'Lechuza', 'sigo'),
      peer('2026-12-05T13:00:00Z', 'Lechuza', 'sigo'),
    ],
  });
  const r = ask(h, ['--messages']);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(row(r.out, 'Lechuza').deLaSesion.total, 1);
});

test('T14 SinLaOpcionElMapaNoCambia @E11-76 — without --messages the map is the same, with or without the coordinator records', (t) => {
  const h = messagesHome(t, {});
  const before = ask(h);
  const plainBefore = plainRun(h);
  writeSignatures(h, [confirmed(COORD, '2026-12-05T08:00:00Z')]);
  writeConversation(h, [peer('2026-12-05T10:00:00Z', 'Lechuza', 'sigo')]);
  const after = ask(h);
  assert.strictEqual(before.code, 0);
  assert.strictEqual(after.code, 0);
  assert.strictEqual(after.stdout, before.stdout);
  assert.strictEqual(plainRun(h).stdout, plainBefore.stdout);
  assert.ok(!('filas' in after.out));
});
