'use strict';
/**
 * windows-control-signature.test.js — en Windows la firma de un cambio de controles sale con un click desde la pestaña.
 *
 * El guion de los controles es de bash, y entre la consola de la herramienta y ese bash queda un proceso que termina
 * apenas lo lanza: la cadena de padres con que el guion comprueba el click se corta. Por eso en Windows la firma entra
 * por la entrada de node del guion (el mismo programa), que es hija directa de la consola: la cadena de tres niveles
 * medida. En Mac y Linux la firma sigue con una sola forma, la de bash.
 *
 *   · `pending` da el comando de node en Windows, y el de bash en Mac y Linux;
 *   · el freno lo reconoce como la firma del cambio de controles, da su cuadro y, con el click, deja el pedido; el guion
 *     lo comprueba con la cadena de tres niveles, la forma exacta, los argumentos y el pedido atado a la herramienta;
 *   · siguen negados: el guion de bash por la pestaña en Windows, la entrada de una copia, otros argumentos que los
 *     aprobados, la consola PowerShell, y la entrada de node en Mac y Linux.
 *
 * Los árboles de procesos son inventados con la forma medida en una máquina Windows; el evento, el árbol, la casa y la
 * hora se pasan como parámetros. Cada prueba arma su casa y su repo con mkdtemp.
 *
 * Correr: node --test scripts/tests/windows-control-signature.test.js < /dev/null
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ow = require('../lib/owner-window.js');
const sl = require('../lib/signature-list.js');
const { APPROVERS } = require('../lib/approver.js');
const { sinGitDelPadre } = require('../lib/clean-git-env.js');

const RAIZ = path.join(__dirname, '..', '..');
const GUION = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
const ENTRADA = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls-window.js');
const AHORA = Date.parse('2026-10-27T13:00:00Z');
// en una máquina Windows de verdad no corren las que arman su laboratorio con bash, enlaces y rutas de Mac o Linux
const SIN_BASH = process.platform === 'win32' && 'el laboratorio usa bash, enlaces y rutas de Mac o Linux';

// ── el laboratorio: una casa, un repo con un pedido que afloja un control, y los árboles de Windows ──────────────────

function temporal(t, prefijo) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

function casaNueva(t) {
  const casa = temporal(t, 'win-control-casa-');
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  return casa;
}

/** Una casa con el arnés instalado en otra carpeta: el guion y su entrada de node, copiados del árbol. */
function casaConArnesInstalado(t) {
  const casa = casaNueva(t);
  const inst = temporal(t, 'win-control-instalado-');
  fs.mkdirSync(path.join(casa, '.tycon', 'state'), { recursive: true });
  fs.mkdirSync(path.join(inst, 'scripts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(inst, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
  for (const f of [GUION, ENTRADA]) fs.copyFileSync(f, path.join(inst, 'scripts', 'ci', path.basename(f)));
  fs.symlinkSync(inst, path.join(casa, '.claude', 'tycon-harness'));
  fs.writeFileSync(path.join(casa, '.tycon', 'state', 'harness-state.json'), '{"sources":[{"kind":"release"}]}');
  return { casa, inst };
}

function repoConPedidoDeControles(t) {
  const r = path.join(temporal(t, 'win-control-repo-'), 'repo');
  const escribir = (rel, texto) => { fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true }); fs.writeFileSync(path.join(r, rel), texto); };
  escribir('.githooks/pre-commit-checks', '#!/usr/bin/env bash\nbash "$(git rev-parse --show-toplevel)/scripts/ci/toy-check.sh" || exit 1\n');
  escribir('scripts/ci/toy-check.sh', '#!/usr/bin/env bash\nexit 0\n');
  escribir('scripts/ci/toy-rules.json', '{ "mode": "block" }\n');
  escribir('scripts/ci/controls-from-base.json', JSON.stringify({ hook: '.githooks/pre-commit-checks',
    passes: [{ name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] }],
    controls: [{ name: 'toy', script: 'scripts/ci/toy-check.sh', rules: ['scripts/ci/toy-rules.json'] }], content: [], workflows: [], approvals: '.tycon/control-changes/' }, null, 2));
  const env = { ...sinGitDelPadre(process.env), GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', GIT_AUTHOR_DATE: '2026-11-04T12:00:00Z', GIT_COMMITTER_DATE: '2026-11-04T12:00:00Z' };
  // el repo de juguete no trae ganchos: sin la carpeta de ganchos de la máquina, el commit de laboratorio no corre los del arnés
  const g = (...a) => { const x = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', `core.hooksPath=${path.join(r, '.git', 'sin-ganchos')}`, '-C', r, ...a], { env, encoding: 'utf8' }); assert.strictEqual(x.status, 0, `${a.join(' ')}: ${x.stderr}`); return x.stdout.trim(); };
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-q', '-m', 'base');
  g('checkout', '-q', '-b', 'pedido');
  escribir('scripts/ci/toy-rules.json', '{ "mode": "warn" }\n');
  g('add', '-A'); g('commit', '-q', '-m', 'afloja el control de juguete');
  return fs.realpathSync(r);
}

/** El ambiente de un guion de la prueba: la casa de mkdtemp, sin sesión ni git del padre, y la plataforma que se pida. */
function ambiente(casa, extra = {}) {
  const e = sinGitDelPadre(process.env);
  for (const k of Object.keys(e)) if (/^TYCON_|^BASE_CONTROLS_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete e[k];
  return { ...e, HOME: casa, USERPROFILE: casa, TYCON_HOME: '', ...extra };
}

const pending = (repo, casa, extra) => spawnSync('bash', [GUION, 'pending', '--root', repo, '--base', 'main', '--range', 'main...HEAD'], { cwd: repo, encoding: 'utf8', env: ambiente(casa, extra) });
const huellaDe = (salida) => (/^hash: ([0-9a-f]{64})$/m.exec(salida) || [])[1];

// Windows: la herramienta, la consola Bash de Git con sus tres niveles y el mismo texto, y el guion (extensión 2.1.289)
const W_INICIO = (min) => `2026-10-27T1${min < 60 ? '0' : '1'}:${String(min % 60).padStart(2, '0')}:00.0000000Z`;
const W_GIT = 'C:\\Program Files\\Git';
const W_BIN = `${W_GIT}\\bin\\bash.exe`;
const W_USR = `${W_GIT}\\bin\\..\\usr\\bin\\bash.exe`;
// el bash que corre un guion `.sh`: el de `usr\bin`, sin pasar por `bin\..`
const W_BASH_DEL_GUION = `${W_GIT}\\usr\\bin\\bash.exe`;
const W_NODE = 'C:\\Program Files\\nodejs\\node.exe';
const W_CLAUDE = 'C:\\Users\\dev\\.vscode\\extensions\\anthropic.claude-code-win32-x64\\resources\\native-binary\\claude.exe';
const W_TOOL = { pid: 100, ppid: 40, inicio: W_INICIO(0), ejecutable: W_CLAUDE, comando: `${W_CLAUDE} --output-format stream-json --verbose` };
const W_VSCODE = { pid: 40, ppid: 30, inicio: '2026-10-27T09:00:00.0000000Z', ejecutable: 'C:\\Code\\Code.exe', comando: '"C:\\Code\\Code.exe" --type=utility' };
const msysDe = (casa) => String(casa).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
const citarWin = (s) => `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
const textoDeLaConsola = (casa, cmd) => `source ${msysDe(casa)}/.claude/shell-snapshots/snapshot-bash-1793-ab12.sh 2>/dev/null || true && export TEMP='${casa}\\AppData\\Local\\Temp' TMP='${casa}\\AppData\\Local\\Temp'`
  + " && shopt -u extglob 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true"
  + ` && eval '${cmd.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| ${msysDe(casa)}/AppData/Local/Temp/claude-0ab1-cwd`;
const lineaWin = (programa, texto) => `"${programa}" -c ${citarWin(texto)}`;
const nivelesDe = (casa, cmd, cuantos = 3) => [W_BIN, W_USR, W_USR].slice(0, cuantos)
  .map((programa, k) => ({ pid: 300 + k, ppid: k ? 299 + k : W_TOOL.pid, inicio: W_INICIO(5 + k), ejecutable: programa, comando: lineaWin(programa, textoDeLaConsola(casa, cmd)) }));

/** La forma medida de un programa de node lanzado por la consola: tres niveles de bash y, debajo, node con el programa. */
function arbolDeLaEntrada(casa, cmd, lineaDeNode) {
  return [W_VSCODE, W_TOOL, ...nivelesDe(casa, cmd), { pid: 400, ppid: 302, inicio: W_INICIO(10), ejecutable: W_NODE, comando: lineaDeNode }];
}

/**
 * La forma medida del guion de bash: dos niveles de la consola vivos; el tercero, el que lanzó al bash del guion, ya
 * terminó (el 302 no está); el bash del guion y, debajo, node con el programa por la entrada (`node - …`).
 */
function arbolDelGuionDeBash(casa, cmd, lineaDelBash, lineaDeNode) {
  return [W_VSCODE, W_TOOL, ...nivelesDe(casa, cmd, 2),
    { pid: 350, ppid: 302, inicio: W_INICIO(8), ejecutable: W_BASH_DEL_GUION, comando: lineaDelBash },
    { pid: 400, ppid: 350, inicio: W_INICIO(10), ejecutable: W_NODE, comando: lineaDeNode }];
}

const arbolDelFrenoWin = () => [W_VSCODE, W_TOOL,
  { pid: 200, ppid: W_TOOL.pid, inicio: W_INICIO(5), ejecutable: W_BIN, comando: `"${W_BIN}" -c "bash /c/h/safety-guard-pre.sh"` },
  { pid: 201, ppid: 200, inicio: W_INICIO(6), ejecutable: W_USR, comando: `"${W_USR}" -c "bash /c/h/safety-guard-pre.sh"` },
  { pid: 202, ppid: 201, inicio: W_INICIO(7), ejecutable: W_NODE, comando: `"${W_NODE}" /c/h/owner-window.js gate` }];

const INICIO_MAC = 'Tue Oct 27 10:00:00 2026';
const MAC_TOOL = { pid: 100, ppid: 1, inicio: INICIO_MAC, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' };
const MAC_BASE = [{ pid: 1, ppid: 0, inicio: 'Mon Oct 26 08:00:00 2026', comando: '/sbin/launchd' }, MAC_TOOL];
const arbolDelFrenoMac = () => [...MAC_BASE, { pid: 200, ppid: 100, inicio: INICIO_MAC, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO_MAC, comando: 'node /h/scripts/lib/owner-window.js gate' }];
const consolaMac = (casa, cmd) => `/bin/zsh -c source ${casa}/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true`
  + ' && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true'
  + ` && eval '${cmd.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| /tmp/claude-b725-cwd`;
const arbolDelGuionMac = (casa, cmd) => [...MAC_BASE, { pid: 300, ppid: 100, inicio: INICIO_MAC, comando: consolaMac(casa, cmd) }, { pid: 301, ppid: 300, inicio: INICIO_MAC, comando: cmd }];

const evento = (command, extra = {}) => ({ session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, permission_mode: 'default', ...extra });
const APROBADA = { id: 'a1', sesion: 'ses-a', tipo: 'click' };
const conClick = (usos = []) => ({ buscar: () => ({ ok: true, aprobacion: APROBADA, via: 'click' }), consumir: (c, a) => { usos.push(a.id); return { ok: true }; }, devolver: () => {}, coordinadoraConfirmada: () => null });
const sinClick = { buscar: () => ({ ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo de los últimos 30 minutos sin usar' }), consumir: () => assert.fail('no se gasta'), devolver: () => {}, coordinadoraConfirmada: () => null };
const nuncaSeMira = { buscar: () => assert.fail('no se mira'), consumir: () => assert.fail('no se gasta'), devolver: () => {}, coordinadoraConfirmada: () => null };
const CON_GIT = () => ({ path: W_BIN });
const DEL_ARNES = () => APPROVERS.maintainers;
const SIN_TRAMITE = () => ({ ok: false, motivo: null });
const SIN_DELEGACION = () => ({ ok: false, motivo: 'sin delegación en la prueba' });

/** El freno en Windows ante `cmd`. Sin `comprobar` ni `clasificar`, los de verdad: corren el guion del pedido. */
const pedirWin = (casa, cmd, o = {}) => ow.decidir({ plataforma: 'win32', evento: evento(cmd, o.evento), escapes: [], arbol: arbolDelFrenoWin(), pid: 202, casa, ahora: AHORA,
  delegacion: () => assert.fail('en Windows no se consulta la delegación'), tramite: SIN_TRAMITE, aprobador: DEL_ARNES, aprobaciones: o.aprobaciones || sinClick, gitBash: CON_GIT,
  ...('comprobar' in o ? { comprobar: o.comprobar } : {}), ...('clasificar' in o ? { clasificar: o.clasificar } : {}), ...(o.lista ? { lista: o.lista } : {}) });
const verificarWin = (casa, argv, arbol, o = {}) => ow.verificar({ plataforma: 'win32', firma: 'control-change', argv, pid: 400, arbol, casa, ahora: AHORA + 1000, gitBash: CON_GIT, ...o });
const registros = (casa) => { try { return fs.readdirSync(ow.carpeta(casa)).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };
const LIVIANO = { comprobar: () => null, clasificar: () => null };

// los argumentos de la firma por rango, y el comando con cada forma
const restoDe = (repo, huella) => ['approve', '--root', repo, '--base', 'main', '--range', 'main...HEAD', '--out', '.tycon/control-changes/', '--expect', huella];
const conNode = (entrada, resto) => `node ${entrada} ${resto.join(' ')}`;
const conBash = (guion, resto) => `bash ${guion} ${resto.join(' ')}`;
/** La línea de node en Windows para la entrada: el ejecutable entre comillas, la entrada y sus argumentos. */
const lineaDeLaEntrada = (entrada, resto) => `"${W_NODE}" ${entrada} ${resto.join(' ')}`;

// ── `pending` da el comando que firma en cada sistema ────────────────────────────────────────────────────────────────

// 🔴 Falla con: `pending` dando en Windows el comando de bash, que por la pestaña no firma nunca.
test('T1 Pending_EnWindows_DaElComandoDeNode_YEnMacElDeBash', { skip: SIN_BASH }, (t) => {
  const casa = casaNueva(t);
  const repo = repoConPedidoDeControles(t);
  const win = pending(repo, casa, { TYCON_WAIVER_PLATFORM: 'win32' });
  assert.strictEqual(win.status, 0, win.stdout + win.stderr);
  const huella = huellaDe(win.stdout);
  assert.ok(huella, win.stdout);
  const firmas = win.stdout.split('\n').filter((l) => / approve --root /.test(l));
  assert.strictEqual(firmas.length, 2, win.stdout);
  for (const l of firmas) {
    assert.ok(l.includes(`: node '${ENTRADA}' approve --root `), `en Windows, por la entrada de node: ${l}`);
    assert.doesNotMatch(l, /bash /, l);
  }
  assert.match(win.stdout, /en Windows la firma desde una pestaña entra por node/);
  // el comando que da es la firma del cambio de controles en su forma exacta, con los argumentos del guion
  const porRango = firmas.find((l) => l.includes('--expect')).replace(/^.*?: node /, 'node ');
  assert.deepStrictEqual(ow.canonica(porRango), [ENTRADA, ...restoDe(repo, huella)]);
  assert.deepStrictEqual([...ow.firmasDelComando(porRango)], ['control-change']);
  // en Mac y Linux, el de bash, como siempre
  const mac = pending(repo, casa);
  const deMac = mac.stdout.split('\n').filter((l) => / approve --root /.test(l));
  assert.strictEqual(deMac.length, 2, mac.stdout);
  for (const l of deMac) assert.ok(l.includes(`: bash '${GUION}' approve --root `), l);
  assert.doesNotMatch(mac.stdout, /entra por node/);
});

// ── el click firma: el freno da el cuadro y deja el pedido, y el guion lo comprueba ──────────────────────────────────

// 🔴 Falla con: el freno sin reconocer la entrada de node como la firma (no da cuadro ni deja pedido), o el guion sin
//    reconocer su forma canónica en el comando de la consola.
test('T2 Windows_LaEntradaDeNode_ConElClick_Firma_YElGuionLoComprueba', { skip: SIN_BASH }, (t) => {
  const casa = casaNueva(t);
  const repo = repoConPedidoDeControles(t);
  const huella = huellaDe(pending(repo, casa).stdout);
  const resto = restoDe(repo, huella);
  const cmd = conNode(ENTRADA, resto);
  // sin click: el freno niega con el cuadro del cambio, armado con la lista del pedido (la arma la entrada de node)
  const sin = pedirWin(casa, cmd, { evento: { cwd: repo } });
  assert.strictEqual(sin.decision, 'deny', sin.texto);
  assert.deepStrictEqual(sin.firmas, ['control-change']);
  assert.ok(sin.cuadro && sin.texto.includes(sin.cuadro.pregunta), `trae el cuadro: ${sin.texto}`);
  assert.match(sin.texto, /Cambia 1 archivo\(s\) de control: \+1 −1 líneas/, 'el cuadro sale de la lista del pedido');
  assert.match(sin.texto, /en Windows la ventana de permiso no firma/);
  assert.strictEqual(registros(casa).length, 0, 'sin click no queda un pedido');
  // con el click: pasa, se gasta una vez y deja el pedido con su vía, atado a la herramienta y a la huella del comando
  const usos = [];
  const r = pedirWin(casa, cmd, { evento: { cwd: repo }, aprobaciones: conClick(usos) });
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
  assert.deepStrictEqual(usos, ['a1']);
  const [archivo] = registros(casa);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), archivo), 'utf8'));
  assert.deepStrictEqual([reg.firma, reg.via, reg.comando, reg.herramienta.pid, reg.herramienta.inicio], ['control-change', 'click', cmd, W_TOOL.pid, W_TOOL.inicio]);
  // el guion: node con la entrada, hijo de la consola de tres niveles. La consola escribe la ruta como en la Mac de la
  // prueba; node la recibe igual
  const argv = [ENTRADA, ...resto];
  const arbol = arbolDeLaEntrada(casa, cmd, lineaDeLaEntrada(ENTRADA, resto));
  const v = verificarWin(casa, argv, arbol);
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'click');
  assert.strictEqual(registros(casa).length, 0, 'consumido');
  assert.ok(!verificarWin(casa, argv, arbol).ok, 'una sola vez');
});

// La ruta de Git Bash (`/c/…`) que escribe la consola y la de Windows que recibe node son la misma entrada.
test('T3 Windows_LaEntradaDeNode_ConLasRutasDeGitBash', (t) => {
  const casa = casaNueva(t);
  // con lo que firma: sin --file, --entries ni --range con --expect el freno la niega antes del cuadro (T-1267)
  const resto = ['approve', '--root', '/c/r', '--base', 'main', '--out', '.tycon/control-changes/', '--file', 'a.yml', '--rev', 'abc123'];
  const cmd = conNode('/c/h/scripts/ci/run-base-controls-window.js', resto);
  const r = pedirWin(casa, cmd, { ...LIVIANO, aprobaciones: conClick() });
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
  const argv = ['C:\\h\\scripts\\ci\\run-base-controls-window.js', ...resto.slice(0, 2), 'C:/r', ...resto.slice(3)];
  const arbol = arbolDeLaEntrada(casa, cmd, `"${W_NODE}" C:/h/scripts/ci/run-base-controls-window.js ${argv.slice(1).join(' ')}`);
  // otra entrada, con el mismo nombre en otra carpeta: no es la del comando
  assert.ok(!verificarWin(casa, ['C:\\otra\\scripts\\ci\\run-base-controls-window.js', ...argv.slice(1)], arbol).ok, 'otra entrada');
  const v = verificarWin(casa, argv, arbol);
  assert.ok(v.ok, v.motivo);
});

// ── lo que sigue negado en Windows ───────────────────────────────────────────────────────────────────────────────────

// El guion de bash por la pestaña: el freno lo niega sin gastar el click y da el comando de node; y aunque hubiera un
// pedido, el guion no lo comprueba: la cadena medida se corta en el proceso que lanzó a su bash.
test('T4 Windows_ElGuionDeBash_SiguePorLaTerminal_YDaElComandoDeNode', { skip: SIN_BASH }, (t) => {
  const { casa, inst } = casaConArnesInstalado(t);
  fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
  const resto = ['approve', '--root', '/c/r', '--base', 'main', '--out', '.tycon/control-changes/'];
  const guion = '/c/h/scripts/ci/run-base-controls.sh';
  const cmd = conBash(guion, resto);
  const usos = [];
  const r = pedirWin(casa, cmd, { ...LIVIANO, aprobaciones: conClick(usos), lista: { arnes: temporal(t, 'win-control-arnes-'), env: {} } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /en Windows un guion de consola no se puede comprobar en la pestaña/);
  assert.strictEqual(r.cuadro, undefined, 'sin cuadro');
  assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  assert.strictEqual(registros(casa).length, 0, 'no queda un pedido');
  // la salida: el mismo pedido por la entrada de node del arnés instalado
  assert.ok(r.texto.includes(`node ${path.join(inst, 'scripts', 'ci', 'run-base-controls-window.js')} ${resto.join(' ')}`), r.texto);
  // sin renglón de sólo terminal en la lista de la persona: la sesión repite con la forma de node y ahí sale su cuadro
  assert.strictEqual(fs.existsSync(sl.archivo(casa)), false, 'no anota un renglón');
  // lo que le ofrece el freno: la forma de node desde la consola Bash, sin la terminal (decisión 285); desde PowerShell,
  // la consola Bash primero y la terminal como último recurso
  const ofrece = (tool_name) => ow.ofreceTrasDecidir(r, { evento: evento(cmd, { tool_name }), escapes: [], plataforma: 'win32', gitBash: CON_GIT, casa });
  assert.match(ofrece('Bash'), /entra por node, no por el guion de bash: corré, solo y en su forma exacta, node .*run-base-controls-window\.js approve/);
  assert.doesNotMatch(ofrece('Bash'), /terminal/);
  assert.match(ofrece('PowerShell'), /por la consola Bash de Git de la herramienta.*Sólo si esa consola no anda, como último recurso, va en la terminal/);
  // el guion, con un pedido escrito a mano para ese comando: tampoco firma
  const herramienta = { pid: W_TOOL.pid, inicio: W_TOOL.inicio };
  fs.mkdirSync(ow.carpeta(casa), { recursive: true });
  const sha = require('crypto').createHash('sha256').update(cmd).digest('hex');
  fs.writeFileSync(path.join(ow.carpeta(casa), 'control-change--ses-a--ses-a.json'), JSON.stringify({ firma: 'control-change', sesion: 'ses-a', destino: 'ses-a', sha256: sha, comando: cmd, herramienta, ts: new Date(AHORA).toISOString(), via: 'click' }));
  const medido = arbolDelGuionDeBash(casa, cmd, `"${W_BASH_DEL_GUION}" C:/h/scripts/ci/run-base-controls.sh ${resto.join(' ')}`, `"${W_NODE}" - ${resto.join(' ')}`);
  const v = verificarWin(casa, ['C:\\h\\scripts\\ci\\run-base-controls.sh', ...resto], medido);
  assert.ok(!v.ok, 'el guion de bash no se comprueba');
  assert.match(v.motivo, /el proceso que lo lanzó \(bash\.exe\) no tiene la forma de la línea de la consola/);
  assert.strictEqual(registros(casa).length, 1, 'el pedido no se gastó');
});

// La entrada de node de una copia de trabajo, con el arnés instalado: se niega antes del cuadro y del click.
test('T5 Windows_LaEntradaDeUnaCopia_NoFirma', { skip: SIN_BASH }, (t) => {
  const { casa, inst } = casaConArnesInstalado(t);
  const resto = ['approve', '--root', '/c/r', '--base', 'main', '--out', '.tycon/control-changes/', '--file', 'a.yml', '--rev', 'abc123'];
  const instalada = path.join(inst, 'scripts', 'ci', 'run-base-controls-window.js');
  for (const copia of ['/c/src/tycon-harness/scripts/ci/run-base-controls-window.js', 'scripts/ci/run-base-controls-window.js']) {
    const usos = [];
    const r = pedirWin(casa, conNode(copia, resto), { ...LIVIANO, evento: { cwd: 'C:/src/tycon-harness' }, aprobaciones: conClick(usos) });
    assert.strictEqual(r.decision, 'deny', `${copia}: ${r.texto}`);
    assert.match(r.texto, /guion del arnés instalado, no con el de una copia/, copia);
    assert.ok(r.texto.includes(`node ${instalada} ${resto.join(' ')}`), r.texto);
    assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  }
  assert.strictEqual(registros(casa).length, 0);
  // la del instalado, por su ruta real: esta negativa no aplica, y con el click pasa (una ruta de Windows leída desde
  // otro sistema se compara tal cual, sin resolver el enlace de la casa)
  const r = pedirWin(casa, conNode(instalada, resto), { ...LIVIANO, aprobaciones: conClick() });
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
  // con las rutas de Windows: la letra de unidad, la barra invertida y la ruta de Git Bash son la misma carpeta
  const o = { plataforma: 'win32', raices: ['D:/casa/.tycon/harness'], existe: () => true, cwd: 'D:/casa/src/tycon-harness', casa: 'D:/casa' };
  const f = (c) => ow.firmaDeControlConGuionDeCopia(c, o);
  for (const c of ["node 'D:\\casa\\.tycon\\harness\\scripts\\ci\\run-base-controls-window.js' approve --root x", 'node /d/casa/.tycon/harness/scripts/ci/run-base-controls-window.js approve --root x']) {
    assert.strictEqual(f(c), null, c);
  }
  for (const c of ["node 'D:\\casa\\src\\tycon-harness\\scripts\\ci\\run-base-controls-window.js' approve --root x", 'node scripts/ci/run-base-controls-window.js approve --root x']) {
    const m = f(c);
    assert.ok(m && m.includes('node D:/casa/.tycon/harness/scripts/ci/run-base-controls-window.js approve --root x'), `${c}: ${m}`);
  }
});

// Otros argumentos que los aprobados, otra consola o una cadena que no es la medida: el guion no firma, y el pedido de
// verdad sigue sirviendo.
test('T6 Windows_LaEntradaDeNode_OtrosArgumentosUOtraCadena_NoFirma', (t) => {
  const casa = casaNueva(t);
  const resto = ['approve', '--root', '/c/r', '--base', 'main', '--out', '.tycon/control-changes/', '--file', 'a.yml', '--rev', 'abc123'];
  const entrada = '/c/h/scripts/ci/run-base-controls-window.js';
  const cmd = conNode(entrada, resto);
  assert.strictEqual(pedirWin(casa, cmd, { ...LIVIANO, aprobaciones: conClick() }).decision, 'allow');
  const argv = ['C:\\h\\scripts\\ci\\run-base-controls-window.js', ...resto.slice(0, 2), 'C:/r', ...resto.slice(3)];
  const linea = `"${W_NODE}" C:/h/scripts/ci/run-base-controls-window.js ${argv.slice(1).join(' ')}`;
  const bueno = arbolDeLaEntrada(casa, cmd, linea);
  const otros = (cambia) => { const a = argv.slice(); cambia(a); return a; };
  const noFirman = {
    'otra base que la aprobada': [otros((a) => { a[a.indexOf('--base') + 1] = 'otra'; }), bueno],
    'otro repo': [otros((a) => { a[2] = 'C:/otro'; }), bueno],
    'un argumento de más': [[...argv, '--terminal'], bueno],
    'otro subcomando': [otros((a) => { a[1] = 'pending'; }), bueno],
    'la consola dice otro comando': [argv, arbolDeLaEntrada(casa, `${cmd} --for-session ses-b`, linea)],
    // un nivel de menos ya no es una imitación: la cuenta de niveles cambia con la versión de la herramienta, y lo que
    // la protege es el mismo texto en todos con la herramienta justo arriba (Windows_Verificar_ConsolaDeOtraVersion)
    'un nivel con otro texto': [argv, bueno.map((p) => (p.pid === 301 ? arbolDeLaEntrada(casa, `${cmd} --terminal`, linea).find((q) => q.pid === 301) : p))],
    'la consola arrancó después que el guion': [argv, bueno.map((p) => (p.pid === 302 ? { ...p, inicio: W_INICIO(30) } : p))],
    'otra herramienta': [argv, bueno.map((p) => (p.pid === 100 ? { ...p, pid: 101 } : p.pid === 300 ? { ...p, ppid: 101 } : p))],
  };
  for (const [que, [a, arbol]] of Object.entries(noFirman)) assert.ok(!verificarWin(casa, a, arbol).ok, que);
  // por la consola PowerShell: su línea no dice qué comando corre
  const PS = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const porPs = [W_VSCODE, W_TOOL, { pid: 300, ppid: 100, inicio: W_INICIO(5), ejecutable: PS, comando: `"${PS}" -NoProfile -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT"` },
    { pid: 400, ppid: 300, inicio: W_INICIO(10), ejecutable: W_NODE, comando: linea }];
  assert.ok(!verificarWin(casa, argv, porPs).ok, 'PowerShell');
  // un pedido que dejaría la ventana de permiso (sin la vía de una aprobación) no firma en Windows
  const [archivo] = registros(casa);
  const ruta = path.join(ow.carpeta(casa), archivo);
  const reg = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  fs.writeFileSync(ruta, JSON.stringify({ ...reg, via: undefined }));
  assert.ok(!verificarWin(casa, argv, bueno).ok, 'sin la vía de una aprobación');
  fs.writeFileSync(ruta, JSON.stringify(reg));
  // nada de lo anterior gastó el pedido: el de verdad sigue sirviendo, para la firma que se aprobó
  assert.strictEqual(registros(casa).length, 1);
  assert.ok(!ow.verificar({ plataforma: 'win32', firma: 'plan-approval', argv, pid: 400, arbol: bueno, casa, ahora: AHORA + 1000, gitBash: CON_GIT }).ok, 'otra firma');
  assert.ok(verificarWin(casa, argv, bueno).ok);
});

// Desde la consola PowerShell el freno niega sin mirar ni gastar la aprobación.
test('T7 Windows_LaEntradaDeNode_PorPowerShell_NiegaSinGastarElClick', (t) => {
  const casa = casaNueva(t);
  const cmd = conNode('/c/h/scripts/ci/run-base-controls-window.js', ['approve', '--root', '/c/r', '--file', 'a.yml', '--rev', 'abc123']);
  const r = pedirWin(casa, cmd, { ...LIVIANO, evento: { tool_name: 'PowerShell' }, aprobaciones: nuncaSeMira });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /la línea de la consola PowerShell no dice qué comando corre/);
  // primero la consola Bash; la terminal, como último recurso (decisión 285)
  assert.match(r.texto, /por la consola Bash de la herramienta: ahí sale el cuadro.*como último recurso, la firma la da la persona en su terminal/);
  assert.strictEqual(r.motivo, 'consola-powershell');
  assert.strictEqual(registros(casa).length, 0);
  // fuera de su forma exacta tampoco: dice la forma de Windows, no la de bash
  const envuelto = pedirWin(casa, `cd /c/r && ${cmd}`, { ...LIVIANO, aprobaciones: nuncaSeMira });
  assert.strictEqual(envuelto.decision, 'deny');
  assert.match(envuelto.texto, /la firma va en su forma exacta, sola.*\(node run-base-controls-window\.js approve …\)/);
});

// ── Mac y Linux: una sola forma, la de bash ──────────────────────────────────────────────────────────────────────────

test('T8 MacYLinux_LaEntradaDeNode_NoFirma_YElGuionDeBashSigueIgual', { skip: SIN_BASH }, (t) => {
  for (const plataforma of ['darwin', 'linux']) {
    const casa = casaNueva(t);
    const resto = ['approve', '--root', '/r', '--base', 'main', '--out', '.tycon/control-changes/', '--file', 'a.yml', '--rev', 'abc123'];
    const pedir = (cmd, aprobaciones) => ow.decidir({ plataforma, evento: evento(cmd), escapes: [], arbol: arbolDelFrenoMac(), pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION, tramite: SIN_TRAMITE,
      clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones });
    // la entrada de node: el freno la reconoce como la firma y la niega, sin ventana, sin cuadro y sin gastar el click
    const porNode = conNode(ENTRADA, resto);
    const usos = [];
    const r = pedir(porNode, conClick(usos));
    assert.strictEqual(r.decision, 'deny', `${plataforma}: ${r.texto}`);
    assert.deepStrictEqual(r.firmas, ['control-change']);
    assert.match(r.texto, /la entrada de node del guion de los controles firma sólo en Windows/);
    assert.ok(r.texto.includes(`bash ${GUION} ${resto.join(' ')}`), `da el comando de bash: ${r.texto}`);
    assert.strictEqual(r.cuadro, undefined);
    assert.deepStrictEqual(usos, []);
    assert.strictEqual(registros(casa).length, 0);
    // y el guion, con un pedido escrito a mano para ese comando: tampoco
    const herramienta = { pid: MAC_TOOL.pid, inicio: MAC_TOOL.inicio };
    const sha = require('crypto').createHash('sha256').update(porNode).digest('hex');
    fs.mkdirSync(ow.carpeta(casa), { recursive: true });
    const aMano = path.join(ow.carpeta(casa), 'control-change--ses-a--ses-a.json');
    fs.writeFileSync(aMano, JSON.stringify({ firma: 'control-change', sesion: 'ses-a', destino: 'ses-a', sha256: sha, comando: porNode, herramienta, ts: new Date(AHORA).toISOString() }));
    const v = ow.verificar({ plataforma, firma: 'control-change', argv: [ENTRADA, ...resto], pid: 301, arbol: arbolDelGuionMac(casa, porNode), casa, ahora: AHORA + 1000 });
    assert.ok(!v.ok, plataforma);
    assert.match(v.motivo, /firma sólo en Windows/);
    fs.rmSync(aMano);
    // el guion de bash: la ventana de siempre, y el guion consume su pedido
    const porBash = conBash(GUION, resto);
    const b = pedir(porBash, undefined);
    assert.strictEqual(b.decision, 'ask', `${plataforma}: ${b.texto}`);
    assert.deepStrictEqual(b.firmas, ['control-change']);
    const vb = ow.verificar({ plataforma, firma: 'control-change', argv: [GUION, ...resto], pid: 301, arbol: arbolDelGuionMac(casa, porBash), casa, ahora: AHORA + 1000 });
    assert.ok(vb.ok, vb.motivo);
  }
});

// ── el programa, corrido por cada entrada ────────────────────────────────────────────────────────────────────────────

/**
 * Un árbol con el guion y su entrada de node de verdad, y una ventana de permiso de juguete que deja escrito lo que
 * recibe: así se ve con qué argumentos pide la firma el programa, sin la consola de la herramienta.
 */
function arbolConVentanaDeJuguete(t) {
  const raiz = temporal(t, 'win-control-arbol-');
  fs.mkdirSync(path.join(raiz, 'scripts', 'ci'), { recursive: true });
  fs.mkdirSync(path.join(raiz, 'scripts', 'lib'), { recursive: true });
  for (const f of [GUION, ENTRADA]) fs.copyFileSync(f, path.join(raiz, 'scripts', 'ci', path.basename(f)));
  const visto = path.join(raiz, 'visto.json');
  fs.writeFileSync(path.join(raiz, 'scripts', 'lib', 'owner-window.js'),
    `'use strict';\nexports.exigir = (o) => { require('fs').writeFileSync(${JSON.stringify(visto)}, JSON.stringify({ firma: o.firma, argv: o.argv, terminal: o.terminal, dir: process.env.BASE_CONTROLS_SELF_DIR, tty: process.env.BASE_CONTROLS_STDIN_INTERACTIVE, git: process.env.GIT_DIR || null })); return { codigo: 1, motivo: 'la ventana de juguete no firma' }; };\n`);
  return { raiz, visto, guion: path.join(raiz, 'scripts', 'ci', 'run-base-controls.sh'), entrada: path.join(raiz, 'scripts', 'ci', 'run-base-controls-window.js') };
}

// 🔴 Falla con: el programa pidiendo la firma con la ruta del guion de bash cuando la consola lanzó la entrada de node
//    (los argumentos no serían los del comando aprobado), o la entrada sin dejar el ambiente como lo deja el guion.
test('T9 Programa_PorLaEntradaDeNode_PideLaFirmaConSuRuta_YPorBashConLaDelGuion', { skip: SIN_BASH }, (t) => {
  const casa = casaNueva(t);
  const repo = repoConPedidoDeControles(t);
  const huella = huellaDe(pending(repo, casa).stdout);
  const resto = restoDe(repo, huella);
  const A = arbolConVentanaDeJuguete(t);
  const real = (p) => fs.realpathSync(p);
  // por la entrada de node, con un ambiente que trae otra carpeta del guion y una variable de git: no cuentan
  const n = spawnSync(process.execPath, [A.entrada, ...resto], { cwd: repo, encoding: 'utf8', input: '', env: ambiente(casa, { TYCON_WAIVER_PLATFORM: 'win32', BASE_CONTROLS_SELF_DIR: '/otra/carpeta', BASE_CONTROLS_STDIN_INTERACTIVE: '1', GIT_DIR: path.join(casa, 'otro.git') }) });
  assert.strictEqual(n.status, 1, n.stdout + n.stderr);
  assert.match(n.stderr, /la ventana de juguete no firma: no se firmó nada/);
  const porNode = JSON.parse(fs.readFileSync(A.visto, 'utf8'));
  assert.strictEqual(porNode.firma, 'control-change');
  assert.strictEqual(real(porNode.argv[0]), real(A.entrada), 'pide la firma con la ruta de la entrada');
  assert.deepStrictEqual(porNode.argv.slice(1), resto, 'y los argumentos del comando');
  assert.strictEqual(real(porNode.dir), real(path.dirname(A.entrada)), 'la carpeta del guion la pone la entrada');
  assert.strictEqual(porNode.tty, '0', 'sin terminal en la entrada, firma la pestaña');
  assert.strictEqual(porNode.git, null);
  // la forma de la terminal que da la negativa va con bash, también en Windows: ahí abre la ventana nueva
  assert.match(porNode.terminal, /^bash '.*run-base-controls\.sh' approve .* --terminal$/);
  assert.ok(!fs.existsSync(path.join(repo, '.tycon', 'control-changes')), 'no escribió ninguna constancia');
  // por bash, como siempre: la ruta del guion
  fs.rmSync(A.visto);
  const b = spawnSync('bash', [A.guion, ...resto], { cwd: repo, encoding: 'utf8', input: '', env: ambiente(casa) });
  assert.strictEqual(b.status, 1, b.stdout + b.stderr);
  const porBash = JSON.parse(fs.readFileSync(A.visto, 'utf8'));
  assert.strictEqual(real(porBash.argv[0]), real(A.guion));
  assert.deepStrictEqual(porBash.argv.slice(1), resto);
});

// El chequeo antes del cuadro y la lista del pedido corren por la misma entrada que nombra el comando.
test('T10 Entrada_CorreElChequeoYLaLista_ComoElGuion', { skip: SIN_BASH }, (t) => {
  const casa = casaNueva(t);
  const repo = repoConPedidoDeControles(t);
  const huella = huellaDe(pending(repo, casa).stdout);
  const resto = restoDe(repo, huella);
  const lista = (programa, guion) => spawnSync(programa, [guion, 'entries', '--root', repo, '--base', 'main', '--range', 'main...HEAD', '--expect', huella], { cwd: repo, encoding: 'utf8', env: ambiente(casa) });
  const porNode = lista(process.execPath, ENTRADA);
  assert.strictEqual(porNode.status, 0, porNode.stderr);
  assert.strictEqual(porNode.stdout, lista('bash', GUION).stdout, 'la misma lista por las dos entradas');
  // el chequeo previo: con todo en regla dice ok y no escribe nada; con otra huella, se niega
  const chequeo = (args) => ow.comprobarConElGuion({ firma: 'control-change', palabras: [ENTRADA, ...args], cwd: repo, sesion: 'ses-a', casa, env: ambiente(casa) });
  assert.deepStrictEqual(chequeo(resto), { ok: true });
  const otra = chequeo([...resto.slice(0, -1), 'f'.repeat(64)]);
  assert.ok(otra && otra.niega, JSON.stringify(otra));
  assert.ok(!fs.existsSync(path.join(repo, '.tycon', 'control-changes')), 'el chequeo no escribe una constancia');
});

// El ensayo de Windows mide ese comando en una máquina de verdad: acá, que su paso lo lee y lo corre con la entrada de
// node al lado del guion (con Windows simulado para `pending`; la forma de la ruta, `/c/…` o `C:/…`, la mide allá).
test('T12 EnsayoDeWindows_LeeElComandoDeNode_YLoCorre', { skip: SIN_BASH }, (t) => {
  const casa = casaNueva(t);
  const dir = temporal(t, 'win-control-ensayo-');
  const { comandoDeControles } = require('./windows/waiver-probe.js');
  const hechos = {};
  const hallazgos = [];
  const rec = { fact: (k, v) => { hechos[k] = v; }, finding: (id, de, texto) => { hallazgos.push(`${id}: ${texto}`); } };
  comandoDeControles({ dir, env: ambiente(casa, { TYCON_WAIVER_PLATFORM: 'win32' }), rec });
  const f = hechos.control_change_command;
  assert.ok(f, hallazgos.join(' · '));
  assert.strictEqual(f.lanzador, 'node', JSON.stringify(f));
  assert.strictEqual(path.basename(f.ruta), 'run-base-controls-window.js');
  assert.strictEqual(f.classify, 0, `el comando impreso corre: ${JSON.stringify(f)} ${hallazgos.join(' · ')}`);
  // lo único que el ensayo no puede dar por bueno en la Mac es la forma de la ruta
  assert.deepStrictEqual(hallazgos.filter((h) => !h.startsWith('waiver:control-change-command-unexpected-form')), []);
});

// ── la coordinadora completa la firma de otra sesión en su pestaña, en los tres sistemas (T-2482) ────────────────────

// Con el guion de verdad y un repo de verdad: el comando que da la lista firma con el click dado ahí, y si la copia cambió
// después del click no firma ni lo gasta.
// 🔴 Falla con: la lista sin dar el comando para su pestaña, o un click que vale para una copia que ya no es la que se mostró.
test('T12 Coordinadora_CompletaConSuClick_YLaCopiaCambiadaNoLoGasta (T-2482)', { skip: SIN_BASH }, (t) => {
  const oa = require('../lib/owner-approvals.js');
  const antes = oa.coordinadoraConfirmada;
  oa.coordinadoraConfirmada = () => 'ses-coord';
  t.after(() => { oa.coordinadoraConfirmada = antes; });
  for (const plataforma of ['win32', 'darwin']) {
    const win = plataforma === 'win32';
    for (const cambia of [true, false]) {
      const casa = casaNueva(t);
      fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
      for (const sid of ['ses-a', 'ses-coord']) fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name: sid, status: 'idle', cwd: casa }));
      const repo = repoConPedidoDeControles(t);
      const resto = restoDe(repo, huellaDe(pending(repo, casa).stdout));
      const pedido = win ? conNode(ENTRADA, resto) : conBash(GUION, resto);
      sl.anotarFirma({ casa, firma: 'control-change', titulo: 'un cambio de control', sesion: 'ses-a', destino: 'ses-a', comando: pedido, palabras: ow.canonica(pedido), cwd: repo, ahora: AHORA - 120000 });
      // la confirmación contra la conversación la miran owner-approvals.test.js y owner-window.test.js
      const validar = (a, ctx) => (a.pregunta === ctx.cuadro.pregunta ? { ok: true } : { ok: false, motivo: 'otra pregunta' });
      const r = sl.siguiente({ casa, arnes: casa, env: {}, sesion: 'ses-coord', ahora: AHORA, arbol: [], validar });
      assert.strictEqual(r.tipo, 'firma', JSON.stringify(r));
      assert.ok(r.complete.startsWith(win ? `node '${ENTRADA}' 'approve'` : `bash '${GUION}' 'approve'`), r.complete);
      const tool = win ? W_TOOL : MAC_TOOL;
      oa.anotar(casa, { tipo: 'click', sesion: 'ses-coord', ts: new Date(AHORA - 60000).toISOString(), tool_use_id: 'toolu_c', pregunta: r.pregunta, respuesta: 'Sí, aprobar', herramienta: { pid: tool.pid, inicio: tool.inicio } });
      if (cambia) {
        fs.writeFileSync(path.join(repo, 'scripts/ci/toy-rules.json'), '{ "mode": "off" }\n');
        const g = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', `core.hooksPath=${path.join(repo, '.git', 'sin-ganchos')}`, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-C', repo, 'commit', '-qam', 'afloja más'], { env: sinGitDelPadre(process.env), encoding: 'utf8' });
        assert.strictEqual(g.status, 0, g.stderr);
      }
      const fin = ow.decidir({ plataforma, evento: evento(r.complete, { session_id: 'ses-coord', cwd: casa, permission_mode: 'auto' }), escapes: [], arbol: win ? arbolDelFrenoWin() : arbolDelFrenoMac(), pid: win ? 202 : 201, casa, ahora: AHORA,
        delegacion: SIN_DELEGACION, tramite: SIN_TRAMITE, aprobador: DEL_ARNES, ...(win ? { gitBash: CON_GIT } : {}), aprobaciones: { ...oa, buscar: (o) => oa.buscar({ ...o, validar }) } });
      const gastados = fs.existsSync(path.join(oa.carpeta(casa), 'usadas')) ? fs.readdirSync(path.join(oa.carpeta(casa), 'usadas')).length : 0;
      assert.deepStrictEqual([fin.decision, gastados], cambia ? ['deny', 0] : ['allow', 1], `${plataforma}, ${cambia ? 'con la copia cambiada' : 'sin cambios'}: ${fin.texto}`);
    }
  }
});

// ── la lista de firmas y el catálogo ─────────────────────────────────────────────────────────────────────────────────

test('T11 Lista_ElPedidoPorLaEntradaDeNode_SeRepiteConLaDelInstalado', () => {
  const resto = ['approve', '--root', '/r', '--base', 'main', '--range', 'main...HEAD', '--expect', 'a'.repeat(64)];
  const instalado = '/casa/.tycon/harness/scripts/ci/run-base-controls.sh';
  assert.strictEqual(sl.comandoParaRepetir(['/copia/scripts/ci/run-base-controls-window.js', ...resto, '--for-session', 'ses-a'], { guionInstalado: instalado }),
    `node '/casa/.tycon/harness/scripts/ci/run-base-controls-window.js' ${resto.map((w) => `'${w}'`).join(' ')}`);
  assert.strictEqual(sl.comandoParaRepetir(['/copia/scripts/ci/run-base-controls.sh', ...resto], { guionInstalado: instalado }),
    `bash '${instalado}' ${resto.map((w) => `'${w}'`).join(' ')}`);
  // el pedido de una carpeta es el mismo, se pida por una entrada o por la otra: el nuevo reemplaza al viejo
  const fila = (guion) => ({ firma: 'control-change', destino: 'ses-a', cwd: '/r', comando: `${guion.endsWith('.sh') ? 'bash' : 'node'} ${guion} ${resto.join(' ')}` });
  const porNode = sl.pedidoDeLaFila(fila('/h/scripts/ci/run-base-controls-window.js'));
  assert.ok(porNode, 'la fila pedida por la entrada de node es un pedido de controles');
  assert.strictEqual(porNode, sl.pedidoDeLaFila(fila('/h/scripts/ci/run-base-controls.sh')));
  // el catálogo dice el comando de Windows de las dos firmas de los controles, y sólo de ésas
  const { SIGNATURES } = require('../lib/signatures.js');
  assert.deepStrictEqual(SIGNATURES.filter((s) => s.windowsCommand).map((s) => [s.id, s.windowsCommand]),
    [['refresh-after-main', 'node run-base-controls-window.js approve'], ['control-change', 'node run-base-controls-window.js approve']]);
});
