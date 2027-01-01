'use strict';
/**
 * background-question-guard.test.js — una sesión que abrió la coordinadora (`coordination.js open`) no le pregunta a la
 * persona: con la coordinadora confirmada y viva, el freno le niega el cuadro de opciones y el dictado, y le dice qué
 * mandarle. Todo con una casa de juguete: nada lee la casa real.
 * stable-data: las horas son fijas; ninguna prueba depende del día.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const GANCHO = path.join(RAIZ, 'scripts', 'hooks', 'background-question-guard.js');
const G = require(GANCHO);
const C = require('../tools/coordination.js');
const DS = require('../lib/delegated-signing.js');
const oa = require('../lib/owner-approvals.js');
const ow = require('../lib/owner-window.js');
const { harnessCopy } = require('./lib/harness-copy.js');
const { stateDir } = require(path.join(RAIZ,'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const AT = Date.parse('2026-11-04T23:03:39.000Z');
const COORD = 'ses-coord';
const LANZADA = 'ses-acme1';
const PERFIL = { approvals: { relay_session: 'coordinadora' } };
/** El gancho como proceso: corre desde una copia del arnés con el perfil del equipo en su árbol. */
function ganchoConPerfil() {
  const copia = harnessCopy();
  fs.writeFileSync(path.join(copia, 'team-profile.json'), JSON.stringify(PERFIL));
  return path.join(copia, 'scripts', 'hooks', 'background-question-guard.js');
}

function casaNueva(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-question-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(stateDir(casa), 'coordination'), { recursive: true });
  const carpeta = path.join(raiz, 'puesto-1');
  fs.mkdirSync(carpeta);
  // el perfil del equipo, en el árbol del arnés: sin approvals.relay_session no hay coordinadora confirmada
  const arnes = path.join(raiz, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify(PERFIL));
  return { raiz, casa, carpeta, arnes };
}

/** Un archivo de sesión como lo escribe Claude Code: viva con este pid; muerta con uno que no existe. */
function sesion(toy, sid, { nombre, viva = true, ...extra } = {}) {
  fs.writeFileSync(path.join(toy.casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({
    pid: viva ? process.pid : 999999, sessionId: sid, name: nombre || sid, nameSource: 'peer', status: 'busy', cwd: toy.carpeta, ...extra,
  }));
}

function designar(toy, sid = COORD, { confirmada = true } = {}) {
  const d = { name: 'relay-designation', status: 'ok', ts: '2026-11-04T20:00:00.000Z', sesion: sid, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
  const lineas = [d, ...(confirmada ? [DS.confirmationRecord(d, '2026-11-04T20:01:00.000Z')] : [])];
  fs.writeFileSync(path.join(stateDir(toy.casa), 'gates.log'), `${lineas.map((l) => JSON.stringify(l)).join('\n')}\n`);
}

const lanzadas = (toy, renglones) => fs.writeFileSync(C.launchedFile(toy.casa), JSON.stringify(renglones));

/** La máquina del caso: la coordinadora confirmada y viva, y «Acme1» abierta por `open` hace un rato. */
function maquina(t, { startedAt = AT + 7000, conRenglon = true } = {}) {
  const toy = casaNueva(t);
  designar(toy);
  sesion(toy, COORD, { nombre: 'Coordinadora', kind: 'interactive', cwd: toy.raiz });
  sesion(toy, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt });
  if (conRenglon) lanzadas(toy, [{ name: 'Acme1', cwd: toy.carpeta, at: AT, por: COORD }]);
  return toy;
}

const pregunta = (texto = '¿Aprobás el plan de la tanda C?') => ({ questions: [{ question: texto, header: 'Plan', multiSelect: false, options: [{ label: 'Sí', description: 'a' }, { label: 'No', description: 'b' }] }] });
const evento = (sid, tool_name = 'AskUserQuestion', tool_input = pregunta()) => ({ hook_event_name: 'PreToolUse', session_id: sid, tool_name, tool_input, cwd: '/r' });
const decidir = (toy, ev, env = {}) => G.decidir(ev, { home: toy.casa, env, arnes: toy.arnes });

test('T1 Lanzada_AskUserQuestion_SeNiega @story-8.211 @ac-1', (t) => {
  const toy = maquina(t);
  const r = decidir(toy, evento(LANZADA));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /Coordinadora/);
  assert.match(r.reason, new RegExp(COORD));
  assert.match(r.reason, /SendMessage/);
  assert.match(r.reason, /tres renglones/);
  assert.match(r.reason, /ruta/);
  // el gancho como proceso: la negativa sale como decisión de la herramienta
  const p = spawnSync(process.execPath, [ganchoConPerfil()], { input: JSON.stringify(evento(LANZADA)), encoding: 'utf8', env: { ...process.env, HOME: toy.casa, USERPROFILE: toy.casa, TYCON_BG_QUESTION_GUARD: '' } });
  assert.strictEqual(p.status, 0, p.stderr);
  const out = JSON.parse(p.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /SendMessage/);
});

test('T2 Lanzada_DictadoSeNiega_ExitPlanModePasa @story-8.211 @ac-2', (t) => {
  const toy = maquina(t);
  assert.strictEqual(decidir(toy, evento(LANZADA, 'mcp__spokenly__ask_user_dictation', { question: '¿Seguimos?' })).decision, 'deny');
  assert.strictEqual(decidir(toy, evento(LANZADA, 'ExitPlanMode', { plan: '# plan' })), null);
  const lenta = maquina(t, { startedAt: AT + C.LAUNCH_TIMEOUT_MS + 30000 });
  assert.strictEqual(decidir(lenta, evento(LANZADA)).decision, 'deny', 'un lanzador lento se reconoce igual');
});

test('T3 Lanzada_PreguntaDeFirma_TalCual @story-8.211 @ac-3', (t) => {
  const toy = maquina(t);
  const delPlan = pregunta(`¿Aprobás aprobar el plan? (firma plan-approval · sesión ${LANZADA} · código fabb4d5f)`);
  // T-453: sin renglón en la lista del dueño, la coordinadora no tiene cómo mostrarla (copiada no vale): se muestra acá
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', delPlan)), null);
  // con su renglón, la pasa la coordinadora: la pregunta va tal cual
  fs.writeFileSync(path.join(toy.arnes, 'team-profile.json'), JSON.stringify({ approvals: { ...PERFIL.approvals, signature_list: 'on' } }));
  const SL = require('../lib/signature-list.js');
  for (const firma of ['plan-approval', 'adhoc-lane:sobre-cupo', 'control-change']) {
    SL.anotarFirma({ casa: toy.casa, firma, titulo: firma, sesion: LANZADA, destino: LANZADA, comando: `node marker.js ${firma}`, palabras: ['node', 'marker.js', firma], cwd: toy.carpeta, ahora: Date.now() });
  }
  const plan = decidir(toy, evento(LANZADA, 'AskUserQuestion', delPlan));
  assert.strictEqual(plan.decision, 'deny');
  assert.match(plan.reason, /con el click repetís el comando acá/);
  // un cambio de control lo completa la coordinadora en su pestaña (T-2482)
  const control = decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Aprobás un cambio de control? (firma control-change · sesión ${LANZADA} · código 0c1d2e3f)`)));
  assert.match(control.reason, /con el click la completa ella ahí: no repitas el comando acá/);
  assert.match(plan.reason, /tal cual/);
  assert.doesNotMatch(plan.reason, /terminal/);
  const cupo = decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Pasás el tope? (firma adhoc-lane:sobre-cupo · sesión ${LANZADA} · código 0a1b2c3d)`)));
  assert.strictEqual(cupo.decision, 'deny');
  assert.match(cupo.reason, /tal cual/);
});

// Nombrar o retirar a la coordinadora sólo lo aprueba un click en la pestaña que trabaja. Una coordinadora nueva que
// abrió la vieja con `open` (15/11) no podía mostrar ese cuadro y quedaba sólo la terminal: ahora lo muestra en su
// pestaña, donde lo contesta el dueño (o por control remoto). La negativa ya no ofrece la terminal (T-453).
test('T27 BgGuard_SoloClickDeLaPropiaSesion_Pasa — el cuadro de nombrar la coordinadora se muestra en su pestaña', (t) => {
  const toy = maquina(t);
  const propia = decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Nombrás coordinadora a esta sesión? (firma designation-set · sesión ${LANZADA} · código 1a2b3c4d)`)));
  assert.strictEqual(propia, null, JSON.stringify(propia));
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿La retirás? (firma designation-withdraw · sesión ${LANZADA} · código 1a2b3c4e)`))), null);
  // el sello de otra sesión o una pregunta libre siguen yendo a la coordinadora; una firma que no es de sólo click, sin
  // renglón en la lista, también se muestra acá (T-453, T37)
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Nombrás coordinadora? (firma designation-set · sesión ses-otra · código 1a2b3c4d)`))).decision, 'deny');
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Aprobás el plan? (firma plan-approval · sesión ${LANZADA} · código fabb4d5f)`))), null);
  assert.strictEqual(decidir(toy, evento(LANZADA)).decision, 'deny');
  // con otra pregunta en el mismo cuadro, o dos sellos en una, va a la coordinadora (lo encontró el pase adversarial)
  const dos = { questions: [pregunta(`¿Nombrás coordinadora? (firma designation-set · sesión ${LANZADA} · código 1a2b3c4d)`).questions[0],
    pregunta(`¿Aprobás el plan? (firma plan-approval · sesión ${LANZADA} · código fabb4d5f)`).questions[0]] };
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', dos)).decision, 'deny');
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Nombrás? (firma designation-set · sesión ${LANZADA} · código 1a2b3c4d) ¿Y el plan? (firma plan-approval · sesión ${LANZADA} · código fabb4d5f)`))).decision, 'deny');
  // la negativa del freno de firmas lo dice: el cuadro va en esta pestaña y se avisa a la coordinadora; la terminal no se
  // ofrece (T-453)
  const cuadro = oa.cuadroDe({ firma: 'designation-set', destino: LANZADA, que: 'nombrar coordinadora', siSaleMal: 'x', huella: '1a2b3c4d',
    soloClick: true, descripciones: ['Esa sesión firma en tu nombre.', 'No cambia nada.'] });
  const r = ow.negarSinVentana('esta sesión corre de fondo', ['designation-set'], LANZADA, cuadro, true, false, { name: 'Coordinadora', sid: COORD });
  assert.match(r.texto, /mostrale AskUserQuestion/);
  assert.match(r.texto, /SendMessage/);
  assert.match(r.texto, /Coordinadora/);
  assert.match(r.texto, /control remoto/);
  assert.doesNotMatch(r.texto, /terminal/);
});

// T-807 (criterio del dueño, 11/12 y 12/12): la sesión que abrió el dueño pregunta en su pestaña, sea de fondo o no; sólo
// con la marca de ausente va a la coordinadora. Las de fondo que abrió la coordinadora van a ella (T-463: nadie mira su pestaña)
test('T4 InteractivaEnSuPestana_DeFondoALaCoordinadora @story-8.211 @ac-4 @T-463 @fix-T-807', (t) => {
  const toy = maquina(t);
  sesion(toy, 'ses-interactiva', { nombre: 'Acme1', kind: 'interactive', startedAt: AT + 7000 });
  assert.strictEqual(decidir(toy, evento('ses-interactiva')), null, 'una pestaña del dueño pregunta en su pestaña');
  sesion(toy, 'ses-a-mano', { nombre: 'Acme2', kind: 'bg', startedAt: AT + 7000 });
  assert.strictEqual(decidir(toy, evento('ses-a-mano')), null, 'una de fondo que abrió el dueño pregunta en su pestaña (T-807)');
  assert.strictEqual(decidir(toy, evento(LANZADA)).decision, 'deny', 'la de fondo que abrió la coordinadora va a ella');
  assert.strictEqual(decidir(toy, evento(COORD)), null, 'la coordinadora pregunta en su pestaña');
  // con la marca de ausente, la del dueño también va a la coordinadora (que le avisa), y el texto dice por qué
  const OA = require('../lib/owner-away.js');
  OA.set({ estado: stateDir(toy.casa), quien: 'coordinadora', frase: 'me voy un rato', ahora: Date.now() });
  const conMarca = decidir(toy, evento('ses-interactiva'));
  assert.strictEqual(conMarca.decision, 'deny', 'con la marca, va a la coordinadora');
  assert.match(JSON.stringify(conMarca), /El dueño marcó que no está/);
  assert.doesNotMatch(JSON.stringify(conMarca), /Esta sesión la abrió la coordinadora/);
  // la marca ilegible cuenta como que no está: pregunta en su pestaña, y queda anotado
  fs.writeFileSync(path.join(stateDir(toy.casa), OA.ARCHIVO), '{ roto');
  assert.strictEqual(decidir(toy, evento('ses-interactiva')), null, 'marca ilegible: en su pestaña');
});

// Producto A: una sesión que abrió la coordinadora quedó quieta con su pregunta negada y la coordinadora sin enterarse
const MIN = 60000;
test('T20 Lanzada_CoordinadoraQueNoResuelveLaPregunta_NoVuelveALaPestana @T-463', (t) => {
  const toy = maquina(t);
  const en = (ahora, texto) => G.decidir(evento(LANZADA, 'AskUserQuestion', pregunta(texto)), { home: toy.casa, env: {}, arnes: toy.arnes, ahora });
  assert.strictEqual(en(AT).decision, 'deny', 'la primera vez va a la coordinadora');
  const relevos = () => C.questionRelays(toy.casa);
  assert.strictEqual(relevos().length, 1, 'el freno anota la pregunta que le mandó');
  assert.match(en(AT).reason, /aviso de cada turno/, 'y le dice a la sesión que la coordinadora la ve');
  assert.strictEqual(en(AT + 9 * MIN).decision, 'deny', 'dentro de los 10 minutos, la espera');
  assert.strictEqual(relevos().length, 1, 'la misma espera no se anota dos veces');
  // T-463: la pregunta no vuelve a la pestaña de la sesión por más que la coordinadora tarde
  assert.strictEqual(en(AT + 11 * MIN).decision, 'deny', 'la misma pregunta, sin resolver: sigue en la coordinadora');
  assert.strictEqual(en(AT + 12 * MIN).decision, 'deny', 'y si la repite, también');
  assert.doesNotMatch(en(AT + 12 * MIN).reason, /le llega a la persona/);
  assert.strictEqual(en(AT + 41 * MIN, '¿Seguimos con la tanda D?').decision, 'deny', 'una nueva, también');
});

test('T20b Lanzada_CoordinadoraQueContesto_LaPreguntaSiguienteVuelveAEsperarla', (t) => {
  // la coordinadora contestó la primera y la sesión hace otra una hora después: no se saltea a la coordinadora
  const toy = maquina(t);
  const en = (ahora, texto) => G.decidir(evento(LANZADA, 'AskUserQuestion', pregunta(texto)), { home: toy.casa, env: {}, arnes: toy.arnes, ahora });
  assert.strictEqual(en(AT, '¿Aprobás el plan?').decision, 'deny');
  assert.strictEqual(en(AT + 60 * MIN, '¿Abro el pedido?').decision, 'deny');
});

test('T21 PreguntaNegada_LaCoordinadoraSeEnteraEnSuAviso', (t) => {
  const toy = maquina(t);
  G.decidir(evento(LANZADA), { home: toy.casa, env: {}, arnes: toy.arnes, ahora: AT });
  const lineas = C.questionRelayLines({ home: toy.casa }, COORD, AT + 3 * MIN);
  assert.strictEqual(lineas.length, 1, JSON.stringify(lineas));
  assert.match(lineas[0], /Acme1/);
  assert.match(lineas[0], /SendMessage|mensajes/);
  assert.match(lineas[0], /hace 3 min/, 'cuánto hace que espera');
  assert.deepStrictEqual(C.questionRelayLines({ home: toy.casa }, 'ses-otra', AT + 3 * MIN), [], 'a otra sesión no se le avisa');
  // nunca dice que se le pasó a la persona
  assert.doesNotMatch(lineas[0], /directo a la persona|le llega a la persona/);
  // T-824: sale una sola vez; en los turnos siguientes ya no, aunque siga dentro de la hora
  // 🔴 mutación: no anotar las dichas (vuelve a salir a los 20 min, como antes)
  assert.deepStrictEqual(C.questionRelayLines({ home: toy.casa }, COORD, AT + 20 * MIN), [], 'una pregunta ya dicha no se repite');
  assert.deepStrictEqual(C.questionRelayLines({ home: toy.casa }, COORD, AT + 80 * MIN), [], 'después de una hora ya no sale');
});

test('T5 SinCoordinadoraViva_Pasa @story-8.211 @ac-5', (t) => {
  const sin = maquina(t);
  fs.rmSync(path.join(stateDir(sin.casa), 'gates.log'));
  assert.strictEqual(decidir(sin, evento(LANZADA)), null, 'sin designación');
  const sinConfirmar = maquina(t);
  designar(sinConfirmar, COORD, { confirmada: false });
  assert.strictEqual(decidir(sinConfirmar, evento(LANZADA)), null, 'designada sin confirmar');
  const muerta = maquina(t);
  sesion(muerta, COORD, { nombre: 'Coordinadora', kind: 'interactive', viva: false });
  assert.strictEqual(decidir(muerta, evento(LANZADA)), null, 'con la coordinadora muerta');
  const ella = maquina(t);
  designar(ella, LANZADA);
  assert.strictEqual(decidir(ella, evento(LANZADA)), null, 'la que pregunta es la coordinadora');
});

test('T6 SinRenglonDeLaCoordinadora_PreguntaEnSuPestana @story-8.211 @ac-6 @T-807', (t) => {
  // T-807: una de fondo sin su renglón en el registro de las lanzadas no la abrió la coordinadora: pregunta en su pestaña
  const otra = maquina(t, { conRenglon: false });
  lanzadas(otra, [{ name: 'Acme1', cwd: path.join(otra.raiz, 'otra-carpeta'), at: AT, por: COORD }]);
  assert.strictEqual(decidir(otra, evento(LANZADA)), null, 'mismo nombre, otra carpeta');
  const vieja = maquina(t, { startedAt: AT + 2 * 3600000 });
  assert.strictEqual(decidir(vieja, evento(LANZADA)), null, 'mismo nombre y carpeta, arrancada dos horas después y sin trabajo que la ate');
  // un nombre de más de 40 letras: el archivo de sesión llega recortado, y el renglón se compara recortado igual
  const largo = 'Acme'.repeat(13);
  const larga = maquina(t, { conRenglon: false });
  sesion(larga, LANZADA, { nombre: largo, kind: 'bg', startedAt: AT + 7000 });
  lanzadas(larga, [{ name: largo, cwd: larga.carpeta, at: AT, por: COORD }]);
  assert.strictEqual(decidir(larga, evento(LANZADA)).decision, 'deny', 'un nombre largo se reconoce');
});

/** El archivo del trabajo de fondo como lo escribe Claude Code: `jobs/<jobId>/state.json`, con la hora en que se creó. */
function trabajo(toy, jobId, creado) {
  fs.mkdirSync(path.join(toy.casa, '.claude', 'jobs', jobId), { recursive: true });
  fs.writeFileSync(path.join(toy.casa, '.claude', 'jobs', jobId, 'state.json'), JSON.stringify({ sessionId: LANZADA, createdAt: new Date(creado).toISOString() }));
}

test('T39 DeFondoQueRelanzoClaudeCode_SigueSiendoDeLaCoordinadora @T-807', (t) => {
  // Claude Code relanza un trabajo de fondo con otro proceso: el archivo de sesión arranca horas después de `open`, pero el
  // trabajo conserva la hora en que se creó. Sin este respaldo, la sesión que abrió la coordinadora le preguntaría en una
  // pestaña que nadie mira (T-463)
  // 🔴 mutación: comparar sólo la hora del archivo de sesión (la relanzada pregunta en su pestaña)
  const relanzada = maquina(t, { startedAt: AT + 3 * 3600000 });
  sesion(relanzada, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 3 * 3600000, jobId: 'acme1job' });
  trabajo(relanzada, 'acme1job', AT + 4000);
  assert.strictEqual(decidir(relanzada, evento(LANZADA)).decision, 'deny', 'el trabajo se creó con `open`: va a la coordinadora');
  // un trabajo creado a mano, horas después de un `open` con el mismo nombre y carpeta, no es de ella
  const aMano = maquina(t, { startedAt: AT + 3 * 3600000 });
  sesion(aMano, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 3 * 3600000, jobId: 'acme1job' });
  trabajo(aMano, 'acme1job', AT + 3 * 3600000 - 2000);
  assert.strictEqual(decidir(aMano, evento(LANZADA)), null, 'creado a mano: en su pestaña');
  // un id de trabajo que no es un nombre de carpeta no se sigue
  const raro = maquina(t, { startedAt: AT + 3 * 3600000 });
  sesion(raro, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 3 * 3600000, jobId: '../../x' });
  assert.strictEqual(decidir(raro, evento(LANZADA)), null);
  // el renglón de una relanzada no se borra al día: sigue viva y atada a él
  const vieja = maquina(t, { startedAt: AT + 30 * 3600000 });
  sesion(vieja, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 30 * 3600000, jobId: 'acme1job' });
  trabajo(vieja, 'acme1job', AT + 4000);
  C.pruneLaunched({ home: vieja.casa, now: AT + 31 * 3600000 });
  assert.strictEqual(C.readLaunched(vieja.casa).length, 1, 'el renglón sigue');
  // la que relanzó la coordinadora (`relaunch --id`): su renglón es de la hora del relanzamiento, su trabajo de la del primer
  // `open`; si Claude Code la vuelve a levantar, la reconoce el id del trabajo que anotó `relaunch`
  // 🔴 mutación: no comparar el id del trabajo (ninguna de las dos horas cae en la ventana)
  const relanzadaPorElla = maquina(t, { startedAt: AT + 5 * 3600000, conRenglon: false });
  sesion(relanzadaPorElla, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 5 * 3600000, jobId: 'acme1job' });
  trabajo(relanzadaPorElla, 'acme1job', AT - 10 * 3600000);
  lanzadas(relanzadaPorElla, [{ name: 'Acme1', cwd: relanzadaPorElla.carpeta, at: AT, por: COORD, job: 'acme1job' }]);
  assert.strictEqual(decidir(relanzadaPorElla, evento(LANZADA)).decision, 'deny', 'relanzada por la coordinadora: va a ella');
  // el archivo del trabajo está y no se lee: ante la duda, va a la coordinadora, y queda anotado
  const ilegible = maquina(t, { startedAt: AT + 3 * 3600000 });
  sesion(ilegible, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 3 * 3600000, jobId: 'acme1job' });
  trabajo(ilegible, 'acme1job', AT + 4000);
  fs.writeFileSync(path.join(ilegible.casa, '.claude', 'jobs', 'acme1job', 'state.json'), '{ a medio escribir');
  const r = decidir(ilegible, evento(LANZADA));
  assert.strictEqual(r.decision, 'deny', 'trabajo ilegible: a la coordinadora');
  assert.match(r.reason, /No pude leer qué sesiones abrió la coordinadora/);
  assert.match(fs.readFileSync(path.join(stateDir(ilegible.casa), 'hook-errors.log'), 'utf8'), /no pude leer el archivo del trabajo acme1job/);
  // y la poda no borra su renglón viejo mientras el archivo no se lee
  C.pruneLaunched({ home: ilegible.casa, now: AT + 31 * 3600000 });
  assert.strictEqual(C.readLaunched(ilegible.casa).length, 1, 'ante la duda, el renglón sigue');
});

test('T40 Relaunch_AnotaElIdDelTrabajo @T-807', (t) => {
  const toy = casaNueva(t);
  C.noteLaunched({ home: toy.casa, now: AT, name: 'Acme1', cwd: toy.carpeta, por: COORD, job: 'acme1job' });
  C.noteLaunched({ home: toy.casa, now: AT, name: 'Acme2', cwd: toy.carpeta, por: COORD });
  const [a, b] = C.readLaunched(toy.casa);
  assert.strictEqual(a.job, 'acme1job');
  assert.ok(!('job' in b), 'sin id, el renglón queda como antes');
});

test('T7 SinDato_DeFondoFrenaYLaDelDuenoPregunta @story-8.211 @ac-7 @T-463 @fix-T-807', (t) => {
  // el registro roto con una sesión de fondo: ante la duda, niega, y queda anotado
  const rota = maquina(t);
  fs.writeFileSync(C.launchedFile(rota.casa), '{ no es json');
  // T-463: el registro de las lanzadas ya no decide; con la coordinadora viva, la pregunta va a ella igual
  const r = decidir(rota, evento(LANZADA));
  assert.strictEqual(r.decision, 'deny');
  // la pestaña del dueño pregunta en su pestaña aunque el registro esté roto: no lo necesita (T-807)
  const interactiva = maquina(t);
  fs.writeFileSync(C.launchedFile(interactiva.casa), '{ no es json');
  sesion(interactiva, 'ses-tab', { nombre: 'Tab', kind: 'interactive' });
  assert.strictEqual(decidir(interactiva, evento('ses-tab')), null);
  // el archivo de la propia sesión ilegible: si la variable de Claude Code dice que es de fondo, va a la coordinadora;
  // sin ninguna de las dos señales, pregunta en su pestaña (no se frena por un error, T-807), y la duda queda anotada
  const ilegible = maquina(t);
  fs.writeFileSync(path.join(ilegible.casa, '.claude', 'sessions', `${LANZADA}.json`), '{ roto');
  assert.strictEqual(decidir(ilegible, evento(LANZADA), { CLAUDE_JOB_DIR: '/tmp/job' }).decision, 'deny');
  assert.strictEqual(decidir(ilegible, evento(LANZADA)), null, 'sin ninguna señal: en su pestaña');
  assert.match(fs.readFileSync(path.join(stateDir(ilegible.casa), 'hook-errors.log'), 'utf8'), new RegExp(`no sé si ${LANZADA} es de fondo .*: pregunta en su pestaña`));
  // la designación ilegible: no hay coordinadora que se pueda confirmar, pregunta
  const sinDesignacion = maquina(t);
  fs.rmSync(path.join(stateDir(sinDesignacion.casa), 'gates.log'));
  fs.mkdirSync(path.join(stateDir(sinDesignacion.casa), 'gates.log'));
  assert.strictEqual(decidir(sinDesignacion, evento(LANZADA)), null);
  const apagado = maquina(t);
  assert.strictEqual(decidir(apagado, evento(LANZADA), { TYCON_BG_QUESTION_GUARD: '0' }), null);
});

test('T8 OtraHerramienta_NoHaceNada @story-8.211 @ac-8', (t) => {
  const toy = maquina(t);
  assert.strictEqual(decidir(toy, evento(LANZADA, 'Bash', { command: 'ls' })), null);
  assert.strictEqual(decidir(toy, { ...evento(LANZADA), hook_event_name: 'PostToolUse' }), null, 'otro momento');
  assert.strictEqual(decidir(toy, { ...evento(LANZADA), session_id: '../x' }), null, 'una sesión que no se puede leer');
  assert.strictEqual(decidir(toy, { ...evento(LANZADA), session_id: undefined }), null, 'sin sesión');
  const roto = spawnSync(process.execPath, [GANCHO], { input: '{ no es json', encoding: 'utf8', env: { ...process.env, HOME: toy.casa, USERPROFILE: toy.casa } });
  assert.strictEqual(roto.status, 0);
  assert.strictEqual(roto.stdout, '');
  const p = spawnSync(process.execPath, [GANCHO], { input: JSON.stringify(evento(LANZADA, 'Bash', { command: 'ls' })), encoding: 'utf8', env: { ...process.env, HOME: toy.casa, USERPROFILE: toy.casa } });
  assert.strictEqual(p.status, 0);
  assert.strictEqual(p.stdout, '');
});

test('T10 FirmaEnLanzada_TextoALaCoordinadora @story-8.211 @ac-12', (t) => {
  // el cuadro como lo arma el guion de las firmas
  const cuadro = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', detalle: 'la cita: «x»', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const coord = { name: 'Coordinadora', sid: COORD };
  // varias firmas, o un cuadro que no se pudo armar: también a la coordinadora, sin «mostrale»
  for (const [ids, c] of [[['plan-approval', 'save'], cuadro], [['plan-approval'], { error: 'no se pudo' }], [['plan-approval'], null]]) {
    const r = ow.negarSinVentana('esta sesión corre de fondo', ids, 's', c, true, false, coord);
    assert.match(r.texto, /SendMessage/, JSON.stringify(ids));
    assert.doesNotMatch(r.texto, /mostrale AskUserQuestion/);
  }
  // la cadena entera: la sesión lanzada, con la coordinadora viva, da la coordinadora; otra, nada
  const toy = maquina(t);
  assert.deepStrictEqual(G.coordinadoraDeLaLanzada({ home: toy.casa, sid: LANZADA, arnes: toy.arnes }), { name: 'Coordinadora', sid: COORD, duda: false });
  sesion(toy, 'ses-otra', { nombre: 'Otra', kind: 'bg', startedAt: AT + 7000 });
  assert.strictEqual(G.coordinadoraDeLaLanzada({ home: toy.casa, sid: 'ses-otra', arnes: toy.arnes }), null);
  assert.strictEqual(G.coordinadoraDeLaLanzada({ home: toy.casa, sid: COORD, arnes: toy.arnes }), null);
  // sin approvals.relay_session en el perfil no hay coordinadora confirmada: la lanzada pregunta como siempre
  fs.writeFileSync(path.join(toy.arnes, 'team-profile.json'), JSON.stringify({ approvals: {} }));
  assert.strictEqual(G.coordinadoraDeLaLanzada({ home: toy.casa, sid: LANZADA, arnes: toy.arnes }), null, 'sin la clave del perfil');
  fs.writeFileSync(path.join(toy.arnes, 'team-profile.json'), JSON.stringify(PERFIL));
  const lanzada = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, false, coord);
  assert.match(lanzada.texto, /SendMessage/);
  assert.match(lanzada.texto, /Coordinadora/);
  // sin la lista, la pregunta no viaja para que la copien (fila 149): el cuadro se muestra en esta pestaña (T-453)
  assert.match(lanzada.texto, /sin la pregunta \(copiada no vale\)/);
  assert.match(lanzada.texto, /mostrale AskUserQuestion/);
  const anotada = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, true, coord);
  assert.match(anotada.texto, /ya quedó anotado/);
  const deHoy = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, false, null);
  assert.match(deHoy.texto, /mostrale AskUserQuestion/);
  const cupo = { ...cuadro, soloClick: true, descripciones: ['sigue', 'no sigue'] };
  // una de sólo click se muestra en la pestaña que trabaja, y la coordinadora se entera (T27)
  const soloClick = ow.negarSinVentana('pasar el tope', ['adhoc-lane:sobre-cupo'], 's', cupo, true, false, coord);
  assert.doesNotMatch(soloClick.texto, /terminal/);
  assert.match(soloClick.texto, /Coordinadora/);
  assert.match(soloClick.texto, /mostrale AskUserQuestion/);
});

test('T11 ClickEnLaCoordinadora_SigueValiendo @story-8.211 @ac-13', (t) => {
  const toy = casaNueva(t);
  const cfg = { hooks: { PreToolUse: [{ matcher: 'AskUserQuestion|mcp__spokenly__ask_user_dictation', hooks: [{ type: 'command', command: `node "${GANCHO}"` }] }] } };
  fs.writeFileSync(path.join(toy.casa, '.claude', 'settings.json'), JSON.stringify(cfg));
  assert.ok(oa.esPermitido(`node "${GANCHO}"`));
  assert.ok(oa.esPermitido('@tcg:background-question-guard.js'));
  assert.deepStrictEqual(oa.escuchasDelCuadro({ casa: toy.casa, cwd: toy.casa, plataforma: 'linux' }).ajenos, []);
});

// ── Una sesión de fondo no queda trabada en un pedido de permiso de Claude Code ────────────────────────────────────
// Medido en sesiones de fondo reales (sin permisos, sin ganchos): el chequeo de borrados de Claude Code pide permiso a una
// persona por un `rm` cuyo destino no puede revisar, y nadie lo contesta. El caso (a) es el comando que dejó trabada una
// sesión el 20/11 (de una transcripción, con las rutas cambiadas); el (b), la forma que se sospechó del otro caso: un
// `cd` a una copia en el TMPDIR con python, que medido no pide permiso y no se toca.
const TMP = '/var/folders/zz/acme/T';
const CASO_A = `T=${TMP}/armed-tree/tree; O=/srv/acme/.claude/jobs/abc/tmp/rojos; cd $T && for s in a.test.sh b.test.js; do `
  + 'H=$(mktemp -d "${TMPDIR:-/tmp}/casa-rojo.XXXXXX"); case $s in *.sh) r=bash;; *) r="node --test";; esac; '
  + 'env -u TYCON_HOME HOME=$H USERPROFILE=$H bash -c "$r scripts/tests/$s" > $O/$s.log 2>&1; echo "$s rc=$?"; rm -rf $H; done';
const CASO_B = `cd ${TMP}/copia && python3 - <<'EOF'\nprint(1)\nEOF`;
const B = require('../lib/bg-permission-shapes.js');

test('T12 Fondo_BorradoQuePidePermiso_SeNiegaConComoReescribirlo — caso (a)', (t) => {
  const toy = maquina(t);
  const r = decidir(toy, evento(LANZADA, 'Bash', { command: CASO_A }));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.strictEqual(r.forma, 'sustitucion');
  assert.match(r.reason, /corre de fondo/);
  assert.match(r.reason, /ruta literal y absoluta/);
  // en una sesión que no es de fondo, nada cambia
  assert.strictEqual(decidir(toy, evento(COORD, 'Bash', { command: CASO_A })), null);
  // el gancho como proceso: niega con el texto
  const p = spawnSync(process.execPath, [GANCHO], { input: JSON.stringify(evento(LANZADA, 'Bash', { command: CASO_A })), encoding: 'utf8', env: { ...process.env, HOME: toy.casa, USERPROFILE: toy.casa, TYCON_BG_QUESTION_GUARD: '' } });
  assert.strictEqual(p.status, 0, p.stderr);
  assert.match(p.stdout, /"permissionDecision":"deny"/);
});

test('T13 Fondo_LoQueHoyPasa_SiguePasando — caso (b) y las formas medidas', (t) => {
  const toy = maquina(t);
  for (const command of [CASO_B, `H=${TMP}/sub; rm -rf $H`, `rm -rf ${TMP}/sub`, `cd ${TMP} && rm -rf sub`, `for d in ${TMP}/sub; do rm -rf $d; done`,
    `rm -rf ${TMP}/sub/*`, `bash -c 'echo hola'; rm -rf ${TMP}/sub`, 'grep -n "rm -rf" a.sh', 'ls']) {
    assert.strictEqual(decidir(toy, evento(LANZADA, 'Bash', { command })), null, command);
  }
});

test('T14 Formas_LasQueFrenoElChequeo — cada forma medida, y el interruptor', (t) => {
  const tmpdir = TMP;
  assert.strictEqual(B.formaQuePidePermiso('rm -rf "$(echo /x/sub)"', { tmpdir }).forma, 'sustitucion');
  assert.strictEqual(B.formaQuePidePermiso('H=$(mktemp -d /private/tmp/m.XXXX) && rm -rf $H', { tmpdir }).forma, 'sustitucion');
  assert.strictEqual(B.formaQuePidePermiso('S=/private/tmp/x; rm -f $S/*.png', { tmpdir }).forma, 'variable-con-comodin');
  assert.strictEqual(B.formaQuePidePermiso('rm -rf /srv/acme/SourceCode/repo/tmpd/*', { tmpdir }).forma, 'comodin-fuera-de-temporal');
  // 🔴 Falla con (en Windows): volver nativa la ruta antes de expandir el `~` (`~/x` pasa a `~\x` y deja de ser la casa)
  assert.strictEqual((B.formaQuePidePermiso('rm -rf ~/proyectos/*', { tmpdir, home: '/srv/acme' }) || {}).forma, 'comodin-fuera-de-temporal', 'el ~ es la casa');
  assert.strictEqual(B.formaQuePidePermiso(`r=echo; bash -c "$r hola"; rm -rf ${TMP}/sub`, { tmpdir }).forma, 'bash-c-armado');
  const toy = maquina(t);
  assert.strictEqual(decidir(toy, evento(LANZADA, 'Bash', { command: CASO_A }), { TYCON_BG_QUESTION_GUARD: '0' }), null, 'apagado');
});

test('T15 Fondo_SinArchivoDeSesion_LaVariableDeClaude — CLAUDE_JOB_DIR', (t) => {
  const toy = maquina(t);
  assert.strictEqual(decidir(toy, evento('ses-sin-archivo', 'Bash', { command: CASO_A })), null, 'sin archivo ni variable');
  const r = decidir(toy, evento('ses-sin-archivo', 'Bash', { command: CASO_A }), { CLAUDE_JOB_DIR: '/x/jobs/abc' });
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
});

/** Una configuración administrada de juguete: su archivo y los de `managed-settings.d/`, con estas reglas «ask». */
function administrada(toy, { ask = [], enCarpeta = [], copia = [] } = {}) {
  const dir = path.join(toy.raiz, 'administrada');
  fs.mkdirSync(path.join(dir, 'managed-settings.d'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'managed-settings.json'), JSON.stringify({ permissions: { ask } }));
  fs.writeFileSync(path.join(dir, 'managed-settings.d', 'tycon-production.json'), JSON.stringify({ permissions: { ask: enCarpeta } }));
  fs.writeFileSync(path.join(dir, 'managed-settings.d', 'tycon-production.json.bak-1'), JSON.stringify({ permissions: { ask: copia } }));
  return dir;
}
const REGLAS_DEL_FRENO = ['Bash(az sql server firewall-rule *)', 'Edit(//**/.tycon/production.json)', 'Write(//**/.tycon/state/production-firewall.json)'];

test('T28 Fondo_EdicionQuePidePermiso_SeNiegaConMotivo — fila 91', (t) => {
  const toy = maquina(t);
  const dir = administrada(toy, { enCarpeta: REGLAS_DEL_FRENO });
  const catalogo = path.join(toy.raiz, 'probe', 'repos', 'b', '.tycon', 'production.json');
  for (const [tool, tool_input] of [['Write', { file_path: catalogo, content: '{}' }], ['Edit', { file_path: catalogo, old_string: 'a', new_string: 'b' }],
    ['MultiEdit', { file_path: catalogo, edits: [] }], ['NotebookEdit', { notebook_path: path.join(toy.casa, '.tycon', 'state', 'production-firewall.json') }]]) {
    const r = G.decidir(evento(LANZADA, tool, tool_input), { home: toy.casa, env: {}, arnes: toy.arnes, administrada: dir });
    assert.ok(r && r.decision === 'deny', `${tool}: ${JSON.stringify(r)}`);
    assert.match(r.reason, /pide permiso/, tool);
    assert.match(r.reason, /corre de fondo/, tool);
    assert.match(r.reason, /coordinadora/, tool);
  }
  // en una sesión que no es de fondo, la regla pregunta como siempre
  assert.strictEqual(G.decidir(evento(COORD, 'Write', { file_path: catalogo, content: '{}' }), { home: toy.casa, env: {}, arnes: toy.arnes, administrada: dir }), null);
});

test('T29 Fondo_EdicionSinReglaQuePregunte_Pasa — fila 91', (t) => {
  const toy = maquina(t);
  const catalogo = path.join(toy.raiz, 'probe', 'repos', 'b', '.tycon', 'production.json');
  const otro = path.join(toy.raiz, 'probe', 'notas.md');
  const conReglas = administrada(toy, { ask: ['Edit(//**/.tycon/production.json)'], copia: ['Edit(//**/notas.md)'] });
  const d = (ruta, dir) => G.decidir(evento(LANZADA, 'Write', { file_path: ruta, content: 'x' }), { home: toy.casa, env: {}, arnes: toy.arnes, administrada: dir });
  // la regla del archivo de la configuración administrada también cuenta
  assert.ok(d(catalogo, conReglas), 'la regla de managed-settings.json');
  // una ruta que ninguna regla nombra; una copia con otro final no se carga, como en Claude Code
  assert.strictEqual(d(otro, conReglas), null);
  // sin configuración administrada no hay nada que pregunte
  assert.strictEqual(d(catalogo, path.join(toy.raiz, 'no-existe')), null);
  // el interruptor
  assert.strictEqual(G.decidir(evento(LANZADA, 'Write', { file_path: catalogo, content: 'x' }), { home: toy.casa, env: { TYCON_BG_QUESTION_GUARD: '0' }, arnes: toy.arnes, administrada: conReglas }), null);
});

test('T16 Formas_LoQueEncontroElPase — sin comillas, guiones literales, heredocs y textos largos', (t) => {
  const tmpdir = TMP;
  for (const c of ['rm -rf $(pwd)/x', 'rm -rf $(mktemp -d)', 'rm -rf `pwd`/x', 'rm -rf $(git rev-parse --show-toplevel)/dist', '\\rm -rf "$(pwd)"', 'nice rm -rf $(pwd)/x']) {
    assert.strictEqual((B.formaQuePidePermiso(c, { tmpdir }) || {}).forma, 'sustitucion', c);
  }
  for (const c of ["bash -c 'cd $HOME && ls'; rm /tmp/a.txt", 'git rm $(git ls-files -d)', 'echo "rm -rf $(pwd)"', 'rmdir "$(pwd)/x"',
    "cat <<EOF > /tmp/a.sh\nrm -rf $(pwd)/*\nEOF", 'rm -f *.log', 'docker rm $(docker ps -aq)', 'rm "file[1].txt"']) {
    assert.strictEqual(B.formaQuePidePermiso(c, { tmpdir }), null, c);
  }
  // un texto largo pegado: en una sesión que no es de fondo ni se mira, y de fondo se lee rápido
  const largo = `cat <<'EOF' > /tmp/x\n${'linea con $(algo) y rm adentro\n'.repeat(1300)}EOF\nrm -rf /tmp/x`;
  const toy = maquina(t);
  let t0 = process.hrtime.bigint();
  assert.strictEqual(decidir(toy, evento(COORD, 'Bash', { command: largo })), null);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 100, 'sesión normal');
  t0 = process.hrtime.bigint();
  assert.strictEqual(decidir(toy, evento(LANZADA, 'Bash', { command: largo })), null);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 100, 'sesión de fondo');
});

// U1c (12/12): el freno lee con el lector común. Lo que es texto (lo que imprime un echo, un argumento entre comillas, un
// mensaje de commit, un comentario) no es un `rm`; el freno de antes lo leía como uno y negaba de más. Los dos primeros
// son comandos reales de esta máquina, con las rutas cambiadas, que la repetición encontró.
test('T45 Formas_ElTextoNoEsUnRm_LectorComun @U1c', () => {
  const tmpdir = TMP;
  for (const c of [
    'for m in a b; do echo "VACIO $m (rm launched): $(/x/run.sh /x/copia \'ls\')"; done',
    "node /x/probe.js 'sudo rm -rf \"$(pwd)\"/x{a,b} $S/*.log'",
    'git commit -m "limpieza; rm -rf $(pwd)/dist"',
    'ls # despues: rm -rf /srv/acme/*',
  ]) {
    assert.strictEqual(B.formaQuePidePermiso(c, { tmpdir }), null, c);
  }
  // lo que corre se mira: un `rm` adentro de una sustitución, detrás de un prefijo o de `xargs`. El de hoy no veía el de
  // `sudo -u x` ni el de `xargs`: ahí el nuevo niega donde el de hoy pasaba (ninguno en la repetición)
  for (const c of ['echo $(rm -rf $(pwd)/x)', 'sudo -u x rm -rf $(pwd)/x', 'ls | xargs rm -rf $(pwd)/x']) {
    assert.strictEqual((B.formaQuePidePermiso(c, { tmpdir }) || {}).forma, 'sustitucion', c);
  }
  // el `sh -c` pegado a `xargs` cuenta como antes; detrás de las opciones de xargs, tampoco como antes, no
  assert.strictEqual((B.formaQuePidePermiso('ls | xargs sh -c "echo $X"; rm a', { tmpdir }) || {}).forma, 'bash-c-armado');
  // las palabras escritas del lector traen los envoltorios de adelante: se lee desde el programa
  assert.strictEqual((B.formaQuePidePermiso('sudo bash -c "$x"; rm a', { tmpdir }) || {}).forma, 'bash-c-armado');
  assert.strictEqual((B.formaQuePidePermiso('env A=1 rm -rf /srv/acme/x/*', { tmpdir }) || {}).forma, 'comodin-fuera-de-temporal');
  assert.strictEqual(B.formaQuePidePermiso('seq 1 4 | xargs -P 4 -I{} sh -c "node $X"; rm -f a', { tmpdir }), null);
});

// ── los mensajes a una sesión de fondo: se mira el destino (`to`), no la sesión que llama ─────────────────────────────
const OTRA = 'ses-otra-pestana';
const mensaje = (sid, to = 'Acme1') => evento(sid, 'SendMessage', { to, message: '¿cómo vas?', summary: 'pregunta' });
const erroresDe = (toy) => { try { return fs.readFileSync(path.join(stateDir(toy.casa), 'hook-errors.log'), 'utf8'); } catch { return ''; } };
/** La máquina del caso con una pestaña más, que no es la coordinadora ni la lanzada. */
function maquinaConOtra(t, opts) {
  const toy = maquina(t, opts);
  sesion(toy, OTRA, { nombre: 'Otra pestaña', kind: 'interactive', cwd: toy.raiz });
  return toy;
}

test('T17 BgGuard_MensajeDeOtraSesionAUnaDeFondo_Niega @story-8.232 @ac-9', (t) => {
  const toy = maquinaConOtra(t);
  const r = decidir(toy, mensaje(OTRA));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /Esa sesión trabaja de fondo: mandáselo a la coordinadora, que se lo pasa\./);
  assert.match(r.reason, /Coordinadora/);
  assert.match(r.reason, new RegExp(COORD));
  assert.doesNotMatch(r.reason, /tres renglones/, 'no es el texto de las preguntas');
  // el gancho como proceso
  const p = spawnSync(process.execPath, [ganchoConPerfil()], { input: JSON.stringify(mensaje(OTRA)), encoding: 'utf8', env: { ...process.env, HOME: toy.casa, USERPROFILE: toy.casa, TYCON_BG_QUESTION_GUARD: '' } });
  assert.strictEqual(p.status, 0, p.stderr);
  const out = JSON.parse(p.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /mandáselo a la coordinadora/);
  // apagado, pasa
  assert.strictEqual(decidir(toy, mensaje(OTRA), { TYCON_BG_QUESTION_GUARD: '0' }), null);
});

test('T18 BgGuard_MensajeDeLaCoordinadora_Pasa @story-8.232 @ac-10', (t) => {
  const toy = maquinaConOtra(t);
  assert.strictEqual(decidir(toy, mensaje(COORD)), null, 'la coordinadora le escribe');
  assert.strictEqual(decidir(toy, mensaje(OTRA)).decision, 'deny', 'el mismo mensaje de otra sesión se niega');
  // la lanzada le contesta a la coordinadora: el destino no es de fondo lanzado
  assert.strictEqual(decidir(toy, mensaje(LANZADA, 'Coordinadora')), null);
});

test('T19 BgGuard_MensajeAUnaConPersona_Pasa @story-8.232 @ac-11', (t) => {
  const sinRenglon = maquinaConOtra(t, { conRenglon: false });
  assert.strictEqual(decidir(sinRenglon, mensaje(OTRA)), null, 'fuera del registro de las lanzadas');
  const conRenglon = maquinaConOtra(t);
  assert.strictEqual(decidir(conRenglon, mensaje(OTRA)).decision, 'deny', 'con su renglón se niega');
  // una pestaña interactiva con nombre de lanzada no es de fondo
  const interactiva = maquinaConOtra(t);
  sesion(interactiva, LANZADA, { nombre: 'Acme1', kind: 'interactive', startedAt: AT + 7000 });
  assert.strictEqual(decidir(interactiva, mensaje(OTRA)), null);
  // sin coordinadora viva, nadie frena
  const sinCoord = maquinaConOtra(t);
  sesion(sinCoord, COORD, { nombre: 'Coordinadora', kind: 'interactive', viva: false });
  assert.strictEqual(decidir(sinCoord, mensaje(OTRA)), null);
});

test('T20 BgGuard_NombreSinResolverAmbiguoDifusionEIlegible @story-8.232 @ac-12', (t) => {
  // (a) un nombre que no es ninguna sesión: pasa y queda anotado; `main` y un ayudante pasan sin anotar
  const sinNombre = maquinaConOtra(t);
  assert.strictEqual(decidir(sinNombre, mensaje(OTRA, 'Nadie')), null);
  assert.match(erroresDe(sinNombre), /background-question-guard: .*«Nadie».*ninguna sesión/);
  const ayudantes = maquinaConOtra(t);
  assert.strictEqual(decidir(ayudantes, mensaje(OTRA, 'main')), null);
  assert.strictEqual(decidir(ayudantes, mensaje(OTRA, 'a2a28ee7ed3ab0450')), null);
  assert.strictEqual(erroresDe(ayudantes), '');
  // (b) un nombre de dos sesiones, una de fondo lanzada: niega
  const ambiguo = maquinaConOtra(t);
  sesion(ambiguo, 'ses-gemela', { nombre: 'Acme1', kind: 'interactive', cwd: ambiguo.raiz });
  assert.strictEqual(decidir(ambiguo, mensaje(OTRA)).decision, 'deny');
  // (c) la difusión con una lanzada viva: niega; sin lanzadas, pasa
  assert.strictEqual(decidir(maquinaConOtra(t), mensaje(OTRA, '*')).decision, 'deny');
  assert.strictEqual(decidir(maquinaConOtra(t, { conRenglon: false }), mensaje(OTRA, '*')), null);
  // (d) el registro de las lanzadas ilegible y el destino de fondo: ante la duda, niega
  const rota = maquinaConOtra(t);
  fs.writeFileSync(C.launchedFile(rota.casa), '{ no es json');
  const r = decidir(rota, mensaje(OTRA));
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.reason, /ante la duda/);
  // las otras formas del destino: el nombre con su referencia y la dirección de respuesta
  const formas = maquinaConOtra(t);
  sesion(formas, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 7000, messagingSocketPath: '/tmp/cc-socks/4242.sock' });
  assert.strictEqual(decidir(formas, mensaje(OTRA, 'Acme1 [6f2349]')).decision, 'deny');
  assert.strictEqual(decidir(formas, mensaje(OTRA, 'uds:/tmp/cc-socks/4242.sock')).decision, 'deny');
  assert.strictEqual(decidir(formas, mensaje(OTRA, 'uds:/tmp/cc-socks/9999.sock')), null);
  // un nombre de más de 40 letras: se compara entero, no recortado
  const largo = 'Acme'.repeat(13);
  const larga = maquinaConOtra(t, { conRenglon: false });
  sesion(larga, LANZADA, { nombre: largo, kind: 'bg', startedAt: AT + 7000 });
  lanzadas(larga, [{ name: largo, cwd: larga.carpeta, at: AT, por: COORD }]);
  assert.strictEqual(decidir(larga, mensaje(OTRA, largo)).decision, 'deny', 'el nombre largo entero resuelve');
  assert.strictEqual(decidir(larga, mensaje(OTRA, largo.slice(0, 40))), null, 'el recortado no es su nombre');
});

test('T21 BgGuard_ArchivosDeSesionRaros_NoResuelvenDestino @story-8.232 @ac-12', (t) => {
  // una lanzada muerta no recibe el mensaje: no es destino
  const muerta = maquinaConOtra(t);
  sesion(muerta, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 7000, viva: false });
  assert.strictEqual(decidir(muerta, mensaje(OTRA)), null);
  // un pid que no es un número entero positivo, o un sessionId que no es texto, tampoco
  for (const extra of [{ pid: 0 }, { pid: 'x' }, { sessionId: 42 }]) {
    const rara = maquinaConOtra(t);
    fs.writeFileSync(path.join(rara.casa, '.claude', 'sessions', `${LANZADA}.json`), JSON.stringify({
      pid: process.pid, sessionId: LANZADA, name: 'Acme1', kind: 'bg', startedAt: AT + 7000, cwd: rara.carpeta, ...extra,
    }));
    assert.strictEqual(decidir(rara, mensaje(OTRA)), null, JSON.stringify(extra));
  }
  // un archivo de sesión ilegible se salta y se nombra cuando el mensaje no va a ninguna sesión
  const rota = maquinaConOtra(t);
  fs.writeFileSync(path.join(rota.casa, '.claude', 'sessions', 'roto.json'), '{ no es json');
  assert.strictEqual(decidir(rota, mensaje(OTRA)).decision, 'deny', 'el roto no tapa a la lanzada');
  // con un archivo ilegible, un destino que no resuelve puede ser justo esa sesión: ante la duda, niega
  const r = decidir(rota, mensaje(OTRA, 'Nadie'));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /ante la duda/);
  assert.match(erroresDe(rota), /«Nadie».*\(roto\.json: /);
  // a la conversación principal o a un ayudante, nunca
  assert.strictEqual(decidir(rota, mensaje(OTRA, 'main')), null);
});

// ── lo que encontró el pase adversarial: las formas del destino que Claude Code entrega, el registro y las fallas ─────
test('T22 BgGuard_FormasDelDestinoQueClaudeEntrega_Niegan @story-8.232 @ac-9 @ac-12', (t) => {
  const toy = maquinaConOtra(t);
  sesion(toy, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 7000, messagingSocketPath: '/tmp/cc-socks/2 x.sock', bridgeSessionId: 'session_ABC' });
  for (const to of ['acme1 [6f2349]', 'ACME1 [6f2349]', 'Acme1[6f2349]', ' Acme1 ', 'acme1', 'uds:/tmp/cc-socks/2%20x.sock',
    'uds:%2Ftmp%2Fcc-socks%2F2%20x.sock', '/tmp/cc-socks/2 x.sock', 'bridge:session_ABC', LANZADA]) {
    const r = decidir(toy, mensaje(OTRA, to));
    assert.ok(r && r.decision === 'deny', `${JSON.stringify(to)} → ${JSON.stringify(r)}`);
  }
  // las mismas formas hacia una sesión con persona delante pasan
  assert.strictEqual(decidir(toy, mensaje(OTRA, 'otra-pestaña')), null);
});

test('T23 BgGuard_MensajeALaCoordinadora_NoAnotaNada @story-8.232 @ac-12', (t) => {
  const toy = maquinaConOtra(t);
  sesion(toy, COORD, { nombre: 'Coordinadora', kind: 'interactive', cwd: toy.raiz, messagingSocketPath: '/tmp/cc-socks/1.sock' });
  for (const to of ['Coordinadora', 'Coordinadora [abc123]', 'uds:/tmp/cc-socks/1.sock']) {
    assert.strictEqual(decidir(toy, mensaje(LANZADA, to)), null, to);
    assert.strictEqual(decidir(toy, mensaje(OTRA, to)), null, to);
  }
  assert.strictEqual(erroresDe(toy), '');
  // un destino sin sesión se anota en un solo renglón, aunque traiga saltos de línea
  assert.strictEqual(decidir(toy, mensaje(OTRA, 'Nadie\n[2026-01-01] renglón falso')), null);
  assert.strictEqual(erroresDe(toy).trim().split('\n').length, 1);
});

test('T24 BgGuard_LaNegativaNombraALaCoordinadoraEntera @story-8.232 @ac-9', (t) => {
  const toy = maquinaConOtra(t);
  const largo = 'Coordinadora de la máquina de la oficina del fondo';
  sesion(toy, COORD, { nombre: largo, kind: 'interactive', cwd: toy.raiz });
  const r = decidir(toy, mensaje(OTRA));
  assert.strictEqual(r.decision, 'deny');
  assert.ok(r.reason.includes(`«${largo}»`), r.reason);
});

test('T25 BgGuard_FallaConCoordinadoraViva_NiegaSiElDestinoEsDeFondo @story-8.232 @ac-12', (t) => {
  const original = C.launchedBy;
  t.after(() => { C.launchedBy = original; });
  C.launchedBy = () => { throw new Error('se rompió'); };
  const toy = maquinaConOtra(t);
  const r = decidir(toy, mensaje(OTRA));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /ante la duda/);
  assert.match(erroresDe(toy), /se rompió/);
  // a una sesión con persona delante, la misma falla deja pasar y queda anotada
  const persona = maquinaConOtra(t, { conRenglon: false });
  sesion(persona, LANZADA, { nombre: 'Acme1', kind: 'interactive', startedAt: AT + 7000 });
  assert.strictEqual(decidir(persona, mensaje(OTRA)), null);
  assert.match(erroresDe(persona), /se rompió/);
  // un destino de fondo ya confirmado no se suelta por la falla de otro destino
  C.launchedBy = ({ sid }) => { if (sid === LANZADA) return { launched: true }; throw new Error('otro'); };
  const dos = maquinaConOtra(t);
  assert.strictEqual(decidir(dos, mensaje(OTRA, '*')).decision, 'deny');
  // un problema del registro con un destino que no es de fondo: pasa y queda anotado
  C.launchedBy = () => ({ problem: 'registro raro', background: false });
  const raro = maquinaConOtra(t);
  assert.strictEqual(decidir(raro, mensaje(OTRA)), null);
  assert.match(erroresDe(raro), /registro raro.*dejé pasar/);
});

test('T26 BgGuard_LoQueQuedabaDeLaVuelta2 @story-8.232 @ac-9 @ac-12', (t) => {
  const SL = require('../lib/signature-list.js');
  // los prefijos de dirección en mayúsculas también resuelven
  const toy = maquinaConOtra(t);
  sesion(toy, LANZADA, { nombre: 'Acme1', kind: 'bg', startedAt: AT + 7000, messagingSocketPath: '/tmp/cc-socks/3.sock', bridgeSessionId: 'session_XYZ' });
  for (const to of ['UDS:/tmp/cc-socks/3.sock', 'Bridge:session_XYZ']) assert.strictEqual(decidir(toy, mensaje(OTRA, to)).decision, 'deny', to);
  // la lanzada que difunde no se cuenta a sí misma como destino de fondo
  assert.strictEqual(decidir(toy, mensaje(LANZADA, '*')), null);
  // sin sesión que llama o sin destino, no se mira nada
  assert.strictEqual(decidir(toy, { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_input: { to: 'Acme1' } }), null);
  assert.strictEqual(decidir(toy, mensaje(OTRA, '')), null);
  // una falla general con la coordinadora ya conocida niega; sin coordinadora conocida, pasa
  const { sesiones, vive } = SL;
  t.after(() => { SL.sesiones = sesiones; SL.vive = vive; });
  SL.vive = () => true;
  SL.sesiones = () => ({ mapa: { get() { throw new Error('mapa roto'); } } });
  const r = decidir(maquinaConOtra(t), mensaje(OTRA));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  SL.sesiones = () => { throw new Error('sin sesiones'); };
  assert.strictEqual(decidir(maquinaConOtra(t), mensaje(OTRA)), null);
});

const literal = (s) => new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

// 🔴 Falla con: sin la lista de firmas, el freno le pide a la sesión que la coordinadora abrió mandarle «esta pregunta
//    exacta» para que la copie en su cuadro. Copiada por dos agentes no queda igual, y el click del dueño no vale.
test('T30 FirmaEnLanzada_SinLista_NoPideCopiarLaPregunta @fila-149', () => {
  const cuadro = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', detalle: 'la cita: «x»', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const coord = { name: 'Coordinadora', sid: COORD };
  const r = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, false, coord, 'la lista de firmas está apagada en esta máquina');
  // a la coordinadora le va lo que se decide, sin la pregunta: el cuadro se muestra acá (T-453)
  assert.match(r.texto, /sin la pregunta \(copiada no vale\)/);
  assert.doesNotMatch(r.texto, /pregunta exacta/);
  // dice por qué no le llega a la coordinadora y le avisa a ella; la terminal no
  assert.match(r.texto, /la lista de firmas está apagada en esta máquina/);
  assert.match(r.texto, /SendMessage/);
  assert.match(r.texto, /Coordinadora/);
  assert.doesNotMatch(r.texto, /terminal/);
  // varias firmas: tampoco se manda la pregunta de cada una
  const varias = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval', 'save'], 's', cuadro, true, false, coord, 'la lista de firmas está apagada en esta máquina');
  assert.doesNotMatch(varias.texto, /se la mandás|la pregunta de cada una/);
});

// 🔴 Falla con: la sesión repite el comando antes de que el dueño firme (el caso del 23/11 a las 15:50), y el freno lo
//    compara contra un click viejo y le dice que muestre la pregunta otra vez.
test('T31 FirmaEnLanzada_NoRepetirAntesDelAviso @fila-149', () => {
  const cuadro = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', detalle: 'la cita: «x»', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const coord = { name: 'Coordinadora', sid: COORD };
  const sinLista = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, false, coord, 'la lista de firmas está apagada en esta máquina');
  // sin la lista, el cuadro se muestra acá: se repite con el click, no con el aviso de la coordinadora (T-453)
  assert.match(sinLista.texto, /Con su click, repetí el mismo comando/);
  const anotada = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, true, coord);
  assert.match(anotada.texto, /No repitas el comando hasta que/);
  // un click a otra pregunta no manda a mostrarla de nuevo: el motivo dice sólo que el click fue a otra
  const otra = `${cuadro.pregunta} (la de antes)`;
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-question-click-'));
  try {
    const dir = path.join(casa, '.claude', 'projects', '-r');
    fs.mkdirSync(dir, { recursive: true });
    const ts = '2026-11-04T23:10:00.000Z';
    const ruta = path.join(dir, 's.jsonl');
    fs.writeFileSync(ruta, [
      { type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_x', name: 'AskUserQuestion', input: { questions: [{ question: otra }] } }] } },
      { type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content: 'ok' }] },
        toolUseResult: { questions: [{ question: otra, options: cuadro.opciones.map((label) => ({ label })) }], answers: { [otra]: oa.APRUEBA } },
        permissionDecision: { decision: 'accept', source: 'user_temporary' } },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n');
    const v = oa.clickEnLaTranscripcion(ruta, { tool_use_id: 'toolu_x', ts, sesion: 's', pregunta: otra, respuesta: oa.APRUEBA },
      { pregunta: cuadro.pregunta, opciones: cuadro.opciones, sello: cuadro.sello, casa });
    assert.strictEqual(v.ok, false);
    assert.match(v.motivo, /no es la que armó el guion/);
    assert.doesNotMatch(v.motivo, /mostrala/);
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});

// 🔴 Falla con: el freno no sabe decir por qué el pedido no llega a la lista de la coordinadora (la lista apagada en la
//    máquina, o prendida sin una coordinadora confirmada y viva).
test('T32 PorQueSinLista_ApagadaOSinCoordinadora @fila-149', (t) => {
  // una máquina sin coordinadora designada: la llave de la lista y la coordinadora se leen del mismo perfil de juguete
  // (con relay_session), y lo único que falta es la coordinadora
  const toy = casaNueva(t);
  // el ambiente vacío: el de quien corre la prueba (TYCON_PROFILE=0 en las portables) taparía el perfil de juguete
  assert.match(ow.porQueSinLista({ casa: toy.casa, arnes: toy.arnes, env: {} }), /apagada.*approvals\.signature_list/);
  fs.writeFileSync(path.join(toy.arnes, 'team-profile.json'), JSON.stringify({ approvals: { ...PERFIL.approvals, signature_list: 'on' } }));
  // un pedido que sí se anotaría: lo que falta es la coordinadora para la lista
  const cuadro = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const prendida = ow.porQueSinLista({ casa: toy.casa, arnes: toy.arnes, env: {}, sesion: 's', destino: 's', pendientes: ['plan-approval'], cuadro });
  assert.match(prendida, /coordinadora/);
  assert.doesNotMatch(prendida, /apagada/);
});

// 🔴 Falla con (lo encontró el pase): con la lista prendida y la coordinadora viva, un pedido que no se anota por algo
//    suyo (varias firmas juntas, otra sesión destino, un cuadro que no se armó) le echa la culpa a la coordinadora.
test('T33 PorQueSinLista_ListaPrendida_DiceLoDelPedido @fila-149', (t) => {
  const toy = maquina(t);
  fs.writeFileSync(path.join(toy.arnes, 'team-profile.json'), JSON.stringify({ approvals: { ...PERFIL.approvals, signature_list: 'on' } }));
  const cuadro = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const por = (o) => ow.porQueSinLista({ casa: toy.casa, arnes: toy.arnes, env: {}, sesion: 's', destino: 's', pendientes: ['plan-approval'], cuadro, ...o });
  assert.match(por({ pendientes: ['plan-approval', 'save'] }), /varias firmas/);
  assert.match(por({ destino: 'ses-otra' }), /otra sesión/);
  assert.match(por({ cuadro: { error: 'no se pudo' } }), /no se pudo armar/);
  for (const o of [{ pendientes: ['plan-approval', 'save'] }, { destino: 'ses-otra' }, { cuadro: { error: 'x' } }]) {
    assert.doesNotMatch(por(o), /no da a la coordinadora|no figura/, JSON.stringify(o));
  }
});

// Un cuadro de aprobación escrito a mano (MacBook, 23/11): la coordinadora le mostró al dueño su propio texto, con la
// opción de aprobar pero sin el código que imprimió el guion. El click quedó anotado, no aprobó nada y el dueño tuvo
// que clickear otra vez. El freno lo niega antes de mostrarlo, en cualquier sesión, y dice qué hacer
const conOpciones = (texto, opciones = [oa.APRUEBA, oa.NIEGA]) => ({ questions: [{ question: texto, header: 'Aprobar', multiSelect: false,
  options: opciones.map((label) => ({ label, description: `${label}.` })) }] });
const SELLO_COMPLETO = /\bfirma [\w:.-]+ · sesi[oó]n [\w-]+ · c[oó]digo [\w-]+/;

test('T-fila149 CuadroDeAprobacionSinCodigo_SeNiegaAntesDelClick', (t) => {
  const toy = casaNueva(t);
  // una sesión con la persona delante: ni lanzada ni de fondo
  const sid = 'ses-persona';
  const aMano = decidir(toy, evento(sid, 'AskUserQuestion', conOpciones('¿Abro el arreglo rápido de la 3.6 con 51 archivos?')));
  assert.ok(aMano && aMano.decision === 'deny', 'sin el código del guion, se niega');
  assert.match(aMano.reason, /«Sí, aprobar»/);
  assert.match(aMano.reason, /código/);
  assert.match(aMano.reason, /exactamente como la imprimió/);
  // el aviso no se confunde con un cuadro de aprobación: no trae un sello ni nombra una firma
  assert.doesNotMatch(aMano.reason, SELLO_COMPLETO);
  assert.doesNotMatch(aMano.reason, /\bfirma\b/i);
  // con el código del guion al final, pasa
  const delGuion = oa.cuadroDe({ firma: 'save', destino: sid, que: 'guardar los cambios', queHace: ['el comando: marker.js approve-save'], siSaleMal: 'se revierte el commit', huella: 'ab12cd34' });
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones(delGuion.pregunta, delGuion.opciones))), null);
  // el pedido de permiso, tal cual lo arma signature-list.js: su código empieza con «permiso» y va antes del pedido; pasa
  const permiso = require('../lib/signature-list.js').cuadroDePermiso({ id: 'permiso-1a2b3c4d', destino: 'ses-x', huella: '6c60386e1234',
    herramienta: 'Bash', carpeta: '/r', pedido: 'git push origin wt/x' });
  assert.match(permiso.pregunta, /\(permiso permiso-1a2b3c4d · sesión ses-x · código 6c60386e\)/);
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones(permiso.pregunta, permiso.opciones))), null);
  // una etiqueta que se ve igual sigue siendo la de aprobar: espacio duro, carácter invisible, coma ancha
  for (const etiqueta of ['Sí, aprobar', 'Sí, aprobar​', 'Sí， aprobar', 'Sí, aprobar️', 'Sí, apro͏bar', 'Sí,⠀aprobar', 'Sí,ㅤaprobar']) {
    assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones('¿Abro el arreglo?', [etiqueta, 'No']))).decision, 'deny', JSON.stringify(etiqueta));
  }
  // sin la opción de aprobar, es una pregunta como cualquier otra
  assert.strictEqual(decidir(toy, evento(sid)), null);
  // las preguntas de decisión de la coordinadora siguen pasando, aunque su etiqueta apruebe: sólo cuenta la de los cuadros
  // de firma
  for (const etiqueta of ['Sí, que entre', 'Sí, a done', 'Aprobado', 'Apruebo', 'Sí, aprobar el plan', 'Sí, aprobarlo']) {
    assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones('¿Entra la 8.163 C?', [etiqueta, 'No']))), null, etiqueta);
  }
  // la etiqueta con espacios de más sigue siendo la de los cuadros de firma
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones('¿Abro el arreglo?', [' Sí, aprobar ', 'No']))).decision, 'deny');
  // dos preguntas en un cuadro: alcanza con que una de aprobación venga sin código
  const dos = { questions: [...conOpciones(delGuion.pregunta, delGuion.opciones).questions, ...conOpciones('¿Y también el plan?').questions] };
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', dos)).decision, 'deny');
  // el dictado no tiene opciones: no cambia; y con el freno apagado, pasa
  assert.strictEqual(decidir(toy, evento(sid, 'mcp__spokenly__ask_user_dictation', { question: '¿Abro el arreglo?' })), null);
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones('¿Abro el arreglo?')), { TYCON_BG_QUESTION_GUARD: '0' }), null);
});

// Un agente que arma su propia pregunta de aprobación y le pone a la opción la marca de la opción recomendada, «Sí, aprobar
// (Recommended)»: el click del dueño no firma (ni la pregunta ni las opciones son las del guion) y tiene que firmar otra vez.
// Un agregado al final (una nota entre paréntesis o corchetes, un símbolo) no la hace otra etiqueta. Con el código del
// guion tampoco: la firma compara las opciones letra por letra, y una con agregado pierde el click igual.
// 🔴 Falla con: comparar la etiqueta exacta (deja pasar «Sí, aprobar (Recommended)»), o mirar el agregado sólo sin código
test('T38 AprobarConAgregado_SeNiegaConYSinCodigo @T-442', (t) => {
  const toy = casaNueva(t);
  const sid = 'ses-historia-415';
  // el cuadro tal como lo armó el agente
  const real = conOpciones('Historia 4.15, el modelo de la noche: ¿aprobás el plan para que empiece a implementarse?',
    ['Sí, aprobar (Recommended)', 'No, cambiar algo']);
  const r = decidir(toy, evento(sid, 'AskUserQuestion', real));
  assert.ok(r && r.decision === 'deny', 'la opción de aprobar con «(Recommended)» sigue siendo la de los cuadros de firma');
  assert.match(r.reason, /exactamente como la imprimió/);
  // otros agregados al final, que tampoco la hacen otra etiqueta
  for (const etiqueta of ['Sí, aprobar (Recomendado)', 'Sí, aprobar [recomendado]', 'Sí, aprobar ✅', 'Sí, aprobar.', '✅ Sí, aprobar', 'Sí, aprobar（Recommended）']) {
    const x = decidir(toy, evento(sid, 'AskUserQuestion', conOpciones('¿Abro el arreglo?', [etiqueta, 'No'])));
    assert.ok(x && x.decision === 'deny', JSON.stringify(etiqueta));
  }
  // con el código del guion: la pregunta está bien, pero la opción con agregado pierde el click igual
  const delGuion = oa.cuadroDe({ firma: 'plan-approval', destino: sid, que: 'aprobar el plan', siSaleMal: 'se rehace', huella: 'ab12cd34' });
  const conCodigo = decidir(toy, evento(sid, 'AskUserQuestion', conOpciones(delGuion.pregunta, ['Sí, aprobar (Recommended)', delGuion.opciones[1]])));
  assert.ok(conCodigo && conCodigo.decision === 'deny', 'con el código y la opción con agregado, se niega');
  assert.match(conCodigo.reason, /«Sí, aprobar»/);
  assert.match(conCodigo.reason, /sin agregados/);
  assert.match(conCodigo.reason, /\(Recommended\)/);
  // el aviso tampoco se confunde con un cuadro de firma
  assert.doesNotMatch(conCodigo.reason, SELLO_COMPLETO);
  // las opciones del guion tal cual siguen pasando
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conOpciones(delGuion.pregunta, delGuion.opciones))), null);
  // y el motivo con que la firma descarta ese click lo dice igual
  assert.match(require('../lib/owner-approvals.js').OPCIONES_CAMBIADAS, /sin agregados/);
});

test('T34 BgGuard_RegistroDeRelevoIlegible_NiegaSinPlazo @story-8.159', (t) => {
  // 🔴 mutación: dejar pasar la pregunta cuando el registro de las preguntas a la coordinadora no se puede leer
  const toy = maquina(t);
  // el registro es una carpeta: leerlo tira, y no es «todavía no hay registro»
  fs.mkdirSync(path.join(stateDir(toy.casa), 'coordination', 'question-relays.jsonl'));
  const r = decidir(toy, evento(LANZADA));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /SendMessage/);
  assert.doesNotMatch(r.reason, /min no te la resuelve/, 'sin registro no hay plazo que prometer');
  assert.match(erroresDe(toy), /no pude llevar el registro de las preguntas.*negué sin plazo/);
});

// ── T-453: el freno no le ofrece la terminal a la sesión ────────────────────────────────────────────────────────────
// El dueño recibía comandos de terminal porque cada negativa terminaba con «Si prefiere la terminal: …» y, sin la lista de
// firmas, la sesión lanzada mandaba el comando a la coordinadora. La terminal queda sólo para lo que no tiene cuadro (la
// emergencia): todo lo demás sale por un cuadro, en esta pestaña o en la de la coordinadora.

// 🔴 Falla con: cualquier negativa de la ventana del dueño que nombre la terminal fuera de ONLY_IN_TERMINAL
test('T35 NegativaSinTerminal_TodasLasFirmas @T-453', () => {
  const S = require('../lib/signatures.js');
  const coord = { name: 'Coordinadora', sid: COORD };
  const base = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', detalle: 'la cita: «x»', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const cuadros = [null, { error: 'no se pudo' }, base, { ...base, soloClick: true, descripciones: ['sigue', 'no sigue'] }, { ...base, clickDelDueno: true }];
  let vistas = 0;
  for (const s of S.SIGNATURES) {
    if (S.ONLY_IN_TERMINAL.includes(s.id)) continue;
    for (const cuadro of cuadros) for (const deFondo of [false, true]) for (const anotado of [false, true]) for (const c of [null, coord]) {
      for (const ids of [[s.id], [s.id, 'save']]) {
        const r = ow.negarSinVentana('esta sesión corre de fondo', ids, 's', cuadro, deFondo, anotado, c, 'la lista de firmas está apagada en esta máquina');
        assert.doesNotMatch(r.texto, /terminal/i, `${ids.join('+')} ${JSON.stringify({ cuadro: cuadro && Object.keys(cuadro), deFondo, anotado, c: !!c })}: ${r.texto}`);
        vistas++;
      }
    }
  }
  assert.ok(vistas > 500, `recorrió ${vistas} negativas`);
  // lo que no tiene cuadro sigue en la terminal
  for (const id of S.ONLY_IN_TERMINAL) assert.match(ow.negarSinVentana('sin ventana', [id], 's', null).texto, /terminal/, id);
});

// 🔴 Falla con: sin la lista, la sesión lanzada manda el comando de la terminal a la coordinadora (el caso del 4/12)
test('T36 FirmaEnLanzada_SinLista_CuadroEnEstaPestana @T-453', () => {
  const cuadro = oa.cuadroDe({ firma: 'plan-approval', destino: 's', que: 'aprobar el plan', detalle: 'la cita: «x»', siSaleMal: 'se rehace', huella: 'abcd1234' });
  const coord = { name: 'Coordinadora', sid: COORD };
  const r = ow.negarSinVentana('esta sesión corre de fondo', ['plan-approval'], 's', cuadro, true, false, coord, 'la lista de firmas está apagada en esta máquina');
  assert.match(r.texto, /mostrale AskUserQuestion/);
  assert.match(r.texto, literal(cuadro.pregunta));
  assert.match(r.texto, /la lista de firmas está apagada en esta máquina/);
  assert.match(r.texto, /SendMessage/);
  assert.match(r.texto, /Coordinadora/);
  assert.match(r.texto, /control remoto/);
  // a la coordinadora no le va la pregunta para copiar: sólo lo que se decide
  assert.match(r.texto, /sin la pregunta/);
  assert.doesNotMatch(r.texto, /terminal/i);
});

// 🔴 Falla con: el gancho manda a la coordinadora el cuadro de firma de una lanzada aunque la lista no lo tenga anotado
//    (entonces la coordinadora no tiene cómo mostrarlo y la firma queda sin camino)
test('T37 BgGuard_CuadroPropioSinRenglon_Pasa_ConRenglon_ALaCoordinadora @T-453', (t) => {
  const toy = maquina(t);
  const propio = pregunta(`¿Aprobás el plan? (firma plan-approval · sesión ${LANZADA} · código fabb4d5f)`);
  // la lista apagada (el perfil de juguete no la prende): el cuadro con el sello de esta sesión se muestra acá
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', propio)), null);
  // el sello de otra sesión, o una pregunta libre, siguen yendo a la coordinadora
  assert.strictEqual(decidir(toy, evento(LANZADA, 'AskUserQuestion', pregunta(`¿Aprobás el plan? (firma plan-approval · sesión ses-otra · código fabb4d5f)`))).decision, 'deny');
  assert.strictEqual(decidir(toy, evento(LANZADA)).decision, 'deny');
  // con la lista prendida y el pedido anotado para esta sesión, lo pasa la coordinadora: el cuadro de acá se niega
  fs.writeFileSync(path.join(toy.arnes, 'team-profile.json'), JSON.stringify({ approvals: { ...PERFIL.approvals, signature_list: 'on' } }));
  const SL = require('../lib/signature-list.js');
  SL.anotarFirma({ casa: toy.casa, firma: 'plan-approval', titulo: 'aprobar el plan', sesion: LANZADA, destino: LANZADA,
    comando: 'node marker.js complete-step approve-plan --approved "x"', palabras: ['node', 'marker.js', 'complete-step', 'approve-plan', '--approved', 'x'], cwd: toy.carpeta, ahora: Date.now() });
  const r = decidir(toy, evento(LANZADA, 'AskUserQuestion', propio));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /SendMessage/);
  assert.doesNotMatch(r.reason, /terminal/i);
});

// U1c, la revisión de Fable sobre el lector común (12/12): lo que el freno de hoy negaba y la primera versión dejaba
// pasar, lo que hace si el lector cambia de forma, y el tiempo con un heredoc largo.
test('T46 Formas_LoQueEncontroFable_LectorComun @U1c', (t) => {
  const tmpdir = TMP;
  const forma = (c) => (B.formaQuePidePermiso(c, { tmpdir }) || {}).forma || null;
  for (const [c, f] of [
    ['bash -c "cd $D && rm -rf build"', 'bash-c-armado'],                  // el lector no lee el guion: igual borra
    ["bash -c 'cd /x && rm -rf $(pwd)/y'", 'sustitucion'],
    ['watch "cd /x; rm -rf $(pwd)/y"', 'sustitucion'],                      // texto entre comillas dobles con variable
    ['eval "rm -rf $(pwd)/y"', 'sustitucion'],
    ['find . -name x -exec rm -rf $(pwd)/y {} +', 'sustitucion'],
    ['R=rm; $R a; rm -rf $(pwd)/x', 'sustitucion'],                          // un programa que no se sabe no corta el resto
    ['$T/run.sh; bash -c "$x"; rm a', 'bash-c-armado'],
    // la segunda revisión: el shell detrás de `find -exec`, un `bash -c` adentro de otro, el `\;` escrito tal cual
    ['find . -name "*.x" -exec sh -c "cd $D && rm -f x" \\;', 'bash-c-armado'],
    ['bash -c \'cd x; bash -c "$y"; rm a\'', 'bash-c-armado'],
    ['eval cd x \\; rm -rf $S/*', 'variable-con-comodin'],
  ]) assert.strictEqual(forma(c), f, c);
  // el texto de un `trap` (corre al salir) y el de un `ssh` (borra en otra máquina) se miran sólo por las formas armadas
  // (T42): la limpieza común y un comodín escrito pasan
  for (const c of ['T=$(mktemp -d); trap \'rm -rf "$T"\' EXIT', 'T=$(mktemp -d); trap "rm -rf $T" EXIT', 'ssh host "rm -rf /var/www/app/*"']) {
    assert.strictEqual(forma(c), null, c);
  }
  for (const c of ['git rm a; bash -c "$x"', 'ssh h "ls $D"; rm -f a.txt']) assert.strictEqual(forma(c), null, c);
  // el heredoc largo con `$(…)` no se lee: el freno nunca miró los cuerpos
  const largo = `cat <<EOF > /tmp/x\n${'linea con $(algo) y rm adentro\n'.repeat(20000)}EOF\nrm -rf /tmp/x`;
  const t0 = Date.now();
  assert.strictEqual(B.formaQuePidePermiso(largo, { tmpdir }), null);
  assert.ok(Date.now() - t0 < 2000, `tardó ${Date.now() - t0} ms`);
  // un lector que dejó de entregar las palabras escritas: no pasa callado, queda en hook-errors.log
  const SP = require('../lib/shell-parse.js');
  const antes = SP.leerComando;
  SP.leerComando = (...a) => { const r = antes(...a); for (const c of r.comandos) delete c.crudas; return r; };
  t.after(() => { SP.leerComando = antes; });
  assert.throws(() => B.formaQuePidePermiso('rm -rf $(pwd)/x', { tmpdir }), /palabras escritas/);
  const toy = maquina(t);
  assert.strictEqual(decidir(toy, evento(LANZADA, 'Bash', { command: CASO_A })), null);
  assert.match(erroresDe(toy), /no pude mirar el comando .*palabras escritas/);
});

// U1c, tercera revisión de Fable: lo que corre acá y ahora se mira también cuando el lector no puede leer el texto
// (una variable entre comillas dobles, barras de escape) y lo que le llega a un shell por la entrada o escrito y corrido;
// un `rm` de un `trap` o de un `ssh` no hace «comando que borra».
test('T41 Formas_AcaYAhora_LectorComun @U1c', () => {
  const tmpdir = TMP;
  const forma = (c) => (B.formaQuePidePermiso(c, { tmpdir }) || {}).forma || null;
  for (const c of [
    String.raw`ls | xargs -I{} sh -c "cd {}; rm -rf $S/*"`,
    String.raw`echo 'cd x; rm -rf $S/*' | bash`,
    String.raw`bash <<< "cd x; rm -rf $S/*"`,
    String.raw`echo 'cd x; rm -rf $S/*' > /tmp/s.sh; bash /tmp/s.sh`,
    String.raw`eval cd x \&\& rm -rf $S/*`,
    String.raw`eval cd x\; rm -rf $S/*`,
  ]) assert.strictEqual(forma(c), 'variable-con-comodin', c);
  for (const c of [
    String.raw`T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; bash -c "cd $T && make"`,
    String.raw`ssh h 'rm -f /tmp/x'; bash -c "echo $X"`,
    String.raw`eval "git rm $x*"`,
    String.raw`eval "$cmd"; rm -f a`,
    String.raw`watch "docker ps; ls /srv/x/*"`,
    String.raw`echo "rm -rf /srv/x/*" | grep rm`,
    String.raw`grep sh <<< "cd x; rm -rf $S/*"`,              // `sh` es un argumento de grep: nada corre
  ]) assert.strictEqual(forma(c), null, c);
  // el pase adversarial: las opciones pegadas al `-c` (`bash -lc`, `sh -ec`) también son un `bash -c`
  assert.strictEqual(forma(String.raw`bash -lc "cd $D && rm -rf build"`), 'bash-c-armado');
  assert.strictEqual(forma(String.raw`bash -xc "rm -rf $T/*"`), 'variable-con-comodin');
});

// U1c, decisión del dueño (12/12): en el texto de un `trap` o de un `ssh` se niegan sólo las formas armadas, las que
// arman el destino al correr (una sustitución, o una variable con un comodín), vaya o no el `rm` primero. La limpieza
// común (`trap 'rm -rf "$T"' EXIT`, aunque `T` salga de un `$(mktemp -d)`) y un comodín escrito tal cual siguen pasando.
test('T42 Formas_TrapYSshArmados_LectorComun @U1c', () => {
  const tmpdir = TMP;
  const forma = (c) => (B.formaQuePidePermiso(c, { tmpdir }) || {}).forma || null;
  for (const [c, f] of [
    [String.raw`trap "cd /x; rm -rf $T/*" EXIT`, 'variable-con-comodin'],
    [String.raw`trap 'rm -rf $T/*' EXIT`, 'variable-con-comodin'],
    [String.raw`trap "echo fin; rm -rf $(pwd)" EXIT`, 'sustitucion'],
    [String.raw`trap -- 'rm -rf "$(cat lista)"' EXIT INT`, 'sustitucion'],
    [String.raw`ssh h "cd x; rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`ssh -t h "sudo rm -rf $T/*"`, 'variable-con-comodin'],
    [String.raw`ssh -p 2222 -i k.pem u@h 'rm -rf $(ls -d /srv/old*)'`, 'sustitucion'],
    [String.raw`ssh h "cd /x; rm -rf $(pwd)/y"`, 'sustitucion'],
    [String.raw`ssh h cd /x \; rm -rf $S/*`, 'variable-con-comodin'],
  ]) assert.strictEqual(forma(c), f, c);
  for (const c of [
    String.raw`T=$(mktemp -d); trap 'rm -rf "$T"' EXIT`,
    String.raw`trap 'rm -rf "$T"' EXIT`,
    String.raw`trap 'rm -f /tmp/a.lock' EXIT`,
    String.raw`trap 'cd /x; rm -rf /Users/a/*' EXIT`,          // un comodín escrito, sin nada armado
    String.raw`ssh localhost 'rm -rf /x/*'`,
    String.raw`ssh h 'rm -rf "$HOME/cache"'`,
    String.raw`trap - EXIT; ssh h ls`,
    String.raw`echo trap rm $T/*`,
  ]) assert.strictEqual(forma(c), null, c);
});

// U1c, quinta revisión de Fable: el `-c` detrás de opciones con valor o largas, el shell de un `<<<` detrás de `sudo`,
// `timeout` o `then`, las opciones de ssh después del host o juntas, y el `bash -c` de adentro del texto de un trap o
// un ssh. Una variable con `${T:?}` o `${a[@]}` no es un comodín.
test('T43 Formas_QuintaRevision_LectorComun @U1c', () => {
  const tmpdir = TMP;
  const forma = (c) => (B.formaQuePidePermiso(c, { tmpdir }) || {}).forma || null;
  for (const [c, f] of [
    [String.raw`bash -euo pipefail -c "cd $D && rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`bash --norc -c "cd $D && rm -rf build"`, 'bash-c-armado'],
    [String.raw`sudo bash <<< "cd x; rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`timeout 5 bash <<< "cd x; rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`if true; then bash <<< "rm -rf $S/*"; fi`, 'variable-con-comodin'],
    [String.raw`ssh h -t "rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`ssh -tp 2222 h "rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`trap 'bash -c "rm -rf $S/*"' EXIT`, 'variable-con-comodin'],
    [String.raw`ssh h 'sudo bash -c "rm -rf $S/*"'`, 'variable-con-comodin'],
  ]) assert.strictEqual(forma(c), f, c);
  for (const c of [
    "trap 'rm -rf ${T:?}' EXIT",
    "trap 'rm -f ${files[@]}' EXIT",
    String.raw`grep sh <<< "cd x; rm -rf $S/*"`,
    String.raw`ssh h bash <<< "cd x; rm -rf $S/*"`,
  ]) assert.strictEqual(forma(c), null, c);
});

// U1c, sexta revisión de Fable: una opción de ssh pegada a su valor (`-lbob`) no se come el host, y el `--` entre el `-c`
// y el texto no corta la relectura.
test('T44 Formas_SextaRevision_LectorComun @U1c', () => {
  const tmpdir = TMP;
  const forma = (c) => (B.formaQuePidePermiso(c, { tmpdir }) || {}).forma || null;
  for (const [c, f] of [
    [String.raw`ssh -lbob h "rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`ssh -Jjump -tp 22 h "rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`bash -c -- "cd x; rm -rf $S/*"`, 'variable-con-comodin'],
    [String.raw`bash -c -- "cd $D && make"; rm -f a`, 'bash-c-armado'],
  ]) assert.strictEqual(forma(c), f, c);
});

test('T47 Formas_CompuestoConRedireccionYLanzadores_LectorComun @U1c', () => {
  const tmpdir = TMP;
  const forma = (c) => (B.formaQuePidePermiso(c, { tmpdir }) || {}).forma || null;
  for (const [c, f] of [
    // el bloque que recibe la tubería, con una redirección detrás: el `rm` de adentro corre igual (lo entrega el lector
    // común desde T-998; el parche del freno se fue con T-1010)
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done 2>/dev/null`, 'variable-con-comodin'],
    [String.raw`ls | { read d; rm -rf "$HOME/cache/$d"/*; } >/dev/null`, 'variable-con-comodin'],
    [String.raw`ls | ( read d; rm -rf "$HOME/cache/$d"/* ) 2>&1`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done >| /tmp/x.log`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done > "$(pwd)/x.log"`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done > >(tee /tmp/x.log)`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done > "/tmp/mi log.txt"`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done 2> /dev/null | tee x`, 'variable-con-comodin'],
    [String.raw`ls | while read d; do rm -rf "$HOME/cache/$d"/*; done >> $(date +%F).log`, 'variable-con-comodin'],
    [String.raw`bash -c "(make) 2>&1"; ls | while read d; do rm -rf "$HOME/cache/$d"/*; done 2>/dev/null; echo "fin"`, 'variable-con-comodin'],
    // la redirección adentro del texto de un `bash -c` no se toca: el resto no se pega al guion
    [String.raw`bash -c "(cd /tmp/w && make) >/dev/null"; rm -rf $D/build`, null],
    [String.raw`bash -c "(cd /tmp/w && make) 2>&1"; rm -rf $D/build`, null],
    [String.raw`bash -c "{ cd /tmp/w && make; } >x"; rm -rf $D/build`, null],
    // el guion literal de un shell detrás de parallel o script corre acá: el lector común lo sigue (el de hoy no lo veía)
    [String.raw`parallel sh -c 'rm -rf "$1"/*' _ ::: a b`, 'variable-con-comodin'],
    [String.raw`script -q /dev/null sh -lc 'rm -rf "$D"/*'`, 'variable-con-comodin'],
    // la redirección sola no hace borrar nada
    ['ls | while read d; do echo "$d"; done 2>/dev/null; rm -f "${TMPDIR:-/tmp}/x"', null],
  ]) assert.strictEqual(forma(c), f, c);
});

// 🔴 Falla con (T-2170): que el cuadro de una decisión del dueño (owner-decisions.js `cuadroDe`, con su sello
//    `(decisión <código> · sesión <id>)` al final) se niegue por «no trae el código», como pasaba con todos los tipos. Y
//    con que un sello mal formado, en el medio de la pregunta, o la opción de aprobar con algo agregado pasen.
test('CuadroDeDecision_TalCual_Pasa @T-2170', (t) => {
  const toy = casaNueva(t);
  const sid = 'ses-persona';
  const OD = require('../lib/owner-decisions.js');
  const sellada = `¿Aplicás la emergencia de esta máquina? (decisión 0a1b2c3d4e5f · sesión ${sid})`;
  assert.deepStrictEqual(OD.selloDeLaPregunta(sellada), { codigo: '0a1b2c3d4e5f', sesion: sid });
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', OD.cuadroDe(sellada))), null, 'el cuadro de la decisión, tal cual');
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', OD.cuadroDe(sellada, ['el detalle']))), null, 'con el detalle al lado');
  // con la opción de aprobar con algo agregado, se niega como el de una firma
  const conAgregado = OD.cuadroDe(sellada);
  conAgregado.questions[0].options[0].label = `${oa.APRUEBA} (Recommended)`;
  assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', conAgregado)).decision, 'deny');
  // un sello en el medio, sin tildes o con el código corto no es el de una decisión
  for (const pregunta of [
    `¿Aplicás? (decisión 0a1b2c3d4e5f · sesión ${sid}) y algo más`,
    `¿Aplicás? (decision 0a1b2c3d4e5f · sesion ${sid})`,
    `¿Aplicás? (decisión 0a1b2c · sesión ${sid})`,
  ]) assert.strictEqual(decidir(toy, evento(sid, 'AskUserQuestion', OD.cuadroDe(pregunta))).decision, 'deny', pregunta);
});

// ── la app de escritorio: la sesión que abrió la coordinadora pregunta y firma por ella ────────────────────────────────

const APP = 'ses-app-lanzada';
const HOST = 'local_22222222-2222-4222-8222-222222222222';
const conversacion = (toy, sid, renglones) => {
  const dir = path.join(toy.casa, '.claude', 'projects', '-r');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), `${renglones.map((r) => JSON.stringify(r)).join('\n')}\n`);
};
// la sesión de la app con su renglón `derived-from` (quién la abrió), como lo escribe Claude Code
function sesionDeLaApp(toy, { sid = APP, host = HOST, por = COORD, via = 'launch' } = {}) {
  sesion(toy, sid, { nombre: 'Arreglo', kind: 'interactive', entrypoint: 'claude-desktop', hostSessionId: host });
  conversacion(toy, sid, [
    { type: 'derived-from', v: 1, sessionId: sid, sessions: [{ type: 'claude_code_session', id: por, via, started: sid }] },
    { type: 'user', entrypoint: 'claude-desktop', promptSource: 'sdk', turnOrigin: 'host_synthetic', message: { role: 'user', content: 'Background (from the session that started this one): …' } },
  ]);
}
// la conversación de la coordinadora: la llamada que abrió la sesión y la respuesta de la app
function aperturaEnLaCoordinadora(toy, { input = { initiation: 'user_asked', title: 'Arreglo', prompt: 'Terminá el arreglo' }, host = HOST, name = 'mcp__ccd_session__start_session', extra = [] } = {}) {
  conversacion(toy, COORD, [
    ...extra,
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_01Abre', name, input }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01Abre', content: [{ type: 'text', text: `Started session "Arreglo" (session_id: ${host}, name: arreglo). It runs on its own; you get a note here when its turn ends.` }] }] } },
  ]);
}

// 🔴 Falla con: una sesión de la app nunca contaba como abierta por la coordinadora: sin la marca de ausente su cuadro
//    salía en una pestaña que nadie mira, y con la marca, en la lista. Dónde salía dependía de la marca.
test('AppDeEscritorio_LaQueAbrioLaCoordinadora_PreguntaYFirmaPorElla — con o sin marca de ausente', (t) => {
  const toy = maquina(t);
  sesionDeLaApp(toy);
  aperturaEnLaCoordinadora(toy);
  assert.deepStrictEqual(G.launchedFromApp({ home: toy.casa, sid: APP, coord: COORD }), { launched: true });
  const r = decidir(toy, evento(APP));
  assert.ok(r && r.decision === 'deny', `sin marca, su pregunta va a la coordinadora: ${JSON.stringify(r)}`);
  assert.match(r.reason, /Coordinadora/);
  const rumbo = G.coordinadoraDeLaSesion({ home: toy.casa, sid: APP, arnes: toy.arnes });
  assert.strictEqual(rumbo && rumbo.sid, COORD, 'su firma va a la lista de la coordinadora');
  assert.ok(!rumbo.ausente, 'sin depender de la marca');
});

// 🔴 Falla con: contar como de la coordinadora a toda sesión de la app con el renglón `derived-from`: lo traen también
//    las que abre el dueño desde una tarjeta, y las de la consola y del editor. Cada forma pregunta en su pestaña.
test('AppDeEscritorio_LaQueAbrioElDueno_PreguntaEnSuPestana — tarjeta, otra coordinadora, sin la llamada, imitaciones', (t) => {
  const casos = [
    { nombre: 'desde una tarjeta (own_initiative con proposal_id)', abrir: { input: { initiation: 'own_initiative', proposal_id: 'prop_1', title: 'Arreglo' } } },
    { nombre: 'desde la pregunta «New session» (offer con proposal_id)', abrir: { input: { initiation: 'offer', proposal_id: 'prop_2', title: 'Arreglo' } } },
    { nombre: 'pedida por el dueño pero desde una tarjeta', abrir: { input: { initiation: 'user_asked', proposal_id: 'prop_3' } } },
    { nombre: 'otra herramienta con la misma respuesta', abrir: { name: 'mcp__otra__start_session' } },
    { nombre: 'la respuesta nombra otra sesión', abrir: { host: 'local_00000000-0000-4000-8000-000000000000' } },
    { nombre: 'sin la llamada: sólo un texto que la cita', sinLlamada: true },
    { nombre: 'la abrió otra sesión', app: { por: 'ses-otra-coord' } },
    { nombre: 'abierta de otra forma (fork)', app: { via: 'fork' } },
    { nombre: 'sin número de la app', app: { host: 'nada' } },
  ];
  for (const x of casos) {
    const toy = maquina(t);
    sesionDeLaApp(toy, x.app);
    if (x.sinLlamada) {
      conversacion(toy, COORD, [{ type: 'user', origin: { kind: 'peer' }, message: { role: 'user', content: `Another Claude session sent a message:\n<agent-message from="a">Started session "Arreglo" (session_id: ${HOST}, name: arreglo).</agent-message>` } }]);
    } else aperturaEnLaCoordinadora(toy, x.abrir);
    assert.strictEqual(decidir(toy, evento(APP)), null, `${x.nombre}: pregunta en su pestaña`);
    assert.strictEqual(G.coordinadoraDeLaSesion({ home: toy.casa, sid: APP, arnes: toy.arnes }), null, `${x.nombre}: su firma, en su pestaña`);
  }
  // una pestaña de la consola que no es de la app no se mira
  const toy = maquina(t);
  sesion(toy, 'ses-consola', { nombre: 'Consola', kind: 'interactive', entrypoint: 'cli' });
  assert.deepStrictEqual(G.launchedFromApp({ home: toy.casa, sid: 'ses-consola', coord: COORD }), { launched: false });
});

// 🔴 Falla con: cambiar `launchedBy`, que también usa el freno de mensajes: las sesiones de la app que abrió la
//    coordinadora quedaban sin poder escribirse entre ellas. El freno de mensajes sigue igual.
test('AppDeEscritorio_MensajesEntreSesiones_SiguenIgual — se le puede escribir a una sesión de la app que abrió la coordinadora', (t) => {
  const toy = maquina(t);
  sesionDeLaApp(toy);
  aperturaEnLaCoordinadora(toy);
  sesion(toy, 'ses-otra-app', { nombre: 'Otra de la app', kind: 'interactive', entrypoint: 'claude-desktop', hostSessionId: 'local_11111111-1111-4111-8111-111111111111' });
  assert.strictEqual(decidir(toy, mensaje('ses-otra-app', 'Arreglo')), null, 'el mensaje de otra sesión pasa');
  assert.deepStrictEqual(C.launchedBy({ home: toy.casa, sid: APP }), { launched: false }, 'para el freno de mensajes no es de fondo');
});

// 🔴 Falla con: leer la conversación de la coordinadora entera en memoria con un tope: en esta máquina hay de 554 MB, y
//    pasado el tope la sesión volvía a preguntar en su pestaña. Se lee por tramos, sin tope, y lo confirmado se guarda.
test('AppDeEscritorio_ConversacionGrande_PorTramos_YLoConfirmadoSeGuarda', (t) => {
  const toy = maquina(t);
  sesionDeLaApp(toy);
  aperturaEnLaCoordinadora(toy);
  // la apertura justo en el borde de un tramo de 16 MB: la respuesta empieza 5 bytes antes del borde
  const ruta = path.join(toy.casa, '.claude', 'projects', '-r', `${COORD}.jsonl`);
  const resto = fs.readFileSync(ruta);
  const enElResto = resto.indexOf(`(session_id: ${HOST}`);
  const TRAMO = 16 * 1024 * 1024;
  const renglonDeRelleno = (n) => `${JSON.stringify({ type: 'system', relleno: 'x'.repeat(n) })}\n`;
  const fijo = Buffer.byteLength(renglonDeRelleno(0));
  fs.writeFileSync(ruta, Buffer.concat([Buffer.from(renglonDeRelleno(TRAMO - 5 - enElResto - fijo)), resto]));
  assert.strictEqual(fs.readFileSync(ruta).indexOf(`(session_id: ${HOST}`), TRAMO - 5, 'el caso arma el borde');
  assert.deepStrictEqual(G.launchedFromApp({ home: toy.casa, sid: APP, coord: COORD }), { launched: true }, 'la encuentra en el borde');
  // confirmada, no se vuelve a leer: sin la conversación de la coordinadora sigue contando, sólo con esta coordinadora
  fs.rmSync(ruta);
  assert.deepStrictEqual(G.launchedFromApp({ home: toy.casa, sid: APP, coord: COORD }), { launched: true });
  assert.strictEqual(G.launchedFromApp({ home: toy.casa, sid: APP, coord: 'ses-otra-coord' }).launched, false, 'con otra coordinadora, no');
});

// 🔴 Falla con: un renglón largo (la conversación guarda resultados de varios MB) que no se leía, o uno que no se podía
//    leer y daba «no» callado: la sesión que abrió la coordinadora preguntaba en una pestaña que nadie mira sin dejar
//    rastro. El largo se lee hasta 8 MB, y lo ilegible queda anotado. Una respuesta con error o una sesión de fondo de la
//    app no cuentan.
test('AppDeEscritorio_RenglonesLargosYRotos_SeLeenOSeAnotan — 5 MB, roto, con error, de fondo', (t) => {
  const ruta = (toy) => path.join(toy.casa, '.claude', 'projects', '-r', `${COORD}.jsonl`);
  // la respuesta en un renglón de 5 MB
  const largo = maquina(t);
  sesionDeLaApp(largo);
  aperturaEnLaCoordinadora(largo);
  const renglones = fs.readFileSync(ruta(largo), 'utf8').split('\n');
  const r = JSON.parse(renglones[1]);
  r.message.content.push({ type: 'tool_result', tool_use_id: 'toolu_otro', content: 'x'.repeat(5 * 1024 * 1024) });
  renglones[1] = JSON.stringify(r);
  fs.writeFileSync(ruta(largo), renglones.join('\n'));
  assert.deepStrictEqual(G.launchedFromApp({ home: largo.casa, sid: APP, coord: COORD }), { launched: true }, 'un renglón de 5 MB se lee');
  // el renglón de la respuesta, roto: es un problema, anotado, y la sesión pregunta en su pestaña
  const roto = maquina(t);
  sesionDeLaApp(roto);
  aperturaEnLaCoordinadora(roto);
  fs.writeFileSync(ruta(roto), fs.readFileSync(ruta(roto), 'utf8').replace('"tool_use_id":"toolu_01Abre"', '"tool_use_id":"toolu_01Abre",,'));
  const p = G.launchedFromApp({ home: roto.casa, sid: APP, coord: COORD });
  assert.strictEqual(p.launched, false);
  assert.match(p.problem || '', /no se puede leer/);
  assert.strictEqual(decidir(roto, evento(APP)), null, 'pregunta en su pestaña');
  assert.match(erroresDe(roto), /no pude saber si la coordinadora abrió ses-app-lanzada desde la app de escritorio/);
  // la respuesta con error, y una sesión de fondo de la app
  const conError = maquina(t);
  sesionDeLaApp(conError);
  aperturaEnLaCoordinadora(conError);
  fs.writeFileSync(ruta(conError), fs.readFileSync(ruta(conError), 'utf8').replace('"tool_use_id":"toolu_01Abre"', '"tool_use_id":"toolu_01Abre","is_error":true'));
  assert.deepStrictEqual(G.launchedFromApp({ home: conError.casa, sid: APP, coord: COORD }), { launched: false }, 'una respuesta con error no la abrió');
  const deFondo = maquina(t);
  sesionDeLaApp(deFondo);
  aperturaEnLaCoordinadora(deFondo);
  sesion(deFondo, APP, { nombre: 'Arreglo', kind: 'bg', entrypoint: 'claude-desktop', hostSessionId: HOST });
  assert.deepStrictEqual(G.launchedFromApp({ home: deFondo.casa, sid: APP, coord: COORD }), { launched: false }, 'una de fondo va por su propio camino');
});

// 🔴 Falla con: un archivo de sesión ilegible (uno a medio escribir puede ser el de la sesión que pregunta) se salteaba
//    callado: sin la sesión, «no la abrió la coordinadora» sin dejar rastro. Ahora es un problema anotado, y la sesión
//    pregunta en su pestaña igual que antes: no frena nada que hoy no frena.
test('AppDeEscritorio_SesionIlegible_SeAnotaYPreguntaEnSuPestana — archivo roto y excepción del reconocimiento', (t) => {
  const toy = maquina(t);
  sesionDeLaApp(toy);
  aperturaEnLaCoordinadora(toy);
  // el archivo de la sesión, roto: no se encuentra y hay uno ilegible
  const dir = path.join(toy.casa, '.claude', 'sessions');
  const suyo = fs.readdirSync(dir).find((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).sessionId === APP);
  fs.writeFileSync(path.join(dir, suyo), '{"sessionId":"ses-app-lanz');
  const p = G.launchedFromApp({ home: toy.casa, sid: APP, coord: COORD });
  assert.strictEqual(p.launched, false);
  assert.match(p.problem || '', /no pude leer una sesión de /);
  assert.strictEqual(decidir(toy, evento(APP)), null, 'pregunta en su pestaña, como sin el arreglo');
  assert.match(erroresDe(toy), /no pude saber si la coordinadora abrió ses-app-lanzada desde la app de escritorio \(no pude leer una sesión/);
  fs.writeFileSync(path.join(dir, '0-roto.json'), '{');
  assert.match(G.launchedFromApp({ home: toy.casa, sid: APP, coord: COORD }).problem || '', /no pude leer 2 sesiones de /);
  // con la sesión encontrada, un archivo ilegible de otra (que se lee antes que el suyo) no cambia nada
  const otra = maquina(t);
  sesionDeLaApp(otra);
  aperturaEnLaCoordinadora(otra);
  fs.writeFileSync(path.join(otra.casa, '.claude', 'sessions', '0-roto.json'), '{');
  assert.deepStrictEqual(G.launchedFromApp({ home: otra.casa, sid: APP, coord: COORD }), { launched: true });
  // una excepción adentro del reconocimiento también queda anotada, y la sesión pregunta en su pestaña
  const tira = maquina(t);
  sesionDeLaApp(tira);
  aperturaEnLaCoordinadora(tira);
  const original = oa.transcripcionDe;
  oa.transcripcionDe = () => { throw new Error('falla de prueba'); };
  let rumbo;
  try { rumbo = G.coordinadoraDeLaSesion({ home: tira.casa, sid: APP, arnes: tira.arnes }); } finally { oa.transcripcionDe = original; }
  assert.strictEqual(rumbo, null, 'su firma, en su pestaña');
  assert.match(erroresDe(tira), /no pude saber si la coordinadora abrió ses-app-lanzada desde la app de escritorio \(falla de prueba\)/);
});

// ── El cierre de turno de la app de escritorio (decisión 284) ─────────────────────────────────────────────────────────
// La app trae una herramienta que cierra el turno con un recuadro: con `ask` (y `actions`), o con `steps`, le muestra a la
// persona una pregunta con botones en la pestaña de esa sesión. La entrada es la que manda la app (de una conversación
// real, con otro texto); sin `ask` ni `steps` es sólo el resumen y no pregunta nada.
// el nombre con que la app la entrega al gancho
const WRAP_UP = 'mcp__ccd_turn__wrap_up';
const wrapUpAsking = { ask: '¿Lanzo la corrida entera antes de pedir la firma?', actions: [{ label: 'Lanzala' }, { label: 'No hace falta' }], blocked: true, recap: 'El pedido está empujado con la CI en verde. Falta la corrida entera.' };
const wrapUpRecapOnly = { recap: 'El pedido está empujado con la CI en verde. No queda nada para la persona.' };
const relaysOf = (toy) => C.questionRelays(toy.casa);

// 🔴 Falla con: el freno sin el cierre de turno en su lista de herramientas (el de antes): la sesión que abrió la
//    coordinadora le pregunta a la persona con el recuadro, en una pestaña que nadie mira, y la coordinadora no se entera.
test('WrapUp_ConPregunta_EnLaQueAbrioLaCoordinadora_VaAElla — caso 1, de fondo y de la app', (t) => {
  const toy = maquina(t);
  const r = decidir(toy, evento(LANZADA, WRAP_UP, wrapUpAsking));
  assert.ok(r && r.decision === 'deny', JSON.stringify(r));
  assert.match(r.reason, /Coordinadora/);
  assert.match(r.reason, /sin ask, actions ni steps/, 'dice cómo repetir el cierre');
  assert.match(r.reason, /seguí con lo que no depende de la respuesta/);
  assert.strictEqual(relaysOf(toy).length, 1, 'la pregunta queda anotada para la coordinadora, por el mismo camino');
  assert.strictEqual(relaysOf(toy)[0].a, COORD);
  // la de la app de escritorio que abrió la coordinadora: el caso medido
  const app = maquina(t);
  sesionDeLaApp(app);
  aperturaEnLaCoordinadora(app);
  assert.strictEqual(decidir(app, evento(APP, WRAP_UP, wrapUpAsking)).decision, 'deny', 'la de la app también va a ella');
  // los pasos de un plan sin pregunta también dibujan botones; y los nombres de antes que la app todavía lee
  for (const input of [
    { steps: [{ text: 'Correr las pruebas', number: 2 }], recap: 'Quedan pasos del plan.' },
    { next_ask: '¿Abro el pedido?', next_actions: [{ label: 'Sí' }], recap: 'Listo.' },
    { next_brief: '¿Sigo?', recap: 'Listo.' },
  ]) assert.strictEqual((decidir(toy, evento(LANZADA, WRAP_UP, input)) || {}).decision, 'deny', JSON.stringify(input));
  // el gancho como proceso, con la entrada de la app
  const p = spawnSync(process.execPath, [ganchoConPerfil()], { input: JSON.stringify(evento(LANZADA, WRAP_UP, wrapUpAsking)), encoding: 'utf8', env: { ...process.env, HOME: toy.casa, USERPROFILE: toy.casa, TYCON_BG_QUESTION_GUARD: '' } });
  assert.strictEqual(p.status, 0, p.stderr);
  assert.strictEqual(JSON.parse(p.stdout).hookSpecificOutput.permissionDecision, 'deny');
});

// 🔴 Falla con: negar todo cierre de turno: la sesión no podría cerrar ni con el resumen.
test('WrapUp_SinPregunta_PasaSiempre — caso 2', (t) => {
  const toy = maquina(t);
  for (const input of [
    wrapUpRecapOnly,
    { recap: 'Listo.', blocked: true },
    { recap: 'Listo.', actions: [{ action: 'create_pr' }] },
    { recap: 'Listo.', ask: '   ', steps: [] },
  ]) assert.strictEqual(decidir(toy, evento(LANZADA, WRAP_UP, input)), null, JSON.stringify(input));
  assert.deepStrictEqual(relaysOf(toy), [], 'nada queda anotado');
});

// 🔴 Falla con: leer los pasos sólo como objetos: con los pasos como texto suelto, la pregunta anotada salía sin ellos.
test('WrapUp_PasosYBotonesComoTexto_LaPreguntaLosLleva', () => {
  const text = G.wrapUpQuestionText({ steps: ['Correr las pruebas', { text: 'Abrir el pedido' }], recap: 'Quedan pasos.' });
  assert.match(text, /Correr las pruebas · Abrir el pedido/);
  assert.match(G.wrapUpQuestionText({ next_ask: '¿Abro el pedido?', next_actions: [{ label: 'Sí' }, 'No'] }), /¿Abro el pedido\? \(Sí · No\)/);
});

// 🔴 Falla con: mirar sólo el nombre de la herramienta y no de quién es la sesión: la que abrió el dueño dejaría de
//    preguntarle en su pestaña.
test('WrapUp_SesionDelDueno_OSinCoordinadora_NadaCambia_ConMarcaDeAusente_ComoElCuadro — caso 3', (t) => {
  const toy = maquina(t);
  sesion(toy, 'ses-interactiva', { nombre: 'Acme1', kind: 'interactive', startedAt: AT + 7000 });
  sesion(toy, 'ses-a-mano', { nombre: 'Acme2', kind: 'bg', startedAt: AT + 7000 });
  assert.strictEqual(decidir(toy, evento('ses-interactiva', WRAP_UP, wrapUpAsking)), null, 'la pestaña del dueño');
  assert.strictEqual(decidir(toy, evento('ses-a-mano', WRAP_UP, wrapUpAsking)), null, 'la de fondo que abrió el dueño');
  assert.strictEqual(decidir(toy, evento(COORD, WRAP_UP, wrapUpAsking)), null, 'la coordinadora');
  const card = maquina(t);
  sesionDeLaApp(card);
  aperturaEnLaCoordinadora(card, { input: { initiation: 'own_initiative', proposal_id: 'prop_1', title: 'Arreglo' } });
  assert.strictEqual(decidir(card, evento(APP, WRAP_UP, wrapUpAsking)), null, 'la de la app que abrió el dueño desde una tarjeta');
  const dead = maquina(t);
  sesion(dead, COORD, { nombre: 'Coordinadora', kind: 'interactive', viva: false });
  assert.strictEqual(decidir(dead, evento(LANZADA, WRAP_UP, wrapUpAsking)), null, 'sin coordinadora viva');
  // con la marca de ausente, lo mismo que el cuadro de opciones: la del dueño va a la coordinadora
  require('../lib/owner-away.js').set({ estado: stateDir(toy.casa), quien: 'coordinadora', frase: 'me voy un rato', ahora: Date.now() });
  const box = decidir(toy, evento('ses-interactiva'));
  const wrap = decidir(toy, evento('ses-interactiva', WRAP_UP, wrapUpAsking));
  assert.strictEqual(box.decision, 'deny');
  assert.strictEqual(wrap.decision, 'deny');
  assert.match(wrap.reason, /El dueño marcó que no está/);
  assert.strictEqual(decidir(toy, evento('ses-interactiva', WRAP_UP, wrapUpRecapOnly)), null, 'el resumen solo pasa igual');
});

// 🔴 Falla con: la herramienta en el código y no en el registro de ganchos (o al revés): el freno nunca la ve.
test('WrapUp_ElRegistroDeGanchosLaNombra — el mismo renglón que el cuadro de opciones', () => {
  const list = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
  const row = list.hooks.find((h) => h.spec === '@tcg:background-question-guard.js' && h.event === 'PreToolUse' && h.matcher.split('|').includes('AskUserQuestion'));
  assert.ok(row, 'el renglón del cuadro de opciones');
  assert.strictEqual(G.APP_WRAP_UP_TOOL, WRAP_UP, 'el freno la conoce por el nombre que entrega la app');
  for (const tool of G.QUESTION_TOOLS) assert.ok(row.matcher.split('|').includes(tool), `${tool} en el renglón`);
});
