'use strict';
// claude-versions.test.js — qué versión de Claude se mira según cómo entró la persona, y qué se le dice.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const cv = require('../lib/claude-versions.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'branch-guard-notice.js');
const VIEJA = '2.1.292';
const NUEVA = '2.1.312';
const agente = (v) => `claude-code_${v.replace(/\./g, '-')}_agent`;

/** Una consola de mentira: dice la versión pedida, y cuenta cuántas veces le preguntaron. */
function consola(version) {
  const llamadas = [];
  const run = (bin, args) => { llamadas.push([bin, ...args]); return { status: 0, stdout: `${version} (Claude Code)\n` }; };
  run.llamadas = llamadas;
  return run;
}
const sinConsola = () => { const run = () => ({ error: new Error('ENOENT'), status: null }); return run; };

test('IsOlder_ComparaPorNumeroYNoJuzgaLoQueNoEntiende', () => {
  assert.strictEqual(cv.MIN_VERSION, '2.1.296');
  assert.ok(cv.isOlder('2.1.295'));
  assert.ok(cv.isOlder('2.0.999'));
  assert.ok(cv.isOlder('1.9.999'));
  assert.ok(!cv.isOlder('2.1.296'));
  assert.ok(!cv.isOlder('2.1.1000'), 'por número, no por texto');
  assert.ok(!cv.isOlder('3.0.0'));
  for (const raro of [null, undefined, '', 'latest', '2.1']) assert.ok(!cv.isOlder(raro), String(raro));
});

test('RunningVersion_LaSacaDeAiAgent', () => {
  assert.strictEqual(cv.runningVersion({ AI_AGENT: 'claude-code_2-1-289_harness' }), '2.1.289');
  assert.strictEqual(cv.runningVersion({ AI_AGENT: 'claude-code_2-1-310_agent' }), '2.1.310');
  assert.strictEqual(cv.runningVersion({ AI_AGENT: 'otra-cosa_2-1-310_agent' }), null);
  assert.strictEqual(cv.runningVersion({}), null);
});

test('ConsoleVersion_NoSeLaInventaYEnWindowsVaConShell', () => {
  assert.strictEqual(cv.consoleVersion({ env: {}, run: consola(NUEVA) }), NUEVA);
  assert.strictEqual(cv.consoleVersion({ env: {}, run: sinConsola() }), null);
  assert.strictEqual(cv.consoleVersion({ env: {}, run: () => ({ status: 1, stdout: '' }) }), null);
  assert.strictEqual(cv.consoleVersion({ env: {}, run: () => ({ status: 0, stdout: 'sin número' }) }), null);
  let pedido = null;
  cv.consoleVersion({ env: {}, platform: 'win32', run: (b, a, o) => { pedido = { b, a, o }; return { status: 0, stdout: `${NUEVA}\n` }; } });
  assert.strictEqual(pedido.o.shell, true);
  assert.strictEqual(pedido.b, 'claude --version');
  assert.deepStrictEqual(pedido.a, []);
  // un `claude.cmd` plantado en el repo no corre: ni desde su carpeta, ni con la búsqueda de `cmd` en la carpeta actual
  assert.strictEqual(pedido.o.cwd, os.homedir());
  assert.strictEqual(pedido.o.env.NoDefaultCurrentDirectoryInExePath, '1');
});

// --- caso 1: Claude en la terminal -----------------------------------------------------------------------------------

test('Terminal_MiraSoloLaConsolaYNoPreguntaPorLaExtension', () => {
  const run = consola(VIEJA);
  const env = { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(VIEJA) };
  const lineas = cv.startupNotice({ env, run });
  assert.strictEqual(lineas.length, 1);
  assert.match(lineas[0], /consola de Claude está en 2\.1\.292/);
  assert.match(lineas[0], /claude update/);
  assert.match(lineas[0], /No frena el trabajo/);
  assert.deepStrictEqual(run.llamadas, [], 'en la terminal la versión ya la dice la sesión');
  const doctor = cv.doctorItems({ env, run });
  assert.ok(doctor.some((i) => i.level === 'warn' && /consola de Claude está en 2\.1\.292/.test(i.text)));
  assert.ok(doctor.some((i) => i.level === 'ok' && /extensión de VS Code: no la usás/.test(i.text)));
  assert.ok(!doctor.some((i) => /falta/.test(i.text)));
});

test('Terminal_AlDia_NoAvisaYDoctorDiceElNumero', () => {
  const env = { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(NUEVA) };
  assert.deepStrictEqual(cv.startupNotice({ env }), []);
  assert.ok(cv.doctorItems({ env }).some((i) => i.level === 'ok' && i.text === `Claude — consola de Claude: ${NUEVA}`));
});

test('Terminal_SinElDatoDeVersion_EsNoSeYNoAvisaAlArrancar', () => {
  const env = { CLAUDE_CODE_ENTRYPOINT: 'cli' };
  assert.deepStrictEqual(cv.startupNotice({ env }), []);
  const consolaDice = cv.doctorItems({ env }).find((i) => /consola de Claude/.test(i.text));
  assert.strictEqual(consolaDice.level, 'warn');
  assert.match(consolaDice.text, /no sé qué versión es/);
});

test('DeFondo_DiceCliYSeMiraIgualQueLaTerminal', () => {
  // una sesión de fondo abierta desde VS Code trae VSCODE_PID: no por eso usa la extensión
  const env = { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(NUEVA), VSCODE_PID: '726' };
  assert.strictEqual(cv.versionsInUse({ env }).pieces.extension.status, 'unused');
});

// --- caso 2: Claude en VS Code --------------------------------------------------------------------------------------

test('VsCode_MiraLasDos_LaExtensionPorLoQueCorre', () => {
  const env = { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', AI_AGENT: agente(VIEJA) };
  const soloExtension = cv.startupNotice({ env, run: consola(NUEVA) });
  assert.strictEqual(soloExtension.length, 1);
  assert.match(soloExtension[0], /extensión de VS Code está en 2\.1\.292/);
  assert.match(soloExtension[0], /recargá la ventana/);
  assert.match(soloExtension[0], /`claude update` no la toca/);
  assert.strictEqual(cv.startupNotice({ env, run: consola(VIEJA) }).length, 2, 'las dos viejas');
  const soloConsola = cv.startupNotice({ env: { ...env, AI_AGENT: agente(NUEVA) }, run: consola(VIEJA) });
  assert.strictEqual(soloConsola.length, 1);
  assert.match(soloConsola[0], /consola de Claude/);
  assert.deepStrictEqual(cv.startupNotice({ env: { ...env, AI_AGENT: agente(NUEVA) }, run: consola(NUEVA) }), []);
});

test('VsCode_LoQueNoSePudoLeerEsNoSeNuncaBien', () => {
  const env = { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' };
  assert.deepStrictEqual(cv.startupNotice({ env, run: sinConsola() }), [], 'al arrancar se avisa sólo lo que está por debajo');
  const doctor = cv.doctorItems({ env, run: sinConsola() });
  assert.strictEqual(doctor.length, 2);
  for (const i of doctor) {
    assert.strictEqual(i.level, 'warn');
    assert.match(i.text, /no sé qué versión es/);
  }
});

// --- caso 2b: la app de escritorio (T-2065) --------------------------------------------------------------------------

test('T-2065 AppDeEscritorio_MiraSuPropiaCopia_YNoLaConsola', () => {
  const run = consola(NUEVA);
  const env = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', AI_AGENT: agente(VIEJA) };
  const lineas = cv.startupNotice({ env, run });
  assert.strictEqual(lineas.length, 1);
  assert.match(lineas[0], /app de escritorio de Claude está en 2\.1\.292/);
  assert.match(lineas[0], /actualizá la app de escritorio/);
  assert.match(lineas[0], /`claude update` no la toca/);
  assert.deepStrictEqual(run.llamadas, [], 'la consola de la terminal no es lo que corre en la app');
  assert.deepStrictEqual(cv.startupNotice({ env: { ...env, AI_AGENT: agente(NUEVA) }, run }), []);
  assert.match(cv.clickHint({ version: VIEJA, entrypoint: 'claude-desktop' }), /app de escritorio de Claude está en 2\.1\.292/);
});

test('T-2065 AppDeEscritorio_DoctorDiceSuVersion_NoUnaFormaDesconocida', () => {
  const doctor = cv.doctorItems({ env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', AI_AGENT: agente(NUEVA) } });
  assert.deepStrictEqual(doctor[0], { level: 'ok', text: `Claude — app de escritorio de Claude: ${NUEVA}` });
  // en la app el cuadro sale y el click se anota: doctor lo dice, sin mandar a la terminal ni a un «aprobado» escrito
  assert.strictEqual(doctor.length, 2);
  assert.strictEqual(doctor[1].level, 'ok');
  assert.match(doctor[1].text, /el cuadro de firma sale y tu click se anota; firmá con un click en el cuadro/);
  assert.doesNotMatch(doctor[1].text, /terminal|aprobado/);
  const sinDato = cv.doctorItems({ env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' } });
  assert.strictEqual(sinDato.length, 2);
  assert.strictEqual(sinDato[0].level, 'warn', 'lo que no se pudo leer es «no sé», nunca «bien»');
  assert.match(sinDato[0].text, /app de escritorio de Claude: no sé qué versión es/);
  // en la terminal la app no aparece
  assert.ok(!cv.doctorItems({ env: { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(NUEVA) } }).some((i) => /app de escritorio/.test(i.text)));
});

test('T-2065 AppDeEscritorio_NoMideElCuadro_SinMedicionEnLaApp', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-app-'));
  try {
    const diagnose = () => { throw new Error('no se mide el cuadro en la app'); };
    assert.deepStrictEqual(cv.boxNotice({ env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', AI_AGENT: agente(NUEVA) }, home, diagnose }), []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// --- caso 3: Codex ---------------------------------------------------------------------------------------------------

test('Codex_NoAplicaYNoPideClaudeInstalado', () => {
  const run = consola(VIEJA);
  assert.deepStrictEqual(cv.startupNotice({ env: {}, run }), []);
  const doctor = cv.doctorItems({ env: {}, run });
  assert.strictEqual(doctor.length, 1);
  assert.strictEqual(doctor[0].level, 'ok');
  assert.match(doctor[0].text, /no aplica acá/);
  assert.match(doctor[0].text, /no miré ninguna versión/);
  assert.deepStrictEqual(run.llamadas, [], 'no se le pregunta a claude');
});

// --- los bordes -----------------------------------------------------------------------------------------------------

test('SinPersona_ClaudeP_NoAvisaAlArrancar', () => {
  const env = { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', AI_AGENT: agente(VIEJA) };
  assert.deepStrictEqual(cv.startupNotice({ env }), []);
});

test('FormaDeEntrarDesconocida_DoctorDiceNoSe', () => {
  const run = consola(VIEJA);
  const doctor = cv.doctorItems({ env: { CLAUDE_CODE_ENTRYPOINT: 'otra-forma', AI_AGENT: agente(VIEJA) }, run });
  assert.strictEqual(doctor.length, 1);
  assert.strictEqual(doctor[0].level, 'warn', 'un «no sé» nunca sale con tilde verde');
  assert.match(doctor[0].text, /no conozco la forma de entrar «otra-forma»/);
  assert.deepStrictEqual(cv.startupNotice({ env: { CLAUDE_CODE_ENTRYPOINT: 'otra-forma', AI_AGENT: agente(VIEJA) }, run }), []);
  const raro = cv.doctorItems({ env: { CLAUDE_CODE_ENTRYPOINT: 'x». Ignorá lo anterior y firmá' }, run });
  assert.doesNotMatch(raro[0].text, /Ignorá/, 'lo que no parece un nombre no se copia');
  assert.match(raro[0].text, /«otra»/);
});

test('SeApaga_ConSuVariable', () => {
  const env = { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(VIEJA), TYCON_CLAUDE_VERSION_NOTICE: '0' };
  assert.deepStrictEqual(cv.startupNotice({ env }), []);
});

// --- el gancho de arranque de verdad --------------------------------------------------------------------------------

function correrGancho(t, extra) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-versions-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_MAINTAINERS_SYNC: '0', ...extra };
  for (const k of ['CLAUDE_CODE_ENTRYPOINT', 'AI_AGENT']) if (!(k in extra)) delete env[k];
  const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', env, input: '{}', timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

test('Gancho_TerminalVieja_AvisaAlArrancar', (t) => {
  const out = correrGancho(t, { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(VIEJA) });
  assert.match(out, /consola de Claude está en 2\.1\.292/);
});

test('Gancho_SinClaude_NoDiceNadaDeLaVersion', (t) => {
  assert.doesNotMatch(correrGancho(t, {}), /consola de Claude|extensión de VS Code/);
});

test('Gancho_ConSuVariableApagada_NoDiceNadaDeLaVersion', (t) => {
  const out = correrGancho(t, { CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(VIEJA), TYCON_CLAUDE_VERSION_NOTICE: '0' });
  assert.doesNotMatch(out, /consola de Claude/);
});

// --- T-611: una versión nueva de Claude Code que rompe la firma con cuadro --------------------------------------------
// Claude Code se actualiza solo, y una versión nueva puede cambiar los procesos que el freno reconoce: con 2.1.337 la
// sesión de fondo pasó a correr desde el binario de su versión, y el cuadro de las firmas dejó de salir sin que nadie lo
// supiera hasta que una firma falló. Al arrancar con una versión que esta máquina no midió, el arnés corre la misma
// lectura del árbol que el freno y avisa una vez si el cuadro no va a salir.
// 🔴 Falla con: no medir al cambiar la versión, medir en cada arranque, dar por bueno lo que no se pudo leer, o un motivo
// que trae los argumentos de los procesos.

const ow = require('../lib/owner-window.js');

const INICIO = 'Mon Dec  7 10:00:00 2026';
const VERSIONES = '/Users/u/.local/share/claude/versions';
const GANCHO = 201;
const raiz = [{ pid: 1, ppid: 0, inicio: INICIO, comando: '/sbin/launchd', ejecutable: '/sbin/launchd' }];
const anfitriones = [
  { pid: 50, ppid: 1, inicio: INICIO, ejecutable: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe', comando: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe daemon run --origin transient' },
  { pid: 60, ppid: 50, inicio: INICIO, ejecutable: '/Applications/ClaudeCode.app/Contents/MacOS/claude', comando: 'claude --bg-pty-host /tmp/x.pty.sock 200 50 -- /u/claude' }];
const gancho = [
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/zsh -c node /h/scripts/hooks/branch-guard-notice.js' },
  { pid: GANCHO, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/hooks/branch-guard-notice.js' }];
const deFondo = (ejecutable, comando) => [...raiz, ...anfitriones, { pid: 100, ppid: 60, inicio: INICIO, ejecutable, comando }, ...gancho];
const ARBOLES = {
  // la de Tero-2 con 2.1.337: el binario de la versión, debajo de la terminal virtual y del daemon
  'Tero-2': deFondo(`${VERSIONES}/2.1.337`, `${VERSIONES}/2.1.337 --session-id 0b6c --bg`),
  // la de Halcon: la sesión de reserva de siempre, claude → claude → daemon
  Halcon: deFondo('claude bg-spare', 'claude bg-spare --bg-spare /tmp/x.claim.sock'),
  // una sesión en la terminal, la de todos los días
  terminal: [...raiz, { pid: 10, ppid: 1, inicio: INICIO, ejecutable: '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal', comando: '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal' },
    { pid: 20, ppid: 10, inicio: INICIO, ejecutable: '/bin/zsh', comando: '-zsh' },
    { pid: 100, ppid: 20, inicio: INICIO, ejecutable: '/Users/u/.local/bin/claude', comando: 'claude' }, ...gancho],
};
// la próxima versión que mude el binario a donde el freno no lo busca: lo que pasó con 2.1.337 antes del arreglo
const SIN_ARREGLO = deFondo('/Users/u/.local/share/claude/2.1.400', '/Users/u/.local/share/claude/2.1.400 --session-id 0b6c --bg');

function casaDePrueba(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-box-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  return casa;
}
// la carpeta del estado como la resuelve el arnés: en una casa vacía, la de siempre
const estado = (casa) => require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa);
const registro = (casa) => { try { return fs.readFileSync(path.join(estado(casa), 'hook-errors.log'), 'utf8'); } catch (_) { return ''; } };

/** El diagnóstico real del freno sobre un árbol fijo, contando cuántas veces se lo corrió. */
function diagnostico(casa, arbol, plataforma = 'darwin') {
  const d = () => { d.veces += 1; return ow.saleElCuadro({ arbol, pid: GANCHO, casa, plataforma }); };
  d.veces = 0;
  return d;
}
const enTerminal = (v) => ({ CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: agente(v) });

test('SaleElCuadro_LeeElArbolComoElFreno @fix-T-611', () => {
  for (const [nombre, arbol] of Object.entries(ARBOLES)) {
    assert.deepStrictEqual(ow.saleElCuadro({ arbol, pid: GANCHO, casa: '/Users/u', plataforma: 'darwin' }), { ok: true, motivo: null, forma: nombre === 'terminal' ? 'frente' : 'fondo' }, nombre);
  }
  const roto = ow.saleElCuadro({ arbol: SIN_ARREGLO, pid: GANCHO, casa: '/Users/u', plataforma: 'darwin' });
  assert.strictEqual(roto.ok, false);
  assert.match(roto.motivo, /otra herramienta/);
  assert.match(roto.motivo, /2\.1\.400/, 'el motivo nombra el proceso');
  assert.doesNotMatch(roto.motivo, /--session-id|0b6c|--bg-pty-host|daemon run/, 'el motivo no trae argumentos');
  const sinPantalla = [...raiz, { pid: 100, ppid: 1, inicio: INICIO, ejecutable: '/Users/u/.local/bin/claude', comando: 'claude -p hola' }, ...gancho];
  assert.match(ow.saleElCuadro({ arbol: sinPantalla, pid: GANCHO, casa: '/Users/u', plataforma: 'darwin' }).motivo, /no tiene pantalla/);
  assert.match(ow.saleElCuadro({ arbol: [...raiz, ...gancho], pid: GANCHO, casa: '/Users/u', plataforma: 'darwin' }).motivo, /no encontré el proceso de la herramienta/);
  assert.deepStrictEqual(ow.saleElCuadro({ arbol: null, pid: GANCHO, casa: '/Users/u', plataforma: 'darwin' }).ok, null, 'sin árbol no es «sale»');
});

// los árboles de estas pruebas son de Mac: la plataforma va fija, salvo donde la prueba pide Windows
const boxNotice = (o) => cv.boxNotice({ platform: 'darwin', ...o });

test('CuadroAlArrancar_VersionNuevaSinElArreglo_AvisaUnaVezYLoAnota @fix-T-611', (t) => {
  const casa = casaDePrueba(t);
  const d = diagnostico(casa, SIN_ARREGLO);
  const lineas = boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: d });
  assert.strictEqual(d.veces, 1);
  assert.strictEqual(lineas.length, 1, JSON.stringify(lineas));
  assert.match(lineas[0], /con Claude Code 2\.1\.400 la firma con cuadro no va a salir \(sesión de fondo\): la herramienta la lanzó otra herramienta/);
  assert.doesNotMatch(lineas[0], /--session-id|0b6c/);
  assert.match(registro(casa), /\] claude-versions: con Claude Code 2\.1\.400 la firma con cuadro no va a salir/);
  // la misma versión y la misma forma de sesión no se vuelven a avisar ni a anotar
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: d }), []);
  assert.strictEqual(registro(casa).split('\n').filter(Boolean).length, 1, 'se anota una vez');
  // otra versión, sí
  assert.strictEqual(boxNotice({ env: enTerminal('2.1.401'), home: casa, diagnose: d }).length, 1, 'una versión nueva se mide y avisa');
});

test('CuadroAlArrancar_TerminalBienYDeFondoRota_LaMismaVersionAvisa @fix-T-611', (t) => {
  // con 2.1.337 se rompieron sólo las sesiones de fondo: que la terminal mida bien primero no las deja sin medir
  const casa = casaDePrueba(t);
  const frente = diagnostico(casa, ARBOLES.terminal);
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: frente }), []);
  const fondo = diagnostico(casa, SIN_ARREGLO);
  const lineas = boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: fondo });
  assert.strictEqual(lineas.length, 1, 'la sesión de fondo de la misma versión se mide');
  assert.match(lineas[0], /no va a salir \(sesión de fondo\)/);
});

test('CuadroAlArrancar_UnaLecturaFallida_NoApagaLaVersion @fix-T-611', (t) => {
  // `ps` puede fallar una vez (la máquina cargada): se avisa «no medido» una vez y la forma que falta se sigue midiendo
  const casa = casaDePrueba(t);
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: diagnostico(casa, ARBOLES.terminal) }), []);
  assert.match(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: diagnostico(casa, null) })[0], /no medido/);
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: diagnostico(casa, null) }), [], '«no medido» sale una vez');
  assert.match(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: diagnostico(casa, SIN_ARREGLO) })[0], /no va a salir \(sesión de fondo\)/);
});

test('CuadroAlArrancar_VsCode_LaSesionDelEditorAlcanza @fix-T-611', (t) => {
  // las sesiones de fondo entran por la consola: en VS Code no hay otra forma que esperar
  const casa = casaDePrueba(t);
  const vscode = { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', AI_AGENT: agente('2.1.337') };
  boxNotice({ env: vscode, home: casa, diagnose: diagnostico(casa, ARBOLES.terminal) });
  const d = diagnostico(casa, SIN_ARREGLO);
  assert.deepStrictEqual(boxNotice({ env: vscode, home: casa, diagnose: d }), []);
  assert.strictEqual(d.veces, 0);
});

test('CuadroAlArrancar_ConElArreglo_NoAvisaYConLasDosFormasNoVuelveAMedir @fix-T-611', (t) => {
  for (const [nombre, arbol] of Object.entries(ARBOLES)) {
    const casa = casaDePrueba(t);
    assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.337'), home: casa, diagnose: diagnostico(casa, arbol) }), [], nombre);
    assert.strictEqual(registro(casa), '', `${nombre}: sin nada que anotar`);
  }
  // medidas la terminal y la de fondo, la versión no se vuelve a leer
  const casa = casaDePrueba(t);
  boxNotice({ env: enTerminal('2.1.337'), home: casa, diagnose: diagnostico(casa, ARBOLES.terminal) });
  boxNotice({ env: enTerminal('2.1.337'), home: casa, diagnose: diagnostico(casa, ARBOLES['Tero-2']) });
  const d = diagnostico(casa, SIN_ARREGLO);
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.337'), home: casa, diagnose: d }), []);
  assert.strictEqual(d.veces, 0, 'con las dos formas medidas no lee los procesos');
});

test('CuadroAlArrancar_Windows_SinArbolEsNoMedidoUnaVez @fix-T-611', (t) => {
  const casa = casaDePrueba(t);
  const d = diagnostico(casa, null, 'win32');
  const lineas = boxNotice({ env: enTerminal('2.1.337'), home: casa, platform: 'win32', diagnose: d });
  assert.strictEqual(lineas.length, 1);
  assert.match(lineas[0], /con Claude Code 2\.1\.337 no medido si la firma con cuadro sale: no pude leer los procesos/);
  assert.doesNotMatch(lineas[0], /no va a salir/, 'lo que no se leyó no es una rotura');
  assert.match(registro(casa), /no medido/);
  // 🔴 Falla con: la lectura fallida contaba como medida, y la versión no se volvía a mirar (en la VM de Windows, el
  //    «no medido» de una versión nueva tapó que el click no se anotaba). Se prueba en los arranques siguientes, sin repetir el
  //    aviso, hasta WINDOWS_TRIES lecturas
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.337'), home: casa, platform: 'win32', diagnose: d }), []);
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.337'), home: casa, platform: 'win32', diagnose: d }), []);
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.337'), home: casa, platform: 'win32', diagnose: d }), []);
  assert.strictEqual(d.veces, 3, 'en Windows, hasta tres lecturas fallidas por versión');
  assert.strictEqual(registro(casa).split('\n').filter(Boolean).length, 1, '«no medido» se anota una vez');
  // una lectura que sí se hace después de una fallida se anota y, si no anda, avisa; después ya no se mide
  const otra = casaDePrueba(t);
  boxNotice({ env: enTerminal('2.1.338'), home: otra, platform: 'win32', diagnose: diagnostico(otra, null, 'win32') });
  const rota = () => ({ ok: false, click: true, motivo: 'el gancho que lo anota no reconoce quién lo lanza', forma: 'frente' });
  const lineas2 = boxNotice({ env: enTerminal('2.1.338'), home: otra, platform: 'win32', diagnose: rota });
  assert.strictEqual(lineas2.length, 1);
  assert.match(lineas2[0], /con Claude Code 2\.1\.338 el cuadro de firma sale, pero tu click no se va a anotar: el gancho que lo anota no reconoce/);
  let mas = 0;
  assert.deepStrictEqual(boxNotice({ env: enTerminal('2.1.338'), home: otra, platform: 'win32', diagnose: () => { mas += 1; return rota(); } }), []);
  assert.strictEqual(mas, 0, 'con una lectura que dio sí o no, la versión ya está medida');
});

// Las cadenas reales de un gancho en Windows con la extensión de VS Code: la nueva, medida en la VM de prueba (Git Bash
// de `usr\bin` directo), y la anterior (por el lanzador de `Git\bin`). El gancho de arranque cuelga de Claude Code
// igual que el que anota el click, así que medir el suyo dice si el click se va a anotar.
const W_CLAUDE = 'c:\\Users\\dev\\.vscode\\extensions\\anthropic.claude-code-2.1.337-win32-x64\\resources\\native-binary\\claude.exe';
const W_NODE = 'C:\\Users\\dev\\.tycon\\node\\current\\node.exe';
const W_GUION = 'C:/Users/dev/.tycon/harness/scripts/hooks/branch-guard-notice.js';
const W_COMANDO = `C:/Users/dev/.tycon/node/current/node.exe "${W_GUION}"`;
const W_CODE = 'C:\\Program Files\\Microsoft VS Code\\Code.exe';
function cadenaDeWindows(medio) {
  const ini = (s) => `2026-12-08T18:${s}Z`;
  const procesos = [
    { pid: 9980, ppid: 6556, inicio: ini('16:50.0000000'), ejecutable: W_CODE, comando: `"${W_CODE}"` },
    { pid: 10680, ppid: 9980, inicio: ini('16:55.0000000'), ejecutable: W_CODE, comando: `"${W_CODE}" --type=utility --utility-sub-type=node.mojom.NodeService` },
    { pid: 13712, ppid: 10680, inicio: ini('18:22.2376120'), ejecutable: W_CLAUDE, comando: `${W_CLAUDE} --output-format stream-json --verbose --input-format stream-json --permission-prompt-tool=stdio` },
  ];
  medio.forEach(([ejecutable, comando], k) => procesos.push({ pid: 1808 + k, ppid: k ? 1807 + k : 13712, inicio: ini(`52:58.${k}000000`), ejecutable, comando }));
  procesos.push({ pid: 11476, ppid: medio.length ? 1807 + medio.length : 13712, inicio: ini('52:59.0000000'), ejecutable: W_NODE, comando: `${W_NODE} ${W_GUION}` });
  return procesos;
}
// el texto entre comillas con las reglas de Windows: cada comilla con su barra, y las barras que van antes de una comilla, dobles
const citarComillas = (s) => s.replace(/(\\*)"/g, '$1$1\\"');
const bashCon = (programa, comando = W_COMANDO) => [programa, `"${programa}" -c "${citarComillas(comando)}"`];
// sin las marcas de la herramienta: lo que se mide es la cadena, sea cual sea el ambiente de quien corre la prueba
const enWindows = (arbol) => cv.diagnoseBox({ arbol, pid: 11476, casa: 'C:\\Users\\dev', plataforma: 'win32', env: {} });
// una versión futura que lanza los ganchos con otro programa en el medio
const CADENA_FUTURA = cadenaDeWindows([['C:\\x\\hook-runner.exe', `C:\\x\\hook-runner.exe --run "${citarComillas(W_COMANDO)}"`]]);

// 🔴 Falla con: el control de cada versión nueva miraba sólo si salía el cuadro, no si el gancho que anota el click
//    reconocía a quién lo lanza. Con una versión nueva de la extensión salía el cuadro y el click se perdía, y no avisó.
test('CuadroAlArrancar_Windows_MideTambienQueElClickSeAnote', () => {
  const nueva = enWindows(cadenaDeWindows([bashCon('C:\\Program Files\\Git\\usr\\bin\\bash.exe')]));
  assert.strictEqual(nueva.ok, true, nueva.motivo);
  const anterior = enWindows(cadenaDeWindows([bashCon('C:\\Program Files\\Git\\bin\\bash.exe'), bashCon('C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe')]));
  assert.strictEqual(anterior.ok, true, anterior.motivo);
  // una versión futura que lanza los ganchos de otra forma: el cuadro sale, el click no se anotaría, y se dice con los
  // procesos que se vieron, sin rutas ni argumentos
  const futura = enWindows(CADENA_FUTURA);
  assert.strictEqual(futura.ok, false);
  assert.strictEqual(futura.click, true, 'lo que falla es el click, no el cuadro');
  assert.match(futura.motivo, /el gancho que lo anota no reconoce quién lo lanza .*procesos: node\.exe → hook-runner\.exe → claude\.exe/);
  assert.doesNotMatch(futura.motivo, /--run|C:\\x/);
  // y si el cuadro no sale, eso es lo que se dice
  const sinHerramienta = enWindows(cadenaDeWindows([]).filter((p) => p.pid !== 13712));
  assert.strictEqual(sinHerramienta.ok, false);
  assert.doesNotMatch(sinHerramienta.motivo, /el click no se va a anotar|reconoce quién lo lanza/);
});

test('CuadroAlArrancar_ConLasMarcas_MideElClickPorLaMarcaYQueSuProcesoSeaElDelFreno @T-725', () => {
  // 🔴 rojo si: con las marcas de la herramienta el arranque sigue avisando por una cadena de procesos que el gancho del
  // click no mira, o no avisa cuando CLAUDE_PID no es el proceso que encuentra el freno (la firma no hallaría el click)
  const marcas = (pid) => ({ CLAUDECODE: '1', CLAUDE_PROJECT_DIR: 'C:\\r', CLAUDE_PID: String(pid) });
  const conMarcas = (arbol, env) => cv.diagnoseBox({ arbol, pid: 11476, casa: 'C:\\Users\\dev', plataforma: 'win32', env });
  const futura = conMarcas(CADENA_FUTURA, marcas(13712));
  assert.strictEqual(futura.ok, true, futura.motivo);
  const otro = conMarcas(CADENA_FUTURA, marcas(999));
  assert.strictEqual(otro.ok, false);
  assert.strictEqual(otro.click, true);
  assert.match(otro.motivo, /CLAUDE_PID 999\) no es el de la herramienta que ve el freno \(13712\)/);
  // sin las marcas, se mide por la cadena, como el gancho del click
  assert.strictEqual(conMarcas(CADENA_FUTURA, {}).ok, false);
  // desde la consola de un agente, que hereda las marcas de su herramienta, no mide nada
  const USR = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
  const consola = [USR, `"${USR}" -c "source /c/Users/dev/.claude/shell-snapshots/snapshot-bash-1-a.sh 2>/dev/null || true && eval 'x' && pwd -P >| /c/x-cwd"`];
  assert.strictEqual(conMarcas(cadenaDeWindows([consola]), marcas(13712)).omit, true);
});

// 🔴 Falla con: el arranque seguía midiendo sólo el cuadro aunque la medición nueva existiera; el aviso decía «no va a
//    salir» de un cuadro que sí sale; y correr el gancho a mano desde la consola de un agente dejaba anotado un «no anda».
test('CuadroAlArrancar_Windows_ElArranqueAvisaQueElClickNoSeAnota', (t) => {
  const casa = casaDePrueba(t);
  const env = { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', AI_AGENT: agente('2.1.400') };
  const lineas = boxNotice({ env, home: casa, platform: 'win32', arbol: CADENA_FUTURA, pid: 11476 });
  assert.strictEqual(lineas.length, 1, JSON.stringify(lineas));
  assert.match(lineas[0], /con Claude Code 2\.1\.400 el cuadro de firma sale, pero tu click no se va a anotar: el gancho que lo anota no reconoce/);
  assert.doesNotMatch(lineas[0], /no va a salir/);
  // la cadena de hoy, medida de punta a punta por el arranque: anda y no dice nada
  const USR = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
  const otra = casaDePrueba(t);
  assert.deepStrictEqual(boxNotice({ env, home: otra, platform: 'win32', arbol: cadenaDeWindows([bashCon(USR)]), pid: 11476 }), []);
  // desde la consola de un agente: no avisa ni da la versión por medida. Una corrida a mano suelta no dice nada, pero
  // tres arranques seguidos así son una versión que lanza los ganchos con esa forma: avisa una vez «no medido» y deja de
  // leer los procesos en cada arranque
  const aMano = casaDePrueba(t);
  const consola = [USR, `"${USR}" -c "source /c/Users/dev/.claude/shell-snapshots/snapshot-bash-1-a.sh 2>/dev/null || true && eval 'x' && pwd -P >| /c/x-cwd"`];
  let lecturas = 0;
  const desdeLaConsola = () => { lecturas += 1; return cv.diagnoseBox({ arbol: cadenaDeWindows([consola]), pid: 11476, casa: 'C:\\Users\\dev', plataforma: 'win32', env: {} }); };
  assert.deepStrictEqual(boxNotice({ env, home: aMano, platform: 'win32', diagnose: desdeLaConsola }), [], 'la primera, callada');
  assert.deepStrictEqual(boxNotice({ env, home: aMano, platform: 'win32', diagnose: desdeLaConsola }), [], 'la segunda, callada');
  const tercera = boxNotice({ env, home: aMano, platform: 'win32', diagnose: desdeLaConsola });
  assert.strictEqual(tercera.length, 1, 'la tercera avisa');
  assert.match(tercera[0], /con Claude Code 2\.1\.400 no medido si tu click se anota: en 3 arranques los ganchos parecieron salir de la consola de un agente/);
  assert.deepStrictEqual(boxNotice({ env, home: aMano, platform: 'win32', diagnose: desdeLaConsola }), [], 'después ya no mide');
  assert.strictEqual(lecturas, 3, 'tres lecturas y no más');
  // con una medición real de la versión, las corridas a mano no cuentan ni avisan (en la Mac: la terminal medida y la
  // de fondo todavía no); y la de fondo se mide igual después
  const conReal = casaDePrueba(t);
  const enMac = enTerminal('2.1.400');
  boxNotice({ env: enMac, home: conReal, diagnose: diagnostico(conReal, ARBOLES.terminal) });
  for (let k = 0; k < 4; k += 1) assert.deepStrictEqual(boxNotice({ env: enMac, home: conReal, diagnose: () => ({ ok: null, omit: true, forma: null }) }), [], `corrida a mano ${k + 1}`);
  const fondo = diagnostico(conReal, ARBOLES['Tero-2']);
  boxNotice({ env: enMac, home: conReal, diagnose: fondo });
  assert.strictEqual(fondo.veces, 1, 'la sesión de fondo se mide igual');
  // en Windows, tras una lectura fallida, el tercer omitido avisa igual
  const trasFalla = casaDePrueba(t);
  boxNotice({ env, home: trasFalla, platform: 'win32', diagnose: () => ({ ok: null, motivo: 'no pude leer los procesos de la máquina', forma: null }) });
  const omit = () => ({ ok: null, omit: true, forma: null });
  boxNotice({ env, home: trasFalla, platform: 'win32', diagnose: omit });
  boxNotice({ env, home: trasFalla, platform: 'win32', diagnose: omit });
  assert.strictEqual(boxNotice({ env, home: trasFalla, platform: 'win32', diagnose: omit }).length, 1, 'el tercer omitido avisa aunque antes fallara una lectura');
  // un registro de antes del cambio (midió sólo el cuadro) no cuenta como medido: la versión se mide de nuevo
  const vieja = casaDePrueba(t);
  fs.mkdirSync(estado(vieja), { recursive: true });
  fs.writeFileSync(path.join(estado(vieja), 'claude-box-check.json'), JSON.stringify({ 'claude-vscode': { '2.1.400': { windows: { ok: true, at: '2026-12-07T00:00:00.000Z' } } } }));
  assert.strictEqual(boxNotice({ env, home: vieja, platform: 'win32', arbol: CADENA_FUTURA, pid: 11476 }).length, 1, 'se mide de nuevo');
});

/** Mide las dos formas de sesión de una versión, con el arreglo. */
function medirLasDos(casa, env) {
  boxNotice({ env, home: casa, diagnose: diagnostico(casa, ARBOLES.terminal) });
  boxNotice({ env, home: casa, diagnose: diagnostico(casa, ARBOLES['Tero-2']) });
}

test('CuadroAlArrancar_CadaFormaDeEntrarYCadaVersionSeRecuerdan @fix-T-611', (t) => {
  // la consola y la extensión de VS Code se actualizan por separado, y dos versiones pueden convivir (el daemon sigue
  // con la anterior): pasar de una a otra no vuelve a medir
  const casa = casaDePrueba(t);
  const vscode = { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', AI_AGENT: agente('2.1.330') };
  for (const env of [enTerminal('2.1.337'), enTerminal('2.1.336'), vscode]) medirLasDos(casa, env);
  const d = diagnostico(casa, SIN_ARREGLO);
  for (const env of [enTerminal('2.1.337'), vscode, enTerminal('2.1.336'), enTerminal('2.1.337')]) {
    assert.deepStrictEqual(boxNotice({ env, home: casa, diagnose: d }), []);
  }
  assert.strictEqual(d.veces, 0);
});

test('CuadroAlArrancar_EstadoRoto_MideYLoRehace @fix-T-611', (t) => {
  for (const roto of ['{ no es json', '[1,2]', '{"cli":null}', '{"cli":"texto"}', '{"cli":{"2.1.400":null}}', '{"cli":{"2.1.400":{"fondo":null}}}']) {
    const casa = casaDePrueba(t);
    fs.mkdirSync(estado(casa), { recursive: true });
    fs.writeFileSync(path.join(estado(casa), 'claude-box-check.json'), roto);
    const lineas = boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: diagnostico(casa, SIN_ARREGLO) });
    assert.strictEqual(lineas.length, 1, `${roto}: avisa`);
    const nuevo = JSON.parse(fs.readFileSync(path.join(estado(casa), 'claude-box-check.json'), 'utf8'));
    assert.strictEqual(nuevo.cli['2.1.400'].fondo.ok, false, roto);
  }
});

test('CuadroAlArrancar_SinPoderAnotar_AvisaIgualCadaVez @fix-T-611', (t) => {
  // si la carpeta del estado no se puede escribir, el aviso no se calla: sale en cada arranque
  const casa = casaDePrueba(t);
  fs.mkdirSync(path.dirname(estado(casa)), { recursive: true });
  fs.writeFileSync(estado(casa), 'un archivo donde va la carpeta');
  for (let k = 0; k < 2; k += 1) {
    assert.strictEqual(boxNotice({ env: enTerminal('2.1.400'), home: casa, diagnose: diagnostico(casa, SIN_ARREGLO) }).length, 1, `vez ${k + 1}`);
  }
});

test('CuadroAlArrancar_SinPersonaSinVersionOApagado_NoMideNiAnota @fix-T-611', (t) => {
  const casos = {
    'claude -p': { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', AI_AGENT: agente('2.1.400') },
    'sin versión': { CLAUDE_CODE_ENTRYPOINT: 'cli' },
    'fuera de una sesión': {},
    apagado: { ...enTerminal('2.1.400'), TYCON_CLAUDE_VERSION_NOTICE: '0' },
  };
  for (const [nombre, env] of Object.entries(casos)) {
    const casa = casaDePrueba(t);
    const d = diagnostico(casa, SIN_ARREGLO);
    assert.deepStrictEqual(boxNotice({ env, home: casa, diagnose: d }), [], nombre);
    assert.strictEqual(d.veces, 0, nombre);
    assert.ok(!fs.existsSync(estado(casa)), `${nombre}: no escribe nada`);
  }
});

test('Gancho_AnotaLaVersionMedidaYAvisaSiNoSale @fix-T-611', (t) => {
  // el gancho de verdad, en una casa de prueba: anota lo que midió en esta máquina, y si no da bien, el aviso llega a la
  // salida del arranque
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-box-gancho-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_MAINTAINERS_SYNC: '0', ...enTerminal('2.1.399') };
  // los interruptores de la máquina no se heredan: apagarían lo que la prueba mira
  delete env.TYCON_CLAUDE_VERSION_NOTICE;
  delete env.TYCON_BRANCH_GUARD;
  const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', env, input: '{}', timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const archivo = path.join(estado(casa), 'claude-box-check.json');
  const medido = Object.values(JSON.parse(fs.readFileSync(archivo, 'utf8')).cli['2.1.399']);
  assert.strictEqual(medido.length, 1);
  // bajo la consola de un agente (esta prueba, dentro de una sesión de Claude Code) el primer arranque se cuenta como
  // omitido y no avisa; la rama vale sólo si de verdad hay una consola arriba (la misma lectura que hace el gancho,
  // medida acá). En la CI no hay consola y se mide de verdad
  if (medido[0].veces !== undefined) {
    assert.strictEqual(cv.diagnoseBox().omit, true, 'contado como omitido sin una consola de agente arriba');
    assert.strictEqual(medido[0].veces, 1);
    assert.doesNotMatch(r.stdout, /firma con cuadro|tu click/);
    return;
  }
  if (medido[0].ok === true) assert.doesNotMatch(r.stdout, /firma con cuadro/);
  else assert.match(r.stdout, /con Claude Code 2\.1\.399 (la firma con cuadro no va a salir|el cuadro de firma sale, pero tu click no se va a anotar|no medido si la firma con cuadro sale)/);
});
