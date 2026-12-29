'use strict';
/**
 * windows-signature-routes.test.js — en Windows el arnés ofrece sólo la vía de firma que anda en esa consola (@story-8.319).
 *
 *   · el freno (`ofrecerEnWindows`, que lee `ow_negar` de safety-guard-pre.sh): desde la consola PowerShell no ofrece la
 *     ventana, el cuadro ni el «aprobado»; un escape o un guion `.sh` van sólo por la terminal; fuera de Windows, el texto
 *     de hoy. Qué pasa por la pestaña lo dice una sola función (`noPasaEnWindows`), que usa también `decidir`;
 *   · la lista de firmas del dueño: el renglón guarda la consola, y `owner-next` da la terminal en vez del cuadro cuando
 *     el cuadro no firmaría (pedido desde PowerShell, firma que no pasa por la pestaña, u `otherSession: 'no'`);
 *   · un comando de terminal que se pega tal cual: `node "<ruta estable>/marker.js" sign-file … "<archivo>"`, y sin forma
 *     de terminal con `$` o `%`; `adhoc set` con `--repo` y sin `cd /d … &&`, y el aviso de `adhoc test` al abrir;
 *   · un «aprobado» que la persona escribe mientras el agente trabaja (también por el control remoto) llega encolado y vale.
 *
 * T13 y T14 (npm en Windows) están en audit-dependencies.test.sh; T15 (las tres consolas de Windows) es la T13 de
 * lost-run-loop.test.js, que corre el trabajo windows de la CI. Cada prueba arma su casa con mkdtemp.
 *
 * Correr: node --test scripts/tests/windows-signature-routes.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const ow = require('../lib/owner-window.js');
const sl = require('../lib/signature-list.js');
const oa = require('../lib/owner-approvals.js');
const DS = require('../lib/delegated-signing.js');
// los guiones dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const { shellPath } = require('./lib/shell-path.js');
const MARKER = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const RBC = shellPath(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh'));
const W_BIN = 'C:\\Program Files\\Git\\bin\\bash.exe';
const CON_GIT = () => ({ path: W_BIN });
const SIN_GIT = () => ({ path: null, reason: 'no está' });
const AHORA = Date.parse('2026-11-19T15:00:00.000Z');

const evento = (command, extra = {}) => ({ session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...extra });
const PLAN = `node ${MARKER} complete-step approve-plan --approved "dale"`;
const ESCAPE = `node ${MARKER} sign-file ALLOW_DOD_EVIDENCE_WRITE /repo/.advisors/dod-runtime/9.9.md`;
// un escape que ningún guion comprueba (el de una variable): en Windows va sólo por la terminal
const ESCAPE_VAR = 'TYCON_TEST_GATE=1 ls';
const GUION_SH = `bash ${RBC} approve --root /repo --entries '[]'`;
// una casa sin el arnés instalado: el comando de node de un cambio de controles sale del guion que nombra el pedido
const CASA_SIN_ARNES = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-routes-casa-'));
const ofrece = (cmd, o = {}) => ow.ofrecerEnWindows({ evento: evento(cmd, o.evento), escapes: o.escapes || [], firmas: o.firmas, plataforma: o.plataforma || 'win32', gitBash: o.gitBash || CON_GIT, casa: CASA_SIN_ARNES });
// la entrada de node que el texto ofrece sale del guion del comando: con `/`, como él
const ENTRADA_DE_NODE = shellPath(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls-window.js'));

// ── El freno ofrece sólo lo que anda (AC 1, 2) ──────────────────────────────────────────────────────────────────────

test('T1 Freno_WindowsPowerShell_SinCuadroNiAprobado @story-8.319 @ac-1', () => {
  const ps = { tool_name: 'PowerShell' };
  const plan = ofrece(PLAN, { evento: ps, firmas: ['plan-approval'] });
  const esc = ofrece(ESCAPE_VAR, { evento: ps, escapes: ['escape:TYCON_TEST_GATE'], firmas: ['escape:TYCON_TEST_GATE'] });
  const sh = ofrece(GUION_SH, { evento: ps, firmas: ['control-change'] });
  for (const [que, t] of [['plan', plan], ['escape', esc], ['.sh', sh]]) {
    assert.ok(t, `${que}: en Windows PowerShell hay texto`);
    // sin la ruta del repo: la carpeta de una copia puede llevar esas palabras en su nombre
    assert.doesNotMatch(t.split(shellPath(RAIZ)).join('<repo>').split(RAIZ).join('<repo>'), /cuadro|aprobado/i, `${que}: ${t}`);
    assert.match(t, /terminal/, que);
  }
  assert.match(plan, /consola Bash de Git/, 'la firma que pasa en Windows: por Bash de Git o la terminal');
  assert.doesNotMatch(esc, /consola Bash de Git/, 'un escape: sólo la terminal');
  assert.match(esc, /un escape no se aprueba en la pestaña/);
  // el cambio de controles escrito con el guion de bash: por la consola Bash de Git, con su entrada de node, o la terminal
  assert.match(sh, /entra por node, no por el guion de bash/);
  assert.ok(sh.includes(`node ${ENTRADA_DE_NODE} approve --root /repo --entries '[]'`), sh);
  assert.match(sh, /consola Bash de Git/);
  // sin Git Bash no hay consola que lo compruebe: sólo la terminal
  const sinGit = ofrece(GUION_SH, { evento: ps, firmas: ['control-change'], gitBash: SIN_GIT });
  assert.match(sinGit, /guion de consola no se puede comprobar en la pestaña: va sólo en la terminal/);
  assert.doesNotMatch(sinGit, /entra por node/);
});

test('T2 Freno_WindowsSinGitBash_SoloTerminal @story-8.319 @ac-1', () => {
  // sin Git Bash, primero lo que falta instalar; la terminal, como último recurso (decisión 285)
  const t = ofrece(PLAN, { evento: { tool_name: 'PowerShell' }, firmas: ['plan-approval'], gitBash: SIN_GIT });
  assert.match(t, /Esta máquina no tiene Git Bash: decile a la persona que instale Git para Windows/);
  assert.match(t, /Mientras tanto, como último recurso, va en la terminal/);
  assert.ok(t.indexOf('instale Git') < t.indexOf('terminal'), 'lo que lo evita va antes que la terminal');
  assert.doesNotMatch(t, /cuadro|aprobado/i);
});

test('T3 Freno_WindowsBashYOtras_SegunLaFirma @story-8.319 @ac-2', () => {
  // en win32 con Bash: la que pasa, el texto de hoy (vacío: ow_negar usa su texto fijo con cuadro); las otras dos, terminal
  assert.strictEqual(ofrece(PLAN, { firmas: ['plan-approval'] }), '');
  assert.match(ofrece(ESCAPE_VAR, { escapes: ['escape:TYCON_TEST_GATE'], firmas: ['escape:TYCON_TEST_GATE'] }), /va sólo en la terminal/);
  // un escape que comprueba su guion (aunque llegue como escape, fuera de su forma): como las firmas de guion
  assert.strictEqual(ofrece(ESCAPE, { escapes: ['escape:ALLOW_DOD_EVIDENCE_WRITE'], firmas: ['escape:ALLOW_DOD_EVIDENCE_WRITE'] }), '');
  // el cambio de controles escrito con el guion de bash: su entrada de node firma en la pestaña; la terminal, como opción
  const porBash = ofrece(GUION_SH, { firmas: ['control-change'] });
  assert.match(porBash, /entra por node, no por el guion de bash: corré, solo y en su forma exacta, node /);
  assert.ok(porBash.includes(`node ${ENTRADA_DE_NODE} approve --root /repo --entries '[]'`), porBash);
  assert.match(porBash, /click en el cuadro de opciones o un «aprobado» escrito/);
  // desde la consola Bash la entrada de node firma con el click: la terminal no se ofrece (decisión 285)
  assert.doesNotMatch(porBash, /terminal/, porBash);
  // en darwin y linux, el texto de hoy, letra por letra: ow_negar no recibe nada que lo cambie
  for (const plataforma of ['darwin', 'linux']) {
    for (const [cmd, o] of [[PLAN, {}], [ESCAPE_VAR, { escapes: ['escape:TYCON_TEST_GATE'] }], [GUION_SH, {}]]) {
      assert.strictEqual(ofrece(cmd, { ...o, plataforma, evento: { tool_name: 'PowerShell' } }), '', `${plataforma}: ${cmd}`);
    }
  }
  // una sola función: decidir y el texto del freno consultan noPasaEnWindows, y el motivo no está escrito en otro lado
  const fuente = fs.readFileSync(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'), 'utf8');
  const cuerpo = (nombre) => fuente.slice(fuente.indexOf(`function ${nombre}(`), fuente.indexOf('\n}\n', fuente.indexOf(`function ${nombre}(`)));
  // decidir es la lista ordenada de reglas: la consulta está en la entrada de lo que va sólo por la terminal
  const inicioDelOrden = fuente.indexOf('const ORDEN_DE_LAS_REGLAS');
  assert.ok(inicioDelOrden > 0, 'la lista de reglas de decidir');
  assert.match(fuente.slice(inicioDelOrden, fuente.indexOf('\n]);\n', inicioDelOrden)), /regla: 'soloPorTerminalEnWindows'[^\n]*noPasaEnWindows\(/);
  assert.match(cuerpo('ofrecerEnWindows'), /noPasaEnWindows\(/);
  assert.strictEqual(fuente.split("'en Windows un escape no se aprueba en la pestaña'").length - 1, 1, 'el motivo vive en un solo lugar');
  // el texto fijo de ow_negar que nombra el cuadro lo reemplaza lo que ofrece la consola: cada uno va dentro de ${alt:-…}
  const sh = fs.readFileSync(path.join(RAIZ, 'scripts', 'hooks', 'safety-guard-pre.sh'), 'utf8');
  const negar = sh.slice(sh.indexOf('ow_negar() {'), sh.indexOf('\n}\n', sh.indexOf('ow_negar() {')));
  const conCuadro = negar.split('\n').filter((l) => /cuadro de opciones/.test(l));
  assert.ok(conCuadro.length >= 4, 'los textos fijos con el cuadro');
  for (const l of conCuadro) assert.match(l, /\$\{alt:-/, `fuera de \${alt:-…}: ${l.trim()}`);
  assert.match(sh, /ofrece=\*\) OW_OFRECE=/, 'el freno lee lo que ofrece la consola');
});

// ── La lista de firmas del dueño (AC 3-5) ────────────────────────────────────────────────────────────────────────────

function casaNueva(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-routes-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
  const arnes = path.join(raiz, 'arnes');
  fs.mkdirSync(arnes);
  return { casa, arnes, env: {}, raiz };
}
const estado = (casa) => path.join(casa, '.claude', '.tycon-pipeline');
function sesion(casa, sid) {
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name: sid, nameSource: 'user', status: 'idle', cwd: '/r' }));
}
function designar(casa, sid = 'ses-coord') {
  const d = { name: 'relay-designation', status: 'ok', ts: '2026-11-19T08:00:00.000Z', sesion: sid, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
  fs.writeFileSync(path.join(estado(casa), 'gates.log'), `${[d, DS.confirmationRecord(d, '2026-11-19T08:01:00.000Z')].map((l) => JSON.stringify(l)).join('\n')}\n`);
}
const palabras = (cmd) => ow.canonica(cmd);
function renglon(toy, { firmaId = 'manual-test', ses = 'ses-a', comando = `node ${MARKER} mark-tested --acs 3`, titulo = 'marcar un criterio como probado a mano', ...marca } = {}) {
  return sl.anotarFirma({ casa: toy.casa, firma: firmaId, titulo, sesion: ses, destino: ses, comando, palabras: palabras(comando), cwd: '/r', ahora: AHORA - 600000, ...marca });
}
const pasar = (toy, o = {}) => sl.siguiente({ casa: toy.casa, arnes: toy.arnes, env: toy.env, ahora: AHORA, arbol: [], sesion: 'ses-coord', validar: () => ({ ok: false }), delegacion: () => ({ ok: false, motivo: 'no se delega' }), ...o });
// la coordinadora se confirma con el perfil del arnés: una copia propia con `relay_session`, como signature-list.test.js
const COPIA = require('./lib/harness-copy.js').harnessCopy();
fs.writeFileSync(path.join(COPIA, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
const confirmadaSinClave = oa.coordinadoraConfirmada;
oa.coordinadoraConfirmada = (casa, o = {}) => confirmadaSinClave(casa, { arnes: COPIA, ...o });

test('T4 OwnerNext_RenglonSoloTerminal_DaLaTerminal @story-8.319 @ac-3', (t) => {
  const toy = casaNueva(t);
  designar(toy.casa);
  for (const s of ['ses-coord', 'ses-a', 'ses-b', 'ses-c', 'ses-d']) sesion(toy.casa, s);
  const MT = (n) => `node ${MARKER} mark-tested --acs ${n}`;
  renglon(toy, { ses: 'ses-a', comando: MT(3), consola: 'powershell' });
  renglon(toy, { ses: 'ses-b', comando: MT(4), windows: 'solo-terminal' });
  const vistos = [];
  let r = pasar(toy);
  for (let i = 0; i < 4 && r.tipo === 'via'; i++) { vistos.push(r); r = pasar(toy, { after: r.id }); }
  assert.strictEqual(vistos.length, 2, JSON.stringify(r));
  for (const v of vistos) {
    assert.strictEqual(v.pregunta, undefined, 'sin cuadro');
    // pedida desde PowerShell: primero repetirla por la consola Bash; la terminal, como último recurso (decisión 285)
    if (v.destino === 'ses-a') assert.match(v.texto, /que repita el mismo comando, solo y en su forma exacta, por la consola Bash de la herramienta[^]*Sólo si esa consola no anda, como último recurso/);
    else assert.match(v.texto, /en Windows esta firma sólo se da en la terminal/);
    assert.ok(v.texto.includes(`--terminal --for-session ${v.destino}`), v.texto);
    assert.ok(v.texto.includes('mark-tested --acs'), 'sale de f.comando');
  }
  // sin comando, y con una firma sin forma de terminal: lo dicen y no dan comando
  const sinComando = sl.viaQueAnda({ id: 'f-x', firma: 'manual-test', destino: 'ses-c', comando: '', consola: 'powershell' }, { casa: toy.casa, sesion: 'ses-coord', nombre: 'ses-c' });
  assert.match(sinComando.texto, /no trae su comando: no hay comando/);
  // una firma sin forma de terminal (ausente o `pending`): lo dice y no da comando
  for (const terminal of [undefined, 'pending']) {
    const p = sl.enLaTerminalDeLaFila({ comando: MT(9), destino: 'ses-d' }, { id: 'x', terminal });
    assert.match(p, /todavía no tiene forma de terminal/);
    assert.doesNotMatch(p, /--for-session/);
  }
});

// `otherSession: 'no'` de otra sesión, sin delegar: sin cuadro, la pestaña destino y la terminal. La delegada sigue con
// su cuadro (owner-window.test.js T20). Los salteos con constancia, que la sesión destino repite, llevan su cuadro (T-475)
test('T5 OwnerNext_OtraSesionNo_DaLaPestana @story-8.319 @ac-4', (t) => {
  const toy = casaNueva(t);
  designar(toy.casa);
  sesion(toy.casa, 'ses-coord');
  sesion(toy.casa, 'ses-a');
  // (cerrar la ejecución ya no es el ejemplo: la sesión repite su comando y lleva su cuadro, T-577)
  const v = sl.viaQueAnda({ id: 'f-e', firma: 'escape:no-mutation', destino: 'ses-a', comando: `node ${MARKER} complete-step run-tests --no-mutation --reason r` }, { casa: toy.casa, sesion: 'ses-coord', nombre: 'ses-a', delegacion: () => ({ ok: false }) });
  assert.ok(v, 'un escape de otra sesión no va por el cuadro');
  assert.match(v.texto, /no muestres un cuadro/);
  assert.match(v.texto, /pestaña de ses-a/);
  // sin la terminal (decisión 285)
  assert.doesNotMatch(v.texto, /terminal/, v.texto);
  // el salteo del pase adversarial lo repite ses-a: la coordinadora muestra su cuadro
  const cmd = `node ${MARKER} sign-adversarial-skip --story s --reason porque`;
  renglon(toy, { firmaId: 'adversarial-skip', comando: cmd, titulo: 'saltear el pase adversarial con constancia' });
  const r = pasar(toy);
  assert.strictEqual(r.tipo, 'firma', JSON.stringify(r));
  assert.ok(r.pregunta, 'con su cuadro');
});

test('T6 OwnerNext_DelegadaSigueDelegada @story-8.319 @ac-4', (t) => {
  const toy = casaNueva(t);
  // no con el plan ni con eximir de la comparación con main: con una historia delicada, o sin marcador que diga cuál, los
  // da una persona aunque el perfil los delegue (fila 127 y T-542, delegation-routing.test.js). Con la plataforma de Mac:
  // en Windows el freno no consulta la delegación (T-949, owner-window.test.js) y la lista tampoco
  const v = sl.viaQueAnda({ id: 'f-d', firma: 'lost-run', destino: 'ses-a', comando: `node ${MARKER} clear-session ses-a --lost` }, { casa: toy.casa, sesion: 'ses-coord', nombre: 'ses-a', coord: 'ses-coord', delegacion: () => ({ ok: true }), plataforma: 'darwin' });
  assert.strictEqual(v.delegada, true, 'lo que el perfil delega sigue delegado');
});

test('T7 OwnerNext_RenglonViejo_CuadroDeHoy @story-8.319 @ac-5', (t) => {
  const toy = casaNueva(t);
  designar(toy.casa);
  sesion(toy.casa, 'ses-coord');
  sesion(toy.casa, 'ses-a');
  renglon(toy);
  const r = pasar(toy);
  assert.strictEqual(r.tipo, 'firma', JSON.stringify(r));
  assert.ok(r.pregunta, 'el cuadro de hoy');
});

test('T8 Renglon_GuardaLaConsola @story-8.319 @ac-3', (t) => {
  const toy = casaNueva(t);
  sesion(toy.casa, 'ses-a');
  const cmd = `node ${MARKER} mark-tested --acs 3`;
  const r = ow.decidir({ plataforma: 'win32', evento: evento(cmd, { tool_name: 'PowerShell' }), casa: toy.casa, ahora: AHORA, gitBash: CON_GIT, lista: { arnes: toy.arnes, env: toy.env } });
  assert.strictEqual(r.decision, 'deny');
  const filas = JSON.parse(fs.readFileSync(sl.archivo(toy.casa), 'utf8'));
  assert.strictEqual(filas.length, 1, JSON.stringify(filas));
  assert.strictEqual(filas[0].consola, 'powershell');
});

test('T8b Renglon_YaAbierto_RecibeLaMarca @story-8.319 @ac-3 — del pase adversarial', (t) => {
  const toy = casaNueva(t);
  sesion(toy.casa, 'ses-a');
  renglon(toy);
  renglon(toy, { consola: 'powershell' });
  const filas = JSON.parse(fs.readFileSync(sl.archivo(toy.casa), 'utf8'));
  assert.strictEqual(filas.length, 1);
  assert.strictEqual(filas[0].consola, 'powershell', 'el renglón abierto quedó marcado');
});

// Pedida desde PowerShell, owner-next le dice a la sesión que la repita por la consola Bash. Repetida por Bash, el renglón
// pierde la marca y owner-next da el cuadro: con la marca puesta para siempre, pedía repetirla por Bash sin fin. La marca
// de `windows: 'solo-terminal'` no se saca: sale de la firma, no de la consola, y repetirla da lo mismo
test('T8c Renglon_PedidoDesdePowerShell_RepetidoPorBash_DaElCuadro', (t) => {
  const inicio = 'Thu Nov 19 12:00:00 2026';
  const arbol = [{ pid: 1, ppid: 0, inicio, comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
    { pid: 200, ppid: 100, inicio, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const SIN_CLICK = { ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo sin usar' };
  const cmd = `node ${MARKER} mark-tested --acs 3`;
  const pedir = (toy, herramienta, ahora) => ow.decidir({
    plataforma: 'win32', evento: evento(cmd, { tool_name: herramienta, permission_mode: 'default', cwd: '/r' }), escapes: [], arbol, pid: 201, casa: toy.casa, ahora,
    gitBash: CON_GIT, aprobaciones: { buscar: () => SIN_CLICK, consumir: () => ({ ok: true }), devolver: () => {}, coordinadoraConfirmada: () => null },
    delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }), huellaDeLaMaquina: () => ({ huella: 'maquina-de-prueba' }),
    clasificar: () => null, comprobar: () => null, aprobador: () => ({ label: 'Lo aprueba el dueño' }), lista: { arnes: toy.arnes, env: {} }, env: {}, lanzarAviso: () => {}, topes: { delegado: 5, maximo: 8 },
  });
  const filas = (toy) => JSON.parse(fs.readFileSync(sl.archivo(toy.casa), 'utf8'));
  const toy = casaNueva(t);
  designar(toy.casa);
  for (const s of ['ses-coord', 'ses-a']) sesion(toy.casa, s);
  assert.strictEqual(pedir(toy, 'PowerShell', AHORA).decision, 'deny');
  assert.strictEqual(filas(toy)[0].consola, 'powershell');
  const antes = pasar(toy);
  assert.strictEqual(antes.tipo, 'via', JSON.stringify(antes));
  assert.match(antes.texto, /por la consola Bash de la herramienta/);
  // la sesión hace lo que le pidieron: el mismo comando por la consola Bash
  // 🔴 mutación: no sacar la marca al repetir por Bash → owner-next vuelve a pedir la consola Bash, sin fin
  assert.strictEqual(pedir(toy, 'Bash', AHORA + 60000).decision, 'deny');
  assert.strictEqual(filas(toy).length, 1, 'el mismo renglón');
  assert.strictEqual(filas(toy)[0].consola, undefined, 'repetido por Bash, el renglón pierde la marca');
  const despues = pasar(toy);
  assert.strictEqual(despues.tipo, 'firma', JSON.stringify(despues));
  assert.ok(despues.pregunta, 'con su cuadro');
  // pedida otra vez desde PowerShell, la marca vuelve
  pedir(toy, 'PowerShell', AHORA + 120000);
  assert.strictEqual(filas(toy)[0].consola, 'powershell');
  // la de sólo la terminal no la saca la consola: el renglón la conserva aunque llegue otra vez sin marca
  const otra = casaNueva(t);
  sesion(otra.casa, 'ses-a');
  renglon(otra, { windows: 'solo-terminal' });
  renglon(otra, { consola: 'bash' });
  assert.strictEqual(filas(otra)[0].windows, 'solo-terminal');
  assert.strictEqual(filas(otra)[0].consola, undefined, 'la consola Bash no se anota');
});

test('T9b SignFile_RutaDeRed_SinFormaDeTerminal @story-8.319 @ac-6 — del pase adversarial', () => {
  const r = ow.formasDeFirmar('ALLOW_DOD_EVIDENCE_WRITE', '\\\\servidor\\carpeta\\a.md', 'ses-a', { casa: '/Users/x' });
  assert.strictEqual(r.terminal, null, 'dos barras invertidas: bash las lee como una');
  assert.match(r.renglonTerminal, /dos barras invertidas/);
});

test('T4b OwnerNext_AdhocEnJson_LaTerminalVaPorBanderas @story-8.319 @ac-3 — del pase adversarial', () => {
  const cmd = `node ${MARKER} adhoc set '{"reason":"arreglar el texto del cartel","maxFiles":2,"datos":"sin-cambio","allowedFiles":["src/a.js"]}'`;
  const s = require('../lib/signatures.js').SIGNATURES.find((x) => x.id === 'adhoc-lane');
  const t = sl.enLaTerminalDeLaFila({ comando: cmd, destino: 'ses-a', cwd: '/r/repo' }, s);
  assert.match(t, /adhoc set --reason "arreglar el texto del cartel" --max-files 2 --data sin-cambio --file src\/a\.js --repo "\/r\/repo" --terminal --for-session ses-a/);
  assert.doesNotMatch(t, /'\{/, 'sin JSON entre comillas simples');
});

test('T11b AdhocSet_LaVentanaLeeElRepo @story-8.319 @ac-8 — del pase adversarial', () => {
  // la carpeta de --repo tiene que existir: la que no es una carpeta no la abre el guion, y la ventana tampoco la ofrece
  const otro = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'otro-repo-')));
  const palabras = [MARKER, 'adhoc', 'set', '{}', '--terminal', '--for-session', 'ses-a', '--repo', otro];
  assert.strictEqual(ow.carpetaDelPedido({ palabras, cwd: '/aca', sesion: 'ses-a' }), otro);
  assert.strictEqual(ow.carpetaDelPedido({ palabras: [...palabras.slice(0, 8), path.join(otro, 'no-existe')], cwd: '/aca', sesion: 'ses-a' }), null);
  assert.strictEqual(ow.carpetaDelPedido({ palabras: palabras.slice(0, 7), cwd: '/aca', sesion: 'ses-a' }), path.resolve('/aca'));
});

// ── Un comando que se pega tal cual (AC 6-8, 10, 11) ────────────────────────────────────────────────────────────────

test('T9 SignFile_FormaDeLaTerminal_SePega @story-8.319 @ac-6', () => {
  const casa = '/Users/x y';
  const f = ow.formasDeFirmar('ALLOW_DOD_EVIDENCE_WRITE', '/repo/a b.md', 'ses-a', { casa });
  assert.strictEqual(f.terminal, `node "${casa}/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js" sign-file ALLOW_DOD_EVIDENCE_WRITE "/repo/a b.md" --terminal --for-session ses-a`);
  assert.doesNotMatch(f.terminal, /~|'/);
  const win = ow.formasDeFirmar('ALLOW_DOD_EVIDENCE_WRITE', 'C:\\repo\\a b.md', 'ses-a', { casa: 'C:\\Users\\x y' });
  assert.strictEqual(win.terminal, 'node "C:\\Users\\x y/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js" sign-file ALLOW_DOD_EVIDENCE_WRITE "C:\\repo\\a b.md" --terminal --for-session ses-a');
  for (const [archivo, home] of [['/repo/a$b.md', casa], ['/repo/a%b%.md', casa], ['/repo/a.md', 'C:\\Users\\x%y'], ['/repo/a.md', '/Users/$x']]) {
    const r = ow.formasDeFirmar('ALLOW_DOD_EVIDENCE_WRITE', archivo, 'ses-a', { casa: home });
    assert.strictEqual(r.terminal, null, `${archivo} / ${home}`);
    assert.match(r.renglonTerminal, /forma de la terminal no se puede/, `sin forma de la terminal: ${r.renglonTerminal}`);
  }
  // signatureCommand no cita una carpeta con %
  const { signatureCommand } = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'home-command.js'));
  assert.match(signatureCommand('x/marker.js', 'C:\\Users\\a%b'), /\$HOME/);
});

test('T10 SignFile_FormaDeLaVentana_EsCanonica @story-8.319 @ac-7', () => {
  for (const casa of ['/Users/x', 'C:\\Users\\x']) {
    const v = ow.comoSeFirma('ALLOW_DOD_EVIDENCE_WRITE', casa.startsWith('C:') ? 'C:\\repo\\a.md' : '/repo/a b.md', { casa });
    assert.match(v, /^node "/);
    const can = ow.canonica(v);
    assert.ok(can, `canonica la acepta: ${v}`);
    assert.strictEqual(can[1], 'sign-file');
    assert.deepStrictEqual([...ow.firmasDelComando(v)], ['escape:ALLOW_DOD_EVIDENCE_WRITE']);
  }
});

function repoDeJuguete(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'windows-adhoc-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const repo = path.join(raiz, 'repo');
  const otro = path.join(raiz, 'otro');
  for (const d of [path.join(casa, '.claude'), path.join(repo, 'src'), otro]) fs.mkdirSync(d, { recursive: true });
  for (const r of [repo, otro]) spawnSync('git', ['init', '-q', '-b', 'main', r]);
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), '1\n');
  const env = (extra = {}) => {
    const e = { ...process.env };
    for (const k of Object.keys(e)) if (/^TYCON_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete e[k];
    return { ...e, HOME: casa, USERPROFILE: casa, TYCON_HOME: '', ...extra };
  };
  const marker = (args, { cwd = repo, extra } = {}) => spawnSync(process.execPath, [MARKER, ...args], { cwd, env: env(extra), encoding: 'utf8', input: '' });
  return { raiz, casa, repo, otro, marker };
}

test('T11 AdhocSet_Windows_SinCdNiAnd @story-8.319 @ac-8', (t) => {
  const J = repoDeJuguete(t);
  // la forma impresa sin aprobación: sin cd ni &&, con --repo (el guion la arma igual en todas las plataformas)
  const r = J.marker(['adhoc', 'set', JSON.stringify({ reason: 'arreglar el texto del cartel', maxFiles: 1, datos: 'sin-cambio', allowedFiles: ['src/a.js'] })], { extra: { CLAUDE_CODE_SESSION_ID: 'ses-w' } });
  assert.notStrictEqual(r.status, 0, r.stdout);
  const linea = r.stderr.split('\n').find((l) => /adhoc set .*--terminal --for-session ses-w/.test(l));
  assert.ok(linea, r.stderr);
  assert.doesNotMatch(linea, /cd \/d|&&|^\s*cd /);
  assert.ok(linea.includes(`--repo "${J.repo}"`), linea);
  assert.match(linea, /node "[^"]*\/\.claude\/agent-skills\/skills\/tycon-pipeline\/scripts\/marker\.js" adhoc set/);
  // desde otra carpeta y desde otro repo, con --repo: declara el carril con la lista del repo pedido
  const pedido = ['adhoc', 'set', '--reason', 'arreglar el texto del cartel', '--data', 'sin-cambio', '--file', 'src/a.js', '--repo', J.repo, '--terminal', '--for-session', 'ses-w'];
  for (const cwd of [J.raiz, J.otro]) {
    const d = J.marker(pedido, { cwd, extra: { TYCON_TERMINAL_TEST: '1' } });
    // sin una terminal de verdad la firma no se da: lo que importa es que la lista se leyó en el repo pedido
    assert.doesNotMatch(d.stderr, /no cae en ningún repo|no es una carpeta/, `${cwd}: ${d.stderr}`);
  }
  // sin --repo, con --for-session de una sesión sin carpeta conocida: frena y pide --repo; nunca ancla la lista en la
  // carpeta de la terminal
  const sin = J.marker(pedido.filter((w, i, a) => w !== '--repo' && a[i - 1] !== '--repo'), { cwd: J.raiz });
  assert.strictEqual(sin.status, 2, sin.stderr);
  assert.match(sin.stderr, /no sé la carpeta de la sesión ses-w: .*--repo <carpeta>/);
  assert.doesNotMatch(sin.stderr, /la lista \(/);
  // --repo que no es una carpeta
  const malo = J.marker([...pedido.slice(0, 8), '--repo', path.join(J.raiz, 'no-existe'), '--terminal', '--for-session', 'ses-w'], { cwd: J.raiz });
  assert.match(malo.stderr, /no es una carpeta/);
});

test('T12 AdhocSet_AvisaLasPruebasPorErrores @story-8.319 @ac-10 @ac-11', (t) => {
  // el aviso sale por la salida de errores y la salida normal sigue siendo el JSON: se mira en la fuente, porque declarar de
  // verdad necesita la firma de una persona
  const fuente = require(path.join(path.dirname(MARKER), 'tests', 'lib', 'marker-source.js'))(path.dirname(MARKER));
  const j = fuente.indexOf('console.error(`Si este camino corto cambia código, guardar pide una corrida en verde: ');
  assert.ok(j > 0, 'el aviso está');
  const antes = fuente.slice(Math.max(0, j - 300), j);
  assert.match(antes, /process\.stdout\.write\(JSON\.stringify\(obj, null, 2\) \+ '\\n'\);\s*\n\s*\/\/[^\n]*\n\s*$/, 'va justo después del JSON, por la salida de errores');
  const linea = fuente.slice(j, fuente.indexOf('\n', j));
  assert.ok(linea.includes("markerEstable(os.homedir())} adhoc test -- <el comando de las pruebas>. Si cambiás código después, se vence.`);"), linea);
  void t;
});

// ── El «aprobado» encolado (el defecto que sumó la coordinadora) ────────────────────────────────────────────────────

test('T19 Aprobado_Encolado_VaPorLaPersona @story-8.319', () => {
  // lo que la persona escribe mientras el agente trabaja (también desde el celular) llega `cli · queued`, con origen humano
  assert.ok(oa.TIPEADO.cli.includes('queued'));
  assert.ok(oa.TIPEADO.cli.includes('typed'));
  assert.ok(!oa.TIPEADO.cli.includes('system'), 'lo de otra sesión llega como system y origen peer: no');
});

// ── Las guías (AC 16) y la no-regresión (AC 15) ─────────────────────────────────────────────────────────────────────

test('T16 Guias_DicenLaViaDeWindows @story-8.319 @ac-16', () => {
  for (const g of ['owner-signatures.md', 'safety-guard.md']) {
    const t = fs.readFileSync(path.join(RAIZ, 'guides', g), 'utf8');
    assert.match(t, /consola Bash de Git/, g);
    assert.match(t, /consola PowerShell/, g);
    assert.match(t, /--terminal --for-session/, g);
  }
});

test('T16b Guias_ElEscapeQueComprobaSuGuion_ConElClickEnSuFormaExacta', () => {
  // 🔴 Falla con: que el paso 6 o el SKILL digan sólo «lo decide la persona» (el agente pregunta, la persona aprueba y en
  //    Windows la mandan a la terminal), o que las guías digan que en Windows todo escape va sólo por la terminal.
  const leer = (...r) => fs.readFileSync(path.join(RAIZ, ...r), 'utf8').replace(/\s+/g, ' ');
  const paso6 = leer('skills', 'tycon-pipeline', 'steps', 'step-06-run-tests.md');
  const skill = leer('skills', 'tycon-pipeline', 'SKILL.md');
  assert.match(paso6, /--force-manual/);
  assert.match(paso6, /click o el «aprobado»/);
  assert.match(paso6, /también en Windows/);
  assert.match(paso6, /solo y en su forma exacta/);
  // el SKILL no tiene lugar para la regla entera (está en el paso de las pruebas): dice quién la firma
  assert.match(skill, /`--force-manual` lo firma la persona\./);
  for (const g of ['owner-signatures.md', 'safety-guard.md']) {
    const t = leer('guides', g);
    assert.doesNotMatch(t, /En Windows, además, un escape se firma siempre ahí/, g);
    assert.match(t, /escape que ningún guion comprueba/, g);
    assert.match(t, /set-check --force-manual/, g);
  }
});

test('T17 Decidir_NoCambia @story-8.319 @ac-15', () => {
  // los veredictos de decidir sobre Windows los fija owner-window.test.js; acá, que los motivos de siempre siguen
  assert.strictEqual(ow.noPasaEnWindows({ escapes: ['escape:x'] }), 'en Windows un escape no se aprueba en la pestaña');
  assert.strictEqual(ow.noPasaEnWindows({ escapes: ['escape:TYCON_TEST_GATE'] }), 'en Windows un escape no se aprueba en la pestaña');
  assert.strictEqual(ow.noPasaEnWindows({ escapes: ['escape:cerrar-la-ejecucion'] }), 'en Windows un escape no se aprueba en la pestaña');
  // un escape que comprueba su guion pasa como las firmas de guion; con otro que no, no
  assert.strictEqual(ow.noPasaEnWindows({ escapes: ['escape:force-manual'] }), null);
  assert.strictEqual(ow.noPasaEnWindows({ escapes: ['escape:force-manual', 'escape:TYCON_TEST_GATE'] }), 'en Windows un escape no se aprueba en la pestaña');
  assert.strictEqual(ow.noPasaEnWindows({ palabras: [RBC, 'approve'] }), 'en Windows un guion de consola no se puede comprobar en la pestaña');
  assert.strictEqual(ow.noPasaEnWindows({ palabras: [MARKER, 'mark-tested'] }), null);
  // los veredictos de decidir los corre su suite (owner-window.test.js, en la lista de suites): acá, el de Windows
  // PowerShell, con el motivo de siempre
  const r = ow.decidir({ plataforma: 'win32', evento: evento(`node ${MARKER} mark-tested --acs 3`, { tool_name: 'PowerShell' }), casa: fs.mkdtempSync(path.join(os.tmpdir(), 'ow-casa-')), ahora: AHORA, gitBash: CON_GIT });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /la línea de la consola PowerShell no dice qué comando corre/);
});

test('T1c Freno_SignFile_ClickComoEnMac_TerminalDeEmergencia @story-8.319 @ac-1 @ac-2', () => {
  // La firma por archivo en Windows va por click, como en Mac, y la terminal queda de emergencia. El freno la ve así: el
  // escape lo lee el guion del comando (`firmas`), no le llega como escape (`escapes` vacío).
  // 🔴 mutación: tratarla como un escape (sólo la terminal) → la consola Bash deja de ofrecer el click y PowerShell deja
  //    de mandar a la consola Bash.
  const firmas = ['escape:ALLOW_DOD_EVIDENCE_WRITE'];
  // desde la consola Bash de Git: el camino de siempre, con la ventana o el click (ofrecerEnWindows no agrega nada)
  assert.strictEqual(ofrece(ESCAPE, { firmas }), '', 'consola Bash: el texto de siempre, con el cuadro');
  // desde PowerShell con Git Bash: a la consola Bash, que firma en la pestaña; la terminal, de emergencia
  const ps = ofrece(ESCAPE, { evento: { tool_name: 'PowerShell' }, firmas });
  assert.match(ps, /consola Bash de Git/, ps);
  assert.match(ps, /--terminal/, ps);
  assert.doesNotMatch(ps, /un escape no se aprueba en la pestaña/, ps);
  // sin Git Bash no hay pestaña que compare el comando: queda sólo la terminal
  assert.match(ofrece(ESCAPE, { evento: { tool_name: 'PowerShell' }, firmas, gitBash: SIN_GIT }), /instale Git para Windows.*como último recurso, va en la terminal/);
  // y decidir desde PowerShell manda a la consola Bash, no sólo a la terminal
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-casa-'));
  try {
    const r = ow.decidir({ plataforma: 'win32', evento: evento(ESCAPE, { tool_name: 'PowerShell' }), casa, ahora: AHORA, gitBash: CON_GIT });
    assert.strictEqual(r.decision, 'deny');
    assert.match(r.texto, /por la consola Bash de la herramienta: ahí sale el cuadro y el click se comprueba\. Sólo si eso no se puede, como último recurso, la firma la da la persona en su terminal/, r.texto);
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});

// T-577: el cierre de una ejecución escrito con rutas de Windows (entre comillas, con barras o al estilo de Git Bash) se
// reconoce a la vista, igual que en Mac. En Windows el escape sigue sólo por la terminal de la persona: no se muestra un
// cuadro en la pestaña de la sesión, que es lo que pasaba en Mac
test('T20 CerrarLaEjecucion_RutasDeWindows — @T-577', (t) => {
  const W = 'C:\\Users\\x\\.tycon\\harness\\skills\\tycon-pipeline\\scripts\\marker.js';
  for (const cmd of [`node '${W}' clear`, 'node "C:/Users/x/.tycon/harness/skills/tycon-pipeline/scripts/marker.js" update-story-status specs/story-1.md done', 'node /c/Users/x/.tycon/harness/skills/tycon-pipeline/scripts/marker.js clear-session ses-a']) {
    assert.strictEqual(ow.cierreALaVista(cmd), true, cmd);
  }
  // sin comillas, Git Bash se come las barras invertidas: no es la ruta que se ve, y no se reconoce
  assert.strictEqual(ow.cierreALaVista(`node ${W} clear`), false);
  const toy = casaNueva(t);
  designar(toy.casa);
  sesion(toy.casa, 'ses-coord');
  sesion(toy.casa, 'ses-a');
  for (const tool of ['Bash', 'PowerShell']) {
    const r = ow.decidir({ plataforma: 'win32', evento: evento(`node '${W}' clear`, { tool_name: tool }), escapes: ['escape:cerrar-la-ejecucion'], casa: toy.casa, ahora: AHORA, gitBash: CON_GIT, lista: { arnes: toy.arnes, env: toy.env } });
    assert.strictEqual(r.decision, 'deny', `${tool}: ${r.texto}`);
    assert.match(r.texto, tool === 'Bash' ? /en Windows un escape no se aprueba en la pestaña/ : /consola PowerShell.*terminal/, `${tool}: ${r.texto}`);
    assert.doesNotMatch(r.texto, /mostrale AskUserQuestion/, `${tool}: sin cuadro en la pestaña`);
  }
});

// En Windows, la negativa con el cuadro nunca da la terminal (decisión 285): una vez ofrecida, la persona la sigue usando
// aunque el click ande. Si el mismo cuadro se pide otra vez (un click que el gancho no anotó, que no valió o que no se
// pudo leer), se da otra vez, contando el intento. Al cuarto, la ejecución espera: ni terminal ni coordinadora, y la
// causa va una sola vez con un código de la lista cerrada del registro (guard-record.js CAUSAS_SIN_CLICK).
// 🔴 mutación: volver a sumar la terminal al segundo cuadro → «--terminal» en la negativa.
// 🔴 mutación: dar el motivo en cada negativa de espera → la falla se anota más de una vez.
test('T21 Negativa_ConCuadroEnWindows_OtraVezElCuadro_YAlCuartoEspera', (t) => {
  const startedAt = 'Thu Nov 19 12:00:00 2026';
  const tree = [{ pid: 1, ppid: 0, inicio: startedAt, comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: startedAt, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
    { pid: 200, ppid: 100, inicio: startedAt, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: startedAt, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const newHome = () => {
    const toy = casaNueva(t);
    fs.writeFileSync(path.join(estado(toy.casa), 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
    return toy;
  };
  const approvals = (found) => ({ buscar: () => found, consumir: () => ({ ok: true }), devolver: () => {}, coordinadoraConfirmada: () => null });
  const ask = (toy, found, at = AHORA, cmd = PLAN) => ow.decidir({
    plataforma: 'win32', evento: evento(cmd, { permission_mode: 'default', cwd: toy.casa }), escapes: [], arbol: tree, pid: 201, casa: toy.casa, ahora: at,
    gitBash: CON_GIT, aprobaciones: approvals(found), delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }),
    huellaDeLaMaquina: () => ({ huella: 'maquina-de-prueba' }), clasificar: () => null, comprobar: () => null, aprobador: () => ({ label: 'Lo aprueba el dueño' }),
    lista: { arnes: toy.arnes, env: {} }, env: {}, lanzarAviso: () => {}, topes: { delegado: 5, maximo: 8 },
  });
  const NO_CLICK = { ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo sin usar' };
  const cuadro = (r, intento) => {
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.match(r.texto, /mostrale AskUserQuestion/, r.texto);
    assert.doesNotMatch(r.texto, /terminal/, r.texto);
    assert.strictEqual(r.motivo, undefined, 'mientras hay cuadro, la falla no se anota');
    if (intento) assert.match(r.texto, new RegExp(`El click anterior no se pudo comprobar.*intento ${intento} de 3`), r.texto);
  };
  const home = newHome();
  const first = ask(home, NO_CLICK);
  cuadro(first);
  assert.match(first.texto, /en Windows la ventana de permiso no firma/, first.texto);
  // la negativa dice que es la forma de entregar el cuadro, no un error
  assert.ok(first.texto.startsWith('No es un error: así llega el cuadro de esta firma. Sin la aprobación de la persona, repetir el comando se niega igual. Por qué: en Windows la ventana de permiso no firma'), first.texto);
  // el mismo cuadro otra vez, y otra: el click no se reconoció, y se pide de nuevo diciendo el intento
  cuadro(ask(home, NO_CLICK, AHORA + 60000), 2);
  cuadro(ask(home, NO_CLICK, AHORA + 120000), 3);
  // al cuarto, la ejecución espera: sin cuadro, sin terminal y sin la coordinadora; la causa, una sola vez
  const espera = ask(home, NO_CLICK, AHORA + 180000);
  assert.strictEqual(espera.decision, 'deny', espera.texto);
  assert.doesNotMatch(espera.texto, /mostrale AskUserQuestion|--terminal|--for-session/, espera.texto);
  assert.match(espera.texto, /queda esperando la firma: no se firma por la terminal ni la da la coordinadora/);
  assert.match(espera.texto, /otra historia u otra ejecución/);
  assert.strictEqual(espera.motivo, 'click-sin-anotar');
  const otraVez = ask(home, NO_CLICK, AHORA + 240000);
  assert.match(otraVez.texto, /queda esperando la firma/);
  assert.match(otraVez.texto, /ya está anotada/);
  assert.strictEqual(otraVez.motivo, undefined, 'la falla se anota una sola vez');
  // la espera dice a qué hora se puede pedir otra vez (media hora después del primer pedido), y que se pide una sola vez
  const MEDIA_HORA = 30 * 60000;
  const reloj = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  assert.ok(espera.texto.includes(`El cuadro se puede pedir otra vez desde las ${reloj(AHORA + MEDIA_HORA)}: pedí el mismo comando una sola vez`), espera.texto);
  assert.doesNotMatch(espera.texto, /12 horas/, espera.texto);
  // un minuto antes de esa hora sigue esperando
  assert.match(ask(home, NO_CLICK, AHORA + MEDIA_HORA - 60000).texto, /queda esperando/);
  // pasada la media hora, el mismo cuadro cuenta como pedido por primera vez
  // 🔴 mutación: volver la marca a 12 horas → a la media hora sigue esperando
  cuadro(ask(home, NO_CLICK, AHORA + MEDIA_HORA));
  cuadro(ask(home, NO_CLICK, AHORA + MEDIA_HORA + 1000), 2);
  cuadro(ask(home, NO_CLICK, AHORA + MEDIA_HORA + 2000), 3);
  // la falla de la segunda media hora ya está en el registro: no se anota otra vez
  // 🔴 mutación: no recordar la falla al vencer la marca → se anota cada media hora
  const segunda = ask(home, NO_CLICK, AHORA + MEDIA_HORA + 3000);
  assert.match(segunda.texto, /queda esperando la firma/);
  assert.match(segunda.texto, /ya está anotada/);
  assert.strictEqual(segunda.motivo, undefined, 'la falla se anota una sola vez, aunque pasen varias medias horas');
  assert.ok(segunda.texto.includes(`desde las ${reloj(AHORA + 2 * MEDIA_HORA)}`), segunda.texto);
  // con segundos, la hora del aviso es el minuto siguiente: un pedido a esa hora en punto ya da el cuadro
  // 🔴 mutación: cortar los segundos → el aviso dice un minuto antes y ese pedido suma otro intento
  const conSegundos = newHome();
  const t0 = AHORA + 45000;
  for (const [i, n] of [[0, undefined], [1000, 2], [2000, 3]]) cuadro(ask(conSegundos, NO_CLICK, t0 + i), n);
  const avisoConSegundos = ask(conSegundos, NO_CLICK, t0 + 3000);
  const enPunto = Math.ceil((t0 + MEDIA_HORA) / 60000) * 60000;
  assert.ok(avisoConSegundos.texto.includes(`desde las ${reloj(enPunto)}`), avisoConSegundos.texto);
  assert.notStrictEqual(reloj(enPunto), reloj(t0 + MEDIA_HORA), 'la prueba tiene segundos');
  cuadro(ask(conSegundos, NO_CLICK, enPunto));
  // pasadas 12 horas desde que se anotó, la falla se anota otra vez
  const despues = AHORA + 13 * 3600000;
  for (const [i, n] of [[0, undefined], [1000, 2], [2000, 3]]) cuadro(ask(home, NO_CLICK, despues + i), n);
  assert.strictEqual(ask(home, NO_CLICK, despues + 3000).motivo, 'click-sin-anotar');
  // otro plan en el medio no borra el primero: A, B y otra vez A es el segundo intento de A
  const other = newHome();
  const otherPlan = `node ${MARKER} complete-step approve-plan --approved "seguí con el otro"`;
  cuadro(ask(other, NO_CLICK));
  const b = ask(other, NO_CLICK, AHORA + 1000, otherPlan);
  cuadro(b);
  assert.doesNotMatch(b.texto, /El click anterior/, 'B es otro cuadro: la primera vez');
  cuadro(ask(other, NO_CLICK, AHORA + 2000), 2);
  // un click que valió borra la cuenta: el mismo comando firmado bien varias veces nunca llega a la espera
  // 🔴 mutación: no olvidar el cuadro al aprobar → la cuarta firma buena del mismo comando espera con una falla falsa
  const buenas = newHome();
  const CLICK = { ok: true, aprobacion: { id: 'a1', sesion: 'ses-a', tipo: 'click' }, via: 'click' };
  for (let vez = 0; vez < 4; vez++) {
    const en = AHORA + vez * 600000;
    const pedido = ask(buenas, NO_CLICK, en);
    cuadro(pedido);
    assert.doesNotMatch(pedido.texto, /El click anterior/, `vez ${vez + 1}: es un pedido nuevo`);
    const ok = ask(buenas, CLICK, en + 1000);
    assert.strictEqual(ok.decision, 'allow', `vez ${vez + 1}: ${ok.texto}`);
  }
  // la marca que no se puede escribir: el cuadro como la primera vez, nunca la terminal
  const blocked = newHome();
  fs.mkdirSync(path.join(estado(blocked.casa), 'owner-window'), { recursive: true });
  fs.writeFileSync(path.join(estado(blocked.casa), 'owner-window', 'cuadros-dados'), 'no es una carpeta');
  for (const at of [AHORA, AHORA + 1000, AHORA + 2000, AHORA + 3000]) cuadro(ask(blocked, NO_CLICK, at));
  // una sesión con otra forma no arma la ruta de la marca (no sale de su carpeta): la primera vez, sin escribir
  const odd = newHome();
  const rules = require('../lib/owner-window-rules.js');
  const PRIMERA = { antes: 0, recienAnotada: false };
  assert.deepStrictEqual(rules.cuadroYaDado(odd.casa, { firma: 'plan-approval', sesion: 'a/../../x', sello: 's', ahora: AHORA }), PRIMERA);
  assert.strictEqual(fs.existsSync(path.join(estado(odd.casa), 'owner-window')), false, 'no escribió nada');
  // una marca dañada, ilegible o con la hora en el futuro cuenta como la primera vez, y queda anotada limpia
  const marcaDe = (toy) => path.join(estado(toy.casa), 'owner-window', 'cuadros-dados', 'plan-approval--ses-a.json');
  const dado = (toy) => rules.cuadroYaDado(toy.casa, { firma: 'plan-approval', sesion: 'ses-a', sello: 's', ahora: AHORA });
  for (const [que, contenido] of [['cortada', '{"s":"2026'], ['un arreglo', '[]'], ['nula', 'null'], ['en el futuro', JSON.stringify({ s: new Date(AHORA + 60000).toISOString() })], ['sin hora', '{"s":"ayer"}'], ['veces raras', JSON.stringify({ s: { desde: 'ayer', veces: 9 } })]]) {
    const toy = newHome();
    fs.mkdirSync(path.dirname(marcaDe(toy)), { recursive: true });
    fs.writeFileSync(marcaDe(toy), contenido);
    assert.deepStrictEqual(dado(toy), PRIMERA, que);
    assert.strictEqual(JSON.parse(fs.readFileSync(marcaDe(toy), 'utf8')).s, new Date(AHORA).toISOString(), `${que}: queda anotada limpia`);
  }
  // la marca de antes (sólo la hora) vale como una vez
  const vieja = newHome();
  fs.mkdirSync(path.dirname(marcaDe(vieja)), { recursive: true });
  fs.writeFileSync(marcaDe(vieja), JSON.stringify({ s: new Date(AHORA - 60000).toISOString() }));
  assert.deepStrictEqual(dado(vieja), { antes: 1, recienAnotada: false, hasta: AHORA - 60000 + 30 * 60000 });
  // la falla arrastrada que ya pasó sus 12 horas no tapa la de ahora: el cuarto pedido la anota
  // 🔴 mutación: mirar la falla sin su edad → «ya está anotada» y la falla de ahora no llega al registro
  const arrastrada = newHome();
  fs.mkdirSync(path.dirname(marcaDe(arrastrada)), { recursive: true });
  fs.writeFileSync(marcaDe(arrastrada), JSON.stringify({ s: { desde: new Date(AHORA - 20 * 60000).toISOString(), veces: 3, falla: new Date(AHORA - 12 * 3600000 - 60000).toISOString() } }));
  assert.strictEqual(dado(arrastrada).recienAnotada, true, 'la falla vencida no cuenta como anotada');
  assert.strictEqual(JSON.parse(fs.readFileSync(marcaDe(arrastrada), 'utf8')).s.falla, new Date(AHORA).toISOString(), 'queda la de ahora');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(marcaDe(vieja), 'utf8')).s, { desde: new Date(AHORA - 60000).toISOString(), veces: 2 });
  const unreadable = newHome();
  fs.mkdirSync(marcaDe(unreadable), { recursive: true });
  assert.deepStrictEqual(dado(unreadable), PRIMERA, 'la marca que no se puede leer');
  assert.deepStrictEqual(rules.cuadroYaDado(newHome().casa, { firma: 'plan-approval', sesion: 'ses-a', sello: 's', ahora: undefined }), PRIMERA, 'sin la hora');
  // un click de esta firma que no se pudo leer: el cuadro otra vez ya la primera vez, y al cuarto la causa es ésa
  const leida = newHome();
  const UNREAD = { ok: false, motivo: 'la aprobación no vale: no pude leer la transcripción (EIO)', noLeida: true };
  const unread = ask(leida, UNREAD);
  cuadro(unread, 2);
  for (const at of [AHORA + 1000, AHORA + 2000]) cuadro(ask(leida, UNREAD, at));
  assert.strictEqual(ask(leida, UNREAD, AHORA + 3000).motivo, 'click-sin-leer');
  // un click que se leyó y no valió
  const otro = newHome();
  const NO_VALE = { ok: false, motivo: 'la aprobación no vale: el código no es el de este cuadro' };
  for (const at of [AHORA, AHORA + 1000, AHORA + 2000]) cuadro(ask(otro, NO_VALE, at));
  assert.strictEqual(ask(otro, NO_VALE, AHORA + 3000).motivo, 'click-que-no-vale');
});

// ── El cuadro antes del comando (owner-decisions.js show, fila 68) ───────────────────────────────────────────────────

// Lo que hay en la casa: cada archivo con su contenido. `show` no puede cambiar nada.
function fotoDeLaCasa(dir) {
  const foto = {};
  const recorrer = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, n.name);
      if (n.isDirectory()) { foto[`${path.relative(dir, f)}/`] = ''; recorrer(f); } else foto[path.relative(dir, f)] = fs.readFileSync(f, 'utf8');
    }
  };
  recorrer(dir);
  return foto;
}

// En Windows, `cuadroSinEfectos` da el mismo cuadro que la negativa del freno, sin escribir nada; con el click a ese
// cuadro, el comando de siempre pasa por el freno entero. Donde el freno haría otra cosa (otra plataforma, la lista con la
// coordinadora viva, la firma de trámite, una aprobación ya dada, una sesión de fondo), no hay cuadro y nada se escribe.
// 🔴 mutación: sacar `sinEscribir` de `escribirRegistro` → la firma de trámite deja un registro sin comando.
// 🔴 mutación: dar el cuadro sin mirar `visto` → una sesión de fondo recibe el cuadro de esta pestaña.
test('T22 Show_CuadroAntesDelComando_ElDelFreno_SinEscribir', (t) => {
  const startedAt = 'Thu Nov 19 12:00:00 2026';
  const tree = [{ pid: 1, ppid: 0, inicio: startedAt, comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: startedAt, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
    { pid: 200, ppid: 100, inicio: startedAt, comando: '/bin/bash -c node owner-decisions.js show' },
    { pid: 201, ppid: 200, inicio: startedAt, comando: 'node /h/scripts/lib/owner-decisions.js show' }];
  const newHome = () => {
    const toy = casaNueva(t);
    fs.writeFileSync(path.join(estado(toy.casa), 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
    return toy;
  };
  const NO_CLICK = { ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo sin usar' };
  const gastadas = [];
  const approvals = (buscar) => ({ buscar, consumir: (casa, a) => { gastadas.push(a.id); return { ok: true }; }, devolver: () => {}, coordinadoraConfirmada: () => null });
  const inyectado = (toy, buscar = () => NO_CLICK, o = {}) => ({ arbol: tree, pid: 201, gitBash: CON_GIT, aprobaciones: approvals(buscar),
    delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }), huellaDeLaMaquina: () => ({ huella: 'maquina-de-prueba' }),
    clasificar: () => null, comprobar: () => null, aprobador: () => ({ label: 'Lo aprueba el dueño' }), lista: { arnes: toy.arnes, env: {} }, env: {}, lanzarAviso: () => {},
    topes: { delegado: 5, maximo: 8 }, ...o });
  const ev = (toy) => evento(PLAN, { permission_mode: 'default', cwd: toy.casa });
  const show = (toy, buscar, o = {}, plataforma = 'win32') => ow.cuadroSinEfectos({ pedido: { evento: ev(toy), casa: toy.casa, plataforma, ahora: AHORA }, inyectado: inyectado(toy, buscar, o) });
  const freno = (toy, buscar, o = {}) => ow.decidir({ pedido: { evento: ev(toy), escapes: [], casa: toy.casa, plataforma: 'win32', ahora: AHORA }, inyectado: inyectado(toy, buscar, o) });
  const sinTocar = (toy, f) => { const antes = fotoDeLaCasa(toy.raiz); const r = f(); assert.deepStrictEqual(fotoDeLaCasa(toy.raiz), antes, 'no escribió nada'); return r; };

  // el cuadro de la negativa, sin escribirla: el freno, después, da el mismo y recién ahí anota lo suyo
  const home = newHome();
  const antes = sinTocar(home, () => show(home));
  assert.strictEqual(antes.ok, true, antes.motivo);
  assert.strictEqual(antes.firma, 'plan-approval');
  const negativa = freno(home);
  assert.strictEqual(negativa.decision, 'deny', negativa.texto);
  assert.deepStrictEqual(antes.cuadro, negativa.cuadro, 'el mismo cuadro que da el freno');
  assert.match(antes.cuadro.pregunta, /firma plan-approval · sesión ses-a · código /);
  // con el freno ya corrido (su marca del cuadro dado), el cuadro sigue igual, y nada se escribe
  assert.deepStrictEqual(sinTocar(home, () => show(home)).cuadro, negativa.cuadro);

  // el evento que arma `owner-decisions.js show` (su comando, con la cita entre comillas simples) llega al freno real y da
  // el cuadro que el freno da a ese mismo comando
  const od = require('../lib/owner-decisions.js');
  const porShow = newHome();
  const deShow = sinTocar(porShow, () => od.cuadroAntes({ tipo: 'plan-approval', args: ['complete-step', 'approve-plan', '--approved', 'dale, con la maqueta'],
    casa: porShow.casa, cwd: porShow.casa, sesion: 'ses-a', plataforma: 'win32', inyectado: inyectado(porShow) }));
  assert.strictEqual(deShow.ok, true, deShow.motivo);
  assert.match(deShow.comando, /marker\.js complete-step approve-plan --approved 'dale, con la maqueta'$/);
  const alMismo = ow.decidir({ pedido: { evento: evento(deShow.comando, { permission_mode: 'default', cwd: porShow.casa }), escapes: [], casa: porShow.casa, plataforma: 'win32', ahora: AHORA }, inyectado: inyectado(porShow) });
  assert.strictEqual(alMismo.decision, 'deny', alMismo.texto);
  assert.deepStrictEqual(deShow.cuadro, alMismo.cuadro, 'el cuadro de show es el del freno al comando que show dice');

  // `show -- <comando>`, sin el tipo: el mismo cuadro, el mismo comando, y nada escrito ni permitido. Después, el comando
  // sin el click se niega igual, con ese cuadro: show no corrió nada ni dejó un permiso
  // 🔴 mutación: elegir siempre marker.js → la vuelta extra o los revisores sin ver arman otro comando que el de su firma
  const porComando = newHome();
  const deComando = sinTocar(porComando, () => od.cuadroAntesDelComando({ palabras: ['complete-step', 'approve-plan', '--approved', 'dale, con la maqueta'],
    casa: porComando.casa, cwd: porComando.casa, sesion: 'ses-a', plataforma: 'win32', inyectado: inyectado(porComando) }));
  assert.strictEqual(deComando.ok, true, deComando.motivo);
  assert.strictEqual(deComando.comando, deShow.comando, 'el mismo comando que con el tipo');
  assert.deepStrictEqual(deComando.cuadro, deShow.cuadro, 'el mismo cuadro que con el tipo');
  const sinClick = ow.decidir({ pedido: { evento: evento(deComando.comando, { permission_mode: 'default', cwd: porComando.casa }), escapes: [], casa: porComando.casa, plataforma: 'win32', ahora: AHORA }, inyectado: inyectado(porComando) });
  assert.strictEqual(sinClick.decision, 'deny', 'sin el click, el comando se niega igual');
  assert.deepStrictEqual(sinClick.cuadro, deComando.cuadro);
  // el guion sale de la primera palabra: pipeline.js para las suyas, marker.js para lo demás
  const guionDe = (palabras) => od.cuadroAntesDelComando({ palabras, casa: porComando.casa, cwd: porComando.casa, sesion: 'bad id', plataforma: 'win32' }).comando;
  assert.match(guionDe(['smart-reloop', '--extra-round']), /\/pipeline\.js smart-reloop --extra-round$/);
  assert.match(guionDe(['check-count', '--trust-ran']), /\/pipeline\.js check-count --trust-ran$/);
  assert.match(guionDe(['adhoc', 'allow-data-change', '--why', 'y']), /\/marker\.js adhoc allow-data-change --why y$/);
  assert.match(guionDe(['approve-save']), /\/marker\.js approve-save$/);
  // un comando que no es una firma: lo dice, no hay cuadro, sale 0, y no propone otro comando que el de la sesión
  const noFirma = sinTocar(porComando, () => od.cuadroAntesDelComando({ palabras: ['ls', '-la'], casa: porComando.casa, cwd: porComando.casa, sesion: 'ses-a', plataforma: 'win32', inyectado: inyectado(porComando) }));
  assert.deepStrictEqual([noFirma.ok, noFirma.falla, noFirma.cuadro], [false, undefined, undefined]);
  const textoLs = od.textoDeShow(noFirma);
  assert.strictEqual(textoLs.codigo, 0);
  assert.match(textoLs.salida, /^No hace falta pedir el cuadro antes: el freno no lo negaría con el cuadro en esta pestaña\. Corré tu comando como siempre, solo/);
  assert.doesNotMatch(textoLs.salida, /AskUserQuestion|marker\.js/);
  // sin comando después de «--», una falla con el ejemplo
  const vacio = od.cuadroAntesDelComando({ palabras: [], casa: porComando.casa, sesion: 'ses-a', plataforma: 'win32' });
  assert.deepStrictEqual([vacio.ok, vacio.falla, od.textoDeShow(vacio).codigo], [false, true, 2]);

  // el click a ese cuadro: el comando de siempre pasa por el freno entero, y la aprobación se gasta ahí
  const clickAl = (pregunta) => ({ cuadro }) => (cuadro.pregunta === pregunta ? { ok: true, via: 'click', aprobacion: { id: 'c'.repeat(64), sesion: 'ses-a', ts: new Date(AHORA).toISOString() } } : NO_CLICK);
  const conClick = newHome();
  const cuadro = show(conClick).cuadro;
  const paso = freno(conClick, clickAl(cuadro.pregunta));
  assert.strictEqual(paso.decision, 'allow', paso.texto);
  assert.strictEqual(paso.via, 'click');
  assert.deepStrictEqual(gastadas, ['c'.repeat(64)]);
  // con el click ya dado, `show` no lo gasta ni escribe: el comando se corre como siempre
  gastadas.length = 0;
  const dado = sinTocar(conClick, () => show(conClick, clickAl(cuadro.pregunta)));
  assert.strictEqual(dado.ok, false);
  assert.match(dado.motivo, /el freno escribiría antes del cuadro \(gastar la aprobación de la persona\)/);
  assert.deepStrictEqual(gastadas, [], 'show no gasta el click');

  // fuera de Windows no hay cuadro antes: la ventana o el freno, como siempre
  const mac = newHome();
  for (const plataforma of ['darwin', 'linux']) assert.match(sinTocar(mac, () => show(mac, undefined, {}, plataforma)).motivo, /fuera de Windows/);
  // la firma de trámite escribe su registro: sin efectos se corta antes, y no hay cuadro
  const tramite = newHome();
  const t1 = sinTocar(tramite, () => show(tramite, undefined, { tramite: () => ({ ok: true }), quienFirma: () => ({ quien: 'tramite', tramite: { ok: true } }) }));
  assert.strictEqual(t1.ok, false);
  assert.match(t1.motivo, /el freno escribiría antes del cuadro \(el registro de la ventana\)/);
  // una sesión de fondo: el freno le manda el cuadro a la coordinadora, no a esta pestaña
  const fondo = newHome();
  const rules = require('../lib/owner-window-rules.js');
  const f1 = sinTocar(fondo, () => show(fondo, undefined, { reglas: { sesionDeFondo: () => rules.sigo({ deFondo: true }) } }));
  assert.deepStrictEqual([f1.ok, f1.motivo], [false, 'el freno no lo negaría con el cuadro en esta pestaña']);
  // la lista prendida con la coordinadora viva: el pedido va a su lista, y `show` no da el cuadro
  const conCoordinadora = newHome();
  designar(conCoordinadora.casa);
  sesion(conCoordinadora.casa, 'ses-coord');
  // leer la lista pasa el registro viejo de la designación a su formato nuevo, con cualquier lector (también el freno): se
  // lee una vez antes de la foto, y `show` no escribe nada más
  sl.coordinadoraViva(conCoordinadora.casa, undefined, { arnes: COPIA, env: {} });
  const c1 = sinTocar(conCoordinadora, () => ow.cuadroSinEfectos({ pedido: { evento: ev(conCoordinadora), casa: conCoordinadora.casa, plataforma: 'win32', ahora: AHORA },
    inyectado: inyectado(conCoordinadora, undefined, { lista: { arnes: COPIA, env: {} } }) }));
  assert.match(String(c1.motivo), /coordinadora viva/, JSON.stringify(c1));
  // lo que no se pudo mirar es una falla, nunca un cuadro: el freno que se cae, la lista que no se lee, una consulta
  // adentro de otra; y un comando que no es una firma no tiene cuadro
  const raro = newHome();
  const caido = sinTocar(raro, () => show(raro, undefined, { reglas: { sesionDeFondo: () => { throw new Error('se rompió una regla'); } } }));
  assert.deepStrictEqual([caido.ok, caido.falla, /no pude consultar al freno \(se rompió una regla\)/.test(caido.motivo)], [false, true, true], JSON.stringify(caido));
  assert.strictEqual(ow.AYUDAS_DE_LAS_REGLAS.enModoSinEfectos(), false, 'una excepción apaga el modo');
  let adentro = null;
  const anidada = sinTocar(raro, () => show(raro, undefined, { reglas: { sesionDeFondo: () => { adentro = show(raro); throw new Error('corto acá'); } } }));
  assert.deepStrictEqual([adentro.ok, adentro.falla, adentro.motivo], [false, true, 'ya hay otra consulta sin efectos en curso']);
  assert.strictEqual(anidada.falla, true);
  // despertar PowerShell lanza un proceso: adentro de una consulta sin efectos, corta antes de lanzarlo
  const lanzados = [];
  const despierta = sinTocar(raro, () => show(raro, undefined, { reglas: { sesionDeFondo: () => ow.despertarPowerShell({ env: { CLAUDECODE: '1' }, plataforma: 'win32', spawn: (...a) => { lanzados.push(a); return { on() {}, unref() {} }; } }) } }));
  assert.deepStrictEqual([despierta.ok, despierta.motivo, lanzados.length], [false, 'el freno escribiría antes del cuadro (despertar PowerShell)', 0]);
  assert.strictEqual(ow.AYUDAS_DE_LAS_REGLAS.enModoSinEfectos(), false, 'el corte apaga el modo');
  const sl2 = require('../lib/signature-list.js');
  const llave = sl2.llave;
  try {
    sl2.llave = () => ({ encendida: false, problema: 'team-profile.json: no es JSON' });
    const ilegible = sinTocar(raro, () => show(raro));
    assert.deepStrictEqual([ilegible.ok, ilegible.falla], [false, true]);
    assert.match(ilegible.motivo, /no pude leer la llave de la lista de firmas \(team-profile\.json: no es JSON\)/);
    sl2.llave = () => { throw new Error('no cargó'); };
    assert.match(sinTocar(raro, () => show(raro)).motivo, /no pude leer la lista de firmas \(no cargó\)/);
  } finally { sl2.llave = llave; }
  const ls = sinTocar(raro, () => ow.cuadroSinEfectos({ pedido: { evento: evento('ls -la', { permission_mode: 'default', cwd: raro.casa }), casa: raro.casa, plataforma: 'win32', ahora: AHORA }, inyectado: inyectado(raro) }));
  assert.deepStrictEqual([ls.ok, ls.falla, ls.motivo], [false, undefined, 'el freno no lo negaría con el cuadro en esta pestaña']);
  // En lugar de la negativa en rojo, el pedido del cuadro (pre-bash.js): el comando de la firma cambia por su `show`, que
  // no ejecuta nada. Repetirlo sin el click vuelve a dar el pedido del cuadro, nunca un permiso; con cualquier duda, nada.
  // 🔴 mutación: no mirar el texto de la negativa → otra negativa (otra regla) se cambia por un cuadro que no la resuelve
  // 🔴 mutación: aceptar un comando compuesto → `… && rm x` se cambia por un show que arrastra el resto
  const reemplazo = newHome();
  const ENV = { AI_AGENT: 'claude-code_2-1-332_agent' };
  const firmaCmd = `node ${MARKER} complete-step approve-plan --approved 'dale, con la maqueta'`;
  const evDe = (command, extra = {}) => evento(command, { permission_mode: 'default', cwd: reemplazo.casa, ...extra });
  const negativaDe = (command) => ow.decidir({ pedido: { evento: evDe(command), escapes: [], casa: reemplazo.casa, plataforma: 'win32', ahora: AHORA }, inyectado: inyectado(reemplazo) });
  const neg = negativaDe(firmaCmd);
  assert.strictEqual(neg.decision, 'deny', neg.texto);
  const cambio = (command, o = {}) => sinTocar(reemplazo, () => od.enVezDeNegar({ evento: evDe(command, o.extra), texto: o.texto === undefined ? neg.texto : o.texto,
    casa: reemplazo.casa, env: o.env || ENV, plataforma: o.plataforma || 'win32', inyectado: inyectado(reemplazo) }));
  const rutaDeShow = path.join(RAIZ, 'scripts', 'lib', 'owner-decisions.js').split(path.sep).join('/');
  const SHOW = `node ${/^[\w./:@=,+-]+$/.test(rutaDeShow) ? rutaDeShow : `'${rutaDeShow}'`} show --`;
  assert.deepStrictEqual(cambio(firmaCmd), { comando: `${SHOW} complete-step approve-plan --approved 'dale, con la maqueta'` });
  // el comando que el pedido le da para después del click, corrido sin el click: otra vez el pedido del cuadro
  const despuesDelClick = od.cuadroAntesDelComando({ palabras: ['complete-step', 'approve-plan', '--approved', 'dale, con la maqueta'], casa: reemplazo.casa, cwd: reemplazo.casa, sesion: 'ses-a', plataforma: 'win32', inyectado: inyectado(reemplazo) }).comando;
  const otraVez = negativaDe(despuesDelClick);
  assert.strictEqual(otraVez.decision, 'deny', 'sin el click, se niega igual');
  assert.deepStrictEqual(cambio(despuesDelClick, { texto: otraVez.texto }), { comando: `${SHOW} complete-step approve-plan --approved 'dale, con la maqueta'` });
  // la ruta del guion como la escribe Windows, con barras invertidas entre comillas dobles o simples, y con el guion en
  // su nombre: se reconoce igual. Sin comillas, bash se come las barras invertidas, y no se reconoce
  // 🔴 mutación: no pasar las barras invertidas a `/` → en Windows el comando nunca se cambia
  const enCasaNueva = (command) => {
    const toy = newHome();
    const e = evento(command, { permission_mode: 'default', cwd: toy.casa });
    const n = ow.decidir({ pedido: { evento: e, escapes: [], casa: toy.casa, plataforma: 'win32', ahora: AHORA }, inyectado: inyectado(toy) });
    return od.enVezDeNegar({ evento: e, texto: n.texto, casa: toy.casa, env: ENV, plataforma: 'win32', inyectado: inyectado(toy) });
  };
  for (const cmd of [`node "C:\\h\\scripts\\marker.js" complete-step approve-plan --approved 'dale, con la maqueta'`,
    `node 'C:\\h\\scripts\\marker.js' complete-step approve-plan --approved 'dale, con la maqueta'`]) {
    assert.deepStrictEqual(enCasaNueva(cmd), { comando: `${SHOW} complete-step approve-plan --approved 'dale, con la maqueta'` }, cmd);
  }
  // después del tercer cuadro sin click, el freno deja de darlo, y el comando ya no se cambia. Una sesión que repite
  // sin el click no queda en círculo
  // 🔴 mutación: cambiar el comando sin mirar que la negativa trae el cuadro → el pedido sigue sin fin
  assert.match(negativaDe(firmaCmd).texto, /mostrale AskUserQuestion/, 'el tercero todavía trae el cuadro');
  const despuesDelTope = negativaDe(firmaCmd);
  assert.doesNotMatch(despuesDelTope.texto, /mostrale AskUserQuestion/, 'después de los cuadros sin click, el freno no da otro');
  assert.strictEqual(cambio(firmaCmd, { texto: despuesDelTope.texto }), null, 'y el comando ya no se cambia');
  // cada duda deja la negativa de siempre
  const sinCambio = {
    'sin palabras después del guion': cambio(`node ${MARKER}  `),
    'fuera de Windows': cambio(firmaCmd, { plataforma: 'darwin' }),
    'Codex (turn_id)': cambio(firmaCmd, { extra: { turn_id: 't1' } }),
    'la consola PowerShell': cambio(firmaCmd, { extra: { tool_name: 'PowerShell' } }),
    'sin la versión': cambio(firmaCmd, { env: { AI_AGENT: '' } }),
    'una versión anterior': cambio(firmaCmd, { env: { AI_AGENT: 'claude-code_2-1-325_agent' } }),
    'otra negativa': cambio(firmaCmd, { texto: '🛑 TYCON safety-guard BLOCK [ESC-C1] otra regla' }),
    'la negativa sin el cuadro': cambio(firmaCmd, { texto: neg.texto.replace(/mostrale AskUserQuestion/g, '') }),
    'la negativa con la pregunta de otro cuadro': cambio(firmaCmd, { texto: neg.texto.split(neg.cuadro.pregunta).join('¿Otra pregunta?') }),
    'un guion con ; en la ruta': cambio(`node a;b/marker.js complete-step approve-plan --approved 'dale, con la maqueta'`),
    'un guion con $ en la ruta': cambio(`node $H/marker.js complete-step approve-plan --approved 'dale, con la maqueta'`),
    'con && después': cambio(`${firmaCmd} && rm -rf x`),
    'con ; después': cambio(`${firmaCmd}; ls`),
    'con una tubería': cambio(`${firmaCmd} | tail -5`),
    'con cd antes': cambio(`cd /r && ${firmaCmd}`),
    'con una variable': cambio(`node ${MARKER} complete-step approve-plan --approved "$X"`),
    'con $( )': cambio(`node ${MARKER} complete-step approve-plan --approved $(cat x)`),
    'en dos renglones': cambio(`${firmaCmd}\nls`),
    'un blanco que bash no separa': cambio(`node ${MARKER} complete-step\vapprove-plan --approved 'dale, con la maqueta'`),
    'otro guion': cambio(`node /h/pipeline.js complete-step approve-plan --approved 'dale, con la maqueta'`),
    'no es una firma': cambio(`node ${MARKER} status`),
  };
  for (const [caso, r] of Object.entries(sinCambio)) assert.strictEqual(r, null, `${caso}: la negativa de siempre`);
  // si otro gancho de la persona devuelve el comando original con su propio «allow» y la herramienta se queda con ese,
  // el comando de la firma corre sin el click: el guion mismo no firma, porque no hay un pedido del freno con el click
  // 🔴 mutación: que `verificar` acepte sin el pedido por click → la firma corre con el comando de otro gancho
  const corridoSinClick = ow.verificar({ firma: 'plan-approval', argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale, con la maqueta'], pid: 201, arbol: tree,
    casa: reemplazo.casa, ahora: AHORA, sesion: 'ses-a', plataforma: 'win32' });
  assert.strictEqual(corridoSinClick.ok, false, 'sin el click, el guion no firma');
  assert.match(corridoSinClick.motivo, /esta firma no pasó por la ventana/);

  // después de cada consulta, el freno escribe como siempre: el modo sin efectos no queda prendido
  const despues = newHome();
  freno(despues);
  assert.ok(fs.existsSync(path.join(estado(despues.casa), 'owner-window', 'cuadros-dados')), 'el freno anota su marca');
});

// Sin los procesos de la máquina (la lectura venció con la máquina cargada), el freno niega antes de saber si daría el
// cuadro. La consulta sin efectos lo cuenta como una falla que se repite, no como otra respuesta del freno.
// 🔴 mutación: sacar el renglón de `procesos-ilegibles` de `cuadroSinEfectos` → `falla` y `retry` quedan sin poner.
test('T24 Show_SinLeerLosProcesos_EsUnaFallaQueSeRepite', (t) => {
  const toy = casaNueva(t);
  const od = require('../lib/owner-decisions.js');
  const inyectado = { arbol: null, gitBash: CON_GIT, lista: { arnes: toy.arnes, env: {} }, env: {}, topes: { delegado: 5, maximo: 8 } };
  const ev = evento(PLAN, { permission_mode: 'default', cwd: toy.casa });
  const pedido = { evento: ev, casa: toy.casa, plataforma: 'win32', ahora: AHORA };
  const antes = fotoDeLaCasa(toy.raiz);
  const r = ow.cuadroSinEfectos({ pedido, inyectado });
  assert.deepStrictEqual([r.ok, r.falla, r.retry], [false, true, true], JSON.stringify(r));
  assert.strictEqual(od.textoDeShow({ ...r, porComando: true }).codigo, 2);
  // la misma causa con la que el freno niega ese comando: la consulta no la adivina
  const negativa = ow.decidir({ pedido: { ...pedido, escapes: [] }, inyectado });
  assert.deepStrictEqual([negativa.decision, negativa.motivo], ['deny', 'procesos-ilegibles'], negativa.texto);
  // y el comando de la firma no se cambia por el pedido del cuadro: queda la negativa, que ya dice que se repita
  assert.strictEqual(od.enVezDeNegar({ evento: ev, texto: negativa.texto, casa: toy.casa, env: { AI_AGENT: 'claude-code_2-1-332_agent' }, plataforma: 'win32', inyectado }), null);
  assert.deepStrictEqual(fotoDeLaCasa(toy.raiz), antes, 'no escribió nada');
});

// La guarda del modo sin efectos va escritor por escritor (owner-window.js `sinEscribir`). Esta prueba lista cada función
// del freno que escribe, lanza un proceso o gasta y devuelve aprobaciones: cada una tiene la guarda antes de hacerlo, o
// está acá con el motivo por el que no la necesita. Una función nueva que escribe sin estar en ninguna de las dos listas
// la pone en rojo: hay que decidir de qué lado va.
// 🔴 mutación: sacar `sinEscribir` de `anotarClickPerdido` → «sin la guarda antes de escribir: anotarClickPerdido».
test('T23 SinEfectos_CadaEscritorDelFreno_TieneLaGuardaODiceSuMotivo', () => {
  const ESCRIBE = /(writeFileSync|appendFileSync|mkdirSync|renameSync|unlinkSync|rmSync|openSync|\.consumir\(|\.devolver\(|spawn\(|spawnSync\(|execFileSync\()/;
  const CON_GUARDA = {
    'owner-window.js': ['avisarConsolaDesconocida', 'anotarMergeBypass', 'devolverLaAprobacion', 'anotarClickPerdido', 'escribirRegistro', 'anotarRojoPropio', 'lanzarAvisoDeFirma', 'despertarPowerShell'],
    'owner-window-rules.js': ['gastoDeLaAprobacion'],
  };
  const CON_SU_PROPIA_GUARDA = { 'owner-window.js': { anotarNegativa: 'if (sinEfectos) return false' }, 'owner-window-rules.js': { cuadroYaDado: 'enModoSinEfectos()', olvidarCuadro: 'enModoSinEfectos()' } };
  const SIN_GUARDA = {
    'owner-window.js': {
      leerArbol: 'lee la lista de procesos: no escribe',
      leerArbolWindows: 'lee la lista de procesos: no escribe',
      topesDelCaminoCorto: 'sólo anota que no pudo leer los topes: no cambia una decisión',
      clasificarConElGuion: 'corre el guion en su modo de chequeo, sin firmar, como el freno',
      comprobarConElGuion: 'corre el guion en su modo de chequeo, sin firmar, como el freno',
      anotarEnLosErrores: 'el registro de errores del gancho: no cambia una decisión',
      anotarAvisoPerdido: 'el registro de errores de un aviso: no cambia una decisión',
      avisoDeClicksPerdidos: 'la llama la entrada del gancho, después de decidir',
      vencerPedidos: 'la llama la entrada del gancho, antes de decidir; show no',
      devolverSiNoCorrio: 'la llama el gancho de después del comando',
      avisarBitacoraCerrada: 'la llama la entrada del gancho',
      consumirRojoPropio: 'la llama el guion de la firma',
      consumirPedido: 'la llama el guion de la firma',
      firmarArchivo: 'la llama el guion de la firma',
      consumirArchivo: 'la llama el guion de la firma',
      confirmarConsumos: 'la llama el guion de la firma',
    },
    'owner-window-rules.js': { registroDelPedido: 'escribe por escribirRegistro, que tiene la guarda; devuelve sólo una aprobación ya gastada, y gastarla corta antes' },
  };
  const malas = [];
  for (const archivo of Object.keys(CON_GUARDA)) {
    const s = fs.readFileSync(path.join(__dirname, '..', 'lib', archivo), 'utf8');
    const decl = [...s.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\(/gm)].map((m) => [m[1], m.index]);
    const cuerpo = (i) => s.slice(decl[i][1], i + 1 < decl.length ? decl[i + 1][1] : s.length);
    const escriben = new Set();
    decl.forEach(([nombre], i) => {
      const c = cuerpo(i);
      const m = ESCRIBE.exec(c);
      if (!m) return;
      escriben.add(nombre);
      if (CON_GUARDA[archivo].includes(nombre)) {
        const g = c.indexOf('sinEscribir(');
        if (g < 0 || g > m.index) malas.push(`${archivo}: sin la guarda antes de escribir: ${nombre}`);
      } else if (CON_SU_PROPIA_GUARDA[archivo][nombre]) {
        if (!c.includes(CON_SU_PROPIA_GUARDA[archivo][nombre])) malas.push(`${archivo}: perdió su guarda: ${nombre}`);
      } else if (!SIN_GUARDA[archivo][nombre]) malas.push(`${archivo}: escribe y no está en ninguna lista: ${nombre}`);
    });
    for (const nombre of [...CON_GUARDA[archivo], ...Object.keys(SIN_GUARDA[archivo]), ...Object.keys(CON_SU_PROPIA_GUARDA[archivo])]) {
      if (!escriben.has(nombre)) malas.push(`${archivo}: en la lista y ya no escribe (o cambió de nombre): ${nombre}`);
    }
  }
  assert.deepStrictEqual(malas, []);
});
