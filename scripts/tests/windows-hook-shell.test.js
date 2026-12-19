'use strict';
/**
 * windows-hook-shell.test.js — el banco de controles lanza en Windows cada freno con el comando que el instalador
 * registra, y juzga lo que contesta como lo juzga el asistente.
 *
 * POR QUÉ. En Windows PowerShell cambia el 2 de un programa por 1, que el asistente toma como aviso: un freno que sale
 * con 2 deja pasar el comando. Los frenos en Windows contestan entonces con la respuesta «deny» y 0. Si el banco los
 * lanzara con otro comando que el registrado, mediría algo que las máquinas no corren; y si sólo aceptara el 2, daría
 * por roto un freno que frena.
 *
 * QUÉ MIDE. Que con `--launch` el banco arma el comando registrado (el mismo texto que escribe el aplicador, también el
 * de la entrada única de los frenos de consola), y lanza como siempre un gancho que la lista no registra o un caso que
 * trae su guion o sus argumentos; que en Windows un 0 con la respuesta «deny» cuenta como el 2 esperado, y un 0 sin
 * respuesta no; y que en un caso que debe pasar, negar con «deny» es rojo, en cualquier sistema.
 *
 * Correr:   node --test scripts/tests/windows-hook-shell.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const B = require(path.join(ROOT, 'scripts', 'controls-bench', 'runner.js'));
const A = require(path.join(ROOT, 'scripts', 'setup', 'apply-hooks.js'));

const fwd = (p) => String(p).replace(/\\/g, '/');

function temporal(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'hook-shell-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Un árbol de juguete con su freno y la lista que lo registra, como lo vería el aplicador. */
function arbol(t) {
  const tree = temporal(t);
  const hooksDir = path.join(tree, 'scripts', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.mkdirSync(path.join(tree, 'scripts', 'lib'), { recursive: true });
  for (const f of ['node-floor.js', 'run-sh-hook.js']) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', f), path.join(tree, 'scripts', 'lib', f));
  for (const f of ['juguete.js', 'miembro.js', 'pre-bash.js', 'cierre.js']) fs.writeFileSync(path.join(hooksDir, f), '// gancho de juguete\n');
  const H = (event, matcher, spec, extra = {}) => ({ event, matcher, spec, label: spec, when: 'always', platforms: { windows: true }, steps: ['all'], effect: 'records', ...extra });
  const list = { hooks: [
    H('PreToolUse', 'Edit|Write', '@tcg:juguete.js', { effect: 'blocks' }),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:miembro.js', { effect: 'blocks', group: 'pre-bash' }),
    H('Stop', '', '@tcg:cierre.js', { effect: 'blocks' }),
  ] };
  return { tree, hooksDir, list, abs: (n) => path.join(hooksDir, n) };
}

const SIN_NODE = { own: false, prefix: 'node', switch: 'on' };

// 🔴 Atrapa: el banco lanzando por PowerShell un `node "<guion>"` armado aparte, que no es lo que corre en las máquinas.
test('T19 Banco_LanzaConElComandoRegistrado @story-10.25 @ac-20', (t) => {
  const T = arbol(t);
  const ctx = { platform: 'win32', pwsh: 'C:/Program Files/PowerShell/7/pwsh.exe', hooksList: T.list, interp: SIN_NODE, tree: T.tree };
  const juguete = T.abs('juguete.js');
  const cmd = B.registeredCommand({ script: juguete, hookDef: { event: 'PreToolUse' }, caseDef: {} }, ctx);
  // lo que escribe el aplicador para ese freno, en la misma máquina
  const decision = A.decide(Object.assign({ superseded: [], legacy_fragments: [] }, T.list), { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const settings = { hooks: {} };
  A.applyToSettings(settings, { list: T.list, decision, platform: 'windows', hooksDir: T.hooksDir, skills: path.join(T.tree, 'skills'), env: {}, check: false, settingsPath: path.join(T.tree, 'settings.json'), floor: path.join(T.tree, 'scripts', 'lib', 'node-floor.js'), runSh: path.join(T.tree, 'scripts', 'lib', 'run-sh-hook.js'), interp: SIN_NODE });
  const escrito = settings.hooks.PreToolUse.flatMap((g) => g.hooks).map((h) => h.command).find((c) => c.endsWith(`"${fwd(juguete)}"`));
  assert.strictEqual(cmd, escrito, 'el banco lanza el comando que escribió el aplicador');
  assert.match(cmd, /run-sh-hook\.js" --gate "/, 'el freno va por el lanzador con --gate');
  // por PowerShell y por el bash de Git, ese mismo texto
  assert.deepStrictEqual(B.launchCommand('pwsh', cmd, ctx), [ctx.pwsh, '-NoProfile', '-NonInteractive', '-Command', cmd]);
  const gb = Object.assign({}, ctx, { env: { TYCON_GIT_BASH: 'C:/Program Files/Git/bin/bash.exe' }, exists: () => true });
  assert.deepStrictEqual(B.launchCommand('gitbash', cmd, gb), [B.benchShell(gb).path, '-c', cmd]);
  assert.strictEqual(B.launchCommand('pwsh', cmd, { platform: 'linux' }), null, 'fuera de Windows no hay con qué lanzar');
  // un freno de la entrada única, por la entrada, con ese freno solo
  const miembro = B.registeredCommand({ script: T.abs('miembro.js'), hookDef: { event: 'PreToolUse' }, caseDef: {} }, ctx);
  assert.strictEqual(miembro, `node "${fwd(path.join(T.tree, 'scripts', 'lib', 'node-floor.js'))}" --gate "${fwd(T.abs('pre-bash.js'))}" --member "${fwd(T.abs('miembro.js'))}" "Bash|PowerShell"`);
  // un cierre de turno, con su forma de siempre (sin el lanzador)
  assert.strictEqual(B.registeredCommand({ script: T.abs('cierre.js'), hookDef: { event: 'Stop' }, caseDef: {} }, ctx), `node "${fwd(path.join(T.tree, 'scripts', 'lib', 'node-floor.js'))}" "${fwd(T.abs('cierre.js'))}"`);
});

// Un gancho que la lista no registra, o un caso con su propio guion o sus argumentos, se lanza como lo escribe el caso.
test('T19 Banco_CasoConGuionOArgumentosPropios_NoTomaElRegistrado @story-10.25 @ac-20', (t) => {
  const T = arbol(t);
  const ctx = { platform: 'win32', hooksList: T.list, interp: SIN_NODE, tree: T.tree };
  const juguete = T.abs('juguete.js');
  assert.strictEqual(B.registeredCommand({ script: path.join(T.tree, 'correr.sh'), hookDef: { event: 'PreToolUse' }, caseDef: {} }, ctx), null, 'no registrado');
  assert.strictEqual(B.registeredCommand({ script: juguete, hookDef: { event: 'PreToolUse' }, caseDef: { script: juguete } }, ctx), null, 'guion propio del caso');
  assert.strictEqual(B.registeredCommand({ script: juguete, hookDef: { event: 'PreToolUse' }, caseDef: { args: ['--gate'] } }, ctx), null, 'argumentos del caso');
  assert.strictEqual(B.registeredCommand({ script: juguete, hookDef: { event: 'PreToolUse', args: ['x'] }, caseDef: {} }, ctx), null, 'argumentos del gancho');
  assert.strictEqual(B.registeredCommand({ script: juguete, hookDef: { event: 'PostToolUse' }, caseDef: {} }, ctx), null, 'otro evento');
});

// El contador del laboratorio de Windows lee el intérprete de un freno por el lanzador según la extensión del guion.
// 🔴 Atrapa: un freno JS por el lanzador contado como uno de bash.
test('T18 Contador_FrenoJsPorElLanzador_EsNode @story-10.25 @ac-19', () => {
  const count = require(path.join(ROOT, 'scripts', 'tests', 'windows', 'count-hooks.js'));
  const CLONE = 'C:/lab/work/harness-clone';
  const js = `node "${CLONE}/scripts/lib/node-floor.js" --gate "${CLONE}/scripts/lib/run-sh-hook.js" --gate "${CLONE}/scripts/hooks/freno.js"`;
  const sh = `C:/lab/profile/.tycon/node/current/node.exe "${CLONE}/scripts/lib/run-sh-hook.js" --gate "${CLONE}/scripts/hooks/freno.sh"`;
  assert.deepStrictEqual(count.commandFile(js), { runner: 'node', file: `${CLONE}/scripts/hooks/freno.js` });
  assert.deepStrictEqual(count.commandFile(sh), { runner: 'bash', file: `${CLONE}/scripts/hooks/freno.sh` });
});

/** Un freno de juguete: escribe `stdout`, `stderr` y sale con `code`. */
function freno(dir, name, { code = 0, stdout = '', stderr = '' } = {}) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `process.stdout.write(${JSON.stringify(stdout)});\nprocess.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(${code});\n`);
  return p;
}
const DENY = (motivo) => `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: motivo } })}\n`;
const caso = (type, expect) => ({ id: 'c', type, stdin: { tool_name: 'Bash', tool_input: { command: 'x' } }, expect });
const correr = (hook, c, platform) => B.runCase('claude', hook, c, { platform, env: { ...process.env, TYCON_GIT_BASH: '/bin/sh' }, exists: () => true });

// 🔴 Atrapa: un freno que frena de verdad en Windows (0 con «deny») contado como roto, o un 0 sin respuesta contado
// como freno.
test('T19 Banco_EnWindows_CeroConDenyCuentaComoDos_YSinRespuestaNo @story-10.25 @ac-20', (t) => {
  const dir = temporal(t);
  const niega = { hook: 'niega.js', script: freno(dir, 'niega.js', { stdout: DENY('frené por la regla X') }), event: 'PreToolUse', matcher: 'Bash' };
  const espera2 = caso('must-block', { exit: 2, stderr_re: ['regla X'] });
  const win = correr(niega, espera2, 'win32');
  assert.strictEqual(win.pass, true, win.failures.join(' | '));
  const linux = correr(niega, espera2, 'linux');
  assert.strictEqual(linux.pass, false, 'fuera de Windows el 2 es el 2');
  assert.match(linux.failures.join(' '), /exit=0 esperado=2/);
  // un 0 sin respuesta sigue rojo
  const calla = { hook: 'calla.js', script: freno(dir, 'calla.js'), event: 'PreToolUse', matcher: 'Bash' };
  assert.strictEqual(correr(calla, espera2, 'win32').pass, false);
  // la respuesta con otro código sigue roja
  const raro = { hook: 'raro.js', script: freno(dir, 'raro.js', { code: 1, stdout: DENY('regla X') }), event: 'PreToolUse', matcher: 'Bash' };
  assert.match(correr(raro, espera2, 'win32').failures.join(' '), /exit=1 esperado=2/);
  // el motivo no cubre lo que el caso espera: rojo
  assert.match(correr(niega, caso('must-block', { exit: 2, stderr_re: ['otra cosa'] }), 'win32').failures.join(' '), /stderr no matchea/);
});

// 🔴 Atrapa: un freno que niega de más con «deny» y 0 contado como verde en un caso que debe pasar.
test('T19 Banco_CasoQueDebePasar_DenyEsRojo @story-10.25 @ac-20', (t) => {
  const dir = temporal(t);
  const niega = { hook: 'niega.js', script: freno(dir, 'niega.js', { stdout: DENY('negué de más') }), event: 'PreToolUse', matcher: 'Bash' };
  for (const platform of ['win32', 'linux']) {
    const r = correr(niega, caso('must-not-block', {}), platform);
    assert.strictEqual(r.pass, false, platform);
    assert.match(r.failures.join(' '), /negó con «deny» y no debía/);
  }
  const pasa = { hook: 'pasa.js', script: freno(dir, 'pasa.js'), event: 'PreToolUse', matcher: 'Bash' };
  assert.strictEqual(correr(pasa, caso('must-not-block', {}), 'win32').pass, true);
});

/** Una consola de juguete: anota el comando que recibe (`-Command <comando>`) y lo corre, o contesta `respuesta`. */
function consola(dir, { respuesta = null } = {}) {
  const anotado = path.join(dir, 'comando-recibido.txt');
  const p = path.join(dir, 'pwsh-de-juguete');
  // la respuesta va por un archivo: dentro del guion, un acento grave o una comilla la cambiarían
  const archivo = path.join(dir, 'respuesta.txt');
  if (respuesta !== null) fs.writeFileSync(archivo, respuesta);
  const cuerpo = respuesta === null ? '/bin/sh -c "$1"\nexit $?\n' : `cat ${JSON.stringify(archivo)}\nexit 0\n`;
  fs.writeFileSync(p, `#!/bin/sh\nshift 3\nprintf '%s' "$1" > ${JSON.stringify(anotado)}\n${cuerpo}`, { mode: 0o755 });
  return { pwsh: p, recibido: () => fs.readFileSync(anotado, 'utf8') };
}

// Un caso del banco corrido de punta a punta con `--launch`: la consola recibe el comando del instalador, el freno corre
// detrás del lanzador, y su 2 vuelve como «deny» con 0, que en Windows cuenta como el 2 esperado.
// 🔴 Atrapa: el banco volviendo a lanzar con un comando armado aparte; el motivo de la negativa perdido en el camino.
test('T19 Banco_CasoPorLaConsola_RecibeElComandoRegistrado @story-10.25 @ac-20', { skip: process.platform === 'win32' ? 'usa /bin/sh como consola de juguete' : false }, (t) => {
  const T = arbol(t);
  fs.writeFileSync(T.abs('juguete.js'), "process.stderr.write('frené por la regla Z');\nprocess.exit(2);\n");
  const C = consola(temporal(t));
  const ctx = { platform: 'win32', launch: 'pwsh', pwsh: C.pwsh, hooksList: T.list, interp: SIN_NODE, tree: T.tree, env: { ...process.env, TYCON_GIT_BASH: '/bin/sh' }, exists: () => true };
  const hook = { hook: 'juguete.js', script: T.abs('juguete.js'), event: 'PreToolUse', matcher: 'Edit|Write' };
  const c = { id: 'frena', type: 'must-block', stdin: { tool_name: 'Edit', tool_input: { file_path: 'x' } }, expect: { exit: 2, stderr_re: ['regla Z'] } };
  const r = B.runCase('claude', hook, c, ctx);
  assert.strictEqual(r.pass, true, r.failures.join(' | '));
  assert.strictEqual(C.recibido(), B.registeredCommand({ script: hook.script, hookDef: hook, caseDef: c }, ctx), 'la consola recibió el comando registrado');
  assert.strictEqual(r.lanzado, 'comando registrado');
});

// 🔴 Atrapa: una negativa del lanzador porque el freno NO corrió (sin Git Bash, sin el archivo, Node viejo) contada como
// un freno que frenó: daría un verde sin medir.
test('T19 Banco_NegativaDelLanzadorSinCorrer_NoMedido @story-10.25 @ac-20', { skip: process.platform === 'win32' ? 'usa /bin/sh como consola de juguete' : false }, (t) => {
  const T = arbol(t);
  const hook = { hook: 'juguete.js', script: T.abs('juguete.js'), event: 'PreToolUse', matcher: 'Edit|Write' };
  const c = { id: 'frena', type: 'must-block', stdin: { tool_name: 'Edit', tool_input: { file_path: 'x' } }, expect: { exit: 2, stderr_re: ['juguete'] } };
  for (const motivo of ['🛑 tycon: el freno juguete.js no pudo correr: no encontré Git Bash. Por seguridad, el comando no sigue.', 'Node 12.11.1: el arnés necesita Node 20 o más; corré `x`']) {
    const C = consola(temporal(t), { respuesta: DENY(motivo) });
    const ctx = { platform: 'win32', launch: 'pwsh', pwsh: C.pwsh, hooksList: T.list, interp: SIN_NODE, tree: T.tree, env: { ...process.env, TYCON_GIT_BASH: '/bin/sh' }, exists: () => true };
    const r = B.runCase('claude', hook, c, ctx);
    assert.strictEqual(r.nomedido, true, `${motivo}: ${r.failures.join(' | ')}`);
    assert.match(r.failures.join(' '), /el freno no corrió por el comando registrado/);
  }
  // la negativa del freno mismo sí cuenta
  assert.strictEqual(B.launcherDenial(B.saidInJson(DENY('frené por la regla juguete'))), null);
});

// 🔴 Atrapa: la entrada única negando porque su freno murió o venció, contada como «frenó». Las salidas son las reales
// de la entrada (`combine`) en Windows, no un texto copiado.
test('T19 Banco_EntradaUnicaConElFrenoMuertoOVencido_NoMedido @story-10.25 @ac-20', () => {
  const PB = require(path.join(__dirname, '..', 'hooks', 'pre-bash.js'));
  const base = { file: '/x/scripts/hooks/juguete.sh', stdout: '', stderr: '', frenaAlVencer: true };
  const murio = PB.combine([{ ...base, code: null, timedOut: false }], { platform: 'win32' });
  const vencio = PB.combine([{ ...base, code: null, timedOut: true }], { platform: 'win32' });
  for (const [que, r] of [['murió', murio], ['venció', vencio]]) {
    assert.ok(B.launcherDenial(B.saidInJson(r.stdout)), `${que}: es la entrada que niega sin decidir, no el freno`);
  }
  const frenó = PB.combine([{ ...base, code: 2, stderr: '🛑 frené por la regla juguete' }], { platform: 'win32' });
  assert.strictEqual(B.launcherDenial(B.saidInJson(frenó.stdout)), null, 'el freno que salió 2 sí cuenta');
});

// 🔴 Atrapa: un freno registrado dos veces en el mismo evento lanzado con la entrada de otra herramienta; una ruta que un
// shell leería mal lanzada igual.
test('T19 Banco_EntradaPorHerramienta_YRutaInsegura @story-10.25 @ac-20', (t) => {
  const T = arbol(t);
  T.list.hooks.push({ event: 'PreToolUse', matcher: 'Bash|PowerShell', spec: '@tcg:juguete.js', label: 'aviso', when: 'always', platforms: { windows: true }, steps: ['all'], effect: 'warns' });
  const ctx = { platform: 'win32', hooksList: T.list, interp: SIN_NODE, tree: T.tree };
  const por = (tool) => B.registeredCommand({ script: T.abs('juguete.js'), hookDef: { event: 'PreToolUse' }, caseDef: { stdin: { tool_name: tool } } }, ctx);
  assert.match(por('Edit'), /run-sh-hook\.js" --gate "/, 'Edit: la entrada que frena, por el lanzador');
  assert.doesNotMatch(por('Bash'), /run-sh-hook/, 'Bash: la entrada que avisa, sin el lanzador');
  assert.strictEqual(por('Read'), null, 'Read: ninguna entrada la recibe, va armado aparte');
  const insegura = path.join(temporal(t), 'lab$x');
  fs.mkdirSync(path.join(insegura, 'scripts', 'hooks'), { recursive: true });
  const script = path.join(insegura, 'scripts', 'hooks', 'juguete.js');
  fs.writeFileSync(script, '// juguete\n');
  assert.throws(() => B.registeredCommand({ script, hookDef: { event: 'PreToolUse' }, caseDef: {} }, ctx), /NO MEDIDO: la ruta .* trae «\$»/);
});

// Con la lista real del arnés (no una armada a mano): un freno JS suelto antes de una herramienta, por el lanzador.
test('T19 Banco_ListaReal_FrenoSueltoPorElLanzador @story-10.25 @ac-20', () => {
  const ctx = { platform: 'win32', interp: SIN_NODE, tree: ROOT };
  const cmd = B.registeredCommand({ script: path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js'), hookDef: { event: 'PreToolUse' }, caseDef: {} }, ctx);
  assert.strictEqual(cmd, `node "${fwd(path.join(ROOT, 'scripts', 'lib', 'node-floor.js'))}" --gate "${fwd(path.join(ROOT, 'scripts', 'lib', 'run-sh-hook.js'))}" --gate "${fwd(path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js'))}"`);
});

// Con `--launch`, lo que el asistente ve (el motivo de la negativa y los avisos del JSON) cuenta como la salida de error.
test('T19 Banco_PorLaConsola_MotivoYAvisosComoSalidaDeError @story-10.25 @ac-20', () => {
  const stdout = `${DENY('frené por la regla Q')}${JSON.stringify({ systemMessage: 'aviso S' })}\n`;
  const visto = B.judgedResult({ status: 0, stdout, stderr: '' }, { expect: {} }, { platform: 'linux' }, 'pwsh');
  assert.match(visto.stderr, /regla Q/);
  assert.match(visto.stderr, /aviso S/);
  assert.strictEqual(visto.status, 0, 'fuera de Windows el código no cambia');
  const sinLanzar = B.judgedResult({ status: 0, stdout, stderr: '' }, { expect: {} }, { platform: 'linux' }, null);
  assert.strictEqual(sinLanzar.stderr, '', 'sin --launch, la salida de error es la del gancho');
});

// 🔴 Atrapa: el cartel de un freno que niega con «deny» clasificado sobre el JSON crudo (comillas escapadas), que
// esconde el comando de salida que el motivo sí trae.
test('T19 Banco_EnWindows_CartelSobreElMotivoDecodificado @story-10.25 @ac-20', (t) => {
  const dir = temporal(t);
  const motivo = '🛑 frené por la regla W.\nPara seguir: node "C:/lab/x/arreglar.js" ahora';
  const niega = { hook: 'niega.js', script: freno(dir, 'niega.js', { stdout: DENY(motivo) }), event: 'PreToolUse', matcher: 'Bash' };
  const r = correr(niega, caso('must-block', { exit: 2, stderr_re: ['regla W'] }), 'win32');
  assert.strictEqual(r.pass, true, r.failures.join(' | '));
  assert.strictEqual(r.cartel, 'comando', 'el comando del motivo se ve');
});

// 🔴 Atrapa: un freno que niega con «deny» y 0 pasando por un caso «debe callar» o «debe correr», que sólo miran el código.
test('T19 Banco_CasoQueNoEsDeFrenar_NegarEsRojo @story-10.25 @ac-20', (t) => {
  const dir = temporal(t);
  const niega = { hook: 'niega.js', script: freno(dir, 'niega.js', { stdout: DENY('negué de más') }), event: 'PreToolUse', matcher: 'Bash' };
  const quieto = correr(niega, caso('must-stay-quiet', { stdout_not_re: ['nada'] }), 'win32');
  assert.match(quieto.failures.join(' '), /y el caso no lo espera/);
  const corre = correr(niega, caso('must-run', { stderr_re: ['.*'] }), 'win32');
  assert.match(corre.failures.join(' '), /y el caso no lo espera/);
  // un caso que espera la respuesta en su salida, no
  const espera = correr(niega, caso('must-emit', { stdout_re: ['permissionDecision'] }), 'win32');
  assert.doesNotMatch(espera.failures.join(' '), /y el caso no lo espera/);
});

// 🔴 Atrapa: el motivo de una negativa copiado al texto del fallo sin tapar las claves (el fallo llega al resumen público).
test('T19 Banco_MotivoEnElFallo_SinClaves @story-10.25 @ac-20', (t) => {
  const dir = temporal(t);
  const clave = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const niega = { hook: 'niega.js', script: freno(dir, 'niega.js', { stdout: DENY(`negué con ${clave}`) }), event: 'PreToolUse', matcher: 'Bash' };
  const quieto = correr(niega, caso('must-not-block', {}), 'win32');
  assert.match(quieto.failures.join(' '), /negó con «deny»/);
  assert.ok(!quieto.failures.join(' ').includes(clave), 'la clave no llega al fallo');
  const callado = correr(niega, caso('must-stay-quiet', { stdout_not_re: ['nada'] }), 'win32');
  assert.ok(!callado.failures.join(' ').includes(clave), 'tampoco en un caso que debe callar');
});

// Un JSON escrito en varios renglones es una respuesta igual: el asistente lee la salida entera.
test('T19 Banco_RespuestaEnVariosRenglones_SeLee @story-10.25 @ac-20', () => {
  const varios = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'regla V' } }, null, 2);
  const said = B.saidInJson(varios);
  assert.strictEqual(said.deny, true);
  assert.strictEqual(said.reason, 'regla V');
});
