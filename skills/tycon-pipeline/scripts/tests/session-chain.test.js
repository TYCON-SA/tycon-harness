#!/usr/bin/env node
'use strict';
/**
 * session-chain.test.js — lo que hizo una ejecución sigue valiendo cuando pasa a otra sesión.
 *
 *   T-781  después de `adopt-session`, check-count cuenta también los revisores lanzados en la sesión adoptada
 *   T-783  la sesión relanzada con otro id cuenta la vuelta lanzada con el id anterior (las sesiones del marcador)
 *          · una vuelta de otra historia, de antes de que arrancara la ejecución, no cuenta
 *          · un registro de la cadena que no se puede leer: falla cerrado y lo dice
 *   T-880  el camino corto de una sesión que terminó lo toma la que sigue su trabajo (adhoc-take.js, @story-10.34): la
 *          firma del dueño sigue valiendo y no pide otra; con la sesión vieja viva, o con un camino corto propio
 *          abierto, no lo toma. `adopt-session`, `adhoc adopt` y `adhoc successor` ya no lo pasan
 *   T-756  el camino corto pedido con `--repo` de otra carpeta anota esa carpeta, no la de quien lo pidió
 *   T-891  el gancho de lanzamientos ve la vuelta partida (la sella y anota el lanzamiento en el registro de críticos), y
 *          el cruce de críticos cuenta todas las sesiones de la ejecución
 *   T-891  el check-count del camino corto adoptado cuenta los revisores que lanzó la sesión vieja desde el pedido; sin
 *          la cadena no cuentan, lo de antes del pedido tampoco, y un registro de la cadena ilegible falla cerrado
 *   T-1779 después de `adopt-session`, la vuelta que sus revisores vieron entera en la sesión vieja sigue constando (su
 *          sello y sus lanzamientos), y el alcance del arreglo compara contra la vuelta que selló la sesión vieja
 *
 * Mutaciones que las ponen en rojo: leer sólo el registro de la sesión actual (T1, T2); no filtrar por la hora de
 * arranque (T3); aceptar sólo el renglón de firma de la sesión actual (T5); anotar `process.cwd()` en el carril (T8); contar
 * en el camino corto sólo el registro de la sesión actual (T11); no partir los registros por la hora de la adopción
 * (T11e, T11f); leer sólo `adoptedFrom` (T11g); buscar los sellos de las vueltas sólo con la sesión actual (T17).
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
const { samePath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'path-forms.js'));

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

// La toma por la clave, en proceso, con la vida de la casa de juguete: lo que hacía `adhoc adopt` lo hace ahora la toma
// (adhoc-take.js, @story-10.34), con las mismas reglas de vida
const toma = require(path.join(SCRIPTS, 'lib', 'adhoc-take.js'));
const { liveness } = require(path.join(SCRIPTS, 'lib', 'session-liveness.js'));
const tomarPorLaClave = (C, propio, viejo) => toma.tomarTrabajo({ stateDir: C.estado, propio, viejo, via: 'clave',
  vida: (s) => liveness(s, { home: C.home }),
  deClaude: (s) => fs.existsSync(path.join(C.home, '.claude', 'projects', '-r', `${s}.jsonl`)) });

// 🔴 Falla con: adopt-session buscaba sólo el marcador de una historia y decía que no existía; la sesión que retomaba
// tenía que pedir un camino corto nuevo, con otro click del dueño (T-880). Ahora la que sigue el trabajo lo toma sola
test('T5 TomaDelCaminoCorto_SinOtraFirma (T-880, @story-10.34)', () => {
  const C = conCamino('s-880-a');
  const r = tomarPorLaClave(C, 's-880-b', 's-880-a');
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc', 's-880-a.json')), 'la sesión vieja queda sin el camino corto');
  const nuevo = JSON.parse(fs.readFileSync(path.join(C.estado, 'adhoc', 's-880-b.json'), 'utf8'));
  assert.strictEqual(nuevo.adoptedFrom, 's-880-a');
  // en Windows la toma lleva la ruta del bash de Git (/r/…) a la de Windows (R:\…): es la misma ruta
  assert.strictEqual(nuevo.allowedFiles.length, C.carril.allowedFiles.length);
  nuevo.allowedFiles.forEach((p, i) => assert.ok(samePath(p, C.carril.allowedFiles[i]), `${p} ≠ ${C.carril.allowedFiles[i]}`));
  // la firma del dueño era para la sesión vieja y sigue valiendo para la que tomó
  assert.ok(io.adhocFirmado(C.estado, 's-880-b', nuevo), 'la firma del carril tomado vale');
  // la firma no se transfiere a un carril que no dice de quién viene
  assert.strictEqual(io.adhocFirmado(C.estado, 's-880-b', { ...nuevo, adoptedFrom: undefined, sesionesAnteriores: undefined }), null);
});

// adopt-session sobre un camino corto ya no adopta: dice que lo toma sola la sesión que sigue el trabajo
test('T5b AdoptSession_DeUnCaminoCorto_DiceQueLoTomaSola (@story-10.34)', () => {
  const C = conCamino('s-880z-a');
  const r = C.marker('s-880z-b', ['adopt-session', 's-880z-a']);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(r.stderr, /lo toma sola con adhoc get/);
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880z-a.json')));
});

test('T6 Toma_CaminoCortoDeUnaSesionViva_NoToma (T-880)', () => {
  const C = conCamino('s-880v-a', { vivo: true });
  const r = tomarPorLaClave(C, 's-880v-b', 's-880v-a');
  assert.notStrictEqual(r.codigo, 0);
  assert.match(r.motivo, /viva/);
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880v-a.json')), 'no se tocó el de la sesión viva');
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc', 's-880v-b.json')));
});

test('T7 Toma_ConCaminoCortoPropioAbierto_NoToma (T-880)', () => {
  const C = conCamino('s-880p-a');
  const propio = { ...C.carril, reason: 'el propio, abierto' };
  fs.writeFileSync(path.join(C.estado, 'adhoc', 's-880p-b.json'), JSON.stringify(propio));
  const r = tomarPorLaClave(C, 's-880p-b', 's-880p-a');
  assert.notStrictEqual(r.codigo, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(C.estado, 'adhoc', 's-880p-b.json'), 'utf8')).reason, 'el propio, abierto');
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880p-a.json')));
});

test('T7b Toma_SinRegistroNiConversacionDeClaude_NoToma (T-880) — puede ser de Codex, viva', () => {
  const C = conCamino('s-880c-a', { registro: false });
  const r = tomarPorLaClave(C, 's-880c-b', 's-880c-a');
  assert.notStrictEqual(r.codigo, 0);
  assert.match(r.motivo, /Codex/);
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880c-a.json')));
});

test('T7c Toma_SinRegistroConConversacionDeClaude_Toma (T-880) — la sesión de Claude que terminó', () => {
  const C = conCamino('s-880t-a', { registro: false, conversacion: true });
  const r = tomarPorLaClave(C, 's-880t-b', 's-880t-a');
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880t-b.json')));
});

// 🔴 Falla con: adoptar leía el carril crudo y le ponía la hora de ahora: un carril vencido, firmado hace días, volvía a
// abrir el portón sin un click nuevo
test('T7d Toma_CaminoCortoVencido_NoLoRevive (T-880)', () => {
  const C = conCamino('s-880x-a', { hora: '2026-01-01T00:00:00.000Z' });
  const r = tomarPorLaClave(C, 's-880x-b', 's-880x-a');
  assert.notStrictEqual(r.codigo, 0);
  assert.match(r.motivo, /venció/);
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc', 's-880x-b.json')));
});

// `adhoc adopt` y `adhoc successor` ya no existen: salen 2 y no anotan nada
test('T7g AdhocAdoptYSuccessor_YaNoExisten (@story-10.34)', () => {
  const C = conCamino('s-880n-a');
  for (const args of [['adhoc', 'successor', JSON.stringify({ de: 's-880n-a', a: 's-880n-b' })], ['adhoc', 'adopt', 's-880n-a']]) {
    const r = C.marker('s-880n-b', args);
    assert.strictEqual(r.status, 2, salida(r));
    assert.match(r.stderr, /ya no existe/);
  }
  assert.ok(!fs.existsSync(path.join(C.estado, 'adhoc-successors')), 'no anotó nada');
  assert.ok(fs.existsSync(path.join(C.estado, 'adhoc', 's-880n-a.json')));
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
  // el registro no se lee: no se sabe. En Mac y Linux pasa a ser una carpeta (leerla da EISDIR, también con root). En
  // Windows una carpeta se abre y se lee vacía (el lector lee lo que dice su tamaño, 0): ahí se niega con los permisos,
  // y donde no frenan no se mide
  const NA = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'no-access.js'));
  const registro = path.join(estado, 'gates.log');
  const enWindows = process.platform === 'win32';
  if (enWindows && !NA.frenan()) { t.diagnostic(`registro ilegible: no medido, ${NA.SIN_FRENO}`); return; }
  if (enWindows) NA.sinLecturaPorPermiso(registro); else NA.sinLectura(registro);
  try {
    assert.ok(ow.coordinadoraVivaDe(casa).error, JSON.stringify(ow.coordinadoraVivaDe(casa)));
  } finally { NA.devolver(registro); }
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

// ── T-933: la foto, el registro de autoría y la vuelta manual con la vuelta partida ──────────────────────────────────
const FROZEN = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
const lineasDeGates = (L) => lineasDe(path.join(L.estado, 'gates.log'));
// la vuelta 1 congelada por la sesión vieja: su registro de vueltas, con el sello del árbol que leyeron los revisores
function vueltaCongeladaEn(L, sid, { story = '1.1', ts = H(19), tree = 'sellado-933' } = {}) {
  const dir = path.join(L.estado, 'frozen', sid);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'vueltas.jsonl'), linea({ ts, tipo: 'revisores', etiqueta: 'rev-iter1', story, repos: [{ repo: L.repo, tree, copy: null }] }));
}

// 🔴 Falla con: la guarda de snapshot-iter leía sólo el registro de la sesión propia; con la vuelta partida no veía el
// pedido de la ronda y la foto salía «sin verificar» con el aviso de retomar la corrida en otra sesión
test('T12 Foto_VueltaPartida_SeVerifica (T-933) — la guarda lee el registro de la ejecución entera', () => {
  const L = laboratorio('s-933f-b', { marcador: { adoptedFrom: 's-933f-a' }, registros: vueltaPartida('s-933f-a', 's-933f-b') });
  const r = spawnSync(process.execPath, [MARKER, 'snapshot-iter', '1'], { cwd: L.repo, encoding: 'utf8', env: ambiente(L.home, 's-933f-b'), input: '', timeout: 60000, windowsHide: true });
  assert.strictEqual(r.status, 0, salida(r));
  assert.doesNotMatch(r.stderr, /sin verificar/, salida(r));
  const iter = lineasDeGates(L).filter((d) => d.name === 'advisors-iter' && d.iter === 1);
  assert.ok(iter.length && iter.every((d) => d.verificada !== false), JSON.stringify(iter));
});

test('T12b Foto_UnaSolaSesion_SinRegistro_SigueSinVerificar (T-933) — sin cadena, como siempre', () => {
  const L = laboratorio('s-933u');
  const r = spawnSync(process.execPath, [MARKER, 'snapshot-iter', '1'], { cwd: L.repo, encoding: 'utf8', env: ambiente(L.home, 's-933u'), input: '', timeout: 60000, windowsHide: true });
  assert.strictEqual(r.status, 0, salida(r));
  assert.match(r.stderr, /sin verificar/);
});

// 🔴 Falla con: el registro de autoría buscaba la vuelta congelada sólo en la sesión nueva; la congeló la vieja, así que
// llevaba el sello del árbol de la carpeta y no el que leyeron los revisores
test('T13 RegistroDeAutoria_VueltaPartida_LlevaElSelloDeLaVuelta (T-933)', () => {
  const sesiones = vueltaPartida('s-933r-a', 's-933r-b');
  const L = laboratorio('s-933r-b', { marcador: { adoptedFrom: 's-933r-a' }, registros: { 's-933r-a': sesiones['s-933r-a'] } });
  vueltaCongeladaEn(L, 's-933r-a');
  const codigo = `require(${JSON.stringify(ON_ADVISOR_RUN)}).recordLaunch({ sessionId: 's-933r-b', advisor: ${JSON.stringify(REVISORES[2])}, cwd: ${JSON.stringify(L.repo)} })`;
  const r = spawnSync(process.execPath, ['-e', codigo], { cwd: L.repo, encoding: 'utf8', env: { ...ambiente(L.home, 's-933r-b'), TYCON_AUTO_SNAPSHOT: '0' }, input: '', timeout: 60000, windowsHide: true });
  assert.strictEqual(r.status, 0, salida(r));
  const rosters = [];
  const buscar = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) buscar(p); else if (n.name === 'review-roster.json') rosters.push(p); } };
  buscar(L.repo);
  buscar(L.home);
  assert.strictEqual(rosters.length, 1, `un registro de autoría: ${JSON.stringify(rosters)}\n${salida(r)}`);
  assert.strictEqual(JSON.parse(fs.readFileSync(rosters[0], 'utf8')).tree_sha, 'sellado-933');
});

test('T13b UltimaVueltaDeLaEjecucion_OtraHistoriaODeAntes_NoCuenta (T-933)', () => {
  const L = laboratorio('s-933v-b');
  vueltaCongeladaEn(L, 's-933v-a', { story: '0.9', ts: H(25), tree: 'otra-historia' });
  vueltaCongeladaEn(L, 's-933v-a', { ts: H(5), tree: 'de-antes' });
  vueltaCongeladaEn(L, 's-933v-a', { story: null, ts: H(26), tree: 'sin-historia' });
  const sesiones = ['s-933v-b', 's-933v-a'];
  assert.strictEqual(FROZEN.ultimaVueltaDeLaEjecucion(L.estado, sesiones, 'revisores', { desde: ARRANQUE, story: '1.1' }), null);
  vueltaCongeladaEn(L, 's-933v-a', { ts: H(20), tree: 'la-de-esta' });
  assert.strictEqual(FROZEN.ultimaVueltaDeLaEjecucion(L.estado, sesiones, 'revisores', { desde: ARRANQUE, story: '1.1' }).repos[0].tree, 'la-de-esta');
  vueltaCongeladaEn(L, 's-933v-b', { ts: H(30), tree: 'la-nueva' });
  assert.strictEqual(FROZEN.ultimaVueltaDeLaEjecucion(L.estado, sesiones, 'revisores', { desde: ARRANQUE, story: '1.1' }).repos[0].tree, 'la-nueva');
  // sin hora de arranque, sólo la sesión actual, como ultimaVuelta
  assert.strictEqual(FROZEN.ultimaVueltaDeLaEjecucion(L.estado, sesiones, 'revisores', { story: '1.1' }).repos[0].tree, 'la-nueva');
});

// La vuelta manual con dos sesiones: con la ronda formal pedida y sellada en la vieja, un revisor llamado a mano en la
// nueva abre su vuelta. Se pone en rojo si la vuelta manual se cuenta sólo sobre el registro de la sesión nueva
test('T14 VueltaManual_DosSesiones_SeCuenta (T-933)', () => {
  const vieja = [{ ts: H(10), event: 'run-start', story: '1.1' }, { ts: H(20), event: 'step5-start', expected: [REVISORES[0]], iter: 1, story: '1.1' },
    { ts: H(21), advisor: REVISORES[0], story: '1.1' }, { ts: H(22), event: 'auto-snapshot', iter: 1, story: '1.1' }];
  const L = laboratorio('s-933m-b', { marcador: { adoptedFrom: 's-933m-a' }, registros: { 's-933m-a': vieja } });
  // con la vuelta manual prendida (lanzarDesde la apaga junto con la foto)
  const codigo = `require(${JSON.stringify(ON_ADVISOR_RUN)}).recordLaunch({ sessionId: 's-933m-b', advisor: ${JSON.stringify(REVISORES[1])}, cwd: ${JSON.stringify(L.repo)} })`;
  const r = spawnSync(process.execPath, ['-e', codigo], { cwd: L.repo, encoding: 'utf8', env: { ...ambiente(L.home, 's-933m-b'), TYCON_REVIEW_ROSTER: '0' }, input: '', timeout: 60000, windowsHide: true });
  assert.strictEqual(r.status, 0, salida(r));
  const manual = lineasDe(path.join(L.estado, 'advisor-runs', 's-933m-b.jsonl')).filter((d) => d.event === 'manual-iter');
  assert.deepStrictEqual(manual.map((d) => d.iter), ['1.1'], JSON.stringify(lineasDe(path.join(L.estado, 'advisor-runs', 's-933m-b.jsonl'))));
});

// 🔴 Falla con: un `step5-start` sin historia de la sesión vieja, anotado después de que pasó a otra historia, entraba al
// conteo y abría para ésta la ronda de la otra
test('T15 MarcaDeRondaSinHistoria_DespuesDePasarAOtra_NoEntra (T-933)', () => {
  const dir = tmp('session-chain-runs-');
  fs.writeFileSync(path.join(dir, 'b.jsonl'), linea({ ts: H(20), event: 'step5-start', iter: 1, story: '1.1' }));
  fs.writeFileSync(path.join(dir, 'a.jsonl'), [{ ts: H(12), event: 'step5-start', iter: 1 }, { ts: H(30), event: 'run-start', story: '0.9' },
    { ts: H(31), event: 'step5-start', iter: 1 }].map(linea).join(''));
  const r = ronda.lineasDeLaEjecucion({ marker: { startedAt: ARRANQUE, storyId: '1.1', adoptedFrom: 'a' }, sid: 'b', dir });
  assert.deepStrictEqual(r.lineas.map((d) => d.ts), [H(12), H(20)], 'la de antes de pasar a otra historia entra; la de después, no');
});

// 🔴 Falla con: la vuelta congelada se buscaba sólo en la sesión actual; con la vuelta sellada por la sesión vieja, la
// foto al lanzar de la nueva decía «la vuelta 1 no tiene su sello» y el registro de autoría llevaba otro sello (T-933)
test('T16 FotoAlLanzar_VueltaSelladaPorLaSesionVieja_LaEncuentra (T-933)', () => {
  const L = laboratorio('s-933s-b', { marcador: { adoptedFrom: 's-933s-a' }, registros: vueltaPartida('s-933s-a', 's-933s-b') });
  const git = (...a) => execFileSync('git', ['-C', L.repo, ...a], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
  const v = FROZEN.sealAndFreeze({ stateDir: L.estado, sid: 's-933s-a', etiqueta: 'rev-iter1', repos: [L.repo], story: '1.1' });
  assert.ok(!v.error, v.error);
  const r = spawnSync(process.execPath, [MARKER, 'snapshot-iter', '1', '--at-launch'], { cwd: L.repo, encoding: 'utf8', env: ambiente(L.home, 's-933s-b'), input: '', timeout: 60000, windowsHide: true });
  assert.strictEqual(r.status, 0, salida(r));
  assert.match(r.stdout, /al-lanzar/);
});

// 🔴 Falla con: después de adopt-session, los sellos de las vueltas se buscaban sólo con la sesión nueva. La vuelta que
// los revisores vieron entera en la sesión adoptada dejaba de constar, el corte volvía al cierre de la primera vuelta y
// la corrida pedía repetir una vuelta ya limpia (T-1779). Lo mismo el alcance del arreglo entre dos vueltas.
test('T17 AdoptSession_LosSellosDeLaSesionViejaSiguenValiendo (T-1779, @story-10.34)', () => {
  const ft = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  const rs = require(path.join(SCRIPTS, 'lib', 'round-seen.js'));
  const fx = require(path.join(SCRIPTS, 'lib', 'fix-scope.js'));
  const estado = tmp('session-chain-sellos-');
  const vueltas = (s, l) => { fs.mkdirSync(path.join(estado, 'frozen', s), { recursive: true }); fs.writeFileSync(path.join(estado, 'frozen', s, 'vueltas.jsonl'), l.map(linea).join('')); };
  const sello = (ts, etiqueta, story = '1.1', tree = 'abc') => ({ ts, tipo: 'revisores', etiqueta, story, repos: [{ repo: '/r', tree }] });
  vueltas('vieja', [sello(H(5), 'rev-iter1', '1.1', 'viejo'), sello(H(15), 'rev-iter1'), sello(H(16), 'rev-iter9', '2.2')]);
  vueltas('nueva', [sello(H(40), 'rev-iter2', '1.1', 'def')]);
  fs.mkdirSync(path.join(estado, 'advisor-runs'));
  fs.writeFileSync(path.join(estado, 'advisor-runs', 'vieja.jsonl'), [{ ts: H(10), event: 'run-start', story: '1.1' },
    { ts: H(16), event: 'step5-start', expected: REVISORES, iter: 1 }, ...REVISORES.map((a, i) => ({ ts: H(17 + i), advisor: a, story: '1.1' }))].map(linea).join(''));
  const adoptada = { storyId: '1.1', startedAt: ARRANQUE, sessionId: 'nueva', adoptedFrom: 'vieja', iterations: { 1: { sellos: { '/r': 'abc' } } } };
  // el sello de la vuelta 1 es el de la sesión vieja, de esta historia y de después del arranque
  assert.strictEqual(ft.vueltaSelladaDelMarcador(estado, adoptada, 'nueva', 'rev-iter1').ts, H(15));
  assert.strictEqual(ft.vueltaSelladaDelMarcador(estado, adoptada, 'nueva', 'rev-iter9'), null, 'la vuelta de otra historia no es de ésta');
  assert.strictEqual(rs.rondaVistaEntera({ stateDir: estado, sid: 'nueva', marker: adoptada, n: 1 }), true);
  assert.deepStrictEqual(fx.alcanceDelArreglo({ stateDir: estado, sid: 'nueva', story: '1.1', marker: adoptada }), { iter: 2, repos: [{ repo: '/r', hasta: 'def', desde: 'abc' }] });
  // sin la cadena (la sesión nueva sola), como antes: no hay sello que mirar
  const sola = { ...adoptada, adoptedFrom: undefined };
  assert.strictEqual(rs.rondaVistaEntera({ stateDir: estado, sid: 'nueva', marker: sola, n: 1 }), false);
  assert.strictEqual(fx.alcanceDelArreglo({ stateDir: estado, sid: 'nueva', story: '1.1', marker: sola }), null);
  // un registro de la cadena que no se lee: no se sabe si la vieron entera
  fs.renameSync(path.join(estado, 'advisor-runs', 'vieja.jsonl'), path.join(estado, 'vieja.jsonl'));
  fs.mkdirSync(path.join(estado, 'advisor-runs', 'vieja.jsonl'));
  assert.strictEqual(rs.rondaVistaEntera({ stateDir: estado, sid: 'nueva', marker: adoptada, n: 1 }), false);
});

// 🔴 Falla con: el corte de sesión leía los revisores lanzados sólo en la sesión actual. Después de adopt-session en
// «Hallazgos», los que lanzó la sesión vieja no constaban en vuelo y se ofrecía cortar con revisores corriendo; un
// registro de la cadena ilegible se tomaba como vacío (T-1779, revisión de Fable).
test('T18 AdoptSession_ElCorteVeLosRevisoresDeLaSesionVieja (T-1779, @story-10.34)', () => {
  const SC = require(path.join(SCRIPTS, 'lib', 'session-cut.js'));
  const home = tmp('session-chain-corte-');
  const estado = estadoDe(home);
  fs.mkdirSync(path.join(estado, 'advisor-runs'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'advisor-runs', 'vieja.jsonl'), [{ ts: H(20), event: 'step5-start', expected: REVISORES, iter: 1 },
    ...REVISORES.map((a, i) => ({ ts: H(21 + i), advisor: a, story: '1.1' }))].map(linea).join(''));
  const marker = { storyId: '1.1', startedAt: ARRANQUE, sessionId: 'nueva', adoptedFrom: 'vieja' };
  const hechos = () => SC.hechos({ home, env: {}, sesion: 'nueva', marker, paso: 'findings', estado, deps: { clave: () => ({ value: 'on' }) } });
  assert.deepStrictEqual([...hechos().enVuelo].sort(), [...REVISORES].sort(), 'los lanzados por la sesión vieja siguen en vuelo');
  // sin la cadena, la sesión nueva sola no lanzó ninguno
  assert.deepStrictEqual(SC.hechos({ home, env: {}, sesion: 'nueva', marker: { ...marker, adoptedFrom: undefined }, paso: 'findings', estado, deps: { clave: () => ({ value: 'on' }) } }).enVuelo, []);
  // un registro de la cadena que no se lee no se finge vacío
  fs.renameSync(path.join(estado, 'advisor-runs', 'vieja.jsonl'), path.join(estado, 'vieja.jsonl'));
  fs.mkdirSync(path.join(estado, 'advisor-runs', 'vieja.jsonl'));
  assert.throws(hechos, /no pude leer los revisores lanzados/);
});
