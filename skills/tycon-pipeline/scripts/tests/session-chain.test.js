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
 *   T-891  el gancho de lanzamientos ve la vuelta partida (la sella y anota el lanzamiento en el registro de críticos), y
 *          el cruce de críticos cuenta todas las sesiones de la ejecución
 *   T-891  el check-count del camino corto adoptado cuenta los revisores que lanzó la sesión vieja desde el pedido; sin
 *          la cadena no cuentan, lo de antes del pedido tampoco, y un registro de la cadena ilegible falla cerrado
 *
 * Mutaciones que las ponen en rojo: leer sólo el registro de la sesión actual (T1, T2); no filtrar por la hora de
 * arranque (T3); aceptar sólo el renglón de firma de la sesión actual (T5); anotar `process.cwd()` en el carril (T8); contar
 * en el camino corto sólo el registro de la sesión actual (T11); no partir los registros por la hora de la adopción
 * (T11e, T11f); leer sólo `adoptedFrom` (T11g).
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

// ── T-880: la sucesora que nombra la coordinadora ────────────────────────────────────────────────────────────────────
// Sin coordinadora viva, la sesión adopta sola como antes, y su nombre queda en el carril y en el registro de la adopción
test('T7e AdoptSession_SinCoordinadora_AnotaLaSucesora (T-880)', () => {
  const C = conCamino('s-880s-a');
  const r = C.marker('s-880s-b', ['adhoc', 'adopt', 's-880s-a']);
  assert.strictEqual(r.status, 0, salida(r));
  const nuevo = JSON.parse(fs.readFileSync(path.join(C.estado, 'adhoc', 's-880s-b.json'), 'utf8'));
  assert.strictEqual(nuevo.sucesora, 's-880s-b');
  assert.strictEqual(nuevo.nombradaPor, undefined, 'sin coordinadora, nadie la nombró');
  const adopcion = lineasDe(path.join(C.estado, 'adhoc.log')).find((d) => d.kind === 'ADHOC_ADOPT');
  assert.deepStrictEqual([adopcion.sucesora, adopcion.nombradaPor], ['s-880s-b', null]);
  const enGates = lineasDe(path.join(C.estado, 'gates.log')).find((d) => d.name === 'adopt-session');
  assert.strictEqual(enGates.sucesora, 's-880s-b');
});

// 🔴 Falla con: con una coordinadora viva, cualquier sesión adoptaba el camino corto de la que se quedó sin contexto; la
// decisión es que lo adopte la sucesora que ella nombra
test('T7f SucesoraQueAdopta_ConCoordinadora_SoloLaNombrada (T-880)', () => {
  const adhoc = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const d = { de: 'vieja', a: 'nueva', nombradaPor: 'coord', firma: '2026-12-12T10:00:00.000Z' };
  const carril = { firmadaEn: '2026-12-12T10:00:00.000Z' };
  assert.deepStrictEqual(adhoc.sucesoraQueAdopta({ coord: { sid: null }, designacion: null, propio: 'nueva', viejo: 'vieja', carril }), { designacion: null }, 'sin coordinadora, adopta sola');
  assert.deepStrictEqual(adhoc.sucesoraQueAdopta({ coord: { sid: 'coord' }, designacion: d, propio: 'nueva', viejo: 'vieja', carril }), { designacion: d });
  assert.ok(adhoc.sucesoraQueAdopta({ coord: { sid: 'coord' }, designacion: d, propio: 'nueva', viejo: 'vieja', carril: { firmadaEn: '2026-12-12T11:00:00.000Z' } }).motivo,
    'otro carril de la misma sesión, con otra firma, pide otra designación');
  for (const [que, o] of [
    ['sin designación', { coord: { sid: 'coord' }, designacion: null, propio: 'nueva', viejo: 'vieja' }],
    ['nombró a otra', { coord: { sid: 'coord' }, designacion: { ...d, a: 'otra' }, propio: 'nueva', viejo: 'vieja' }],
    ['de otra sesión vieja', { coord: { sid: 'coord' }, designacion: { ...d, de: 'otra' }, propio: 'nueva', viejo: 'vieja' }],
    ['la nombró otra coordinadora', { coord: { sid: 'coord2' }, designacion: d, propio: 'nueva', viejo: 'vieja' }],
    ['sin saber si hay coordinadora', { coord: { error: 'x' }, designacion: d, propio: 'nueva', viejo: 'vieja' }],
  ]) assert.ok(adhoc.sucesoraQueAdopta(o).motivo, que);
});

test('T7g AdhocSuccessor_SinSerLaCoordinadora_NoNombra (T-880)', () => {
  const C = conCamino('s-880n-a');
  const r = C.marker('s-880n-b', ['adhoc', 'successor', JSON.stringify({ de: 's-880n-a', a: 's-880n-b' })]);
  assert.strictEqual(r.status, 1, salida(r));
  assert.match(r.stderr, /la nombra la coordinadora/);
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc-successors')), 'no anotó nada');
  const mal = C.marker('s-880n-b', ['adhoc', 'successor', '{"de":"s-880n-a"}']);
  assert.strictEqual(mal.status, 2, salida(mal));
});

// una designación que quedó de antes no sirve para otra adopción: la adopción sin coordinadora también la borra
test('T7h AdoptSession_SinCoordinadora_BorraLaDesignacionVieja (T-880)', () => {
  const C = conCamino('s-880d-a');
  const f = path.join(C.estado, 'adhoc-successors', 's-880d-a.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ de: 's-880d-a', a: 'otra', nombradaPor: 'coord', firma: 'x' }));
  const r = C.marker('s-880d-b', ['adhoc', 'adopt', 's-880d-a']);
  assert.strictEqual(r.status, 0, salida(r));
  assert.ok(!fs.existsSync(f), 'la designación vieja no queda');
});

// 🔴 Lo que confirmó el pase de T-880: con el registro de la designación ilegible, la coordinadora se tomaba como «no hay»
// y cualquier sesión adoptaba sola; tiene que dar «no se sabe»
test('T7i CoordinadoraVivaDe_RegistroIlegible_NoSeSabe_ConfirmadaYViva_LaDa (T-880)', (t) => {
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const DS = require(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'));
  const casa = tmp('session-chain-coord-');
  const estado = DS.accountPaths(casa).state;
  fs.mkdirSync(estado, { recursive: true });
  assert.deepStrictEqual(ow.coordinadoraVivaDe(casa), { sid: null }, 'sin designación, no hay');
  // designada y confirmada por el dueño, con su sesión viva
  const ts = new Date().toISOString();
  const d = { ts, name: 'relay-designation', status: 'ok', sesion: 'coord-880', rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' };
  fs.appendFileSync(path.join(estado, 'gates.log'), linea(d) + linea(DS.confirmationRecord(d, ts)));
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', '1.json'), JSON.stringify({ sessionId: 'coord-880', pid: process.pid }));
  assert.deepStrictEqual(ow.coordinadoraVivaDe(casa), { sid: 'coord-880' });
  // la sesión terminó: no hay
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', '1.json'), JSON.stringify({ sessionId: 'coord-880', pid: 2147483646 }));
  assert.deepStrictEqual(ow.coordinadoraVivaDe(casa), { sid: null });
  // el registro no se lee: no se sabe
  fs.rmSync(path.join(estado, 'gates.log'));
  fs.mkdirSync(path.join(estado, 'gates.log'));
  assert.ok(ow.coordinadoraVivaDe(casa).error, JSON.stringify(ow.coordinadoraVivaDe(casa)));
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

// ── T-891: el gancho de lanzamientos y el registro de críticos ──────────────────────────────────────────────────────
const ON_ADVISOR_RUN = path.join(SCRIPTS, 'on-advisor-run.js');
const criticos = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
// el gancho registra el lanzamiento del último revisor de la vuelta desde la sesión nueva; sin foto ni registro de autoría
function lanzarDesde(L, sid, advisor) {
  const codigo = `require(${JSON.stringify(ON_ADVISOR_RUN)}).recordLaunch({ sessionId: ${JSON.stringify(sid)}, advisor: ${JSON.stringify(advisor)}, cwd: ${JSON.stringify(L.repo)} })`;
  const env = { ...ambiente(L.home, sid), TYCON_AUTO_SNAPSHOT: '0', TYCON_REVIEW_ROSTER: '0' };
  return spawnSync(process.execPath, ['-e', codigo], { cwd: L.repo, encoding: 'utf8', env, input: '', timeout: 60000, windowsHide: true });
}
const lineasDe = (archivo) => { try { return fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

// 🔴 Falla con: el gancho leía sólo el registro de la sesión nueva; con la vuelta pedida en la adoptada no veía la ronda,
// no la sellaba ni anotaba el lanzamiento en el registro de críticos, aunque check-count ya la cuenta (T-891)
test('T9 Gancho_VueltaPartida_LaSellaYAnotaElLanzamiento (T-891)', () => {
  const sesiones = vueltaPartida('s-891-a', 's-891-b');
  const L = laboratorio('s-891-b', { marcador: { adoptedFrom: 's-891-a' }, registros: { 's-891-a': sesiones['s-891-a'] } });
  const r = lanzarDesde(L, 's-891-b', REVISORES[2]);
  assert.strictEqual(r.status, 0, salida(r));
  const propias = lineasDe(path.join(L.estado, 'advisor-runs', 's-891-b.jsonl'));
  assert.ok(propias.some((d) => d.advisor === REVISORES[2]), 'el lanzamiento queda en el registro de la sesión nueva');
  assert.ok(propias.some((d) => d.event === 'auto-snapshot' && d.iter === 1), `la vuelta completa queda sellada: ${JSON.stringify(propias)}`);
  const lanzados = lineasDe(path.join(L.estado, 'reported-criticals', 's-891-b.jsonl')).filter((d) => d.kind === 'launched');
  assert.deepStrictEqual(lanzados.map((d) => d.advisor), [REVISORES[2]], 'el revisor del set queda como lanzado en el registro de críticos');
});

test('T9b Gancho_UnaSolaSesion_ComoSiempre (T-891) — sin cadena, el registro de la sesión', () => {
  const L = laboratorio('s-891u', { registros: { 's-891u': [{ ts: H(20), event: 'step5-start', expected: [REVISORES[0]], iter: 1, story: '1.1' }] } });
  const r = lanzarDesde(L, 's-891u', REVISORES[0]);
  assert.strictEqual(r.status, 0, salida(r));
  assert.ok(lineasDe(path.join(L.estado, 'advisor-runs', 's-891u.jsonl')).some((d) => d.event === 'auto-snapshot'));
});

// 🔴 Falla con: el sello sin historia de la sesión adoptada (que siguió con otra historia) caía después del pedido de la
// vuelta de ésta y la daba por fotografiada: no se tomaba su foto y la vuelta siguiente corría el set completo (T-891)
test('T9c Gancho_SelloSinHistoriaDeOtraSesion_NoCuenta (T-891) — la vuelta de ésta se sella, con su historia', () => {
  const L = laboratorio('s-891s-b', { marcador: { adoptedFrom: 's-891s-a' }, registros: {
    's-891s-b': [{ ts: H(20), event: 'step5-start', expected: [REVISORES[0], REVISORES[1]], iter: 1, story: '1.1' }, { ts: H(21), advisor: REVISORES[0], story: '1.1' }],
    's-891s-a': [{ ts: H(25), event: 'auto-snapshot', iter: 1 }],
  } });
  const r = lanzarDesde(L, 's-891s-b', REVISORES[1]);
  assert.strictEqual(r.status, 0, salida(r));
  const sellos = lineasDe(path.join(L.estado, 'advisor-runs', 's-891s-b.jsonl')).filter((d) => d.event === 'auto-snapshot');
  assert.deepStrictEqual(sellos.map((d) => [d.iter, d.story]), [[1, '1.1']]);
});

// 🔴 Falla con: el cruce de críticos sumaba la sesión del marcador, la adoptada y la restaurada, pero no las anteriores de
// una cadena de adopciones ni la relanzada con otro id: sus renglones no eran de la corrida (T-891)
test('T10 CruceDeCriticos_TodasLasSesionesDeLaEjecucion (T-891)', () => {
  const { sessionKeys } = criticos.corridaDelMarcador({ sessionId: 'c', adoptedFrom: 'b', sesionesAnteriores: ['a'], restoredFrom: 'r', sesiones: [{ id: 'x' }, { id: 'c' }] }, null);
  assert.deepStrictEqual([...sessionKeys].sort(), ['a', 'b', 'c', 'r', 'x']);
});

// ── T-891: el check-count del camino corto adoptado ─────────────────────────────────────────────────────────────────
// horas recientes: un camino corto sin tocar desde hace horas vence y no se lee
// stable-data: el guion compara el carril con su propio reloj; una hora fija lo daría vencido al día siguiente
const BASE_CAMINO = Date.now() - 40 * 60 * 1000;
const R = (min) => new Date(BASE_CAMINO + min * 60 * 1000).toISOString();

/** Un camino corto firmado por la sesión `vieja`, adoptado por `nueva`, con los revisores pedidos a `desde`. */
function caminoAdoptado(vieja, nueva, { registros = {}, carril = {}, firma = vieja } = {}) {
  const home = tmp('session-chain-adhoc-home-');
  const repo = tmp('session-chain-adhoc-repo-');
  execFileSync('git', ['init', '-q', repo], { windowsHide: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  const estado = estadoDe(home);
  fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
  fs.mkdirSync(path.join(estado, 'advisor-runs'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'gates.log'), linea({ ts: R(5), name: 'adhoc-lane-signed', status: 'ok', destino: firma }));
  fs.writeFileSync(path.join(estado, 'adhoc', `${nueva}.json`), JSON.stringify({
    reason: 'arreglo de prueba del laboratorio', maxFiles: 5, declaredAt: R(5), firmadaEn: R(5), lastTouch: R(25),
    rutas: [path.join(repo, 'src', 'a.js')], adoptedFrom: vieja, adoptedAt: R(25),
    revisoresEsperados: { expected: REVISORES, desde: R(20), repo }, ...carril,
  }));
  for (const [s, lineas] of Object.entries(registros)) {
    const f = path.join(estado, 'advisor-runs', `${s}.jsonl`);
    if (lineas === 'carpeta') fs.mkdirSync(f);
    else fs.writeFileSync(f, lineas.map(linea).join(''));
  }
  const contar = () => spawnSync(process.execPath, [PIPELINE, 'check-count', '--adhoc'], { cwd: repo, encoding: 'utf8', env: ambiente(home, nueva), input: '', timeout: 60000, windowsHide: true });
  const leer = () => JSON.parse(fs.readFileSync(path.join(estado, 'adhoc', `${nueva}.json`), 'utf8'));
  return { contar, leer };
}
const partidaDelCamino = (vieja, nueva) => ({
  [vieja]: [{ ts: R(21), advisor: REVISORES[0] }, { ts: R(22), advisor: REVISORES[1] }],
  [nueva]: [{ ts: R(30), advisor: REVISORES[2] }],
});

// 🔴 Falla con: check-count --adhoc leía sólo el registro de la sesión actual; después de `adhoc adopt`, los revisores
// que lanzó la sesión vieja no contaban y faltaban (T-891)
test('T11 CaminoCortoAdoptado_CheckCountCuentaLosDeLaSesionVieja (T-891)', () => {
  const C = caminoAdoptado('s-891c-a', 's-891c-b', { registros: partidaDelCamino('s-891c-a', 's-891c-b') });
  const r = C.contar();
  assert.strictEqual(r.status, 0, salida(r));
  assert.deepStrictEqual([...C.leer().revisores.ran].sort(), [...REVISORES].sort());
});

test('T11b CaminoCortoSinCadena_LosDeOtraSesionNoCuentan (T-891) — sin `adoptedFrom`, faltan', () => {
  const C = caminoAdoptado('s-891d-a', 's-891d-b', { registros: partidaDelCamino('s-891d-a', 's-891d-b'), carril: { adoptedFrom: undefined }, firma: 's-891d-b' });
  const r = C.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(r.stderr, /faltan 2 de 3/);
});

// 🔴 Falla con: sin la hora del pedido como piso, lo que la sesión vieja lanzó antes de pedir estos revisores contaba
test('T11c CaminoCortoAdoptado_LoDeAntesDelPedidoNoCuenta (T-891)', () => {
  const registros = partidaDelCamino('s-891e-a', 's-891e-b');
  registros['s-891e-a'] = registros['s-891e-a'].map((d) => ({ ...d, ts: R(15) }));
  const C = caminoAdoptado('s-891e-a', 's-891e-b', { registros });
  const r = C.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(r.stderr, /faltan 2 de 3/);
});

// 🔴 Falla con: sin la hora de la adopción como tope, la sesión vieja retomada con su id abría otro carril, lanzaba
// revisores para ése, y le daban verde a éste
test('T11e CaminoCortoAdoptado_LoDeLaSesionViejaDespuesDeAdoptarNoCuenta (T-891)', () => {
  const registros = partidaDelCamino('s-891g-a', 's-891g-b');
  registros['s-891g-a'] = registros['s-891g-a'].map((d) => ({ ...d, ts: R(27) }));
  const C = caminoAdoptado('s-891g-a', 's-891g-b', { registros });
  const r = C.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(r.stderr, /faltan 2 de 3/);
});

// 🔴 Falla con: sin la hora de la adopción como piso, lo que la sesión nueva lanzó para otro carril antes de adoptar
// éste contaba
test('T11f CaminoCortoAdoptado_LoDeLaSesionNuevaAntesDeAdoptarNoCuenta (T-891)', () => {
  const registros = partidaDelCamino('s-891h-a', 's-891h-b');
  registros['s-891h-b'] = [{ ts: R(23), advisor: REVISORES[2] }];
  const C = caminoAdoptado('s-891h-a', 's-891h-b', { registros });
  const r = C.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(r.stderr, new RegExp(`faltan 1 de 3[^\\n]*${REVISORES[2]}`));
});

// 🔴 Falla con: leer sólo `adoptedFrom` y no las sesiones de antes en una cadena de adopciones (A → B → C)
test('T11g CaminoCortoAdoptadoDosVeces_CuentaLaCadenaEntera (T-891)', () => {
  const registros = { 's-891i-a': [{ ts: R(21), advisor: REVISORES[0] }], 's-891i-b': [{ ts: R(22), advisor: REVISORES[1] }], 's-891i-c': [{ ts: R(30), advisor: REVISORES[2] }] };
  const C = caminoAdoptado('s-891i-a', 's-891i-c', { registros, carril: { adoptedFrom: 's-891i-b', sesionesAnteriores: ['s-891i-a'] } });
  const r = C.contar();
  assert.strictEqual(r.status, 0, salida(r));
});

// 🔴 Falla con: un registro de la cadena que no se puede leer se tomaba como vacío; faltar por eso no dice por qué
test('T11d CaminoCortoAdoptado_RegistroIlegible_FallaCerradoYLoDice (T-891)', () => {
  const registros = partidaDelCamino('s-891f-a', 's-891f-b');
  registros['s-891f-a'] = 'carpeta';
  const C = caminoAdoptado('s-891f-a', 's-891f-b', { registros });
  const r = C.contar();
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(r.stderr, /no pude leer el registro de revisores de la sesión s-891f-a/);
  assert.strictEqual(C.leer().revisores, undefined);
});
