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

const ow = require('../lib/owner-window.js');
const rw = require('../../skills/tycon-pipeline/scripts/lib/runtime-waiver.js');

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
    // con dos niveles, el tercero que sube es la herramienta: no tiene la forma de la consola
    'dos niveles': [[[W_USR, texto], [W_USR, texto]], /el nivel 1 \(claude\.exe\) no tiene la forma/],
    'un nivel con otra forma': [[[W_BIN, texto], [W_USR, `${texto} && otro.exe`], [W_USR, texto]], /nivel 2.*forma/],
    'otro comando en un nivel': [[[W_BIN, texto], [W_USR, lineaConBuiltin(CASA, 'node otro.js')], [W_USR, texto]], /mismo comando/],
    'los tres de usr\\bin': [[[W_USR, texto], [W_USR, texto], [W_USR, texto]], /usr\\\\bin.*bin|carpeta de Git/],
    'un ejecutable que no es el de su línea': [[[W_BIN, texto], [W_USR, texto, 'C:\\otro\\bash.exe'], [W_USR, texto]], /ejecutable/],
  };
  for (const [que, [niveles, esperado]] of Object.entries(casos)) {
    const dice = motivo(niveles);
    assert.match(dice, esperado, `${que}: ${dice}`);
    assert.doesNotMatch(dice, /^el guion no lo lanzó la consola Bash de la herramienta, en la forma medida en Windows$/, `${que}: sólo el motivo genérico`);
  }
  // una cadena que se corta antes de los tres niveles
  const { m: corta, yo: yoCorta } = cadena([[W_USR, texto], [W_USR, texto]]);
  corta.delete(TOOL.pid);
  assert.match(ow.consolaDeWindows(corta, yoCorta, CASA).motivo, /la cadena tiene 2 niveles de consola y la medida tiene 3/);
  // sin la herramienta arriba
  const otraArriba = { pid: 100, ppid: 40, ejecutable: 'C:\\x\\otro.exe', comando: 'otro.exe' };
  assert.match(motivo([[W_BIN, texto], [W_USR, texto], [W_USR, texto]], { tool: otraArriba }), /no es de la herramienta/);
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
