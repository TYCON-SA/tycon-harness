'use strict';
/**
 * requests-go-to-relay.test.js — T-453 tanda 2, T-463 y T-807: con una coordinadora confirmada y viva, la decisión o la
 * firma que pide una sesión de fondo le llega a ella, y de ahí al dueño por cuadro; nunca en la pestaña de esa sesión. La
 * sesión que abrió el dueño (no es de fondo) pregunta y firma en su propia pestaña, salvo con la marca de ausente (T-807).
 *
 * El caso: el cuadro de Hallazgos de una sesión de la MacBook quedó abierto en su pestaña casi dos horas, y la
 * coordinadora sólo veía «esperando un permiso». La sesión no la había abierto la coordinadora, así que el gancho de
 * preguntas la dejaba preguntar ahí; y una firma de una pestaña común iba a su ventana de permiso.
 *
 * Todo en proceso, con una casa de prueba por caso: nada lee ni escribe la casa real.
 *
 * stable-data: las horas de la prueba son relativas a la hora real, porque la lista de firmas hace vencer sus renglones
 * contra ella; ninguna se compara con una fecha fija.
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const G = require('../hooks/background-question-guard.js');
const C = require('../tools/coordination.js');
const DS = require('../lib/delegated-signing.js');
const SL = require('../lib/signature-list.js');
const OA = require('../lib/owner-approvals.js');
const ow = require('../lib/owner-window.js');
const { stateDir } = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const PERFIL = { approvals: { relay_session: 'coordinadora' } };
const COORD = 'ses-coord';
const COMUN = 'ses-comun';
const MIN = 60000;
// cuando `open` abrió la sesión de fondo de la máquina de juguete
const ABIERTA = Date.parse('2026-12-04T10:05:00.000Z');
// dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const MARKER = require('./lib/shell-path.js').shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));

// la coordinadora confirmada se lee del perfil del árbol del arnés, que el clon de trabajo no trae: la ventana y la lista
// lo leen, en esta prueba, de una carpeta con ese perfil
const CON_CLAVE = fs.mkdtempSync(path.join(os.tmpdir(), 'to-coord-clave-'));
fs.writeFileSync(path.join(CON_CLAVE, 'team-profile.json'), JSON.stringify(PERFIL));
const confirmadaSinClave = OA.coordinadoraConfirmada;
OA.coordinadoraConfirmada = (casa, o = {}) => confirmadaSinClave(casa, { ...o, arnes: o.arnes || CON_CLAVE });
process.on('exit', () => fs.rmSync(CON_CLAVE, { recursive: true, force: true }));

/**
 * Una máquina con la coordinadora confirmada y viva, y otra sesión: de fondo y abierta por ella (`kind` bg con su renglón
 * en el registro de las lanzadas, de fábrica) o del dueño. Una de fondo sin renglón la abrió el dueño (T-807).
 */
function maquina(t, { conCoordinadora = true, comun = 'bg' } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'to-coord-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(stateDir(casa), 'coordination'), { recursive: true });
  const arnes = path.join(raiz, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify(PERFIL));
  const sesion = (sid, extra) => fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({
    pid: process.pid, sessionId: sid, name: sid === COORD ? 'Coordinadora' : 'Tero', nameSource: 'peer', status: 'busy', cwd: raiz, startedAt: ABIERTA + 3000, ...extra,
  }));
  sesion(COORD, { kind: 'interactive' });
  sesion(COMUN, { kind: comun });
  fs.writeFileSync(C.launchedFile(casa), JSON.stringify([{ name: 'Tero', cwd: raiz, at: ABIERTA, por: COORD }]));
  if (conCoordinadora) {
    const d = { name: 'relay-designation', status: 'ok', ts: '2026-12-04T10:00:00.000Z', sesion: COORD, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
    fs.writeFileSync(path.join(stateDir(casa), 'gates.log'), `${[d, DS.confirmationRecord(d, '2026-12-04T10:01:00.000Z')].map((l) => JSON.stringify(l)).join('\n')}\n`);
  }
  return { raiz, casa, arnes };
}
const pregunta = (texto = '¿Corrijo el crítico o lo eximo?') => ({ questions: [{ question: texto, header: 'Hallazgos', multiSelect: false, options: [{ label: 'Corrijo', description: 'a' }, { label: 'Eximo', description: 'b' }] }] });
const preguntar = (toy, sid, ahora = Date.now(), texto) => G.decidir({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'AskUserQuestion', tool_input: pregunta(texto), cwd: toy.raiz }, { home: toy.casa, env: {}, arnes: toy.arnes, ahora });

// 🔴 Falla con: la pregunta de una sesión de fondo se muestra en su pestaña, que nadie mira (el caso de Hallazgos)
test('T1 Pregunta_DeUnaSesionDeFondo_VaALaCoordinadora @T-463', (t) => {
  const toy = maquina(t);
  const r = preguntar(toy, COMUN);
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /SendMessage/);
  assert.match(r.reason, /Coordinadora/);
  // la coordinadora pregunta en su pestaña, y sin coordinadora cada sesión pregunta como siempre
  assert.strictEqual(preguntar(toy, COORD), null);
  assert.strictEqual(preguntar(maquina(t, { conCoordinadora: false }), COMUN), null);
});

// 🔴 Falla con: a los minutos de espera, la pregunta vuelve a la pestaña de la sesión
test('T2 Pregunta_NoVuelveALaPestana_AunqueLaCoordinadoraTarde @T-463', (t) => {
  const toy = maquina(t);
  const ahora = Date.now();
  for (const despues of [0, 11, 60, 180]) {
    const r = preguntar(toy, COMUN, ahora + despues * MIN);
    assert.ok(r && r.decision === 'deny', `${despues} min: ${JSON.stringify(r)}`);
    assert.doesNotMatch(r.reason, /le llega a la persona/, `${despues} min`);
  }
  // la coordinadora la sigue viendo en su aviso mientras no la resuelve
  const lineas = C.questionRelayLines({ home: toy.casa }, COORD, ahora + 30 * MIN);
  assert.strictEqual(lineas.length, 1, JSON.stringify(lineas));
  assert.match(lineas[0], /Tero/);
  assert.match(lineas[0], /sin resolver/);
  assert.doesNotMatch(lineas[0], /directo a la persona|le llega a la persona/);
});

// 🔴 Falla con: la lista de firmas apagada aunque haya coordinadora confirmada (el valor de fábrica es «off»)
test('T3 Lista_PrendidaConCoordinadora_PestanaComunQuedaAnotada @T-453', (t) => {
  const toy = maquina(t);
  assert.strictEqual(SL.llave({ casa: toy.casa, arnes: toy.arnes, env: {} }).encendida, true, 'con coordinadora confirmada y viva');
  assert.strictEqual(SL.llave({ casa: maquina(t, { conCoordinadora: false }).casa, arnes: toy.arnes, env: {} }).encendida, false, 'sin coordinadora, lo que diga el perfil');
  // una pestaña común (no de fondo) queda anotada para la coordinadora
  const anotado = SL.alNegar({ casa: toy.casa, deFondo: false, sesion: COMUN, arnes: toy.arnes, env: {}, firma: 'plan-approval', titulo: 'aprobar el plan',
    destino: COMUN, comando: `node ${MARKER} complete-step approve-plan --approved "x"`, palabras: ['node', MARKER, 'complete-step', 'approve-plan', '--approved', 'x'], cwd: toy.raiz, ahora: Date.now() });
  assert.strictEqual(anotado, true);
});

// 🔴 Falla con: una firma de una sesión de fondo con permisos abre la ventana en esa pestaña
test('T4 Ventana_SesionDeFondoConCoordinadora_NoAbreLaVentana_QuedaEnLaLista @T-463', (t) => {
  const INICIO = 'Fri Dec  4 10:00:00 2026';
  const arbol = [{ pid: 1, ppid: 0, inicio: 'Thu Dec  3 08:00:00 2026', comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const pedir = (casa, sid, arnes) => ow.decidir({ lista: { arnes, env: {} },
    evento: { session_id: sid, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `node ${MARKER} mark-tested --acs 1` }, permission_mode: 'default', cwd: '/r' },
    // el árbol tiene la forma de Mac: se juzga con sus reglas en cualquier máquina
    escapes: [], arbol, pid: 201, casa, ahora: Date.now(), plataforma: 'darwin', delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }),
    tramite: () => ({ ok: false, motivo: null }), clasificar: () => null, comprobar: () => null,
  });
  const toy = maquina(t);
  fs.mkdirSync(path.join(toy.casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const r = pedir(toy.casa, COMUN, toy.arnes);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /ya quedó anotado/);
  assert.ok(SL.abiertos(toy.casa, { arnes: toy.arnes, env: {} }).filas.some((f) => f.destino === COMUN), 'el pedido está en la lista');
  // la propia coordinadora, y una máquina sin coordinadora, siguen con la ventana
  assert.strictEqual(pedir(toy.casa, COORD, toy.arnes).decision, 'ask');
  const sin = maquina(t, { conCoordinadora: false });
  fs.mkdirSync(path.join(sin.casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  assert.strictEqual(pedir(sin.casa, COMUN, sin.arnes).decision, 'ask');
});

// 🔴 Falla con: la pregunta o la firma de una pestaña del dueño se va a la lista de la coordinadora con el dueño presente
// (R-14, 11/12: el «aprobado» del dueño en su pestaña no valía y la firma rebotaba entre las dos pestañas)
test('T5 PestanaDelDueno_PreguntaYFirmaEnSuPestana_SalvoConLaMarcaDeAusente @fix-T-807 @fix-T-864', (t) => {
  const INICIO = 'Fri Dec  4 10:00:00 2026';
  const arbol = [{ pid: 1, ppid: 0, inicio: 'Thu Dec  3 08:00:00 2026', comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const pedir = (toy) => ow.decidir({ lista: { arnes: toy.arnes, env: {} },
    evento: { session_id: COMUN, tool_use_id: 'toolu_02', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `node ${MARKER} mark-tested --acs 1` }, permission_mode: 'default', cwd: '/r' },
    escapes: [], arbol, pid: 201, casa: toy.casa, ahora: Date.now(), plataforma: 'darwin', delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }),
    tramite: () => ({ ok: false, motivo: null }), clasificar: () => null, comprobar: () => null,
  });
  const toy = maquina(t, { comun: 'interactive' });
  fs.mkdirSync(path.join(toy.casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  // con el dueño presente: la pregunta se muestra en su pestaña, y la firma abre su ventana, sin renglón en la lista
  assert.strictEqual(preguntar(toy, COMUN), null);
  const r = pedir(toy);
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.ok(!SL.abiertos(toy.casa, { arnes: toy.arnes, env: {} }).filas.some((f) => f.destino === COMUN), 'nada en la lista de la coordinadora');
  // con la marca de ausente: la pregunta y la firma van a la coordinadora, con una sola vía dicha
  require('../lib/owner-away.js').set({ estado: stateDir(toy.casa), quien: 'coordinadora', frase: 'me voy un rato', ahora: Date.now() });
  const q = preguntar(toy, COMUN);
  assert.ok(q && q.decision === 'deny', JSON.stringify(q));
  const f = pedir(toy);
  assert.strictEqual(f.decision, 'deny', f.texto);
  assert.match(f.texto, /ya quedó anotado/);
  assert.ok(SL.abiertos(toy.casa, { arnes: toy.arnes, env: {} }).filas.some((x) => x.destino === COMUN), 'el pedido está en la lista');
});
