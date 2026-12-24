'use strict';
/**
 * signature-log.test.js — el registro común de las firmas: un renglón por firma, con quién firmó, por qué vía, si fue
 * delegada, quién la pidió, sobre qué sesión, su id y su nivel del catálogo, la máquina, la hora y el motivo.
 *
 * También los escapes (`appendEscape`, `readEscapes`): el renglón tal cual en bypass.log y, en el común de la misma
 * carpeta, un renglón de suceso `{ ts, event: 'escape', escape }`. Cada escritor pasa por esa función y nadie más escribe
 * bypass.log; ningún lector de firmas cuenta un escape (la poda, la lista de espera, run-signatures, el costo del dueño, la
 * tabla de controles y los frenos); los informes leen los dos sin contar dos veces el mismo escape, y
 * una máquina con sólo el bypass.log de antes ve lo mismo.
 *
 * Las firmas, en proceso: la casa, la hora y la huella de la máquina se pasan como parámetros. Los escapes, con carpetas
 * de mkdtemp y una HOME propia en cada proceso hijo: ninguna prueba toca la casa real.
 *
 * stable-data: las horas son fijas (AHORA, NOW y sus corrimientos); ninguna prueba crea commits.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const log = require('../lib/signature-log.js');
const ow = require('../lib/owner-window.js');
const cat = require('../lib/signatures.js');

const AHORA = Date.parse('2026-10-30T09:00:00Z');
const HUELLA = () => ({ huella: 'maquina-de-prueba', fuente: 'prueba' });

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'signature-log-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  return casa;
}

const renglones = (casa) => {
  const p = log.logPath(casa);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

const CAMPOS = ['ts', 'signature', 'level', 'covers', 'via', 'delegated', 'signer', 'ordered_by', 'target', 'machine', 'reason', 'source', 'remote_control'];

test('appendSignature escribe un renglón con todos los campos', (t) => {
  const casa = casaNueva(t);
  const r = log.appendSignature({ signature: 'save', via: 'window', signer: 'acme', orderedBy: 'ses-c', target: 'ses-a',
    reason: 'guardar la tanda', source: 'marker.js', home: casa, now: AHORA, huella: HUELLA });
  assert.deepStrictEqual(r, { ok: true, path: log.logPath(casa) });
  const [l] = renglones(casa);
  assert.deepStrictEqual(Object.keys(l), CAMPOS);
  assert.strictEqual(l.ts, '2026-10-30T09:00:00.000Z');
  assert.strictEqual(l.signature, 'save');
  assert.strictEqual(l.via, 'window');
  assert.strictEqual(l.delegated, false);
  assert.strictEqual(l.signer, 'acme');
  assert.strictEqual(l.ordered_by, 'ses-c');
  assert.strictEqual(l.target, 'ses-a');
  assert.strictEqual(l.machine, 'maquina-de-prueba');
  assert.strictEqual(l.reason, 'guardar la tanda');
  assert.strictEqual(l.source, 'marker.js');
});

test('el registro vive en la carpeta de estado de la casa, al lado de gates.log', (t) => {
  const casa = casaNueva(t);
  const estado = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa);
  assert.strictEqual(log.logPath(casa), path.join(estado, 'signatures.jsonl'));
});

test('el nivel y lo que cubre salen del catálogo, de cada nivel', (t) => {
  const casa = casaNueva(t);
  for (const nivel of [1, 2, 3]) {
    const s = cat.SIGNATURES.find((x) => x.level === nivel);
    assert.ok(s, `el catálogo tiene una firma de nivel ${nivel}`);
    log.appendSignature({ signature: s.id, via: 'terminal', signer: 'acme', home: casa, now: AHORA, huella: HUELLA });
  }
  const ls = renglones(casa);
  assert.deepStrictEqual(ls.map((l) => l.level), [1, 2, 3]);
  for (const l of ls) assert.deepStrictEqual(l.covers, cat.SIGNATURES.find((x) => x.id === l.signature).covers);
});

test('un id de la tabla de niveles que no es una firma de hoy se escribe con su nivel', (t) => {
  const casa = casaNueva(t);
  const ids = new Set(cat.SIGNATURES.map((s) => s.id));
  const solo = cat.LEVELS.find((x) => !ids.has(x.id));
  assert.ok(solo, 'la tabla de niveles tiene un id que no es una firma de hoy');
  assert.strictEqual(log.appendSignature({ signature: solo.id, via: 'command', signer: 'acme', home: casa, now: AHORA, huella: HUELLA }).ok, true);
  const [l] = renglones(casa);
  assert.strictEqual(l.level, solo.level);
  assert.deepStrictEqual(l.covers, [solo.id]);
});

test('la vía de un comando (la emergencia) se escribe como cualquier otra', (t) => {
  const casa = casaNueva(t);
  const r = log.appendSignature({ signature: 'control-change', via: 'command', signer: 'acme', reason: 'el freno no deja arreglar producción',
    source: 'harness sign', home: casa, now: AHORA, huella: HUELLA });
  assert.strictEqual(r.ok, true);
  const [l] = renglones(casa);
  assert.strictEqual(l.via, 'command');
  assert.strictEqual(l.delegated, false);
  assert.strictEqual(l.source, 'harness sign');
});

test('una firma delegada dice que lo fue y lleva el nivel de la delegación', (t) => {
  const casa = casaNueva(t);
  log.appendSignature({ signature: 'save', via: 'delegation', signer: 'coordinadora (sesión ses-c)', orderedBy: 'ses-c', target: 'ses-a',
    home: casa, now: AHORA, huella: HUELLA });
  const [l] = renglones(casa);
  assert.strictEqual(l.delegated, true);
  assert.strictEqual(l.level, cat.delegatedLevel('save'));
});

test('un id fuera del catálogo no se escribe y devuelve el error', (t) => {
  const casa = casaNueva(t);
  const r = log.appendSignature({ signature: 'inventada', via: 'window', signer: 'acme', home: casa, now: AHORA, huella: HUELLA });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /inventada/);
  assert.deepStrictEqual(renglones(casa), []);
});

test('una vía fuera de la lista no se escribe y devuelve el error', (t) => {
  const casa = casaNueva(t);
  const r = log.appendSignature({ signature: 'save', via: 'chat', signer: 'acme', home: casa, now: AHORA, huella: HUELLA });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /chat/);
  assert.deepStrictEqual(renglones(casa), []);
});

test('sin huella de la máquina el renglón se escribe con machine null', (t) => {
  const casa = casaNueva(t);
  const r = log.appendSignature({ signature: 'save', via: 'window', signer: 'acme', home: casa, now: AHORA, huella: () => ({ error: 'sin id' }) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(renglones(casa)[0].machine, null);
  const r2 = log.appendSignature({ signature: 'save', via: 'window', signer: 'acme', home: casa, now: AHORA, huella: () => { throw new Error('rota'); } });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(renglones(casa)[1].machine, null);
});

test('si no se puede escribir, no lanza: devuelve el error', (t) => {
  const casa = casaNueva(t);
  // la carpeta de estado es un archivo: no se puede crear el registro adentro
  const estado = path.dirname(log.logPath(casa));
  fs.mkdirSync(path.dirname(estado), { recursive: true });
  fs.writeFileSync(estado, 'no es una carpeta');
  const r = log.appendSignature({ signature: 'save', via: 'window', signer: 'acme', home: casa, now: AHORA, huella: HUELLA });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error);
});

test('el motivo se recorta y va en una línea', (t) => {
  const casa = casaNueva(t);
  log.appendSignature({ signature: 'save', via: 'window', signer: 'acme', reason: `uno\ndos ${'x'.repeat(600)}`, home: casa, now: AHORA, huella: HUELLA });
  const [l] = renglones(casa);
  assert.ok(!l.reason.includes('\n'));
  assert.ok(l.reason.length <= 501);
});

test('el registro común no se escribe a mano: el freno de la carpeta de estado frena su Write', (t) => {
  const casa = casaNueva(t);
  const { computeStoryGate } = require('../../skills/tycon-pipeline/scripts/lib/story-gate.js');
  const p = log.logPath(casa);
  const r = computeStoryGate({ filePath: p, stateDir: path.dirname(p), homeDir: casa, repoRoot: casa });
  assert.strictEqual(r.action, 'block');
  assert.strictEqual(r.kind, 'state-dir');
});

// --- las firmas de los guiones pasan por firmar() de owner-window --------------------------------------------------

test('firmar por la ventana deja la firma sólo en el registro común, y gates.log no se escribe', (t) => {
  const casa = casaNueva(t);
  ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-c', destino: 'ses-a', resumen: 'guardar', casa, ahora: AHORA, huella: HUELLA, persona: 'acme' });
  const estado = path.dirname(log.logPath(casa));
  assert.strictEqual(fs.existsSync(path.join(estado, 'gates.log')), false);
  assert.deepStrictEqual(log.firmas(estado).firmas.map((f) => f.renglon.name), ['save-signed']);
  const [l] = renglones(casa);
  assert.strictEqual(l.signature, 'save');
  assert.strictEqual(l.via, 'window');
  assert.strictEqual(l.delegated, false);
  assert.strictEqual(l.signer, 'acme');
  assert.strictEqual(l.ordered_by, 'ses-c');
  assert.strictEqual(l.target, 'ses-a');
  assert.strictEqual(l.reason, 'guardar');
  assert.strictEqual(l.machine, 'maquina-de-prueba');
});

test('firmar por la terminal y por delegación dicen su vía y quién firmó', (t) => {
  const casa = casaNueva(t);
  ow.firmar({ firma: 'critical-waiver', via: 'terminal', destino: 'ses-a', casa, ahora: AHORA, huella: HUELLA, persona: 'acme' });
  ow.firmar({ firma: 'save', via: 'delegacion', sesion: 'ses-c', destino: 'ses-a', casa, ahora: AHORA, huella: HUELLA, persona: 'acme' });
  const [term, del] = renglones(casa);
  assert.strictEqual(term.via, 'terminal');
  assert.strictEqual(term.signer, 'acme');
  assert.strictEqual(term.ordered_by, null);
  assert.strictEqual(del.via, 'delegation');
  assert.strictEqual(del.delegated, true);
  assert.strictEqual(del.signer, 'coordinadora (sesión ses-c)');
  assert.strictEqual(del.ordered_by, 'ses-c');
});

test('con el registro propio del guion (anotar), el renglón común se escribe igual', (t) => {
  const casa = casaNueva(t);
  const propio = [];
  ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-c', destino: 'ses-a', casa, ahora: AHORA, huella: HUELLA, persona: 'acme', anotar: (r) => propio.push(r) });
  assert.strictEqual(propio.length, 1);
  assert.strictEqual(propio[0].name, 'save-signed');
  assert.strictEqual(renglones(casa).length, 1);
});

test('el guion que anota en su propio gates.log (sin casa) deja el renglón común al lado, en la carpeta de estado de su HOME', (t) => {
  const casa = casaNueva(t);
  const antes = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TYCON_HOME: process.env.TYCON_HOME };
  t.after(() => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.HOME = casa; process.env.USERPROFILE = casa; delete process.env.TYCON_HOME;
  const escritos = [];
  ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-c', destino: 'ses-a', ahora: AHORA, huella: HUELLA, persona: 'acme', anotar: () => {},
    appendSignature: (o) => { escritos.push(o); return { ok: true }; } });
  assert.strictEqual(escritos.length, 1);
  assert.strictEqual(escritos[0].home, os.homedir());
  assert.strictEqual(escritos[0].home, casa);
});

// 🔴 Falla con: una firma que sigue sin quedar en el único registro donde los frenos la buscan.
test('si el registro común no se puede escribir, la firma no se da: el comando falla a la vista', (t) => {
  const casa = casaNueva(t);
  assert.throws(() => ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-c', destino: 'ses-a', casa, ahora: AHORA, huella: HUELLA, persona: 'acme',
    anotar: (r) => r, appendSignature: () => ({ ok: false, error: 'disco lleno' }) }), /la firma no quedó en el registro común de firmas: disco lleno/);
  // con el registro de verdad y una carpeta en su lugar, igual
  fs.mkdirSync(log.logPath(casa), { recursive: true });
  assert.throws(() => ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-c', destino: 'ses-a', casa, ahora: AHORA, huella: HUELLA, persona: 'acme' }),
    /no quedó en el registro común de firmas/);
});

// 🔴 Mutaciones: no escribir la clave del pedido, escribirla aunque no la pasen, o que `exigir` la calcule con
// otras palabras que la lista (la fila nunca se cerraría por clave).
test('SignatureLog_CarriesRequestKey — el renglón lleva la clave del pedido cuando se la pasan @story-8.267 @ac-4', (t) => {
  const casa = casaNueva(t);
  log.appendSignature({ signature: 'save', via: 'window', target: 'ses-a', key: 'firma:abc', home: casa, now: AHORA, huella: HUELLA });
  log.appendSignature({ signature: 'save', via: 'window', target: 'ses-a', home: casa, now: AHORA, huella: HUELLA });
  const [con, sin] = renglones(casa);
  assert.strictEqual(con.key, 'firma:abc');
  assert.ok(!('key' in sin), `sin clave, el renglón es el de hoy: ${JSON.stringify(sin)}`);
  assert.deepStrictEqual(Object.keys(sin), CAMPOS);
  // firmar la pasa al registro común
  ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-c', destino: 'ses-a', key: 'firma:def', casa, ahora: AHORA, huella: HUELLA, persona: 'acme' });
  assert.strictEqual(renglones(casa)[2].key, 'firma:def');
  // la clave que calcula exigir es la misma con que la lista anota la fila: las palabras canónicas del comando
  const sl = require('../lib/signature-list.js');
  const cmd = 'node /x/marker.js compare-waiver --story s --command b.js --reason porque --for-session ses-a';
  const esperada = sl.claveDe('compare-waiver', 'ses-a', ow.canonicaDe(cmd).palabras);
  assert.strictEqual(ow.claveDelPedido({ firma: 'compare-waiver', destino: 'ses-a', comando: cmd, argv: [] }), esperada);
  // sin un comando que se pueda leer, con las palabras del guion (las mismas después del shell)
  assert.strictEqual(ow.claveDelPedido({ firma: 'compare-waiver', destino: 'ses-a', comando: null, argv: ['/otra/ruta/marker.js', 'compare-waiver', '--story', 's', '--command', 'b.js', '--reason', 'porque'] }), esperada);
});

test('T9 RegistroDeFirmas_RemoteControl_TrueFalseONull @story-8.304 @ac-8b', (t) => {
  const casa = casaNueva(t);
  for (const remoteControl of [true, false, null]) {
    assert.ok(log.appendSignature({ signature: 'plan-approval', via: 'click', target: 'ses-a', remoteControl, home: casa, now: AHORA, huella: HUELLA }).ok);
  }
  // sin el parámetro nuevo, desconocido; un valor que no es booleano, también
  log.appendSignature({ signature: 'plan-approval', via: 'click', target: 'ses-a', home: casa, now: AHORA, huella: HUELLA });
  log.appendSignature({ signature: 'plan-approval', via: 'click', target: 'ses-a', remoteControl: 'sí', home: casa, now: AHORA, huella: HUELLA });
  const rs = renglones(casa);
  assert.deepStrictEqual(rs.map((r) => r.remote_control), [true, false, null, null, null]);
  assert.deepStrictEqual(rs.map(log.remoteControlDe), [true, false, null, null, null]);
  // un renglón escrito antes de que existiera el campo es desconocido, nunca «apagado»
  const viejo = { ts: '2026-11-01T09:00:00.000Z', signature: 'plan-approval', via: 'click', signer: 'acme', target: 'ses-a' };
  assert.strictEqual(log.remoteControlDe(viejo), null);
  assert.strictEqual(log.remoteControlDe({ ...viejo, remote_control: 'true' }), null);
  assert.strictEqual(log.remoteControlDe(null), null);
});

// ══ los escapes en los dos registros ══════════════════════════════════════════════════════════════════════════════════

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib');
const PIPE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
const stateDirOf = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir;

const NOW = Date.parse('2026-12-23T03:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const NO_VERIFY = ['--no', 'verify'].join('-');

function tmpDir(t, name = 'signature-log-escapes-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), name));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const readLines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
const writeLines = (dir, file, rows) => fs.writeFileSync(path.join(dir, file), rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
const escapeRow = (line) => ({ ts: line.ts, event: 'escape', escape: line });

/** Un proceso hijo con una HOME vacía propia: `{ status, stdout, stderr, state }`, con `state` su carpeta de estado. */
function runChild(t, args, { input = '', env = {}, cwd = ROOT, bin = process.execPath } = {}) {
  const home = tmpDir(t, 'escapes-home-');
  const full = { ...process.env, HOME: home, USERPROFILE: home, ...env };
  for (const v of ['NODE_TEST_CONTEXT', 'TYCON_HOME', 'CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TF_BUILD', 'GITHUB_ACTIONS']) if (!(v in env)) delete full[v];
  const r = spawnSync(bin, args, { cwd, env: full, input, encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, state: stateDirOf(home), home };
}

/** Lo que una carpeta de estado tiene de un tipo de escape, en cada registro. */
function bothRecords(state, kind) {
  const old = readLines(path.join(state, 'bypass.log')).filter((l) => (l.type || l.kind) === kind);
  const common = readLines(path.join(state, 'signatures.jsonl'));
  return { old, common, escapes: common.filter((r) => r.event === 'escape' && (r.escape.type || r.escape.kind) === kind) };
}
function assertInBoth(state, kind, what) {
  const b = bothRecords(state, kind);
  assert.strictEqual(b.old.length, 1, `${what}: un renglón ${kind} en bypass.log`);
  assert.strictEqual(b.escapes.length, 1, `${what}: un escape ${kind} en el común`);
  assert.deepStrictEqual(b.escapes[0].escape, b.old[0], `${what}: el común guarda el mismo renglón que bypass.log`);
  for (const r of b.common) for (const k of ['signature', 'target', 'ordered_by', 'v']) assert.ok(!(k in r), `${what}: el renglón del común no trae «${k}»`);
}

// ── la función ────────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un escape que va a un solo registro, o un renglón del común con la forma de una firma.
test('E1 appendEscape escribe el mismo renglón en bypass.log y, como suceso, en el común', (t) => {
  const dir = tmpDir(t);
  const line = { ts: iso(NOW), sessionId: 'ses-a', kind: 'PRUEBA_UNO', variable: 'TYCON_SAMPLE_SWITCH' };
  assert.deepStrictEqual(log.appendEscape(dir, line), { ok: true, errors: [] });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'bypass.log'), 'utf8'), `${JSON.stringify(line)}\n`, 'bypass.log, byte por byte como antes');
  assert.deepStrictEqual(readLines(path.join(dir, 'signatures.jsonl')), [escapeRow(line)]);
  // el renglón ya armado del gancho de shell va tal cual a bypass.log
  const text = '{"ts":"2026-12-23T03:00:00Z","type":"FULL_SUITE_RUN","command":"npm   test"}';
  assert.ok(log.appendEscape(dir, JSON.parse(text), { text }).ok);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'bypass.log'), 'utf8').split('\n')[1], text);
});

// 🔴 Falla con: un registro que no se escribe y se lleva al otro, o una falla que no se dice.
test('E2 si uno de los dos no se escribe, el otro sí, y se dice cuál faltó', (t) => {
  const a = tmpDir(t);
  fs.mkdirSync(path.join(a, 'signatures.jsonl'));
  const line = { ts: iso(NOW), kind: 'PRUEBA_DOS' };
  const r = log.appendEscape(a, line);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.errors.map((e) => e.file), ['signatures.jsonl']);
  assert.deepStrictEqual(readLines(path.join(a, 'bypass.log')), [line]);
  const b = tmpDir(t);
  fs.mkdirSync(path.join(b, 'bypass.log'));
  assert.deepStrictEqual(log.appendEscape(b, line).errors.map((e) => e.file), ['bypass.log']);
  assert.deepStrictEqual(readLines(path.join(b, 'signatures.jsonl')), [escapeRow(line)]);
  // lo que no es un objeto no se escribe en ninguno
  assert.deepStrictEqual(log.appendEscape(b, 'texto').errors.map((e) => e.file), ['bypass.log', 'signatures.jsonl']);
});

// 🔴 Falla con: el chequeo previo de marker.js que escribe el escape antes de saber si el comando se niega.
test('E3 con `defer` no escribe nada y deja los dos renglones para después', (t) => {
  const dir = tmpDir(t);
  const later = [];
  const line = { ts: iso(NOW), kind: 'PRUEBA_TRES' };
  assert.ok(log.appendEscape(dir, line, { defer: later }).ok);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  assert.deepStrictEqual(later.map(([f, txt]) => [path.basename(f), JSON.parse(txt)]), [['bypass.log', line], ['signatures.jsonl', escapeRow(line)]]);
});

// ── los escritores ────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un escritor que sigue escribiendo bypass.log por su cuenta y deja el escape fuera del común.
test('W1 los cuatro ayudantes: marker.js, el portón de historias, el modo de trabajo y las variables del arnés', (t) => {
  const marker = runChild(t, ['-e', `require(${JSON.stringify(path.join(PIPE, 'lib', 'marker-shared.js'))}).appendLog('bypass.log', { kind: 'PRUEBA_MARKER' })`]);
  assert.strictEqual(marker.status, 0, marker.stderr);
  assertInBoth(marker.state, 'PRUEBA_MARKER', 'marker-shared appendLog');

  const gate = tmpDir(t);
  require(path.join(PIPE, 'lib', 'story-gate-io.js')).appendLog(gate, 'bypass.log', 'ses-a', { kind: 'PRUEBA_PORTON' });
  assertInBoth(gate, 'PRUEBA_PORTON', 'story-gate-io appendLog');
  // lo que no es un escape sigue yendo a su archivo, sin pasar por el común
  require(path.join(PIPE, 'lib', 'story-gate-io.js')).appendLog(gate, 'gates.log', 'ses-a', { name: 'algo', status: 'ok' });
  assert.strictEqual(readLines(path.join(gate, 'signatures.jsonl')).length, 1);

  const mode = runChild(t, ['-e', `require(${JSON.stringify(path.join(PIPE, 'lib', 'run-mode.js'))}).bypassLog({ kind: 'PRUEBA_MODO' })`]);
  assert.strictEqual(mode.status, 0, mode.stderr);
  assertInBoth(mode.state, 'PRUEBA_MODO', 'run-mode bypassLog');

  const vars = tmpDir(t);
  assert.strictEqual(require(path.join(LIB, 'env-switches.js')).anotarEscape({ stateDir: vars, sessionId: 'ses-a', kind: 'PRUEBA_VARIABLE', variable: 'TYCON_SAMPLE_SWITCH', ahora: new Date(NOW) }), true);
  assertInBoth(vars, 'PRUEBA_VARIABLE', 'env-switches anotarEscape');
});

// 🔴 Falla con: un gancho que anota su escape sólo en bypass.log.
test('W2 los ganchos que se pueden correr solos: el commit sin controles, el apagado de los revisores, la suite completa y el pedido a mano', (t) => {
  const repo = tmpDir(t, 'escapes-repo-');
  fs.mkdirSync(path.join(repo, '.git'));
  const commit = runChild(t, [path.join(PIPE, 'on-pre-commit.js')], {
    cwd: repo, env: { TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
    input: JSON.stringify({ session_id: 'ses-a', cwd: repo, tool_name: 'Bash', tool_input: { command: `git commit ${NO_VERIFY} -m a` } }),
  });
  assertInBoth(commit.state, 'GIT_NO_VERIFY', `on-pre-commit (${commit.stderr.slice(0, 300)})`);

  const liveness = runChild(t, [path.join(ROOT, 'scripts', 'hooks', 'advisor-liveness-on-change.js'), 'agents/tycon-silent-failure-hunter.md'],
    { env: { TYCON_NO_LIVENESS_PRECOMMIT: '1', CLAUDE_CODE_SESSION_ID: 'ses-a' } });
  assert.strictEqual(liveness.status, 0, liveness.stderr);
  assertInBoth(liveness.state, 'LIVENESS_PRECOMMIT_OFF', 'advisor-liveness-on-change');

  fs.writeFileSync(path.join(repo, 'package.json'), '{"scripts":{"test":"node --test"}}');
  const suite = runChild(t, [path.join(ROOT, 'scripts', 'hooks', 'test-scope-guard-pre.sh')], {
    bin: 'bash', cwd: repo, env: { TYCON_TEST_SCOPE_GUARD: '', TYCON_FULL_SUITE: '' },
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'TYCON_FULL_SUITE=1 npm test' }, cwd: repo }),
  });
  assert.strictEqual(suite.status, 0, suite.stderr);
  assertInBoth(suite.state, 'FULL_SUITE_RUN', 'test-scope-guard-pre.sh');

  const pr = runChild(t, [path.join(ROOT, 'scripts', 'hooks', 'pr-auto-complete-guard.js')], {
    input: JSON.stringify({ tool_input: { command: 'TYCON_PR_BY_HAND=1 az repos pr create --organization https://dev.azure.com/org-de-prueba --project Ceibo --repository Ceibo --source-branch fix/x --target-branch main --title "x"' } }),
  });
  assert.strictEqual(pr.status, 0, pr.stderr);
  assertInBoth(pr.state, 'PR_A_MANO', 'pr-auto-complete-guard');
});

// 🔴 Falla con: un archivo nuevo, o uno de los de hoy, que escribe bypass.log por su cuenta y no pasa por la función.
test('W3 nadie más que signature-log.js escribe bypass.log; los escritores sin gancho propio pasan por appendEscape', () => {
  const skip = /(^|\/)(node_modules|tests?|fixtures?|qa)\//;
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(ROOT, p).split(path.sep).join('/');
      if (e.isDirectory()) { if (!skip.test(`${rel}/`) && !e.name.startsWith('.')) walk(p); continue; }
      if (/\.(js|cjs|mjs|sh|ps1)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(rel);
    }
  };
  for (const d of ['scripts', 'skills', 'adapters', 'integrations', 'pipelines']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  const writeJs = /\b(appendFileSync|writeFileSync|appendFile|writeFile|createWriteStream|openSync)\s*\([^;]{0,400}?bypass\.log(?!\.gz)/s;
  const writeSh = /(>>?|\btee\b|Out-File|Add-Content|Set-Content)[^\n]*bypass\.log(?!\.gz)/;
  const found = files.filter((rel) => {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n').filter((l) => !/^\s*(#|\/\/|\*)/.test(l)).join('\n');
    return (/\.(sh|ps1)$/.test(rel) ? writeSh : writeJs).test(text);
  });
  // la única otra: el gancho de shell, cuando no hay Node o la función no pudo escribir bypass.log: el escape no se pierde
  assert.deepStrictEqual(found.sort(), ['scripts/hooks/test-scope-guard-pre.sh']);
  const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', 'test-scope-guard-pre.sh'), 'utf8');
  const anotar = sh.slice(sh.indexOf('anotar_full_suite() {'), sh.indexOf('\n}\n', sh.indexOf('anotar_full_suite() {')));
  assert.match(anotar, /"\$lib" escape --state "\$dir"[^\n]*then return 0; fi\n/, 'primero la función de los escapes');
  assert.strictEqual(anotar.split('bypass.log"').length - 1, 1, 'y una sola escritura propia, la de respaldo');
  for (const rel of ['skills/tycon-pipeline/scripts/lib/stash-guard.js','skills/tycon-pipeline/scripts/on-dod-evidence-guard.js']) {
    assert.match(fs.readFileSync(path.join(ROOT, rel), 'utf8'), /signature-log\.js'\)\)\s*\.appendEscape\(|signature-log\.js'\)\)\.appendEscape\(/, rel);
  }
});

// 🔴 Falla con: un registro que no se pudo escribir y nadie lo dice, o un bypass.log roto que deja pasar como si nada
//    a quien hoy se niega por eso (la variable del arnés y el renglón estricto de marker.js).
test('W4 cuando un registro no se escribe: se dice, y bypass.log roto se trata como antes', (t) => {
  // el aviso de la función, con el nombre de quien escribe
  const a = tmpDir(t);
  fs.mkdirSync(path.join(a, 'signatures.jsonl'));
  const said = [];
  const write = process.stderr.write;
  process.stderr.write = (s) => { said.push(String(s)); return true; };
  try { log.appendEscape(a, { ts: iso(NOW), kind: 'PRUEBA_AVISO' }, { aviso: 'escritor-de-prueba' }); } finally { process.stderr.write = write; }
  assert.strictEqual(said.length, 1);
  assert.match(said[0], /escritor-de-prueba: no pude anotar el escape en signatures\.jsonl/);

  // la variable del arnés con bypass.log roto: devuelve false y suelta la marca, como hoy
  const b = tmpDir(t);
  fs.mkdirSync(path.join(b, 'bypass.log'));
  const es = require(path.join(LIB, 'env-switches.js'));
  process.stderr.write = () => true;
  let r;
  try { r = es.anotarEscape({ stateDir: b, sessionId: 'ses-a', kind: 'PRUEBA_MARCA', variable: 'TYCON_SAMPLE_SWITCH', unaVez: 'x', ahora: new Date(NOW) }); } finally { process.stderr.write = write; }
  assert.strictEqual(r, false);
  assert.deepStrictEqual(fs.readdirSync(path.join(b, 'escapes-anotados')), [], 'la marca no queda');

  // el gancho de shell: el común que no se escribe se dice, y el escape queda en bypass.log
  const repo = tmpDir(t, 'escapes-repo-');
  fs.writeFileSync(path.join(repo, 'package.json'), '{"scripts":{"test":"node --test"}}');
  const h = tmpDir(t, 'escapes-home-');
  fs.mkdirSync(path.join(stateDirOf(h), 'signatures.jsonl'), { recursive: true });
  const env = { ...process.env, HOME: h, USERPROFILE: h, TYCON_TEST_SCOPE_GUARD: '', TYCON_FULL_SUITE: '' };
  delete env.TYCON_HOME;
  const sh = spawnSync('bash', [path.join(ROOT, 'scripts', 'hooks', 'test-scope-guard-pre.sh')], {
    cwd: repo, env, encoding: 'utf8', windowsHide: true, timeout: 60000,
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'TYCON_FULL_SUITE=1 npm test' }, cwd: repo }),
  });
  assert.strictEqual(sh.status, 0, sh.stderr);
  assert.match(sh.stderr, /no pude anotar el escape en signatures\.jsonl/);
  assert.strictEqual(bothRecords(stateDirOf(h), 'FULL_SUITE_RUN').old.length, 1);
});

// 🔴 Falla con: el chequeo previo de marker.js que deja escrito el escape de un comando que después corre de verdad, o
//    el renglón estricto que no tira cuando bypass.log no se escribe.
test('W5 marker.js: el modo previo escribe los dos sólo si el comando se niega; el estricto tira sin bypass.log', (t) => {
  const SHARED = JSON.stringify(path.join(PIPE, 'lib', 'marker-shared.js'));
  const ok = runChild(t, ['-e', `require(${SHARED}).appendLog('bypass.log', { kind: 'PRUEBA_PREVIO' }); process.exit(0);`], { env: { TYCON_SIGN_PRECHECK: '1' } });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(bothRecords(ok.state, 'PRUEBA_PREVIO'), { old: [], common: [], escapes: [] }, 'el comando sigue: no queda nada');
  const no = runChild(t, ['-e', `require(${SHARED}).appendLog('bypass.log', { kind: 'PRUEBA_PREVIO' }); process.exit(3);`], { env: { TYCON_SIGN_PRECHECK: '1' } });
  assert.strictEqual(no.status, 3, no.stderr);
  assertInBoth(no.state, 'PRUEBA_PREVIO', 'modo previo, comando que se niega');

  const strict = runChild(t, ['-e', `const fs = require('fs'); const p = require('path');
    const st = require(${JSON.stringify(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'))}).stateDir(process.env.HOME);
    fs.mkdirSync(p.join(st, 'bypass.log'), { recursive: true });
    try { require(${SHARED}).appendLog('bypass.log', { kind: 'PRUEBA_ESTRICTO' }, { estricto: true }); process.exit(0); } catch (e) { process.exit(5); }`]);
  assert.strictEqual(strict.status, 5, strict.stderr);
  assert.match(strict.stderr, /no pude escribir el renglón en bypass\.log/);
});

// ── los lectores de firmas ────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un escape que deja viva una corrida para la poda, cierra un renglón de la lista, entra a las firmas de
//    una ejecución o al costo del dueño, o vale como firma para un freno.
test('L1 ningún lector de firmas cuenta un escape, aunque el escape nombre a la sesión', (t) => {
  const home = tmpDir(t, 'escapes-home-');
  const state = stateDirOf(home);
  fs.mkdirSync(state, { recursive: true });
  const esc = { ts: iso(NOW - 60000), sessionId: 'ses-a', target: 'ses-a', ordered_by: 'ses-a', signature: 'manual-test', kind: 'PRUEBA_LECTORES' };
  assert.ok(log.appendEscape(state, esc).ok);
  // una fila de suceso hecha a mano, con los campos de una firma arriba: tampoco cuenta
  fs.appendFileSync(path.join(state, 'signatures.jsonl'), `${JSON.stringify({ ts: iso(NOW - 30000), event: 'escape', target: 'ses-a', ordered_by: 'ses-a', signature: 'manual-test', via: 'click', v: 2 })}\n`);

  // la poda
  assert.deepStrictEqual(log.lastSignatureFor('ses-a', { paths: [path.join(state, 'signatures.jsonl')], now: NOW }), { ts: null });
  assert.deepStrictEqual(log.signedSince('ses-a', state, NOW - 3600000), { viva: false });
  // los frenos: sólo la firma, que estaba en gates.log
  const gates = [{ ts: iso(NOW - 90000), name: 'manual-test-signed', status: 'ok', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', resumen: 'x' }];
  const otra = tmpDir(t, 'escapes-firmas-');
  fs.copyFileSync(path.join(state, 'signatures.jsonl'), path.join(otra, 'signatures.jsonl'));
  assert.deepStrictEqual(log.firmas(otra, { cualquiera: true }).firmas, []);
  fs.writeFileSync(path.join(otra, 'gates.log'), JSON.stringify(gates[0]));
  for (const opciones of [{}, { cualquiera: true }]) assert.deepStrictEqual(log.firmas(otra, opciones).firmas.map((f) => f.renglon), gates);
  // run-signatures, la tabla de controles (y el informe mensual, que la usa) y el costo del dueño: un común con sólo
  // escapes dice lo mismo que una casa sin el común («no hay registro», no «cero firmas»)
  const rs = require(path.join(LIB, 'run-signatures.js'));
  const ct = require(path.join(ROOT, 'scripts', 'metrics', 'controls-table.js'));
  const oc = require(path.join(ROOT, 'scripts', 'metrics', 'owner-cost.js'));
  const read = (h) => {
    const r = rs.deCorrida({ sesiones: ['ses-a'], desde: NOW - 3600000, hasta: NOW, casas: [h], sanear: (s) => s });
    const tab = ct.tabla({ home: h, ahora: iso(NOW), modelOf: () => null });
    const cost = oc.medir({ repos: [], home: h, desde: '2026-12-01', hasta: '2026-12-31', dueno: 'acme' });
    return { corrida: [r.estado, (r.lineas || []).length], tabla: [tab.firmas.estado, tab.firmas.filas.length, tab.conteo.firmas], costo: [cost.registros.firmas.estado, cost.totales] };
  };
  const empty = tmpDir(t, 'escapes-home-');
  assert.deepStrictEqual(read(home), read(empty), 'sólo escapes: igual que sin el común');
  // con una firma, cuenta la firma y sólo ella
  log.appendSignature({ signature: 'manual-test', via: 'click', target: 'ses-a', home, now: NOW - 20000, huella: () => ({ huella: 'h' }) });
  const signedOnly = tmpDir(t, 'escapes-home-');
  log.appendSignature({ signature: 'manual-test', via: 'click', target: 'ses-a', home: signedOnly, now: NOW - 20000, huella: () => ({ huella: 'h' }) });
  const withEscapes = read(home);
  assert.deepStrictEqual(withEscapes, read(signedOnly), 'con una firma: igual que la misma firma sin escapes');
  assert.deepStrictEqual(withEscapes.corrida, ['leido', 1]);
  assert.strictEqual(withEscapes.tabla[1], 1);
});

// 🔴 Falla con: un escape que cierra un renglón de la lista de espera de firmas.
test('L2 la lista de espera: un escape después del pedido no lo cierra; la firma sí', (t) => {
  const sl = require(path.join(LIB, 'signature-list.js'));
  const raiz = tmpDir(t, 'escapes-lista-');
  const casa = path.join(raiz, 'casa');
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', 'ses-a.json'), JSON.stringify({ pid: process.pid, sessionId: 'ses-a', name: 'ses-a', nameSource: 'user', status: 'idle', cwd: '/r' }));
  const arnes = path.join(raiz, 'arnes');
  fs.mkdirSync(arnes);
  const cmd = 'node marker.js mark-tested --acs 3';
  const palabras = require(path.join(LIB, 'owner-window.js')).canonica(cmd);
  assert.ok(sl.anotarFirma({ casa, firma: 'manual-test', titulo: 'marcar un criterio', sesion: 'ses-a', destino: 'ses-a', comando: cmd, palabras, cwd: '/r', ahora: NOW - 600000 }).ok);
  const open = () => sl.abiertos(casa, { arnes, env: {}, ahora: NOW }).filas.length;
  assert.strictEqual(open(), 1);
  assert.ok(log.appendEscape(stateDirOf(casa), { ts: iso(NOW - 300000), sessionId: 'ses-a', target: 'ses-a', signature: 'manual-test', kind: 'PRUEBA_LISTA' }).ok);
  assert.strictEqual(open(), 1, 'el escape no cierra el renglón');
  fs.appendFileSync(path.join(stateDirOf(casa), 'signatures.jsonl'), `${JSON.stringify({ ts: iso(NOW - 250000), event: 'escape', target: 'ses-a', signature: 'manual-test', via: 'click' })}\n`);
  assert.strictEqual(open(), 1, 'tampoco un suceso con los campos de una firma arriba');
  log.appendSignature({ signature: 'manual-test', via: 'click', target: 'ses-a', home: casa, now: NOW - 200000, huella: () => ({ huella: 'h' }) });
  assert.strictEqual(open(), 0, 'la firma sí');
});

// ── los informes ──────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: el mismo escape contado dos veces, uno de una máquina vieja perdido, o uno que sólo quedó en el común.
test('R1 readEscapes: el mismo escape en los dos cuenta una vez; sólo en el viejo o sólo en el común, también una', (t) => {
  const a = { ts: iso(NOW - 3000), type: 'FULL_SUITE_RUN', command: 'npm test' };
  const b = { ts: iso(NOW - 2000), kind: 'PRUEBA_B', sessionId: 'ses-a' };
  const c = { ts: iso(NOW - 1000), kind: 'PRUEBA_C' };
  // los dos registros: cada uno una vez
  const both = tmpDir(t);
  for (const l of [a, b]) log.appendEscape(both, l);
  const r1 = log.readEscapes(both);
  assert.deepStrictEqual([r1.estado, r1.filas, r1.malas], ['ok', [a, b], 0]);
  assert.ok(r1.body.equals(fs.readFileSync(path.join(both, 'bypass.log'))), 'sube bypass.log tal cual');
  // la máquina vieja: sólo bypass.log, como hoy
  const old = tmpDir(t);
  writeLines(old, 'bypass.log', [a, '{ roto', b]);
  const r2 = log.readEscapes(old);
  assert.deepStrictEqual([r2.estado, r2.filas, r2.malas], ['ok', [a, b], 1]);
  assert.ok(r2.body.equals(fs.readFileSync(path.join(old, 'bypass.log'))));
  // uno que sólo quedó en el común (bypass.log no se pudo escribir): entra una vez, al final del texto que sube
  writeLines(both, 'signatures.jsonl', [escapeRow(a), escapeRow(b), escapeRow(c), { ts: iso(NOW), signature: 'manual-test', via: 'click' }]);
  const r3 = log.readEscapes(both);
  assert.deepStrictEqual(r3.filas, [a, b, c]);
  assert.strictEqual(r3.body.toString('utf8'), `${JSON.stringify(a)}\n${JSON.stringify(b)}\n${JSON.stringify(c)}\n`);
  // dos iguales en el común piden dos iguales en bypass.log
  const twice = tmpDir(t);
  writeLines(twice, 'bypass.log', [a]);
  writeLines(twice, 'signatures.jsonl', [escapeRow(a), escapeRow(a)]);
  assert.deepStrictEqual(log.readEscapes(twice).filas, [a, a]);
  // sólo en el común
  const onlyCommon = tmpDir(t);
  writeLines(onlyCommon, 'signatures.jsonl', [escapeRow(c)]);
  assert.deepStrictEqual(log.readEscapes(onlyCommon).filas, [c]);
  // el período
  assert.deepStrictEqual(log.readEscapes(both, { desde: iso(NOW - 2500), hasta: iso(NOW - 1000) }).filas, [b]);
});

// 🔴 Falla con: «no hay» dicho cuando el registro no se pudo leer, o un común roto que borra lo que dice bypass.log.
test('R2 readEscapes: sin ninguno es ausente; bypass.log que no se lee, ilegible; el común que no se lee no cambia nada', (t) => {
  const none = tmpDir(t);
  assert.strictEqual(log.readEscapes(none).estado, 'ausente');
  writeLines(none, 'signatures.jsonl', [{ ts: iso(NOW), signature: 'manual-test', via: 'click' }]);
  assert.strictEqual(log.readEscapes(none).estado, 'ausente', 'firmas sin escapes: igual que sin bypass.log');
  const bad = tmpDir(t);
  fs.mkdirSync(path.join(bad, 'bypass.log'));
  assert.strictEqual(log.readEscapes(bad).estado, 'ilegible');
  const a = { ts: iso(NOW), kind: 'PRUEBA_A' };
  const brokenCommon = tmpDir(t);
  writeLines(brokenCommon, 'bypass.log', [a]);
  fs.mkdirSync(path.join(brokenCommon, 'signatures.jsonl'));
  const r = log.readEscapes(brokenCommon);
  assert.deepStrictEqual([r.estado, r.filas, r.comun], ['ok', [a], 'ilegible']);
});

// 🔴 Falla con: el informe del mes, la subida o el tablero que suman dos veces el mismo escape o pierden el de una
//    máquina vieja.
test('R3 el informe del mes, la subida y el tablero cuentan cada escape una vez', (t) => {
  const a = { ts: '2026-11-10T10:00:00.000Z', type: 'FULL_SUITE_RUN', command: 'npm test' };
  const b = { ts: '2026-11-11T10:00:00.000Z', type: 'SESSION_GUARD_OK', command: 'git status' };
  const cases = { both: [[a, b], [escapeRow(a), escapeRow(b)]], old: [[a, b], null], common: [[a], [escapeRow(a), escapeRow(b)]] };
  for (const [name, [old, common]] of Object.entries(cases)) {
    const home = tmpDir(t, 'escapes-home-');
    const state = stateDirOf(home);
    fs.mkdirSync(state, { recursive: true });
    writeLines(state, 'bypass.log', old);
    if (common) writeLines(state, 'signatures.jsonl', common);
    const month = require(path.join(ROOT, 'scripts', 'metrics', 'monthly-report.js')).informe({ home, mes: '2026-11', ahora: '2026-12-05T00:00:00.000Z', modelOf: () => null });
    assert.deepStrictEqual(month.numeros.escapes.bypass.porTipo, { FULL_SUITE_RUN: 1, SESSION_GUARD_OK: 1 }, `informe del mes, ${name}`);
    assert.strictEqual(month.numeros.escapes.bypass.total, 2, `informe del mes, ${name}`);

    const up = runChild(t, ['-e', `const r = require(${JSON.stringify(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js'))}).prepararRegistros({ origen: process.argv[1], destino: process.argv[2], hoy: '2026-12-04' }); process.stdout.write(JSON.stringify(r.fuentes.bypass));`, state, path.join(home, 'subida')]);
    assert.strictEqual(up.status, 0, up.stderr);
    const sent = zlib.gunzipSync(fs.readFileSync(path.join(home, 'subida', 'bypass.log.gz'))).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.deepStrictEqual(sent, [a, b], `la subida, ${name}`);
    if (name === 'old') assert.ok(zlib.gunzipSync(fs.readFileSync(path.join(home, 'subida', 'bypass.log.gz'))).equals(fs.readFileSync(path.join(state, 'bypass.log'))), 'la máquina vieja sube los mismos bytes');

    const red = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'reducer.js'));
    assert.deepStrictEqual(red.FUENTES.bypass.local(path.join(state, 'bypass.log')).texto.split('\n').filter(Boolean).map((l) => JSON.parse(l)), [a, b], `el tablero, ${name}`);
  }
});
