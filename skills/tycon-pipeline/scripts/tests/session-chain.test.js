#!/usr/bin/env node
'use strict';
/**
 * session-chain.test.js — lo que hizo una ejecución sigue valiendo cuando pasa a otra sesión.
 *
 *   T-781  después de `adopt-session`, check-count cuenta también los revisores lanzados en la sesión adoptada
 *   T-783  la sesión relanzada con otro id cuenta la vuelta lanzada con el id anterior (las sesiones del marcador)
 *          · una vuelta de otra historia, de antes de que arrancara la ejecución, no cuenta
 *          · un registro de la cadena que no se puede leer: falla cerrado y lo dice
 *   T-880  `adopt-session` de una sesión que sólo tenía un camino corto lo adopta: la firma del dueño sigue valiendo y
 *          no pide otra; con la sesión vieja viva, o con un camino corto propio abierto, no adopta
 *   T-756  el camino corto pedido con `--repo` de otra carpeta anota esa carpeta, no la de quien lo pidió
 *
 * Mutaciones que las ponen en rojo: leer sólo el registro de la sesión actual (T1, T2); no filtrar por la hora de
 * arranque (T3); aceptar sólo el renglón de firma de la sesión actual (T5); anotar `process.cwd()` en el carril (T8).
 *
 * Todo corre con una HOME de laboratorio y carpetas temporales; nada toca la casa real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/session-chain.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const MARKER = path.join(SCRIPTS, 'marker.js');
const ronda = require(path.join(SCRIPTS, 'lib', 'advisor-round.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
// la carpeta del estado en una HOME de laboratorio sin `.tycon/`
const estadoDe = (home) => path.join(home, '.claude', '.tycon-pipeline');
const linea = (o) => `${JSON.stringify(o)}\n`;
// horas fijas, una detrás de otra: el orden de las líneas sale de su hora
const H = (min) => new Date(Date.UTC(2026, 11, 11, 20, min, 0)).toISOString();
const ARRANQUE = H(10);
const REVISORES = ['tycon-plugin-tests-coverage', 'tycon-plugin-security-basics', 'tycon-silent-failure-hunter'];

function ambiente(home, sid) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^TYCON_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$|^NODE_OPTIONS$/.test(k)) delete e[k];
  return { ...e, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_PACKS_DEFAULT: 'none', TYCON_LANE_LLM: '0', TYCON_TIME_TRACKING: 'none' };
}

/** Una HOME con el marcador de la ejecución en la sesión `sid` y los registros de revisores de cada sesión. */
function laboratorio(sid, { marcador = {}, registros = {} } = {}) {
  const home = tmp('session-chain-home-');
  const repo = tmp('session-chain-repo-');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\ntitle: "x"\nstatus: in-progress\n---\n# 1.1\n');
  const estado = estadoDe(home);
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(estado, 'advisor-runs'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', `${sid}.json`), JSON.stringify({ storyId: '1.1', storyPath: 'specs/story-1.1.md', repoPath: repo, sessionId: sid, startedAt: ARRANQUE, ...marcador }));
  for (const [s, lineas] of Object.entries(registros)) {
    const f = path.join(estado, 'advisor-runs', `${s}.jsonl`);
    if (lineas === 'carpeta') fs.mkdirSync(f);
    else fs.writeFileSync(f, lineas.map(linea).join(''));
  }
  const contar = () => spawnSync(process.execPath, [PIPELINE, 'check-count', '--story', 'specs/story-1.1.md', '--repo', repo], { cwd: repo, encoding: 'utf8', env: ambiente(home, sid), input: '', timeout: 60000, windowsHide: true });
  return { home, repo, estado, contar };
}
const salida = (r) => `${r.stdout}\n${r.stderr}`;
// la vuelta 1: pedida en la sesión vieja con dos revisores lanzados ahí, y el tercero en la nueva
const vueltaPartida = (vieja, nueva) => ({
  [vieja]: [{ ts: H(10), event: 'run-start', story: '1.1' }, { ts: H(20), event: 'step5-start', expected: REVISORES, iter: 1 },
    { ts: H(21), advisor: REVISORES[0], story: '1.1' }, { ts: H(22), advisor: REVISORES[1], story: '1.1' }],
  [nueva]: [{ ts: H(30), advisor: REVISORES[2], story: '1.1' }],
});

// 🔴 Falla con: check-count leía sólo el registro de la sesión nueva; la vuelta pedida en la adoptada no se veía y fallaba
// cerrado, y la única salida era --trust-ran firmado por la persona (T-781)
test('T1 AdoptSession_CheckCountCuentaLaVueltaPartida (T-781) — la sesión que adoptó cuenta los revisores de la adoptada', () => {
  const L = laboratorio('s-781-b', { marcador: { adoptedFrom: 's-781-a' }, registros: vueltaPartida('s-781-a', 's-781-b') });
  const r = L.contar();
  assert.strictEqual(r.status, 0, salida(r));
  assert.match(r.stdout, /corrieron los 3 advisors esperados/);
});

// 🔴 Falla con: la sesión relanzada vuelve con otro id y sin `adoptedFrom`; el marcador lleva la lista de sesiones que
// pasaron por la ejecución, y check-count no la miraba (T-783)
test('T2 SesionRelanzada_CheckCountSigueLasSesionesDelMarcador (T-783)', () => {
  const L = laboratorio('s-783-b', { marcador: { sesiones: [{ id: 's-783-a' }, { id: 's-783-b' }] }, registros: vueltaPartida('s-783-a', 's-783-b') });
  const r = L.contar();
  assert.strictEqual(r.status, 0, salida(r));
});

// 🔴 Falla con: sin filtrar por la hora de arranque, la vuelta completa de otra historia, anterior a esta ejecución, le
// da verde a una ejecución que todavía no lanzó revisores
test('T3 VueltaDeAntesDelArranque_NoCuenta — otra historia de la sesión adoptada no da verde', () => {
  const L = laboratorio('s-ant-b', { marcador: { adoptedFrom: 's-ant-a' }, registros: {
    's-ant-a': [{ ts: H(1), event: 'step5-start', expected: [REVISORES[0]], iter: 1 }, { ts: H(2), advisor: REVISORES[0], story: '0.9' }],
  } });
  const r = L.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /no hay step5-start/);
});

// 🔴 Falla con: sin mirar la historia de cada línea, la sesión adoptada que siguió con otra historia le daba a ésta su
// vuelta completa (un verde falso), aunque a esta vuelta le falta un revisor
test('T3b OtraHistoriaDeLaSesionAdoptada_NoSuma — la vuelta de otra historia, posterior al arranque, no cuenta', () => {
  const L = laboratorio('s-oh-b', { marcador: { adoptedFrom: 's-oh-a' }, registros: {
    's-oh-b': [{ ts: H(20), event: 'step5-start', expected: [REVISORES[0], REVISORES[1]], iter: 1, story: '1.1' }, { ts: H(21), advisor: REVISORES[0], story: '1.1' }],
    's-oh-a': [{ ts: H(30), event: 'run-start', story: '0.9' }, { ts: H(31), event: 'step5-start', expected: [REVISORES[2]], iter: 1, story: '0.9' },
      { ts: H(32), advisor: REVISORES[2], story: '0.9' }],
  } });
  const r = L.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), new RegExp(REVISORES[1]));
});

test('T4 RegistroDeLaCadenaIlegible_FallaCerradoYLoDice', () => {
  const L = laboratorio('s-ileg-b', { marcador: { adoptedFrom: 's-ileg-a' }, registros: { 's-ileg-a': 'carpeta', 's-ileg-b': [{ ts: H(30), advisor: REVISORES[2], story: '1.1' }] } });
  const r = L.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /s-ileg-a/);
});

test('T4b LineasDeLaEjecucion_UnaSolaSesion_ComoHoy — sin cadena, el registro de la sesión tal cual', () => {
  const dir = tmp('session-chain-runs-');
  fs.writeFileSync(path.join(dir, 's1.jsonl'), linea({ ts: H(1), advisor: 'x' }) + linea({ advisor: 'sin-hora' }));
  const r = ronda.lineasDeLaEjecucion({ marker: { startedAt: ARRANQUE }, sid: 's1', dir });
  assert.deepStrictEqual(r.lineas.map((l) => l.advisor), ['x', 'sin-hora']);
  assert.deepStrictEqual(r.problemas, []);
  // sin marcador ni registro: nada, sin problema (todavía no lanzó revisores)
  assert.deepStrictEqual(ronda.lineasDeLaEjecucion({ marker: null, sid: 'nadie', dir }), { lineas: [], problemas: [], sesiones: ['nadie'] });
});

// ── T-880: adoptar un camino corto ───────────────────────────────────────────────────────────────────────────────────
function conCamino(sid, { vivo = false, registro = true, conversacion = false, hora } = {}) {
  const home = tmp('session-chain-adhoc-');
  const estado = estadoDe(home);
  fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
  // la hora del carril: la de ahora (un carril vence a las horas sin tocarse), o la que pide la prueba
  // stable-data: el guion compara el carril con su propio reloj; una hora fija lo daría vencido al día siguiente
  const ts = hora || new Date().toISOString();
  const carril = { reason: 'arreglo del combo de clientes', maxFiles: 5, allowedFiles: ['/r/src/a.js'], files: ['/r/src/a.js'], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', via: 'click', by: sid, cwd: '/r' };
  fs.writeFileSync(path.join(estado, 'adhoc', `${sid}.json`), JSON.stringify(carril));
  fs.appendFileSync(path.join(estado, 'gates.log'), linea({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid }));
  // el registro de la sesión: viva con el pid de esta prueba, o con un pid que ya no existe
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  if (registro) fs.writeFileSync(path.join(home, '.claude', 'sessions', '1.json'), JSON.stringify({ sessionId: sid, pid: vivo ? process.pid : 2147483646 }));
  // la conversación de Claude de la sesión: sin registro, es lo que dice que fue de Claude y terminó
  if (conversacion) {
    fs.mkdirSync(path.join(home, '.claude', 'projects', '-r'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'projects', '-r', `${sid}.jsonl`), linea({ type: 'user', cwd: '/r' }));
  }
  const marker = (como, args) => spawnSync(process.execPath, [MARKER, ...args], { encoding: 'utf8', env: ambiente(home, como), input: '', timeout: 60000, windowsHide: true });
  return { home, estado, carril, marker };
}

// 🔴 Falla con: adopt-session buscaba sólo el marcador de una historia y decía que no existía; la sesión que retomaba
// tenía que pedir un camino corto nuevo, con otro click del dueño (T-880)
test('T5 AdoptSession_AdoptaElCaminoCorto_SinOtraFirma (T-880)', () => {
  const C = conCamino('s-880-a');
  const r = C.marker('s-880-b', ['adopt-session', 's-880-a']);
  assert.strictEqual(r.status, 0, salida(r));
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc', 's-880-a.json')), 'la sesión vieja queda sin el camino corto');
  const nuevo = JSON.parse(fs.readFileSync(path.join(C.estado, 'adhoc', 's-880-b.json'), 'utf8'));
  assert.strictEqual(nuevo.adoptedFrom, 's-880-a');
  assert.deepStrictEqual(nuevo.allowedFiles, C.carril.allowedFiles);
  // la firma del dueño era para la sesión vieja y sigue valiendo para la que adoptó
  assert.ok(io.adhocFirmado(C.estado, 's-880-b', nuevo), 'la firma del carril adoptado vale');
  // la firma no se transfiere a un carril que no dice de quién viene
  assert.strictEqual(io.adhocFirmado(C.estado, 's-880-b', { ...nuevo, adoptedFrom: undefined, sesionesAnteriores: undefined }), null);
});

test('T6 AdoptSession_CaminoCortoDeUnaSesionViva_NoAdopta (T-880)', () => {
  const C = conCamino('s-880v-a', { vivo: true });
  const r = C.marker('s-880v-b', ['adopt-session', 's-880v-a']);
  assert.notStrictEqual(r.status, 0, salida(r));
  assert.match(salida(r), /viva/);
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880v-a.json')), 'no se tocó el de la sesión viva');
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc', 's-880v-b.json')));
});

test('T7 AdoptSession_ConCaminoCortoPropioAbierto_NoAdopta (T-880)', () => {
  const C = conCamino('s-880p-a');
  const propio = { ...C.carril, reason: 'el propio, abierto' };
  fs.writeFileSync(path.join(C.estado, 'adhoc', 's-880p-b.json'), JSON.stringify(propio));
  const r = C.marker('s-880p-b', ['adopt-session', 's-880p-a']);
  assert.notStrictEqual(r.status, 0, salida(r));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(C.estado, 'adhoc', 's-880p-b.json'), 'utf8')).reason, 'el propio, abierto');
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880p-a.json')));
});

test('T7b AdoptSession_SinRegistroNiConversacionDeClaude_NoAdopta (T-880) — puede ser de Codex, viva', () => {
  const C = conCamino('s-880c-a', { registro: false });
  const r = C.marker('s-880c-b', ['adopt-session', 's-880c-a']);
  assert.notStrictEqual(r.status, 0, salida(r));
  assert.match(salida(r), /Codex/);
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880c-a.json')));
});

test('T7c AdoptSession_SinRegistroConConversacionDeClaude_Adopta (T-880) — la sesión de Claude que terminó', () => {
  const C = conCamino('s-880t-a', { registro: false, conversacion: true });
  const r = C.marker('s-880t-b', ['adopt-session', 's-880t-a']);
  assert.strictEqual(r.status, 0, salida(r));
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880t-b.json')));
});

// 🔴 Falla con: adoptar leía el carril crudo y le ponía la hora de ahora: un carril vencido, firmado hace días, volvía a
// abrir el portón sin un click nuevo
test('T7d AdoptSession_CaminoCortoVencido_NoLoRevive (T-880)', () => {
  const C = conCamino('s-880x-a', { hora: '2026-01-01T00:00:00.000Z' });
  const r = C.marker('s-880x-b', ['adopt-session', 's-880x-a']);
  assert.notStrictEqual(r.status, 0, salida(r));
  assert.match(salida(r), /venció/);
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc', 's-880x-b.json')));
});

// ── T-756: la carpeta del carril ─────────────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: el carril anotaba `cwd: process.cwd()`, la carpeta de quien lo pidió; `adhoc test --repo` y la base del
// carril miraban esa carpeta y no la de la lista (T-756)
test('T8 AdhocSet_ConRepoDeOtraCarpeta_AnotaEsaCarpeta (T-756)', () => {
  const home = tmp('session-chain-756-');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const repo = tmp('session-chain-756-repo-');
  const otra = tmp('session-chain-756-otra-');
  execFileSync('git', ['init', '-q', repo], { windowsHide: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  const pedido = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido, '--repo', repo], { cwd: otra, encoding: 'utf8', input: '', timeout: 60000, windowsHide: true, env: conVentana(ambiente(home, 's-756')) });
  assert.strictEqual(r.status, 0, salida(r));
  const carril = JSON.parse(fs.readFileSync(path.join(estadoDe(home), 'adhoc', 's-756.json'), 'utf8'));
  assert.strictEqual(carril.cwd, repo);
  assert.deepStrictEqual(carril.allowedFiles, [path.join(repo, 'src', 'a.js')]);
});
