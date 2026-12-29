'use strict';
/**
 * owner-window-windows-console.test.js — la consola Bash de la herramienta en Windows, como la reconoce la firma por el
 * cuadro, y lo que dice la ventana nueva cuando no firma.
 *
 * Caso: en Windows la herramienta manda `\builtin shopt -u extglob`, y la forma medida esperaba `shopt` sin el prefijo.
 * La cadena de procesos no se reconocía y toda firma por el cuadro se rechazaba, con un motivo que no decía cuál de los
 * seis requisitos había fallado. Y la ventana que se abría y se cerraba sin que el comando de adentro arrancara decía
 * «no pude abrir la ventana».
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ow = require('../lib/owner-window.js');
const rw = require('../../skills/tycon-pipeline/scripts/lib/runtime-waiver.js');
const R = require('../lib/owner-window-rules.js');
const { tiempoDeProcesador } = require('./lib/time-budget.js');

const CASA = 'C:\\Users\\dev';
const GIT = 'C:\\Program Files\\Git';
const W_BIN = `${GIT}\\bin\\bash.exe`;
const W_USR = `${GIT}\\bin\\..\\usr\\bin\\bash.exe`;
const CLAUDE = 'C:\\Users\\dev\\.vscode\\extensions\\anthropic.claude-code-2.1.331-win32-x64\\resources\\native-binary\\claude.exe';
const TOOL = { pid: 100, ppid: 40, ejecutable: CLAUDE, comando: `${CLAUDE} --output-format stream-json --verbose` };
const CMD = 'node C:/h/marker.js adhoc set --for-session ses-a';
const msys = (casa) => String(casa).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
// el texto de `-c` con las reglas de Windows: la comilla con barra, y las barras antes de ella o del cierre, dobles
const citar = (s) => `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
const linea = (programa, texto) => `"${programa}" -c ${citar(texto)}`;

// La línea medida en Windows (la de owner-window.test.js) con el único cambio que se midió en la versión nueva de la
// extensión: el `shopt` con `\builtin` adelante, como los bloques que siguen. Del resto de esa línea sólo se vio un tramo.
const lineaConBuiltin = (casa, cmd) => String.raw`source <msys>/.claude/shell-snapshots/snapshot-bash-1796320092064-v116zi.sh 2>/dev/null || true && export TEMP='<casa>\AppData\Local\Temp' TMP='<casa>\AppData\Local\Temp' && \builtin shopt -u extglob 2>/dev/null || true && { \builtin unalias -- 'which'; \builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && { \builtin unalias -- 'unsetenv'; \builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<cmd>' < /dev/null && pwd -P >| <msys>/AppData/Local/Temp/claude-34a0-cwd`
  .split('<msys>').join(msys(casa)).split('<casa>').join(casa).split('<cmd>').join(cmd.replace(/'/g, `'"'"'`));

/** El mapa de procesos de la consola: `niveles` de arriba hacia abajo; el último es el padre del guion (pid 400). */
function cadena(niveles, { tool = TOOL } = {}) {
  const procesos = niveles.map(([programa, texto, ejecutable], k) => ({ pid: 300 + k, ppid: k ? 299 + k : tool.pid, ejecutable: ejecutable || programa, comando: linea(programa, texto) }));
  const yo = { pid: 400, ppid: 299 + niveles.length, ejecutable: 'C:\\Program Files\\nodejs\\node.exe', comando: `node ${CMD}` };
  const m = new Map([tool, ...procesos, yo].filter(Boolean).map((p) => [p.pid, p]));
  return { m, yo };
}

// 🔴 Falla con: la forma que espera `shopt` sin `\builtin`: en Windows toda firma por el cuadro se rechaza.
test('Windows_ShoptConBuiltin_SeReconoce', () => {
  const texto = lineaConBuiltin(CASA, CMD);
  assert.strictEqual(ow.desenvolverWindows(linea(W_USR, texto), CASA), CMD);
  // sin el prefijo, como antes, también
  assert.strictEqual(ow.desenvolverWindows(linea(W_USR, texto.replace('\\builtin shopt', 'shopt')), CASA), CMD);
  // lo que no es ese prefijo no pasa: otro comando delante de `shopt`
  for (const otro of ['otro.exe shopt', '\\builtin \\builtin shopt', 'builtin2 shopt']) {
    assert.strictEqual(ow.desenvolverWindows(linea(W_USR, texto.replace('\\builtin shopt', otro)), CASA), null, otro);
  }
  // y la cadena entera, con los tres niveles medidos, se reconoce
  const { m, yo } = cadena([[W_BIN, texto], [W_USR, texto], [W_USR, texto]]);
  assert.deepStrictEqual(ow.consolaDeWindows(m, yo, CASA).comando, CMD);
});

// 🔴 Falla con: un mismo motivo para los seis requisitos («en la forma medida en Windows»), que no dice cuál falló.
test('Windows_ConsolaNoReconocida_DiceQueRequisitoFallo', () => {
  const texto = lineaConBuiltin(CASA, CMD);
  const motivo = (niveles, o) => { const { m, yo } = cadena(niveles, o); return ow.consolaDeWindows(m, yo, CASA).motivo || ''; };
  const casos = {
    // un nivel con otra forma corta la subida: lo que queda arriba no es la herramienta
    'un nivel con otra forma': [[[W_BIN, texto], [W_USR, `${texto} && otro.exe`], [W_USR, texto]], /la consola no es de la herramienta \(arriba de la consola: bash\.exe\)/],
    'otro comando en un nivel': [[[W_BIN, texto], [W_USR, lineaConBuiltin(CASA, 'node otro.js')], [W_USR, texto]], /mismo comando/],
    'el de bin abajo de uno de usr\\bin': [[[W_USR, texto], [W_BIN, texto], [W_USR, texto]], /a lo sumo y arriba de todo, el de bin/],
    'dos de bin': [[[W_BIN, texto], [W_BIN, texto]], /a lo sumo y arriba de todo, el de bin/],
    'dos carpetas de Git': [[[W_BIN, texto], [`D:\\Otro\\Git\\usr\\bin\\bash.exe`, texto]], /misma carpeta de Git/],
    'un ejecutable que no es el de su línea': [[[W_BIN, texto], [W_USR, texto, 'C:\\otro\\bash.exe'], [W_USR, texto]], /ejecutable/],
  };
  for (const [que, [niveles, esperado]] of Object.entries(casos)) {
    const dice = motivo(niveles);
    assert.match(dice, esperado, `${que}: ${dice}`);
    assert.doesNotMatch(dice, /^el guion no lo lanzó la consola Bash de la herramienta, en la forma medida en Windows$/, `${que}: sólo el motivo genérico`);
  }
  // una cadena que se corta arriba de la consola, sin la herramienta
  const { m: corta, yo: yoCorta } = cadena([[W_USR, texto], [W_USR, texto]]);
  corta.delete(TOOL.pid);
  assert.match(ow.consolaDeWindows(corta, yoCorta, CASA).motivo, /la consola no es de la herramienta \(arriba de la consola: nada\)/);
  // sin la herramienta arriba
  const otraArriba = { pid: 100, ppid: 40, ejecutable: 'C:\\x\\otro.exe', comando: 'otro.exe' };
  assert.match(motivo([[W_BIN, texto], [W_USR, texto], [W_USR, texto]], { tool: otraArriba }), /no es de la herramienta/);
  // el guion colgando directo de la herramienta, sin consola
  const suelto = { pid: 400, ppid: TOOL.pid, ejecutable: 'C:\\Program Files\\nodejs\\node.exe', comando: `node ${CMD}` };
  assert.match(ow.consolaDeWindows(new Map([[TOOL.pid, TOOL], [400, suelto]]), suelto, CASA).motivo, /el proceso que lo lanzó \(claude\.exe\) no tiene la forma de la línea de la consola/);
  // más niveles que el tope
  assert.match(motivo(Array.from({ length: 7 }, () => [W_USR, texto])), /más de 6 niveles de consola/);
});

// 🔴 Falla con: la consola de la firma por la ventana exigía exactamente tres niveles (el de `Git\bin` y dos de
//    `Git\bin\..\usr\bin`), la forma de una versión de la herramienta. La extensión 2.1.337 lanza `Git\usr\bin\bash.exe`
//    directo (medido en sus ganchos, VM de Windows, 8/12): con otra cuenta de niveles o esa ruta, toda firma por la
//    ventana se rechazaba. La cuenta no se fija; lo que no cambia es el texto igual en todos y la herramienta arriba.
test('Windows_ConsolaDeOtraVersion_SeReconoce', () => {
  const texto = lineaConBuiltin(CASA, CMD);
  const W_USR_DIRECTO = `${GIT}\\usr\\bin\\bash.exe`;
  const formas = {
    'la de 2.1.317 (bin y dos de usr\\bin)': [[W_BIN, texto], [W_USR, texto], [W_USR, texto]],
    'usr\\bin directo, un nivel': [[W_USR_DIRECTO, texto]],
    'usr\\bin directo, dos niveles': [[W_USR_DIRECTO, texto], [W_USR_DIRECTO, texto]],
    'dos de usr\\bin, sin el de bin': [[W_USR, texto], [W_USR, texto]],
    'el de bin y uno de usr\\bin directo': [[W_BIN, texto], [W_USR_DIRECTO, texto]],
  };
  for (const [que, niveles] of Object.entries(formas)) {
    const { m, yo } = cadena(niveles);
    const r = ow.consolaDeWindows(m, yo, CASA);
    assert.strictEqual(r.comando, CMD, `${que}: ${r.motivo}`);
    assert.strictEqual(r.tool, TOOL, que);
  }
  // una consola armada adentro de otra (un agente que corre a mano la envoltura con el comando de la firma): la de
  // afuera lleva adentro la de adentro, así que no dicen el mismo comando
  const adentro = linea(W_USR_DIRECTO, texto);
  const { m, yo } = cadena([[W_USR_DIRECTO, lineaConBuiltin(CASA, adentro)], [W_USR_DIRECTO, texto]]);
  assert.match(ow.consolaDeWindows(m, yo, CASA).motivo, /mismo comando/);
});

// 🔴 Falla con: «no pude abrir la ventana (la ventana no llegó a arrancar el comando)»: la ventana se abrió y se cerró,
//    y el comando de adentro nunca se anotó. Afuera se dice lo que pasó, con el código con que salió.
test('Windows_VentanaSinArrancarElComando_NoDiceQueNoSeAbrio', () => {
  const v = rw.abrirVentana({ script: 'C:\\h\\pipeline.js', args: ['smart-reloop'], spawn: () => ({ status: 3 }), env: {} });
  assert.strictEqual(v.estado, 'no-abrio', 'sigue sin firmar: los llamadores lo tratan como antes');
  assert.strictEqual(v.abrio, true, 'pero la ventana se abrió');
  const dice = rw.porQueNoFirmoLaVentana(v);
  assert.doesNotMatch(dice, /no pude abrir la ventana/);
  assert.match(dice, /se abrió.*comando de adentro.*código 3/);
  // la que de verdad no se abrió lo sigue diciendo
  assert.match(rw.porQueNoFirmoLaVentana({ estado: 'no-abrio', motivo: 'spawn cmd.exe ENOENT' }), /no pude abrir la ventana \(spawn cmd\.exe ENOENT\)/);
  assert.match(rw.porQueNoFirmoLaVentana({ estado: 'vencida', tope: 300, pid: null }), /venció a los 300 s.*no llegó a arrancar/);
  // y la ventana nueva del pipeline usa el mismo texto
  const r = ow.porLaVentana({ argv: ['C:\\h\\pipeline.js'], t: { abrir: () => v }, salir: () => {}, aprobador: () => ({ label: 'x' }) });
  assert.strictEqual(r.codigo, 1);
  assert.doesNotMatch(r.motivo, /no pude abrir la ventana/);
});

// --- la tabla de formas de la consola ---------------------------------------------------------------------------------
// `reconocerConsola` (owner-window-rules.js) lee las formas de la Mac y de Windows de una tabla con una entrada por forma
// medida, con la versión en que se midió y una línea real; `desenvolver`, `desenvolverWindows` y `consolaDesconocida` la
// usan. Una forma que no está en la tabla no firma y queda anotada.

const RAIZ = path.join(__dirname, '..', '..');
// en el texto del comando, como lo escribe un agente en Windows (`C:/…`): bash lee cada `\` suelto como un escape
const MARKER = require('./lib/shell-path.js').shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const AHORA = Date.parse('2026-12-17T20:00:00Z');
const INICIO = 'Thu Dec 17 16:00:00 2026';
const MAC_TOOL = { pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' };
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const { APPROVERS } = require('../lib/approver.js');
const hookErrors = (casa) => {
  const log = path.join(require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa), 'hook-errors.log');
  try { return fs.readFileSync(log, 'utf8'); } catch (_) { return ''; }
};

/** Una casa temporal con la carpeta de la herramienta (la del bloque de `rm`) y el marcador de la sesión destino. */
function casaTemporal(t) {
  const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-consola-')));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  return casa;
}

/** La línea de un ejemplo de la tabla con la casa y el comando puestos (el comando citado como lo cita la herramienta). */
const lineaDelEjemplo = (forma, casa, cmd) => forma.ejemplo.split('<casa>').join(casa).split('<msys>').join(msys(casa))
  .split('<comando>').join(cmd.replace(/'/g, `'"'"'`));
const forma = (id) => R.FORMAS_DE_CONSOLA.find((f) => f.id === id);

// 🔴 Falla con: la forma con el bloque que protege rm escrita adentro de `desenvolver`, sin entrada en la tabla: una
//    versión nueva se medía sin dejar dicho en qué versión ni con qué línea.
test('T8 ReconocerConsola_FormaConGuardaDeRm @story-10.35 @ac-8', (t) => {
  // la carpeta del bloque de rm sale de la casa con la barra del sistema que corre: en Windows no tiene la forma de Mac
  if (process.platform === 'win32') { t.skip('NO MEDIDO en Windows: es la consola de Mac'); return; }
  const casa = casaTemporal(t);
  const f = forma('mac-rm-guard');
  assert.ok(f, 'la tabla tiene la forma con el bloque de rm');
  assert.strictEqual(f.sistema, 'mac');
  assert.strictEqual(f.version, '2.1.351');
  assert.match(f.ejemplo, /rm-guard\/[0-9a-f]+\/rm/);
  assert.match(f.ejemplo, /eval '<comando>'/, 'el ejemplo va sin el comando de la persona');
  // la línea de la consola de la coordinadora del 17/12, con un comando de juguete
  const cmd = `node ${MARKER} adhoc set --reason "arreglo de juguete" --file a.js --max-files 1 --for-session ses-a`;
  const linea = lineaDelEjemplo(f, casa, cmd);
  assert.deepStrictEqual(R.reconocerConsola(linea, { casa }), { comando: cmd, consola: 'zsh' });
  assert.strictEqual(ow.desenvolver(linea, casa), cmd, 'desenvolver la lee con la tabla');
  // sin su entrada, la misma línea no se reconoce: la regla lee la tabla
  const sin = R.FORMAS_DE_CONSOLA.filter((x) => x.id !== 'mac-rm-guard');
  assert.strictEqual(R.reconocerConsola(linea, { casa, formas: sin }), null);
  assert.strictEqual(R.consolaConOtraForma(linea, { casa, formas: sin }), true, 'y cuenta como una consola de otra forma');
  // la firma con esa consola pasa: el freno la pide y el guion la reconoce
  const plan = `node ${MARKER} complete-step approve-plan --approved "dale"`;
  const r = ow.decidir({ evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', tool_name: 'Bash', tool_input: { command: plan }, permission_mode: 'default' },
    arbol: [MAC_TOOL, { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/safety-guard-pre.sh' }, { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/owner-window.js gate' }],
    pid: 201, casa, ahora: AHORA, delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }),
    clasificar: () => null, comprobar: () => null, aprobador: () => APPROVERS.maintainers, plataforma: 'darwin' });
  assert.strictEqual(r.decision, 'ask', r.texto);
  const arbol = [MAC_TOOL, { pid: 300, ppid: 100, inicio: INICIO, comando: lineaDelEjemplo(f, casa, plan) }, { pid: 301, ppid: 300, inicio: INICIO, comando: plan }];
  const v = ow.verificar({ firma: 'plan-approval', argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale'], pid: 301, arbol, casa, ahora: AHORA + 60000, plataforma: 'darwin' });
  assert.ok(v.ok, v.motivo);
});

// 🔴 Falla con: una tabla que no dice si la forma de Windows de la versión nueva se midió o no.
test('T9 ReconocerConsola_WindowsMedidaODeclarada @story-10.35 @ac-9', () => {
  const medidaODeclarada = (formas) => {
    const f = formas.find((x) => x.sistema === 'windows' && x.version === '2.1.351');
    if (!f) return 'falta la entrada de Windows 2.1.351';
    if (f.medida === false) return typeof f.motivo === 'string' && f.motivo.length > 20 ? null : 'declarada no medida sin motivo';
    return typeof f.ejemplo === 'string' && f.ejemplo.includes('<comando>') && typeof f.piezas === 'function' ? null : 'medida sin ejemplo o sin pieza';
  };
  assert.strictEqual(medidaODeclarada(R.FORMAS_DE_CONSOLA), null);
  const sinLaDeWindows = R.FORMAS_DE_CONSOLA.filter((x) => !(x.sistema === 'windows' && x.version === '2.1.351'));
  assert.match(medidaODeclarada(sinLaDeWindows), /falta/);
  assert.match(medidaODeclarada([...sinLaDeWindows, { sistema: 'windows', version: '2.1.351', medida: false }]), /sin motivo/);
  // cada forma medida trae su versión, la fecha y un ejemplo sin el comando de la persona, y el ejemplo se reconoce
  for (const f of R.FORMAS_DE_CONSOLA.filter((x) => x.medida !== false)) {
    assert.match(f.version, /^\d+\.\d+\.\d+$/, f.id);
    assert.match(f.medidaEl, /^\d{4}-\d{2}-\d{2}$/, f.id);
    const casaF = f.sistema === 'windows' ? CASA : '/Users/dev';
    const cmd = 'node marker.js mark-tested --acs 3';
    const guardia = `${escRe('/Users/dev/.claude')}/rm-guard/`;
    const r = R.reconocerConsola(lineaDelEjemplo(f, casaF, cmd), { casa: casaF, sistema: f.sistema, guardia });
    assert.strictEqual(r && r.comando, cmd, `${f.id}: su ejemplo se reconoce`);
  }
});

// 🔴 Falla con: una forma que no está en la tabla que firma, o que se niega sin dejarlo anotado (en Windows no se anotaba).
test('T10 ReconocerConsola_FormaDesconocida_Niega @story-10.35 @ac-10', (t) => {
  const OTRA = ' && \\builtin typeset -g CLAUDE_NUEVO=1 2>/dev/null || true && { \\builtin unalias';
  // la Mac: la foto del ambiente y un bloque que ninguna versión medida trae
  {
    const casa = casaTemporal(t);
    const plan = `node ${MARKER} complete-step approve-plan --approved "dale"`;
    const otra = lineaDelEjemplo(forma('mac-foto'), casa, plan).replace(' && { \\builtin unalias', OTRA);
    assert.strictEqual(R.reconocerConsola(otra, { casa }), null);
    assert.strictEqual(R.consolaConOtraForma(otra, { casa }), true);
    const arbol = [MAC_TOOL, { pid: 300, ppid: 100, inicio: INICIO, comando: otra }, { pid: 301, ppid: 300, inicio: INICIO, comando: plan }];
    const v = ow.verificar({ firma: 'plan-approval', argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale'], pid: 301, arbol, casa, ahora: AHORA, plataforma: 'darwin' });
    assert.strictEqual(v.ok, false);
    assert.match(v.motivo, /la herramienta cambió la forma de su consola y el arnés no la reconoce/);
    assert.match(hookErrors(casa), /\] owner-window FAILED CLOSED: la herramienta cambió la forma de su consola/);
    assert.doesNotMatch(hookErrors(casa), /approve-plan|CLAUDE_NUEVO/, 'sin la línea de comando');
  }
  // Windows: la consola Bash de Git con la foto de bash y el mismo bloque nuevo
  {
    const casa = casaTemporal(t);
    const plan = `node ${MARKER} mark-tested --acs 3`;
    const texto = lineaDelEjemplo(forma('windows-builtin'), casa, plan).replace(' && { \\builtin unalias', OTRA);
    assert.strictEqual(R.reconocerConsola(texto, { casa, sistema: 'windows' }), null);
    const { m, yo } = cadena([[W_USR, texto]]);
    const c = ow.consolaDeWindows(m, yo, casa);
    assert.match(c.motivo, /la herramienta cambió la forma de su consola y el arnés no la reconoce/);
    const arbol = [...m.values()].map((p) => ({ inicio: '2026-12-17T16:00:00.0000000Z', ...p }));
    const v = ow.verificar({ firma: 'manual-test', argv: [MARKER, 'mark-tested', '--acs', '3'], pid: 400, arbol, casa, ahora: AHORA, plataforma: 'win32', gitBash: () => ({ path: W_BIN }) });
    assert.strictEqual(v.ok, false);
    assert.match(v.motivo, /la herramienta cambió la forma de su consola/);
    assert.match(v.motivo, /\((?:Claude Code \d|no pude leer qué versión).*sí vale un click en el cuadro de opciones/, 'en Windows también nombra la versión y la vía que sí vale');
    assert.match(hookErrors(casa), /\] owner-window FAILED CLOSED: la herramienta cambió la forma de su consola/);
    assert.doesNotMatch(hookErrors(casa), /mark-tested|CLAUDE_NUEVO/, 'sin la línea de comando');
    // una consola Bash de Git sin las marcas de la herramienta no es una forma nueva: el motivo de siempre, sin anotar
    const casa2 = casaTemporal(t);
    const ajena = cadena([[W_USR, 'echo hola']]);
    assert.doesNotMatch(ow.consolaDeWindows(ajena.m, ajena.yo, casa2).motivo, /cambió la forma/);
    assert.strictEqual(hookErrors(casa2), '');
  }
});

// 🔴 Falla con: en Windows sólo se anotaba la forma nueva adentro del texto de `-c`; si la herramienta cambiaba las
//    palabras de arranque (como hizo la Mac con `-c -l`), se negaba con el motivo genérico y nadie se enteraba.
test('T10b ConsolaDeWindows_OtrasPalabrasDeArranque_SeAnota @story-10.35 @ac-10', (t) => {
  const plan = `node ${MARKER} mark-tested --acs 3`;
  const OTRA = ' && \\builtin typeset -g CLAUDE_NUEVO=1 2>/dev/null || true && { \\builtin unalias';
  const formas = [
    (txt) => `"${W_USR}" -l -c ${citar(txt)}`,
    (txt) => `"${W_USR}" -c -l ${citar(txt)}`,
    (txt) => `"${W_USR}" --login -c ${citar(txt)}`,
    (txt) => `"${W_USR}" -c ${citar(txt)} sobra`,
  ];
  for (const armar of formas) {
    for (const nuevo of [false, true]) {
      const casa = casaTemporal(t);
      const medido = lineaDelEjemplo(forma('windows-builtin'), casa, plan);
      const texto = nuevo ? medido.replace(' && { \\builtin unalias', OTRA) : medido;
      const l = armar(texto);
      assert.strictEqual(ow.consolaBashDeWindowsConOtraForma(l, casa), true, `${l.slice(0, 60)}: es la consola con otra forma`);
      const { m, yo } = cadena([[W_USR, texto]]);
      m.get(300).comando = l;
      const c = ow.consolaDeWindows(m, yo, casa);
      assert.strictEqual(c.otraForma, true, c.motivo);
      assert.match(c.motivo, /la herramienta cambió la forma de su consola y el arnés no la reconoce/);
      const arbol = [...m.values()].map((p) => ({ inicio: '2026-12-17T16:00:00.0000000Z', ...p }));
      const v = ow.verificar({ firma: 'manual-test', argv: [MARKER, 'mark-tested', '--acs', '3'], pid: 400, arbol, casa, ahora: AHORA, plataforma: 'win32', gitBash: () => ({ path: W_BIN }) });
      assert.strictEqual(v.ok, false);
      assert.match(v.motivo, /la herramienta cambió la forma de su consola/);
      assert.match(hookErrors(casa), /\] owner-window FAILED CLOSED: la herramienta cambió la forma de su consola/);
      assert.doesNotMatch(hookErrors(casa), /mark-tested|CLAUDE_NUEVO/, 'sin la línea de comando');
    }
  }
  // la forma medida sigue firmando: tres palabras con `-c` y un texto de la tabla
  {
    const casa = casaTemporal(t);
    const medida = linea(W_USR, lineaDelEjemplo(forma('windows-builtin'), casa, plan));
    assert.strictEqual(ow.consolaBashDeWindowsConOtraForma(medida, casa), false);
    assert.strictEqual(ow.desenvolverWindows(medida, casa), plan);
  }
  // Git Bash con otras palabras y sin las marcas de la herramienta no es su consola: el motivo de siempre, sin anotar
  for (const ajena of [`"${W_USR}" -l -c "echo hola"`, `"${W_USR}" --login -i`, `"${W_USR}"`]) {
    const casa = casaTemporal(t);
    assert.strictEqual(ow.consolaBashDeWindowsConOtraForma(ajena, casa), false, ajena);
    const { m, yo } = cadena([[W_USR, 'echo hola']]);
    m.get(300).comando = ajena;
    assert.doesNotMatch(ow.consolaDeWindows(m, yo, casa).motivo, /cambió la forma/);
    assert.strictEqual(hookErrors(casa), '');
  }
});

// 🔴 Falla con: en la Mac sólo contaba como consola de la herramienta la línea que arranca con `zsh -c `: con `zsh -l -c`
//    o lanzada con `env`, la forma nueva se negaba con el motivo genérico y no se anotaba.
test('T10c ConsolaDeMac_OtrasPalabrasDeArranque_SeAnota @story-10.35 @ac-10', (t) => {
  const plan = `node ${MARKER} complete-step approve-plan --approved "dale"`;
  const variantes = [
    (l) => l.replace(/^\/bin\/zsh -c /, '/bin/zsh -l -c '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/bin/zsh -c -l '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/bin/zsh --login -c '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/usr/bin/env zsh -c '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/usr/bin/env -i /bin/zsh -c '),
    // `env` sin ruta, una variable delante del programa, las letras juntas y una opción con su valor
    (l) => l.replace(/^\/bin\/zsh -c /, 'env zsh -c '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/usr/bin/env FOO=1 /bin/zsh -c '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/bin/zsh -lc '),
    (l) => l.replace(/^\/bin\/zsh -c /, '/bin/zsh -o errexit -c '),
  ];
  for (const variar of variantes) {
    const casa = casaTemporal(t);
    const otra = variar(lineaDelEjemplo(forma('mac-foto'), casa, plan));
    assert.notStrictEqual(otra, lineaDelEjemplo(forma('mac-foto'), casa, plan), 'la variante cambia la línea');
    assert.strictEqual(R.reconocerConsola(otra, { casa }), null, otra.slice(0, 40));
    assert.strictEqual(R.consolaConOtraForma(otra, { casa }), true, otra.slice(0, 40));
    const arbol = [MAC_TOOL, { pid: 300, ppid: 100, inicio: INICIO, comando: otra }, { pid: 301, ppid: 300, inicio: INICIO, comando: plan }];
    const v = ow.verificar({ firma: 'plan-approval', argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale'], pid: 301, arbol, casa, ahora: AHORA, plataforma: 'darwin' });
    assert.strictEqual(v.ok, false);
    assert.match(v.motivo, /la herramienta cambió la forma de su consola y el arnés no la reconoce/, otra.slice(0, 40));
    assert.match(hookErrors(casa), /\] owner-window FAILED CLOSED: la herramienta cambió la forma de su consola/);
    assert.doesNotMatch(hookErrors(casa), /approve-plan/, 'sin la línea de comando');
  }
  // una consola de la persona sin las marcas de la herramienta no es una forma nueva
  const casa = casaTemporal(t);
  for (const ajena of ['/bin/zsh -l -c echo hola', '/usr/bin/env zsh -c ls', '/bin/zsh -c source ~/.zshrc']) {
    assert.strictEqual(R.consolaConOtraForma(ajena, { casa }), false, ajena);
  }
  // y lo que no es una consola, aunque nombre la foto, tampoco
  assert.strictEqual(R.consolaConOtraForma(`/usr/bin/vim ${casa}/.claude/shell-snapshots/snapshot-zsh-1-a.sh`, { casa }), false);
  // un guion lanzado con la consola no es la consola con `-c`: lo que va después del guion son sus palabras
  const foto = `${casa}/.claude/shell-snapshots/snapshot-zsh-1-a.sh`;
  assert.strictEqual(R.consolaConOtraForma(`/bin/bash run.sh -exec ${foto}`, { casa }), false);
  // una línea con muchas opciones y sin `-c` se contesta enseguida, con las marcas o sin ellas
  for (const cola of ['x', `x ${foto}`]) {
    for (const prefijo of ['/bin/zsh', '/usr/bin/env', '/usr/bin/env /bin/bash']) {
      const larga = `${prefijo} ${'-a '.repeat(40)}${cola}`;
      let dio;
      const ms = tiempoDeProcesador(() => { dio = R.consolaConOtraForma(larga, { casa }); });
      assert.strictEqual(dio, false, larga.slice(0, 40));
      assert.ok(ms < 200, `tardó ${ms} ms de procesador con ${prefijo}`);
    }
  }
});

// la sesión sin foto de las versiones nuevas: el tramo que vuelve a la carpeta de trabajo entre `-l` y el bloque propio
const VUELTA = '${BASH_VERSINFO+false}${ZSH_VERSION+false} || { \\builtin [ "$PWD" = "${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin [ ! -d "${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin cd -P -- "$__CLAUDE_CC_RETURN_TO" >/dev/null || \\builtin exit 126; \\builtin unset -v __CLAUDE_CC_RETURN_TO; }; ';
const sinLaVuelta = () => R.FORMAS_DE_CONSOLA.filter((x) => x.id !== 'mac-sin-foto-vuelta');

// 🔴 Falla con: la tabla sin la forma que suma ese tramo: toda sesión nueva sin foto se negaba con «la herramienta cambió la
//    forma de su consola» y no podía pedir ninguna firma.
test('T11 ReconocerConsola_SinFotoConVuelta_Zsh @ficha-T-2098', (t) => {
  const casa = casaTemporal(t);
  const f = forma('mac-sin-foto-vuelta');
  assert.ok(f, 'la tabla tiene la forma de la 2.1.354 sin foto');
  assert.strictEqual(f.sistema, 'mac');
  assert.strictEqual(f.version, '2.1.354');
  assert.strictEqual(f.lugar, 'tras-el-l');
  assert.ok(f.ejemplo.startsWith(`/bin/zsh -c -l ${VUELTA}\\builtin setopt NO_EXTENDED_GLOB `), 'el tramo entero, entre -l y el bloque propio');
  const plan = `node ${MARKER} complete-step approve-plan --approved "dale"`;
  const linea = lineaDelEjemplo(f, casa, plan);
  assert.deepStrictEqual(R.reconocerConsola(linea, { casa }), { comando: plan, consola: 'zsh' });
  assert.strictEqual(ow.desenvolver(linea, casa), plan, 'desenvolver la lee con la tabla');
  // sin su entrada, la misma línea es una consola de otra forma
  assert.strictEqual(R.reconocerConsola(linea, { casa, formas: sinLaVuelta() }), null);
  assert.strictEqual(R.consolaConOtraForma(linea, { casa, formas: sinLaVuelta() }), true);
  // la vieja sin foto sigue valiendo, y la nueva también con el bloque que protege rm antes del eval
  assert.deepStrictEqual(R.reconocerConsola(lineaDelEjemplo(forma('mac-sin-foto'), casa, plan), { casa }), { comando: plan, consola: 'zsh' });
  const rm = lineaDelEjemplo(forma('mac-rm-guard'), casa, plan);
  const guarda = rm.slice(rm.indexOf('{ { \\builtin test -x'), rm.indexOf("eval '"));
  assert.ok(guarda.length > 40, 'el ejemplo de rm trae su bloque');
  const conGuarda = linea.replace("eval '", `${guarda}eval '`);
  // la carpeta del bloque, escrita como la escribe el ejemplo (`<casa>/.claude`): la misma en la Mac y en Windows
  assert.deepStrictEqual(R.reconocerConsola(conGuarda, { casa, guardia: `${escRe(`${casa}/.claude`)}/rm-guard/` }), { comando: plan, consola: 'zsh' });
  // la firma con esa consola pasa: el freno la pide y el guion la reconoce en el árbol
  const r = ow.decidir({ evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', tool_name: 'Bash', tool_input: { command: plan }, permission_mode: 'default' },
    arbol: [MAC_TOOL, { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/safety-guard-pre.sh' }, { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/owner-window.js gate' }],
    pid: 201, casa, ahora: AHORA, delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }),
    clasificar: () => null, comprobar: () => null, aprobador: () => APPROVERS.maintainers, plataforma: 'darwin' });
  assert.strictEqual(r.decision, 'ask', r.texto);
  const arbol = [MAC_TOOL, { pid: 300, ppid: 100, inicio: INICIO, comando: linea }, { pid: 301, ppid: 300, inicio: INICIO, comando: plan }];
  const v = ow.verificar({ firma: 'plan-approval', argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale'], pid: 301, arbol, casa, ahora: AHORA + 60000, plataforma: 'darwin' });
  assert.ok(v.ok, v.motivo);
});

// 🔴 Falla con: el tramo pegado sólo a la consola zsh: la bash sin foto de la misma versión trae el mismo tramo.
test('T11b ReconocerConsola_SinFotoConVuelta_Bash @ficha-T-2098', (t) => {
  const casa = casaTemporal(t);
  const cmd = 'echo hola';
  const bash = lineaDelEjemplo(forma('mac-sin-foto-vuelta'), casa, cmd)
    .replace(/^\/bin\/zsh /, '/bin/bash ')
    .replace(/\\builtin setopt(?: [A-Z_]+)+ 2>/, '\\builtin shopt -u extglob 2>');
  assert.ok(bash.startsWith(`/bin/bash -c -l ${VUELTA}\\builtin shopt -u extglob 2>`), bash.slice(0, 60));
  assert.deepStrictEqual(R.reconocerConsola(bash, { casa }), { comando: cmd, consola: 'bash' });
  assert.strictEqual(R.reconocerConsola(bash, { casa, formas: sinLaVuelta() }), null);
  // el bloque propio sigue siendo el de su consola: bash con setopt no es ninguna forma
  const cruzada = lineaDelEjemplo(forma('mac-sin-foto-vuelta'), casa, cmd).replace(/^\/bin\/zsh /, '/bin/bash ');
  assert.strictEqual(R.reconocerConsola(cruzada, { casa }), null);
});

// 🔴 Falla con: un patrón más ancho que el tramo medido (cualquier bloque entre `-l` y el propio, o el tramo con otra
//    variable): una consola que hace otra cosa antes del comando pasaba como la de la herramienta.
test('T11c ReconocerConsola_VueltaConUnaLetraCambiada_NoPasa @ficha-T-2098', (t) => {
  const casa = casaTemporal(t);
  const cmd = 'echo hola';
  const linea = lineaDelEjemplo(forma('mac-sin-foto-vuelta'), casa, cmd);
  const cambios = [
    (l) => l.replace('"${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin [ !', '"${__CLAUDE_CC_RETURN_TP-}" ] || \\builtin [ !'),
    (l) => l.replace('cd -P -- "$__CLAUDE_CC_RETURN_TO"', 'cd -P -- "$__CLAUDE_CC_RETURN_TA"'),
    (l) => l.replace('exit 126;', 'exit 127;'),
  ];
  for (const cambiar of cambios) {
    const otra = cambiar(linea);
    assert.notStrictEqual(otra, linea, 'el cambio toca la línea');
    assert.strictEqual(otra.length, linea.length, 'una sola letra');
    assert.strictEqual(R.reconocerConsola(otra, { casa }), null, otra.slice(0, 120));
    assert.strictEqual(R.consolaConOtraForma(otra, { casa }), true, 'y cuenta como una consola de otra forma');
  }
  // con foto no va: el tramo sólo vale entre `-l` y el bloque propio
  const conFoto = lineaDelEjemplo(forma('mac-builtin'), casa, cmd).replace(' && \\builtin setopt', ` && ${VUELTA}\\builtin setopt`);
  assert.ok(conFoto.includes(VUELTA));
  assert.strictEqual(R.reconocerConsola(conFoto, { casa }), null);
});

// T12 ReconocerConsola_BashDesdeLa2_1_337
// Las líneas enteras de bash medidas en Linux, en Linux con la marca de la nube y en Windows. Con la forma vieja de la
// tabla, la ventana de permiso no firmaba en Linux ni el «aprobado» escrito en Windows.
// 🔴 Falla con: una tabla sin alguno de los tramos nuevos, o que los acepte con otra cosa adentro, antes o después.
test('T12 ReconocerConsola_BashDesdeLa2_1_337', () => {
  const LINUX = '/home/dev';
  const guardia = `${escRe(`${LINUX}/.claude`)}/rm-guard/`;
  const cmd = "node marker.js adhoc set '{\"reason\":\"x\"}'";
  const lee = (l, sistema, casa) => { const r = R.reconocerConsola(l, { casa, sistema, guardia }); return r && r.comando; };
  const RM = '{ { \\builtin test -x <casa>/.claude/rm-guard/0123456789abcdef/rm && PATH="/bin:${PATH-}" <casa>/.claude/rm-guard/0123456789abcdef/rm -f >/dev/null && \\builtin test -x /bin/sh && \\builtin export PATH=<casa>/.claude/rm-guard/0123456789abcdef"${PATH:+:$PATH}" && \\builtin shopt -s checkhash; } 2>/dev/null || :; } && '.split('<casa>').join(LINUX);
  const ld = lineaDelEjemplo(forma('linux-ld-library-path'), LINUX, cmd);
  const comun = ld.replace("&& eval 'node", `&& ${RM}eval 'node`);
  assert.notStrictEqual(comun, ld, 'la línea de Linux lleva además el bloque que protege rm');
  const bun = lineaDelEjemplo(forma('linux-nube'), LINUX, cmd).split('|| true && ')[1].split('\\builtin shopt')[0];
  const nube = comun.replace('|| true && \\builtin shopt', `|| true && ${bun}\\builtin shopt`);
  assert.ok(nube.includes('BUN_OPTIONS'), 'la de la nube lleva el export de Bun');
  for (const l of [comun, nube]) {
    assert.strictEqual(lee(l, 'mac', LINUX), cmd);
    assert.strictEqual(lee(l, 'mac', '/home/otra'), null, 'la foto de otra casa');
    assert.strictEqual(lee(l.replace('__cc_lib_kept=;', '__cc_lib_kepT=;'), 'mac', LINUX), null, 'el bloque con una letra cambiada');
    assert.strictEqual(lee(l.replace("&& eval 'node", "&& touch x && eval 'node"), 'mac', LINUX), null, 'un comando antes del eval');
    assert.strictEqual(lee(`${l}; touch x`, 'mac', LINUX), null, 'algo después del final');
    assert.strictEqual(lee(l.replace(' failglob', ' failglob dotglob'), 'mac', LINUX), null, 'otra opción de bash detrás de failglob');
    assert.strictEqual(lee(l.replace(' failglob', ' failglob failglob'), 'mac', LINUX), null, 'failglob repetido');
  }
  assert.strictEqual(lee(nube.replace('BUN_OPTIONS="', 'BUN_OPTIONS="./x.js '), 'mac', LINUX), null, 'el export con otra cosa');

  const nueva = lineaDelEjemplo(forma('windows-2.1.351'), CASA, cmd);
  for (const id of ['windows-cierre', 'windows-failglob', 'windows-2.1.351']) assert.strictEqual(lee(lineaDelEjemplo(forma(id), CASA, cmd), 'windows', CASA), cmd, id);
  // la primera forma de Windows con el cierre nuevo: todavía sin failglob ni _cc_keep
  assert.strictEqual(lee(lineaDelEjemplo(forma('windows-cierre'), CASA, cmd).replace(' failglob', ''), 'windows', CASA), cmd);
  for (const [que, l] of Object.entries({
    'el final a otra carpeta': nueva.replace(/(pwd -P >\| )\S+-cwd/, '$1/c/otra/claude-6f73-cwd'),
    'los dos finales distintos': nueva.replace(/(pwd -P >\| \S+claude-)[0-9a-f]+/, '$1aaaa'),
    '_cc_keep a otra carpeta': nueva.replace(/_cc_keep=\S+/, '_cc_keep=/c/otra'),
    '_cc_keep con otra cosa': nueva.replace(/_cc_keep=(\S+)/, '_cc_keep=$1;touch'),
    'otra opción de bash detrás de failglob': nueva.replace(' failglob', ' failglob dotglob'),
    'failglob repetido': nueva.replace(' failglob', ' failglob failglob'),
    'un comando adentro de las llaves': nueva.replace('{ eval', '{ touch x; eval'),
    'algo después del final': `${nueva}; touch x`,
  })) {
    assert.notStrictEqual(l, nueva, que);
    assert.strictEqual(lee(l, 'windows', CASA), null, que);
  }
  // la cadena entera de Windows, con los tres niveles medidos
  const { m, yo } = cadena([[W_BIN, nueva], [W_USR, nueva], [W_USR, nueva]]);
  assert.strictEqual(ow.consolaDeWindows(m, yo, CASA).comando, cmd);
});
