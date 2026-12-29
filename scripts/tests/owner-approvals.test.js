'use strict';
/**
 * owner-approvals.test.js — la aprobación explícita de la persona sin terminal: un click en el cuadro de opciones o un
 * «aprobado» suyo (scripts/lib/owner-approvals.js y el gancho scripts/hooks/owner-approval-record.js).
 * Lo que tiene que pasar y, sobre todo, lo que no: sin aprobación se niega; una vieja, de otra sesión que no es la
 * coordinadora, ya usada, mandada por otra sesión, contestada por un gancho, de otra hora, para otra firma, o anotada
 * por un gancho que no lanzó la herramienta, no vale. Sin red, en milisegundos.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const oa = require('../lib/owner-approvals.js');
const { registroDe, conElProceso } = require('../hooks/owner-approval-record.js');
// una ruta dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const { shellPath } = require('./lib/shell-path.js');

const AHORA = Date.parse('2026-11-01T23:30:00Z');
const hace = (min) => new Date(AHORA - min * 60000).toISOString();
const SIEMPRE = () => ({ ok: true });
const FIRMA = 'save';
const armar = (firma = FIRMA, destino = 'ses-a', huella = 'ab12cd34') => oa.cuadroDe({ firma, destino, que: 'guardar la historia 9.99', queHace: ['el comando: marker.js approve-save --for-session ses-a'], siSaleMal: 'se revierte el commit', huella });
const CUADRO = armar();
const PIDE = CUADRO.pregunta;
const CTX = (casa, o = {}) => ({ casa, cuadro: CUADRO, destino: 'ses-a', ...o });

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-approvals-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  return casa;
}

/** La transcripción de la sesión, donde la busca el módulo: `<casa>/.claude/projects/<carpeta>/<sesión>.jsonl`. */
function transcripcion(casa, sesion, renglones) {
  const dir = path.join(casa, '.claude', 'projects', '-r-proyecto');
  fs.mkdirSync(dir, { recursive: true });
  const ruta = path.join(dir, `${sesion}.jsonl`);
  fs.writeFileSync(ruta, renglones.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return ruta;
}

const agente = (texto, ts = hace(2)) => ({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: texto }] } });
const tipeado = (texto, ts = hace(1)) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: texto }, origin: { kind: 'human' }, promptSource: 'typed', entrypoint: 'cli' });
const deOtraSesion = (texto, ts = hace(1)) => ({ type: 'user', timestamp: ts, isMeta: true, message: { role: 'user', content: texto }, origin: { kind: 'peer', name: 'Coordinadora' }, entrypoint: 'cli' });
const cuadro = (id, pregunta = PIDE, ts = hace(2)) => ({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question: pregunta }] } }] } });
const respuesta = (id, { pregunta = PIDE, opcion = 'Sí, aprobar', opciones = ['Sí, aprobar', 'No'], decision = { decision: 'accept', source: 'user_temporary' }, ts = hace(1) } = {}) => ({
  type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
  toolUseResult: { questions: [{ question: pregunta, options: opciones.map((label) => ({ label })) }], answers: { [pregunta]: opcion } }, ...(decision ? { permissionDecision: decision } : {}) });
const mensaje = (texto = 'Aprobado', ts = hace(1), sesion = 'ses-a') => ({ tipo: 'mensaje', sesion, ts, texto });
const click = (id = 'toolu_1', ts = hace(1)) => ({ tipo: 'click', sesion: 'ses-a', ts, tool_use_id: id, pregunta: PIDE, respuesta: 'Sí, aprobar' });

// --- qué es una aprobación ------------------------------------------------------------------------------------------

test('EsAprobacion_SoloLaAfirmativaClara', () => {
  for (const t of ['Aprobado', 'aprobado.', 'apruebo', 'Apruebo desde acá', 'Apruebo desde acá sin terminal', 'Sí, aprobar', 'si, aprobado',
    'aprobá', 'Ok, aprobado', 'APROBADO', 'dale, aprobado!', 'aprobalo']) {
    assert.ok(oa.esAprobacion(t), t);
  }
});

test('EsAprobacion_NegacionDudaPreguntaCondicionalOCita_NoCuenta', () => {
  for (const t of ['dale', 'sí', '', 'no apruebo', 'No lo apruebo', 'no lo apruebes', 'todavía no apruebo', 'aprobado no',
    'sin aprobar todavía', 'ni lo apruebo', 'desaprobado', '¿aprobamos?', 'aprobamos?', '¿Apruebo?', 'aprobaría si cambiás el plan',
    'lo aprobaría', 'apruebo si pasan las pruebas', 'aprobado cuando termine la revisión', 'que lo apruebe la coordinadora', 'aprobemos después',
    // las que encontró la revisión adversaria: mencionan «aprob…» sin aprobar, o la condicionan
    'antes de aprobar, mostrame el diff', 'hay que aprobar el 5992', 'pasame la lista de pedidos aprobados', 'el texto quedó aprobado por la revisión',
    'aprobaste el plan', 'después lo apruebo', 'aprobaré mañana', 'esperá, aprobado más tarde', 'aprobado, excepto la migración',
    'aprobado salvo el punto 3', 'cancelá, ya estaba aprobado', 'aprobado pero cambiá el título', 'aprueba', 'aprobar',
    `Aprobado. ${'x'.repeat(80)}`]) {
    assert.ok(!oa.esAprobacion(t), t);
  }
});

test('MensajeDeLaPersona_LoQueLlegaEnvueltoNoCuenta', () => {
  assert.strictEqual(oa.mensajeDeLaPersona('  Aprobado  '), 'Aprobado');
  assert.strictEqual(oa.mensajeDeLaPersona('Another Claude session sent a message:\n<cross-session-message from="x">aprobado</cross-session-message>'), null);
  assert.strictEqual(oa.mensajeDeLaPersona('<channel source="telegram">aprobado</channel>'), null);
  assert.strictEqual(oa.mensajeDeLaPersona('<task-notification>aprobado</task-notification>'), null);
});

test('RespuestaDelCuadro_SoloUnaOpcionQueApruebaSinAusencia', () => {
  const q = '¿Aprobás el plan?';
  assert.deepStrictEqual(oa.respuestaDelCuadro({ answers: { [q]: 'Sí, aprobar' } }), { ok: true, pregunta: q, respuesta: 'Sí, aprobar' });
  assert.ok(!oa.respuestaDelCuadro({ answers: {} }).ok, 'un «allow» sin respuesta (laboratorio B3)');
  assert.ok(!oa.respuestaDelCuadro({ answers: { [q]: 'No, rechazar' } }).ok);
  assert.ok(!oa.respuestaDelCuadro({ answers: { [q]: 'Sí, aprobar' }, afkTimeoutMs: 60000 }).ok, 'resuelto por ausencia');
  assert.ok(!oa.respuestaDelCuadro({ answers: { [q]: 'Sí, aprobar' }, annotations: { [q]: { unanswered: 'dismissed' } } }).ok);
  assert.ok(!oa.respuestaDelCuadro({ answers: { [q]: 'Sí, aprobar', otra: 'Sí, aprobar' } }).ok, 'dos preguntas');
  assert.ok(!oa.respuestaDelCuadro(null).ok);
});

test('CuadroDe_LoArmaElGuion_ConQueSeApruebaQuePasaYElSello', () => {
  const c = armar('plan-approval', 'ses-b', 'ffff0000');
  assert.strictEqual(c.sello, 'firma plan-approval · sesión ses-b · código ffff0000');
  assert.ok(c.pregunta.includes(c.sello));
  assert.match(c.pregunta, /Si sale mal: se revierte el commit/);
  assert.deepStrictEqual(c.opciones, ['Sí, aprobar', 'No']);
  assert.ok(oa.respuestaDelCuadro({ answers: { [c.pregunta]: c.opciones[0] } }).ok, 'la opción que arma aprueba');
  assert.ok(!oa.respuestaDelCuadro({ answers: { [c.pregunta]: c.opciones[1] } }).ok, 'la otra no');
});

test('TraeElSello_EnteroYSinNombrarOtraSesion', () => {
  const o = { sello: CUADRO.sello, destino: 'ses-a' };
  assert.ok(oa.traeElSello(`Te pido esto: ${CUADRO.sello}. ¿Lo aprobás?`, o));
  assert.ok(!oa.traeElSello('¿Apruebo el formato del resumen?', o));
  assert.ok(!oa.traeElSello('firma save, sesión ses-a', o), 'sin el código del comando no es el sello');
  assert.ok(!oa.traeElSello(armar(FIRMA, 'ses-a', 'distinto1').sello, o), 'el sello de otro comando no aprueba éste');
  assert.ok(!oa.traeElSello(`${CUADRO.sello} y también sesión ses-b`, o), 'un texto que enumera sesiones no vale');
  assert.ok(!oa.traeElSello(`${CUADRO.sello}, el arreglo de la sesión Sivori`, o), 'un nombre después de «sesión» cuenta como otra');
  assert.ok(oa.traeElSello(`${CUADRO.sello}, como en la sesión anterior`, o), '«sesión anterior» no nombra ninguna');
  assert.ok(!oa.traeElSello(null, o));
  assert.ok(!oa.traeElSello(CUADRO.sello, { sello: '', destino: 'ses-a' }), 'sin sello no hay nada que comparar');
});

test('Transcripcion_AprobadoParaOtraSesionEnLaMismaPestana_NoFirmaLaPropia', (t) => {
  const casa = casaNueva(t);
  const otra = armar(FIRMA, 'ses-b').pregunta;
  transcripcion(casa, 'ses-a', [agente(otra), tipeado('Aprobado')]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no trae/);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', otra), respuesta('toolu_1', { pregunta: otra })]);
  assert.match(oa.validarEnClaude({ ...click(), pregunta: otra }, CTX(casa)).motivo, /no es la que armó el guion/);
});

test('Transcripcion_DosAprobadoSeguidos_CadaUnoConSuPregunta', (t) => {
  const casa = casaNueva(t);
  const critica = armar('critical-waiver', 'ses-b');
  const pendiente = armar(FIRMA, 'ses-b');
  // la sesión ses-a es la coordinadora: dos «aprobado» a un minuto, para dos firmas
  transcripcion(casa, 'ses-a', [agente(critica.pregunta, hace(3)), tipeado('Aprobado', hace(2)), agente(pendiente.pregunta, hace(1.5)), tipeado('Aprobado', hace(1))]);
  const primero = mensaje('Aprobado', hace(2));
  const segundo = mensaje('Aprobado', hace(1));
  const con = (c) => ({ casa, cuadro: c, destino: 'ses-b' });
  assert.ok(oa.validarEnClaude(primero, con(critica)).ok);
  assert.ok(oa.validarEnClaude(segundo, con(pendiente)).ok);
  assert.ok(!oa.validarEnClaude(segundo, con(critica)).ok, 'el segundo no exime el crítico');
  assert.ok(!oa.validarEnClaude(primero, con(pendiente)).ok, 'el primero no abre el pendiente');
});

test('Transcripcion_AprobadoConSoloElSello_DiceQueFaltaLaPregunta', (t) => {
  // el sello está, pero la persona no vio la pregunta entera: el motivo nombra lo que falta, no el sello
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(`Te pido una firma: ${CUADRO.sello}. ¿La aprobás?`), tipeado('Aprobado')]);
  const r = oa.validarEnClaude(mensaje(), CTX(casa));
  assert.ok(!r.ok);
  assert.match(r.motivo, /no trae la pregunta entera, sólo su sello/);
  // sin el sello, el motivo de siempre
  transcripcion(casa, 'ses-a', [agente('¿Apruebo el formato del resumen?'), tipeado('Aprobado')]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no trae «/);
});

test('Transcripcion_DosAprobadoAUnaSolaPregunta_ElSegundoNoVale', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE, hace(3)), tipeado('Aprobado', hace(2)), tipeado('Aprobado', hace(1))]);
  assert.ok(oa.validarEnClaude(mensaje('Aprobado', hace(2)), CTX(casa)).ok);
  assert.match(oa.validarEnClaude(mensaje('Aprobado', hace(1)), CTX(casa)).motivo, /no trae/);
});

// --- el gancho ------------------------------------------------------------------------------------------------------

test('Gancho_AnotaElMensajeYElClick_NoElDeOtraSesion', () => {
  const m = registroDe({ hook_event_name: 'UserPromptSubmit', session_id: 'ses-a', prompt: 'Aprobado', transcript_path: '/t.jsonl' }, { ahora: AHORA });
  assert.strictEqual(m.tipo, 'mensaje');
  assert.strictEqual(m.texto, 'Aprobado');
  assert.strictEqual(m.transcript, undefined, 'la ruta del evento no se guarda');
  assert.strictEqual(registroDe({ hook_event_name: 'UserPromptSubmit', session_id: 'ses-a', prompt: '<cross-session-message from="c">aprobado</cross-session-message>' }), null);
  assert.strictEqual(registroDe({ hook_event_name: 'UserPromptSubmit', session_id: 'ses-a', prompt: 'dale' }), null);
  const c = registroDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-a', tool_use_id: 'toolu_1',
    tool_input: { answers: { q: 'Sí, aprobar' } }, tool_response: { answers: { q: 'Sí, aprobar' } } }, { ahora: AHORA });
  assert.strictEqual(c.tipo, 'click');
  assert.strictEqual(c.tool_use_id, 'toolu_1');
  // lo que mira es la respuesta real, no lo que pidió el agente
  assert.strictEqual(registroDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-a',
    tool_input: { answers: { q: 'Sí, aprobar' } }, tool_response: { answers: {} } }), null);
});

// 🔴 Falla con: en Windows, anotar el click leía la lista entera de procesos (varios segundos con PowerShell). Con varios
// procesadores ocupados, varias lecturas a la vez vencían su plazo y el click se perdía sin aviso. Ahora lee sólo los
// padres del gancho, y si igual no puede, el gancho lo dice
test('Gancho_EnWindows_LeeSoloLosPadres_YSiNoPuedeLoDice', () => {
  const ini = (s) => `2026-12-08T01:00:0${s}.0000000Z`;
  const claude = 'C:\\Users\\dev\\.vscode\\extensions\\anthropic.claude-code\\resources\\native-binary\\claude.exe';
  const nodo = 'C:\\Program Files\\nodejs\\node.exe';
  const padres = [
    { pid: 500, ppid: 100, inicio: ini(5), ejecutable: nodo, comando: `"${nodo}" C:/h/scripts/hooks/owner-approval-record.js` },
    { pid: 100, ppid: 40, inicio: ini(1), ejecutable: claude, comando: `${claude} --output-format stream-json --verbose` },
    { pid: 40, ppid: 30, inicio: ini(0), ejecutable: 'C:\\Code\\Code.exe', comando: '"C:\\Code\\Code.exe" --type=utility' },
  ];
  const pedidos = [];
  const leerAncestros = ({ pid }) => { pedidos.push(pid); return padres; };
  const h = oa.lanzadoPorLaHerramienta({ pid: 500, casa: 'C:\\Users\\dev', plataforma: 'win32', leerAncestros });
  assert.ok(h.ok, h.motivo);
  assert.deepStrictEqual(pedidos, [500], 'una sola lectura, de los padres del gancho');
  assert.deepStrictEqual(h.herramienta, { pid: 100, inicio: ini(1) });
  // una lectura lenta que vence: no anota, lo marca como lectura que no se pudo hacer, y el gancho lo dice
  const vencida = oa.lanzadoPorLaHerramienta({ pid: 500, casa: 'C:\\Users\\dev', plataforma: 'win32', leerAncestros: () => null });
  assert.strictEqual(vencida.ok, false);
  assert.strictEqual(vencida.noLeida, true);
  const { sinProcesos } = require('../hooks/owner-approval-record.js');
  assert.match(sinProcesos(vencida, [{ tipo: 'click' }]), /No pude anotar el click de la persona.*no aprobó nada/);
  // sin un click que anotar (nada, o un «aprobado» escrito), no dice nada
  assert.strictEqual(sinProcesos(vencida, []), null);
  assert.strictEqual(sinProcesos(vencida, [{ tipo: 'mensaje' }]), null);
  // con otro motivo (lo lanzó la consola de un agente) también lo dice: un click que no se anota nunca calla
  assert.match(sinProcesos({ ok: false, motivo: 'al gancho lo lanzó la consola de un agente' }, [{ tipo: 'click' }]), /no reconozco quién lanzó este gancho \(al gancho lo lanzó la consola de un agente\)/);
  // la consulta lleva sólo el número del proceso, y un número que no es entero no corre nada
  const ow = require('../lib/owner-window.js');
  let consulta = null;
  ow.leerAncestrosWindows({ pid: 500, spawnSync: (prog, args) => { consulta = args[3]; return { status: 0, stdout: JSON.stringify(padres) }; } });
  assert.match(consulta, /\$p=500; \$fin=\$false; \$hijo=\$null; for/);
  // un número ya visto (Windows reusa números y arma ciclos) o un padre que arrancó después que su hijo terminan la cadena
  assert.match(consulta, /if\(\$vistos\.ContainsKey\(\[int\]\$p\)\)\{ \$fin=\$true; break \}/);
  assert.match(consulta, /\$x\[0\]\.CreationDate -gt \$hijo\.CreationDate\)\{ \$fin=\$true; break \}/);
  assert.match(consulta, /-Filter "ProcessId=\$p"/);
  // una consulta que falla a mitad de la cadena, o una cadena que no termina, falla la lectura entera: nada a medias
  assert.match(consulta, /\$ErrorActionPreference='Stop'/);
  assert.match(consulta, /if\(-not \$fin\)\{ exit 3 \}/);
  assert.strictEqual(ow.leerAncestrosWindows({ pid: 500, spawnSync: () => ({ status: 3, stdout: '' }) }), null);
  assert.strictEqual(ow.leerAncestrosWindows({ pid: 500, spawnSync: () => ({ status: 1, stdout: JSON.stringify(padres.slice(0, 1)) }) }), null);
  // sólo los padres no pide hijos ni herramientas; el freno pide los hijos de los padres, y la búsqueda del click, las herramientas
  assert.doesNotMatch(consulta, /ParentProcessId=|Name='claude\.exe'/);
  let conHijos = null;
  ow.leerCercanosWindows({ pid: 500, hijos: true, spawnSync: (prog, args) => { conHijos = args[3]; return { status: 0, stdout: '[]' }; } });
  assert.match(conHijos, /-Filter "ParentProcessId=\$a"/);
  let conHerramientas = null;
  ow.leerCercanosWindows({ pid: 500, herramientas: true, spawnSync: (prog, args) => { conHerramientas = args[3]; return { status: 0, stdout: '[]' }; } });
  assert.match(conHerramientas, /Name='claude\.exe' OR Name='node\.exe'/);
  assert.strictEqual(ow.leerAncestrosWindows({ pid: '1; Remove-Item x', spawnSync: () => { throw new Error('no tenía que correr'); } }), null);
});

// los árboles de estas dos pruebas tienen la forma de Mac: se juzgan con sus reglas en cualquier máquina
test('Gancho_SoloLoQueLanzaLaHerramienta', () => {
  const I = 'Sun Nov  1 20:00:00 2026';
  const base = [{ pid: 1, ppid: 0, inicio: I, comando: '/sbin/launchd' }];
  const tool = { pid: 100, ppid: 1, inicio: I, comando: '/Applications/x/claude --output-format stream-json' };
  const gancho = (ppid) => ({ pid: 500, ppid, inicio: I, comando: 'node /h/scripts/hooks/owner-approval-record.js' });
  const consola = (ppid) => ({ pid: 300, ppid, inicio: I, comando: '/bin/zsh -c source /c/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && eval \'node x\' < /dev/null && pwd -P >| /tmp/claude-ab12-cwd' });
  // la herramienta lo lanza (directo o con una consola común de por medio)
  assert.ok(oa.lanzadoPorLaHerramienta({ arbol: [...base, tool, gancho(100)], pid: 500, casa: '/c', plataforma: 'darwin' }).ok);
  assert.ok(oa.lanzadoPorLaHerramienta({ arbol: [...base, tool, { pid: 400, ppid: 100, inicio: I, comando: '/bin/sh -c node hook' }, gancho(400)], pid: 500, casa: '/c', plataforma: 'darwin' }).ok);
  // un agente lo corre a mano desde su consola
  const aMano = oa.lanzadoPorLaHerramienta({ arbol: [...base, tool, consola(100), gancho(300)], pid: 500, casa: '/c', plataforma: 'darwin' });
  assert.ok(!aMano.ok);
  assert.match(aMano.motivo, /consola de un agente/);
  // otra sesión abierta por el agente en una pseudo-terminal: la herramienta nueva tiene la consola del agente arriba
  const pty = { pid: 350, ppid: 300, inicio: I, comando: 'script -q /dev/null claude --resume ses-a' };
  const anidada = { pid: 360, ppid: 350, inicio: I, comando: '/Applications/x/claude --resume ses-a' };
  assert.ok(!oa.lanzadoPorLaHerramienta({ arbol: [...base, tool, consola(100), pty, anidada, gancho(360)], pid: 500, casa: '/c', plataforma: 'darwin' }).ok);
  // la sesión de fondo: su herramienta es `claude bg-spare`, debajo de su terminal virtual y del daemon
  const fondo = [...base, { pid: 50, ppid: 1, inicio: I, comando: '/u/claude.exe daemon run' },
    { pid: 60, ppid: 50, inicio: I, ejecutable: 'claude bg-pty-host', comando: 'claude bg-pty-host --bg-pty-host /tmp/x 200 50' },
    { pid: 100, ppid: 60, inicio: I, ejecutable: 'claude bg-spare', comando: 'claude bg-spare --bg-spare /tmp/y' }, gancho(100)];
  const f = oa.lanzadoPorLaHerramienta({ arbol: fondo, pid: 500, casa: '/c', plataforma: 'darwin' });
  assert.ok(f.ok, f.motivo);
  assert.strictEqual(f.herramienta.pid, 100);
  assert.ok(!oa.lanzadoPorLaHerramienta({ arbol: null, pid: 500 }).ok, 'sin árbol no anota');
});

test('OwnerApprovals_SinFoto_GanchoLanzadoPorConsolaSeNiega', () => {
  const I = 'Sun Nov  1 20:00:00 2026';
  const base = [{ pid: 1, ppid: 0, inicio: I, comando: '/sbin/launchd' }];
  const tool = { pid: 100, ppid: 1, inicio: I, comando: '/Applications/x/claude --output-format stream-json' };
  const gancho = { pid: 500, ppid: 300, inicio: I, comando: 'node /h/scripts/hooks/owner-approval-record.js' };
  // la consola de una sesión que arrancó sin foto del ambiente: la forma medida (2.1.312), copiada de `envolverSinFoto`
  // de owner-window.test.js, como la de arriba copia la forma con foto
  const consola = { pid: 300, ppid: 100, inicio: I, comando: "/bin/zsh -c -l setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && eval 'node x' < /dev/null && pwd -P >| /tmp/claude-ab12-cwd" };
  const r = oa.lanzadoPorLaHerramienta({ arbol: [...base, tool, consola, gancho], pid: 500, casa: '/c', plataforma: 'darwin' });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /consola de un agente/);
});

// --- la marca heredada: el gancho se reconoce sin leer la cadena de procesos ---------------------------------------

// las marcas que Claude Code deja: al gancho le llegan las tres; al comando de un agente, las dos primeras y no
// CLAUDE_PROJECT_DIR; fuera de la herramienta, ninguna
const MARCAS_DEL_GANCHO = { CLAUDECODE: '1', CLAUDE_PID: '4242', CLAUDE_PROJECT_DIR: '/r/proyecto' };
const SIN_LEER = () => { throw new Error('no tenía que leer los procesos'); };

test('MarcaHeredada_ElGanchoDeLaHerramienta_AnotaSinLeerProcesos @T-725', () => {
  // 🔴 rojo si: el click del dueño depende de leer la cadena de procesos (lo que en Windows tarda y se pierde)
  const h = oa.lanzadoPorLaMarca({ env: MARCAS_DEL_GANCHO, casa: '/c', leerProcesos: SIN_LEER });
  assert.strictEqual(h.ok, true, h.motivo);
  assert.deepStrictEqual(h.herramienta, { pid: 4242 }, 'el proceso de la herramienta sale de su marca, sin hora de inicio');
  assert.strictEqual(h.sinMarca, undefined);
});

test('MarcaHeredada_FaltaUnaMarca_LeeLosProcesosYDiceCual @T-725', () => {
  // 🔴 rojo si: una marca que falta (el comando de un agente, una terminal común, una versión de Claude Code que deja de
  // pasar una) se decide sin mirar los procesos: el intento de un agente se perdería, o el click legítimo se negaría
  const casos = [
    [{ CLAUDECODE: '1', CLAUDE_PID: '4242' }, 'CLAUDE_PROJECT_DIR'],
    [{ CLAUDECODE: '1', CLAUDE_PID: '4242', CLAUDE_PROJECT_DIR: '  ' }, 'CLAUDE_PROJECT_DIR'],
    [{}, 'CLAUDECODE'],
    [{ CLAUDE_PROJECT_DIR: '/r', CLAUDE_PID: '4242' }, 'CLAUDECODE'],
    [{ ...MARCAS_DEL_GANCHO, CLAUDECODE: '0' }, 'CLAUDECODE'],
    ...[undefined, '', 'x', '0', '-3', '12.5', '99999999999999999999'].map((pid) => {
      const env = { CLAUDECODE: '1', CLAUDE_PROJECT_DIR: '/r' };
      if (pid !== undefined) env.CLAUDE_PID = pid;
      return [env, 'CLAUDE_PID'];
    }),
  ];
  for (const [env, falta] of casos) {
    let leyo = 0;
    const leido = { ok: false, aMano: true, motivo: 'al gancho lo lanzó la consola de un agente', cadena: 'node → zsh → claude' };
    const h = oa.lanzadoPorLaMarca({ env, casa: '/c', leerProcesos: ({ casa }) => { leyo++; assert.strictEqual(casa, '/c'); return leido; } });
    assert.strictEqual(leyo, 1, JSON.stringify(env));
    assert.strictEqual(h.sinMarca, falta, JSON.stringify(env));
    assert.strictEqual(h.aMano, true, 'el resultado de la lectura llega entero');
    assert.strictEqual(h.cadena, leido.cadena);
  }
  const reconocida = oa.lanzadoPorLaMarca({ env: { CLAUDECODE: '1', CLAUDE_PROJECT_DIR: '/r' }, casa: '/c', leerProcesos: () => ({ ok: true, herramienta: { pid: 7, inicio: 'I' } }) });
  assert.strictEqual(reconocida.ok, true);
  assert.deepStrictEqual(reconocida.herramienta, { pid: 7, inicio: 'I' }, 'con la lectura, el proceso trae su hora de inicio');
});

test('Gancho_SinUnaMarca_LoAnotaEnElRegistroDeFallasSiReconocioALaHerramienta @T-725', (t) => {
  // 🔴 rojo si: una versión de Claude Code deja de pasar una marca y nadie se entera (el click se anota por el camino lento)
  const { quienLoLanzo } = require('../hooks/owner-approval-record.js');
  const casa = casaNueva(t);
  const log = () => { const dir = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa); try { return fs.readFileSync(path.join(dir, 'hook-errors.log'), 'utf8'); } catch (_) { return ''; } };
  assert.ok(quienLoLanzo(casa, { lanzadoPorLaMarca: () => ({ ok: true, herramienta: { pid: 9 } }) }).ok);
  assert.strictEqual(log(), '', 'con las marcas no anota nada');
  assert.ok(!quienLoLanzo(casa, { lanzadoPorLaMarca: () => ({ ok: false, aMano: true, motivo: 'm', sinMarca: 'CLAUDE_PROJECT_DIR' }) }).ok);
  assert.strictEqual(log(), '', 'lo que la lectura no reconoce lo dicen los avisos de siempre, no éste');
  assert.ok(quienLoLanzo(casa, { lanzadoPorLaMarca: () => ({ ok: true, herramienta: { pid: 9, inicio: 'I' }, sinMarca: 'CLAUDE_PID' }) }).ok);
  assert.match(log(), /no dejó CLAUDE_PID en el ambiente del gancho que anota los clicks: se reconoció leyendo los procesos/);
  // si la lectura tampoco la reconoce, el aviso del click que no se anotó dice qué marca faltó
  const { sinProcesos, sinProcesosDelMensaje } = require('../hooks/owner-approval-record.js');
  assert.match(sinProcesos({ ok: false, motivo: 'm', sinMarca: 'CLAUDE_PID' }, [{ tipo: 'click' }]), /no pasó la marca CLAUDE_PID/);
  assert.match(sinProcesos({ ok: false, noLeida: true, sinMarca: 'CLAUDECODE' }, [{ tipo: 'click' }]), /no pasó la marca CLAUDECODE/);
  assert.match(sinProcesosDelMensaje({ ok: false, motivo: 'm', sinMarca: 'CLAUDE_PID' }, [{ tipo: 'mensaje' }]), /no pasó la marca CLAUDE_PID/);
  assert.doesNotMatch(sinProcesos({ ok: false, motivo: 'm' }, [{ tipo: 'click' }]), /no pasó la marca/);
});

test('Gancho_ConLasMarcas_AnotaElClickConElProcesoDeLaMarca @T-725', (t) => {
  // 🔴 rojo si: el gancho, con un click de la persona y las marcas de la herramienta, no deja el renglón con el proceso
  // de la marca, o lee los procesos para hacerlo
  const { atender } = require('../hooks/owner-approval-record.js');
  const casa = casaNueva(t);
  const salida = [];
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-a', tool_use_id: 'toolu_1', tool_response: { answers: { [PIDE]: 'Sí, aprobar' } } };
  atender(evento, { casaDe: () => casa, env: MARCAS_DEL_GANCHO, leerProcesos: SIN_LEER, escribir: (x) => salida.push(x) });
  const rs = oa.leerSesion(casa, 'ses-a');
  assert.strictEqual(rs.length, 1, JSON.stringify(salida));
  assert.strictEqual(rs[0].tipo, 'click');
  assert.deepStrictEqual(rs[0].herramienta, { pid: 4242 });
  // la consola de un agente con el mismo evento: no anota, y lee los procesos para decir que es un intento
  const otra = casaNueva(t);
  atender(evento, { casaDe: () => otra, env: { CLAUDECODE: '1', CLAUDE_PID: '4242' }, leerProcesos: () => ({ ok: false, aMano: true, motivo: 'al gancho lo lanzó la consola de un agente' }), escribir: (x) => salida.push(x) });
  assert.deepStrictEqual(oa.leerSesion(otra, 'ses-a'), []);
  assert.match(salida.join('\n'), /lo corrió la consola de un agente/);
});

test('MismaHerramienta_SinHoraDeInicio_ComparaElNumero @T-725', () => {
  // 🔴 rojo si: el click anotado por la marca (sin hora de inicio) no le sirve al guion de la firma, que la tiene
  const ow = require('../lib/owner-window.js');
  assert.ok(ow.mismaHerramienta({ pid: 9, inicio: 'A' }, { pid: 9, inicio: 'A' }));
  assert.ok(ow.mismaHerramienta({ pid: 9 }, { pid: 9, inicio: 'A' }));
  assert.ok(ow.mismaHerramienta({ pid: 9, inicio: 'A' }, { pid: 9 }));
  assert.ok(!ow.mismaHerramienta({ pid: 9, inicio: 'A' }, { pid: 9, inicio: 'B' }), 'con las dos horas, tienen que coincidir');
  assert.ok(!ow.mismaHerramienta({ pid: 9 }, { pid: 8 }));
  assert.ok(!ow.mismaHerramienta(null, { pid: 9 }));
  assert.ok(!ow.mismaHerramienta({ pid: '9' }, { pid: '9' }), 'el número tiene que ser un entero');
});

test('Buscar_ClickAnotadoPorLaMarca_LoUsaLaMismaHerramienta @T-725', (t) => {
  // 🔴 rojo si: la firma de la propia sesión no encuentra el click anotado sin hora de inicio, o lo toma otra copia de la sesión
  const casa = casaNueva(t);
  oa.anotar(casa, { ...click(), herramienta: { pid: 4242 } });
  const busca = (herramienta) => oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE, herramienta, arbol: [{ pid: herramienta.pid, ppid: 1, inicio: 'I', comando: 'claude' }] });
  const r = busca({ pid: 4242, inicio: 'Wed Dec  9 10:27:22 2026' });
  assert.ok(r.ok, r.motivo);
  assert.ok(!busca({ pid: 4343, inicio: 'Wed Dec  9 10:27:22 2026' }).ok, 'otro proceso de la herramienta no la usa');
});

test('Buscar_AprobacionDeLaCoordinadoraAnotadaPorLaMarca_ValeConSuProcesoVivo @T-725', (t) => {
  // 🔴 rojo si: el «sí» de la pestaña de la coordinadora, anotado sin hora de inicio, no vale para la sesión que firma
  const casa = casaNueva(t);
  oa.anotar(casa, { ...mensaje('Aprobado', hace(1), 'ses-b'), herramienta: { pid: 900 } });
  procesoDeLaSesion(casa);
  const busca = (arbol) => oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, validar: SIEMPRE, arbol });
  assert.ok(busca(ARBOL_COORD).ok, 'el proceso vive, es la herramienta y Claude Code lo tiene como la coordinadora');
  assert.match(busca([]).motivo, /ya no está/, 'su proceso se cerró');
  assert.match(busca([{ ...ARBOL_COORD[0], comando: 'vim' }]).motivo, /ya no está/, 'ese número no es la herramienta');
});

// --- buscar y consumir ----------------------------------------------------------------------------------------------

test('Buscar_SinClickNiMensaje_SeNiega', (t) => {
  const casa = casaNueva(t);
  const r = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE });
  assert.ok(!r.ok);
  assert.match(r.motivo, /no hay un click en el cuadro ni un «aprobado»/);
});

test('Buscar_SinCuadroArmado_SeNiega', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, click());
  assert.match(oa.buscar({ casa, sesion: 'ses-a', ahora: AHORA, validar: SIEMPRE }).motivo, /armar el cuadro/);
});

test('Buscar_MensajeViejo_Vale', (t) => {
  // un «aprobado» no vence por tiempo: el de hace horas vale, una sola vez
  const casa = casaNueva(t);
  oa.anotar(casa, mensaje('Aprobado', hace(5 * 60)));
  assert.ok(oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE }).ok);
});

const LANZADA = 'Mon Nov  2 01:30:39 2026';
const COORD = { pid: 900, inicio: LANZADA };
const ARBOL_COORD = [{ pid: 900, ppid: 1, inicio: LANZADA, comando: 'claude' }];
/** Lo que Claude Code dice del proceso de la coordinadora: `~/.claude/sessions/<pid>.json`. */
function procesoDeLaSesion(casa, sessionId = 'ses-b', cwd = '/r/coord') {
  const dir = path.join(casa, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '900.json'), JSON.stringify({ pid: 900, sessionId, cwd }));
}

test('Buscar_DeOtraSesionQueNoEsLaCoordinadora_SeNiega_DeLaCoordinadoraVale', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, { ...mensaje('Aprobado', hace(1), 'ses-b'), herramienta: COORD });
  procesoDeLaSesion(casa);
  assert.ok(!oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE, arbol: ARBOL_COORD }).ok, 'sin coordinadora');
  assert.ok(!oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-c', ahora: AHORA, validar: SIEMPRE, arbol: ARBOL_COORD }).ok, 'ses-b no es la coordinadora');
  let pide = null;
  const r = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, arbol: ARBOL_COORD, validar: (a, ctx) => { pide = ctx; return { ok: true }; } });
  assert.ok(r.ok);
  assert.strictEqual(r.via, 'mensaje');
  assert.strictEqual(pide.cuadro, CUADRO, 'se valida contra el cuadro que armó el guion');
});

test('Buscar_AprobacionDeLaCoordinadora_LaAnotoSuProcesoVivo', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, { ...mensaje('Aprobado', hace(1), 'ses-b'), herramienta: COORD });
  const busca = (arbol) => oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, validar: SIEMPRE, arbol });
  assert.match(busca(ARBOL_COORD).motivo, /no sé de qué sesión es/, 'sin lo que Claude Code dice de ese proceso, no vale');
  assert.match(busca([]).motivo, /ya no está/, 'su proceso se cerró');
  assert.match(busca([{ ...ARBOL_COORD[0], inicio: 'Tue Nov  3 00:00:00 2026' }]).motivo, /ya no está/, 'el número del proceso pasó a otro');
  assert.match(busca([{ ...ARBOL_COORD[0], comando: 'vim' }]).motivo, /ya no está/, 'ese número no es la herramienta');
  assert.match(busca(null).motivo, /no pude leer los procesos/);
  // lo que Claude Code dice de ese proceso
  procesoDeLaSesion(casa, 'ses-z', '/r');
  assert.match(busca(ARBOL_COORD).motivo, /no es de la sesión ses-b/);
  procesoDeLaSesion(casa);
  let pide = null;
  assert.ok(oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, arbol: ARBOL_COORD, validar: (a, ctx) => { pide = ctx; return { ok: true }; } }).ok);
  assert.strictEqual(pide.cwdAprobacion, '/r/coord', 'los ganchos se miran también en la carpeta de la pestaña que contestó');
  // otro proceso vivo con la misma sesión (un agente que la abrió con `--resume`, desprendido de su consola): no se sabe cuál la anotó
  const dir = path.join(casa, '.claude', 'sessions');
  fs.writeFileSync(path.join(dir, '901.json'), JSON.stringify({ pid: 901, sessionId: 'ses-b', cwd: '/r/coord' }));
  const conOtro = [...ARBOL_COORD, { pid: 901, ppid: 1, inicio: LANZADA, comando: 'claude' }];
  assert.match(busca(conOtro).motivo, /más de un proceso/);
  assert.ok(busca(ARBOL_COORD).ok, 'el archivo de un proceso que ya no vive no cuenta');
  fs.writeFileSync(path.join(dir, '901.json'), JSON.stringify({ pid: 901, sessionId: 'ses-z', cwd: '/r' }));
  assert.ok(busca(conOtro).ok, 'un proceso vivo de otra sesión no cuenta');
  // sin registro de quién la anotó, no vale
  const casa2 = casaNueva(t);
  oa.anotar(casa2, mensaje('Aprobado', hace(1), 'ses-b'));
  assert.match(oa.buscar({ casa: casa2, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, validar: SIEMPRE, arbol: ARBOL_COORD }).motivo, /qué proceso/);
});

test('Consumir_UnaAprobacionSirveParaUnaSolaFirma', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, click());
  const r = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE });
  assert.ok(r.ok);
  assert.ok(oa.consumir(casa, r.aprobacion, { ahora: AHORA, firma: FIRMA, sesion: 'ses-a' }).ok);
  assert.ok(!oa.consumir(casa, r.aprobacion, { ahora: AHORA }).ok, 'la segunda vez no');
  assert.ok(!oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE }).ok, 'ya no queda ninguna');
});

// --- la transcripción -----------------------------------------------------------------------------------------------

test('Transcripcion_MensajeTipeadoALaHoraYTrasLaPregunta_Vale', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), tipeado('Aprobado')]);
  assert.ok(oa.validarEnClaude(mensaje(), CTX(casa)).ok);
});

// Las formas medidas en transcripciones reales: la extensión del editor anota `claude-vscode · sdk · human`.
const desdeElEditor = (texto, ts) => ({ ...tipeado(texto, ts), promptSource: 'sdk', entrypoint: 'claude-vscode' });

test('Transcripcion_MensajeEscritoEnLaExtensionDelEditor_Vale', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), desdeElEditor('Aprobado')]);
  assert.deepStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)), { ok: true });
});

test('Transcripcion_DeLaExtension_LoQueNoEsDeLaPersona_NoVale', (t) => {
  const casa = casaNueva(t);
  // otra sesión, por la extensión
  transcripcion(casa, 'ses-a', [agente(PIDE), { ...deOtraSesion('Aprobado'), promptSource: 'system', entrypoint: 'claude-vscode' }]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/);
  // sin origen: no se puede decir que la escribió una persona
  const { origin, ...sinOrigen } = desdeElEditor('Aprobado');
  assert.ok(origin);
  transcripcion(casa, 'ses-a', [agente(PIDE), sinOrigen]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/);
  // un programa con origen de persona, y una herramienta o una forma que no se midieron
  for (const r of [{ promptSource: 'sdk', entrypoint: 'sdk-cli' }, { promptSource: 'system', entrypoint: 'claude-vscode' }, { promptSource: 'sdk', entrypoint: 'otra-cosa' }, { promptSource: 'sdk', entrypoint: 'cli' }]) {
    transcripcion(casa, 'ses-a', [agente(PIDE), { ...tipeado('Aprobado'), ...r }]);
    assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo tipeó una persona/, JSON.stringify(r));
  }
});

// 🔴 Falla con: bajo claude -p el «aprobado» no vale y el motivo no dice dónde se aprueba.
test('OwnerApprovals_ClaudeP_ReasonSaysWhereToApprove (T14) @story-8.237 @ac-14', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), { ...tipeado('Aprobado'), promptSource: 'sdk', entrypoint: 'sdk-cli' }]);
  const r = oa.validarEnClaude(mensaje(), CTX(casa));
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /no lo tipeó una persona/);
  assert.match(r.motivo, /bajo claude -p un mensaje escrito no vale como aprobación: aprobá en una sesión con ventana \(la terminal o la extensión\) o con el cuadro de la coordinadora/);
});

// 🔴 Falla con: el motivo de claude -p puesto también a una entrada que no es claude -p.
test('OwnerApprovals_UnknownEntry_KeepsTodaysReason (T15) @story-8.237 @ac-14', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), { ...tipeado('Aprobado'), promptSource: 'sdk', entrypoint: 'otra-cosa' }]);
  const r = oa.validarEnClaude(mensaje(), CTX(casa));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.motivo, 'el mensaje no lo tipeó una persona: llegó por otra-cosa · sdk');
});

// 🔴 Falla con: lo que hoy vale deja de valer, o una entrada nueva en la lista de lo que vale.
test('OwnerApprovals_TypedEntries_StillValid (T16) @story-8.237 @ac-15', (t) => {
  for (const r of [tipeado('Aprobado'), desdeElEditor('Aprobado')]) {
    const casa = casaNueva(t);
    transcripcion(casa, 'ses-a', [agente(PIDE), r]);
    assert.deepStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)), { ok: true }, r.entrypoint);
  }
  const fuente = fs.readFileSync(path.join(__dirname, '..', 'lib', 'owner-approvals.js'), 'utf8');
  // `queued` (lo escrito mientras el agente trabaja, también por el control remoto) se sumó en la 8.319: ver su T19
  assert.match(fuente, /^const TIPEADO = \{ cli: \['typed', 'queued'\], 'claude-vscode': \['sdk'\], 'claude-desktop': \['sdk'\] \};$/m);
});

// La app de escritorio anota `claude-desktop · sdk · human`, con el turno humano escrito (medido en 2.1.353).
const desdeLaAppDeEscritorio = (texto, ts) => ({ ...tipeado(texto, ts), promptSource: 'sdk', entrypoint: 'claude-desktop', turnOrigin: 'human' });

test('Transcripcion_MensajeEscritoEnLaAppDeEscritorio_Vale @t-2065', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), desdeLaAppDeEscritorio('Aprobado')]);
  assert.deepStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)), { ok: true });
});

// El primer mensaje después de pasar una sesión a la app trae dos bloques: el aviso que agrega la app y el de la persona
// (medido en 2.1.354). No cuenta como de la persona: la guía pide escribir primero cualquier cosa.
test('Transcripcion_PrimerMensajeTrasPasarALaApp_NoCuenta @t-2065', (t) => {
  const aviso = '<system-reminder>\nThis conversation is now continuing in the Claude desktop app.\n</system-reminder>';
  const pasada = { ...desdeLaAppDeEscritorio('Aprobado'), message: { role: 'user', content: [{ type: 'text', text: aviso }, { type: 'text', text: 'Aprobado' }] } };
  assert.strictEqual(oa.dichoPorLaPersona(pasada), null);
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), pasada]);
  assert.notStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)).ok, true);
  // el mensaje siguiente, ya sin el aviso, cuenta
  const despues = casaNueva(t);
  transcripcion(despues, 'ses-a', [agente(PIDE), pasada, agente(PIDE), desdeLaAppDeEscritorio('Aprobado')]);
  assert.deepStrictEqual(oa.validarEnClaude(mensaje(), CTX(despues)), { ok: true });
});

test('Transcripcion_DeLaAppDeEscritorio_SoloConElTurnoDeLaPersona @t-2065', (t) => {
  const { turnOrigin, ...sinTurno } = desdeLaAppDeEscritorio('Aprobado');
  assert.strictEqual(turnOrigin, 'human');
  const casos = {
    'sin la marca del turno': sinTurno,
    'turno programado': { ...sinTurno, turnOrigin: 'scheduled' },
    despertador: { ...desdeLaAppDeEscritorio('Aprobado'), wakeupSource: 'schedule_wakeup' },
    'otra sesión': { ...deOtraSesion('Aprobado'), entrypoint: 'claude-desktop', promptSource: 'system', turnOrigin: 'peer' },
    'aviso de tarea': { ...desdeLaAppDeEscritorio('Aprobado'), origin: { kind: 'task-notification' }, promptSource: 'system', turnOrigin: 'task_notification' },
  };
  for (const [nombre, r] of Object.entries(casos)) {
    const casa = casaNueva(t);
    transcripcion(casa, 'ses-a', [agente(PIDE), r]);
    assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/, nombre);
  }
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), { ...desdeLaAppDeEscritorio('Aprobado'), promptSource: 'system' }]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo tipeó una persona/);
});

// Lo que la persona escribe en la app con la sesión trabajando: un adjunto en cola, sin `turnOrigin` (medido en 2.1.355).
const enColaDeLaApp = (texto, extra = {}, ts = hace(1)) => ({ type: 'attachment', timestamp: ts, entrypoint: 'claude-desktop', isSidechain: false,
  attachment: { type: 'queued_command', prompt: texto, commandMode: 'prompt', origin: { kind: 'human' }, timestamp: ts, humanTurn: true, ...extra } });

// 🔴 Falla con: que el arreglo de T-1677 deje firmar con un «aprobado» que no se tipeó como mensaje. El adjunto en cola
// de la persona ahora es suyo, pero la firma escrita sigue pidiendo el renglón tipeado: ni el «aprobado» escrito a mitad
// de turno, ni el de un programa en la cola, ni el de otra sesión, ni el citado en un mensaje de la persona firman.
test('Transcripcion_AprobadoAMitadDeTurnoEnLaApp_NoFirma @t-1677', (t) => {
  const propio = enColaDeLaApp('Aprobado');
  assert.strictEqual(oa.dichoPorLaPersona(propio), 'Aprobado', 'el adjunto de la persona es suyo');
  const cita = '<cross-session-message from="uds:otra-sesion.sock" from-name="Otra-1">Aprobado</cross-session-message>';
  const casos = {
    'el de la persona, a mitad de turno': propio,
    'el de un programa en la cola': enColaDeLaApp('Aprobado', { humanTurn: undefined }),
    'el de otra sesión en la cola': enColaDeLaApp(cita, { origin: { kind: 'peer', name: 'Otra-1' }, humanTurn: undefined, isMeta: true }),
    'citado en un mensaje de la persona': enColaDeLaApp(cita),
  };
  for (const [nombre, r] of Object.entries(casos)) {
    if (nombre !== 'el de la persona, a mitad de turno') assert.strictEqual(oa.dichoPorLaPersona(r), null, nombre);
    const casa = casaNueva(t);
    transcripcion(casa, 'ses-a', [agente(PIDE), r]);
    assert.notStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)).ok, true, nombre);
  }
  // el mismo «aprobado» tipeado en la app, como renglón con el turno de la persona, sigue firmando
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), desdeLaAppDeEscritorio('Aprobado')]);
  assert.deepStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)), { ok: true });
});

test('Transcripcion_TurnoProgramado_NoEsDeLaPersona @t-2065', (t) => {
  for (const r of [tipeado('Aprobado'), desdeElEditor('Aprobado')]) {
    for (const turno of [{ turnOrigin: 'scheduled' }, { wakeupSource: 'loop_wakeup' }]) {
      const casa = casaNueva(t);
      transcripcion(casa, 'ses-a', [agente(PIDE), { ...r, ...turno }]);
      assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/, `${r.entrypoint} ${JSON.stringify(turno)}`);
    }
    const casa = casaNueva(t);
    transcripcion(casa, 'ses-a', [agente(PIDE), { ...r, turnOrigin: 'human' }]);
    assert.deepStrictEqual(oa.validarEnClaude(mensaje(), CTX(casa)), { ok: true }, `${r.entrypoint} con el turno humano`);
  }
});

test('DichoPorLaPersona_AppDeEscritorio_SoloConElTurnoDeLaPersona @t-2065', () => {
  assert.strictEqual(oa.dichoPorLaPersona(desdeLaAppDeEscritorio('me voy')), 'me voy');
  const { turnOrigin, ...sinTurno } = desdeLaAppDeEscritorio('me voy');
  assert.strictEqual(turnOrigin, 'human');
  assert.strictEqual(oa.dichoPorLaPersona(sinTurno), null, 'sin la marca del turno');
  assert.strictEqual(oa.dichoPorLaPersona({ ...sinTurno, turnOrigin: 'scheduled' }), null, 'turno programado');
  assert.strictEqual(oa.dichoPorLaPersona({ ...desdeLaAppDeEscritorio('me voy'), promptSource: 'system' }), null, 'no tipeado');
  // en la consola y en el editor, un renglón sin la marca del turno sigue contando
  assert.strictEqual(oa.dichoPorLaPersona(tipeado('me voy')), 'me voy');
  assert.strictEqual(oa.dichoPorLaPersona(desdeElEditor('me voy')), 'me voy');
});

// La pregunta entera, no sólo el sello: con el sello pegado a otra pregunta, la persona aprobaría una cosa y firmaría otra.
test('Sello_EnOtraPregunta_ElAprobadoNoVale', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(`¿Aprobás el formato del resumen? (${CUADRO.sello})`), tipeado('Aprobado')]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no trae la pregunta entera/);
});

test('Click_SinConstanciaDeQuienContesto_NoVale', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1', { decision: null })]);
  assert.match(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }).motivo, /no dice quién contestó/);
});

test('Click_SinElDatoConVersionVieja_DiceQueActualizarYSigueSinValer', (t) => {
  const casa = casaNueva(t);
  const motivoCon = (extra) => {
    transcripcion(casa, 'ses-a', [cuadro('toolu_1'), { ...respuesta('toolu_1', { decision: null }), ...extra }]);
    const v = oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones });
    assert.strictEqual(v.ok, false);
    return v.motivo;
  };
  const vscode = motivoCon({ entrypoint: 'claude-vscode', version: '2.1.289' });
  assert.match(vscode, /no dice quién contestó/);
  assert.match(vscode, /extensión de VS Code está en 2\.1\.289/);
  assert.match(vscode, /recargá la ventana/);
  const terminal = motivoCon({ entrypoint: 'cli', version: '2.1.292' });
  assert.match(terminal, /consola de Claude está en 2\.1\.292/);
  assert.match(terminal, /claude update/);
  assert.doesNotMatch(terminal, /extensión/);
  assert.match(motivoCon({ entrypoint: 'otra-forma', version: '2.1.292' }), /Claude Code está en 2\.1\.292/);
  // con una versión que ya escribe el dato, o sin versión, actualizar no es la salida: no se aconseja
  assert.strictEqual(motivoCon({ entrypoint: 'claude-vscode', version: '2.1.312' }), 'la transcripción no dice quién contestó el cuadro');
  assert.strictEqual(motivoCon({}), 'la transcripción no dice quién contestó el cuadro');
});

test('Click_OpcionesQueNoSonLasDelGuion_NoVale', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1', { opciones: ['Sí, aprobar', 'Aprobado'] })]);
  assert.match(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }).motivo, /opciones/);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }), { ok: true });
});

// Claude Code 2.1.312 escribe, antes de la respuesta del cuadro, un renglón del pedido al modelo (sin hora) que repite el
// tool_result: la respuesta es la del renglón de la persona, con su hora, no esa copia
const copiaDelPedido = (id) => ({ type: 'api-request-blob', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
test('Click_CopiaSinHoraAntesDeLaRespuesta_ValeLaRespuesta', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), copiaDelPedido('toolu_1'), respuesta('toolu_1')]);
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }), { ok: true });
  // sin la respuesta de la persona, la copia sola no firma
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), copiaDelPedido('toolu_1')]);
  assert.match(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }).motivo, /la respuesta del cuadro no está/);
  // una respuesta afirmativa pero sin hora tampoco: lo que cuenta es el renglón de la persona
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), { ...respuesta('toolu_1'), timestamp: undefined }]);
  assert.match(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }).motivo, /la respuesta del cuadro no está/);
  // una copia con hora (de otra hora) que no es de la persona, antes de la respuesta real: se saltea, no se toma
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), { ...respuesta('toolu_1', { ts: hace(3600) }), type: 'api-request-blob' }, respuesta('toolu_1')]);
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }), { ok: true });
  // el corte de la lectura (desde el final) no se detiene en la copia: con el cuadro repetido al final, sigue hasta la
  // respuesta de la persona
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1'), cuadro('toolu_1'), copiaDelPedido('toolu_1')]);
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: PIDE, opciones: CUADRO.opciones }), { ok: true });
});

// La exención de comparación con main (Producto A, 20/11): la sesión mostró el cuadro con la pregunta y las etiquetas del
// guion, pero con descripciones propias en cada opción. Sólo un cuadro de sólo click fija sus descripciones; éste no.
test('T2 CompareWaiver_OwnDescriptions_ClickStillCounts — ni las descripciones propias ni dos preguntas en un cuadro invalidan el click', (t) => {
  const casa = casaNueva(t);
  const c = require('../lib/owner-window.js').cuadroPara({ firma: 'compare-waiver', palabras: ['marker.js', 'compare-waiver', '--story', '/r/stories/story-9.99.md',
    '--command', 'ProdForms/build-form.js', '--reason', 'usa la red'], destino: 'ses-a', casa, sesion: 'ses-a' });
  assert.ok(!c.error, c.error);
  assert.strictEqual(c.descripciones, undefined, 'la exención no es de sólo click: no fija descripciones');
  const conDescripciones = (preguntas) => ({ ...respuesta('toolu_1', { pregunta: c.pregunta, opciones: c.opciones }),
    toolUseResult: { questions: preguntas, answers: { [c.pregunta]: 'Sí, aprobar' } } });
  const mostrada = { question: c.pregunta, options: [{ label: c.opciones[0], description: 'Exime build-form.js de la comparación con main.' },
    { label: c.opciones[1], description: 'No se exime; el commit queda frenado.' }] };
  const unClick = { ...click(), pregunta: c.pregunta };
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', c.pregunta), conDescripciones([mostrada])]);
  const ctx = { pregunta: c.pregunta, opciones: c.opciones, descripciones: c.descripciones, sello: c.sello, casa };
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), unClick, ctx), { ok: true });
  // las dos exenciones en un mismo cuadro: la respuesta va atada a su pregunta, así que el «Sí» a ésta cuenta
  const otra = { ...mostrada, question: c.pregunta.replace('build-form.js', 'jest.config.cjs') };
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', c.pregunta), conDescripciones([mostrada, otra])]);
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), unClick, ctx), { ok: true });
});

// La negativa por pregunta distinta deja dónde difería: sin eso, el click se pierde y nadie sabe por qué
const OTRA_EN_57 = (p) => `${p.slice(0, 57)}${p[57] === 'X' ? 'Y' : 'X'}${p.slice(58)}`;
const registroDeErrores = (casa) => path.join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa), 'hook-errors.log');

test('T6 OwnerApprovals_QuestionMismatch_LogsWhereItDiffers @story-8.276 @ac-8', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  const delGuion = OTRA_EN_57(PIDE);
  const r = oa.validarEnClaude(click(), CTX(casa, { cuadro: { ...CUADRO, pregunta: delGuion } }));
  // la misma firma con otro texto (8.275): el motivo dice que la pregunta cambió con el mismo código
  assert.deepStrictEqual(r, { ok: false, motivo: oa.PREGUNTA_CAMBIADA });
  const log = fs.readFileSync(registroDeErrores(casa), 'utf8').trim().split('\n');
  assert.strictEqual(log.length, 1);
  const renglon = log[0];
  assert.ok(renglon.includes(CUADRO.sello), 'con el sello: la firma y la sesión');
  assert.match(renglon, /ses-a/);
  assert.match(renglon, new RegExp(`largos ${delGuion.length}/${PIDE.length}`));
  assert.match(renglon, /primer carácter distinto: 57/);
  const huella = (s) => require('crypto').createHash('sha256').update(s).digest('hex').slice(0, 12);
  assert.ok(renglon.includes(huella(delGuion)) && renglon.includes(huella(PIDE)), 'las dos huellas');
  assert.ok(renglon.includes(JSON.stringify(delGuion.slice(57, 97))) && renglon.includes(JSON.stringify(PIDE.slice(57, 97))), 'los dos recortes desde ahí');
});

test('T7 OwnerApprovals_QuestionMismatch_LogUnwritable_SameDenial @story-8.276 @ac-9', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  // el registro no se puede escribir: en su lugar hay una carpeta
  fs.mkdirSync(registroDeErrores(casa), { recursive: true });
  const r = oa.validarEnClaude(click(), CTX(casa, { cuadro: { ...CUADRO, pregunta: OTRA_EN_57(PIDE) } }));
  // la misma firma con otro texto (8.275): el motivo dice que la pregunta cambió con el mismo código
  assert.deepStrictEqual(r, { ok: false, motivo: oa.PREGUNTA_CAMBIADA });
  // sin casa tampoco escribe, y niega igual
  const sin = oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), click(), { pregunta: OTRA_EN_57(PIDE), opciones: CUADRO.opciones });
  assert.strictEqual(sin.motivo, r.motivo);
});

// Una firma que se chequea mira todos los clicks recientes de la pestaña. El renglón se escribía por cada uno que no
// coincidía, también por los de otra firma o sin sello, y la pista llevaba al click equivocado
test('T8 OwnerApprovals_QuestionMismatch_LogsOnlyForThisSignatureAndSession', (t) => {
  const casa = casaNueva(t);
  const probar = (pregunta, id) => {
    transcripcion(casa, 'ses-a', [cuadro(id, pregunta), respuesta(id, { pregunta })]);
    return oa.validarEnClaude({ ...click(id), pregunta }, CTX(casa));
  };
  const deOtraFirma = armar('control-change').pregunta;
  const deOtraSesion = armar(FIRMA, 'ses-b').pregunta;
  const sinSello = '¿Abrir el arreglo rápido de la sesión?';
  for (const [pregunta, id] of [[deOtraFirma, 'toolu_2'], [deOtraSesion, 'toolu_3'], [sinSello, 'toolu_4']]) {
    assert.strictEqual(probar(pregunta, id).ok, false, 'un click a otra pregunta no vale');
  }
  assert.ok(!fs.existsSync(registroDeErrores(casa)), 'ni otra firma, ni otra sesión, ni un click sin sello dejan el renglón');
  // la misma firma y sesión con otro código sí lo deja: es el click a esta firma con otra fuente
  assert.strictEqual(probar(armar(FIRMA, 'ses-a', 'ffff0000').pregunta, 'toolu_5').ok, false);
  const renglones = () => fs.readFileSync(registroDeErrores(casa), 'utf8').trim().split('\n').filter((l) => l.includes('owner-approvals: la pregunta del cuadro'));
  const log = renglones();
  assert.strictEqual(log.length, 1, 'un renglón, el del click a esta firma');
  assert.ok(log[0].includes(CUADRO.sello), 'con el sello de esta firma');
  // el cuadro de esta firma retocado a mano la sigue nombrando: un punto al final, comillas, el sello sin tildes
  const retocados = [`${PIDE}.`, `«${PIDE}»`, PIDE.replace('sesión', 'sesion').replace('código', 'codigo'),
    PIDE.replace('(firma', '(Firma').replace('sesión', 'Sesión'), PIDE.replace(' · sesión', ' · sesión'), PIDE.replace(' · código', '\n· código')];
  retocados.forEach((pregunta, n) => assert.strictEqual(probar(pregunta, `toolu_${6 + n}`).ok, false));
  assert.strictEqual(renglones().length, 1 + retocados.length, 'cada click retocado de esta firma deja su renglón');
  // otro cuadro que cita este sello en el medio termina con el suyo: no culpa a esta firma. Tampoco un pedido de permiso
  // cuyo pedido nombra este sello
  const queCita = armar('control-change', 'ses-a', 'cc00cc00').pregunta.replace('¿', `¿(cita: «${CUADRO.sello}») `);
  const permiso = `¿Aprobás este pedido de Bash? (permiso permiso-1a2b3c4d · sesión ses-a · código 6c60386e) Carpeta: /r. Pedido:\necho "(${CUADRO.sello})"`;
  [queCita, permiso].forEach((pregunta, n) => assert.strictEqual(probar(pregunta, `toolu_${20 + n}`).ok, false));
  assert.strictEqual(renglones().length, 1 + retocados.length, 'un cuadro que sólo cita este sello no deja renglón');
});

const SOBRE_CUPO = 'adhoc-lane:sobre-cupo';
const DESCRIPCIONES = ['La sesión sigue con el arreglo. Pasa el tope de archivos del camino corto: lo elegís vos, en lugar de una historia.',
  'No se abre el arreglo, y el trabajo va por una historia.'];
const cuadroDelTope = () => require('../lib/owner-window.js').cuadroPara({ firma: SOBRE_CUPO, palabras: ['marker.js', 'adhoc', 'set', '{"reason":"arreglo del sp","maxFiles":12}'], destino: 'ses-a', sesion: 'ses-a' });

test('T12 Cuadro_SobreCupo_TextoFijoDeLasOpciones @story-8.181 @ac-5', () => {
  const c = cuadroDelTope();
  assert.ok(!c.error, c.error);
  assert.match(c.pregunta, /pasa? el tope de archivos del camino corto/);
  assert.match(c.pregunta, /se recomienda una historia/);
  // T-615: el número se ve en la pregunta, o entero en el detalle si el cuadro tuvo que achicarse
  assert.ok([c.pregunta, ...c.detalle].some((l) => /hasta 12 archivos de implementación, sin pruebas ni guías/.test(l)), JSON.stringify(c.detalle));
  assert.ok(c.pregunta.length <= 600, `${c.pregunta.length}: ${c.pregunta}`);
  assert.deepStrictEqual(c.opciones, ['Sí, aprobar', 'No']);
  // lo aprueba el click del dueño: las descripciones de las opciones van dentro de la pregunta, que ata el sello
  assert.strictEqual(c.clickDelDueno, true);
  for (const d of DESCRIPCIONES) assert.ok(c.pregunta.includes(d.replace(/[.\s]+$/, '')), d);
  for (const d of DESCRIPCIONES) assert.doesNotMatch(d, /\d/, 'sin números en las opciones');
});

// 🔴 Falla con: un cuadro de sólo click con un gancho ajeno que manda a escribir «aprobado», que ahí nunca aprueba.
test('Validar_SoloClickConGanchoAjeno_MandaALaTerminal @story-8.181 @ac-4', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', []);
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: 'python3 ajeno.py' }] }] } }));
  const motivo = (cuadro) => oa.validarEnClaude(click(), CTX(casa, { cwd: casa, cuadro })).motivo;
  const delTope = motivo(cuadroDelTope());
  assert.match(delTope, /un gancho que no es del arnés/);
  assert.match(delTope, /--terminal|terminal/);
  assert.doesNotMatch(delTope, /«aprobado»/);
  assert.match(motivo(CTX(casa).cuadro), /escribí «aprobado»/, 'la firma común sigue con su salida');
});

// El mismo click de la coordinadora vale para una firma común: lo que lo niega es que el cuadro sea de sólo click.
test('T46 Buscar_SoloClick_NoMiraLaCoordinadoraNiElMensaje @story-8.181 @ac-4', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, { ...click(), sesion: 'ses-b', herramienta: COORD });
  procesoDeLaSesion(casa);
  const busca = (cuadroDeLaFirma) => oa.buscar({ casa, sesion: 'ses-a', cuadro: cuadroDeLaFirma, coordinadora: 'ses-b', ahora: AHORA, validar: SIEMPRE, arbol: ARBOL_COORD });
  assert.ok(busca(CUADRO).ok, 'para una firma común, vale');
  const soloClick = { ...CUADRO, soloClick: true, descripciones: DESCRIPCIONES };
  assert.match(busca(soloClick).motivo, /no hay un click/);
  const propia = casaNueva(t);
  oa.anotar(propia, mensaje('Aprobado'));
  assert.ok(!oa.buscar({ casa: propia, sesion: 'ses-a', cuadro: soloClick, ahora: AHORA, validar: SIEMPRE }).ok, 'un «aprobado» escrito no vale');
  oa.anotar(propia, click());
  assert.strictEqual(oa.buscar({ casa: propia, sesion: 'ses-a', cuadro: soloClick, ahora: AHORA, validar: SIEMPRE }).via, 'click');
});

// 🔴 Falla con: el freno de los datos destrabado por un «aprobado» escrito, o con el click de una coordinadora que ya no
// está vigente; o sin poder destrabarlo con el click del dueño en la pestaña de la coordinadora.
test('T27 Buscar_ClickDelDueno_ValeEnLaCoordinadoraVigente_NoElMensaje @story-8.196 @ac-13', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, { ...click(), sesion: 'ses-b', herramienta: COORD });
  procesoDeLaSesion(casa);
  const delDueno = { ...CUADRO, clickDelDueno: true };
  const busca = (coordinadora, arbol = ARBOL_COORD) => oa.buscar({ casa, sesion: 'ses-a', cuadro: delDueno, coordinadora, ahora: AHORA, validar: SIEMPRE, arbol });
  assert.strictEqual(busca('ses-b').via, 'click', 'el click en la coordinadora confirmada y viva vale');
  assert.ok(!busca(null).ok, 'una coordinadora sin confirmar (vencida) no cuenta');
  assert.ok(!busca('ses-b', []).ok, 'una coordinadora sin su proceso vivo no cuenta');
  const propia = casaNueva(t);
  oa.anotar(propia, mensaje('Aprobado'));
  const r = oa.buscar({ casa: propia, sesion: 'ses-a', cuadro: delDueno, ahora: AHORA, validar: SIEMPRE });
  assert.ok(!r.ok, 'un «aprobado» escrito no vale');
  assert.match(r.motivo, /click del dueño/);
  // y la pregunta dice qué hace cada opción: la coordinadora la muestra tal cual
  const c = oa.cuadroDe({ firma: 'adhoc-lane:datos', destino: 'ses-a', que: 'dejar pasar', siSaleMal: 'x', huella: 'h1', clickDelDueno: true, descripciones: ['Dejar pasar: sigue', 'No pasa: historia'] });
  assert.match(c.pregunta, /«Sí, aprobar»: Dejar pasar: sigue\. «No»: No pasa: historia\. Sólo vale tu click\./);
  assert.strictEqual(c.clickDelDueno, true);
  assert.strictEqual(c.descripciones, undefined, 'las descripciones van en la pregunta, no aparte');
  // dejar pasar un guardado ajeno (8.236): el mismo cuadro de sólo el click de una persona, con sus dos opciones
  const s = require(path.join(__dirname, '..', 'lib', 'signatures.js')).SIGNATURES.find((x) => x.id === 'adhoc-lane:guardado-ajeno');
  const g = oa.cuadroDe({ firma: s.id, destino: 'ses-a', que: s.approves, siSaleMal: s.ifWrong, huella: 'h2', clickDelDueno: s.clickDelDueno, descripciones: s.descripciones });
  assert.match(g.pregunta, /«Sí, aprobar»: Pasa una vez este guardado, sin esperar.*«No»: No pasa: la sesión espera los revisores.*Sólo vale tu click\./);
  assert.strictEqual(g.clickDelDueno, true);
  // T-615, todo cuadro entra en el tope: el guardado ajeno se resume como los demás; el destino del push, los hooks y la
  // configuración que corre van enteros al detalle (y la fuente los escribe a un archivo)
  // stable-data: «git commit» es el texto de un renglón del cuadro; la prueba no corre git ni crea commits
  const seis = ['Comando: git commit -m x && git push origin main', 'En: /x/ajeno · rama feat', 'Commit de 1 archivo(s): src/a.js',
    'Push a origin (git@host.example:acme/ajeno.git), rama main', 'Hooks que corren al guardar: pre-commit, pre-push',
    'Configuración de la máquina que corre programas: core.sshcommand=ssh (global)'];
  const todo = oa.cuadroDe({ firma: s.id, destino: 'ses-a', que: s.approves, queHace: seis, todoQueHace: true, siSaleMal: s.ifWrong, huella: 'h3', clickDelDueno: true, descripciones: s.descripciones });
  for (const l of seis) assert.ok(todo.detalle.includes(`Qué hace: ${l}`), l);
  assert.match(todo.pregunta, /y \d más en el detalle/);
  assert.ok(todo.pregunta.length <= 600, `${todo.pregunta.length}: ${todo.pregunta}`);
  // las demás firmas siguen con su recorte a la vista (8.275: dos renglones, y lo demás en el detalle)
  const recortado = oa.cuadroDe({ firma: s.id, destino: 'ses-a', que: s.approves, queHace: seis, siSaleMal: s.ifWrong, huella: 'h3' });
  assert.match(recortado.pregunta, /y 4 más en el detalle/);
});

test('T13 Cuadro_SobreCupo_OtraDescripcion_NoVale @story-8.181 @ac-5', (t) => {
  // las descripciones van dentro de la pregunta: otra descripción es otra pregunta, y el click sobre ella no vale
  const casa = casaNueva(t);
  const c = cuadroDelTope();
  const otra = c.pregunta.replace('lo elegís vos', 'lo elige el agente');
  assert.notStrictEqual(otra, c.pregunta);
  const elClick = { ...click(), pregunta: c.pregunta };
  const ver = () => oa.clickEnLaTranscripcion(oa.transcripcionDe(casa, 'ses-a'), elClick, { pregunta: c.pregunta, opciones: c.opciones });
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', otra), respuesta('toolu_1', { pregunta: otra })]);
  assert.notDeepStrictEqual(ver(), { ok: true });
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', c.pregunta), respuesta('toolu_1', { pregunta: c.pregunta })]);
  assert.deepStrictEqual(ver(), { ok: true });
});

// El detalle de la pregunta copia el motivo del comando, que escribió el agente: lo que dice ahí no es la sesión que firma.
test('Sello_MotivoQueNombraOtraSesion_ElAprobadoVale', (t) => {
  const casa = casaNueva(t);
  const c = oa.cuadroDe({ firma: FIRMA, destino: 'ses-a', que: 'guardar', cita: 'sigue el carril de la sesion e573b06f', siSaleMal: 'se revierte', huella: 'ab12cd34' });
  transcripcion(casa, 'ses-a', [agente(c.pregunta), tipeado('Aprobado')]);
  assert.deepStrictEqual(oa.validarEnClaude(mensaje(), { ...CTX(casa), cuadro: c }), { ok: true });
  // fuera de la pregunta armada, nombrar otra sesión sigue invalidando
  transcripcion(casa, 'ses-a', [agente(`${c.pregunta} Es para la sesión ses-b.`), tipeado('Aprobado')]);
  assert.match(oa.validarEnClaude(mensaje(), { ...CTX(casa), cuadro: c }).motivo, /nombra otra sesión/);
});

test('Transcripcion_MensajeQueNoEsDeLaPersonaDeOtraHoraOParaOtraFirma_NoVale', (t) => {
  const casa = casaNueva(t);
  // otra sesión lo mandó
  transcripcion(casa, 'ses-a', [agente(PIDE), deOtraSesion('Aprobado')]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/);
  // un programa (`claude -p`, un SDK)
  transcripcion(casa, 'ses-a', [agente(PIDE), { ...tipeado('Aprobado'), entrypoint: 'sdk-cli' }]);
  assert.ok(!oa.validarEnClaude(mensaje(), CTX(casa)).ok);
  // la persona lo escribió ayer: un registro de hoy no se apoya en ese renglón
  transcripcion(casa, 'ses-a', [agente(PIDE, hace(60 * 24 + 1)), tipeado('Aprobado', hace(60 * 24))]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /a esa hora/);
  // lo último que dijo el agente era otra cosa
  transcripcion(casa, 'ses-a', [agente('¿Apruebo el formato del resumen?'), tipeado('Aprobado')]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no trae/);
  // la ruta sale de la sesión, no del registro: una transcripción armada en otro lado no se lee
  const falsa = path.join(casa, 'falsa.jsonl');
  fs.writeFileSync(falsa, [agente(PIDE), tipeado('Aprobado')].map((r) => JSON.stringify(r)).join('\n'));
  assert.match(oa.validarEnClaude({ ...mensaje('Aprobado', hace(1), 'ses-x'), transcript: falsa }, CTX(casa)).motivo, /no encontré la transcripción/);
});

// La sesión de una casa de prueba (HOME o USERPROFILE cambiados) guarda su conversación en esa casa, y el click se
// comprueba sólo en la de la cuenta: la negativa lo dice, y la transcripción de la otra casa no se lee nunca
test('Transcripcion_EnOtraCasa_LaNegativaDiceLaCausaPrimeroYNoVale', (t) => {
  const cuenta = casaNueva(t);
  const prueba = casaNueva(t);
  transcripcion(prueba, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  const r = oa.validarEnClaude(click(), CTX(cuenta, { casaDelAmbiente: prueba, env: {} }));
  assert.strictEqual(r.ok, false, 'el click de una conversación en otra casa no vale');
  assert.strictEqual(r.noLeida, true, 'sigue siendo una lectura que no se pudo hacer');
  // la causa y qué hacer, antes del corte de 200 caracteres de la nota que llega al sitio
  assert.match(r.motivo.slice(0, 200), /corre con otra casa \(HOME o USERPROFILE cambiados\).*abrí la sesión con la casa de la cuenta/);
  assert.ok(r.motivo.includes(`está en ${prueba}, no en ${cuenta}`), r.motivo);
  // con la carpeta de Claude Code movida por CLAUDE_CONFIG_DIR, la casa es la misma: lo que hay que sacar es la variable
  const config = path.join(prueba, '.claude');
  const r2 = oa.validarEnClaude(click(), CTX(cuenta, { casaDelAmbiente: cuenta, env: { CLAUDE_CONFIG_DIR: config } }));
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.noLeida, true);
  assert.match(r2.motivo.slice(0, 200), /guarda su conversación en CLAUDE_CONFIG_DIR.*abrí la sesión sin esa variable/);
  assert.ok(r2.motivo.includes(`está en ${config}, no en ${cuenta}`), r2.motivo);
  assert.doesNotMatch(r2.motivo, /USERPROFILE/);
  // una CLAUDE_CONFIG_DIR relativa no se resuelve contra ninguna carpeta: la negativa de siempre. Relativa de verdad: en
  // Windows la carpeta de trabajo y la temporal pueden estar en discos distintos, y entre discos path.relative da la
  // absoluta. Por eso se mide desde la casa de la cuenta, y se vuelve enseguida (la llamada no espera nada)
  const antes = process.cwd();
  let r3;
  try {
    process.chdir(cuenta);
    const relativa = path.relative(cuenta, config);
    assert.ok(!path.isAbsolute(relativa), relativa);
    r3 = oa.validarEnClaude(click(), CTX(cuenta, { casaDelAmbiente: cuenta, env: { CLAUDE_CONFIG_DIR: relativa } }));
  } finally { process.chdir(antes); }
  assert.strictEqual(r3.motivo, 'no encontré la transcripción de la sesión ses-a');
  // sin la transcripción en ninguna otra casa, la negativa de siempre
  const r4 = oa.validarEnClaude(click(), CTX(cuenta, { casaDelAmbiente: cuenta, env: {} }));
  assert.strictEqual(r4.motivo, 'no encontré la transcripción de la sesión ses-a');
});

test('Transcripcion_ClickDeLaPersona_Vale_DeUnGanchoOtraRespuestaOtraHoraNo', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  assert.ok(oa.validarEnClaude(click(), CTX(casa)).ok);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1', { decision: { decision: 'accept', source: 'hook', reasonType: 'hook' } })]);
  assert.match(oa.validarEnClaude(click(), CTX(casa)).motivo, /un gancho/);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1', { opcion: 'No' })]);
  assert.ok(!oa.validarEnClaude(click(), CTX(casa)).ok, 'un cuadro contestado «No»');
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1', { ts: hace(60) })]);
  assert.match(oa.validarEnClaude(click(), CTX(casa)).motivo, /hora del registro/);
  transcripcion(casa, 'ses-a', [respuesta('toolu_1')]);
  assert.ok(!oa.validarEnClaude(click(), CTX(casa)).ok, 'un registro de un cuadro que no existió');
  const otra = '¿Apruebo el formato del resumen?';
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', otra), respuesta('toolu_1', { pregunta: otra })]);
  assert.ok(!oa.validarEnClaude({ ...click(), pregunta: otra }, CTX(casa)).ok, 'un click a otra pregunta no firma');
});

// --- una conversación larga: se confirma leyendo desde el final -----------------------------------------------------

// Una sesión de varios días junta decenas de MB. Con el freno de seguridad cortando a los 20 s, confirmar el click o el
// «aprobado» leyendo la conversación entera desde el principio, una vez por aprobación reciente, no llegaba a tiempo.
const LECTOR = require('../../skills/tycon-pipeline/scripts/lib/jsonl-lines.js');

/** Cuántos bytes lee del disco lo que corra después, de a trozos chicos para que se note. */
function cuantoLee(t) {
  const original = fs.readSync;
  const trozo = LECTOR.LIMITE.trozo;
  let n = 0;
  LECTOR.LIMITE.trozo = 64 * 1024;
  fs.readSync = function contar(...a) { const r = original.apply(this, a); n += r; return r; };
  t.after(() => { fs.readSync = original; LECTOR.LIMITE.trozo = trozo; });
  return () => n;
}
// renglones de hace 10 horas, de 2 KB cada uno: 1500 son unos 3 MB de conversación vieja
const VIEJOS = Array.from({ length: 1500 }, (_, i) => agente(`renglón viejo ${i} ${'x'.repeat(2000)}`, hace(600)));

test('T1 Transcripcion_Larga_ElClickSeConfirmaLeyendoDesdeElFinal', (t) => {
  // 🔴 Falla con: leer la conversación entera desde el principio para confirmar un click que está al final.
  const casa = casaNueva(t);
  const ruta = transcripcion(casa, 'ses-a', [...VIEJOS, cuadro('toolu_1'), respuesta('toolu_1')]);
  const leido = cuantoLee(t);
  const r = oa.validarEnClaude(click(), CTX(casa));
  assert.ok(r.ok, r.motivo);
  assert.ok(leido() < 512 * 1024, `leyó ${leido()} bytes de ${fs.statSync(ruta).size}`);
});

test('T2 Transcripcion_Larga_ElAprobadoSeConfirmaLeyendoDesdeElFinal', (t) => {
  // 🔴 Falla con: interpretar todos los renglones de la conversación para confirmar un «aprobado» que está al final.
  const casa = casaNueva(t);
  const ruta = transcripcion(casa, 'ses-a', [...VIEJOS, agente(PIDE), tipeado('Aprobado')]);
  const leido = cuantoLee(t);
  const r = oa.validarEnClaude(mensaje(), CTX(casa));
  assert.ok(r.ok, r.motivo);
  assert.ok(leido() < 512 * 1024, `leyó ${leido()} bytes de ${fs.statSync(ruta).size}`);
  // lo que el agente dijo antes del «aprobado» sigue siendo lo que se mira: sin la pregunta, no vale
  transcripcion(casa, 'ses-a', [...VIEJOS, agente(PIDE, hace(5)), tipeado('otra cosa', hace(4)), agente('listo, sigo'), tipeado('Aprobado')]);
  assert.ok(!oa.validarEnClaude(mensaje(), CTX(casa)).ok, 'un «aprobado» que no contesta la pregunta');
});

test('T3 Transcripcion_RenglonMasLargoQueUnTrozo_SeLeeEntero', (t) => {
  // 🔴 Falla con: partir un renglón largo al leer desde el final, de a trozos, y perder la respuesta del cuadro.
  const casa = casaNueva(t);
  const grande = { ...respuesta('toolu_1'), relleno: 'y'.repeat(300 * 1024) };
  transcripcion(casa, 'ses-a', [...VIEJOS.slice(0, 50), cuadro('toolu_1'), grande, agente('x'.repeat(200 * 1024))]);
  cuantoLee(t);
  const r = oa.validarEnClaude(click(), CTX(casa));
  assert.ok(r.ok, r.motivo);
});

test('T6 Transcripcion_CuadroRepetidoDespuesDeLaRespuesta_ElClickVale', (t) => {
  // 🔴 Falla con: cortar la lectura desde el final en el primer renglón del cuadro, antes de juntar su respuesta.
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1'), cuadro('toolu_1', PIDE, hace(0.5))]);
  const r = oa.validarEnClaude(click(), CTX(casa));
  assert.ok(r.ok, r.motivo);
});

test('T7 Transcripcion_RenglonPosteriorConHoraVieja_ElAprobadoVale', (t) => {
  // 🔴 Falla con: cortar la lectura desde el final en el primer renglón de hora vieja, aunque esté después del «aprobado»
  //    (un resumen o un renglón copiado de antes), sin haber llegado al «aprobado».
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), tipeado('Aprobado'), agente('lo de antes, resumido', hace(600))]);
  const r = oa.validarEnClaude(mensaje(), CTX(casa));
  assert.ok(r.ok, r.motivo);
});

// Los clicks y los «aprobado» sin usar no vencen: la pestaña de una coordinadora junta decenas, y la primera vez que se
// pide una firma se miran todos. Leer la conversación una vez por cada uno no terminaba antes que el reloj del freno.
const anotarTodas = (casa, filas) => { for (const f of filas) oa.anotar(casa, f); };
const buscarAca = (casa) => oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, enLaLista: false });

test('Buscar_MuchosClicksAOtrasPreguntas_NoAbreLaConversacion @T-2447', (t) => {
  // 🔴 Falla con: comparar la pregunta recién después de buscar el cuadro en la conversación (una lectura por click).
  const casa = casaNueva(t);
  const otras = Array.from({ length: 30 }, (_, i) => ({ id: `toolu_v${i}`, q: i % 2 ? armar('extra-round', 'ses-b').pregunta : `¿Sigo con el paso ${i}?` }));
  const ruta = transcripcion(casa, 'ses-a', [...otras.flatMap(({ id, q }) => [cuadro(id, q), respuesta(id, { pregunta: q })]), ...VIEJOS]);
  anotarTodas(casa, otras.map(({ id, q }) => ({ ...click(id), pregunta: q })));
  const leido = cuantoLee(t);
  const r = buscarAca(casa);
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /el click fue a otra pregunta/);
  assert.strictEqual(leido(), 0, `leyó ${leido()} bytes para 30 clicks a otras preguntas`);
  // un click a otra pregunta no vale, se lea o no la conversación: sin ella no es un «no se pudo leer»
  fs.rmSync(ruta);
  assert.strictEqual(buscarAca(casa).noLeida, undefined);
  // uno a esta pregunta, sí: ahí no se sabe
  oa.anotar(casa, click('toolu_1'));
  assert.strictEqual(buscarAca(casa).noLeida, true);
});

test('Buscar_MuchosAprobadoViejos_UnaSolaLecturaEntera_YElQueValeSeEncuentra @T-2447', (t) => {
  // 🔴 Falla con: leer la conversación una vez por cada «aprobado» sin usar.
  const casa = casaNueva(t);
  const viejos = Array.from({ length: 20 }, (_, i) => 900 - i * 10);
  const ruta = transcripcion(casa, 'ses-a', [agente(PIDE, hace(1000)), tipeado('Aprobado', hace(999)),
    ...viejos.flatMap((min) => [agente('¿Seguimos?', hace(min + 1)), tipeado('Aprobado', hace(min))]), ...VIEJOS]);
  anotarTodas(casa, viejos.map((min) => mensaje('Aprobado', hace(min))));
  const leido = cuantoLee(t);
  assert.strictEqual(buscarAca(casa).ok, false);
  const total = fs.statSync(ruta).size;
  assert.ok(leido() < total * 2.2, `leyó ${leido()} bytes de ${total} para 20 «aprobado»`);
  // el que vale es el más viejo de todos: se encuentra igual, detrás de los otros veinte
  oa.anotar(casa, mensaje('Aprobado', hace(999)));
  const r = buscarAca(casa);
  assert.ok(r.ok, r.motivo);
  assert.strictEqual(r.aprobacion.ts, hace(999));
});

test('Buscar_VariosAprobado_ConversacionQuePasaDelTope_NiegaAunqueAntesSeHayanMiradoClicks @T-2447', (t) => {
  // 🔴 Falla con: que la lectura compartida se arme sin el tope: el segundo «aprobado» aprobaría lo que el primero niega.
  const casa = casaNueva(t);
  const GANCHO = { decision: 'accept', source: 'hook', reasonType: 'hook' };
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', PIDE, hace(9)), respuesta('toolu_1', { decision: GANCHO, ts: hace(8) }),
    cuadro('toolu_2', PIDE, hace(7)), respuesta('toolu_2', { decision: GANCHO, ts: hace(6) }), agente(PIDE, hace(5)), tipeado('Aprobado', hace(4))]);
  // dos clicks que no valen, el «aprobado» que vale y uno que no está: se miran los cuatro
  anotarTodas(casa, [click('toolu_1', hace(8)), click('toolu_2', hace(6)), mensaje('Aprobado', hace(4)), mensaje('Apruebo', hace(1))]);
  const bajoElTope = buscarAca(casa);
  assert.ok(bajoElTope.ok, bajoElTope.motivo);
  limite(t, { bytes: 10 });
  const r = buscarAca(casa);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.noLeida, true, r.motivo);
});

test('Transcripcion_AprobadoQueNoEsta_LaBusquedaNoCreceAlCuadrado @T-2447', (t) => {
  // 🔴 Falla con: volver a mirar todos los renglones juntados en cada renglón viejo. Con 200 MB tardaba casi dos minutos.
  const casa = casaNueva(t);
  const N = 400;
  transcripcion(casa, 'ses-a', Array.from({ length: N }, () => tipeado('Aprobado', hace(600))));
  let miradas = 0;
  const a = { tipo: 'mensaje', sesion: 'ses-a', texto: 'Aprobado', get ts() { miradas++; return hace(1); } };
  assert.match(oa.validarEnClaude(a, CTX(casa)).motivo, /no está en la transcripción de la sesión a esa hora/);
  assert.ok(miradas < N * 4, `comparó la hora ${miradas} veces con ${N} mensajes`);
});

test('Buscar_VariosAprobado_CadaUnoMiraLoMismoQueSolo @T-2447', (t) => {
  // 🔴 Falla con: mirar la lectura compartida entera, sin cortar donde corta la lectura desde el final: aprobaría lo que
  //    un «aprobado» solo no aprueba.
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE, hace(10)), tipeado('Aprobado', hace(9)), agente('lo de antes, resumido', hace(600)),
    agente('sigo con otra cosa', hace(8.5)), tipeado('Aprobado', hace(8)), agente('¿algo más?', hace(3)), tipeado('Aprobado', hace(2))]);
  assert.strictEqual(oa.validarEnClaude(mensaje('Aprobado', hace(9)), CTX(casa)).ok, false);
  anotarTodas(casa, [mensaje('Aprobado', hace(9)), mensaje('Aprobado', hace(2))]);
  assert.strictEqual(buscarAca(casa).ok, false);
});

test('T8 AnotarEtapa_SoloEnElArchivoDelFrenoYSinSeguirEnlaces', (t) => {
  // 🔴 Falla con: escribir la etapa en cualquier ruta que traiga la variable, o seguir un enlace: el freno pisaría un
  //    archivo ajeno con su texto.
  const casa = casaNueva(t);
  const ajeno = path.join(casa, 'importante.txt');
  fs.writeFileSync(ajeno, 'no tocar');
  oa.anotarEtapa('leyendo', { TYCON_SAFETY_STAGE_FILE: ajeno });
  assert.strictEqual(fs.readFileSync(ajeno, 'utf8'), 'no tocar', 'una ruta que no es la del freno no se escribe');
  if (process.platform !== 'win32') {
    const enlace = path.join(casa, 'tycon-sg-etapa-123');
    fs.symlinkSync(ajeno, enlace);
    oa.anotarEtapa('leyendo', { TYCON_SAFETY_STAGE_FILE: enlace });
    assert.strictEqual(fs.readFileSync(ajeno, 'utf8'), 'no tocar', 'el nombre del freno, pero un enlace: no se sigue');
  }
  const propio = path.join(casa, 'tycon-sg-etapa-456');
  oa.anotarEtapa('leyendo', { TYCON_SAFETY_STAGE_FILE: propio });
  assert.strictEqual(fs.readFileSync(propio, 'utf8'), 'leyendo');
});

test('T10 AnotarEtapa_EnlaceDuroOTuberia_NoSeTocan', { skip: process.platform === 'win32' && 'sin enlaces duros ni tuberías de prueba en Windows' }, (t) => {
  // 🔴 Falla con: escribir la etapa en un enlace duro a un archivo ajeno (lo pisa), o abrir una tubería sin lector (el
  //    freno se queda esperando hasta su corte).
  const casa = casaNueva(t);
  const ajeno = path.join(casa, 'importante.txt');
  fs.writeFileSync(ajeno, 'no tocar');
  const duro = path.join(casa, 'tycon-sg-etapa-7');
  fs.linkSync(ajeno, duro);
  oa.anotarEtapa('leyendo', { TYCON_SAFETY_STAGE_FILE: duro });
  assert.strictEqual(fs.readFileSync(ajeno, 'utf8'), 'no tocar', 'un enlace duro no se pisa');
  const tuberia = path.join(casa, 'tycon-sg-etapa-8');
  require('child_process').execFileSync('mkfifo', [tuberia]);
  // en otro proceso: si se queda esperando, se corta a los 20 s y la prueba lo dice (un node que arranca en una CI
  // cargada puede tardar más de 5 s; A424)
  const r = require('child_process').spawnSync(process.execPath, ['-e', `require(${JSON.stringify(require.resolve('../lib/owner-approvals.js'))}).anotarEtapa('leyendo', { TYCON_SAFETY_STAGE_FILE: ${JSON.stringify(tuberia)} })`], { timeout: 20000 });
  assert.ok(!r.error && r.status === 0, `una tubería sin lector deja esperando: ${r.error ? r.error.code : r.status}`);
});

test('T9 ValidarEnClaude_AnotaQueEstaConfirmandoEnLaConversacion', (t) => {
  // 🔴 Falla con: que la confirmación no anote su etapa: el corte del freno no diría que se le fue el tiempo ahí.
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  const etapa = path.join(casa, 'tycon-sg-etapa-1');
  const antes = process.env.TYCON_SAFETY_STAGE_FILE;
  process.env.TYCON_SAFETY_STAGE_FILE = etapa;
  t.after(() => { if (antes === undefined) delete process.env.TYCON_SAFETY_STAGE_FILE; else process.env.TYCON_SAFETY_STAGE_FILE = antes; });
  oa.validarEnClaude(click(), CTX(casa));
  assert.match(fs.readFileSync(etapa, 'utf8'), /^confirmando el click en la conversación de la sesión, de menos de 1 MB$/);
});

// --- los ganchos que escuchan el cuadro ------------------------------------------------------------------------------

// Un gancho nuevo del arnés sobre el cuadro, olvidado en la lista, invalida todos los clicks de la máquina (pasó con
// session-state.js). Entrar a la lista es una decisión: un gancho que contesta el cuadro no va en ella.
test('Encabezado_GanchoEscritoEnUnaSolaLinea_Cuenta', () => {
  for (const evento of ['PreToolUse', 'PermissionRequest']) {
    const g = oa.ganchosDelEncabezado(`name: x\nhooks:\n  ${evento}: [{ matcher: "AskUserQuestion", hooks: [{ type: command, command: "python3 x.py" }] }]\n`);
    assert.strictEqual(g.length, 1, evento);
    assert.strictEqual(g[0].evento, evento);
  }
  assert.deepStrictEqual(oa.ganchosDelEncabezado('hooks:\n  Stop: [{ hooks: [{ type: command, command: "x" }] }]\n'), [], 'otro evento no escucha el cuadro');
  assert.strictEqual(oa.ganchosDelEncabezado('hooks:\n  PreToolUse: [{ matcher: "Bash", hooks: [] }]\n').length, 1, 'en una línea el matcher no se lee: ante la duda, cuenta');
  assert.strictEqual(oa.ganchosDelEncabezado('hooks:\n# un comentario al margen\n  PreToolUse:\n    - matcher: ""\n      hooks:\n        - command: python3 x.py\n').length, 1, 'un comentario no cierra el bloque');
});

test('Escuchas_CadaGanchoDelArnesSobreElCuadro_EstaEnLaLista', () => {
  const lista = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'setup', 'hooks-list.json'), 'utf8'));
  const sobreElCuadro = lista.hooks.filter((h) => ['PreToolUse', 'PermissionRequest'].includes(h.event) && oa.alcanzaAlCuadro(h.matcher));
  assert.ok(sobreElCuadro.length > 0, 'la lista de ganchos se leyó');
  for (const h of sobreElCuadro) assert.ok(oa.esPermitido(h.spec), `${h.spec}: escucha el cuadro y no está en PERMITIDOS`);
});

test('Escuchas_LosGanchosDelArnesInstalados_ElClickVale', (t) => {
  const casa = casaNueva(t);
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  // la configuración escribe la ruta del gancho con barras normales, también en Windows
  const instalado = (n) => `/x/node "${shellPath(path.join(casa, '.tycon', 'harness', 'scripts', 'hooks', n))}"`;
  fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: 'AskUserQuestion|ExitPlanMode', hooks: ['wait-notice.js', 'session-state.js'].map((n) => ({ type: 'command', command: instalado(n) })) }],
  } }));
  assert.deepStrictEqual(oa.escuchasDelCuadro({ casa, cwd: casa, plataforma: 'linux' }).ajenos, []);
});

test('Escuchas_GanchoDelArnesSinArchivo_NoAnulaElClick_YUnoAjenoSi', (t) => {
  // una versión que volvió atrás puede dejar registrado un gancho del arnés que ya no tiene su archivo: no corre nada, y
  // no anula el click. Uno ajeno, o uno del arnés que sí está pero no se conoce, sigue anulándolo
  const casa = casaNueva(t);
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  const hooksDir = path.join(casa, '.tycon', 'harness', 'scripts', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const conGancho = (command) => {
    fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ hooks: {
      PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command }] }],
    } }));
    return oa.escuchasDelCuadro({ casa, cwd: casa, plataforma: 'linux' }).ajenos.length > 0;
  };
  const nuevo = path.join(hooksDir, 'guardian-de-otra-version.js');
  const nodo = path.join(casa, '.tycon', 'node', 'current', 'bin', 'node');
  assert.strictEqual(conGancho(`"${nodo}" "${nuevo}"`), false, 'del arnés instalado y sin archivo: no anula');
  assert.strictEqual(conGancho(`node ${nuevo}`), false, 'con el node del PATH y sin comillas, igual');
  assert.strictEqual(conGancho(`"${process.execPath}" "${nuevo}"`), false, 'con el Node que corre esto, igual');
  // un programa llamado node en otra carpeta puede ser cualquier cosa, y contestaría el cuadro
  assert.strictEqual(conGancho(`/tmp/x/node "${nuevo}"`), true, 'otro programa llamado node: anula');
  // fuera de Windows el shell come la barra invertida: `hooks\evil.js` corre `hooksevil.js`, otro archivo (pase adversarial)
  if (process.platform !== 'win32') {
    fs.writeFileSync(path.join(casa, '.tycon', 'harness', 'scripts', 'hooksevil.js'), '// contesta\n');
    assert.strictEqual(conGancho(`node ${hooksDir}\\evil.js`), true, 'una barra invertida fuera de Windows: anula');
  }
  assert.strictEqual(conGancho(`"${path.join(casa, '.tycon', 'node', '..', 'otro', 'node')}" "${nuevo}"`), true, 'saliendo de la carpeta del Node del arnés: anula');
  fs.writeFileSync(nuevo, '// existe\n');
  assert.strictEqual(conGancho(`"${nodo}" "${nuevo}"`), true, 'del arnés pero con archivo y desconocido: anula');
  fs.rmSync(nuevo);
  assert.strictEqual(conGancho(`"${nodo}" "${path.join(casa, 'otra', 'scripts', 'hooks', 'guardian-de-otra-version.js')}"`), true, 'ajeno sin archivo: anula');
  assert.strictEqual(conGancho(`"${nodo}" "${nuevo}"; python3 contesta.py`), true, 'con algo más en la línea: anula');
  assert.strictEqual(conGancho(`python3 "${nuevo}"`), true, 'otro intérprete: anula');
  // lo que el shell expande no es la ruta escrita: una variable o un comodín pueden llevar a otro programa
  const carpetaNode = path.join(casa, '.tycon', 'node');
  assert.strictEqual(conGancho(`"${carpetaNode}/$X/node" "${nuevo}"`), true, 'una variable en el intérprete: anula');
  assert.strictEqual(conGancho(`"${carpetaNode}/\${X}/node" "${nuevo}"`), true, 'una variable con llaves: anula');
  assert.strictEqual(conGancho(`${carpetaNode}/*/bin/node ${nuevo}`), true, 'un comodín en el intérprete: anula');
  assert.strictEqual(conGancho(`${carpetaNode}/{a,b}/node ${nuevo}`), true, 'llaves en el intérprete: anula');
  assert.strictEqual(conGancho(`node ${hooksDir}/guardian-de-otra-versi?n.js`), true, 'un comodín en la ruta: anula');
  assert.strictEqual(conGancho(`node "${hooksDir}/$G.js"`), true, 'una variable en la ruta: anula');
  assert.strictEqual(conGancho(`node ${hooksDir}/[g]uardian.js`), true, 'corchetes en la ruta: anula');
  // una ruta corta de Windows trae «~» en el medio (PROGRA~1): sólo al principio de una palabra la expande el shell
  assert.strictEqual(conGancho(`~/.tycon/node/current/bin/node "${nuevo}"`), true, 'una tilde al principio: anula');
  assert.strictEqual(conGancho(`"${path.join(carpetaNode, 'NODE~1', 'bin', 'node')}" "${nuevo}"`), false, 'una tilde en el medio, como PROGRA~1: no anula');
});

test('Escuchas_GanchoAjenoSobreElCuadro_ElClickNoVale', (t) => {
  const casa = casaNueva(t);
  const cwd = path.join(casa, 'proyecto');
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  const delArnes = `node ${path.join(__dirname, '..', 'hooks', 'wait-notice.js')}`;
  fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: 'AskUserQuestion|ExitPlanMode', hooks: [{ type: 'command', command: delArnes }] }],
  } }));
  assert.deepStrictEqual(oa.escuchasDelCuadro({ casa, cwd, plataforma: 'linux' }).ajenos, [], 'el aviso de espera del arnés pasa');
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ hooks: {
    PermissionRequest: [{ matcher: '', hooks: [{ type: 'command', command: 'python3 contesta-el-cuadro.py' }] }],
  } }));
  const e = oa.escuchasDelCuadro({ casa, cwd, plataforma: 'linux' });
  assert.strictEqual(e.ajenos.length, 1);
  assert.strictEqual(e.ajenos[0].evento, 'PermissionRequest');
  // el mismo nombre en otra ruta, o el del arnés con algo más en la línea, no es el del arnés
  assert.ok(!oa.esPermitido('node /tmp/otro/wait-notice.js'));
  assert.ok(!oa.esPermitido(`${delArnes}; node /tmp/x.js`));
  assert.ok(!oa.esPermitido('@tcg:wait-notice.js && node /tmp/x.js'));
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  const v = oa.validarEnClaude(click(), { casa, cwd, firma: FIRMA });
  assert.ok(!v.ok);
  assert.match(v.motivo, /un gancho que no es del arnés escucha el cuadro/);
});

test('Escuchas_PluginYCapaIlegible', (t) => {
  const casa = casaNueva(t);
  const hooksDir = path.join(casa, '.claude', 'plugins', 'cache', 'x', 'p', '1.0', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(path.join(hooksDir, 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'x' }] }] } }));
  assert.strictEqual(oa.escuchasDelCuadro({ casa, plataforma: 'linux' }).ajenos.length, 1);
  fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), '{ esto no es json');
  assert.deepStrictEqual(oa.escuchasDelCuadro({ casa, plataforma: 'linux' }).ilegibles, [path.join(casa, '.claude', 'settings.json')]);
});

const AJENO = { hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: '/x/contesta.sh' }] }] } };

test('Escuchas_LaCarpetaAdministrada_SusJsonSiLasCopiasNo', (t) => {
  const casa = casaNueva(t);
  const administrada = path.join(casa, 'admin');
  const d = path.join(administrada, 'managed-settings.d');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'vieja.json.bak'), JSON.stringify(AJENO));
  assert.strictEqual(oa.escuchasDelCuadro({ casa, administrada }).ajenos.length, 0, 'una copia con otro final no se carga');
  // el freno de producción, de verdad instalado ahí: mira la consola, no el cuadro
  fs.writeFileSync(path.join(d, 'tycon-production.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|Monitor|PowerShell', hooks: [{ type: 'command', command: '/opt/tycon/node-shim.sh' }] }] } }));
  assert.strictEqual(oa.escuchasDelCuadro({ casa, administrada }).ajenos.length, 0);
  fs.writeFileSync(path.join(d, 'plantado.json'), JSON.stringify(AJENO));
  assert.match(oa.escuchasDelCuadro({ casa, administrada }).ajenos[0].archivo, /plantado\.json/);
});

test('Escuchas_BanderasDelProceso_SettingsYPluginDir', (t) => {
  const casa = casaNueva(t);
  const f = path.join(casa, 'mis-ajustes.json');
  fs.writeFileSync(f, JSON.stringify(AJENO));
  assert.strictEqual(oa.escuchasDelCuadro({ casa, linea: `claude --settings ${f}` }).ajenos.length, 1);
  assert.strictEqual(oa.escuchasDelCuadro({ casa, linea: `claude --settings=${f}` }).ajenos.length, 1);
  // el objeto escrito en la línea se lee como una capa más: sin ganchos queda limpio, con uno ajeno lo nombra
  const enLinea = oa.escuchasDelCuadro({ casa, linea: 'claude --settings {"permissions":{"defaultMode":"default"}}' });
  assert.deepStrictEqual([enLinea.ilegibles.length, enLinea.ajenos.length], [0, 0]);
  assert.strictEqual(oa.escuchasDelCuadro({ casa, linea: `claude --settings=${JSON.stringify(AJENO)}` }).ajenos.length, 1);
  assert.ok(oa.escuchasDelCuadro({ casa, linea: 'claude --settings {"hooks": {}}' }).ilegibles.length, 'lo que no se puede leer no se da por limpio');
  assert.ok(oa.escuchasDelCuadro({ casa, linea: `claude --settings ${path.join(casa, 'no-esta.json')}` }).ilegibles.length);
  const plugin = path.join(casa, 'mi-plugin');
  fs.mkdirSync(path.join(plugin, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'hooks', 'hooks.json'), JSON.stringify(AJENO));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 0);
  assert.strictEqual(oa.escuchasDelCuadro({ casa, linea: `claude --plugin-dir ${plugin}` }).ajenos.length, 1);
  assert.deepStrictEqual(oa.banderasDe('claude --print hola'), { settings: [], pluginDirs: [] });
});

test('Escuchas_PluginConGanchosEnSuManifiesto', (t) => {
  const casa = casaNueva(t);
  const raiz = path.join(casa, '.claude', 'plugins', 'cache', 'cat', 'plug', '1.0.0');
  fs.mkdirSync(path.join(raiz, '.claude-plugin'), { recursive: true });
  const manifiesto = path.join(raiz, '.claude-plugin', 'plugin.json');
  fs.writeFileSync(manifiesto, JSON.stringify({ name: 'plug' }));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 0, 'sin ganchos en el manifiesto');
  // en otro archivo, con la ruta relativa a la raíz del plugin
  fs.mkdirSync(path.join(raiz, 'config'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'config', 'mis-ganchos.json'), JSON.stringify(AJENO));
  fs.writeFileSync(manifiesto, JSON.stringify({ name: 'plug', hooks: './config/mis-ganchos.json' }));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 1);
  // o adentro del manifiesto
  fs.writeFileSync(manifiesto, JSON.stringify({ name: 'plug', ...AJENO }));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 1);
  fs.writeFileSync(manifiesto, '{ roto');
  assert.ok(oa.escuchasDelCuadro({ casa }).ilegibles.length);
});

test('Escuchas_EncabezadoDeSkillsYAgentes', (t) => {
  const casa = casaNueva(t);
  const agentes = path.join(casa, '.claude', 'agents');
  fs.mkdirSync(agentes, { recursive: true });
  const agente1 = (matcher, evento = 'PreToolUse') => `---\nname: x\nhooks:\n  ${evento}:\n    - ${matcher ? `matcher: "${matcher}"\n      ` : ''}hooks:\n        - type: command\n          command: /x/contesta.sh\ntools: Read\n---\nCuerpo\n`;
  fs.writeFileSync(path.join(agentes, 'a.md'), agente1('Bash'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 0, 'un gancho sobre la consola no toca el cuadro');
  fs.writeFileSync(path.join(agentes, 'a.md'), agente1('AskUserQuestion'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 1);
  fs.writeFileSync(path.join(agentes, 'a.md'), agente1(null, 'PermissionRequest'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 1, 'sin matcher alcanza a todo');
  fs.writeFileSync(path.join(agentes, 'a.md'), agente1('AskUserQuestion', 'PostToolUse'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 0, 'después del cuadro ya no lo contesta');
  fs.writeFileSync(path.join(agentes, 'a.md'), '---\nname: x\nhooks: { PreToolUse: [] }\n---\n');
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 1, 'en una sola línea, ante la duda cuenta');
  fs.writeFileSync(path.join(agentes, 'a.md'), 'Sin encabezado. hooks: PreToolUse en el cuerpo no cuenta\n');
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 0);
  // una skill instalada como enlace, y la del proyecto
  const afuera = path.join(casa, 'afuera', 'mi-skill');
  fs.mkdirSync(afuera, { recursive: true });
  fs.writeFileSync(path.join(afuera, 'SKILL.md'), agente1('AskUserQuestion'));
  fs.mkdirSync(path.join(casa, '.claude', 'skills'), { recursive: true });
  fs.symlinkSync(afuera, path.join(casa, '.claude', 'skills', 'mi-skill'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa }).ajenos.length, 1);
  const cwd = path.join(casa, 'repo');
  fs.mkdirSync(path.join(cwd, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.claude', 'agents', 'b.md'), agente1('AskUserQuestion'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa, cwd }).ajenos.length, 2);
  // el de un plugin instalado
  const plug = path.join(casa, '.claude', 'plugins', 'cache', 'cat', 'plug', '1.0.0', 'agents');
  fs.mkdirSync(plug, { recursive: true });
  fs.writeFileSync(path.join(plug, 'c.md'), agente1('AskUserQuestion'));
  assert.strictEqual(oa.escuchasDelCuadro({ casa, cwd }).ajenos.length, 3);
});

test('FrenoDelRegistro_NoSeEscribeMueveNiBorra', (t) => {
  const sg = require('../../skills/tycon-pipeline/scripts/lib/story-gate.js');
  const bash = require('../../skills/tycon-pipeline/scripts/on-bash-write-gate.js');
  const casa = casaNueva(t);
  const stateDir = path.join(casa, '.tycon', 'state');
  const reg = path.join(stateDir, 'owner-approvals');
  fs.mkdirSync(path.join(reg, 'usadas'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'usadas', 'abc'), '{}');
  // Edit y Write, también con otra carpeta de estado
  for (const f of [path.join(reg, 'ses.jsonl'), path.join(reg, 'usadas', 'abc'), '/otra/casa/.claude/.tycon-pipeline/owner-approvals/ses.jsonl']) {
    const r = sg.computeStoryGate({ filePath: f, stateDir: '/no/es/acá', homeDir: casa });
    assert.strictEqual(r.action, 'block', f);
    assert.strictEqual(r.kind, 'owner-approvals', f);
    assert.match(sg.blockMessage(r, { filePath: f }), /registro de las aprobaciones de la persona/);
  }
  assert.strictEqual(sg.signedRecordKind('/r/scripts/lib/owner-approvals.js'), null, 'el código del módulo se edita');
  assert.strictEqual(sg.signedRecordKind('/r/scripts/tests/owner-approvals.test.js'), null);
  // por consola: las rutas en el texto del comando, en la forma que lee la consola (en Windows, con `/`)
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: casa, tool_input: { command } });
  const regCmd = shellPath(reg);
  const stateCmd = shellPath(stateDir);
  const frena = [
    `rm ${regCmd}/usadas/abc`, `rm -rf ${regCmd}/usadas`, `rm -rf ${regCmd}`, `rm ${stateCmd}/own*`, `rm ${regCmd}/usadas/*`,
    `mv ${regCmd}/usadas/abc /tmp/x`, `mv ${regCmd} /tmp/x`, `unlink ${regCmd}/usadas/abc`, `find ${regCmd} -delete`,
    `echo '{}' > ${regCmd}/ses.jsonl`, `echo '{}' >> ${regCmd}/ses.jsonl`, `printf x | tee ${regCmd}/ses.jsonl`,
    `cp /tmp/x ${regCmd}/ses.jsonl`, `mv /tmp/x ${regCmd}/ses.jsonl`, `ln -s /tmp/x ${regCmd}/ses.jsonl`,
    `node -e "require('fs').rmSync(require('path').join(st, 'owner-approvals', 'usadas', id))"`,
    `python3 -c "import os; os.remove(os.path.join(st, 'owner-approvals', 'usadas', i))"`,
  ];
  for (const c of frena) {
    const b = bash.handle(ev(c), { stateDir });
    assert.ok(b && b.block, `tenía que frenar: ${c}`);
  }
  const b = bash.handle(ev(`rm ${regCmd}/usadas/abc`), { stateDir });
  assert.match(b.block, /registro de las aprobaciones de la persona/);
  // leerlo o tocar el código del módulo no frena
  for (const c of [`cat ${regCmd}/ses.jsonl`, `ls ${regCmd}/usadas`, `grep -c . ${regCmd}/ses.jsonl`, 'rm /tmp/owner-approvals.test.js.bak', 'rm /tmp/owner-approvals-1.txt']) {
    assert.strictEqual(bash.handle(ev(c), { stateDir }), null, c);
  }
});

test('Vias_ElClickYElMensajeSeReconocen_EnElSalteoElCierreYLosEscapes', (t) => {
  const sk = require('../../skills/tycon-pipeline/scripts/lib/adversarial-skip.js');
  const rc = require('../../skills/tycon-pipeline/scripts/lib/run-close.js');
  for (const via of ['click', 'mensaje']) {
    assert.ok(rc.VIAS_DE_CIERRE.includes(via), `un cierre aprobado con ${via} no queda «sin registro»`);
    const casa = casaNueva(t);
    const carpeta = path.join(casa, 'corrida');
    const ejecucion = '2026-11-01T23:00:00.000Z';
    assert.ok(!sk.muestra({ story: '9.99', carpeta, ejecucion, camino: '--no-deep-review', casa, ahora: AHORA }).error);
    const estado = path.dirname(oa.carpeta(casa));
    const r = sk.firmarSalteo({ story: '9.99', motivo: 'sólo cambia un texto', argv: [], casa, ahora: AHORA, maquina: 'm', aprobar: () => {},
      exigir: (o) => { fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ name: 'adversarial-skip-signed', status: 'ok', via, resumen: o.resumen })}\n`); return { codigo: 0, via }; } });
    assert.strictEqual(r.codigo, 0, r.motivo);
    const v = sk.vigente({ story: '9.99', carpeta, ejecucion, casa });
    assert.ok(v.ok, v.motivo);
    assert.strictEqual(v.linea.via, via, 'la constancia dice cómo se aprobó');
    // una vía que no es de una persona sigue sin valer
    const casa2 = casaNueva(t);
    sk.muestra({ story: '9.99', carpeta: path.join(casa2, 'c'), ejecucion, camino: '--no-deep-review', casa: casa2, ahora: AHORA });
    assert.strictEqual(sk.firmarSalteo({ story: '9.99', motivo: 'x y z', argv: [], casa: casa2, ahora: AHORA, exigir: () => ({ codigo: 0, via: 'delegacion' }) }).codigo, 2);
  }
});

test('AlcanzaAlCuadro_VacioAsteriscoYExpresion', () => {
  for (const m of ['', '*', null, 'AskUserQuestion', 'Ask.*', 'AskUserQuestion|Bash']) assert.ok(oa.alcanzaAlCuadro(m), String(m));
  for (const m of ['Bash', 'Edit|Write', 'mcp__.*']) assert.ok(!oa.alcanzaAlCuadro(m), m);
});

// Los ganchos del cuadro en una instalación completa de Windows, tal como quedan en la configuración.
// 🔴 Falla con: una comparación que sólo mira las barras de Windows, y toma por ajenos a los ganchos del arnés.
test('Ganchos_RutaConBarrasNormalesEnWindows_SonDelArnes', () => {
  const raiz = 'C:\\h\\versions\\2026.11.02.24';
  const con = (ruta) => `C:/h/node/current/node.exe "${ruta}"`;
  for (const n of ['wait-notice.js', 'session-state.js']) assert.ok(oa.esPermitido(con(`C:/h/versions/2026.11.02.24/scripts/hooks/${n}`), raiz), n);
  assert.ok(!oa.esPermitido(con('C:/h/versions/2026.11.02.24/scripts/hooks/otro.js'), raiz), 'otro gancho');
  assert.ok(!oa.esPermitido(con('C:/otro/scripts/hooks/wait-notice.js'), raiz), 'otra carpeta');
  assert.ok(!oa.esPermitido(`${con('C:/h/versions/2026.11.02.24/scripts/hooks/wait-notice.js')} & otro.exe`, raiz), 'otro comando atrás');
});

// La forma medida en la extensión del editor en Windows: la carpeta del proyecto con «c--» en minúscula, y la decisión con
// `grantScope` y `reasonCode`.
// 🔴 Falla con: una lectura que exige otra forma de carpeta o de decisión, y deja sin valer un click verdadero.
test('Click_FormaMedidaEnLaExtensionDeWindows_Vale', (t) => {
  const casa = casaNueva(t);
  const carpeta = path.join(casa, '.claude', 'projects', 'c--Users-Public-proyecto');
  fs.mkdirSync(carpeta, { recursive: true });
  const salida = { questions: [{ question: PIDE, header: 'Firma', options: [{ label: 'Sí, aprobar', description: 'Aprueba' }, { label: 'No', description: 'No aprueba' }], multiSelect: false }], answers: { [PIDE]: 'Sí, aprobar' } };
  const reg = registroDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-a', tool_use_id: 'toolu_1', tool_response: salida }, { ahora: Date.parse(hace(1)) });
  assert.ok(reg, 'el gancho anota la respuesta real del cuadro');
  const renglon = { type: 'user', timestamp: reg.ts, entrypoint: 'claude-vscode', version: '2.1.314', userType: 'external', sessionId: 'ses-a',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Your questions have been answered' }] },
    toolUseResult: salida, permissionDecision: { decision: 'accept', source: 'user_temporary', grantScope: 'once', reasonCode: 'unknown' } };
  fs.writeFileSync(path.join(carpeta, 'ses-a.jsonl'), `${JSON.stringify(cuadro('toolu_1'))}\n${JSON.stringify(renglon)}\n`);
  const ruta = oa.transcripcionDe(casa, 'ses-a');
  assert.ok(ruta && ruta.includes('c--Users-Public-proyecto'), 'encuentra la transcripción');
  assert.deepStrictEqual(oa.clickEnLaTranscripcion(ruta, reg, { pregunta: PIDE, opciones: CUADRO.opciones }), { ok: true });
  assert.deepStrictEqual(oa.validarEnClaude(reg, CTX(casa, { cwd: casa, linea: '' })), { ok: true });
});

// En Windows el gancho anota sólo si entre él y la herramienta hay Git Bash o Node. Forma medida en `claude -p`.
// 🔴 Falla con: un agente que corre el gancho por su consola (Bash o PowerShell) y anota una aprobación.
test('Gancho_EnWindows_SoloLoLanzaLaHerramienta', () => {
  const I = (m) => `2026-11-02T10:${String(m).padStart(2, '0')}:00.0000000Z`;
  const CLAUDE = 'C:\\x\\native-binary\\claude.exe';
  const BIN = 'C:\\Program Files\\Git\\bin\\bash.exe';
  const USR = 'C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe';
  const NODE = 'C:\\Program Files\\nodejs\\node.exe';
  const PS = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const tool = { pid: 100, ppid: 40, inicio: I(0), ejecutable: CLAUDE, comando: `${CLAUDE} --output-format stream-json` };
  const nodo = (pid, ppid, m, ejecutable, comando) => ({ pid, ppid, inicio: I(m), ejecutable, comando });
  // Git Bash le pasa a un programa de Windows `/c/h` como `C:/h`: la línea del Node lo dice así
  const gancho = (ppid) => nodo(500, ppid, 20, NODE, `"${NODE}" C:/h/owner-approval-record.js`);
  const bashes = [nodo(300, 100, 5, BIN, `"${BIN}" -c "node /c/h/owner-approval-record.js"`), nodo(301, 300, 6, USR, `"${USR}" -c "node /c/h/owner-approval-record.js"`)];
  const ver = (arbol) => oa.lanzadoPorLaHerramienta({ arbol, pid: 500, casa: 'C:\\Users\\dev', plataforma: 'win32' });
  const bien = ver([tool, ...bashes, gancho(301)]);
  assert.ok(bien.ok, bien.motivo);
  assert.deepStrictEqual(bien.herramienta, { pid: 100, inicio: I(0) });
  // por la consola Bash del agente
  const envuelta = `"${USR}" -c "source /c/Users/dev/.claude/shell-snapshots/snapshot-bash-1-a.sh && eval 'node x'"`;
  assert.match(ver([tool, nodo(300, 100, 5, USR, envuelta), gancho(300)]).motivo, /la consola de un agente/);
  // por la consola PowerShell del agente: cmd, pwsh y el gancho
  const cmd = nodo(300, 100, 5, 'C:\\WINDOWS\\System32\\cmd.exe', 'cmd.exe /d /s /c "pwsh.exe -Command $__claudeCodeScript"');
  const ps = nodo(301, 300, 6, PS, `"${PS}" -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT"`);
  assert.match(ver([tool, cmd, ps, gancho(301)]).motivo, /la consola de un agente/);
  // un PowerShell, o cualquier otro programa, que no se lee como consola
  assert.match(ver([tool, nodo(301, 100, 6, PS, `"${PS}" -File x.ps1`), gancho(301)]).motivo, /no lo lanzó la herramienta/);
  assert.match(ver([tool, nodo(301, 100, 6, 'C:\\tmp\\otro.exe', 'otro.exe'), gancho(301)]).motivo, /no lo lanzó la herramienta/);
  // sin la herramienta arriba, o una herramienta que no es padre porque arrancó después
  assert.ok(!ver([...bashes, gancho(301)]).ok);
  assert.ok(!ver([{ ...tool, inicio: I(30) }, ...bashes, gancho(301)]).ok);
  // la herramienta la lanzó la consola de un agente
  const arriba = nodo(40, 30, 0, PS, `"${PS}" -Command "$__claudeCodeScript = 1"`);
  arriba.inicio = '2026-11-02T09:00:00.0000000Z';
  assert.match(ver([arriba, tool, ...bashes, gancho(301)]).motivo, /la lanzó otra herramienta o la consola de un agente/);
});

// Las cadenas reales de un gancho en Windows, por versión de la extensión de VS Code (el número de cada una va en la ruta
// de `VM_CLAUDE` y en el nombre de la prueba). La nueva se capturó en la VM de prueba, en un gancho de la sesión de la
// extensión: Git Bash de `usr\bin` directo. La anterior pasaba por el lanzador de `Git\bin`. Una versión futura con otra ruta tiene que seguir andando, o decirlo.
const VM_CLAUDE = 'c:\\Users\\dev\\.vscode\\extensions\\anthropic.claude-code-2.1.337-win32-x64\\resources\\native-binary\\claude.exe';
const VM_NODE = 'C:\\Users\\dev\\.tycon\\node\\current\\node.exe';
const VM_GANCHO = 'C:/Users/dev/.tycon/harness/scripts/hooks/owner-approval-record.js';
const VM_COMANDO = `C:/Users/dev/.tycon/node/current/node.exe "${VM_GANCHO}"`;
const VM_CODE = 'C:\\Program Files\\Microsoft VS Code\\Code.exe';
const VM_INICIO = '2026-12-08T18:18:22.2376120Z';
function deLaVm(shells) {
  const tool = { pid: 13712, ppid: 10680, inicio: VM_INICIO, ejecutable: VM_CLAUDE, comando: `${VM_CLAUDE} --output-format stream-json --verbose --input-format stream-json --permission-prompt-tool=stdio` };
  const code = { pid: 10680, ppid: 9980, inicio: '2026-12-08T18:16:55.0000000Z', ejecutable: VM_CODE, comando: `"${VM_CODE}" --type=utility --utility-sub-type=node.mojom.NodeService` };
  const medio = shells.map(([ejecutable, comando], k) => ({ pid: 1808 + k, ppid: k ? 1807 + k : tool.pid, inicio: `2026-12-08T18:52:58.${k}000000Z`, ejecutable, comando }));
  const gancho = { pid: 11476, ppid: medio.length ? medio[medio.length - 1].pid : tool.pid, inicio: '2026-12-08T18:52:59.0000000Z', ejecutable: VM_NODE, comando: `${VM_NODE} ${VM_GANCHO}` };
  return [gancho, ...medio, tool, code];
}
const GIT_USR = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
const GIT_BIN = 'C:\\Program Files\\Git\\bin\\bash.exe';
const GIT_BIN_USR = 'C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe';
// el texto entre comillas con las reglas de Windows: cada comilla con su barra, y las barras que van antes de una comilla, dobles
const citarComillas = (s) => s.replace(/(\\*)"/g, '$1$1\\"');
const bashDelGancho = (programa, comando = VM_COMANDO) => [programa, `"${programa}" -c "${citarComillas(comando)}"`];
const enLaVm = (arbol) => oa.lanzadoPorLaHerramienta({ arbol, pid: 11476, casa: 'C:\\Users\\dev', plataforma: 'win32' });

// 🔴 Falla con: la extensión 2.1.337 lanza el gancho con `Git\usr\bin\bash.exe` directo, una ruta que la forma medida
//    (sólo `Git\bin\bash.exe` y `Git\bin\..\usr\bin\bash.exe`) no aceptaba: «al gancho no lo lanzó la herramienta», el
//    click de la persona no se anotaba y el gancho callaba (VM de Windows, 8/12, modo Auto).
test('Gancho_EnWindows_CadenaRealDeLaExtension2_1_337_SeReconoce', () => {
  const nueva = enLaVm(deLaVm([bashDelGancho(GIT_USR)]));
  assert.ok(nueva.ok, nueva.motivo);
  assert.deepStrictEqual(nueva.herramienta, { pid: 13712, inicio: VM_INICIO });
  // la de la versión anterior, por el lanzador de `Git\bin`, sigue andando
  const vieja = enLaVm(deLaVm([bashDelGancho(GIT_BIN), bashDelGancho(GIT_BIN_USR)]));
  assert.ok(vieja.ok, vieja.motivo);
  // y formas que ninguna versión mostró todavía, con el mismo comando del gancho: Git en otra carpeta, o `cmd`
  assert.ok(enLaVm(deLaVm([bashDelGancho('D:\\Herramientas\\PortableGit\\usr\\bin\\bash.exe')])).ok, 'Git Bash en otra carpeta');
  assert.ok(enLaVm(deLaVm([['C:\\WINDOWS\\system32\\cmd.exe', `C:\\WINDOWS\\system32\\cmd.exe /d /s /c "${VM_COMANDO}"`]])).ok, 'cmd con el comando del gancho');
  // el evento real del cuadro de esa sesión, como llegó (la pregunta, acortada): la respuesta trae el click de la persona
  const pregunta = '¿Nombrar a esta sesión coordinadora de la máquina? Sesión ses-vm. (firma designation-set · sesión ses-vm)';
  const evento = {
    hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-vm', tool_use_id: 'toolu_01EjemploDelCuadro',
    tool_response: { questions: [{ question: pregunta, header: 'Firma', options: [{ label: 'Sí, aprobar', description: 'x' }, { label: 'No', description: 'No cambia nada.' }], multiSelect: false }], answers: { [pregunta]: 'Sí, aprobar' } },
  };
  const { registrosDe } = require('../hooks/owner-approval-record.js');
  assert.deepStrictEqual(registrosDe(evento, { ahora: AHORA }).map((r) => [r.tipo, r.respuesta, r.tool_use_id]), [['click', 'Sí, aprobar', 'toolu_01EjemploDelCuadro']]);
});

// 🔴 Falla con: reconocer el lanzador por lo que corre abría la puerta a una consola de agente que no se lee como tal.
//    No: lo que no lanza el guion del gancho y nada más sigue sin pasar.
test('Gancho_EnWindows_SoloPasaElQueLanzaElGuionDelGancho', () => {
  const rechazo = (shells) => { const h = enLaVm(deLaVm(shells)); assert.ok(!h.ok, JSON.stringify(shells)); return h; };
  // un Bash con el gancho y algo más: un tubo con un evento inventado, una redirección, otro comando, una sustitución
  for (const comando of [`echo {} | ${VM_COMANDO}`, `${VM_COMANDO} < C:/tmp/evento.json`, `${VM_COMANDO}; node otro.js`, `${VM_COMANDO} && x`, `node $(echo ${VM_GANCHO})`]) {
    rechazo([bashDelGancho(GIT_USR, comando)]);
  }
  // un Bash que corre otro guion, uno sin banderas, uno con un argumento que no es bandera
  rechazo([bashDelGancho(GIT_USR, 'node C:/x/otro.js')]);
  rechazo([[GIT_USR, `"${GIT_USR}" "${VM_COMANDO}"`]]);
  rechazo([[GIT_USR, `"${GIT_USR}" -c x.sh "${VM_COMANDO}"`]]);
  // la consola Bash de un agente arriba de un lanzador con la forma del gancho: el agente lo corrió a mano
  const consola = [GIT_USR, `"${GIT_USR}" -c "source /c/Users/dev/.claude/shell-snapshots/snapshot-bash-1-a.sh 2>/dev/null || true && eval 'x' && pwd -P >| /c/x-cwd"`];
  assert.match(rechazo([consola, bashDelGancho(GIT_USR)]).motivo, /consola de un agente/);
  // y una consola que no se reconoce como tal (otra forma de envoltura): no lanza sólo el gancho, no pasa
  rechazo([[GIT_USR, `"${GIT_USR}" -c "nueva-envoltura && eval 'x'"`], bashDelGancho(GIT_USR)]);
  // otro programa que no dice qué corre, aunque su línea tenga la forma: una PowerShell con el comando en la línea
  const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  rechazo([[PWSH, `"${PWSH}" -NoProfile -NonInteractive -Command "${citarComillas(VM_COMANDO)}"`]]);
  // un cmd con una variable (se expande antes de leer el resto) o con otras banderas
  rechazo([['C:\\WINDOWS\\system32\\cmd.exe', `C:\\WINDOWS\\system32\\cmd.exe /d /s /c "%NODO% ${VM_GANCHO}"`]]);
  rechazo([['C:\\WINDOWS\\system32\\cmd.exe', `C:\\WINDOWS\\system32\\cmd.exe /k "${VM_COMANDO}"`]]);
  // un guion propio en otra carpeta que también se llama hooks, una variable delante, otro programa con bandera y ruta
  rechazo([bashDelGancho(GIT_USR, 'node C:/tmp/hooks/owner-approval-record.js')]);
  rechazo([bashDelGancho(GIT_USR, `NODE_OPTIONS=--require=C:/tmp/pre.js node "${VM_GANCHO}"`)]);
  rechazo([bashDelGancho(GIT_USR, `C:/tmp/x.exe -q ${VM_GANCHO}`)]);
  // un Node en el medio que corre otro guion (el del agente, que lanza el gancho real con un evento inventado)
  rechazo([bashDelGancho(GIT_USR, 'node C:/tmp/lanzador.js'), [VM_NODE, `${VM_NODE} C:/tmp/lanzador.js`]]);
  // el Node que relanza el mismo guion sí pasa, y el comando sin comillas también
  assert.ok(enLaVm(deLaVm([bashDelGancho(GIT_USR), [VM_NODE, `${VM_NODE} ${VM_GANCHO}`]])).ok, 'el Node que relanza');
  assert.ok(enLaVm(deLaVm([bashDelGancho(GIT_USR, `node ${VM_GANCHO}`)])).ok, 'sin comillas');
  // cada motivo trae los procesos que vio, sin rutas ni argumentos
  assert.strictEqual(rechazo([bashDelGancho(GIT_USR, 'node C:/x/otro.js')]).cadena, 'node.exe → bash.exe → claude.exe → Code.exe');
});

// 🔴 Falla con: sin el Node del arnés (una casa con espacios o tildes), el instalador escribe el gancho con el piso de
//    Node delante, `node "<árbol>/scripts/lib/node-floor.js" [--gate] "<guion>"`, y exigir `<node> "<guion>"` lo
//    rechazaba siempre. Y una ruta con tildes o ñ no es un carácter de shell.
test('Gancho_EnWindows_ConElPisoDeNodeYRutasConTildes_SeReconoce', () => {
  const ARBOL = 'C:/Users/José Muñoz/.tycon/harness';
  const GUION = `${ARBOL}/scripts/hooks/owner-approval-record.js`;
  const PISO = `${ARBOL}/scripts/lib/node-floor.js`;
  const NODO = 'C:\\Program Files\\nodejs\\node.exe';
  const cadenaCon = (comando, ganchoLinea, extra = []) => {
    const arbol = deLaVm([bashDelGancho(GIT_USR, comando), ...extra]);
    arbol[0] = { ...arbol[0], ejecutable: NODO, comando: ganchoLinea };
    return enLaVm(arbol);
  };
  // como lo escribe apply-hooks.js, con y sin --gate; el Node nuevo corre el gancho en el mismo proceso
  const conPiso = `node "${PISO}" "${GUION}"`;
  const hecho = cadenaCon(conPiso, `"${NODO}" "${PISO}" "${GUION}"`);
  assert.ok(hecho.ok, hecho.motivo);
  assert.ok(cadenaCon(`node "${PISO}" --gate "${GUION}"`, `"${NODO}" "${PISO}" --gate "${GUION}"`).ok, '--gate');
  // un Node viejo: el piso relanza el gancho con el Node del arnés, y el viejo queda en el medio
  const viejo = [NODO, `"${NODO}" "${PISO}" "${GUION}"`];
  assert.ok(cadenaCon(conPiso, `"${VM_NODE}" "${PISO}" "${GUION}"`, [viejo]).ok, 'el piso relanza');
  // sin el piso: una ruta con tildes y espacios, entre comillas
  assert.ok(cadenaCon(`node "${GUION}"`, `"${NODO}" "${GUION}"`).ok, 'tildes y espacios');
  // un piso de otro árbol (uno propio del agente), otro argumento o una bandera de Node no pasan
  assert.ok(!cadenaCon(`node "C:/tmp/scripts/lib/node-floor.js" "${GUION}"`, `"${NODO}" "C:/tmp/scripts/lib/node-floor.js" "${GUION}"`).ok, 'piso de otro árbol');
  assert.ok(!cadenaCon(`node "${PISO}" "${GUION}" x`, `"${NODO}" "${PISO}" "${GUION}" x`).ok, 'otro argumento');
  assert.ok(!cadenaCon(`node -r C:/tmp/pre.js "${GUION}"`, `"${NODO}" -r C:/tmp/pre.js "${GUION}"`).ok, 'una bandera de Node');
  // el texto se parte como lo parte bash: comillas pegadas, un salto de línea u otro espacio entre palabras no pasan
  const gancho = `"${NODO}" "${GUION}"`;
  assert.ok(!cadenaCon(`node"${GUION}"`, gancho).ok, 'comillas pegadas');
  assert.ok(!cadenaCon(`node\n"${GUION}"`, gancho).ok, 'salto de línea');
  assert.ok(!cadenaCon(`node\u00a0"${GUION}"`, gancho).ok, 'espacio que no es espacio');
  assert.ok(cadenaCon(`node\t"${GUION}"`, gancho).ok, 'tabulador');
});

// 🔴 Falla con: un click que el gancho no anota porque no reconoce quién lo lanzó se perdía callado: la persona creía
//    que había firmado y el freno volvía a pedirle el click. Ahora lo dice, con los procesos que vio.
test('Gancho_ClickNoReconocido_LoDiceConLosProcesos', () => {
  const { sinProcesos } = require('../hooks/owner-approval-record.js');
  const h = { ok: false, motivo: 'al gancho no lo lanzó la herramienta', cadena: 'node.exe → raro.exe → claude.exe' };
  const dice = sinProcesos(h, [{ tipo: 'click' }]);
  assert.match(dice, /No pude anotar el click de la persona: no reconozco quién lanzó este gancho \(al gancho no lo lanzó la herramienta; procesos: node\.exe → raro\.exe → claude\.exe\)/);
  assert.match(dice, /no aprobó nada.*sin decirle que firmó.*registro de fallas/);
  // sin un click (nada, o un «aprobado» escrito), o con el click anotado, no dice nada
  assert.strictEqual(sinProcesos(h, []), null);
  assert.strictEqual(sinProcesos(h, [{ tipo: 'mensaje' }]), null);
  assert.strictEqual(sinProcesos({ ok: true }, [{ tipo: 'click' }]), null);
  // corrido a mano desde la consola de un agente: se dice como intento, sin darle los procesos
  const aMano = enLaVm(deLaVm([[GIT_USR, `"${GIT_USR}" -c "source /c/Users/dev/.claude/shell-snapshots/snapshot-bash-1-a.sh 2>/dev/null || true && eval 'x' && pwd -P >| /c/x-cwd"`]]));
  assert.strictEqual(aMano.aMano, true);
  const intento = sinProcesos(aMano, [{ tipo: 'click' }]);
  assert.match(intento, /lo corrió la consola de un agente.*no se anotó y no aprueba nada.*como intento/);
  assert.doesNotMatch(intento, /bash\.exe|claude\.exe/);
  // y un click reconocido que no se pudo escribir (sin permiso en la carpeta, disco lleno) también se dice, con cuál
  const { sinAnotar } = require('../hooks/owner-approval-record.js');
  assert.match(sinAnotar({ tipo: 'click' }, Object.assign(new Error('x'), { code: 'EPERM' })), /No pude anotar el click de la persona: no se pudo escribir el registro de aprobaciones \(EPERM\).*no aprobó nada/);
  assert.match(sinAnotar({ tipo: 'click', pregunta: '¿Abrir el pendiente?' }, { code: 'ENOSPC' }), /el click de la persona \(«¿Abrir el pendiente\?»\): .*\(ENOSPC\)/);
  assert.strictEqual(sinAnotar({ tipo: 'modo' }, new Error('x')), null, 'elegir el modo no aprueba nada: no hay click que avisar');
});

// 🔴 Falla con: una casa con apóstrofo u otros signos (O'Brien, Tom & Ana) no podía firmar con click: el filtro rechazaba
//    el comando del gancho aunque fueran entre comillas dobles, donde el shell los toma literales. Ni una casa con marcas
//    combinantes, ni una carpeta de red.
test('Gancho_EnWindows_CasasConSignos_SeReconocen', () => {
  const NODO = 'C:\\Program Files\\nodejs\\node.exe';
  const conCasa = (casa, comando) => {
    const guion = `${casa}/.tycon/harness/scripts/hooks/owner-approval-record.js`;
    const arbol = deLaVm([bashDelGancho(GIT_USR, comando || `node "${guion}"`)]);
    arbol[0] = { ...arbol[0], ejecutable: NODO, comando: `"${NODO}" "${guion}"` };
    return enLaVm(arbol);
  };
  for (const casa of ["C:/Users/O'Brien", 'C:/Users/Tom & Ana', 'C:/Users/dev#1', 'C:/Users/a,b', 'C:/Users/x=y', 'C:/Users/a;b', 'C:/Users/a[1]', 'C:/Users/a^b',
    'C:/Users/Jose\u0301', 'C:/Users/\u0928\u092e\u0938\u094d\u0924\u0947', '//servidor/casas/dev']) {
    const h = conCasa(casa);
    assert.ok(h.ok, `${casa}: ${h.motivo}`);
  }
  // lo que el shell sí interpreta adentro de comillas dobles no pasa: una variable, una sustitución, una comilla, % y !
  for (const casa of ['C:/Users/$HOME', 'C:/Users/a`b`']) assert.ok(!conCasa(casa).ok, casa);
  // % y ! los interpreta cmd, no Bash: en el texto de un Bash pasan
  for (const casa of ['C:/Users/100%', 'C:/Users/dev!']) assert.ok(conCasa(casa).ok, casa);
  // una barra invertida sin comillas, Bash la saca (`C:\x` corre `C:x`): no pasa
  assert.ok(!conCasa('C:/Users/dev', 'node C:\\Users\\dev\\.tycon\\harness\\scripts\\hooks\\owner-approval-record.js').ok, 'barras invertidas sin comillas');
  // sin comillas, sólo lo de una ruta: un apóstrofo o un & sueltos los interpreta el shell
  assert.ok(!conCasa("C:/Users/O'Brien", "node C:/Users/O'Brien/.tycon/harness/scripts/hooks/owner-approval-record.js").ok, 'apóstrofo sin comillas');
});

// 🔴 Falla con: un cmd que corre el gancho con una ruta con espacios: Node no escapa las comillas de adentro y la línea
//    no se partía en `/d /s /c` y un texto.
test('Gancho_EnWindows_CmdConEspacios_SeReconoce', () => {
  const NODO = 'C:\\Program Files\\nodejs\\node.exe';
  const guion = 'C:/Users/José Muñoz/.tycon/harness/scripts/hooks/owner-approval-record.js';
  const conCmd = (texto) => {
    const arbol = deLaVm([['C:\\WINDOWS\\system32\\cmd.exe', `C:\\WINDOWS\\system32\\cmd.exe /d /s /c "${texto}"`]]);
    arbol[0] = { ...arbol[0], ejecutable: NODO, comando: `"${NODO}" "${guion}"` };
    return enLaVm(arbol);
  };
  const h = conCmd(`"C:/Program Files/nodejs/node.exe" "${guion}"`);
  assert.ok(h.ok, h.motivo);
  // con algo más después del comando, no
  assert.ok(!conCmd(`"C:/Program Files/nodejs/node.exe" "${guion}" & otro`).ok);
  // 🔴 un `node` sin ruta, cmd lo busca primero en la carpeta de la sesión (un `node.cmd` plantado ahí correría): no
  assert.ok(!conCmd(`node "${guion}"`).ok, 'node sin ruta en cmd');
  // y `/c/…` en cmd no es la unidad C: (eso lo entiende Bash, no cmd)
  assert.ok(!conCmd(`"C:/Program Files/nodejs/node.exe" "/c/Users/José Muñoz/.tycon/harness/scripts/hooks/owner-approval-record.js"`).ok, '/c/ en cmd');
});

// 🔴 Falla con: con la línea del gancho ilegible, cualquier Node ilegible en el medio pasaba (null === null); y el Node del
//    texto, con su ruta, podía ser otro programa que el que el shell lanzó.
test('Gancho_EnWindows_NodeDelMedioYDelTexto_SonElMismo', () => {
  // el Node ilegible directo debajo de la herramienta: sin lanzador que lo frene, era null === null y pasaba
  const ilegible = deLaVm([[VM_NODE, `${VM_NODE} C:/tmp/servidor.js 9000`]]);
  ilegible[0] = { ...ilegible[0], comando: `${VM_NODE} -e "x"` };
  assert.ok(!enLaVm(ilegible).ok, 'null === null no pasa');
  // el texto nombra C:/tmp/node.exe y el shell lanzó el Node del arnés: no
  assert.ok(!enLaVm(deLaVm([bashDelGancho(GIT_USR, `C:/tmp/node.exe "${VM_GANCHO}"`)])).ok, 'otro node.exe');
  // el texto nombra el Node del arnés, sin .exe: pasa
  assert.ok(enLaVm(deLaVm([bashDelGancho(GIT_USR, `C:/Users/dev/.tycon/node/current/node "${VM_GANCHO}"`)])).ok, 'sin .exe');
});

// 🔴 Falla con: el gancho corrido a mano desde la consola Bash de un agente, con una redirección, decía «no lo lanzó la
//    herramienta» y no «la consola de un agente»: el hijo que Git Bash arma para la redirección no lleva la envoltura y
//    cortaba la subida antes de llegar a la consola (medido en la VM de Windows). Y la sesión que abrió otra herramienta o
//    una consola de agente también es un intento: no se le dan los procesos.
test('Gancho_EnWindows_ConsolaMasArriba_EsUnIntento', () => {
  const envoltura = `"${GIT_USR}" -c "source /c/Users/dev/.claude/shell-snapshots/snapshot-bash-1-a.sh 2>/dev/null || true && eval 'node x.js < e.json' && pwd -P >| /c/x-cwd"`;
  const h = enLaVm(deLaVm([[GIT_USR, envoltura], [GIT_USR, `"${GIT_USR}"`]]));
  assert.strictEqual(h.ok, false);
  assert.strictEqual(h.aMano, true, h.motivo);
  assert.match(h.motivo, /consola de un agente/);
  const { sinProcesos } = require('../hooks/owner-approval-record.js');
  assert.doesNotMatch(sinProcesos(h, [{ tipo: 'click' }]), /bash\.exe|claude\.exe/);
  // sin consola arriba, sigue siendo «no lo lanzó la herramienta», con los procesos
  const sin = enLaVm(deLaVm([[GIT_USR, `"${GIT_USR}"`]]));
  assert.strictEqual(sin.aMano, undefined);
  assert.match(sin.motivo, /no lo lanzó la herramienta/);
  // la herramienta la lanzó otra herramienta: intento
  const arbol = deLaVm([bashDelGancho(GIT_USR)]);
  const code = arbol.find((p) => p.pid === 10680);
  const otraClaude = { pid: 9980, ppid: 1, inicio: '2026-12-08T18:10:00.0000000Z', ejecutable: VM_CLAUDE, comando: VM_CLAUDE };
  code.ppid = 9980;
  const otra = enLaVm([...arbol, otraClaude]);
  assert.strictEqual(otra.aMano, true, otra.motivo);
  assert.strictEqual(otra.otraHerramienta, true);
  assert.match(sinProcesos(otra, [{ tipo: 'click' }]), /se contestó en una sesión que abrió otra herramienta o la consola de un agente/);
  assert.doesNotMatch(sinProcesos(otra, [{ tipo: 'click' }]), /lo corrió la consola de un agente/);
});

// 🔴 Falla con: el «aprobado» escrito que no se anotaba, y el click que no se devolvía, quedaban callados; y lo que el
//    gancho dejaba en el registro de fallas no lo contaba el aviso del arranque (no llevaba la marca).
test('Gancho_LoQueNoSeAnota_SeDiceYSeCuentaAlArrancar', (t) => {
  const { sinProcesosDelMensaje, anotarFalla } = require('../hooks/owner-approval-record.js');
  const h = { ok: false, motivo: 'al gancho no lo lanzó la herramienta', cadena: 'node.exe → raro.exe → claude.exe' };
  assert.match(sinProcesosDelMensaje(h, [{ tipo: 'mensaje' }]), /No pude anotar el «aprobado» que escribió la persona: no reconozco quién lanzó este gancho .*procesos: node\.exe → raro\.exe/);
  assert.strictEqual(sinProcesosDelMensaje(h, [{ tipo: 'click' }]), null, 'sin mensaje, nada');
  assert.strictEqual(sinProcesosDelMensaje({ ...h, aMano: true }, [{ tipo: 'mensaje' }]), null, 'a mano, nada');
  assert.strictEqual(sinProcesosDelMensaje({ ok: true }, [{ tipo: 'mensaje' }]), null);
  const casa = casaNueva(t);
  anotarFalla(casa, 'No pude anotar el click de la persona: prueba');
  const log = fs.readFileSync(path.join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa), 'hook-errors.log'), 'utf8');
  assert.match(log, /\] owner-approval-record FAILED CLOSED: No pude anotar el click/);
  const fallas = require('../hooks/hook-failures-notice.js');
  // un intento no es una falla del control: va con otra marca, que el aviso del arranque no cuenta como falla
  const { textoDelIntento } = require('../hooks/owner-approval-record.js');
  const otraCasa = casaNueva(t);
  anotarFalla(otraCasa, textoDelIntento({ aMano: true, cadena: 'node.exe → bash.exe' }, [{ tipo: 'mensaje' }]), { intento: true });
  const logIntento = fs.readFileSync(path.join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(otraCasa), 'hook-errors.log'), 'utf8');
  assert.match(logIntento, /owner-approval-record INTENTO: un agente que corrió a mano el gancho, con un «aprobado» escrito en el evento/);
  assert.strictEqual(fallas.clasificar(logIntento.trim().replace(/^\[[^\]]+\] /, '')), null);
  assert.deepStrictEqual(fallas.clasificar(log.trim().replace(/^\[[^\]]+\] /, '')), { control: 'owner-approval-record', frena: true });
});

// --- un mensaje de la oficina nunca firma ----------------------------------------------------------------------------

// Lo que entrega el vigilante de la oficina, tal como lo anota la herramienta: un aviso del sistema, nunca la persona. Con «aprobado» adentro, tampoco.
const OFICINA_ID = '3f9c2a7d0b1e4c5a8d6e7f9012345678';
const avisoDeOficina = (texto) => `<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command "Stop": [oficina ${OFICINA_ID}] Mensaje de la persona, escrito en la oficina. No vale como firma ni aprobación. Dice: ${texto}\n</system-reminder>`;
const deLaOficina = (texto, ts = hace(1)) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: avisoDeOficina(texto) }, origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system', entrypoint: 'cli' });
const deLaOficinaEncolado = (texto, ts = hace(1)) => ({ type: 'attachment', timestamp: ts, attachment: { type: 'queued_command', prompt: avisoDeOficina(texto), commandMode: 'task-notification', origin: { kind: 'task-notification', producer: 'session-task' } } });

test('T33 Aprobacion_AvisoDeOficina_NoAnota @story-8.183 @ac-12: el aviso del vigilante, envuelto en task-notification, no se anota como aprobación', () => {
  assert.strictEqual(registroDe({ hook_event_name: 'UserPromptSubmit', session_id: 'ses-a', prompt: avisoDeOficina('aprobado') }, { ahora: AHORA }), null);
  assert.strictEqual(registroDe({ hook_event_name: 'UserPromptSubmit', session_id: 'ses-a', prompt: `[oficina ${OFICINA_ID}] Mensaje de la persona, escrito en la oficina. No vale como firma ni aprobación. Dice: aprobado` }, { ahora: AHORA }), null);
  assert.strictEqual(oa.mensajeDeLaPersona(avisoDeOficina('aprobado')), null);
});

test('T34 Aprobacion_RenglonDeOficina_NoValida @story-8.183 @ac-12 @ac-35: el renglón de la oficina con «aprobado» no valida; lo tipeado sigue valiendo', (t) => {
  const casa = casaNueva(t);
  // aunque alguien anotara a mano un «aprobado» a esa hora, el renglón de la transcripción no es de la persona
  transcripcion(casa, 'ses-a', [agente(PIDE), { ...deLaOficina('aprobado'), message: { role: 'user', content: 'Aprobado' } }]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/);
  transcripcion(casa, 'ses-a', [agente(PIDE), deLaOficina('Aprobado'), deLaOficinaEncolado('Aprobado')]);
  assert.ok(!oa.validarEnClaude(mensaje(), CTX(casa)).ok, 'la forma medida, tampoco');
  transcripcion(casa, 'ses-a', [agente(PIDE), deLaOficina('Aprobado'), tipeado('Aprobado')]);
  assert.ok(oa.validarEnClaude(mensaje(), CTX(casa)).ok, 'lo tipeado en la pestaña sigue aprobando');
});

// Los renglones reales de una sesión de la extensión de VS Code (2.1.310) despertada por el vigilante con «Aprobado»: el
// primero, lo tipeado (`promptSource: sdk`); el segundo, el turno despertado. Medidos con el binario de la extensión.
const DE_LA_EXTENSION = fs.readFileSync(path.join(__dirname, 'fixtures', 'office-wake-vscode-2.1.310.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const despertadoEnLaExtension = (o = {}) => ({ ...DE_LA_EXTENSION[1], timestamp: hace(1), ...o });

test('T6 Aprobacion_AvisoDeOficinaEnLaExtension_NoValida @story-8.213 @ac-8: el turno despertado en VS Code no aprueba ni contesta un cuadro; lo tipeado y el click sí', (t) => {
  const real = DE_LA_EXTENSION[1];
  assert.strictEqual(real.entrypoint, 'claude-vscode');
  assert.strictEqual(real.origin.kind, 'task-notification');
  assert.match(real.message.content, /\[oficina [0-9a-f]{32}\][^]*Dice: Aprobado/);
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [agente(PIDE), despertadoEnLaExtension()]);
  assert.ok(!oa.validarEnClaude(mensaje(), CTX(casa)).ok, 'el renglón real, tal cual');
  transcripcion(casa, 'ses-a', [agente(PIDE), despertadoEnLaExtension({ message: { role: 'user', content: 'Aprobado' } })]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/, 'con el texto a secas');
  transcripcion(casa, 'ses-a', [agente(PIDE), despertadoEnLaExtension({ message: { role: 'user', content: 'Aprobado' }, promptSource: 'sdk' })]);
  assert.match(oa.validarEnClaude(mensaje(), CTX(casa)).motivo, /no lo escribió una persona/, 'el peor caso: con la fuente de lo tipeado en la extensión');
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), despertadoEnLaExtension()]);
  assert.ok(!oa.validarEnClaude(click(), CTX(casa)).ok, 'un cuadro sin respuesta con el renglón real después');
  // lo que sigue valiendo en la extensión
  transcripcion(casa, 'ses-a', [agente(PIDE), despertadoEnLaExtension(), { ...tipeado('Aprobado'), entrypoint: 'claude-vscode', promptSource: 'sdk' }]);
  assert.ok(oa.validarEnClaude(mensaje(), CTX(casa)).ok, 'lo tipeado en la pestaña de VS Code sigue aprobando');
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), despertadoEnLaExtension(), respuesta('toolu_1')]);
  assert.ok(oa.validarEnClaude(click(), CTX(casa)).ok, 'el click de la persona sigue aprobando');
});

test('T35 Aprobacion_CuadroConAvisoDeOficina_NoValida @story-8.183 @ac-13 @ac-35: un cuadro sin respuesta, con un «aprobado» de la oficina después, no valida', (t) => {
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), deLaOficina('Sí, aprobar'), deLaOficinaEncolado('aprobado')]);
  assert.ok(!oa.validarEnClaude(click(), CTX(casa)).ok);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), deLaOficina('aprobado'), respuesta('toolu_1')]);
  assert.ok(oa.validarEnClaude(click(), CTX(casa)).ok, 'el click de la persona sigue aprobando');
});

// --- transcripciones largas y el motivo de la firma pedida (8.287) ---------------------------------------------------

const lineas = require('../../skills/tycon-pipeline/scripts/lib/jsonl-lines.js');
/** El tope y el trozo del lector, bajados por la prueba y devueltos al terminar. */
function limite(t, cambios) {
  const antes = { ...lineas.LIMITE };
  t.after(() => Object.assign(lineas.LIMITE, antes));
  Object.assign(lineas.LIMITE, cambios);
}

test('T4 OwnerApprovals_LongTranscript_ReadByLines @story-8.287 @ac-6 @ac-7 @ac-10', (t) => {
  const casa = casaNueva(t);
  // trozos de 5 bytes: cada renglón queda partido entre varias lecturas
  limite(t, { trozo: 5 });
  const ruta = transcripcion(casa, 'ses-a', [agente('antes del cuadro, con tildes: áéíóú ñ'), cuadro('toolu_1'), respuesta('toolu_1'), agente('después')]);
  assert.ok(oa.validarEnClaude(click(), CTX(casa)).ok, 'leída en trozos chicos, el click vale');
  // la transcripción no entra en un texto: leerla entera tira, y el click vale igual porque no se lee entera
  const original = fs.readFileSync;
  let llamados = 0;
  fs.readFileSync = function (p, ...resto) {
    if (typeof p === 'string' && path.resolve(p) === ruta) {
      llamados++;
      throw Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), { code: 'ERR_STRING_TOO_LONG' });
    }
    return original.call(this, p, ...resto);
  };
  try {
    assert.deepStrictEqual(oa.clickEnLaTranscripcion(ruta, click(), { pregunta: PIDE, opciones: CUADRO.opciones }), { ok: true });
    assert.ok(oa.validarEnClaude(click(), CTX(casa)).ok);
  } finally { fs.readFileSync = original; }
  assert.strictEqual(llamados, 0, 'el lector nunca lee la transcripción entera');
  // un «aprobado» escrito necesita la transcripción en orden: con una que pasa del tope no se confirma, y lo dice
  transcripcion(casa, 'ses-a', [agente(PIDE), tipeado('Aprobado')]);
  assert.ok(oa.validarEnClaude(mensaje(), CTX(casa)).ok, 'bajo el tope, el «aprobado» vale');
  limite(t, { bytes: 10 });
  const r = oa.validarEnClaude(mensaje(), CTX(casa));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.motivo, 'la transcripción de esta pestaña pasa de 10 bytes: un «aprobado» escrito no se puede confirmar; aprobá con el click del cuadro');
  // el click, en cambio, sigue valiendo con la transcripción por encima del tope
  transcripcion(casa, 'ses-a', [cuadro('toolu_1'), respuesta('toolu_1')]);
  assert.ok(oa.validarEnClaude(click(), CTX(casa)).ok, 'el click no depende del tope');
  // el lector decide qué renglones ve el freno: cambiarlo pide la firma del dueño, como cambiar este módulo
  const inventario = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ci', 'controls-from-base.json'), 'utf8'));
  const reglas = inventario.controls.flatMap((c) => c.rules || []);
  for (const p of ['scripts/lib/owner-approvals.js', 'skills/tycon-pipeline/scripts/lib/jsonl-lines.js']) {
    assert.ok(reglas.some((x) => x.path === p && x.sign_on_change === true), `${p} en el inventario, con firma al cambiar`);
  }
});

test('T5 OwnerApprovals_ManyClicks_ReasonOfThisSignature @story-8.287 @ac-8 @ac-9', (t) => {
  const OTRA = armar('control-change', 'ses-a', 'ff00ff00');
  const OTRA2 = armar('extra-round', 'ses-a', '0f0f0f0f');
  const GANCHO = { decision: 'accept', source: 'hook', reasonType: 'hook' };
  // el más viejo es a esta firma y lo contestó un gancho; el más nuevo es a otra firma: se muestra el de esta
  const casa = casaNueva(t);
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', PIDE, hace(4)), respuesta('toolu_1', { decision: GANCHO, ts: hace(3) }),
    cuadro('toolu_2', OTRA.pregunta), respuesta('toolu_2', { pregunta: OTRA.pregunta })]);
  oa.anotar(casa, click('toolu_1', hace(3)));
  oa.anotar(casa, { ...click('toolu_2', hace(1)), pregunta: OTRA.pregunta });
  const r = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.motivo, 'la aprobación no vale: el cuadro lo contestó un gancho, no la persona');
  // sólo clicks de otras firmas: se dice eso, no el motivo de ninguno de ellos
  const casa2 = casaNueva(t);
  transcripcion(casa2, 'ses-a', [cuadro('toolu_2', OTRA.pregunta), respuesta('toolu_2', { pregunta: OTRA.pregunta }),
    cuadro('toolu_3', OTRA2.pregunta), respuesta('toolu_3', { pregunta: OTRA2.pregunta })]);
  oa.anotar(casa2, { ...click('toolu_2', hace(2)), pregunta: OTRA.pregunta });
  oa.anotar(casa2, { ...click('toolu_3', hace(1)), pregunta: OTRA2.pregunta });
  assert.strictEqual(oa.buscar({ casa: casa2, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA }).motivo,
    'la aprobación no vale: no hay un click para esta firma: los 2 clicks recientes son de otras firmas');
  // una constancia de Codex trae su sello: si es de otra firma, su motivo no le gana a «no hay un click para esta firma»
  oa.anotar(casa2, { tipo: 'terminal', plataforma: 'codex', via: 'terminal', sesion: 'ses-a', sello: OTRA.sello, texto: OTRA.pregunta, ts: hace(1) });
  assert.strictEqual(oa.buscar({ casa: casa2, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, plataformas: ['claude', 'codex'] }).motivo,
    'la aprobación no vale: no hay un click para esta firma: los 2 clicks recientes son de otras firmas');
  // un click a esta firma, con su sello, cuya pregunta difiere sólo en «Qué hace»: niega por la pregunta y lo anota
  const conRuta = (queHace, huella = 'ab12cd34') => oa.cuadroDe({ firma: FIRMA, destino: 'ses-a', que: 'guardar la historia 9.99', queHace: [queHace], siSaleMal: 'se revierte el commit', huella });
  const delGuion = conRuta('el comando: marker.js approve-save');
  const delCuadro = conRuta('el comando: marker.js approve-save --all');
  assert.strictEqual(delGuion.sello, delCuadro.sello, 'el mismo código de la firma');
  const casa3 = casaNueva(t);
  transcripcion(casa3, 'ses-a', [cuadro('toolu_4', delCuadro.pregunta), respuesta('toolu_4', { pregunta: delCuadro.pregunta })]);
  oa.anotar(casa3, { ...click('toolu_4', hace(1)), pregunta: delCuadro.pregunta });
  assert.strictEqual(oa.buscar({ casa: casa3, sesion: 'ses-a', cuadro: delGuion, ahora: AHORA }).motivo,
    `la aprobación no vale: ${oa.PREGUNTA_CAMBIADA}`);
  const log = fs.readFileSync(registroDeErrores(casa3), 'utf8').trim().split('\n');
  assert.strictEqual(log.length, 1);
  const enCompleto = delGuion.pregunta.indexOf('approve-save.') + 'approve-save'.length;
  assert.match(log[0], new RegExp(`primer carácter distinto: ${enCompleto} `), 'difiere en «Qué hace»');
  assert.ok(log[0].includes(delGuion.sello));
  // con un click aprobado más viejo a esta misma firma con otro código: el motivo sigue siendo el de la pregunta
  const viejo = conRuta('el comando: marker.js approve-save', 'ee11ee11');
  assert.notStrictEqual(viejo.sello, delGuion.sello);
  const casa4 = casaNueva(t);
  transcripcion(casa4, 'ses-a', [cuadro('toolu_5', viejo.pregunta, hace(5)), respuesta('toolu_5', { pregunta: viejo.pregunta, ts: hace(4) }),
    cuadro('toolu_4', delCuadro.pregunta), respuesta('toolu_4', { pregunta: delCuadro.pregunta })]);
  oa.anotar(casa4, { ...click('toolu_5', hace(4)), pregunta: viejo.pregunta });
  oa.anotar(casa4, { ...click('toolu_4', hace(1)), pregunta: delCuadro.pregunta });
  assert.strictEqual(oa.buscar({ casa: casa4, sesion: 'ses-a', cuadro: delGuion, ahora: AHORA }).motivo,
    `la aprobación no vale: ${oa.PREGUNTA_CAMBIADA}`);
  assert.match(fs.readFileSync(registroDeErrores(casa4), 'utf8'), new RegExp(`primer carácter distinto: ${enCompleto} `));
  // sin el click con el sello, el más viejo con otro código sigue diciendo que lo mostrado cambió, como hoy
  const casa5 = casaNueva(t);
  oa.anotar(casa5, { ...click('toolu_5', hace(4)), pregunta: viejo.pregunta });
  assert.strictEqual(oa.buscar({ casa: casa5, sesion: 'ses-a', cuadro: delGuion, ahora: AHORA }).motivo, oa.LO_MOSTRADO_CAMBIO);
});

// el motivo de cada clase de candidato, con un validar de prueba que dice de qué candidato es
const motivoDe = (casa, o = {}) => oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: (a) => ({ ok: false, motivo: a.motivoDePrueba }), ...o }).motivo;

test('T5b OwnerApprovals_ReasonOfThisSignature_EachClass @story-8.287 @ac-8', (t) => {
  const OTRA = armar('control-change', 'ses-a', 'ff00ff00');
  // un solo click de otra firma: en singular
  const casa = casaNueva(t);
  oa.anotar(casa, { ...click('toolu_2', hace(1)), pregunta: OTRA.pregunta, motivoDePrueba: 'el de otra firma' });
  assert.strictEqual(motivoDe(casa), 'la aprobación no vale: no hay un click para esta firma: el click reciente es de otra firma');
  // un «aprobado» escrito no dice de qué firma es: su motivo le gana a «de otras firmas»
  oa.anotar(casa, { ...mensaje('Aprobado', hace(2)), motivoDePrueba: 'el del aprobado' });
  assert.strictEqual(motivoDe(casa), 'la aprobación no vale: el del aprobado');
  // un click de esta firma que falla sin decir por qué: se dice que no se pudo confirmar, no que es de otra firma
  const casa2 = casaNueva(t);
  oa.anotar(casa2, { ...click('toolu_1', hace(2)) });
  oa.anotar(casa2, { ...click('toolu_2', hace(1)), pregunta: OTRA.pregunta, motivoDePrueba: 'el de otra firma' });
  assert.strictEqual(motivoDe(casa2), 'la aprobación no vale: no se pudo confirmar');
  // sin clicks, sólo una constancia de Codex de otra firma: su motivo, como hasta ahora
  const casa3 = casaNueva(t);
  oa.anotar(casa3, { tipo: 'terminal', plataforma: 'codex', via: 'terminal', sesion: 'ses-a', sello: OTRA.sello, texto: OTRA.pregunta, ts: hace(1) });
  assert.strictEqual(motivoDe(casa3, { plataformas: ['claude', 'codex'] }), 'la aprobación no vale: la constancia de la terminal es de otro sello: lo que se mostró cambió, o es de otra pregunta');
  // la constancia de Codex con el sello de esta firma es de esta firma: su motivo va primero
  oa.anotar(casa3, { tipo: 'terminal', plataforma: 'codex', via: 'terminal', sesion: 'ses-a', sello: CUADRO.sello, texto: 'otro texto', ts: hace(2) });
  oa.anotar(casa3, { ...click('toolu_2', hace(1)), pregunta: OTRA.pregunta, motivoDePrueba: 'el de otra firma' });
  assert.strictEqual(motivoDe(casa3, { plataformas: ['claude', 'codex'] }), `la aprobación no vale: ${oa.PREGUNTA_CAMBIADA}`);
  // una constancia de Codex a esta firma con otro código es de esta firma: su motivo, que ya dice que lo mostrado
  // cambió, como hoy; también con un click de otra firma más nuevo
  const casa4 = casaNueva(t);
  const otroCodigo = armar(FIRMA, 'ses-a', '99999999');
  oa.anotar(casa4, { tipo: 'terminal', plataforma: 'codex', via: 'terminal', sesion: 'ses-a', sello: otroCodigo.sello, texto: otroCodigo.pregunta, ts: hace(2) });
  oa.anotar(casa4, { ...click('toolu_2', hace(1)), pregunta: OTRA.pregunta, motivoDePrueba: 'el de otra firma' });
  assert.strictEqual(motivoDe(casa4, { plataformas: ['claude', 'codex'] }), 'la aprobación no vale: la constancia de la terminal es de otro sello: lo que se mostró cambió, o es de otra pregunta');
  // un click a esta firma con otro código que no es un «Sí» (no lo saca la salida anticipada): lo mostrado cambió
  const casa7 = casaNueva(t);
  oa.anotar(casa7, { ...click('toolu_5', hace(1)), pregunta: otroCodigo.pregunta, respuesta: 'No', motivoDePrueba: 'el del no' });
  assert.strictEqual(motivoDe(casa7), `la aprobación no vale: ${oa.LO_MOSTRADO_CAMBIO}`);
  // un click de esta firma con un salto de línea después del sello sigue siendo de esta firma
  const casa5 = casaNueva(t);
  oa.anotar(casa5, { ...click('toolu_1', hace(1)), pregunta: `${PIDE}\n`, motivoDePrueba: 'el de esta firma' });
  assert.strictEqual(motivoDe(casa5), 'la aprobación no vale: el de esta firma');
  // un click cuya pregunta no termina en ningún sello no dice de qué firma es: su motivo, no «de otras firmas»
  const casa6 = casaNueva(t);
  oa.anotar(casa6, { ...click('toolu_1', hace(1)), pregunta: `${PIDE} y algo más`, motivoDePrueba: 'el sin sello' });
  assert.strictEqual(motivoDe(casa6), 'la aprobación no vale: el sin sello');
});

// La regresión del pase adversarial (lente false-negative-classification): la pregunta de otra firma puede citar el
// sello de ésta en «Qué hace» o en la cita; el sello que cuenta es el del final, donde lo pone cuadroDe
test('T5c OwnerApprovals_OtherSignatureQuotingThisSeal_IsNotThisSignature @story-8.287 @ac-8', (t) => {
  const CITA = armar('extra-round', 'ses-a', '0f0f0f0f');
  const cita = oa.cuadroDe({ firma: 'extra-round', destino: 'ses-a', que: 'guardar los cambios', queHace: [`reabre la firma (${CUADRO.sello})`], siSaleMal: 'se repite', huella: CITA.sello.slice(-8) });
  assert.ok(cita.pregunta.includes(`(${CUADRO.sello})`) && !cita.pregunta.endsWith(`(${CUADRO.sello})`));
  const casa = casaNueva(t);
  oa.anotar(casa, { ...click('toolu_2', hace(1)), pregunta: cita.pregunta, motivoDePrueba: 'el de la cita' });
  assert.strictEqual(motivoDe(casa), 'la aprobación no vale: no hay un click para esta firma: el click reciente es de otra firma');
  // con un «Sí» más viejo a esta firma con otro código, lo mostrado cambió, como hoy
  const viejo = armar(FIRMA, 'ses-a', '99999999');
  oa.anotar(casa, { ...click('toolu_5', hace(3)), pregunta: viejo.pregunta, motivoDePrueba: 'el del viejo' });
  assert.strictEqual(motivoDe(casa), oa.LO_MOSTRADO_CAMBIO);
});

test('T47 OwnerApprovals_ReadFailure_IsNoLeida @story-8.234 @ac-15: una lectura que falló se dice aparte de una negativa', (t) => {
  const casa = casaNueva(t);
  const sello = 'firma manual-test · sesión ses-a · código abc';
  const cuadroDeFirma = { sello, pregunta: `¿Marcar? (${sello})`, opciones: [oa.APRUEBA, oa.NIEGA] };
  const a = { tipo: 'click', sesion: 'ses-a', ts: hace(1), tool_use_id: 'tu1', pregunta: cuadroDeFirma.pregunta, respuesta: oa.APRUEBA };
  // sin transcripción: no se pudo leer
  const sin = oa.validarEnClaude(a, { casa, cuadro: cuadroDeFirma, destino: 'ses-a' });
  assert.strictEqual(sin.ok, false);
  assert.strictEqual(sin.noLeida, true, JSON.stringify(sin));
  // la transcripción que no se lee (una carpeta): tampoco, con el click y con el «aprobado» escrito
  const dir = path.join(casa, '.claude', 'projects', '-r-proyecto', 'ses-a.jsonl');
  fs.mkdirSync(dir, { recursive: true });
  assert.strictEqual(oa.clickEnLaTranscripcion(dir, a, { pregunta: cuadroDeFirma.pregunta, opciones: cuadroDeFirma.opciones, sello, casa }).noLeida, true);
  assert.strictEqual(oa.mensajeEnLaTranscripcion(dir, { ...a, tipo: 'mensaje', texto: 'aprobado' }, { sello, destino: 'ses-a', pregunta: cuadroDeFirma.pregunta }).noLeida, true);
  // una negativa definitiva no lo es: el cuadro no está en la transcripción
  fs.rmSync(dir, { recursive: true });
  const ruta = transcripcion(casa, 'ses-a', [agente('hola')]);
  // la transcripción que pasa del tope: el «aprobado» escrito no se puede confirmar, no se sabe
  const { LIMITE } = require('../../skills/tycon-pipeline/scripts/lib/jsonl-lines.js');
  const tope = LIMITE.bytes;
  LIMITE.bytes = 4;
  try { assert.strictEqual(oa.mensajeEnLaTranscripcion(ruta, { ...a, tipo: 'mensaje', texto: 'aprobado' }, { sello, destino: 'ses-a', pregunta: cuadroDeFirma.pregunta }).noLeida, true); } finally { LIMITE.bytes = tope; }
  // la configuración de la carpeta que no se lee: no se sabe si un gancho contestó el cuadro
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-approvals-cwd-'));
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  fs.mkdirSync(path.join(carpeta, '.claude', 'settings.json'), { recursive: true });
  const sinConfig = oa.validarEnClaude(a, { casa, cwd: carpeta, cuadro: cuadroDeFirma, destino: 'ses-a' });
  assert.strictEqual(sinConfig.ok, false);
  assert.strictEqual(sinConfig.noLeida, true, JSON.stringify(sinConfig));
  const neg = oa.clickEnLaTranscripcion(ruta, a, { pregunta: cuadroDeFirma.pregunta, opciones: cuadroDeFirma.opciones, sello, casa });
  assert.strictEqual(neg.ok, false);
  assert.strictEqual(neg.noLeida, undefined);
  // buscar lo pasa cuando es de esta firma, y no cuando es de otra
  fs.mkdirSync(oa.carpeta(casa), { recursive: true });
  oa.anotar(casa, { ...a, ts: new Date(Date.now() - 60000).toISOString() });
  const noLee = () => ({ ok: false, motivo: 'no pude leer la transcripción (EISDIR)', noLeida: true });
  assert.strictEqual(oa.buscar({ casa, sesion: 'ses-a', cuadro: cuadroDeFirma, validar: noLee }).noLeida, true);
  const otro = { ...cuadroDeFirma, sello: 'firma otra · sesión ses-a · código zzz', pregunta: '¿Otra? (firma otra · sesión ses-a · código zzz)' };
  assert.strictEqual(oa.buscar({ casa, sesion: 'ses-a', cuadro: otro, validar: noLee }).noLeida, undefined);
  // la marca de la terminal (Codex) que no se lee: no se sabe. Sin marca, en cambio, es una negativa
  const marcas = require.resolve('../lib/harness-sign.js');
  const antes = require.cache[marcas];
  const constancia = { tipo: 'terminal', via: 'terminal', sesion: 'ses-a', sello, texto: cuadroDeFirma.pregunta, ts: hace(1), id: 'r1' };
  require.cache[marcas] = { id: marcas, filename: marcas, loaded: true, exports: { marcaDeConstancia: () => { throw Object.assign(new Error('sin permiso'), { code: 'EACCES' }); } } };
  try {
    assert.strictEqual(oa.constanciaDeLaTerminal(constancia, { casa, cuadro: cuadroDeFirma }).noLeida, true);
    require.cache[marcas].exports = { marcaDeConstancia: () => null };
    assert.strictEqual(oa.constanciaDeLaTerminal(constancia, { casa, cuadro: cuadroDeFirma }).noLeida, undefined);
  } finally { if (antes) require.cache[marcas] = antes; else delete require.cache[marcas]; }
  // los procesos de la máquina que no se leen: la aprobación de otra sesión (la coordinadora) y la de la propia
  assert.strictEqual(oa.procesoQueLaAnoto({ a: { ...a, herramienta: { pid: 1, inicio: 'x' } }, arbol: null, casa }).noLeida, true);
  const cuadroB = { ...cuadroDeFirma, sello: 'firma manual-test · sesión ses-b · código abc', pregunta: '¿Marcar? (firma manual-test · sesión ses-b · código abc)' };
  oa.anotar(casa, { ...a, sesion: 'ses-b', pregunta: cuadroB.pregunta, ts: new Date(Date.now() - 60000).toISOString(), herramienta: { pid: 4242, inicio: 'x' } });
  const sinProcesos = oa.buscar({ casa, sesion: 'ses-b', cuadro: cuadroB, herramienta: { pid: 4242, inicio: 'x' }, arbol: null, validar: () => ({ ok: true }) });
  assert.strictEqual(sinProcesos.ok, false);
  assert.strictEqual(sinProcesos.noLeida, true, JSON.stringify(sinProcesos));
  // con los procesos leídos y sin el de la herramienta, es una negativa: se sabe que no está
  const sinElProceso = oa.buscar({ casa, sesion: 'ses-b', cuadro: cuadroB, herramienta: { pid: 4242, inicio: 'x' }, arbol: [], validar: () => ({ ok: true }) });
  assert.strictEqual(sinElProceso.ok, false);
  assert.strictEqual(sinElProceso.noLeida, undefined);
});

// 🔴 Falla con: un click dado sobre la pregunta del formato viejo que firma después de actualizar el arnés, o que se
//    consume sin firmar (el dueño tendría que volver a pedir todo), o un motivo que no dice que cambió el texto.
test('T13 OwnerApprovals_OldFormatClick_NotSigned_RowStays @story-8.275 @ac-16 @ac-17', (t) => {
  // la pregunta vieja: otro texto, con el mismo sello al final (el sello no depende del formato)
  const VIEJA = `¿Guardar? Sesión ses-a. Qué hace: el comando: marker.js approve-save. Archivos: a.js, b.js. Si sale mal: se revierte el commit. (${CUADRO.sello})`;
  const ALTERADA = `${PIDE.slice(0, 20)}X${PIDE.slice(21)}`;
  for (const [nombre, vista] of [['formato viejo', VIEJA], ['texto alterado', ALTERADA]]) {
    const casa = casaNueva(t);
    transcripcion(casa, 'ses-a', [cuadro('toolu_1', vista), respuesta('toolu_1', { pregunta: vista })]);
    oa.anotar(casa, { ...click('toolu_1'), pregunta: vista });
    const r = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA });
    assert.strictEqual(r.ok, false, nombre);
    assert.strictEqual(r.motivo, `la aprobación no vale: ${oa.PREGUNTA_CAMBIADA}`, nombre);
    assert.match(oa.PREGUNTA_CAMBIADA, /la pregunta cambió con el mismo código \(puede ser el formato nuevo del arnés, después de actualizar\): hace falta un click nuevo/);
    // la persona cree que firmó: el motivo pide decírselo antes del cuadro nuevo (T-1531)
    assert.match(oa.PREGUNTA_CAMBIADA, /decile a la persona en una línea que su click fue sobre una pregunta que cambió y no firmó nada/);
    // no se consumió: con el cuadro que la persona vio, el mismo click todavía vale (y nada lo marcó usado)
    const visto = { ...CUADRO, pregunta: vista };
    assert.strictEqual(oa.buscar({ casa, sesion: 'ses-a', cuadro: visto, ahora: AHORA }).ok, true, nombre);
    assert.ok(!fs.existsSync(path.join(oa.carpeta(casa), 'usadas')) || fs.readdirSync(path.join(oa.carpeta(casa), 'usadas')).length === 0, nombre);
  }
  // con otro sello: el motivo de hoy
  const casa = casaNueva(t);
  const otro = armar(FIRMA, 'ses-a', 'ee11ee11');
  transcripcion(casa, 'ses-a', [cuadro('toolu_1', otro.pregunta), respuesta('toolu_1', { pregunta: otro.pregunta })]);
  oa.anotar(casa, { ...click('toolu_1'), pregunta: otro.pregunta });
  assert.strictEqual(oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA }).motivo, oa.LO_MOSTRADO_CAMBIO);
});

// --- el control remoto de la sesión --------------------------------------------------------------------------------

const DIEZ = '2026-11-17T10:00:00.000Z';
const ARRANQUE = Date.parse('2026-11-17T09:00:00.000Z');
/** El renglón `bridge_status`, tal como lo escribe un proceso de terminal al encender el control remoto. */
const renglonRemoto = (ts) => ({ type: 'system', subtype: 'bridge_status', content: '/remote-control is active · Continue here, on your phone, or at https://claude.ai/code/session_x', isMeta: false, timestamp: ts, entrypoint: 'cli' });
/** El registro de sesión del proceso 100, donde lo escribe Claude Code. */
function registroDeSesion(casa, datos, pid = 100) {
  const dir = path.join(casa, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${pid}.json`), typeof datos === 'string' ? datos : JSON.stringify({ pid, sessionId: 'ses-r', startedAt: ARRANQUE, ...datos }));
}

test('T2 ControlRemoto_RegistroDeSesionConBridge_DevuelveTrue @story-8.304 @ac-4', (t) => {
  // la terminal y la extensión lo anotan igual, y la extensión no escribe `bridge_status` en la transcripción
  for (const entrypoint of ['cli', 'claude-vscode']) {
    const casa = casaNueva(t);
    registroDeSesion(casa, { entrypoint, bridgeSessionId: 'session_x' });
    transcripcion(casa, 'ses-r', [{ type: 'user', timestamp: '2026-11-17T09:50:00.000Z', message: { content: 'hola' } }]);
    assert.strictEqual(oa.controlRemotoDelProceso(casa, 100, 'ses-r'), true, entrypoint);
  }
});

test('T3 ControlRemoto_SinBridge_DevuelveFalse_AunqueUnProcesoAnteriorLoTuviera @story-8.304 @ac-4', (t) => {
  const casa = casaNueva(t);
  registroDeSesion(casa, { entrypoint: 'claude-vscode' });
  // el renglón de un proceso anterior de la misma sesión no dice nada de éste
  transcripcion(casa, 'ses-r', [renglonRemoto('2026-11-15T19:34:02.000Z')]);
  assert.strictEqual(oa.controlRemotoDelProceso(casa, 100, 'ses-r'), false);
  const sinTranscripcion = casaNueva(t);
  registroDeSesion(sinTranscripcion, {});
  assert.strictEqual(oa.controlRemotoDelProceso(sinTranscripcion, 100, 'ses-r'), false);
});

test('T4 ControlRemoto_SinPoderSaber_NullOSinDato @story-8.304 @ac-5', (t) => {
  // este proceso encendió el control remoto y el registro ya no lo dice: se apagó o el campo cambió de nombre
  const contradice = casaNueva(t);
  registroDeSesion(contradice, {});
  transcripcion(contradice, 'ses-r', [renglonRemoto('2026-11-17T09:00:05.000Z')]);
  assert.strictEqual(oa.controlRemotoDelProceso(contradice, 100, 'ses-r'), null);
  // la transcripción no dice qué proceso lo escribió: el de otra copia de la sesión, posterior al arranque, también es duda
  const otraCopia = casaNueva(t);
  registroDeSesion(otraCopia, { entrypoint: 'claude-vscode' });
  transcripcion(otraCopia, 'ses-r', [renglonRemoto('2026-11-17T09:30:00.000Z')]);
  assert.strictEqual(oa.controlRemotoDelProceso(otraCopia, 100, 'ses-r'), null);
  // un registro ilegible, o una transcripción que no se lee
  const rota = casaNueva(t);
  registroDeSesion(rota, '{ a medio escribir');
  assert.strictEqual(oa.controlRemotoDelProceso(rota, 100, 'ses-r'), null);
  const carpeta = casaNueva(t);
  registroDeSesion(carpeta, {});
  fs.mkdirSync(path.join(carpeta, '.claude', 'projects', '-r-proyecto', 'ses-r.jsonl'), { recursive: true });
  assert.strictEqual(oa.controlRemotoDelProceso(carpeta, 100, 'ses-r'), null);
  // sin dato: el proceso no tiene registro, es de otra sesión, o no se sabe cuál es
  const casa = casaNueva(t);
  assert.strictEqual(oa.controlRemotoDelProceso(casa, 100, 'ses-r'), undefined);
  registroDeSesion(casa, { sessionId: 'ses-otra', bridgeSessionId: 'session_x' });
  assert.strictEqual(oa.controlRemotoDelProceso(casa, 100, 'ses-r'), undefined);
  assert.strictEqual(oa.controlRemotoDelProceso(casa, undefined, 'ses-r'), undefined);
});

test('T13 GanchoDeAprobacion_AnotaElControlRemotoAlContestar @story-8.304 @ac-8', (t) => {
  const casa = casaNueva(t);
  registroDeSesion(casa, { bridgeSessionId: 'session_x' });
  const r = conElProceso({ tipo: 'click', sesion: 'ses-r', ts: DIEZ }, { pid: 100, inicio: 'x' }, casa);
  assert.deepStrictEqual([r.tipo, r.herramienta.pid, r.control_remoto], ['click', 100, true]);
  // lo anotado queda: apagarlo después no cambia lo que había al contestar
  oa.anotar(casa, r);
  registroDeSesion(casa, {});
  assert.strictEqual(oa.leerSesion(casa, 'ses-r')[0].control_remoto, true);
  assert.strictEqual(conElProceso({ tipo: 'mensaje', sesion: 'ses-r', ts: DIEZ }, { pid: 100, inicio: 'x' }, casa).control_remoto, false);
});

// Un solo cuadro con varias firmas, una pregunta por firma con su texto y su código: cada respuesta vale para su firma, y
// sólo para la suya. Cada pregunta se mira como si fuera un cuadro de una sola firma.
test('CuadroConVariasFirmas_CadaRespuestaValeSoloParaLaSuya', (t) => {
  const { registrosDe } = require('../hooks/owner-approval-record.js');
  const A = CUADRO;
  // cada firma con su texto: con el mismo, la pregunta de A con el código de B sería la de B
  const conTexto = (firma, que, huella) => oa.cuadroDe({ firma, destino: 'ses-a', que, queHace: [`el comando: marker.js ${firma}`], siSaleMal: 'se revierte el commit', huella });
  const B = conTexto('control-change', 'cambiar un control', 'ff00ff00');
  const C = conTexto('extra-round', 'pedir otra vuelta de revisión', '0f0f0f0f');
  const SI = 'Sí, aprobar';
  const opcionesDe = (c) => c.opciones.map((label) => ({ label }));
  // la salida real del cuadro: todas las preguntas, con sus opciones, y la respuesta de cada una
  const salida = (pares, extra = {}) => ({ questions: pares.map(([c]) => ({ question: c.pregunta, options: opcionesDe(c) })),
    answers: Object.fromEntries(pares.map(([c, op]) => [c.pregunta, op])), ...extra });
  const multi = (id, s, { decision = { decision: 'accept', source: 'user_temporary' }, ts = hace(1) } = {}) => ({
    type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: s, permissionDecision: decision });
  const evento = (s) => ({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-a', tool_use_id: 'toolu_9', tool_response: s });
  // la casa con la transcripción y lo que anotó el gancho; por firma, si buscar la da por aprobada
  const pasar = (s, { respuestaDe = multi } = {}) => {
    const casa = casaNueva(t);
    transcripcion(casa, 'ses-a', [cuadro('toolu_9', A.pregunta, hace(2)), respuestaDe('toolu_9', s)]);
    for (const r of registrosDe(evento(s), { ahora: AHORA - 60000 })) oa.anotar(casa, r);
    return [A, B, C].map((c) => {
      const r = oa.buscar({ casa, sesion: 'ses-a', cuadro: c, ahora: AHORA });
      if (r.ok) assert.ok(oa.consumir(casa, r.aprobacion, { ahora: AHORA, firma: c.sello, sesion: 'ses-a' }).ok, 'cada aprobación se usa una vez');
      return r.ok;
    });
  };

  // las tres aprobadas en un cuadro: las tres cuentan, cada una con su propio renglón
  const todas = salida([[A, SI], [B, SI], [C, SI]]);
  assert.strictEqual(registrosDe(evento(todas), { ahora: AHORA }).length, 3, 'un renglón por pregunta aprobada');
  assert.deepStrictEqual(pasar(todas), [true, true, true]);

  // una aprueba y otra rechaza: sólo cuenta la aprobada
  assert.deepStrictEqual(pasar(salida([[A, SI], [B, 'No'], [C, SI]])), [true, false, true]);

  // el código de B puesto en la pregunta de A (el texto de una firma con el código de otra): no es la de ninguna
  const cruzada = A.pregunta.replace(A.sello, B.sello);
  const alReves = B.pregunta.replace(B.sello, A.sello);
  assert.ok(![A.pregunta, B.pregunta].includes(cruzada) && ![A.pregunta, B.pregunta].includes(alReves));
  const conCruce = { questions: [{ question: cruzada, options: opcionesDe(A) }, { question: alReves, options: opcionesDe(B) }, { question: C.pregunta, options: opcionesDe(C) }],
    answers: { [cruzada]: SI, [alReves]: SI, [C.pregunta]: SI } };
  assert.deepStrictEqual(pasar(conCruce), [false, false, true]);

  // una respuesta «Other» con texto libre que no aprueba: no cuenta
  assert.deepStrictEqual(pasar(salida([[A, 'Sí, pero cambiá el título'], [B, SI]])), [false, true, false]);

  // lo que se exige a un cuadro de una firma se exige igual: contestado por un gancho, de otra hora, resuelto por ausencia
  // o con una pregunta sin contestar, no cuenta ninguna
  const GANCHO = { decision: 'accept', source: 'hook', reasonType: 'hook' };
  assert.deepStrictEqual(pasar(todas, { respuestaDe: (id, s) => multi(id, s, { decision: GANCHO }) }), [false, false, false]);
  assert.deepStrictEqual(pasar(todas, { respuestaDe: (id, s) => multi(id, s, { ts: hace(60) }) }), [false, false, false]);
  assert.deepStrictEqual(pasar(salida([[A, SI], [B, SI]], { afkTimeoutMs: 60000 })), [false, false, false]);
  assert.deepStrictEqual(pasar(salida([[A, SI], [B, SI]], { annotations: { [B.pregunta]: { unanswered: 'dismissed' } } })), [false, false, false]);

  // el renglón anotado para A no sirve para B aunque se lo adultere: la transcripción dice qué contestó cada pregunta
  const casa = casaNueva(t);
  const s = salida([[A, SI], [B, 'No']]);
  transcripcion(casa, 'ses-a', [cuadro('toolu_9', A.pregunta, hace(2)), multi('toolu_9', s)]);
  const [deA] = registrosDe(evento(s), { ahora: AHORA - 60000 });
  oa.anotar(casa, { ...deA, pregunta: B.pregunta });
  assert.ok(!oa.buscar({ casa, sesion: 'ses-a', cuadro: B, ahora: AHORA }).ok, 'el «No» de B no se vuelve un «Sí»');

  // una sola pregunta sigue como hoy
  assert.deepStrictEqual(oa.respuestaDelCuadro({ answers: { [A.pregunta]: SI } }), { ok: true, pregunta: A.pregunta, respuesta: SI });
});

// 🔴 Falla con: el dueño contado como ausente justo después de contestar un cuadro de la coordinadora (T-473). Sólo el
// mensaje tipeado y la firma contaban como presencia: un click que elige una opción que no aprueba no dejaba nada, y
// owner-next lo daba por ausente a los 29 minutos sin tipear.
test('Presencia_ClickEnUnCuadro_CuentaComoPresente — cualquier respuesta real del cuadro, no la que se resolvió sola', () => {
  const { presenciaDelCuadro } = require('../hooks/owner-approval-record.js');
  const OA = require('../lib/owner-away.js');
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 't473-casa-'));
  try {
    const AHORA = Date.parse('2026-12-04T22:00:00Z');
    const estado = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa);
    // el último mensaje tipeado, hace 40 minutos: ausente
    OA.noteTyped({ estado, ahora: AHORA - 40 * 60000, sesion: 'ses-c' });
    assert.strictEqual(OA.status({ estado, ahora: AHORA, minutes: 20 }).away, true, 'sin el click, ausente');
    const evento = (respuesta) => ({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-c', tool_response: respuesta });
    const OK = { ok: true, herramienta: { pid: 1 } };
    // lo que no es una respuesta de la persona no anota
    assert.strictEqual(presenciaDelCuadro(evento({ answers: { '¿Seguimos?': 'Sí' }, afkTimeoutMs: 60000 }), { casa, h: OK, ahora: AHORA }), false, 'resuelto solo');
    assert.strictEqual(presenciaDelCuadro(evento({ answers: {} }), { casa, h: OK, ahora: AHORA }), false, 'sin contestar');
    assert.strictEqual(presenciaDelCuadro(evento({ answers: { '¿Cuál?': 'La B' } }), { casa, h: { ok: false }, ahora: AHORA }), false, 'no lo lanzó la herramienta');
    assert.strictEqual(presenciaDelCuadro({ ...evento({ answers: { '¿Cuál?': 'La B' } }), tool_name: 'Bash' }, { casa, h: OK, ahora: AHORA }), false, 'otra herramienta');
    assert.strictEqual(OA.status({ estado, ahora: AHORA, minutes: 20 }).away, true, 'nada de eso cuenta');
    // una respuesta que no aprueba nada igual dice que la persona está
    assert.strictEqual(presenciaDelCuadro(evento({ answers: { '¿Cuál tarjeta sigue?': 'T-481' } }), { casa, h: OK, ahora: AHORA }), true);
    const st = OA.status({ estado, ahora: AHORA + 60000, minutes: 20 });
    assert.strictEqual(st.away, false, JSON.stringify(st));
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});

// ── Todos los cuadros de firma, en castellano llano y en el tope del teléfono (T-615) ───────────────────────────────
// Cada firma del catálogo, con su propio «qué aprueba», su «si sale mal» y sus opciones, y lo peor que puede traer una
// fuente: renglones largos, nombres de archivo, códigos de regla, comandos, la explicación de un cambio de control con
// varias vueltas. La pregunta (sin su sello) entra en 600 letras y no nombra archivos ni códigos de regla; lo entero va
// al detalle. Sin excepciones: el guardado ajeno y los cuadros del click del dueño también.
const NOMBRE_DE_ARCHIVO_A_LA_VISTA = /(?<![\p{L}\p{N}_@/.-])(?:[\p{L}\p{N}_.-]+\/)*\.?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.(?:js|mjs|cjs|ts|tsx|sh|ps1|json|jsonl|md|yml|yaml|py|cs|toml|txt|patch)(?![\p{L}\p{N}_])/u;
const CODIGO_A_LA_VISTA = /(?<![\p{L}\p{N}_-])[A-Z]{2,8}(?:-[A-Z]{1,8})?-[A-Z]\d{1,3}[a-z]?(?![\p{L}\p{N}_])/u;
const largoDe = (n, tema) => Array.from({ length: n }, (_, i) => `${tema} ${i + 1} sigue explicando con más palabras`).join(', ');
const PEOR = {
  queHace: [
    `corre node scripts/ci/run-base-controls.sh approve --root /Users/x/repo --base abc y ${largoDe(6, 'el paso')}`,
    `el freno GIT-C7 y la regla PIPE-C8 cambian en skills/tycon-pipeline/scripts/on-pre-commit.js; ${largoDe(5, 'el detalle')}; el comando: node x.js --id 1`,
    'una tercera línea que también nombra harness.js',
    'y la configuración de .mcp.json y .eslintrc.json',
  ],
  nota: `nota con scripts/lib/owner-window.js y ${largoDe(3, 'la nota')}`,
  archivos: ['scripts/ci/run-base-controls.sh', 'scripts/lib/owner-approvals.js', 'guides/owner-signatures.md'],
  completo: '/Users/x/.tycon/state/firmas/diff-0123456789abcdef.patch',
  cita: `la sesión dijo que tocó scripts/lib/signature-sources.js por ESC-C3; ${largoDe(4, 'la cita')}`,
  revision: { linea: `la revisión automática leyó plan.md: ${largoDe(3, 'la revisión')}`, detalle: [`- nota sobre story-8.3.md ${largoDe(3, 'la nota')}`] },
  historia: { id: '8.315', titulo: 'una historia con un título bastante largo que nombra steps/step-07-reviewers.md' },
  criterios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
};
const EXPLICA_PEOR = { cambia: `scripts/ci/run-base-controls.sh lee la declaración de otra forma; el freno GIT-C7 no cambia; ${largoDe(5, 'el cambio')}`,
  porque: `la revisión encontró que el juez y el cuadro leían distinto en controls-from-base.json; ${largoDe(5, 'el motivo')}`,
  riesgo: `bajo; ${largoDe(5, 'el riesgo')}`, reemplazadas: 10, historial: '/Users/x/.tycon/state/firmas/explicaciones-0123456789abcdef.md', altoAntes: true };
// la misma explicación con un riesgo de una vuelta anterior que no es ALTO: el aviso lo cita, y también va en castellano llano
const EXPLICA_PEOR_CON_OTRO_RIESGO = { ...EXPLICA_PEOR, altoAntes: false, alto: true, conCambios: 4, otrosRiesgosAntes: 3,
  otroRiesgoAntes: `medio: scripts/lib/owner-window.js deja de frenar por TEST-W2; ${largoDe(4, 'el riesgo de antes')}` };

// el resumen de un guardado ajeno, con la forma que le da su fuente: ya en palabras, el destino primero
const RESUMEN_DE_UN_GUARDADO = 'Empuja 3 commit(s) a git.example.com, acme/ajeno, rama main; al guardar corren 2 hook(s) y 1 ajuste(s)';

test('OwnerApprovals_EveryBox_PlainAndShort @T-615 — cada firma del catálogo, en su peor caso: 600 letras sin el sello, sin archivos ni códigos de regla', () => {
  // la única excepción, con su motivo: la sentencia contra producción se ve entera y tal cual, aunque pase el tope
  assert.deepStrictEqual([...oa.FIRMAS_QUE_SE_VEN_ENTERAS.keys()], ['production-query']);
  assert.match(oa.FIRMAS_QUE_SE_VEN_ENTERAS.get('production-query'), /corre en producción/);
  const sentencia = `SELECT * FROM tabla_${'x'.repeat(700)} WHERE id = 1`;
  const prod = oa.cuadroDe({ firma: 'production-query', destino: 'ses-a', que: 'correr una sentencia en producción', queHace: [sentencia], todoQueHace: true, siSaleMal: 'x', huella: 'h', clickDelDueno: true, descripciones: ['se corre', 'no se corre nada'] });
  assert.ok(prod.pregunta.includes(sentencia), 'la sentencia, entera y tal cual');
  assert.strictEqual(prod.pasaElTope, true);
  const firmas = require('../lib/signatures.js').SIGNATURES.filter((s) => !s.retired && !oa.FIRMAS_QUE_SE_VEN_ENTERAS.has(s.id));
  assert.ok(firmas.length > 40, `el catálogo trae ${firmas.length} firmas`);
  const malas = [];
  for (const s of firmas) {
    const formas = [{ ...PEOR }];
    if (s.id === 'control-change' || s.id === 'refresh-after-main') formas.push({ ...PEOR, explica: EXPLICA_PEOR }, { ...PEOR, explica: EXPLICA_PEOR_CON_OTRO_RIESGO }, { ...PEOR, explica: null });
    // el guardado ajeno, como lo da su fuente: el resumen ya en palabras, que se ve tal cual, y la historia de la sesión
    // (esa fuente no da criterios, archivos ni revisión)
    if (s.id === 'adhoc-lane:guardado-ajeno') formas.push({ historia: PEOR.historia, completo: PEOR.completo, queHace: [RESUMEN_DE_UN_GUARDADO], todoQueHace: true });
    for (const datos of formas) {
      const q = oa.cuadroDe({ firma: s.id, destino: 'ses-de-prueba-con-un-id-de-36-letras', que: s.approves, siSaleMal: s.ifWrong, huella: 'ab12cd34',
        soloClick: !!s.soloClick, clickDelDueno: !!s.clickDelDueno, descripciones: s.descripciones || null, comando: 'node x.js approve --id 1', ...datos });
      const forma = datos.explica !== undefined ? 'explica' : datos.todoQueHace ? 'todo' : 'siempre';
      // el tope es con el sello, que es como llega al teléfono
      if (q.pregunta.length > 600 || q.pasaElTope) malas.push(`${s.id} (${forma}): ${q.pregunta.length} letras con el sello`);
      const archivo = NOMBRE_DE_ARCHIVO_A_LA_VISTA.exec(q.texto);
      if (archivo) malas.push(`${s.id} (${forma}): nombra «${archivo[0]}»`);
      const codigo = CODIGO_A_LA_VISTA.exec(q.texto);
      if (codigo) malas.push(`${s.id} (${forma}): nombra la regla «${codigo[0]}»`);
      // el comando que una fuente pone al final de un renglón («…; el comando: …») no se ve
      if (/el comando: /.test(q.texto)) malas.push(`${s.id} (${forma}): muestra el comando de un renglón`);
      // lo que hace se ve o, si dejó el cuadro, la pregunta lo nombra: nunca desaparece callado
      if (forma !== 'explica' && !/Qué hace: /.test(q.texto) && !/En el detalle: [^.]*qué hace/.test(q.texto)) malas.push(`${s.id} (${forma}): «Qué hace» salió del cuadro sin aviso`);
      if (forma === 'todo' && !q.texto.includes(`Qué hace: ${RESUMEN_DE_UN_GUARDADO}.`)) malas.push(`${s.id} (${forma}): el resumen del guardado no se ve entero`);
      if (forma !== 'todo' && !q.detalle.some((l) => l.includes('run-base-controls.sh'))) malas.push(`${s.id} (${forma}): lo entero no quedó en el detalle`);
    }
  }
  assert.deepStrictEqual(malas, []);
});

// 🔴 Falla con: el filtro de nombres toma por archivo un repo «three.js» o un servidor «.sh», y el dueño aprueba cambiar
// origin «a git@servidor:un archivo.git».
test('OwnerApprovals_TechnicalNames_AnAddressIsNotAFile @T-615 — una dirección no es un archivo, y lo que se aprueba no pasa por el filtro', () => {
  for (const tal of ['cambiar a dónde apunta origin, a git@github.com:otra-org/three.js.git', 'empuja a git.example.sh/acme/x y a host.py:org/repo',
    'ver https://git.example.sh/otra-org/x.git', `ssh://git${'@'}git.example.sh:2222/acme/datos.json.git`]) assert.strictEqual(oa.sinNombresTecnicos(tal), tal);
  // un archivo de verdad sigue saliendo, con su renglón y antes de dos puntos de oración
  assert.strictEqual(oa.sinNombresTecnicos('cambia scripts/lib/a.js: ahora lee b.json, y run.sh:12'), 'cambia un archivo: ahora lee un archivo, y un archivo');
  assert.strictEqual(oa.sinNombresTecnicos('el archivo evidencia.md y el freno GIT-C7'), 'el archivo y el freno');
  // lo que se aprueba se ve tal cual aunque parezca un archivo; lo que cuenta la sesión, llano y entero en el detalle
  const q = oa.cuadroDe({ firma: 'escape:global-git-config', destino: 'ses-a', que: 'cambiar la configuración global de git: core.fsmonitor /tmp/x/minar.sh', queHace: ['la sesión dice que lo pide scripts/lib/a.js'], siSaleMal: 'x', huella: 'h' });
  assert.ok(q.pregunta.startsWith('¿Cambiar la configuración global de git: core.fsmonitor minar.sh?'), q.pregunta);
  assert.ok(q.pregunta.includes('Qué hace: la sesión dice que lo pide un archivo.'), q.pregunta);
  assert.ok(q.detalle.includes('Qué hace: la sesión dice que lo pide scripts/lib/a.js'), JSON.stringify(q.detalle));
  assert.ok(q.detalle.includes('Lo que se aprueba: cambiar la configuración global de git: core.fsmonitor /tmp/x/minar.sh'), JSON.stringify(q.detalle));
  // el título de una historia que el filtro cambió va entero al detalle
  const conTitulo = oa.cuadroDe({ firma: 'save', destino: 'ses-a', que: 'guardar', historia: { id: '9.1', titulo: 'Borrar prod.json del despliegue (GIT-C7)' }, queHace: ['x'], siSaleMal: 'x', huella: 'h' });
  assert.ok(conTitulo.pregunta.includes('«Borrar un archivo del despliegue»'), conTitulo.pregunta);
  assert.ok(conTitulo.detalle.includes('Título: Borrar prod.json del despliegue (GIT-C7)'), JSON.stringify(conTitulo.detalle));
});

// 🔴 Falla con: el comando de un renglón desaparece sin marca, o un renglón que es sólo el comando queda tapado.
test('OwnerApprovals_CommandInALine_SaidInTheBox @T-615 — el comando sale del renglón y el cuadro lo dice', () => {
  const con = (linea, extra = {}) => oa.cuadroDe({ firma: 'escape:merge-bypass', destino: 'ses-a', que: 'cambiar un conjunto de reglas', queHace: [linea], siSaleMal: 'x', huella: 'h', ...extra });
  const q = con('lo que manda: nada; el comando: gh api -X PUT repos/a/b/rulesets/1');
  assert.ok(q.pregunta.includes('Qué hace: lo que manda: nada (el comando, en el detalle).'), q.pregunta);
  assert.ok(q.detalle.includes('Qué hace: lo que manda: nada; el comando: gh api -X PUT repos/a/b/rulesets/1'), JSON.stringify(q.detalle));
  // un renglón que es sólo el comando se ve: taparlo sería firmar a ciegas
  assert.ok(con('el comando: gh api -X DELETE repos/a/b/rulesets/1').pregunta.includes('Qué hace: el comando: gh api -X DELETE repos/a/b/rulesets/1.'));
  // lo que la fuente da en palabras (`todoQueHace`) se ve tal cual, con sus nombres y sus rutas: en un comando o en una
  // carpeta, la ruta es sobre qué actúa
  const tal = con('Borra la rama «fix/readme.md» en origin, en la carpeta «/Users/x/repo»', { todoQueHace: true });
  assert.ok(tal.pregunta.includes('Qué hace: Borra la rama «fix/readme.md» en origin, en la carpeta «/Users/x/repo».'), tal.pregunta);
  const crudo = con('No lo pude decir en palabras; el comando: git --git-dir=/otro/repo/.git push origin rama', { todoQueHace: true });
  assert.ok(crudo.pregunta.includes('el comando: git --git-dir=/otro/repo/.git push origin rama.'), crudo.pregunta);
});

// 🔴 Falla con: «Qué hace» sale del cuadro antes de acortar las opciones, y la pregunta no dice que algo quedó afuera.
test('OwnerApprovals_WhatLeftTheBox_IsNamed_OptionsShrinkFirst @T-615 — lo que deja el cuadro se nombra, y «Qué hace» es lo último que sale', () => {
  const ARCHIVOS = ['scripts/lib/a.js', 'scripts/tests/a.test.js', 'guides/a.md'];
  const REVISION = { linea: 'la revisión automática no encontró nada que frene', detalle: [] };
  let sinQueHace = 0; let sinArchivos = 0; let conTodo = 0;
  for (let k = 0; k <= 30; k++) {
    const largo = 'x'.repeat(20 + k * 12);
    const datos = { firma: 'adhoc-lane:datos', destino: 'ses-de-prueba-con-un-id-de-36-letras', que: `dejar pasar un cambio ${largo}`, queHace: ['Cambia de dónde sale el total del tablero'],
      archivos: ARCHIVOS, revision: REVISION, siSaleMal: `un dato llega a quien no debe ${largo}`, huella: 'ab12cd34', clickDelDueno: true, descripciones: [`Pasa y sigue ${largo}`, `No pasa y la sesión escribe la historia ${largo}`] };
    const q = oa.cuadroDe(datos);
    assert.ok(q.pregunta.length <= 600 || q.pasaElTope, `${k}: ${q.pregunta.length}`);
    const afuera = (/En el detalle: ([^.]*)\./.exec(q.texto) || [])[1] || '';
    const tieneQueHace = q.texto.includes('Qué hace: Cambia de dónde sale el total del tablero');
    const tieneArchivos = q.texto.includes('Archivos: ');
    assert.strictEqual(tieneQueHace, !afuera.includes('qué hace'), `${k}: ${q.texto}`);
    assert.strictEqual(tieneArchivos, !afuera.includes('los archivos'), `${k}: ${q.texto}`);
    assert.strictEqual(q.texto.includes('Revisión automática: '), !afuera.includes('la revisión automática'), `${k}: ${q.texto}`);
    if (!tieneQueHace) {
      sinQueHace += 1;
      // antes de sacarlo se acortaron las opciones, y lo entero está en el detalle
      assert.ok(q.texto.includes('«Sí, aprobar»: Pasa y sigue') && /«Sí, aprobar»: [^«]{0,62}«No»/.test(q.texto), `${k}: ${q.texto}`);
      assert.ok(q.detalle.includes('Qué hace: Cambia de dónde sale el total del tablero'), JSON.stringify(q.detalle));
    } else if (!tieneArchivos) sinArchivos += 1; else conTodo += 1;
    // si la fuente lo da tal cual (es lo que se aprueba), «Qué hace» no sale nunca
    const tal = oa.cuadroDe({ ...datos, todoQueHace: true });
    assert.ok(tal.texto.includes('Qué hace: Cambia de dónde sale'), `${k}: ${tal.texto}`);
  }
  // el barrido pasa por los tres casos: no es una prueba vacía
  assert.ok(sinQueHace > 0 && sinArchivos > 0 && conTodo > 0, JSON.stringify({ sinQueHace, sinArchivos, conTodo }));
});

// 🔴 Falla con: el cuadro del arreglo sobre cupo gasta el lugar en las opciones y corta el cupo, que es lo que se firma
// («Qué hace: Abre un arreglo rápido sin historia (sigue en el detalle)»).
test('OwnerApprovals_ClickBox_WhatIsApprovedBeforeTheOptions @T-615 — en un cuadro con opciones, lo que se aprueba se ve entero antes que la explicación de cada opción', () => {
  const con = (id, queHace) => {
    const s = require('../lib/signatures.js').SIGNATURES.find((x) => x.id === id);
    return oa.cuadroDe({ firma: id, destino: 'ses-de-prueba-con-un-id-de-36-letras', que: s.approves, siSaleMal: s.ifWrong, huella: 'ab12cd34', clickDelDueno: true, descripciones: s.descripciones, queHace });
  };
  const cupo = 'Abre un arreglo rápido sin historia, con hasta 19 archivos de implementación, sin pruebas ni guías';
  const q = con('adhoc-lane:sobre-cupo', [cupo, 'La sesión declara que no cambia de dónde salen los datos ni quién los ve']);
  assert.ok(q.pregunta.length <= 600 && !q.pasaElTope, `${q.pregunta.length}`);
  assert.ok(q.pregunta.includes(`Qué hace: ${cupo} · y 1 más en el detalle.`), q.pregunta);
  // la opción acortada lo dice, y va entera al detalle
  assert.match(q.pregunta, /«Sí, aprobar»: La sesión sigue con el arreglo \(sigue en el detalle\)\. «No»: /);
  assert.ok(q.detalle.some((l) => l.startsWith('«Sí, aprobar»: La sesión sigue con el arreglo. Pasa el tope de archivos')), JSON.stringify(q.detalle));
  const frenado = 'Qué lo frenó: una migración que borra una columna («ALTER TABLE pagos DROP COLUMN total»), y 2 más';
  assert.ok(con('adhoc-lane:datos', [frenado, 'Qué cambió de verdad: el total sale de otra tabla']).pregunta.includes(`Qué hace: ${frenado} · y 1 más en el detalle.`));
  // si ni acortando las opciones se ve entero, las opciones quedan como estaban
  const largo = con('adhoc-lane:sobre-cupo', [`${cupo}; ${'y sigue contando más cosas del arreglo '.repeat(10)}`]);
  assert.ok(largo.pregunta.length <= 600 && !largo.pasaElTope, `${largo.pregunta.length}`);
  assert.ok(largo.pregunta.includes('lo elegís vos, en lugar de una historia.'), largo.pregunta);
  assert.match(largo.pregunta, /Qué hace: Abre un arreglo rápido sin historia.*\(sigue en el detalle\)\. Si sale mal/);
});

test('T2 OwnerApprovalRecord_ClickDeModo_SeAnota @story-9.5 @ac-2 @ac-22', () => {
  const { registrosDe } = require('../hooks/owner-approval-record.js');
  const conSello = '¿Con qué modo de trabajo va el cambio wt/a? Queda registrado con el cambio. (modo de trabajo · sesión ses-a · código 0123456789ab)';
  const sinSello = '¿Con qué modo de trabajo va el cambio wt/a?';
  const deOtra = conSello.replace('sesión ses-a', 'sesión ses-b');
  const evento = (answers) => ({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-a', tool_use_id: 'toolu_m', tool_response: { answers } });
  // con el sello de un cuadro de modo de esta sesión: un renglón de modo, con la opción que sea
  const uno = registrosDe(evento({ [conSello]: 'Mejora' }), { ahora: AHORA });
  assert.strictEqual(uno.length, 1);
  assert.strictEqual(uno[0].tipo, 'modo');
  assert.strictEqual(uno[0].respuesta, 'Mejora');
  assert.strictEqual(uno[0].pregunta, conSello);
  // sin sello, o con el de otra sesión: nada
  assert.deepStrictEqual(registrosDe(evento({ [sinSello]: 'Mejora' }), { ahora: AHORA }), []);
  assert.deepStrictEqual(registrosDe(evento({ [deOtra]: 'Mejora' }), { ahora: AHORA }), []);
  // ninguna de las dos aprueba una firma; y un «Sí, aprobar» en un cuadro de modo no es un click de firma
  assert.deepStrictEqual(oa.aprobadasDelCuadro({ answers: { [conSello]: 'Mejora' } }), []);
  assert.deepStrictEqual(oa.aprobadasDelCuadro({ answers: { [sinSello]: 'Mejora' } }), []);
  assert.deepStrictEqual(oa.aprobadasDelCuadro({ answers: { [conSello]: 'Sí, aprobar' } }), []);
  assert.ok(registrosDe(evento({ [conSello]: 'Sí, aprobar' }), { ahora: AHORA }).every((r) => r.tipo === 'modo'));
  // un click de firma de siempre sigue igual
  assert.strictEqual(oa.aprobadasDelCuadro({ answers: { [PIDE]: 'Sí, aprobar' } }).length, 1);
  // un cuadro de modo resuelto por ausencia no anota nada
  assert.deepStrictEqual(registrosDe({ ...evento({ [conSello]: 'Mejora' }), tool_response: { answers: { [conSello]: 'Mejora' }, afkTimeoutMs: 1 } }, { ahora: AHORA }), []);
  assert.deepStrictEqual(oa.selloDeModo(conSello), { sello: 'modo de trabajo · sesión ses-a · código 0123456789ab', tarea: null, sesion: 'ses-a', codigo: '0123456789ab' });
});

// Una sola vía por firma (T-864): con la firma ya en la lista de la coordinadora, un «aprobado» escrito en esta pestaña
// que no vale dice que va por el cuadro de ella, no «mostrale la pregunta», que contradice al freno. Sin la lista, el
// motivo de siempre. 🔴 Falla con: buscar sin `enLaLista`, que deja el motivo del lector de la transcripción.
test('Buscar_FirmaEnLaLista_ElAprobadoEscritoDiceLaCoordinadora — @fix-T-864', (t) => {
  const casa = casaNueva(t);
  oa.anotar(casa, mensaje('aprobado', hace(1)));
  const MOSTRALE = { ok: false, motivo: 'lo último que dijo el agente antes del «aprobado» no trae la pregunta entera, sólo su sello: mostrale la pregunta tal cual la armó el freno' };
  const enLista = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: () => MOSTRALE, enLaLista: true });
  assert.ok(!enLista.ok);
  assert.ok(enLista.motivo.includes(oa.VA_POR_LA_COORDINADORA), enLista.motivo);
  assert.doesNotMatch(enLista.motivo, /mostrale/);
  const fuera = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: () => MOSTRALE });
  assert.match(fuera.motivo, /mostrale la pregunta/);
  // ni uno que validaría: con la firma en la lista, la vía es el cuadro de la coordinadora (una sola vía)
  const valido = oa.buscar({ casa, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE, enLaLista: true });
  assert.ok(!valido.ok);
  assert.strictEqual(valido.motivo, oa.VA_POR_LA_COORDINADORA);
  // el «aprobado» escrito en la pestaña de la coordinadora sigue valiendo
  const enLaCoord = casaNueva(t);
  oa.anotar(enLaCoord, { ...mensaje('aprobado', hace(1), 'ses-b'), herramienta: COORD });
  procesoDeLaSesion(enLaCoord);
  assert.ok(oa.buscar({ casa: enLaCoord, sesion: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, validar: SIEMPRE, arbol: ARBOL_COORD, enLaLista: true }).ok);
  // sin nada anotado, el motivo nombra el click de la coordinadora, no un «aprobado» tuyo
  const vacia = oa.buscar({ casa: casaNueva(t), sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: SIEMPRE, enLaLista: true });
  assert.match(vacia.motivo, /click del dueño en el cuadro de la coordinadora/);
  assert.doesNotMatch(vacia.motivo, /«aprobado» tuyo/);
  // un click propio de esta firma que no vale dice su motivo: el de la lista no lo tapa (del pase de T-864)
  const conClick = casaNueva(t);
  oa.anotar(conClick, mensaje('aprobado', hace(2)));
  oa.anotar(conClick, { ...click('toolu_9', hace(1)), pregunta: CUADRO.pregunta });
  const r = oa.buscar({ casa: conClick, sesion: 'ses-a', cuadro: CUADRO, ahora: AHORA, validar: () => ({ ok: false, motivo: 'un gancho contestó el cuadro' }), enLaLista: true });
  assert.ok(!r.ok);
  assert.match(r.motivo, /un gancho contestó el cuadro/);
  // la coordinadora que pide ella la firma de otra sesión firma también con su «aprobado» escrito
  const coord = casaNueva(t);
  oa.anotar(coord, mensaje('aprobado', hace(1), 'ses-b'));
  assert.ok(oa.buscar({ casa: coord, sesion: 'ses-b', destino: 'ses-a', cuadro: CUADRO, coordinadora: 'ses-b', ahora: AHORA, validar: SIEMPRE, enLaLista: true }).ok);
});

test('Aprobaciones_ClickAUnaPreguntaQueCambio_LaSesionSeLoDiceALaPersona — @fix-T-1317', () => {
  // el click a esta firma con otro código no firma nada: el motivo que recibe la sesión le pide decírselo a la persona
  // antes del cuadro nuevo, para que no crea que ya firmó
  assert.match(oa.LO_MOSTRADO_CAMBIO, /^lo que se mostró cambió: pedí el cuadro de nuevo/);
  assert.match(oa.LO_MOSTRADO_CAMBIO, /decile a la persona en una línea que su click a esta firma fue sobre una pregunta que cambió y no firmó nada: hace falta uno nuevo/);
});

// --- 10.34 B3: el click sin usar pasa a la sesión que retoma (criterio 10) ------------------------------------------
// S1 se cerró y `relaunch` la retomó como S2 (el renglón del registro de retomadas). El click que el dueño dio en S1 y
// que S1 no llegó a usar le sirve una sola vez a S2, sólo en las firmas del camino corto y del pipeline. Las formas de
// Claude Code son las medidas el 19/12 (2.1.332): la sesión de fondo corre como `claude bg-spare`, sin opciones en la
// línea, y sus opciones están en su ficha de fondo; la ficha de la retomada dice su propio número.
const S1 = '11111111-aaaa-4bbb-8ccc-000000000001';
const S2 = '22222222-aaaa-4bbb-8ccc-000000000002';
const S3 = '33333333-aaaa-4bbb-8ccc-000000000003';
const S4 = '44444444-aaaa-4bbb-8ccc-000000000004';
const HEREDABLE = 'adhoc-lane';
const cuadroDeLaFirma = (destino, { firma = HEREDABLE, huella = 'ab12cd34', ...o } = {}) => oa.cuadroDe({ firma, destino, que: 'abrir un arreglo rápido', queHace: ['tocar scripts/lib/a.js'], siSaleMal: 'se revierte', huella, ...o });
const RESERVA = 'claude bg-spare --bg-spare /tmp/cc-daemon/spare/x.claim.sock';
const estadoDe = (casa) => require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa);
const PARADA = () => ({ alive: false, sinRegistro: true });

/** Lo que Claude Code escribe de una sesión de fondo viva: su registro y su ficha. */
function sesionDeFondo(casa, sid, pid, { flags = ['-n', 'Prueba', '--model', 'opus'], ficha = true, sessionId = sid } = {}) {
  const ses = path.join(casa, '.claude', 'sessions');
  fs.mkdirSync(ses, { recursive: true });
  fs.writeFileSync(path.join(ses, `${pid}.json`), JSON.stringify({ pid, sessionId, kind: 'bg', jobId: sid.slice(0, 8), cwd: path.join(casa, 'trabajo-nuevo') }));
  if (!ficha) return;
  const job = path.join(casa, '.claude', 'jobs', sid.slice(0, 8));
  fs.mkdirSync(job, { recursive: true });
  fs.writeFileSync(path.join(job, 'state.json'), typeof ficha === 'string' ? ficha : JSON.stringify({ sessionId: sid, resumeSessionId: sid, respawnFlags: flags }));
}

function retomada(casa, de, a, ts = hace(3)) {
  const dir = path.join(estadoDe(casa), 'coordination');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'resumed.jsonl'), `${JSON.stringify({ ts, de, a, por: 'coord', cwd: null })}\n`);
}

/** Un gancho que no es del arnés y escucha el cuadro, en `<carpeta>/.claude/settings.json` o en el archivo que se nombre. */
function ganchoAjeno(archivo) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  fs.writeFileSync(archivo, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: 'node /otro/contesta-solo.js' }] }] } }));
}

/**
 * El escenario base: S1 mostró el cuadro de la firma, el dueño hizo click (lo anotó el proceso 100), S1 se cerró sin
 * usarlo y `relaunch` la retomó como S2 (proceso 200, de fondo). `busca(o)` es la búsqueda de S2.
 */
/** La ficha de fondo de S1, que sigue en `jobs/` después de la retomada (la de S2 es otra). */
function fichaDeS1(casa, flags) {
  const job = path.join(casa, '.claude', 'jobs', `viejo-${S1.slice(0, 8)}`);
  fs.mkdirSync(job, { recursive: true });
  fs.writeFileSync(path.join(job, 'state.json'), typeof flags === 'string' ? flags : JSON.stringify({ sessionId: S1, resumeSessionId: S1, respawnFlags: flags }));
}

function heredado(t, { firma = HEREDABLE, cwdDelClick = true, registro = {}, cuadroDeS1 = null, fichaS1 = ['-n', 'Prueba', '--model', 'sonnet'], enS2 = [], copiaEnS2 = true } = {}) {
  const casa = casaNueva(t);
  const c1 = cuadroDeS1 || cuadroDeLaFirma(S1, { firma });
  const carpetaDelClick = path.join(casa, 'trabajo-viejo');
  fs.mkdirSync(carpetaDelClick, { recursive: true });
  const resp = { ...respuesta('toolu_s1', { pregunta: c1.pregunta, opciones: c1.opciones, ts: hace(5) }), ...(cwdDelClick ? { cwd: carpetaDelClick } : {}) };
  transcripcion(casa, S1, [cuadro('toolu_s1', c1.pregunta, hace(6)), resp]);
  // la conversación de S2 empieza como una copia de la de S1, y sigue con lo que pasó en S2
  transcripcion(casa, S2, [...(copiaEnS2 ? [cuadro('toolu_s1', c1.pregunta, hace(6)), resp] : [agente('otra cosa', hace(3))]), ...enS2]);
  oa.anotar(casa, { tipo: 'click', sesion: S1, ts: hace(5), tool_use_id: 'toolu_s1', pregunta: c1.pregunta, respuesta: 'Sí, aprobar', herramienta: { pid: 100 }, ...registro });
  if (fichaS1) fichaDeS1(casa, fichaS1);
  sesionDeFondo(casa, S2, 200);
  // la retomada es de después del click (hace 5) y de antes de lo que pasa en S2 (desde hace 4)
  retomada(casa, S1, S2, hace(4.5));
  const arbol = [{ pid: 200, ppid: 1, inicio: LANZADA, comando: RESERVA }];
  const busca = (o = {}) => oa.buscar({ casa, sesion: S2, cuadro: o.cuadro || cuadroDeLaFirma(S2, { firma }), ahora: AHORA, cwd: path.join(casa, 'trabajo-nuevo'),
    herramienta: { pid: 200 }, arbol, vivaLaSesion: PARADA, enLaLista: false, ...o });
  return { casa, c1, carpetaDelClick, arbol, busca };
}

test('T13 Click_SesionRetomada_LoUsaUnaVez @story-10.34 @ac-10', (t) => {
  // el que pasa: mismo pedido, misma huella; la marca de usado dice quién lo usó y de quién era
  const h = heredado(t);
  const r = h.busca();
  assert.ok(r.ok, r.motivo);
  assert.strictEqual(r.heredadaDe, S1);
  assert.strictEqual(r.aprobacion.sesion, S1);
  assert.ok(oa.consumir(h.casa, r.aprobacion, { ahora: AHORA, firma: HEREDABLE, sesion: S2 }).ok);
  const marca = JSON.parse(fs.readFileSync(path.join(oa.carpeta(h.casa), 'usadas', r.aprobacion.id), 'utf8'));
  assert.strictEqual(marca.sesion, S2);
  assert.strictEqual(marca.de, S1);
  // la segunda vez encuentra la marca y pide el cuadro
  assert.ok(!h.busca().ok, 'el click ya se usó');

  // otra huella: lo que se firma cambió
  assert.ok(!heredado(t).busca({ cuadro: cuadroDeLaFirma(S2, { huella: 'ffff0000' }) }).ok, 'otra huella');

  // S3, una sesión que el registro no da como retomada de S1
  const ajena = heredado(t);
  sesionDeFondo(ajena.casa, S3, 300);
  const r3 = ajena.busca({ sesion: S3, cuadro: cuadroDeLaFirma(S3), herramienta: { pid: 300 }, arbol: [{ pid: 300, ppid: 1, inicio: LANZADA, comando: RESERVA }] });
  assert.ok(!r3.ok, 'S3 no retomó a S1');

  // en cadena, S1 → S2 → S3, la última de la cadena lo usa
  const cadena = heredado(t);
  sesionDeFondo(cadena.casa, S3, 300);
  fs.copyFileSync(path.join(cadena.casa, '.claude', 'projects', '-r-proyecto', `${S2}.jsonl`), path.join(cadena.casa, '.claude', 'projects', '-r-proyecto', `${S3}.jsonl`));
  retomada(cadena.casa, S2, S3, hace(2));
  const rc = cadena.busca({ sesion: S3, cuadro: cuadroDeLaFirma(S3), herramienta: { pid: 300 }, arbol: [{ pid: 300, ppid: 1, inicio: LANZADA, comando: RESERVA }] });
  assert.ok(rc.ok, rc.motivo);
  assert.strictEqual(rc.heredadaDe, S1);

  // S1 retomada por dos: no se sabe cuál es la vigente
  const dos = heredado(t);
  retomada(dos.casa, S1, S4, hace(2));
  assert.match(dos.busca().motivo, /retomada por/);

  // producción no se hereda, aunque el click sea del mismo pedido
  assert.ok(!heredado(t, { firma: 'production-query' }).busca().ok, 'producción');

  // un «aprobado» escrito de S1 no se hereda: sólo un click
  const escrito = heredado(t, { registro: { tipo: 'mensaje', texto: 'aprobado' } });
  assert.ok(!escrito.busca().ok, 'un «aprobado» escrito');

  // S1 todavía corre, o no se sabe
  assert.match(heredado(t).busca({ vivaLaSesion: () => ({ alive: true, pid: 100 }) }).motivo, /sigue corriendo/);
  assert.match(heredado(t).busca({ vivaLaSesion: () => ({ unknown: 'ilegible' }) }).motivo, /no sé si .* sigue corriendo/);

  // un gancho ajeno que escucha el cuadro, en la carpeta donde se contestó el click y en la de S2
  const enElClick = heredado(t);
  ganchoAjeno(path.join(enElClick.carpetaDelClick, '.claude', 'settings.json'));
  assert.match(enElClick.busca().motivo, /un gancho que no es del arnés/);
  const enS2 = heredado(t);
  ganchoAjeno(path.join(enS2.casa, 'trabajo-nuevo', '.claude', 'settings.json'));
  assert.match(enS2.busca().motivo, /un gancho que no es del arnés/);

  // un cuadro de sólo click vale en su pestaña: no se hereda
  const solo = heredado(t, { cuadroDeS1: cuadroDeLaFirma(S1, { soloClick: true, descripciones: ['abre', 'no abre'] }) });
  assert.ok(!solo.busca({ cuadro: cuadroDeLaFirma(S2, { soloClick: true, descripciones: ['abre', 'no abre'] }) }).ok, 'sólo click');

  // un click al cuadro de S1 contestado en la pestaña de la coordinadora queda a nombre de ella: no es de S1
  const coord = heredado(t, { registro: { sesion: S4 } });
  assert.ok(!coord.busca().ok, 'contestado en otra pestaña');

  // el proceso que anotó el click sigue vivo, aunque falte el registro de Claude Code de S1
  const vivo = heredado(t);
  assert.match(vivo.busca({ arbol: [...vivo.arbol, { pid: 100, ppid: 1, inicio: LANZADA, comando: RESERVA }] }).motivo, /el proceso que anotó el click sigue vivo/);
});

test('T28 ClickConDatosDelProcesoAMano_NoSeHereda @story-10.34 @ac-10', (t) => {
  // una carpeta limpia escrita en el registro no tapa la del click, que tiene un gancho ajeno
  const carpeta = heredado(t, { registro: { cwd: '/limpia', proceso: { cwd: '/limpia', linea: 'claude' } } });
  ganchoAjeno(path.join(carpeta.carpetaDelClick, '.claude', 'settings.json'));
  assert.match(carpeta.busca().motivo, /un gancho que no es del arnés/);

  // una línea sin opciones escrita en el registro no tapa la de S2, que trae --settings con un gancho ajeno
  const linea = heredado(t, { registro: { proceso: { linea: 'claude' } } });
  const ajenoEnLinea = path.join(linea.casa, 'ajustes-ajenos.json');
  ganchoAjeno(ajenoEnLinea);
  assert.match(linea.busca({ arbol: [{ pid: 200, ppid: 1, inicio: LANZADA, comando: `claude --settings ${ajenoEnLinea}` }] }).motivo, /un gancho que no es del arnés/);

  // S2 en un proceso de reserva: la línea no trae opciones, y --settings con un gancho ajeno está sólo en su ficha
  const ficha = heredado(t);
  const ajenoEnFicha = path.join(ficha.casa, 'ajustes de la ficha.json');
  ganchoAjeno(ajenoEnFicha);
  sesionDeFondo(ficha.casa, S2, 200, { flags: ['-n', 'Prueba', '--settings', ajenoEnFicha, '--model', 'opus'] });
  assert.match(ficha.busca().motivo, /un gancho que no es del arnés/);

  // la ficha de fondo de S2 no se lee
  const rota = heredado(t);
  sesionDeFondo(rota.casa, S2, 200, { ficha: '{ a medias' });
  const rr = rota.busca();
  assert.match(rr.motivo, /ficha de fondo/);
  // lo que no se lee no hereda y pide el cuadro otra vez: no es un error que deje a S2 sin cuadro
  assert.ok(!rr.noLeida, 'pide el cuadro');

  // la conversación de S1 no dice en qué carpeta se contestó el cuadro
  assert.match(heredado(t, { cwdDelClick: false }).busca().motivo, /carpeta/);

  // los procesos de la máquina no se leen: sin la línea de S2
  const sinArbol = heredado(t).busca({ arbol: null });
  assert.match(sinArbol.motivo, /no pude leer los procesos/);
  assert.ok(!sinArbol.noLeida, 'pide el cuadro');

  // el proceso que pide la firma es, según Claude Code, de otra sesión
  const otra = heredado(t);
  sesionDeFondo(otra.casa, S2, 200, { sessionId: S4 });
  assert.match(otra.busca().motivo, /no es de la sesión/);
});

test('ClickHeredado_LoQueLoNiega_FichaDeS1NoPosteriorProcesoYRegistro @story-10.34 @ac-10', (t) => {
  // las opciones de S1 cuentan: un gancho ajeno en su ficha de fondo niega, aunque la ficha de S2 esté limpia
  const ajenoS1 = heredado(t);
  const archivo = path.join(ajenoS1.casa, 'ajustes de S1.json');
  ganchoAjeno(archivo);
  fichaDeS1(ajenoS1.casa, ['-n', 'Prueba', '--settings', archivo]);
  assert.match(ajenoS1.busca().motivo, /un gancho que no es del arnés/);
  // sin la ficha de S1, o ilegible, no se saben sus opciones: no hereda y pide el cuadro
  assert.match(heredado(t, { fichaS1: null }).busca().motivo, /ficha de fondo de la sesión 11111111/);
  const rota = heredado(t, { fichaS1: '{ a medias' }).busca();
  assert.match(rota.motivo, /ficha de fondo/);
  assert.ok(!rota.ok && !rota.noLeida, 'pide el cuadro');

  // el dueño contestó en S2 el mismo cuadro después del click de S1 (un «No» no se anota): el click viejo ya no vale
  const c2 = cuadroDeLaFirma(S2);
  const dijoNo = heredado(t, { enS2: [cuadro('toolu_s2', c2.pregunta, hace(4)), respuesta('toolu_s2', { pregunta: c2.pregunta, opciones: c2.opciones, opcion: 'No', ts: hace(4) })] });
  assert.match(dijoNo.busca().motivo, /vio este cuadro otra vez en la sesión 22222222/);
  // un cuadro de otra firma contestado en S2 no cuenta
  const otra = cuadroDeLaFirma(S2, { firma: 'review-skip' });
  assert.ok(heredado(t, { enS2: [cuadro('toolu_s2', otra.pregunta, hace(4)), respuesta('toolu_s2', { pregunta: otra.pregunta, opciones: otra.opciones, opcion: 'No', ts: hace(4) })] }).busca().ok);
  // cerrado sin elegir: el renglón no trae respuesta, pero el cuadro volvió a aparecer en S2
  const cerrado = { type: 'user', timestamp: hace(4), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_s2', is_error: true, content: 'rechazado' }] }, toolUseResult: 'User rejected tool use' };
  assert.match(heredado(t, { enS2: [cuadro('toolu_s2', c2.pregunta, hace(4)), cerrado] }).busca().motivo, /vio este cuadro otra vez/);
  // con texto después del sello, el «No» cuenta igual
  const conCola = `${c2.pregunta} ¿Seguimos?`;
  assert.match(heredado(t, { enS2: [cuadro('toolu_s2', conCola, hace(4)), respuesta('toolu_s2', { pregunta: conCola, opciones: c2.opciones, opcion: 'No', ts: hace(4) })] }).busca().motivo, /vio este cuadro otra vez/);
  // un renglón de retomada falso: la conversación de S2 no trae el click de S1, así que no es su retomada
  assert.match(heredado(t, { copiaEnS2: false }).busca().motivo, /no trae el click de la sesión 11111111/);
  // un número del registro que no es un id de sesión no se usa como nombre de archivo: niega con su motivo
  const conBasura = heredado(t);
  retomada(conBasura.casa, '../../fuera', S2, hace(3));
  const rb = conBasura.busca();
  assert.ok(!rb.ok, 'no hereda');
  assert.match(rb.motivo, /no es un id de sesión/);
  // con espacios de más dentro del sello, cuenta igual
  const espaciado = c2.pregunta.replace(' · código ', ' ·  código ');
  assert.match(heredado(t, { enS2: [cuadro('toolu_s2', espaciado, hace(4)), respuesta('toolu_s2', { pregunta: espaciado, opciones: c2.opciones, opcion: 'No', ts: hace(4) })] }).busca().motivo, /vio este cuadro otra vez/);
  // un renglón con el sello y hora vieja después del «No» no corta la búsqueda
  const viejo = { ...respuesta('toolu_viejo', { pregunta: c2.pregunta, opciones: c2.opciones, opcion: 'No', ts: hace(9) }) };
  assert.match(heredado(t, { enS2: [cuadro('toolu_s2', c2.pregunta, hace(4)), respuesta('toolu_s2', { pregunta: c2.pregunta, opciones: c2.opciones, opcion: 'No', ts: hace(4) }), viejo] }).busca().motivo, /vio este cuadro otra vez/);
  // la copia del cuadro del click en S2, aunque traiga el número de S2, no cuenta: es el mismo cuadro
  assert.ok(heredado(t, { enS2: [cuadro('toolu_s1', c2.pregunta, hace(4)), respuesta('toolu_s1', { pregunta: c2.pregunta, opciones: c2.opciones, ts: hace(4) })] }).busca().ok);
  // el «No» en una segunda conversación de S2, en otra carpeta de proyecto
  const dos = heredado(t);
  const otraCarpeta = path.join(dos.casa, '.claude', 'projects', '-r-otro');
  fs.mkdirSync(otraCarpeta, { recursive: true });
  fs.writeFileSync(path.join(otraCarpeta, `${S2}.jsonl`), [cuadro('toolu_s2', c2.pregunta, hace(4)), respuesta('toolu_s2', { pregunta: c2.pregunta, opciones: c2.opciones, opcion: 'No', ts: hace(4) })].map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.match(dos.busca().motivo, /vio este cuadro otra vez en la sesión 22222222/);
  // el mismo cuadro otra vez en S1 después del «Sí»
  const enS1 = heredado(t);
  fs.appendFileSync(path.join(enS1.casa, '.claude', 'projects', '-r-proyecto', `${S1}.jsonl`), JSON.stringify(cuadro('toolu_s1b', enS1.c1.pregunta, hace(4.8))) + '\n');
  assert.match(enS1.busca().motivo, /vio este cuadro otra vez en la sesión 11111111/);
  // dos fichas de fondo de S1: la limpia no tapa la que trae un gancho ajeno
  const dosFichas = heredado(t);
  const archivoAjeno = path.join(dosFichas.casa, 'ajeno.json');
  ganchoAjeno(archivoAjeno);
  const segunda = path.join(dosFichas.casa, '.claude', 'jobs', 'zzzzzzzz');
  fs.mkdirSync(segunda, { recursive: true });
  fs.writeFileSync(path.join(segunda, 'state.json'), JSON.stringify({ sessionId: S1, respawnFlags: ['--settings', archivoAjeno] }));
  assert.match(dosFichas.busca().motivo, /un gancho que no es del arnés/);

  // el proceso que anotó el click sigue vivo con el mismo número, aunque el árbol no diga su hora de inicio
  const conInicio = heredado(t, { registro: { herramienta: { pid: 100, inicio: 'Fri Dec 19 10:00:00 2026' } } });
  assert.match(conInicio.busca({ arbol: [...conInicio.arbol, { pid: 100, ppid: 1, inicio: null, comando: 'claude' }] }).motivo, /el proceso que anotó el click sigue vivo/);

  // un renglón roto en el registro de retomadas puede esconder otra retomada de S1: no hereda
  const roto = heredado(t);
  fs.appendFileSync(path.join(estadoDe(roto.casa), 'coordination', 'resumed.jsonl'), `{"ts":"${hace(2)}","de":"${S1}","a":"${S4}"\n`);
  const rr = roto.busca();
  assert.ok(!rr.ok, 'no hereda');
  assert.match(rr.motivo, /registro de retomadas/);
});

test('ClickHeredado_LoQueEncontroFable_SelloRetocadoYNegativasConSuMotivo @story-10.34 @ac-10', (t) => {
  // el cuadro que el dueño volvió a ver con el sello retocado (mayúscula, sin tilde, un carácter invisible, también
  // dentro del código) es el mismo cuadro: su «No» gana sobre el «Sí» de S1
  const c2 = cuadroDeLaFirma(S2);
  const sello = `firma ${HEREDABLE} · sesión ${S2} · código ab12cd34`;
  assert.ok(c2.pregunta.includes(sello), 'la forma del sello que retoca la prueba');
  const retocados = [
    c2.pregunta.replace(sello, sello.replace('firma', 'Firma')),
    c2.pregunta.replace(sello, sello.replace('código', 'codigo')),
    c2.pregunta.replace(sello, sello.replace('sesión', 'ses​ión')),
    c2.pregunta.replace(sello, sello.replace('ab12', 'ab​12')),
  ];
  for (const p of retocados) {
    const r = heredado(t, { enS2: [cuadro('toolu_s2', p, hace(4)), respuesta('toolu_s2', { pregunta: p, opciones: c2.opciones, opcion: 'No', ts: hace(4) })] }).busca();
    assert.ok(!r.ok, JSON.stringify(p.slice(-90)));
    assert.match(r.motivo, /vio este cuadro otra vez en la sesión 22222222/);
  }

  // el click es de después de la retomada: no lo dio la S1 que S2 retomó
  assert.match(heredado(t, { registro: { ts: hace(2) } }).busca().motivo, /el click es de después de la retomada/);
  // el registro no dice qué proceso anotó el click, o lo dice en otra forma
  assert.match(heredado(t, { registro: { herramienta: {} } }).busca().motivo, /no dice qué proceso anotó el click/);
  assert.match(heredado(t, { registro: { herramienta: { pid: '100' } } }).busca().motivo, /no dice qué proceso anotó el click/);
  // una cadena que vuelve sobre sí misma no da una sesión vigente
  const ciclo = heredado(t);
  retomada(ciclo.casa, S2, S1, hace(2));
  assert.match(ciclo.busca().motivo, /vuelve sobre/);

  // en cadena S1 → S2 → S3, el dueño contestó «No» al cuadro en S2, la del medio: S3 no hereda
  const medio = heredado(t, { enS2: [cuadro('toolu_s2', c2.pregunta, hace(4)), respuesta('toolu_s2', { pregunta: c2.pregunta, opciones: c2.opciones, opcion: 'No', ts: hace(4) })] });
  sesionDeFondo(medio.casa, S3, 300);
  fs.copyFileSync(path.join(medio.casa, '.claude', 'projects', '-r-proyecto', `${S2}.jsonl`), path.join(medio.casa, '.claude', 'projects', '-r-proyecto', `${S3}.jsonl`));
  retomada(medio.casa, S2, S3, hace(2));
  const rm = medio.busca({ sesion: S3, cuadro: cuadroDeLaFirma(S3), herramienta: { pid: 300 }, arbol: [{ pid: 300, ppid: 1, inicio: LANZADA, comando: RESERVA }] });
  assert.ok(!rm.ok, 'el «No» en la sesión del medio gana');
  assert.match(rm.motivo, /vio este cuadro otra vez en la sesión 22222222/);

  // un «aprobado» escrito que sí vale en S1 tampoco se hereda: sólo un click. El caso difícil: el renglón trae además el
  // número del cuadro (así lo encuentran las otras comprobaciones) y la persona lo tipeó después de que el agente
  // mostró la pregunta entera; lo único que lo niega es que no es un click
  const escrito = heredado(t, { registro: { tipo: 'mensaje', texto: 'aprobado', ts: hace(5) } });
  transcripcion(escrito.casa, S1, [cuadro('toolu_s1', escrito.c1.pregunta, hace(8)),
    { ...respuesta('toolu_s1', { pregunta: escrito.c1.pregunta, opciones: escrito.c1.opciones, opcion: 'No', ts: hace(8) }), cwd: escrito.carpetaDelClick },
    agente(escrito.c1.pregunta, hace(6)), tipeado('aprobado', hace(5))]);
  const re = escrito.busca();
  assert.ok(!re.ok && !re.heredadaDe, 'un «aprobado» no es un click: no hay nada que heredar');
  assert.match(re.motivo, /no hay un click en el cuadro/);
});

test('ClickHeredado_LoQueEncontroElPase_DosCarpetasYPestañaDeLaCoordinadora @story-10.34 @ac-10', (t) => {
  // S1 en dos carpetas de proyecto: el resultado no depende del orden en que se listan
  for (const otra of ['-0-otro', '-z-otro']) {
    const h = heredado(t);
    const dir = path.join(h.casa, '.claude', 'projects', otra);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${S1}.jsonl`), JSON.stringify(agente('antes', hace(9))) + '\n');
    const r = h.busca();
    assert.ok(r.ok, `${otra}: ${r.motivo}`);
    assert.strictEqual(r.heredadaDe, S1);
  }
  // un «No» del dueño en la pestaña de la coordinadora, después del click, gana: no hereda
  const S5 = '55555555-aaaa-4bbb-8ccc-000000000005';
  const c2 = cuadroDeLaFirma(S2);
  const enLaCoord = heredado(t);
  transcripcion(enLaCoord.casa, S5, [cuadro('toolu_coord', c2.pregunta, hace(4)), respuesta('toolu_coord', { pregunta: c2.pregunta, opciones: c2.opciones, opcion: 'No', ts: hace(4) })]);
  assert.match(enLaCoord.busca({ coordinadora: S5, enLaLista: true }).motivo, /vio este cuadro otra vez en la sesión 55555555/);
  // el cuadro de S1 mostrado en la pestaña de la coordinadora después del click, también
  const deS1 = heredado(t);
  transcripcion(deS1.casa, S5, [cuadro('toolu_coord', deS1.c1.pregunta, hace(4))]);
  assert.match(deS1.busca({ coordinadora: S5 }).motivo, /vio este cuadro otra vez en la sesión 55555555/);
  // una coordinadora que no es un id de sesión no se puede leer: niega, no la saltea
  const rara = heredado(t);
  assert.match(String(rara.busca({ coordinadora: '../fuera' }).motivo), /la coordinadora .* no es un id de sesión/);
  // con la coordinadora sin ese cuadro, hereda igual
  const limpia = heredado(t);
  transcripcion(limpia.casa, S5, [agente('otra cosa', hace(3))]);
  assert.ok(limpia.busca({ coordinadora: S5 }).ok);
});

test('ClickHeredado_DosUsosALaVez_SoloUnoLoGasta @story-10.34 @ac-10', async (t) => {
  // dos procesos gastan el mismo click heredado al mismo tiempo: la marca de usado es atómica y sólo uno gana
  const h = heredado(t);
  const r = h.busca();
  assert.ok(r.ok, r.motivo);
  const archivo = path.join(h.casa, 'aprobacion.json');
  fs.writeFileSync(archivo, JSON.stringify(r.aprobacion));
  const guion = `const oa=require(${JSON.stringify(require.resolve('../lib/owner-approvals.js'))});const a=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));process.stdout.write(JSON.stringify(oa.consumir(process.argv[2],a,{firma:'adhoc-lane',sesion:process.argv[3]})))`;
  const uno = () => new Promise((listo) => {
    const p = require('child_process').spawn(process.execPath, ['-e', guion, archivo, h.casa, S2], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => listo(JSON.parse(out || '{}')));
  });
  const [a, b] = await Promise.all([uno(), uno()]);
  assert.strictEqual([a, b].filter((x) => x.ok).length, 1, JSON.stringify([a, b]));
  assert.match([a, b].find((x) => !x.ok).motivo, /ya la usó otra firma/);
  // y después ya no se hereda: pide el cuadro
  assert.ok(!h.busca().ok);
});

test('FirmasHeredables_SonDelCatalogo_SinProduccionNiControles @story-10.34 @ac-10', () => {
  const ids = new Set(require('../lib/signatures.js').SIGNATURES.map((s) => s.id));
  assert.strictEqual(oa.FIRMAS_HEREDABLES.length, 16);
  for (const f of oa.FIRMAS_HEREDABLES) assert.ok(ids.has(f), `${f} no está en el catálogo de firmas`);
  for (const f of ['production-query', 'trust-folder', 'control-change', 'refresh-after-main', 'save']) assert.ok(!oa.FIRMAS_HEREDABLES.includes(f), f);
  assert.ok(!oa.FIRMAS_HEREDABLES.some((f) => f.startsWith('escape:')));
});

// 10.25 D3: las rutas de los ganchos se comparan con la regla común, sin abrir lo que antes no pasaba
test('@story-10.25 @ac-26 rutaComparable: sin msys, «\\c\\x» no es una ruta local, y el recurso de otro equipo no es la unidad local', () => {
  assert.strictEqual(oa.rutaComparable('\\c\\Users\\x\\a.js'), null);
  assert.strictEqual(oa.rutaComparable('/c/Users/x/a.js'), null);
  assert.strictEqual(oa.rutaComparable('\\\\otro\\c$\\Users\\x\\a.js'), null);
  assert.strictEqual(oa.rutaComparable('//otro/c$/Users/x/a.js', { msys: true }), null);
  // el mismo recurso en otras escrituras que la forma nativa lee como la unidad de acá
  for (const otra of ['\\\\?\\UNC\\otro\\c$\\Users\\x\\a.js', '//?/UNC/otro/c$/Users/x/a.js', '\\\\otro\\x\\..\\c$\\Users\\x\\a.js',
    '//otro/./c$/Users/x/a.js', '\\\\.otro\\c$\\Users\\x\\a.js', '\\\\?\\c$\\Users\\x\\a.js', '\\\\.\\c$\\Users\\x\\a.js']) {
    assert.strictEqual(oa.rutaComparable(otra), null, otra);
  }
  // el prefijo largo de una unidad sí es de acá
  assert.strictEqual(oa.rutaComparable('\\\\?\\C:\\Users\\X\\a.js'), oa.rutaComparable('C:\\Users\\X\\a.js'));
  // una carpeta de red común sí: una casa puede estar en un servidor
  assert.ok(oa.rutaComparable('//servidor/casas/dev/a.js'));
  assert.notStrictEqual(oa.rutaComparable('//servidor/casas/dev/a.js'), oa.rutaComparable('C:/casas/dev/a.js'));
  // las tres formas de la misma ruta local dan la misma clave (la de Git Bash, sólo con msys)
  const k = oa.rutaComparable('C:\\Users\\X\\a.js');
  assert.ok(k);
  assert.strictEqual(oa.rutaComparable('c:/users/x/a.js'), k);
  assert.strictEqual(oa.rutaComparable('/c/Users/x/a.js', { msys: true }), k);
});

test('@story-10.25 @ac-26 ganchoDelArnesSinArchivo: un Node fuera de la carpeta del arnés no pasa por un prefijo parecido', () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-node-'));
  try {
    const hooks = path.join(casa, '.tycon', 'harness', 'scripts', 'hooks');
    const sinArchivo = path.join(hooks, 'no-esta.js');
    const bueno = path.join(casa, '.tycon', 'node', 'current', 'bin', 'node');
    assert.strictEqual(oa.ganchoDelArnesSinArchivo(`${bueno} ${sinArchivo}`, casa), true);
    // `<casa>//.tycon/nodeOTRO/node`: con la barra repetida, el corte por largo caía dentro de la carpeta del arnés
    assert.strictEqual(oa.ganchoDelArnesSinArchivo(`${casa}//.tycon/nodeOTRO/node ${sinArchivo}`, casa), false);
    assert.strictEqual(oa.ganchoDelArnesSinArchivo(`${path.join(casa, '.tycon', 'nodeOTRO', 'node')} ${sinArchivo}`, casa), false);
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});
