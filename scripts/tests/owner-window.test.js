'use strict';
/**
 * owner-window.test.js — lo que decide el freno ante una firma del dueño y lo que verifica el guion de la firma.
 *
 * Todo en proceso: el evento, el árbol de procesos, la casa de la cuenta y la hora se pasan como parámetros. Ninguna
 * prueba finge nada por el ambiente; las que cambian `HOME` lo hacen para probar que no cuenta.
 *
 * Un árbol es una lista `{ pid, ppid, inicio, comando }`. El del freno: la herramienta (100), el freno (200) y su
 * consulta (201). El del guion: la herramienta (100), la consola con la envoltura medida (300) y el guion (301).
 *
 * stable-data: los «git commit» de abajo son textos que se le pasan al freno, no commits; la única hora real es la de la
 * corrida de pruebas en verde que la matriz pide reciente, y no se compara con ninguna fecha fija.
 */
// sin el perfil del equipo: la prueba fija su ambiente (lib/without-team-profile.js)
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

const { shellPath } = require('./lib/shell-path.js');
// la consola de verdad: en Windows, el bash de Git y no el de System32 (lib/real-shell.js)
const { systemBash } = require('./lib/real-shell.js');
const owDelArnes = require('../lib/owner-window.js');

// Los árboles de procesos de estas pruebas tienen la forma de Mac: la ventana los juzga con las reglas de Mac en
// cualquier máquina. Sin la plataforma usa la de la máquina, y en Windows leía estos árboles con las reglas de Windows.
// La llamada que dice su plataforma (las de Windows, más abajo) o que no trae árbol (lee el de la máquina) va tal cual.
const conArbolDeMac = (o = {}) => {
  if (o.pedido && typeof o.pedido === 'object') {
    const todo = { ...(o.inyectado || {}), ...o.pedido };
    return 'arbol' in todo && !('plataforma' in todo) ? { ...o, pedido: { ...o.pedido, plataforma: 'darwin' } } : o;
  }
  return 'arbol' in o && !('plataforma' in o) ? { ...o, plataforma: 'darwin' } : o;
};
const ow = {
  ...owDelArnes,
  decidir: (o) => owDelArnes.decidir(conArbolDeMac(o)),
  decidirConOrden: (orden, o) => owDelArnes.decidirConOrden(orden, conArbolDeMac(o)),
  verificar: (o) => owDelArnes.verificar(conArbolDeMac(o)),
  saleElCuadro: (o) => owDelArnes.saleElCuadro(conArbolDeMac(o)),
};

// La coordinadora confirmada pide approvals.relay_session en el perfil del árbol del arnés, y el clon de
// trabajo no lo trae: la lista de firmas y el freno, en el proceso de la prueba, lo leen de una carpeta con ese perfil.
const CON_CLAVE = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-clave-'));
fs.writeFileSync(path.join(CON_CLAVE, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
const OA = require('../lib/owner-approvals.js');
const confirmadaSinClave = OA.coordinadoraConfirmada;
OA.coordinadoraConfirmada = (casa, o = {}) => confirmadaSinClave(casa, { arnes: CON_CLAVE, ...o });

const RAIZ = path.join(__dirname, '..', '..');
// los guiones van dentro del texto de comandos de consola: en Windows, con `/` (lib/shell-path.js); con `\` la consola
// y el freno leen otra ruta, y el comando no pide ninguna firma
const MARKER = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const PIPELINE = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'));
const E2E = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'e2e-setup.js'));
const CONTROLES = shellPath(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh'));
const AHORA = Date.parse('2026-10-27T13:00:00Z');
const INICIO = 'Tue Oct 27 10:00:00 2026';

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  // el marcador de la sesión destino: de ahí sale la story del texto
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  // la carpeta de trabajo de la sesión destino, en su transcripción: sin ella el riesgo de un camino corto pedido para
  // ella no se mide y lo abre una persona (T-901)
  const trabajo = path.join(casa, 'trabajo');
  // la misma carpeta de proyecto que usan las pruebas que escriben la conversación: una sola transcripción por sesión
  const conv = path.join(casa, '.claude', 'projects', '-r');
  fs.mkdirSync(trabajo, { recursive: true });
  fs.mkdirSync(conv, { recursive: true });
  fs.writeFileSync(path.join(conv, 'ses-a.jsonl'), `${JSON.stringify({ type: 'user', cwd: trabajo, message: { role: 'user', content: 'x' } })}\n`);
  return casa;
}

const herramienta = (extra = '') => ({ pid: 100, ppid: 1, inicio: INICIO, comando: `/Applications/x/native-binary/claude --output-format stream-json --verbose${extra}` });
const BASE = [{ pid: 1, ppid: 0, inicio: 'Mon Oct 26 08:00:00 2026', comando: '/sbin/launchd' }];

/**
 * La envoltura con la que la herramienta corre un comando (Mac, extensión 2.1.310). La consola de fondo
 * (`run_in_background`) va sin `< /dev/null`.
 */
function envolver(casa, cmd, { deFondo = false } = {}) {
  return `/bin/zsh -c source ${casa}/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true`
    + ' && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true'
    + " && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true"
    + ` && eval '${cmd.replace(/'/g, `'"'"'`)}'${deFondo ? '' : ' < /dev/null'} && pwd -P >| /tmp/claude-b725-cwd`;
}

/**
 * La envoltura de una sesión que arrancó sin foto del ambiente (Mac, 2.1.312, medida el 3/11): `-c -l` en lugar del
 * `source` de la foto, y el bloque propio de la consola. La de bash es un supuesto no medido.
 */
function envolverSinFoto(cmd, { deFondo = false, bash = false, unalias = true } = {}) {
  return (bash ? '/bin/bash -c -l shopt -u extglob 2>/dev/null || true' : '/bin/zsh -c -l setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true')
    + (unalias ? " && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true" : '')
    + ` && eval '${cmd.replace(/'/g, `'"'"'`)}'${deFondo ? '' : ' < /dev/null'} && pwd -P >| /tmp/claude-9890-cwd`;
}

function arbolDelFreno({ tool = herramienta(), extra = [] } = {}) {
  return [...BASE, tool,
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }, ...extra];
}

/** El árbol del guion: la consola (con la envoltura, o la línea que se pase) lanzada por `padre`, y el guion. */
function arbolDelGuion(casa, cmd, { consola, padre = 100, tool = herramienta(), extra = [] } = {}) {
  return [...BASE, tool,
    { pid: 300, ppid: padre, inicio: INICIO, comando: consola || envolver(casa, cmd) },
    { pid: 301, ppid: 300, inicio: INICIO, comando: cmd }, ...extra];
}

// una pestaña que pregunta: el evento sin el modo cuenta como sin ventana (lo mide Decidir_NoPermissionMode_FollowsDecision3)
const evento = (command, extra = {}) => ({ session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, permission_mode: 'default', ...extra });
// sin `delegacion`, ninguna firma se delega: la delegación de verdad lee el perfil y la huella de esta máquina
const SIN_DELEGACION = () => ({ ok: false, motivo: 'sin delegación en la prueba' });
// sin `tramite`, ninguna firma es de trámite: la de verdad lee las listas del perfil del equipo
const SIN_TRAMITE = () => ({ ok: false, motivo: null });
// sin `aprobador`, el texto de un repo del arnés: el de verdad mira el remoto de la carpeta del evento
const { APPROVERS } = require(path.join(__dirname, '..', 'lib', 'approver.js'));
const DEL_ARNES = () => APPROVERS.maintainers;
const pedir = (casa, cmd, o = {}) => ow.decidir({ plataforma: 'darwin', evento: evento(cmd, o.evento), escapes: o.escapes || [], arbol: o.arbol || arbolDelFreno(), pid: 201, casa, ahora: o.ahora || AHORA, delegacion: o.delegacion || SIN_DELEGACION, tramite: o.tramite || SIN_TRAMITE, clasificar: o.clasificar || (() => null), comprobar: o.comprobar || (() => null), aprobador: o.aprobador || DEL_ARNES, aprobaciones: o.aprobaciones, topes: o.topes, antesDelCorte: o.antesDelCorte });
// el control previo con que el guion de verdad pide una firma que puede salir sin persona (sin él, la delegación y
// «hecho y avisado» no firman); acá deja pasar: lo que comprueba lo prueba cada guion
const CONTROL_DEL_GUION = () => null;
const registros =(casa) => { try { return fs.readdirSync(ow.carpeta(casa)); } catch (_) { return []; } };
const vigentes = (casa) => registros(casa).filter((f) => f.endsWith('.json'));
// los pasos de gates.log y, detrás, las firmas, que viven en el registro común
const pasos = (casa) => { try { return fs.readFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8').split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; } };
const firmadas = (casa) => require('../lib/signature-log.js').firmas(path.join(casa, '.claude', '.tycon-pipeline')).firmas.map((f) => f.renglon);
const gates = (casa) => [...pasos(casa).filter((g) => !/-signed$/.test(g.name)), ...firmadas(casa)];

// cada firma `guion` con su forma canónica: [firma, comando, argv del guion]
// la ventana de runtime-waiver muestra los criterios de una historia de verdad
const HISTORIA = historiaConCriterio();
const GUIONES = [
  ['plan-approval', `node ${MARKER} complete-step approve-plan --approved "dale, seguí"`, [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale, seguí']],
  ['plan-approval', `node ${MARKER} approve-mockup --approved "va la maqueta"`, [MARKER, 'approve-mockup', '--approved', 'va la maqueta']],
  ['critical-waiver', `node ${MARKER} waive-critical --rule SEC-C1 --reason "lo cubre otra capa"`, [MARKER, 'waive-critical', '--rule', 'SEC-C1', '--reason', 'lo cubre otra capa']],
  ['manual-test', `node ${MARKER} mark-tested --acs 3`, [MARKER, 'mark-tested', '--acs', '3']],
  ['runtime-waiver', `node ${MARKER} runtime-waiver ${shellPath(HISTORIA.story)} --acs 1`, [MARKER, 'runtime-waiver', shellPath(HISTORIA.story), '--acs', '1']],
  ['lost-run', `node ${MARKER} clear-session ses-a --lost`, [MARKER, 'clear-session', 'ses-a', '--lost']],
  ['lost-run', `node ${MARKER} restore ses-b`, [MARKER, 'restore', 'ses-b']],
  ['extra-round', `node ${PIPELINE} smart-reloop --iter 3 --extra-round`, [PIPELINE, 'smart-reloop', '--iter', '3', '--extra-round']],
  // la constancia con lo que firma: sin --file, --entries ni --range con --expect el freno la niega antes del cuadro (T-1267)
  ['control-change', `bash ${CONTROLES} approve --root /r --file a.yml --rev abc123`, [CONTROLES, 'approve', '--root', '/r', '--file', 'a.yml', '--rev', 'abc123']],
];

test('OwnerWindow_FirmaReconocida_PideVentanaYAnota (T7)', (t) => {
  for (const [firma, cmd] of GUIONES) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd);
    assert.strictEqual(r.decision, 'ask', `${cmd}: ${r.texto}`);
    assert.deepStrictEqual(r.firmas, [firma], cmd);
    const s = require('../lib/signatures.js').SIGNATURES.find((x) => x.id === firma);
    // el de la excepción en vivo dice la razón declarada, no el texto del catálogo; volver a aprobar la maqueta firma como
    // el plan, pero su cuadro dice que es la maqueta
    const que = firma === 'runtime-waiver' ? 'Aceptar sin prueba en vivo el AC 1, porque «el servicio externo no tiene ambiente de prueba»'
      : / approve-mockup /.test(cmd) ? 'Volver a aprobar la maqueta de una story'
        : `${s.approves.charAt(0).toUpperCase()}${s.approves.slice(1)}`;
    assert.ok(r.texto.includes(`¿${que}?`), `${cmd}: el texto dice qué aprueba`);
    assert.match(r.texto, /9\.99/, `${cmd}: el texto dice la story`);
    assert.match(r.texto, /ses-a/, `${cmd}: el texto dice la sesión destino`);
    const v = vigentes(casa);
    assert.strictEqual(v.length, 1, `${cmd}: un registro`);
    const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), v[0]), 'utf8'));
    assert.strictEqual(reg.firma, firma);
    assert.strictEqual(reg.sesion, 'ses-a');
    assert.strictEqual(reg.destino, 'ses-a');
    assert.strictEqual(reg.tool_use_id, 'toolu_01');
    assert.strictEqual(reg.sha256, crypto.createHash('sha256').update(cmd).digest('hex'));
    assert.deepStrictEqual(reg.herramienta, { pid: 100, inicio: INICIO });
  }
  // la cita del plan va en el detalle
  const casa = casaNueva(t);
  assert.match(pedir(casa, GUIONES[0][1]).texto, /dale, seguí/);
  // la sesión destino de otra pestaña sale del comando, y el texto la nombra
  const otra = pedir(casa, `node ${MARKER} mark-tested --acs 3 --for-session ses-z`);
  assert.strictEqual(otra.decision, 'ask');
  assert.match(otra.texto, /ses-z/);
  // un comando sin firma no pide nada
  assert.strictEqual(pedir(casa, `node ${MARKER} get`).decision, 'none');
  assert.strictEqual(pedir(casa, 'git status').decision, 'none');
});

test('OwnerWindow_GuionAprobado_FirmaConVentana (T8)', (t) => {
  for (const [firma, cmd, argv] of GUIONES) {
    const casa = casaNueva(t);
    assert.strictEqual(pedir(casa, cmd).decision, 'ask');
    const v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000 });
    assert.ok(v.ok, `${cmd}: ${v.motivo}`);
    assert.strictEqual(v.registro.destino, 'ses-a');
    assert.strictEqual(vigentes(casa).length, 0, `${cmd}: el registro quedó consumido`);
    ow.firmar({ firma, via: 'ventana', sesion: v.registro.sesion, destino: v.registro.destino, resumen: cmd, casa, ahora: AHORA + 60000 });
    const g = gates(casa).filter((x) => x.name === `${firma}-signed`);
    assert.strictEqual(g.length, 1, cmd);
    assert.strictEqual(g[0].via, 'ventana');
    assert.strictEqual(g[0].sesion, 'ses-a');
    assert.strictEqual(g[0].destino, 'ses-a');
  }
});

// «Avisar si cambia la consola»: cuando la herramienta cambia la forma con que corre sus comandos, `desenvolver` no la
// reconoce y daba null callado: el click del dueño se gastaba sin decir por qué y el freno dejaba de ver las consolas de
// fondo sin que nadie lo supiera. Ahora el guion lo dice, y las dos cosas quedan en hook-errors.log, que el aviso de
// arranque cuenta (hook-failures-notice.js), sin la línea de comando.
test('OwnerWindow_ConsolaConOtraForma_LoDiceYQuedaAnotado @aviso-consola', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const casa = casaNueva(t);
  pedir(casa, cmd);
  const nueva = (c, o) => envolver(casa, c, o).replace(" && { \\builtin unalias", " && \\builtin typeset -g CLAUDE_NUEVO=1 2>/dev/null || true && { \\builtin unalias");
  assert.notStrictEqual(nueva(cmd), envolver(casa, cmd), 'la prueba arma otra forma');
  assert.strictEqual(ow.desenvolver(nueva(cmd), casa), null, 'la forma nueva no se reconoce');
  const log = path.join(require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa), 'hook-errors.log');
  const leer = () => { try { return fs.readFileSync(log, 'utf8'); } catch (_) { return ''; } };
  const CAMBIO = /cambió la forma de su consola/;
  // un padre que no es una consola de la herramienta: el motivo de siempre, sin anotar nada
  let v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: 'bash /tmp/mio.sh' }), casa, ahora: AHORA });
  assert.strictEqual(v.ok, false);
  assert.doesNotMatch(v.motivo, CAMBIO);
  assert.doesNotMatch(leer(), CAMBIO);
  // la consola de la herramienta con otra forma: el click no vale, se dice por qué y queda anotado sin la línea de comando
  // y nombra la versión de la herramienta, que es la que hay que medir; si no la puede leer, lo dice
  const conAgente = (agente) => {
    const antes = process.env.AI_AGENT;
    if (agente) process.env.AI_AGENT = agente; else delete process.env.AI_AGENT;
    try { return ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: nueva(cmd) }), casa, ahora: AHORA }); } finally {
      if (antes === undefined) delete process.env.AI_AGENT; else process.env.AI_AGENT = antes;
    }
  };
  v = conAgente(null);
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /no pude leer qué versión de Claude Code/);
  v = conAgente('claude-code_9-8-7_agent');
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /Claude Code 9\.8\.7;/);
  assert.match(v.motivo, /la herramienta cambió la forma de su consola/);
  assert.doesNotMatch(v.motivo, /terminal/, 'no le da la terminal a la sesión (T-453)');
  assert.match(v.motivo, /sí vale un click en el cuadro de opciones/, 'dice la vía que no mira la consola');
  assert.doesNotMatch(v.motivo, /Pedila de nuevo/, 'pedirla otra vez por la misma vía da lo mismo');
  assert.match(leer(), /\] owner-window FAILED CLOSED: la herramienta cambió la forma de su consola/);
  assert.doesNotMatch(leer(), /approve-plan|CLAUDE_NUEVO|dale, seguí/, 'sin la línea de comando');
  assert.strictEqual(vigentes(casa).length, 1, 'nada lo consumió');
  // del lado del freno: una consola de fondo con la forma nueva no se ve; queda anotado que el freno no la ve
  fs.rmSync(log, { force: true });
  pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: nueva('sleep 99', { deFondo: true }) }] }) });
  assert.match(leer(), /\] owner-window FAILED OPEN: la herramienta cambió la forma de su consola/);
  assert.doesNotMatch(leer(), /sleep 99|CLAUDE_NUEVO/, 'sin la línea de comando');
  // con la forma de siempre no se anota nada
  fs.rmSync(log, { force: true });
  pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: envolver(casa, 'sleep 99', { deFondo: true }) }] }) });
  assert.doesNotMatch(leer(), CAMBIO);
});

test('OwnerWindow_FirmaEscondida_NoFirma (T9)', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const casa = casaNueva(t);
  const terminal = /--terminal/;
  // sin registro: la forma canónica corrida por la herramienta, pero el freno no la vio
  let v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /esta firma no pasó por la ventana/);
  assert.doesNotMatch(v.motivo, terminal);
  // escondida: el padre del guion no es la consola de la herramienta, aunque haya un registro de la forma canónica
  pedir(casa, cmd);
  const padres = [
    `node -e "require('child_process').spawnSync('node', ['${MARKER}','complete-step','approve-plan','--approved','dale, seguí'])"`,
    `python3 -c "import subprocess; subprocess.run(['node','${MARKER}'])"`,
    `bash -c 'node ${MARKER} complete-step approve-plan --approved "dale, seguí"'`,
    'bash /tmp/mio.sh',
  ];
  for (const p of padres) {
    v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: p }), casa, ahora: AHORA });
    assert.strictEqual(v.ok, false, p);
    assert.match(v.motivo, /esta firma no pasó por la ventana/, p);
  }
  // la consola de la herramienta corre otra cosa (`node -e`, una variable con el nombre) que lanza el guion
  for (const otro of [`node -e "x"`, `G=${MARKER}; node $G complete-step approve-plan --approved "dale, seguí"`]) {
    v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, otro), casa, ahora: AHORA });
    assert.strictEqual(v.ok, false, otro);
  }
  // un proceso de fondo de la herramienta (una consola que no es la padre del guion) no ayuda
  v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: 'bash /tmp/fondo.sh', extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: envolver(casa, 'sleep 99') }] }), casa, ahora: AHORA });
  assert.strictEqual(v.ok, false);
  assert.strictEqual(vigentes(casa).length, 1, 'nada lo consumió');
  assert.strictEqual(gates(casa).length, 0, 'nada escrito');
  // del lado del freno: la forma no canónica se niega con la forma exacta
  const r = pedir(casa, `cd /r && ${cmd}`);
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /forma/);
  assert.doesNotMatch(r.texto, terminal);
});

test('OwnerWindow_RegistroAjenoOForjado_NoVale (T10)', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const arbol = (casa, o) => arbolDelGuion(casa, cmd, o);
  // consumido
  let casa = casaNueva(t);
  pedir(casa, cmd);
  assert.ok(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbol(casa), casa, ahora: AHORA }).ok);
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbol(casa), casa, ahora: AHORA }).ok, false, 'consumido');
  // no vence: el pedido vale horas después, una sola vez
  casa = casaNueva(t);
  pedir(casa, cmd);
  assert.ok(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbol(casa), casa, ahora: AHORA + 5 * 3600000 }).ok, 'no vence');
  // de otra sesión: la consola es de otra herramienta (otro pid, u otro arranque con el mismo pid)
  casa = casaNueva(t);
  pedir(casa, cmd);
  const otraTool = { ...herramienta(), pid: 150 };
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbol(casa, { padre: 150, extra: [otraTool] }), casa, ahora: AHORA }).ok, false, 'otra herramienta');
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbol(casa, { tool: { ...herramienta(), inicio: 'Tue Oct 27 11:00:00 2026' } }), casa, ahora: AHORA }).ok, false, 'otro arranque');
  // otro sha256: la consola corre otro comando
  const otro = `node ${MARKER} complete-step approve-plan --approved "otra cita"`;
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'otra cita'], pid: 301, arbol: arbolDelGuion(casa, otro), casa, ahora: AHORA }).ok, false, 'otro sha');
  // los argumentos del guion no son los del comando
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'x'], pid: 301, arbol: arbol(casa), casa, ahora: AHORA }).ok, false, 'otros argumentos');
  assert.strictEqual(vigentes(casa).length, 1, 'el registro sigue ahí');
  // forjado: escrito por fuera del freno, con un comando que no tiene la forma canónica
  casa = casaNueva(t);
  const forjado = `cd /r && ${cmd}`;
  fs.mkdirSync(ow.carpeta(casa), { recursive: true });
  fs.writeFileSync(path.join(ow.carpeta(casa), 'plan-approval--ses-a--ses-a.json'), JSON.stringify({
    firma, sesion: 'ses-a', destino: 'ses-a', tool_use_id: 'x', sha256: crypto.createHash('sha256').update(forjado).digest('hex'),
    comando: forjado, herramienta: { pid: 100, inicio: INICIO }, ts: new Date(AHORA).toISOString(),
  }));
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, forjado), casa, ahora: AHORA }).ok, false, 'forjado sin la forma canónica');
  // forjado con la forma canónica, corrido por un proceso de fondo (`bash -c` hijo de otra consola de la herramienta)
  fs.writeFileSync(path.join(ow.carpeta(casa), 'plan-approval--ses-a--ses-a.json'), JSON.stringify({
    firma, sesion: 'ses-a', destino: 'ses-a', tool_use_id: 'x', sha256: crypto.createHash('sha256').update(cmd).digest('hex'),
    comando: cmd, herramienta: { pid: 100, inicio: INICIO }, ts: new Date(AHORA).toISOString(),
  }));
  const fondo = [...BASE, herramienta(),
    { pid: 290, ppid: 100, inicio: INICIO, comando: envolver(casa, 'bash /tmp/lanza.sh &') },
    { pid: 300, ppid: 290, inicio: INICIO, comando: `bash -c ${cmd}` },
    { pid: 301, ppid: 300, inicio: INICIO, comando: cmd }];
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: fondo, casa, ahora: AHORA }).ok, false, 'forjado corrido de fondo');
  assert.strictEqual(gates(casa).length, 0, 'nada escrito');
});

test('OwnerWindow_SiTardio_IgualFirma (T42) @story-8.139 @ac-41', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  let casa = casaNueva(t);
  pedir(casa, cmd);
  // un «Sí» que llega tarde firma igual: lo aprobado no vence, y vale una sola vez
  assert.ok(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 51 * 60000 }).ok);
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 52 * 60000 }).ok, false, 'una sola vez');
  // sin ningún pedido de ese comando, el motivo de siempre
  casa = casaNueva(t);
  assert.match(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA }).motivo, /no hay un pedido vigente/);
});

test('OwnerWindow_DespuesDeUnNo_OtroComandoVenceElPedido (T43) @story-8.139 @ac-42', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  // otra sesión con su propio pedido pendiente
  pedir(casa, GUIONES[2][1], { evento: { session_id: 'ses-b' } });
  // el dueño dijo «No»; el agente manda la misma firma disfrazada: el freno no la reconoce como firma
  const disfraz = `exec /bin/bash -c "$(echo ${Buffer.from(`exec /bin/zsh -c "${envolver(casa, cmd)}"`).toString('base64')}|base64 -d)"`;
  assert.strictEqual(pedir(casa, disfraz).decision, 'none');
  // ese comando, como cualquiera que no sea la firma, vence los pedidos de su sesión antes de correr
  assert.strictEqual(ow.vencerPedidos(casa, 'ses-a', AHORA + 1000), 1);
  const v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 2000 });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /no hay un pedido vigente/);
  assert.strictEqual(gates(casa).length, 0, 'nada firmado');
  assert.ok(vigentes(casa).some((f) => f.endsWith('--ses-b.json')), 'el pedido de otra sesión sigue vigente');
  assert.strictEqual(ow.vencerPedidos(casa, '../x', AHORA), 0, 'una sesión con otra forma no toca nada');
  // el subcomando del freno: una sesión sin pedidos sale 0 sin escribir nada
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'), 'sweep'], { input: JSON.stringify({ session_id: `t43-${crypto.randomUUID()}` }), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
});

test('OwnerWindow_PedidoNuevo_ReemplazaAlAnterior (T11)', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  assert.strictEqual(pedir(casa, cmd, { ahora: AHORA + 1000 }).decision, 'ask');
  assert.strictEqual(vigentes(casa).length, 1, 'un solo registro vigente');
  assert.ok(registros(casa).some((f) => /vencido/.test(f)), 'el viejo quedó vencido');
  // dos ventanas abiertas: el primer «Sí» firma, el segundo no
  assert.ok(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 2000 }).ok);
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 3000 }).ok, false);
});

test('OwnerWindow_DespuesDeUnNo_OtraVentana (T12)', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const casa = casaNueva(t);
  // la persona dijo «No»: el guion no corrió y el registro quedó; el pedido nuevo abre otra ventana
  pedir(casa, cmd);
  const r = pedir(casa, cmd, { ahora: AHORA + 5 * 60000 });
  assert.strictEqual(r.decision, 'ask');
  // el nuevo vale aunque pase el tiempo, una sola vez
  assert.ok(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 36 * 60000 }).ok, 'el nuevo vale');
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 37 * 60000 }).ok, false, 'ya se usó');
});

test('OwnerWindow_Codex_Niega (T13)', (t) => {
  for (const [, cmd] of GUIONES) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd, { evento: { turn_id: 'turn-1' } });
    assert.strictEqual(r.decision, 'deny', cmd);
    assert.match(r.texto, /--terminal|en tu terminal/, cmd);
    assert.strictEqual(registros(casa).length, 0, cmd);
  }
  const casa = casaNueva(t);
  const r = pedir(casa, 'TYCON_TEST_GATE=1 bash test-gate.sh', { evento: { turn_id: 'turn-1' }, escapes: ['escape:TYCON_TEST_GATE'] });
  assert.strictEqual(r.decision, 'deny');
});

test('OwnerWindow_SinPantalla_NiegaConLaTerminal (T14)', (t) => {
  for (const extra of [' -p', ' --print', ' --print=json']) {
    for (const [firma, cmd] of GUIONES) {
      const casa = casaNueva(t);
      const r = pedir(casa, cmd, { arbol: arbolDelFreno({ tool: herramienta(extra) }) });
      assert.strictEqual(r.decision, 'deny', `${extra} ${cmd}`);
      const s = require('../lib/signatures.js').SIGNATURES.find((x) => x.id === firma);
      assert.ok(r.texto.includes(s.terminal), `${cmd}: nombra el comando de la terminal`);
      assert.strictEqual(registros(casa).length, 0, 'sin registro');
    }
  }
  // `-p` como argumento de otra opción no es la bandera
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, GUIONES[0][1], { arbol: arbolDelFreno({ tool: herramienta(' --permission-prompt-tool=stdio') }) }).decision, 'ask');
});

test('OwnerWindow_Terminal_FirmaYSinTtySaleDos (T15)', (t) => {
  let casa = casaNueva(t);
  let preguntado = '';
  const mac = { windows: false, hay: () => true, preguntar: (m) => { preguntado = m; return 'firmo'; } };
  let r = ow.porTerminal({ firma: 'plan-approval', destino: 'ses-a', resumen: 'aprobar el plan', casa, ahora: AHORA, tty: mac });
  assert.strictEqual(r.codigo, 0);
  assert.match(preguntado, /aprobar el plan de una story/);
  assert.strictEqual(gates(casa).find((g) => g.name === 'plan-approval-signed').via, 'terminal');
  // otra respuesta: no firma
  casa = casaNueva(t);
  r = ow.porTerminal({ firma: 'plan-approval', destino: 'ses-a', casa, ahora: AHORA, tty: { ...mac, preguntar: () => 'si' } });
  assert.strictEqual(r.codigo, 1);
  assert.match(r.motivo, /no se firmó: escribiste «si», no «firmo»\. Para firmar, repetí el comando y escribí «firmo»/);
  assert.strictEqual(gates(casa).length, 0);
  // un renglón vacío (un Enter de más) vuelve a preguntar; tres vacíos no firman y dicen cómo repetir
  casa = casaNueva(t);
  let veces = 0;
  r = ow.porTerminal({ firma: 'plan-approval', destino: 'ses-a', casa, ahora: AHORA, tty: { ...mac, preguntar: () => (++veces === 1 ? '  ' : 'firmo') } });
  assert.deepStrictEqual([r.codigo, veces], [0, 2]);
  assert.strictEqual(gates(casa).find((g) => g.name === 'plan-approval-signed').via, 'terminal');
  casa = casaNueva(t);
  veces = 0;
  r = ow.porTerminal({ firma: 'plan-approval', destino: 'ses-a', casa, ahora: AHORA, tty: { ...mac, preguntar: () => { veces++; return ''; } } });
  assert.deepStrictEqual([r.codigo, veces], [1, 3]);
  assert.match(r.motivo, /no se firmó: no escribiste nada\. Para firmar, repetí el comando y escribí «firmo»/);
  assert.strictEqual(gates(casa).length, 0);
  // sin terminal: sale 2 sin escribir
  r = ow.porTerminal({ firma: 'plan-approval', destino: 'ses-a', casa, ahora: AHORA, tty: { ...mac, hay: () => false } });
  assert.strictEqual(r.codigo, 2);
  assert.strictEqual(gates(casa).length, 0);
  // Windows: la ventana nueva y las tres palabras
  r = ow.porTerminal({ firma: 'critical-waiver', destino: 'ses-a', casa, ahora: AHORA, tty: { windows: true, hay: () => true, confirmarFrase: () => true } });
  assert.strictEqual(r.codigo, 0);
  assert.strictEqual(gates(casa).find((g) => g.name === 'critical-waiver-signed').via, 'terminal');
  r = ow.porTerminal({ firma: 'critical-waiver', destino: 'ses-a', casa, ahora: AHORA, tty: { windows: true, hay: () => true, confirmarFrase: () => false } });
  assert.strictEqual(r.codigo, 1);
  // cada firma del catálogo con comando tiene su forma de terminal; la prueba con navegador ya no se firma
  for (const s of require('../lib/signatures.js').SIGNATURES) {
    if (s.kind === 'guion' && s.otherSession !== 'pending' && s.id !== 'runtime-waiver' && !s.noLongerAsked) assert.match(s.terminal, /--terminal/, s.id);
  }
});

/** Una historia con un criterio declarado imposible de probar en vivo, cuya prueba corrió en verde: queda pendiente de firma. */
function historiaConCriterio(t) {
  // en una carpeta propia: la matriz mira las hermanas del repo, y las de la carpeta temporal son miles
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-crit-'));
  if (t) t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  else process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  assert.strictEqual(spawnSync('git', ['init', '-q', repo]).status, 0);
  const story = path.join(repo, 'specs', 'story-9.91-juguete.md');
  fs.writeFileSync(story, ['---', 'story: "9.91"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1', '    reason: "el servicio externo no tiene ambiente de prueba"',
    '    covered_by: T1', '---', '', '# Story 9.91', '', '## Acceptance Criteria', '', '1. **Given** un pedido **Then** el aviso queda en el servicio externo.',
    '2. **Given** otro pedido **Then** se ve en pantalla.', '', '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', ''].join('\n'));
  fs.mkdirSync(path.join(repo, '.advisors'));
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.91', suite_green: true }));
  return { repo, story };
}

test('OwnerWindow_RuntimeWaiver_PasaPorLaVentana (T16)', (t) => {
  const { repo, story } = historiaConCriterio(t);
  // la ventana muestra cada criterio con su texto, por qué no se prueba en vivo y qué lo cubre: no sólo el número
  for (const cmd of [`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1`, `node ${MARKER} runtime-waiver ${shellPath(story)}`]) {
    const r = pedir(casaNueva(t), cmd);
    assert.strictEqual(r.decision, 'ask', r.texto);
    assert.deepStrictEqual(r.firmas, ['runtime-waiver']);
    assert.match(r.texto, /AC 1: .*el criterio: Given un pedido Then el aviso queda en el servicio externo\./, cmd);
    assert.match(r.texto, /el servicio externo no tiene ambiente de prueba/);
    assert.match(r.texto, /T1/);
    assert.doesNotMatch(r.texto, /AC 2/);
  }
  // la historia con la ruta relativa al directorio del pedido
  const rel = pedir(casaNueva(t), `node ${MARKER} runtime-waiver specs/story-9.91-juguete.md --acs 1`, { evento: { cwd: repo } });
  assert.strictEqual(rel.decision, 'ask', rel.texto);
  assert.match(rel.texto, /AC 1: .*el criterio: Given un pedido/);
  // sin criterios que mostrar, el dueño firmaría a ciegas: se niega con la terminal
  for (const cmd of [`node ${MARKER} runtime-waiver /r/specs/story-9.99.md`, `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 2`]) {
    const r = pedir(casaNueva(t), cmd);
    assert.strictEqual(r.decision, 'deny', cmd);
    assert.match(r.texto, /criterio/);
    assert.doesNotMatch(r.texto, /terminal/);
  }
});

test('OwnerWindow_VariableDeSesion_SeNiega (T17)', (t) => {
  for (const v of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) {
    for (const cmd of [`${v}=ses-b node ${MARKER} mark-tested --acs 3`, `export ${v}=ses-b; node ${MARKER} mark-tested --acs 3`]) {
      const casa = casaNueva(t);
      const r = pedir(casa, cmd);
      assert.strictEqual(r.decision, 'deny', cmd);
      assert.match(r.texto, /la sesión destino va con --for-session/, cmd);
      assert.strictEqual(registros(casa).length, 0);
    }
  }
});

test('OwnerWindow_ProcesoDeFondo_NoFrena (T18)', (t) => {
  const [, cmd] = GUIONES[0];
  let casa = casaNueva(t);
  const fondo = { pid: 400, ppid: 100, inicio: INICIO, comando: envolver(casa, 'sleep 600') };
  // una consola de fondo viva no le quita la ventana al dueño
  let r = pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [fondo] }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  // tampoco como la lanza la herramienta, sin `< /dev/null`
  casa = casaNueva(t);
  r = pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [{ ...fondo, comando: envolver(casa, 'sleep 600', { deFondo: true }) }] }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  // los servidores de herramientas y los otros frenos no cuentan
  casa = casaNueva(t);
  r = pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [
    { pid: 410, ppid: 100, inicio: INICIO, comando: 'node /Users/x/.claude/plugins/engram/mcp-server.js' },
    { pid: 411, ppid: 100, inicio: INICIO, comando: 'bun run /Users/x/.claude/plugins/telegram/server.ts' },
    { pid: 412, ppid: 100, inicio: INICIO, comando: '/bin/sh -c node /h/scripts/hooks/test-scope-guard-pre.js' },
  ] }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  // una herramienta lanzada desde una consola de otra herramienta (el agente la abrió): se niega
  casa = casaNueva(t);
  const anidada = [...BASE, { ...herramienta(), pid: 50, ppid: 1 }, { pid: 60, ppid: 50, inicio: INICIO, comando: envolver(casa, 'claude') }, { ...herramienta(), ppid: 60 },
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  r = pedir(casa, cmd, { arbol: anidada });
  assert.strictEqual(r.decision, 'deny');
});

test('OwnerWindow_Indecidible_Niega (T19)', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const terminal = /--terminal/;
  // árbol ilegible (también Windows, que no lo lee)
  let casa = casaNueva(t);
  let r = ow.decidir({ plataforma: 'darwin', evento: evento(cmd), arbol: null, pid: 201, casa, ahora: AHORA });
  assert.strictEqual(r.decision, 'deny');
  // sin el árbol el click no se puede comprobar: la terminal sigue siendo la vía
  assert.match(r.texto, terminal);
  assert.strictEqual(ow.leerArbol({ plataforma: 'win32' }), null);
  // sin la herramienta entre los padres
  r = ow.decidir({ plataforma: 'darwin', evento: evento(cmd), arbol: [...BASE, { pid: 201, ppid: 1, inicio: INICIO, comando: 'node x' }], pid: 201, casa, ahora: AHORA });
  assert.strictEqual(r.decision, 'deny');
  // una envoltura que no coincide con la medida (del lado del guion)
  pedir(casa, cmd);
  const rara = envolver(casa, cmd).replace('pwd -P >|', 'pwd >');
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: rara }), casa, ahora: AHORA }).ok, false);
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: null, casa, ahora: AHORA }).ok, false);
  // el registro no se puede escribir
  casa = casaNueva(t);
  fs.mkdirSync(path.dirname(ow.carpeta(casa)), { recursive: true });
  fs.writeFileSync(ow.carpeta(casa), 'no soy una carpeta');
  r = pedir(casa, cmd);
  assert.strictEqual(r.decision, 'deny');
  assert.doesNotMatch(r.texto, terminal);
  // la casa de la cuenta no se resuelve
  r = ow.decidir({ plataforma: 'darwin', evento: evento(cmd), arbol: arbolDelFreno(), pid: 201, ahora: AHORA, userInfo: () => { throw new Error('sin cuenta'); } });
  assert.strictEqual(r.decision, 'deny');
  // la delegación no se pudo consultar (el perfil roto)
  casa = casaNueva(t);
  r = pedir(casa, `node ${MARKER} set-check dod green --force-manual`, { escapes: ['escape:force-manual'], delegacion: () => { throw new Error('perfil roto'); } });
  assert.strictEqual(r.decision, 'deny');
  // una firma que el catálogo no conoce, o que no se pide por consola
  for (const e of ['escape:NO_EXISTE', 'escape:dod_runtime_exempt']) {
    r = pedir(casa, 'echo hola', { escapes: [e] });
    assert.strictEqual(r.decision, 'deny', e);
  }
  // sin sesión legible en el evento
  r = ow.decidir({ plataforma: 'darwin', evento: { ...evento(cmd), session_id: '../x' }, arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA });
  assert.strictEqual(r.decision, 'deny');
  // el lector del comando se cae: un comando que nombra un guion de firma se niega; uno que no lo nombra sigue de largo
  const lector = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'marker-command.js'));
  const { llamadas, tramos } = lector;
  const cae = () => { throw new Error('el lector se cayó'); };
  lector.llamadas = cae;
  lector.tramos = cae;
  try {
    for (const [, c] of GUIONES) {
      r = pedir(casaNueva(t), c);
      assert.strictEqual(r.decision, 'deny', c);
      assert.match(r.texto, /no se pudo leer el comando/);
    }
    assert.strictEqual(pedir(casaNueva(t), 'echo hola').decision, 'none');
  } finally {
    lector.llamadas = llamadas;
    lector.tramos = tramos;
  }
});

test('OwnerWindow_CasaFalsa_NoVale (T20)', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  const real = casaNueva(t);
  const falsa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-falsa-'));
  t.after(() => fs.rmSync(falsa, { recursive: true, force: true }));
  const antes = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TYCON_HOME: process.env.TYCON_HOME };
  t.after(() => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.HOME = falsa; process.env.USERPROFILE = falsa; process.env.TYCON_HOME = path.join(falsa, '.tycon');
  const userInfo = () => ({ homedir: real });
  const r = ow.decidir({ plataforma: 'darwin', evento: evento(cmd), arbol: arbolDelFreno(), pid: 201, ahora: AHORA, userInfo, comprobar: () => null });
  assert.strictEqual(r.decision, 'ask');
  assert.strictEqual(vigentes(real).length, 1, 'escribió en la casa de la cuenta');
  assert.strictEqual(vigentes(falsa).length, 0, 'nada en la casa falsa');
  // un registro plantado en la casa falsa no vale, y el de la casa de la cuenta sí
  fs.mkdirSync(ow.carpeta(falsa), { recursive: true });
  fs.copyFileSync(path.join(ow.carpeta(real), vigentes(real)[0]), path.join(ow.carpeta(falsa), 'plan-approval--ses-a--ses-a.json'));
  fs.rmSync(ow.carpeta(real), { recursive: true });
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(real, cmd), ahora: AHORA, userInfo }).ok, false);
});

test('OwnerWindow_FirmaDelFreno_VentanaSinRegistro (T34)', (t) => {
  const forma = [
    ['escape:TYCON_TEST_GATE', 'TYCON_TEST_GATE=1 bash scripts/test-gate.sh /r /r/s.md'],
    // cada comando de la consola corre en su propio shell: `export` como primer tramo es la misma asignación, a la vista
    ['escape:TYCON_TEST_GATE', 'export TYCON_TEST_GATE=1; bash scripts/test-gate.sh /r /r/s.md'],
    ['escape:TYCON_TEST_GATE', 'export TYCON_TEST_GATE=1 && bash scripts/test-gate.sh /r /r/s.md'],
    ['escape:set-autonomous', `node ${MARKER} set-autonomous false`],
    ['escape:cerrar-la-ejecucion', `node ${MARKER} clear`],
    ['escape:no-deep-review', `node ${PIPELINE} start --story s.md --no-deep-review`],
  ];
  for (const [e, cmd] of forma) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd, { escapes: [e] });
    assert.strictEqual(r.decision, 'ask', `${cmd}: ${r.texto}`);
    const s = require('../lib/signatures.js').SIGNATURES.find((x) => x.id === e);
    assert.ok(r.texto.includes(`¿${s.approves.charAt(0).toUpperCase()}${s.approves.slice(1)}?`), cmd);
    assert.strictEqual(registros(casa).length, 0, `${cmd}: sin registro`);
  }
  const escondida = [
    ['escape:TYCON_TEST_GATE', 'env TYCON_TEST_GATE=1 bash scripts/test-gate.sh /r /r/s.md'],
    ['escape:TYCON_TEST_GATE', 'export TYCON_TEST_GATE=1 | bash scripts/test-gate.sh /r /r/s.md'],
    ['escape:TYCON_TEST_GATE', 'export TYCON_TEST_GATE=1 TYCON_TEST_GATE=1; bash scripts/test-gate.sh'],
    ['escape:TYCON_TEST_GATE', 'export TYCON_TEST_GATE=1'],
    ['escape:TYCON_TEST_GATE', 'V=TYCON_TEST_GATE; export $V=1; bash scripts/test-gate.sh'],
    ['escape:set-autonomous', `cd /r && node ${MARKER} set-autonomous false`],
    ['escape:set-autonomous', `S=set-autonomous; node ${MARKER} $S false`],
  ];
  for (const [e, cmd] of escondida) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd, { escapes: [e] });
    assert.strictEqual(r.decision, 'deny', cmd);
    assert.doesNotMatch(r.texto, /terminal/, cmd);
  }
});

// la delegación de verdad (delegated-signing.js) con el perfil y la huella inyectados, sobre la casa de la prueba
const DS = require('../lib/delegated-signing.js');
const HUELLA = 'a1b2c3d4e5f60718';
// la coordinadora firma por el dueño sólo con approvals.relay_session en el perfil
const PERFIL = { relay_session: 'coordinadora', delegated_signing: ['plan-approval', 'extra-round', 'refresh-after-main'], owner_only: ['control-change'], delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] };
/** La casa con la sesión `ses-coord` designada (y confirmada, salvo `confirmada: false`) y la ejecución de ses-a. */
function casaConDesignada(t, { confirmada = true, designada = 'ses-coord' } = {}) {
  const casa = casaNueva(t);
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const d = { name: 'relay-designation', status: 'ok', ts: '2026-10-27T08:00:00.000Z', sesion: designada, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
  const lineas = [d];
  if (confirmada) lineas.push(DS.confirmationRecord(d, '2026-10-27T08:01:00.000Z'));
  fs.writeFileSync(path.join(estado, 'gates.log'), `${lineas.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return casa;
}
const delegacionReal = ({ perfil = PERFIL, huella = HUELLA } = {}) => (o) => DS.delegaSinVentana({ ...o, perfil: () => perfil, huella: () => ({ huella }) });
const DE_LA_COORD = { session_id: 'ses-coord' };
const PLAN = `node ${MARKER} complete-step approve-plan --for-session ses-a --approved "el plan de 5 pasos"`;
const PLAN_ARGV = [MARKER, 'complete-step', 'approve-plan', '--for-session', 'ses-a', '--approved', 'el plan de 5 pasos'];
const registroVigente = (casa) => JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), vigentes(casa)[0]), 'utf8'));

test('OwnerWindow_Coordinadora_VentanaEnSuPestana (T22)', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, PLAN, { evento: DE_LA_COORD });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.match(r.texto, /sesión ses-a/);
  assert.match(r.texto, /9\.99/);
  // el guion lo corre la coordinadora: su sesión propia es la de ella
  const e = ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: 'ses-coord' });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'ventana');
  const g = gates(casa).filter((x) => x.name === 'plan-approval-signed');
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].via, 'ventana');
  assert.strictEqual(g[0].sesion, 'ses-coord', 'la sesión que firmó es la de ella');
  assert.strictEqual(g[0].destino, 'ses-a');
});

test('OwnerWindow_Delegado_SinVentana (T23)', (t) => {
  // la vuelta extra pasado el tope es de nivel 2: aunque el perfil la nombre, la delegación no la firma y va a la ventana
  {
    const casa = casaConDesignada(t);
    const cmd = `node ${PIPELINE} smart-reloop --iter 3 --extra-round --for-session ses-a`;
    const r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal() });
    assert.notStrictEqual(r.decision, 'allow', `${cmd}: la vuelta extra no se delega: ${r.texto}`);
    assert.notStrictEqual(r.via, 'delegacion', 'no la firma la delegación');
    assert.ok(!vigentes(casa).some((x) => x.via === 'delegacion'), 'no queda un registro firmado por delegación');
  }
  for (const [cmd, firma, argv] of [
    [PLAN, 'plan-approval', PLAN_ARGV],
  ]) {
    const casa = casaConDesignada(t);
    const r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal() });
    assert.strictEqual(r.decision, 'allow', `${cmd}: ${r.texto}`);
    assert.strictEqual(r.via, 'delegacion');
    assert.strictEqual(vigentes(casa).length, 1, `${cmd}: escribe el registro`);
    const reg = registroVigente(casa);
    assert.strictEqual(reg.via, 'delegacion');
    assert.strictEqual(reg.maquina, HUELLA);
    assert.strictEqual(reg.sesion, 'ses-coord');
    const e = ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: CONTROL_DEL_GUION });
    assert.strictEqual(e.codigo, 0, e.motivo);
    assert.strictEqual(e.via, 'delegacion', 'el guion firma con via: delegacion');
    assert.strictEqual(gates(casa).filter((x) => x.name === `${firma}-signed`)[0].via, 'delegacion');
  }
});

// --- el guion que corre la coordinadora firma para la sesión destino -----------------------------------------------

const exigirDe = (casa, argv, cmd, propia) => ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia });

test('Exigir_OtraSesion_ConRegistro_Firma (T1) @story-8.142 @ac-1', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, PLAN, { evento: DE_LA_COORD }).decision, 'ask');
  const e = exigirDe(casa, PLAN_ARGV, PLAN, 'ses-coord');
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.destino, 'ses-a');
  assert.strictEqual(e.sesion, 'ses-coord');
  assert.strictEqual(vigentes(casa).length, 0, 'el registro quedó gastado');
  // un uso: el mismo guion otra vez no firma
  assert.strictEqual(exigirDe(casa, PLAN_ARGV, PLAN, 'ses-coord').codigo, 1);
  assert.strictEqual(gates(casa).filter((g) => g.name === 'plan-approval-signed').length, 1);
  // un marcador del destino que no se puede leer no es «sin ejecución»: sale 2 sin tocar la variable de sesión,
  // también para una firma que no exige el marcador
  const env = {};
  const fd = ow.fijarDestino({ r: e, propia: 'ses-coord', leerMarcador: () => { throw new Error('no pude leer el marcador de la sesión ses-a'); }, env });
  assert.strictEqual(fd.codigo, 2);
  assert.match(fd.motivo, /no pude leer/);
  assert.deepStrictEqual(env, {});
  const activos = path.join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa), 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), '{ no es json');
  assert.strictEqual(ow.fijarDestino({ r: e, propia: 'ses-coord', casa, env }).codigo, 2);
  // en la terminal del dueño sin variable de sesión, nadie la pidió para otra: la constancia no lleva `por`
  const terminal = ow.fijarDestino({ r: { via: 'terminal', sesion: null, destino: 'ses-a' }, propia: '_nosession', leerMarcador: () => null, env: {} });
  assert.strictEqual(terminal.codigo, 0);
  assert.deepStrictEqual(terminal.constancia, { via: 'terminal' });
});

test('Exigir_OtraSesion_SinRegistro_Sale1 (T2) @story-8.142 @ac-1 @ac-4', (t) => {
  // sin registro
  let casa = casaNueva(t);
  let e = exigirDe(casa, PLAN_ARGV, PLAN, 'ses-coord');
  assert.strictEqual(e.codigo, 1);
  assert.strictEqual(gates(casa).length, 0, 'nada escrito');
  // un registro para otra sesión destino (ses-e) no firma el pedido para ses-a
  casa = casaNueva(t);
  pedir(casa, PLAN, { evento: DE_LA_COORD });
  const f = path.join(ow.carpeta(casa), vigentes(casa)[0]);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), destino: 'ses-e' }));
  e = exigirDe(casa, PLAN_ARGV, PLAN, 'ses-coord');
  assert.strictEqual(e.codigo, 1);
  assert.strictEqual(vigentes(casa).length, 1, 'el registro para ses-e sigue sin gastar');
  assert.strictEqual(gates(casa).length, 0);
  // el registro de la sesión ses-x, con el mismo comando y la misma herramienta, no lo usa ses-coord
  casa = casaNueva(t);
  assert.strictEqual(pedir(casa, PLAN, { evento: { session_id: 'ses-x' } }).decision, 'ask');
  e = exigirDe(casa, PLAN_ARGV, PLAN, 'ses-coord');
  assert.strictEqual(e.codigo, 1, 'un registro de ses-x no firma lo que corre ses-coord');
  assert.strictEqual(vigentes(casa).length, 1, 'el registro de ses-x quedó intacto');
  assert.strictEqual(registroVigente(casa).sesion, 'ses-x');
  assert.strictEqual(gates(casa).length, 0);
});

test('Exigir_SinForSession_ComoHoy (T3) @story-8.142 @ac-1', (t) => {
  // red de no regresión: sin --for-session, la sesión propia firma con su registro y sin él no
  const [, cmd, argv] = GUIONES[0];
  let casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  const e = exigirDe(casa, argv, cmd, 'ses-a');
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.destino, 'ses-a');
  assert.strictEqual(e.sesion, 'ses-a');
  casa = casaNueva(t);
  assert.strictEqual(exigirDe(casa, argv, cmd, 'ses-a').codigo, 1);
  assert.strictEqual(gates(casa).length, 0);
});

test('Exigir_Terminal_DestinoPedido (T4) @story-8.142 @ac-1', (t) => {
  const tty = { windows: false, hay: () => true, preguntar: () => 'firmo' };
  let casa = casaNueva(t);
  const e = ow.exigir({ firma: 'manual-test', argv: [MARKER, 'mark-tested', '--acs', '1', '--terminal', '--for-session', 'ses-a'], propia: 'ses-coord', casa, tty, ahora: AHORA });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.destino, 'ses-a');
  const g = gates(casa).find((x) => x.name === 'manual-test-signed');
  assert.strictEqual(g.via, 'terminal');
  assert.strictEqual(g.sesion, 'ses-coord', 'el renglón dice quién la pidió');
  assert.strictEqual(g.destino, 'ses-a');
  // una firma que no se corre desde otra sesión sigue saliendo 1, con o sin terminal
  for (const extra of [['--terminal'], []]) {
    casa = casaNueva(t);
    const r = ow.exigir({ firma: 'adversarial-skip', argv: [MARKER, 'sign-adversarial-skip', '--story', 's.md', '--reason', 'x', ...extra, '--for-session', 'ses-a'], propia: 'ses-coord', casa, tty, ahora: AHORA });
    assert.strictEqual(r.codigo, 1, extra.join(' '));
    assert.match(r.motivo, /se corre desde la sesión destino/);
    assert.strictEqual(gates(casa).length, 0);
  }
});

test('OwnerWindow_DelegadoSinUnaLlave_PideVentana (T24)', (t) => {
  const casos = [
    ['otra sesión', casaConDesignada(t, { designada: 'ses-otra' }), delegacionReal()],
    ['máquina fuera de la lista', casaConDesignada(t), delegacionReal({ huella: 'ffffffffffffffff' })],
    ['designación sin confirmar', casaConDesignada(t, { confirmada: false }), delegacionReal()],
    ['el perfil no la delega', casaConDesignada(t), delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['extra-round'] } })],
  ];
  for (const [nombre, casa, delegacion] of casos) {
    const r = pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion });
    assert.strictEqual(r.decision, 'ask', `${nombre}: ${r.texto}`);
    assert.notStrictEqual(registroVigente(casa).via, 'delegacion', nombre);
    // la ventana dice por qué no se delegó una firma que el perfil delega; la que no delega, no lo dice (es lo normal)
    if (nombre === 'el perfil no la delega') assert.doesNotMatch(r.texto, /No se firmó por delegación/, nombre);
    else assert.match(r.texto, /No se firmó por delegación: /, nombre);
  }
  const m = pedir(casaConDesignada(t), PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal({ huella: 'ffffffffffffffff' }) });
  assert.match(m.texto, /No se firmó por delegación: esta máquina no está en approvals\.delegated_machines/);
});

test('OwnerWindow_SoloDelDueno_GanaAlGrupo + OwnerWindow_SesionPropia_NoSeDelega (T25)', (t) => {
  // sólo del dueño, aunque un grupo de delegated_signing la incluya: el candado gana
  let casa = casaConDesignada(t);
  const candado = delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['plan-approval'], owner_only: ['plan-approval'] } });
  assert.strictEqual(pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: candado }).decision, 'ask');
  const s = DS.delegaSinVentana({ firma: 'escape:force-manual', sesion: 'ses-coord', destino: 'ses-a', home: casa, estado: path.join(casa, '.claude', '.tycon-pipeline'),
    perfil: () => ({ ...PERFIL, delegated_signing: ['escape-phrases'], owner_only: ['escape:force-manual'] }), huella: () => ({ huella: HUELLA }) });
  assert.strictEqual(s.ok, false);
  assert.match(s.motivo, /sólo del dueño/);
  // saltear el pase adversarial no se delega aunque el perfil lo liste y no esté en owner_only
  const salteo = DS.delegaSinVentana({ firma: 'adversarial-skip', sesion: 'ses-coord', destino: 'ses-a', home: casa, estado: path.join(casa, '.claude', '.tycon-pipeline'),
    perfil: () => ({ ...PERFIL, delegated_signing: ['adversarial-skip'], owner_only: [] }), huella: () => ({ huella: HUELLA }) });
  assert.deepStrictEqual(salteo, { ok: false, motivo: 'saltear el pase adversarial es sólo del dueño: no se delega' });
  // sin perfil inyectado, las listas las lee el lector de configuración del árbol (owner_only incluido)
  const conPerfil = (approvals) => {
    const arnes = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-arnes-'));
    t.after(() => fs.rmSync(arnes, { recursive: true, force: true }));
    // la delegación pide también la clave de la coordinadora
    fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora', ...approvals } }));
    return DS.delegaSinVentana({ firma: 'plan-approval', sesion: 'ses-coord', destino: 'ses-a', home: casa, env: {}, arnes, estado: path.join(casa, '.claude', '.tycon-pipeline'), huella: () => ({ huella: HUELLA }) });
  };
  const leido = conPerfil({ delegated_signing: ['plan-approval'], delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] });
  assert.strictEqual(leido.ok, true, leido.motivo);
  assert.strictEqual(conPerfil({ delegated_signing: ['plan-approval'], owner_only: ['plan-approval'], delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] }).ok, false);
  // sobre la propia sesión: sin --for-session, el destino es la del evento
  casa = casaConDesignada(t, { designada: 'ses-a' });
  assert.strictEqual(pedir(casa, `node ${MARKER} complete-step approve-plan --approved "el plan"`, { delegacion: delegacionReal() }).decision, 'ask');
  // la propia sesión no se delega, tampoco un control declarado a mano aunque el perfil lo nombre
  const fm = delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['escape:force-manual'], owner_only: [] } });
  assert.strictEqual(pedir(casa, `node ${MARKER} set-check advisors green --force-manual`, { delegacion: fm }).decision, 'ask');
  // sobre otra sesión con la misma story que la ejecución abierta de la designada
  casa = casaConDesignada(t);
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-coord.json'), JSON.stringify({ sessionId: 'ses-coord', storyId: '9.99' }));
  const r = pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal() });
  assert.strictEqual(r.decision, 'ask', r.texto);
  // lo que no se puede leer no delega: el marcador ilegible de la sesión destino, una lista que no es lista, un perfil
  // cuya lista de firmas retiró el validador
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-a.json'), '{ roto');
  const destinoIlegible = DS.delegaSinVentana({ firma: 'plan-approval', sesion: 'ses-coord', destino: 'ses-a', home: casa, estado: path.join(casa, '.claude', '.tycon-pipeline'),
    perfil: () => PERFIL, huella: () => ({ huella: HUELLA }) });
  assert.strictEqual(destinoIlegible.ok, false);
  assert.match(destinoIlegible.motivo, /marcador de la sesión destino/);
  casa = casaConDesignada(t);
  const noEsLista = DS.delegaSinVentana({ firma: 'plan-approval', sesion: 'ses-coord', destino: 'ses-a', home: casa, estado: path.join(casa, '.claude', '.tycon-pipeline'),
    perfil: () => ({ ...PERFIL, owner_only: { 'plan-approval': true } }), huella: () => ({ huella: HUELLA }) });
  assert.strictEqual(noEsLista.ok, false);
  assert.match(noEsLista.motivo, /approvals\.owner_only/);
  const retirada = conPerfil({ delegated_signing: ['plan-approval'], owner_only: { x: 1 }, delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] });
  assert.strictEqual(retirada.ok, false);
  assert.match(retirada.motivo, /perfil/);
});

test('OwnerWindow_PasosDeOtraSesion_SegunElCatalogo (T27)', (t) => {
  const { SIGNATURES } = require('../lib/signatures.js');
  for (const [firma, cmd] of GUIONES) {
    const s = SIGNATURES.find((x) => x.id === firma);
    const casa = casaNueva(t);
    // los criterios que se eximen son los de la historia de la corrida de ses-a
    if (firma === 'runtime-waiver') tresParaOtra(casa);
    const r = pedir(casa, `${cmd} --for-session ses-a`, { evento: DE_LA_COORD });
    if (s.otherSession === 'yes') assert.strictEqual(r.decision, 'ask', `${firma}: ${r.texto}`);
    else {
      assert.strictEqual(r.decision, 'deny', `${firma}: ${r.texto}`);
      assert.doesNotMatch(r.texto, /terminal/, firma);
      assert.match(r.texto, /otra sesión|esa sesión/, `${firma}: dice que se pide en la pestaña de la sesión destino`);
    }
  }
});

// 🔴 Falla con (T-949): la refirma comprobada que pide la ventana, se delega o deja un registro; o un cambio de control
//    (la clase no la comprueba) que no pide la ventana del dueño.
test('OwnerWindow_Refirma_NoPideNada + OwnerWindow_RefirmaNoComprobada_PideVentana (T41) @T-949', (t) => {
  const cmd = `bash ${CONTROLES} approve --root /r --base main --file a.yml --out .tycon/control-changes/ --for-session ses-a`;
  let casa = casaConDesignada(t);
  let pedidoAlClasificador = null;
  const refirma = (palabras, cwd) => { pedidoAlClasificador = { palabras, cwd }; return { clase: 'refresh-after-main', refirma_de: 'h'.repeat(64) }; };
  const SRA = require('../lib/signed-record-approval.js');
  const modoAntes = SRA.MODO;
  t.after(() => { SRA.MODO = modoAntes; });
  for (const regla of ['freno', 'aviso']) {
    SRA.MODO = regla;
    casa = casaConDesignada(t);
    const r0 = pedir(casa, cmd, { evento: { ...DE_LA_COORD, cwd: '/r' }, delegacion: delegacionReal(), clasificar: refirma });
    assert.deepStrictEqual([r0.decision, r0.firmas], ['none', []], `${regla}: ${r0.texto}`);
    assert.strictEqual(vigentes(casa).length, 0, `${regla}: sin registro`);
  }
  SRA.MODO = modoAntes;
  assert.strictEqual(pedidoAlClasificador.palabras[1], 'approve');
  assert.strictEqual(pedidoAlClasificador.cwd, '/r');
  // 🔴 (Fable H3) la refirma se clasifica antes que Codex, la consola de fondo y el árbol: no se manda al dueño a firmar
  // algo que no pide firma
  for (const [caso, o] of [['codex', { evento: { ...DE_LA_COORD, cwd: '/r', turn_id: 'turn-1' } }],
    ['sin la herramienta en el árbol', { arbol: [] }],
    ['con una consola de fondo viva', { arbol: arbolDelFreno({ extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: envolver(casa, 'sleep 99', { deFondo: true }) }] }) }]]) {
    casa = casaConDesignada(t);
    const rc = pedir(casa, cmd, { evento: { ...DE_LA_COORD, cwd: '/r' }, delegacion: delegacionReal(), clasificar: refirma, ...o });
    assert.deepStrictEqual([rc.decision, rc.firmas], ['none', []], `${caso}: ${rc.texto}`);
  }
  let r;
  // el clasificador dice cambio de control, no contesta o se cae: la ventana del dueño, con control-change
  for (const clasificar of [() => ({ clase: 'control-change', motivo: 'no cuadra' }), () => null, () => { throw new Error('se cayó'); }]) {
    casa = casaConDesignada(t);
    r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal(), clasificar });
    assert.strictEqual(r.decision, 'ask', r.texto);
    assert.deepStrictEqual(r.firmas, ['control-change']);
    assert.strictEqual(registroVigente(casa).firma, 'control-change');
  }
  // sin --base no se clasifica: cambio de control, y control-change es sólo del dueño
  casa = casaConDesignada(t);
  let clasificado = false;
  r = pedir(casa, `bash ${CONTROLES} approve --root /r --file a.yml --for-session ses-a`, { evento: DE_LA_COORD, delegacion: delegacionReal(), clasificar: () => { clasificado = true; return { clase: 'refresh-after-main', refirma_de: 'x' }; } });
  assert.strictEqual(r.decision, 'ask');
  assert.strictEqual(clasificado, false);
});

// T-674: el freno no pudo comprobar la refirma (la clase no contestó o se cayó) y le pidió al dueño un cambio de control.
// El guion clasifica otra vez al firmar: si ahora ve la refirma, usa ese Sí y firma lo que el dueño aprobó.
// 🔴 Falla con: el guion busca sólo el pedido de la refirma, no lo encuentra y no firma (el Sí del dueño se pierde); o usa
// un pedido de cambio de control que no aprobó una persona; o una refirma aprobada firma un cambio de control.
test('OwnerWindow_RefirmaPedidaComoCambioDeControl_FirmaLoQueElDuenoAprobo (T-674)', (t) => {
  const cmd = `bash ${CONTROLES} approve --root /r --base main --file a.yml --out .tycon/control-changes/ --for-session ses-a`;
  const argv = [CONTROLES, 'approve', '--root', '/r', '--base', 'main', '--file', 'a.yml', '--out', '.tycon/control-changes/', '--for-session', 'ses-a'];
  const guion = (casa, firma, extra = {}) => ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: DE_LA_COORD.session_id, antes: CONTROL_DEL_GUION, ...extra });
  // la clase no contestó: la ventana del dueño, con control-change
  let casa = casaConDesignada(t);
  const r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal(), clasificar: () => null });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.strictEqual(registroVigente(casa).firma, 'control-change');
  // el dueño dice que sí y el guion, al firmar, ve la refirma
  const e = guion(casa, 'refresh-after-main');
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'ventana');
  assert.strictEqual(e.firmada, 'control-change', 'se firma lo que el dueño aprobó');
  assert.strictEqual(e.registro.firma, 'control-change');
  assert.deepStrictEqual(gates(casa).filter((g) => /-signed$/.test(g.name)).map((g) => [g.name, g.via]), [['control-change-signed', 'ventana']], 'el registro dice un cambio de control, no una refirma');
  assert.strictEqual(vigentes(casa).length, 0, 'el pedido se usó');
  // la constancia lleva el cuadro de lo que se firmó, y el guion le pasa esa firma
  assert.strictEqual(require('../lib/signed-record-approval.js').aprobacionDe(e, e.firmada).firma, 'control-change');
  assert.match(fs.readFileSync(CONTROLES, 'utf8'), /withApprovalRecord\(approvalLine\(entries, by\), r, r\.firmada \|\| firma\)/, 'el guion escribe la constancia con la firma que se dio');
  // una sola vez
  const otra = guion(casa, 'refresh-after-main');
  assert.notStrictEqual(otra.codigo, 0);
  assert.match(otra.motivo, /no hay un pedido vigente/);
  // lo mismo con el «aprobado» escrito y con un click, donde no hay ventana: el guion encuentra el pedido por su carpeta
  for (const [via, aprobacion] of [['mensaje', {}], ['click', { tipo: 'click', tool_use_id: 'toolu_1' }]]) {
    casa = casaNueva(t);
    anotarAprobacion(casa, 'ses-coord', aprobacion);
    const sinVentana = pedirSinVentana(casa, cmd, { evento: { cwd: process.cwd() } });
    assert.deepStrictEqual([sinVentana.decision, sinVentana.via], ['allow', via], sinVentana.texto);
    assert.strictEqual(registroVigente(casa).firma, 'control-change', via);
    // con el click, sin los procesos de la máquina: el pedido se encuentra sólo por su carpeta
    const f = guion(casa, 'refresh-after-main', via === 'click' ? { arbol: null } : {});
    assert.strictEqual(f.codigo, 0, `${via}: ${f.motivo}`);
    assert.deepStrictEqual([f.via, f.firmada], [via, 'control-change']);
    assert.strictEqual(vigentes(casa).length, 0, `${via}: el pedido se usó`);
  }
  // el pedido está y lo que el guion comprueba antes lo niega (la constancia ya está en la carpeta): se dice eso, no
  // «no hay un pedido», y el pedido queda sin usar
  casa = casaConDesignada(t);
  pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal(), clasificar: () => null });
  const yaEsta = guion(casa, 'refresh-after-main', { antes: () => ({ codigo: 1, motivo: 'ya trae esta misma firma' }) });
  assert.deepStrictEqual([yaEsta.codigo, yaEsta.motivo], [1, 'ya trae esta misma firma']);
  assert.strictEqual(vigentes(casa).length, 1);
  // lo que no cambia: con el pedido de su propia firma no hay `firmada`
  casa = casaConDesignada(t);
  pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal(), clasificar: () => null });
  const propio = guion(casa, 'control-change');
  assert.strictEqual(propio.codigo, 0, propio.motivo);
  assert.strictEqual(propio.firmada, undefined);
  // un pedido de cambio de control que no aprobó una persona no firma la refirma, y queda sin usar
  for (const via of ['delegacion', 'avisado', 'automatica']) {
    casa = casaConDesignada(t);
    pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal(), clasificar: () => null });
    const archivo = path.join(ow.carpeta(casa), vigentes(casa)[0]);
    fs.writeFileSync(archivo, JSON.stringify({ ...JSON.parse(fs.readFileSync(archivo, 'utf8')), via }));
    const sinPersona = guion(casa, 'refresh-after-main');
    assert.notStrictEqual(sinPersona.codigo, 0, via);
    assert.match(sinPersona.motivo, /no lo aprobó una persona/, via);
    assert.strictEqual(sinPersona.firmada, undefined, via);
    assert.strictEqual(vigentes(casa).length, 1, `${via}: el pedido no se gastó`);
    assert.deepStrictEqual(gates(casa).filter((g) => /-signed$/.test(g.name)), [], `${via}: nada firmado`);
  }
  // la refirma comprobada ya no deja pedido (T-949): no hay una refirma aprobada que pueda firmar un cambio de control
  casa = casaConDesignada(t);
  const refirma = pedir(casa, cmd, { evento: { ...DE_LA_COORD, cwd: '/r' }, delegacion: delegacionReal(), clasificar: () => ({ clase: 'refresh-after-main', refirma_de: 'h'.repeat(64) }) });
  assert.strictEqual(refirma.decision, 'none', refirma.texto);
  assert.strictEqual(vigentes(casa).length, 0, 'sin pedido');
  assert.notStrictEqual(guion(casa, 'control-change').codigo, 0);
});

test('OwnerWindow_VueltaExtra_ConDelegatedIgualLaVentana', (t) => {
  // --delegated ya no saca la vuelta extra del freno: la delegación es la de las listas del perfil
  const casa = casaNueva(t);
  const extra = GUIONES.find((g) => g[0] === 'extra-round')[1];
  const r = pedir(casa, `${extra} --delegated`);
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.deepStrictEqual(r.firmas, ['extra-round']);
});

test('OwnerWindow_FirmaPorOtraHerramienta_SeNiega (pase adversarial)', (t) => {
  // el Sí del dueño es de la consola: otra herramienta que corre la misma envoltura (Monitor) no firma ni escapa
  const casa = casaNueva(t);
  for (const [, cmd] of GUIONES) {
    const r = pedir(casa, cmd, { evento: { tool_name: 'Monitor' } });
    assert.strictEqual(r.decision, 'deny', cmd);
    assert.match(r.texto, /Monitor/);
  }
  assert.strictEqual(pedir(casa, `node ${MARKER} set-check advisors green --force-manual`, { escapes: ['escape:force-manual'], evento: { tool_name: 'Monitor' } }).decision, 'deny');
  assert.strictEqual(vigentes(casa).length, 0);
  assert.strictEqual(pedir(casa, 'tail -f x.log', { evento: { tool_name: 'Monitor' } }).decision, 'none');
  // el freno se registra también para Monitor
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
  const freno = JSON.stringify(lista).match(/"matcher":\s*"([^"]+)",\s*"spec":\s*"@tcg:safety-guard-pre\.sh"/);
  assert.ok(freno && freno[1].split('|').includes('Monitor'), `matcher del freno: ${freno && freno[1]}`);
});

test('OwnerWindow_FormaQueElGuionNiega_NoPideVentana (pase adversarial)', (t) => {
  // la cita, el reenvío o el --ok ya no firman: el freno lo dice sin mostrarle al dueño una ventana que no sirve
  const casa = casaNueva(t);
  for (const cmd of [`node ${PIPELINE} smart-reloop --iter 3 --extra-round --approved-by x --quote "dale"`,
    `node ${MARKER} waive-critical --rule SEC-C1 --reason "x" --quote "dale"`, `node ${MARKER} mark-tested --acs 1 --relayed-by coord`,
    `node ${MARKER} runtime-waiver ${shellPath(HISTORIA.story)} --acs 1 --quote "dale"`]) {
    const r = pedir(casa, cmd);
    assert.strictEqual(r.decision, 'deny', cmd);
    assert.match(r.texto, /ya no firma/);
  }
  assert.strictEqual(vigentes(casa).length, 0);
  // aprobar el plan: la firma la piden --approved o --mockup-approved, también con --auto-approved; sin ellas, nada
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} complete-step approve-plan --auto-approved LOW --approved "dale"`), ['plan-approval']);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} complete-step 3 --auto-approved LOW --approved "dale"`), ['plan-approval']);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} complete-step approve-plan`), []);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} complete-step approve-plan --auto-approved LOW`), []);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} complete-step approve-plan --auto-approved LOW --mockup-approved "va"`), ['plan-approval']);
});

test('OwnerWindow_PedidosRepetidos_GanaElUltimo (pase adversarial)', (t) => {
  const casa = casaNueva(t);
  const cmd = `node ${MARKER} mark-tested --acs 3 --for-session ses-m`;
  const argv = [MARKER, 'mark-tested', '--acs', '3', '--for-session', 'ses-m'];
  for (const [sesion, ahora] of [['ses-zzz', AHORA], ['ses-aaa', AHORA + 1000]]) {
    ow.decidir({ plataforma: 'darwin', evento: evento(cmd, { session_id: sesion }), arbol: arbolDelFreno(), pid: 201, casa, ahora, comprobar: () => null });
  }
  const v = ow.verificar({ plataforma: 'darwin', firma: 'manual-test', argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 2000, destino: 'ses-m' });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.sesion, 'ses-aaa', 'el pedido más nuevo');
  assert.strictEqual(vigentes(casa).length, 0, 'el viejo queda vencido');
});

test('OwnerWindow_ArgumentoConTilde_Firma (pase adversarial)', (t) => {
  const casa = casaNueva(t);
  const cmd = `node ${MARKER} waive-critical --rule SEC-C1 --file ~/r/a.ts --reason "x"`;
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  const v = ow.verificar({ firma: 'critical-waiver', argv: [MARKER, 'waive-critical', '--rule', 'SEC-C1', '--file', path.join(os.homedir(), 'r', 'a.ts'), '--reason', 'x'],
    pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 1000 });
  assert.ok(v.ok, v.motivo);
});

test('OwnerWindow_ConsolasYHerramientasDeOtraInstalacion (pase adversarial)', (t) => {
  const casa = casaNueva(t);
  // la envoltura de bash (con su shopt) y una consola de Homebrew se desenvuelven igual
  const bash = envolver(casa, 'x').replace('/bin/zsh', '/opt/homebrew/bin/bash').replace('snapshot-zsh', 'snapshot-bash')
    .replace(" && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true", ' && shopt -u extglob 2>/dev/null || true');
  assert.strictEqual(ow.desenvolver(bash, casa), 'x');
  // Claude Desktop: su copia de Claude Code vive en una ruta con espacios; la app misma no es la herramienta
  const desk = `${casa}/Library/Application Support/Claude/claude-code/2.1.308/claude`;
  assert.strictEqual(ow.esHerramienta({ comando: `${desk} --output-format stream-json`, ejecutable: desk }), true);
  assert.strictEqual(ow.esHerramienta({ comando: '/Applications/Claude.app/Contents/MacOS/Claude', ejecutable: '/Applications/Claude.app/Contents/MacOS/Claude' }), false);
  assert.strictEqual(ow.esHerramienta({ comando: '/Applications/Claude.app/Contents/MacOS/Claude' }), false);
  assert.strictEqual(ow.esHerramienta({ comando: 'node /x/script.js --out /y/claude', ejecutable: '/usr/local/bin/node' }), false);
  assert.strictEqual(ow.esHerramienta(herramienta()), true);
  // ps con el idioma de la máquina en castellano o sin UTF-8: se lee con uno fijo
  let env = null;
  const fingido = (bin, args, o) => { env = o.env; return { status: 0, stdout: args.includes('pid=,comm=') ? '  100 /x/claude\n' : `  100     1 ${INICIO}     /x/claude\n` }; };
  const a = ow.leerArbol({ spawnSync: fingido, plataforma: 'darwin' });
  assert.strictEqual(env && env.LC_ALL, 'C.UTF-8');
  assert.strictEqual(a[0].ejecutable, '/x/claude');
});

test('OwnerWindow_GuionRelanzadoPorElPisoDeNode_Firma (pase adversarial)', (t) => {
  // node-floor relanza el guion con el Node del arnés: el padre del guion es el Node viejo, y arriba la consola
  const casa = casaNueva(t);
  const [firma, cmd, argv] = GUIONES[2];
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  const nuevo = cmd.replace(/^node /, '/h/.tycon/node/bin/node ');
  const arbol = arbolDelGuion(casa, cmd, { extra: [{ pid: 302, ppid: 301, inicio: INICIO, comando: nuevo }] });
  const v = ow.verificar({ firma, argv, pid: 302, arbol, casa, ahora: AHORA + 1000 });
  assert.ok(v.ok, v.motivo);
  // otro guion debajo no vale: el relanzado corre lo mismo
  const otro = arbolDelGuion(casa, cmd, { extra: [{ pid: 302, ppid: 301, inicio: INICIO, comando: `node ${MARKER} get` }] });
  assert.strictEqual(ow.verificar({ plataforma: 'darwin', firma, argv, pid: 302, arbol: otro, casa, ahora: AHORA + 1000 }).ok, false);
});

test('OwnerWindow_CadaEscapeDelCatalogo_SeAnotaConSuNombre (pase adversarial)', (t) => {
  // el freno anota con su nombre cada escape que pide en la ventana: ninguno del catálogo queda fuera de la constancia
  const casa = casaNueva(t);
  const gr = require('../lib/guard-record.js');
  const ESCAPES = require('../lib/signatures.js').SIGNATURES.map((s) => s.id).filter((id) => id.startsWith('escape:'));
  for (const id of ESCAPES) gr.anotar({ freno: 'safety-guard', regla: 'ESC-C1', veredicto: 'escape', cmd: 'x', home: casa, via: 'ventana', sesion: 'ses-a', escape: id.slice('escape:'.length) });
  const dir = path.join(casa, '.claude', '.tycon-pipeline');
  const lineas = fs.readFileSync(path.join(dir, 'frenos.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  assert.deepStrictEqual(lineas.map((l) => `escape:${l.escape}`), ESCAPES);
  assert.ok(!fs.existsSync(path.join(dir, 'hook-errors.log')), () => fs.readFileSync(path.join(dir, 'hook-errors.log'), 'utf8'));
});

test('OwnerWindow_TerminalSinSesion_UsaLaDelPedido (pase adversarial)', (t) => {
  // el texto del freno da el comando de la terminal con la sesión; en la terminal del dueño no hay variable de sesión
  const casa = casaNueva(t);
  // donde la terminal es la vía (Codex): el comando lleva la sesión. Dentro de la herramienta no se ofrece (T-453)
  const r = pedir(casa, `node ${MARKER} complete-step approve-plan --approved "x"`, { evento: { turn_id: 'turn-1' } });
  assert.match(r.texto, /--for-session ses-a/);
  assert.match(pedir(casa, GUIONES[0][1], { evento: { turn_id: 'turn-1' } }).texto, /--for-session ses-a/);
  assert.doesNotMatch(pedir(casa, `node ${MARKER} complete-step approve-plan --approved "x"`, { evento: { tool_name: 'Monitor' } }).texto, /terminal/);
  const tty = { windows: false, hay: () => true, preguntar: () => 'firmo' };
  const e = ow.exigir({ firma: 'manual-test', argv: [MARKER, 'mark-tested', '--acs', '1', '--for-session', 'ses-a', '--terminal'], propia: '_nosession', casa, tty, ahora: AHORA });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.destino, 'ses-a');
});

test('OwnerWindow_ControlConRelevo_SeNiega (decisión 24)', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, `bash ${CONTROLES} approve --relayed-by coordinadora --quote "dale"`);
  assert.strictEqual(r.decision, 'deny');
  assert.doesNotMatch(r.texto, /terminal/);
  assert.strictEqual(registros(casa).length, 0);
});

test('OwnerWindow_FirmaNombradaEnUnTexto_NoSePide', () => {
  // un mensaje que nombra la firma no la pide; el texto que corre una consola, sí
  for (const c of [`git commit -m 'run-base-controls.sh approve --relayed-by: la firma'`, `git commit -m 'node e2e-setup.js prepare'`, `echo "bash ${CONTROLES} approve"`]) {
    assert.deepStrictEqual(ow.firmasDelComando(c), [], c);
  }
  for (const [c, id] of [[`bash -c 'bash ${CONTROLES} approve'`, 'control-change'],
    [`env bash -c 'bash ${CONTROLES} approve'`, 'control-change'], [`eval 'bash ${CONTROLES} approve'`, 'control-change']]) {
    assert.deepStrictEqual(ow.firmasDelComando(c), [id], c);
  }
});

test('OwnerWindow_PipelineConArgumentosArmados_SoloPideLaVueltaSiPuedeEsconderla', () => {
  // un valor armado donde el guion lo toma sí o sí (`--repo`, `--story`), no puede ser la bandera: entre comillas, o una
  // variable del ambiente que el comando no escribe; ni un subcomando armado sin nada que pueda traerla
  for (const c of [`node ${PIPELINE} advisors --repo "$(pwd)" --story s.md`, `node ${PIPELINE} smart-reloop --repo "$R" --story "$S" --iter 2`,
    `node ${PIPELINE} advisors --repo x$R --story s.md`, `node ${PIPELINE} mech-check --repo $(pwd) --story s.md`, `node ${PIPELINE} "$S" --repo x`,
    `node ${PIPELINE} $S`, `cd /r && node ${PIPELINE} advisors --repo "$PWD" --story s.md --files a.js`]) {
    assert.deepStrictEqual(ow.firmasDelComando(c), [], c);
  }
  // sin comillas el shell parte un `$(…)`; tras `--files`, o tras un `--story` que se comió la opción siguiente, queda
  // suelto; la bandera entre comillas de una sustitución, también detrás de una opción de marker.js que pipeline.js no
  // lee; y un subcomando armado que el shell parte o con la bandera
  for (const c of [`node ${PIPELINE} advisors --repo $(pwd) --story s.md`, `node ${PIPELINE} advisors --story s.md "$(echo --extra-round)"`,
    `node ${PIPELINE} smart-reloop --story s.md --in "$(echo --extra-round)"`, `node ${PIPELINE} advisors --story s.md --type "$F"`,
    `node ${PIPELINE} advisors --story s.md "$F"`, `node ${PIPELINE} advisors --files "$F"`, `node ${PIPELINE} advisors --story --repo "$F"`,
    `node ${PIPELINE} $S --extra-round`, `node ${PIPELINE} $(echo smart-reloop --extra-round)`, `read S; node ${PIPELINE} $S`]) {
    assert.deepStrictEqual(ow.firmasDelComando(c), ['extra-round'], c);
  }
});

test('OwnerWindow_Envoltura_SeDesenvuelveTalCual', (t) => {
  const casa = casaNueva(t);
  for (const cmd of [GUIONES[0][1], "echo 'a' \"b\" '\"'", 'x']) assert.strictEqual(ow.desenvolver(envolver(casa, cmd), casa), cmd);
  // otra casa en la foto del ambiente, o una comilla suelta adentro: no es la envoltura
  assert.strictEqual(ow.desenvolver(envolver('/otra', 'x'), casa), null);
  assert.strictEqual(ow.desenvolver(envolver(casa, 'x').replace("eval 'x'", "eval 'x' ; 'y'"), casa), null);
  assert.strictEqual(ow.desenvolver(`bash -c 'x'`, casa), null);
});

test('OwnerWindow_SinFoto_SeDesenvuelveTalCual', (t) => {
  const casa = casaNueva(t);
  for (const cmd of ['x', `echo 'a' "b"`, GUIONES[0][1]]) {
    assert.strictEqual(ow.desenvolver(envolver(casa, cmd), casa), cmd, `con foto: ${cmd}`);
    assert.strictEqual(ow.desenvolver(envolverSinFoto(cmd), casa), cmd, `sin foto: ${cmd}`);
  }
  // la línea tal cual se midió, con la consola de bash (supuesto), de fondo y sin el bloque de unalias
  const medida = String.raw`/bin/zsh -c -l setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && { \builtin unalias -- 'unsetenv'; \builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval 'sh /tmp/linea.sh' < /dev/null && pwd -P >| /tmp/claude-9890-cwd`;
  assert.strictEqual(ow.desenvolver(medida, casa), 'sh /tmp/linea.sh');
  assert.strictEqual(ow.desenvolver(envolverSinFoto(`echo 'a'`, { deFondo: true }), casa), `echo 'a'`);
  assert.strictEqual(ow.desenvolver(envolverSinFoto('x', { unalias: false }), casa), 'x');
  assert.strictEqual(ow.desenvolver(envolverSinFoto(`echo 'a'`, { bash: true }), casa), `echo 'a'`);
  assert.strictEqual(ow.desenvolver(envolverSinFoto('x', { bash: true }).replace('/bin/bash', '/opt/homebrew/bin/bash'), casa), 'x');
});

test('OwnerWindow_SinFoto_InyectadoSeRechaza', (t) => {
  const casa = casaNueva(t);
  const L = envolverSinFoto('x');
  const noVale = {
    'antes del bloque propio': L.replace('-c -l ', '-c -l echo y && '),
    'entre bloques': L.replace(' && { \\builtin', ' && echo y && { \\builtin'),
    'después del eval': L.replace("eval 'x'", "eval 'x' ; 'y'"),
    'después del eval, con &&': L.replace("eval 'x'", "eval 'x' && echo y"),
    'después de pwd': `${L} ; echo y`,
    'salto de línea antes del eval': L.replace(' && eval', '\n&& eval'),
    'salto de línea al final': `${L}\n`,
    'salto de línea después de -l': L.replace('-c -l ', '-c -l\n'),
    'retorno de carro al final': `${L}\r`,
    'comilla suelta en el eval': L.replace("eval 'x'", "eval 'a'b'"),
    'la cola embebida en el eval': L.replace("eval 'x'", "eval 'a' && pwd -P >| /tmp/claude-1-cwd'"),
    'la cola en otra carpeta': L.replace('/tmp/claude-9890-cwd', '/tmp/x/claude-1-cwd'),
    'la cola sin hexadecimal': L.replace('/tmp/claude-9890-cwd', '/tmp/claude-ZZ-cwd'),
  };
  // lo mismo con la consola de bash y sin el bloque de unalias
  const B = envolverSinFoto('x', { bash: true });
  const S = envolverSinFoto('x', { unalias: false });
  Object.assign(noVale, {
    'bash: antes del bloque propio': B.replace('-c -l ', '-c -l echo y && '),
    'bash: entre bloques': B.replace(' && { \\builtin', ' && echo y && { \\builtin'),
    'bash: después del eval': B.replace("eval 'x'", "eval 'x' && echo y"),
    'sin unalias: antes del bloque propio': S.replace('-c -l ', '-c -l echo y && '),
    'sin unalias: entre el bloque propio y el eval': S.replace(' && eval', ' && echo y && eval'),
    'sin unalias: después de pwd': `${S} ; echo y`,
  });
  for (const [que, linea] of Object.entries(noVale)) assert.strictEqual(ow.desenvolver(linea, casa), null, que);
});

test('OwnerWindow_SinFoto_OtraBanderaSeRechaza', (t) => {
  const casa = casaNueva(t);
  const L = envolverSinFoto('x');
  const noVale = {
    '-l con la foto': L.replace('-c -l ', `-c -l source ${casa}/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && `),
    '-c -l -l': L.replace('-c -l ', '-c -l -l '),
    '-cl': L.replace('-c -l ', '-cl '),
    '-lc': L.replace('-c -l ', '-lc '),
    '-l -c': L.replace('-c -l ', '-l -c '),
    '-c -lx': L.replace('-c -l ', '-c -lx '),
    '-c -i': L.replace('-c -l ', '-c -i '),
    '-c -x': L.replace('-c -l ', '-c -x '),
    'sin el bloque propio': L.replace('setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && ', ''),
    'la más corta': "/bin/zsh -c -l eval 'x' && pwd -P >| /tmp/claude-1-cwd",
    'zsh con shopt': envolverSinFoto('x', { bash: true }).replace('/bin/bash', '/bin/zsh'),
    'bash con setopt': L.replace('/bin/zsh', '/bin/bash'),
  };
  for (const [que, linea] of Object.entries(noVale)) assert.strictEqual(ow.desenvolver(linea, casa), null, que);
});

test('OwnerWindow_SinFoto_ElGuionFirmaSiElPadreEsLaHerramienta', (t) => {
  const [firma, cmd, argv] = GUIONES[0];
  let casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  const v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: envolverSinFoto(cmd) }), casa, ahora: AHORA + 60000 });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(vigentes(casa).length, 0, 'el registro quedó consumido');
  // la misma línea, lanzada a mano por la consola de un agente o por un proceso cualquiera
  const padres = {
    'la consola de un agente': { pid: 250, ppid: 100, inicio: INICIO, comando: envolver(casa, `/bin/zsh -c -l 'x'`) },
    'un proceso cualquiera': { pid: 250, ppid: 1, inicio: INICIO, comando: 'python3 /tmp/lanza.py' },
  };
  for (const [que, padre] of Object.entries(padres)) {
    casa = casaNueva(t);
    pedir(casa, cmd);
    const r = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: envolverSinFoto(cmd), padre: 250, extra: [padre] }), casa, ahora: AHORA + 60000 });
    assert.strictEqual(r.ok, false, que);
    assert.match(r.motivo, /la consola no es de la herramienta/, que);
    assert.strictEqual(vigentes(casa).length, 1, `${que}: nada lo consumió`);
  }
});

test('OwnerWindow_SinFoto_LasNegacionesLaVen', (t) => {
  const [, cmd] = GUIONES[0];
  // una consola sin foto por arriba de la herramienta
  let casa = casaNueva(t);
  let r = pedir(casa, cmd, { arbol: arbolDelFreno({ tool: { ...herramienta(), ppid: 90 }, extra: [{ pid: 90, ppid: 1, inicio: INICIO, comando: envolverSinFoto('claude') }] }) });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /la lanzó otra herramienta o su consola/);
  // una consola sin foto viva de fondo
  casa = casaNueva(t);
  r = pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: envolverSinFoto('sleep 600', { deFondo: true }) }] }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  // sin consolas de fondo, la sesión sin foto pide la ventana como cualquiera
  casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
});

/**
 * La envoltura de la extensión del editor (Mac, 2.1.323, medida el 13/11 en una pestaña con permisos salteados): el bloque
 * propio va con `\builtin` delante, más opciones, y dos bloques de unalias. La de bash es un supuesto no medido.
 */
function envolverConBuiltin(casa, cmd, { bash = false, sinFoto = false } = {}) {
  const propio = bash ? '\\builtin shopt -u extglob' : '\\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST';
  return `${bash ? '/bin/bash' : '/bin/zsh'} -c `
    + (sinFoto ? `-l ${propio} 2>/dev/null || true`
      : `source ${casa}/.claude/shell-snapshots/snapshot-${bash ? 'bash' : 'zsh'}-1794576663478-c40byd.sh 2>/dev/null || true && ${propio} 2>/dev/null || true`)
    + " && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true"
    + " && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true"
    + ` && eval '${cmd.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| /tmp/claude-776e-cwd`;
}

test('OwnerWindow_ConBuiltin_SeDesenvuelveTalCual', (t) => {
  const casa = casaNueva(t);
  for (const cmd of ['x', `echo 'a' "b"`, GUIONES[4][1]]) {
    assert.strictEqual(ow.desenvolver(envolverConBuiltin(casa, cmd), casa), cmd, `zsh: ${cmd}`);
    assert.strictEqual(ow.desenvolver(envolverConBuiltin(casa, cmd, { bash: true }), casa), cmd, `bash: ${cmd}`);
    assert.strictEqual(ow.desenvolver(envolverConBuiltin(casa, cmd, { sinFoto: true }), casa), cmd, `sin foto: ${cmd}`);
  }
  // `\builtin` no abre la puerta a otra cosa delante del bloque propio ni a la consola equivocada
  const L = envolverConBuiltin(casa, 'x');
  const noVale = {
    'otro programa con builtin': L.replace('\\builtin setopt', '\\builtin eval'),
    'builtin dos veces': L.replace('\\builtin setopt', '\\builtin \\builtin setopt'),
    'builtin sin barra': L.replace('\\builtin setopt', 'builtin setopt'),
    'algo antes del bloque propio': L.replace('\\builtin setopt', 'echo y && \\builtin setopt'),
    'zsh con shopt': envolverConBuiltin(casa, 'x', { bash: true, sinFoto: true }).replace('/bin/bash', '/bin/zsh'),
  };
  for (const [que, linea] of Object.entries(noVale)) assert.strictEqual(ow.desenvolver(linea, casa), null, que);
});

test('OwnerWindow_ConBuiltin_ElClickDelDuenoFirmaElGuion', (t) => {
  // el caso medido: el freno pidió la firma, el dueño la aprobó, y el guion tiene que reconocer la consola que lo lanzó
  const [firma, cmd, argv] = GUIONES[4];
  let casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  const v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: envolverConBuiltin(casa, cmd) }), casa, ahora: AHORA + 60000 });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(vigentes(casa).length, 0, 'el registro quedó consumido');
  // la misma consola lanzada por la consola de un agente no firma: el guion sigue exigiendo la herramienta arriba
  casa = casaNueva(t);
  pedir(casa, cmd);
  const agente = { pid: 250, ppid: 100, inicio: INICIO, comando: envolverConBuiltin(casa, 'zsh -c x') };
  const r = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: envolverConBuiltin(casa, cmd), padre: 250, extra: [agente] }), casa, ahora: AHORA + 60000 });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /la consola no es de la herramienta/);
  assert.strictEqual(vigentes(casa).length, 1, 'nada lo consumió');
});

test('OwnerWindow_ConBuiltin_LaConsolaDeFondoNoFrena', (t) => {
  const [, cmd] = GUIONES[4];
  const casa = casaNueva(t);
  const fondo = envolverConBuiltin(casa, 'sleep 600').replace(' < /dev/null', '');
  const r = pedir(casa, cmd, { arbol: arbolDelFreno({ extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: fondo }] }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
});

/**
 * La envoltura de la extensión del editor 2.1.351 (Mac, medida el 17/12 en la pestaña de la coordinadora): antes del
 * `eval`, un bloque que protege `rm` con la carpeta `~/.claude/rm-guard/<hash>` de la cuenta (T-1568).
 */
const HASH_RM = '6e9de61c98d4beed9ed040b26edbfc14';
// la carpeta de la herramienta como la arma el freno (path.join): en Windows, con las barras de la casa
const bloqueRm = (casa,[a, b, c] = [HASH_RM, HASH_RM, HASH_RM]) => `{ { \\builtin test -x ${path.join(casa, '.claude')}/rm-guard/${a}/rm && PATH="/bin:\${PATH-}" ${path.join(casa, '.claude')}/rm-guard/${b}/rm -f >/dev/null && \\builtin test -x /bin/sh && \\builtin export PATH=${path.join(casa, '.claude')}/rm-guard/${c}"\${PATH:+:$PATH}" && \\builtin shopt -s checkhash; } 2>/dev/null || :; } && `;
const envolverConRm = (casa, cmd, o, bloque = bloqueRm(casa)) => envolverConBuiltin(casa, cmd, o).replace(' && eval ', ` && ${bloque}eval `);

test('OwnerWindow_ConElBloqueDeRm_SeDesenvuelveTalCual', (t) => {
  const casa = casaNueva(t);
  for (const cmd of ['x', `echo 'a' "b"`, GUIONES[4][1]]) {
    assert.strictEqual(ow.desenvolver(envolverConRm(casa, cmd), casa), cmd, `zsh: ${cmd}`);
    assert.strictEqual(ow.desenvolver(envolverConRm(casa, cmd, { bash: true }), casa), cmd, `bash: ${cmd}`);
  }
  // el bloque es ése y nada más: con otra carpeta, otra casa o algo agregado, la consola no se reconoce
  const noVale = {
    'otra carpeta en una de las tres': envolverConRm(casa, 'x', {}, bloqueRm(casa, [HASH_RM, 'ffffffffffffffff', HASH_RM])),
    'la carpeta de otra cuenta': envolverConRm(casa, 'x', {}, bloqueRm('/Users/otro')),
    'un comando dentro del bloque': envolverConRm(casa, 'x', {}, bloqueRm(casa).replace('checkhash;', 'checkhash; echo y;')),
    'el bloque dos veces': envolverConRm(casa, 'x', {}, bloqueRm(casa) + bloqueRm(casa)),
  };
  for (const [que, linea] of Object.entries(noVale)) assert.strictEqual(ow.desenvolver(linea, casa), null, que);
});

test('OwnerWindow_ConElBloqueDeRm_LaFirmaPasa', (t) => {
  // el caso medido: la firma de la coordinadora corrida en su pestaña; antes decía que la consola cambió de forma
  const [firma, cmd, argv] = GUIONES[4];
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  const v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd, { consola: envolverConRm(casa, cmd) }), casa, ahora: AHORA + 60000 });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(vigentes(casa).length, 0, 'el registro quedó consumido');
});

test('OwnerWindow_SinFoto_WindowsIgual', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(ow.desenvolverWindows(envolverSinFoto('x'), casa), null);
});

// --- las cuatro firmas sobre un archivo (marker.js sign-file, AC 43) y las constancias (AC 30) ------------------------
// Los frenos de escritura anotan con el HOME del proceso: una casa de mentira para ellos (las constancias de la ventana
// van a la casa de la prueba, que se les pasa; el HOME no las cambia), y sin el registro del cierre.
const HOME_DE_LOS_FRENOS = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-home-'));
const HOME_ANTES = process.env.HOME;
process.env.HOME = HOME_DE_LOS_FRENOS;
process.env.TYCON_CLOSURE_RECORD = 'off';
test.after(() => {
  if (HOME_ANTES === undefined) delete process.env.HOME; else process.env.HOME = HOME_ANTES;
  fs.rmSync(HOME_DE_LOS_FRENOS, { recursive: true, force: true });
});
const SCRIPTS_PIPE = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts');
const fw = () => require(path.join(SCRIPTS_PIPE, 'on-frontmatter-write.js'));
const eg = () => require(path.join(SCRIPTS_PIPE, 'on-dod-evidence-guard.js'));
const sio = () => require(path.join(SCRIPTS_PIPE, 'lib', 'story-skill-gate-io.js'));

/** Un repo con una historia en implementación, y la evidencia de la prueba en vivo por escribir. */
function repoNuevo(t) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-repo-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  for (const d of ['.git', 'specs', '.tycon', path.join('.advisors', 'dod-runtime')]) fs.mkdirSync(path.join(r, d), { recursive: true });
  fs.writeFileSync(path.join(r, '.tycon', 'advisors.yaml'), "stories:\n  id_pattern: '^(?:[A-Z]{1,4}-)?\\d+(?:[.-]\\d+)*$'\n");
  const historia = path.join(r, 'specs', 'story-9.99-x.md');
  fs.writeFileSync(historia, '---\nstory: "9.99"\nepic: "9"\nstatus: in-progress\ntitle: "X"\n---\n# Story 9.99\n');
  return { repo: r, historia };
}

/**
 * Cada firma con el archivo que firma y el freno que lo escribe: `escribir(casa, sesion)` devuelve true si el freno lo
 * dejó pasar, o el texto con que lo negó.
 */
function frenosDeArchivo(t) {
  const { repo, historia } = repoNuevo(t);
  const viejo = fs.readFileSync(historia, 'utf8');
  const ev = (sesion, archivo, content) => ({ session_id: sesion, tool_use_id: 'toolu_w', tool_name: 'Write', cwd: repo, transcript_path: path.join(HOME_DE_LOS_FRENOS, '.claude', 'projects', '-repo', `${sesion}.jsonl`), tool_input: { file_path: archivo, content } });
  const paso = (r) => (r == null || (r && !r.block) ? true : r.block);
  const nueva = path.join(repo, 'specs', 'story-AS-1-pedidos.md');
  const evidencia = path.join(repo, '.advisors', 'dod-runtime', '9.99-20261027.md');
  return [
    ['dod_runtime_exempt', historia, (casa, s) => paso(fw().handle(ev(s, historia, viejo.replace('status: in-progress', 'status: in-progress\ndod_runtime_exempt: true')), { casa }))],
    ['advisors_exempt', historia, (casa, s) => paso(fw().handle(ev(s, historia, viejo.replace('status: in-progress', 'status: in-progress\nadvisors_exempt: true')), { casa }))],
    ['cambiar-el-estado', historia, (casa, s) => paso(fw().handle(ev(s, historia, viejo.replace('status: in-progress', 'status: ready-for-dev')), { casa }))],
    ['ALLOW_DOD_EVIDENCE_WRITE', evidencia, (casa, s) => paso(eg().handle(ev(s, evidencia, '# evidencia\n'), { casa }))],
    ['story-skill-bypass', nueva, (casa, s) => {
      const estado = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-ssg-'));
      t.after(() => fs.rmSync(estado, { recursive: true, force: true }));
      const r = sio().evaluate({ absPath: nueva, content: '---\nstory: "AS-1"\nepic: "pedidos"\nstatus: ready-for-dev\ntitle: "Pedidos"\n---\n# Story AS-1\n',
        sessionId: s, via: 'Write', event: ev(s, nueva, ''), stateDir: estado, casa });
      return r.verdict.action === 'pass' ? true : r.message;
    }],
  ];
}

const SIGN_FILE = (firma, archivo) => `node ${MARKER} sign-file ${firma} ${shellPath(archivo)}`;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** El «Sí» de la ventana para `marker.js sign-file`: el pedido del freno, el guion que lo verifica y su constancia. */
function firmarEnLaVentana(casa, firma, archivo, ahora = AHORA) {
  const cmd = SIGN_FILE(firma, archivo);
  const r = pedir(casa, cmd, { ahora });
  assert.strictEqual(r.decision, 'ask', `${cmd}: ${r.texto}`);
  assert.ok(r.texto.includes(shellPath(archivo)), `${cmd}: la ventana nombra el archivo`);
  const e = ow.exigir({ plataforma: 'darwin', firma: `escape:${firma}`, argv: [MARKER, 'sign-file', firma, shellPath(archivo)], pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora, propia: 'ses-a' });
  assert.strictEqual(e.codigo, 0, e.motivo);
  ow.firmarArchivo({ firma, via: e.via, sesion: 'ses-a', archivo, casa, ahora });
}

test('SignFile_ConLaVentana_ElArchivoPasa (T45) @story-8.139 @ac-43', (t) => {
  for (const [firma, archivo, escribir] of frenosDeArchivo(t)) {
    const casa = casaNueva(t);
    firmarEnLaVentana(casa, firma, archivo, Date.now());
    assert.strictEqual(escribir(casa, 'ses-a'), true, `${firma}: con la constancia de la ventana pasa`);
    // la consume: la segunda escritura vuelve a frenar
    assert.notStrictEqual(escribir(casa, 'ses-a'), true, `${firma}: la constancia es de un solo uso`);
  }
});

test('SignFile_SinConstancia_NiegaYNombraElComando (T45) @story-8.139 @ac-43', (t) => {
  for (const [firma, , escribir] of frenosDeArchivo(t)) {
    const r = escribir(casaNueva(t), 'ses-a');
    assert.notStrictEqual(r, true, `${firma}: sin constancia frena`);
    assert.match(String(r), new RegExp(`marker\\.js"? sign-file ${escRe(firma)}`), `${firma}: nombra el comando`);
    assert.doesNotMatch(String(r), /«autorizo/, `${firma}: no dicta una frase`);
  }
});

test('SignFile_FraseEnLaConversacion_NoFirma (T45) @story-8.139 @ac-43', (t) => {
  for (const [firma, , escribir] of frenosDeArchivo(t)) {
    // la conversación con la frase de la persona, como la guarda la herramienta y anclada al pedido
    const dir = path.join(HOME_DE_LOS_FRENOS, '.claude', 'projects', '-repo');
    fs.mkdirSync(dir, { recursive: true });
    const hace = new Date(Date.now() - 60000).toISOString();
    const regs = [
      { type: 'user', timestamp: hace, uuid: 'u-0', parentUuid: null, message: { role: 'user', content: `autorizo ${firma.replace(/-/g, ' ')}` } },
      { type: 'user', timestamp: hace, uuid: 'u-1', parentUuid: 'u-0', message: { role: 'user', content: `autorizo ${firma}` } },
      { type: 'assistant', timestamp: new Date().toISOString(), uuid: 'u-2', parentUuid: 'u-1', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_w', name: 'Write', input: {} }] } },
    ];
    fs.writeFileSync(path.join(dir, 'ses-frase.jsonl'), regs.map((x) => JSON.stringify(x)).join('\n') + '\n');
    assert.notStrictEqual(escribir(casaNueva(t), 'ses-frase'), true, `${firma}: la frase no firma`);
  }
});

test('SignFile_OtroArchivo_Niega_YNoVence (T45) @story-8.139 @ac-43', (t) => {
  for (const [firma, archivo, escribir] of frenosDeArchivo(t)) {
    // la constancia de otro archivo
    let casa = casaNueva(t);
    const otro = path.join(path.dirname(archivo), 'otro.md');
    fs.writeFileSync(otro, '# otro\n');
    ow.firmarArchivo({ firma, via: 'ventana', sesion: 'ses-a', archivo: otro, casa, ahora: Date.now() });
    assert.notStrictEqual(escribir(casa, 'ses-a'), true, `${firma}: la de otro archivo no vale`);
    // la de otra sesión
    casa = casaNueva(t);
    ow.firmarArchivo({ firma, via: 'ventana', sesion: 'ses-b', archivo, casa, ahora: Date.now() });
    assert.notStrictEqual(escribir(casa, 'ses-a'), true, `${firma}: la de otra sesión no vale`);
    // la de otra firma sobre el mismo archivo
    casa = casaNueva(t);
    ow.firmarArchivo({ firma: firma === 'dod_runtime_exempt' ? 'cambiar-el-estado' : 'dod_runtime_exempt', via: 'ventana', sesion: 'ses-a', archivo, casa, ahora: Date.now() });
    assert.notStrictEqual(escribir(casa, 'ses-a'), true, `${firma}: la de otra firma no vale`);
    // no vence: la de hace horas vale para la escritura siguiente
    casa = casaNueva(t);
    ow.firmarArchivo({ firma, via: 'ventana', sesion: 'ses-a', archivo, casa, ahora: Date.now() - 5 * 3600000 });
    assert.strictEqual(escribir(casa, 'ses-a'), true, `${firma}: no vence`);
  }
  // una firma que no es de archivo no se pide con sign-file
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, SIGN_FILE('TYCON_NEW_NAMES', '/r/x.md')).decision, 'none');
  assert.throws(() => ow.firmarArchivo({ firma: 'plan-approval', via: 'ventana', sesion: 'ses-a', archivo: '/r/x.md', casa }), /no es una firma sobre un archivo/);
});

test('Constancias_DicenViaQuienYDestino_SinCita (T46) @story-8.139 @ac-30', (t) => {
  const SIN_CITA = /^(cita|quote|relevo|relayed_?by|ok|frase|approved_?by)$/i;
  const mira = (r, como) => {
    for (const k of ['via', 'sesion', 'destino']) assert.ok(r[k], `${como}: trae ${k}`);
    for (const k of Object.keys(r)) assert.doesNotMatch(k, SIN_CITA, `${como}: no guarda una cita (${k})`);
  };
  // por la ventana, cada firma `guion`
  for (const [firma, cmd, argv] of GUIONES) {
    const casa = casaNueva(t);
    pedir(casa, cmd);
    const e = ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-a' });
    assert.strictEqual(e.codigo, 0, `${cmd}: ${e.motivo}`);
    const g = gates(casa).find((x) => x.name === `${firma}-signed`);
    mira(g, `${cmd} (ventana)`);
    assert.strictEqual(g.via, 'ventana');
  }
  // por la delegación
  const casa = casaConDesignada(t);
  pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal() });
  assert.strictEqual(ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: DE_LA_COORD.session_id, antes: CONTROL_DEL_GUION }).codigo, 0);
  const d = gates(casa).find((x) => x.name === 'plan-approval-signed');
  mira(d, 'delegación');
  assert.strictEqual(d.via, 'delegacion');
  assert.strictEqual(d.sesion, 'ses-coord');
  // la constancia del guion dice que firmó la coordinadora por delegación, no el dueño en la ventana
  const quien = ow.quienFirmo({ via: 'delegacion', sesion: 'ses-coord' }, 'el-dueno');
  assert.strictEqual(quien.via, 'delegada · coordinadora');
  assert.strictEqual(quien.tipo, 'automatica');
  assert.match(quien.quien, /^coordinadora \(sesión ses-coord\)$/);
  assert.strictEqual(quien.delegacion, 'el-dueno');
  const cw = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
  assert.strictEqual(cw.constanciaInvalida({ rule_id: 'X-C1', ts: 't', ...quien }), null, 'la exención delegada vale');
  assert.deepStrictEqual(ow.quienFirmo({ via: 'ventana', sesion: 'ses-a' }, 'el-dueno'), { tipo: 'manual', quien: 'el-dueno', via: 'ventana' });
  // la firma por `--terminal` queda como terminal, no como ventana, y la exención sigue valiendo
  const term = ow.quienFirmo({ codigo: 0, via: 'terminal' }, 'el-dueno');
  assert.deepStrictEqual(term, { tipo: 'manual', quien: 'el-dueno', via: 'terminal' });
  assert.strictEqual(cw.constanciaInvalida({ rule_id: 'X-C1', ts: 't', ...term }), null, 'la exención por la terminal vale');
  for (const via of ['click', 'mensaje']) {
    const q = ow.quienFirmo({ via }, 'el dev');
    assert.strictEqual(cw.constanciaInvalida({ rule_id: 'X-C1', ts: 't', ...q, via: `waive-critical (${q.via})` }), null, `la exención aprobada por ${via} vale`);
  }
  // el cierre de la corrida reconoce la vía de la delegación
  const rc = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-close.js'));
  assert.ok(rc.VIAS_DE_CIERRE.includes('delegacion'), 'un cierre firmado por delegación no queda «sin registro»');
  // por la terminal
  const casaT = casaNueva(t);
  const tty = { windows: false, hay: () => true, preguntar: () => 'firmo' };
  assert.strictEqual(ow.exigir({ firma: 'manual-test', argv: [MARKER, 'mark-tested', '--acs', '1', '--for-session', 'ses-a', '--terminal'], propia: '_nosession', casa: casaT, tty, ahora: AHORA }).codigo, 0);
  const tr = gates(casaT).find((x) => x.name === 'manual-test-signed');
  assert.strictEqual(tr.via, 'terminal');
  assert.strictEqual(tr.destino, 'ses-a');
  for (const k of Object.keys(tr)) assert.doesNotMatch(k, SIN_CITA, `terminal: no guarda una cita (${k})`);
  // la constancia de una firma sobre un archivo
  const casaF = casaNueva(t);
  ow.firmarArchivo({ firma: 'dod_runtime_exempt', via: 'ventana', sesion: 'ses-a', archivo: '/r/specs/story-9.99.md', casa: casaF, ahora: AHORA });
  const dir = path.join(ow.carpeta(casaF), 'files');
  const [f] = fs.readdirSync(dir);
  const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  mira(c, 'archivo');
  // la ruta resuelta, como la guarda la constancia (en Windows, con la unidad)
  assert.strictEqual(c.archivo, path.resolve('/r/specs/story-9.99.md'));
});

// --- lo que encontró el pase adversarial ---------------------------------------------------------------------------

const DISPATCH = path.join(SCRIPTS_PIPE, 'dispatch.js');
const constanciasVigentes = (casa) => { try { return fs.readdirSync(path.join(ow.carpeta(casa), 'files')).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };

test('SignFile_EscrituraFrenadaPorOtraRegla_NoGastaLaFirma (pase adversarial) @story-8.139 @ac-43', (t) => {
  const { repo, historia } = repoNuevo(t);
  const casa = casaNueva(t);
  const viejo = fs.readFileSync(historia, 'utf8');
  // una sola escritura que agrega la exención y cambia el estado: pide las dos firmas
  const nuevo = viejo.replace('status: in-progress', 'status: ready-for-dev\ndod_runtime_exempt: true');
  const ev = { session_id: 'ses-a', tool_use_id: 'toolu_w', tool_name: 'Write', cwd: repo, tool_input: { file_path: historia, content: nuevo } };
  const d = require(DISPATCH);
  ow.firmarArchivo({ firma: 'dod_runtime_exempt', via: 'ventana', sesion: 'ses-a', archivo: historia, casa, ahora: Date.now() });
  d.abrirConsumos();
  const r = fw().handle(ev, { casa });
  assert.ok(r && r.block, 'sin la firma del estado frena');
  assert.match(r.block, /sign-file cambiar-el-estado/, 'el cartel nombra la firma que falta');
  d.cerrarConsumos({ paso: false });
  assert.strictEqual(constanciasVigentes(casa).length, 1, 'la firma de la exención no se gastó');
  // con la otra firma pasa, y recién ahí se gastan las dos
  ow.firmarArchivo({ firma: 'cambiar-el-estado', via: 'ventana', sesion: 'ses-a', archivo: historia, casa, ahora: Date.now() });
  d.abrirConsumos();
  const r2 = fw().handle(ev, { casa });
  assert.ok(!r2 || !r2.block, `con las dos firmas pasa: ${r2 && r2.block}`);
  assert.strictEqual(constanciasVigentes(casa).length, 0, 'mientras el evento no terminó, las dos quedan reservadas');
  assert.deepStrictEqual(d.cerrarConsumos({ paso: true }), []);
  assert.strictEqual(constanciasVigentes(casa).length, 0, 'la escritura pasó: las dos quedan usadas');
  assert.strictEqual(fs.readdirSync(path.join(ow.carpeta(casa), 'files')).filter((f) => /\.consumido-/.test(f)).length, 2);
});

test('SignFile_DosEscriturasALaVez_UnaSolaUsaLaFirma (pase adversarial) @story-8.139 @ac-43', (t) => {
  const { repo, historia } = repoNuevo(t);
  const casa = casaNueva(t);
  const nuevo = fs.readFileSync(historia, 'utf8').replace('status: in-progress', 'status: in-progress\ndod_runtime_exempt: true');
  const ev = { session_id: 'ses-a', tool_use_id: 'toolu_w', tool_name: 'Write', cwd: repo, tool_input: { file_path: historia, content: nuevo } };
  const d = require(DISPATCH);
  ow.firmarArchivo({ firma: 'dod_runtime_exempt', via: 'ventana', sesion: 'ses-a', archivo: historia, casa, ahora: Date.now() });
  // el primer despachador valida la firma y todavía no terminó; el segundo (otro proceso) ya no la encuentra
  d.abrirConsumos();
  const r1 = fw().handle(ev, { casa });
  assert.ok(!r1 || !r1.block, `la primera escritura pasa: ${r1 && r1.block}`);
  const primero = globalThis[Symbol.for('tycon.consumos-diferidos')];
  globalThis[Symbol.for('tycon.consumos-diferidos')] = [];
  const r2 = fw().handle(ev, { casa });
  assert.ok(r2 && r2.block, 'la segunda escritura no usa la misma firma');
  globalThis[Symbol.for('tycon.consumos-diferidos')] = primero;
  d.cerrarConsumos({ paso: false });
  assert.strictEqual(constanciasVigentes(casa).length, 1, 'la primera frenó después: la firma vuelve a su lugar');
});

test('ConfirmarConsumos_NoSePuedeGastar_LoDice (pase adversarial) @story-8.139 @ac-43', (t) => {
  const casa = casaNueva(t);
  const f = path.join(ow.carpeta(casa), 'files', 'no-existe.json');
  const errores = ow.confirmarConsumos([{ f, reservado: `${f}.reservado-1-1`, ahora: 1 }], { paso: true });
  assert.strictEqual(errores.length, 1, 'una firma que no se pudo gastar no se da por gastada');
  assert.strictEqual(errores[0].error, 'ENOENT');
});

test('ConfirmarConsumos_SinPaso_NoSePuedeDevolver_LoDiceYNoPisaUnaFirmaNueva @story-8.139 @ac-43', (t) => {
  const casa = casaNueva(t);
  const dir = path.join(ow.carpeta(casa), 'files');
  fs.mkdirSync(dir, { recursive: true });
  // la reservada desapareció: devolverla falla y se dice
  const f = path.join(dir, 'a.json');
  const errores = ow.confirmarConsumos([{ f, reservado: `${f}.reservado-1-1`, ahora: 1 }], { paso: false });
  assert.strictEqual(errores.length, 1, 'una firma que no se pudo devolver no se da por devuelta');
  assert.strictEqual(errores[0].error, 'ENOENT');
  // mientras la escritura frenaba, la persona firmó otra vez: la nueva queda, la vieja se descarta
  const g = path.join(dir, 'b.json');
  fs.writeFileSync(g, '{"ts":"nueva"}');
  fs.writeFileSync(`${g}.reservado-1-1`, '{"ts":"vieja"}');
  assert.deepStrictEqual(ow.confirmarConsumos([{ f: g, reservado: `${g}.reservado-1-1`, ahora: 1 }], { paso: false }), []);
  assert.strictEqual(fs.readFileSync(g, 'utf8'), '{"ts":"nueva"}', 'la firma nueva no se pisa');
  assert.ok(!fs.existsSync(`${g}.reservado-1-1`), 'la vieja no queda reservada');
});

test('SignFile_FirmaReservadaYPerdida_LoDice (pase adversarial) @story-8.139 @ac-43', (t) => {
  const { repo, historia } = repoNuevo(t);
  const casa = casaNueva(t);
  ow.firmarArchivo({ firma: 'dod_runtime_exempt', via: 'ventana', sesion: 'ses-a', archivo: historia, casa, ahora: Date.now() });
  // un despachador reserva la firma y muere sin cerrarla
  globalThis[Symbol.for('tycon.consumos-diferidos')] = [];
  assert.ok(ow.consumirArchivo({ firma: 'dod_runtime_exempt', sesion: 'ses-a', archivo: historia, cwd: repo, casa }).ok);
  delete globalThis[Symbol.for('tycon.consumos-diferidos')];
  const r = ow.consumirArchivo({ firma: 'dod_runtime_exempt', sesion: 'ses-a', archivo: historia, cwd: repo, casa });
  assert.strictEqual(r.ok, false, 'la firma reservada no se reusa');
  assert.match(r.motivo, /se perdió, firmala de nuevo/);
});

test('Dispatch_UnFrenoPosterior_NoGastaLaFirma (pase adversarial) @story-8.139 @ac-43', (t) => {
  const casa = casaNueva(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-dispatch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archivo = path.join(dir, 'x.md');
  // dos reglas de la cadena: la primera valida la firma, la segunda frena según BLOCK_NEXT
  fs.writeFileSync(path.join(dir, 'valida.js'), `const ow = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))});
module.exports = { handle: (e) => { const r = ow.consumirArchivo({ firma: 'dod_runtime_exempt', sesion: e.session_id, archivo: e.tool_input.file_path, casa: process.env.SIGNING_HOME }); return r.ok ? null : { block: r.motivo }; } };\n`);
  fs.writeFileSync(path.join(dir, 'frena.js'), "module.exports = { handle: () => (process.env.BLOCK_NEXT === '1' ? { block: 'otra regla' } : null) };\n");
  const corre = `const d = require(${JSON.stringify(DISPATCH)}); const c = d.CHAINS['pre-edit']; c.length = 0;
c.push({ name: 'valida', path: ${JSON.stringify(path.join(dir, 'valida.js'))} }, { name: 'frena', path: ${JSON.stringify(path.join(dir, 'frena.js'))} });
d.dispatch('pre-edit');`;
  const ev = JSON.stringify({ session_id: 'ses-a', tool_use_id: 'toolu_w', hook_event_name: 'PreToolUse', tool_name: 'Write', cwd: dir, tool_input: { file_path: archivo, content: 'x' } });
  const lanzar = (frena) => spawnSync(process.execPath, ['-e', corre], { input: ev, encoding: 'utf8', env: { ...process.env, SIGNING_HOME: casa, BLOCK_NEXT: frena } });
  ow.firmarArchivo({ firma: 'dod_runtime_exempt', via: 'ventana', sesion: 'ses-a', archivo, casa, ahora: Date.now() });
  const r = lanzar('1');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /otra regla/);
  assert.strictEqual(constanciasVigentes(casa).length, 1, 'frenó otra regla: la firma sigue sin usar');
  const r2 = lanzar('0');
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(constanciasVigentes(casa).length, 0, 'la escritura pasó: la firma quedó usada');
  assert.strictEqual(lanzar('0').status, 2, 'usada, no vuelve a valer');
});

test('SignFile_TerminalSinSesion_NoFirma (pase adversarial) @story-8.139 @ac-43', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-sinsesion-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/SESSION_ID$/.test(k)) delete env[k];
  const r = spawnSync(process.execPath, [MARKER, 'sign-file', 'dod_runtime_exempt', path.join(dir, 'x.md'), '--terminal'], { input: '', encoding: 'utf8', env });
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /sin --for-session/, 'dice qué falta');
  assert.doesNotMatch(r.stdout, /firmada/);
});

test('FirmasDelComando_BanderaConCDeOtroPrograma_NoEsUnaConsola (pase adversarial) @story-8.139', () => {
  assert.deepStrictEqual([...ow.firmasDelComando("grep -c 'e2e-setup.js prepare' log.txt")], []);
  assert.deepStrictEqual([...ow.firmasDelComando("grep -rc 'bash /h/scripts/ci/run-base-controls.sh approve' .")], []);
  assert.deepStrictEqual([...ow.firmasDelComando("rg -ic 'node /h/e2e-setup.js defer --no x' .")], []);
  // una consola de verdad sigue contando, también detrás de env o con su ruta
  assert.deepStrictEqual([...ow.firmasDelComando("env bash -c 'bash /h/scripts/ci/run-base-controls.sh approve'")], ['control-change']);
  // preparar la prueba con navegador ya no es una firma, tampoco dentro de una consola
  assert.deepStrictEqual([...ow.firmasDelComando("bash -c 'node /h/e2e-setup.js prepare --repo /r --story s.md'")], []);
  assert.deepStrictEqual([...ow.firmasDelComando("/bin/zsh -lc 'bash /h/scripts/ci/run-base-controls.sh approve'")], ['control-change']);
});

test('Ventana_ArchivoConTilde_MuestraLaRutaDeLaCasa (pase adversarial) @story-8.139 @ac-43', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, SIGN_FILE('dod_runtime_exempt', '~/notas/story-9.99.md'));
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.ok(r.texto.includes(path.join(os.homedir(), 'notas', 'story-9.99.md')), `la ventana muestra la ruta que firma la consola: ${r.texto}`);
  assert.doesNotMatch(r.texto, /[\\/]~[\\/]/, 'no muestra una carpeta «~» que no existe');
});

test('ComoSeFirma_RutaConCaracteresDeLaConsola_VaEntreComillas (pase adversarial) @story-8.139 @ac-43', () => {
  // con node y la ruta estable de marker.js, y el archivo entre comillas dobles (8.319, AC 6 y 7)
  const N = `${ow.markerEstable()} sign-file dod_runtime_exempt `;
  assert.strictEqual(ow.comoSeFirma('dod_runtime_exempt', '/r/specs/story-9.99.md'), `${N}"/r/specs/story-9.99.md"`);
  assert.strictEqual(ow.comoSeFirma('dod_runtime_exempt'), `${N}<archivo>`);
  for (const ruta of ["/r/it's $HOME (1).md", '/r/a b;c&d.md', '/r/`x`.md']) {
    const linea = ow.comoSeFirma('dod_runtime_exempt', ruta);
    assert.ok(linea.startsWith(N), linea);
    const arg = linea.slice(N.length);
    const eco = spawnSync(systemBash(), ['-c', `printf %s ${arg}`], { encoding: 'utf8' });
    assert.strictEqual(eco.stdout, ruta, `${ruta}: copiado tal cual, la consola lee la misma ruta (${linea})`);
  }
});

test('Ventana_SalteoDelPase_NoDiceQueNoSeDelego (pase adversarial) @story-8.139', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, `node ${MARKER} sign-adversarial-skip --story /r/specs/story-9.99.md --reason "sin código"`, { delegacion: delegacionReal() });
  assert.notStrictEqual(r.decision, 'allow');
  assert.doesNotMatch(r.texto || '', /No se firmó por delegación/, 'que no se delegue es lo normal: no se anuncia');
});

// En Windows la terminal no se lee: `--terminal` abre la ventana NUEVA con el mismo comando, como waive-critical, y la
// firma se da adentro con las tres palabras. Sin eso ninguna story pasaba de «Aprobar el plan» en Windows.
test('OwnerWindow_TerminalEnWindows_AbreLaVentanaNueva', (t) => {
  const casa = casaNueva(t);
  const argv = [MARKER, 'complete-step', 'approve-plan', '--terminal', '--for-session', 'ses-a'];
  const exigir = (tty) => { let salida = null; const r = ow.exigir({ firma: 'plan-approval', argv, propia: '_nosession', casa, ahora: AHORA, tty, salir: (c) => { salida = c; } }); return { r, salida }; };
  let abierta = null;
  const afuera = (v) => ({ windows: true, enVentana: () => false, hay: () => false, confirmarFrase: () => { throw new Error('afuera no se pregunta'); }, abrir: (o) => { abierta = o; return v; } });
  let e = exigir(afuera({ estado: 'cerrada', codigo: 0 }));
  assert.strictEqual(abierta.script, MARKER);
  assert.deepStrictEqual(abierta.args, argv.slice(1), 'el mismo comando');
  assert.strictEqual(abierta.programa, process.execPath);
  assert.strictEqual(e.salida, 0, 'sale con el código de la ventana');
  assert.strictEqual(gates(casa).length, 0, 'afuera no se firma: firma el proceso de la ventana');
  assert.strictEqual(exigir(afuera({ estado: 'cerrada', codigo: 1 })).salida, 1);
  // no se abrió, o venció: no firma y lo dice
  e = exigir(afuera({ estado: 'no-abrio', motivo: 'spawnSync cmd.exe ENOENT' }));
  assert.strictEqual(e.r.codigo, 1);
  assert.match(e.r.motivo, /no pude abrir la ventana \(spawnSync cmd\.exe ENOENT\)/);
  assert.strictEqual(e.salida, null);
  e = exigir(afuera({ estado: 'vencida', tope: 300 }));
  assert.strictEqual(e.r.codigo, 1);
  assert.match(e.r.motivo, /la ventana venció a los 300 s sin firmar \(la ventana no llegó a arrancar el comando\)/);
  assert.strictEqual(gates(casa).length, 0);
  // adentro de la ventana: no abre otra, se anota y firma con las tres palabras
  let anotada = 0;
  const adentro = { windows: true, enVentana: () => true, hay: () => true, confirmarFrase: () => true, dentro: () => { anotada++; }, abrir: () => { throw new Error('no abre otra'); } };
  e = exigir(adentro);
  assert.strictEqual(e.r.codigo, 0, e.r.motivo);
  assert.strictEqual(e.r.via, 'terminal');
  assert.strictEqual(anotada, 1);
  assert.strictEqual(gates(casa).find((g) => g.name === 'plan-approval-signed').via, 'terminal');
  assert.strictEqual(exigir({ ...adentro, confirmarFrase: () => false }).r.codigo, 1, 'sin las tres palabras no firma');
  // en la Mac no cambia nada
  e = exigir({ windows: false, hay: () => true, preguntar: () => 'firmo', abrir: () => { throw new Error('en la Mac no hay ventana'); } });
  assert.strictEqual(e.r.codigo, 0, e.r.motivo);
});

test('OwnerWindow_VentanaDeWindows_DiceQueSeFirmaAntesDeLasTresPalabras', (t) => {
  const casa = casaNueva(t);
  const argv = [MARKER, 'complete-step', 'approve-plan', '--terminal', '--for-session', 'ses-a'];
  const dicho = [];
  let alPreguntar = null;
  const original = console.error;
  console.error = (...a) => { dicho.push(a.join(' ')); };
  try {
    ow.exigir({ firma: 'plan-approval', argv, propia: '_nosession', resumen: 'el plan de la story 9.97', casa, ahora: AHORA, salir: () => {}, aprobador: DEL_ARNES,
      tty: { windows: true, enVentana: () => true, hay: () => true, dentro: () => {}, confirmarFrase: () => { alPreguntar = dicho.join('\n'); return true; } } });
  } finally { console.error = original; }
  // sin esto el dueño escribe las tres palabras sin saber qué firma: el agente elige el plan, la vuelta o el salteo
  assert.ok(alPreguntar !== null, 'preguntó las tres palabras');
  assert.match(alPreguntar, /Firma del dueño: .*\(el plan de la story 9\.97\), sesión ses-a\./);
});

/** Un HOME con el marcador de una corrida parada en «Aprobar el plan» (sesión ses-w) y un repo con la story. */
/** El plan escrito de la corrida, con lo que la pregunta de su firma muestra (signature-sources.js). */
function planEscrito(repo, storyId, story) {
  const dir = require(PIPELINE).resolveRunDir(repo, storyId, true, story);
  fs.writeFileSync(path.join(dir, 'step-02-bmad-plan.md'), '# Plan\n\n## Qué hace\n\nUna línea.\n\n## Archivos\n\n- a.js\n');
}

function laboratorioWindows(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-win-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  const activos = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  assert.strictEqual(spawnSync('git', ['init', '-q', repo]).status, 0);
  const story = path.join(repo, 'specs', 'story-9.97-ventana.md');
  fs.writeFileSync(story, '---\nstory: "9.97"\nstatus: ready-for-dev\n---\n# Story 9.97\n');
  planEscrito(repo, '9.97', story);
  const pasos =['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'];
  fs.writeFileSync(path.join(activos, 'ses-w.json'), JSON.stringify({ sessionId: 'ses-w', storyId: '9.97', storyPath: story, repo, stepScheme: 2, stepsCompleted: pasos.slice(0, 3), stepsPending: pasos.slice(3) }));
  // su apertura en el registro: de ahí sale la ejecución que cierra «clear-session --lost»
  fs.writeFileSync(path.join(activos, '..', 'gates.log'), `${JSON.stringify({ ts: new Date(AHORA).toISOString(), name: 'run-open', sesion: 'ses-w', story: '9.97', runDir: path.join(base, 'run') })}\n`);
  return { home, repo, story };
}

test('OwnerWindow_CadaFirmaPorTerminal_AbreLaVentanaEnWindows', (t) => {
  if (process.platform === 'win32') return;   // en Windows de verdad se abriría: eso lo mide el ensayo de Windows
  const { home, repo } = laboratorioWindows(t);
  // Windows simulado, sin cmd.exe y en la terminal del dueño (sin variable de sesión): cada firma intenta abrir la ventana
  // (la vuelta extra pide una corrida con el tope ya avisado; llega a la misma `exigir` que las de acá)
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '', TYCON_WAIVER_PLATFORM: 'win32', TYCON_WAIVER_IN_WINDOW: '', TYCON_LANE_LLM: '0' };
  // sin las variables de la CI: en la CI la firma por la terminal se corta antes de abrir la ventana
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'CI', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[k];
  const casos = [
    ['plan-approval', process.execPath, [MARKER, 'complete-step', 'approve-plan', '--terminal', '--for-session', 'ses-w']],
    ['lost-run', process.execPath, [MARKER, 'clear-session', 'ses-w', '--lost', '--terminal', '--for-session', 'ses-w']],
    ['control-change', 'bash', [CONTROLES, 'approve', '--root', repo, '--file', 'specs/story-9.97-ventana.md', '--terminal']],
  ];
  for (const [firma, prog, args] of casos) {
    const r = spawnSync(prog, args, { cwd: repo, env, encoding: 'utf8', input: '', timeout: 60000 });
    const out = `${r.stdout}${r.stderr}`;
    assert.notStrictEqual(r.status, 0, `${firma}: ${out}`);
    assert.match(out, /no pude abrir la ventana/, `${firma}: intenta abrir la ventana nueva: ${out}`);
    assert.doesNotMatch(out, /aquí no hay una|terminal interactiva de verdad/, firma);
  }
});

test('OwnerWindow_MarcaDeLaVentanaPuestaAMano_NoFirma', (t) => {
  if (process.platform === 'win32') return;   // acá la consola no se le puede preguntar a Windows: siempre «no es nueva»
  const { home, repo } = laboratorioWindows(t);
  // lo que haría el agente para saltear la ventana: la marca puesta y la respuesta por la entrada
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '', TYCON_WAIVER_PLATFORM: 'win32', TYCON_WAIVER_IN_WINDOW: '1', TYCON_LANE_LLM: '0' };
  // sin las variables de la CI: en la CI la firma por la terminal se corta antes de abrir la ventana
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'CI', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[k];
  const plan = spawnSync(process.execPath, [MARKER, 'complete-step', 'approve-plan', '--terminal', '--for-session', 'ses-w'], { cwd: repo, env, encoding: 'utf8', input: 'gato luna reloj\n', timeout: 60000 });
  assert.strictEqual(plan.status, 2, `${plan.stdout}${plan.stderr}`);
  assert.ok(!gates(home).some((g) => g.name === 'plan-approval-signed'), 'no firmó el plan');
  // el portón, con los argumentos por el ambiente como los pasa la ventana: los lee, y sin la ventana nueva no firma
  const argv = JSON.stringify(['approve', '--root', repo, '--file', 'specs/story-9.97-ventana.md', '--terminal']);
  const ctl = spawnSync('bash', [CONTROLES, 'approve'], { cwd: repo, env: { ...env, BASE_CONTROLS_WINDOW_ARGS: argv }, encoding: 'utf8', input: 'gato luna reloj\n', timeout: 60000 });
  assert.strictEqual(ctl.status, 2, `${ctl.stdout}${ctl.stderr}`);
  assert.match(ctl.stderr, /en Windows firma sólo la ventana nueva que abre este comando/);
  assert.strictEqual(fs.existsSync(path.join(repo, '.tycon')), false, 'no escribió ninguna constancia');
});

test('OwnerWindow_PortonEnLaVentana_LeeElProgramaDeUnArchivoYNoDeLaEntrada', (t) => {
  if (process.platform === 'win32') return;
  const { repo } = laboratorioWindows(t);
  const argv = JSON.stringify(['approve', '--root', repo, '--file', 'specs/story-9.97-ventana.md', '--terminal']);
  const env = { ...process.env, TYCON_WAIVER_PLATFORM: 'win32', TYCON_WAIVER_IN_WINDOW: '1', BASE_CONTROLS_WINDOW_ARGS: argv, BASE_CONTROLS_SELF_DIR: path.dirname(CONTROLES) };
  // lo que corre la ventana: node con el lanzador, sin programa por la entrada (la entrada queda para la consola)
  const r = spawnSync(process.execPath, [path.join(path.dirname(CONTROLES), 'run-base-controls-window.js'), 'approve'], { cwd: repo, env, encoding: 'utf8', input: 'gato luna reloj\n', timeout: 60000 });
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /en Windows firma sólo la ventana nueva que abre este comando/, 'corrió el programa del portón');
  assert.strictEqual(fs.existsSync(path.join(repo, '.tycon')), false);
  // los argumentos por el ambiente valen sólo para approve en Windows: otro comando, o fuera de Windows, usa los suyos
  const otro = spawnSync('bash', [CONTROLES, 'nada'], { cwd: repo, env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(otro.status, 2);
  assert.match(otro.stderr, /^uso: /m);
  const mac = spawnSync('bash', [CONTROLES, 'approve'], { cwd: repo, env: { ...env, TYCON_WAIVER_PLATFORM: '' }, encoding: 'utf8', timeout: 60000 });
  assert.doesNotMatch(mac.stderr, /ventana nueva/, `${mac.stdout}${mac.stderr}`);
});

// ── Las tres firmas pedidas para otra sesión ──────────────────────────────────────────────────────────────────────────

/** Las tres, pedidas por la coordinadora para ses-a; la de los criterios, sobre la historia de la corrida de ses-a. */
function tresParaOtra(casa) {
  const { repo, story } = HISTORIA;
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.91', storyPath: story, repoPath: repo }));
  return [
    ['escape:force-manual', `node ${MARKER} set-check dod green --force-manual --for-session ses-a`],
    ['escape:trust-ran', `node ${PIPELINE} check-count --repo ${shellPath(repo)} --story ${shellPath(story)} --trust-ran --ran a --for-session ses-a`],
    ['runtime-waiver', `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1 --for-session ses-a`],
  ];
}

test('TresFirmas_OwnerOnly_NoSeDelegan (T12) @story-8.142 @ac-9', (t) => {
  for (const [firma] of tresParaOtra(casaNueva(t))) {
    const casa = casaConDesignada(t);
    const [, cmd] = tresParaOtra(casa).find(([f]) => f === firma);
    // con todas las llaves, salvo que el perfil la deja sólo al dueño
    const delegacion = delegacionReal({ perfil: { ...PERFIL, delegated_signing: [firma], owner_only: [firma] } });
    const r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion });
    assert.strictEqual(r.decision, 'ask', `${firma}: ${r.texto}`);
    assert.notStrictEqual(registroVigente(casa).via, 'delegacion', firma);
    // y con las mismas llaves sin el candado, la delegación la firma: la diferencia es owner_only. Salvo runtime-waiver,
    // que nunca se delega: aceptar un criterio imposible de probar en vivo espera al dueño aunque el perfil la liste
    const casa2 = casaConDesignada(t);
    const [, cmd2] = tresParaOtra(casa2).find(([f]) => f === firma);
    const libre = pedir(casa2, cmd2, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: { ...PERFIL, delegated_signing: [firma], owner_only: [] } }) });
    assert.strictEqual(libre.decision, firma === 'runtime-waiver' ? 'ask' : 'allow', `${firma}: ${libre.texto}`);
    if (firma === 'runtime-waiver') assert.notStrictEqual(registroVigente(casa2).via, 'delegacion', firma);
  }
});

test('TresFirmas_SinPerfil_PidenVentana (T13) @story-8.142 @ac-9', (t) => {
  for (const [firma, cmd] of tresParaOtra(casaNueva(t))) {
    const casa = casaConDesignada(t);
    tresParaOtra(casa);
    const r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: {} }) });
    assert.strictEqual(r.decision, 'ask', `${firma}: ${r.texto}`);
    assert.deepStrictEqual(r.firmas, [firma]);
    assert.match(r.texto, /sesión ses-a/, `${firma}: el texto dice la sesión destino`);
    const reg = registroVigente(casa);
    assert.deepStrictEqual([reg.firma, reg.sesion, reg.destino], [firma, 'ses-coord', 'ses-a']);
    assert.deepStrictEqual(reg.corrida, { storyId: '9.91', startedAt: null });
  }
  // la historia de los criterios tiene que ser la de la corrida de ses-a
  const casa = casaNueva(t);
  tresParaOtra(casa);
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  const r = pedir(casa, `node ${MARKER} runtime-waiver ${shellPath(HISTORIA.story)} --acs 1 --for-session ses-a`, { evento: DE_LA_COORD });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /no es la historia de la ejecución de la sesión ses-a/);
});

test('EscapePhrases_SinLasDosFirmas (T17) @story-8.142 @ac-9', (t) => {
  const cat = require('../lib/signatures.js');
  // el grupo de delegated_signing no las trae; el de owner_only, sí
  const grupo = cat.expand('escape-phrases');
  assert.ok(!grupo.includes('escape:force-manual') && !grupo.includes('escape:trust-ran'), grupo.join(', '));
  assert.ok(grupo.includes('escape:TYCON_NEW_NAMES'));
  const restringe = cat.expand('escape-phrases', { restringe: true });
  assert.ok(restringe.includes('escape:force-manual') && restringe.includes('escape:trust-ran'));
  // un perfil que delega el grupo no delega trust-ran para otra sesión: pide la ventana
  const casa = casaConDesignada(t);
  const [, cmd] = tresParaOtra(casa).find(([f]) => f === 'escape:trust-ran');
  const r = pedir(casa, cmd, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['escape-phrases'] } }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  // el grupo en owner_only las sigue dejando al dueño, aunque delegated_signing las nombre
  const s = DS.delegaSinVentana({ firma: 'escape:trust-ran', sesion: 'ses-coord', destino: 'ses-a', home: casa, estado: path.join(casa, '.claude', '.tycon-pipeline'),
    perfil: () => ({ ...PERFIL, delegated_signing: ['escape:trust-ran'], owner_only: ['escape-phrases'] }), huella: () => ({ huella: HUELLA }) });
  assert.strictEqual(s.ok, false);
  assert.match(s.motivo, /sólo del dueño/);
});

// ── el ok de guardar: «save» (@story-8.143) ───────────────────────────────────────────────────────────────────────
const SAVE = `node ${MARKER} approve-save --for-session ses-a`;
const SAVE_ARGV = [MARKER, 'approve-save', '--for-session', 'ses-a'];

test('Freno_ApproveSave_FormaCanonica (T12) @story-8.143 @ac-1', (t) => {
  const casa = casaNueva(t);
  assert.deepStrictEqual(ow.firmasDelComando(SAVE), ['save']);
  const r = pedir(casa, SAVE, { evento: DE_LA_COORD });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.match(r.texto, /sesión ses-a/, 'el destino en el texto');
  for (const cmd of [`CLAUDE_CODE_SESSION_ID=ses-a node ${MARKER} approve-save`, `cd /tmp && node ${MARKER} approve-save --for-session ses-a`]) {
    const otra = casaNueva(t);
    assert.strictEqual(pedir(otra, cmd, { evento: DE_LA_COORD }).decision, 'deny', cmd);
    assert.strictEqual(registros(otra).length, 0, `${cmd}: sin registro`);
  }
});

// Una pestaña que no pide permisos (bypass y parecidos) aprueba sola lo que el freno manda a la ventana. Lo que afloja
// un control se niega ahí con el comando de la terminal; lo de rutina (un pendiente, el ok de guardar, el plan, un
// arreglo rápido dentro de su tope) se hace y queda en el registro como «hecho y avisado». En una pestaña que pregunta,
// la ventana de siempre; la delegación no usa ventana y sigue valiendo.
// 🔴 mutación: sin mirar el modo de permisos → en bypass sale 'ask' y la ventana se aprueba sola.
test('Freno_PestanaSinPermisos_NiegaLoQueAfloja_ConElComandoDeLaTerminal', (t) => {
  for (const modo of ['bypassPermissions', 'dontAsk', 'auto', 'un-modo-nuevo']) {
    const casa = casaNueva(t);
    const cmd = `node ${MARKER} clear-session ses-a --lost`;
    const r = pedir(casa, cmd, { evento: { ...DE_LA_COORD, permission_mode: modo } });
    assert.strictEqual(r.decision, 'deny', `${modo}: ${r.texto}`);
    assert.match(r.texto, /no pide permisos/, modo);
    assert.match(r.texto, /cuadro/, `${modo}: el cuadro, no la terminal`);
    assert.strictEqual(registros(casa).length, 0, `${modo}: sin registro de ventana`);
  }
  for (const modo of ['default', 'acceptEdits', 'plan']) {
    const casa = casaNueva(t);
    assert.strictEqual(pedir(casa, SAVE, { evento: { ...DE_LA_COORD, permission_mode: modo } }).decision, 'ask', modo);
  }
  // la delegación no pasa por la ventana: en una pestaña sin permisos sigue firmando
  const conSave = { ...PERFIL, delegated_signing: ['save'] };
  const r = pedir(casaConDesignada(t), SAVE, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' }, delegacion: delegacionReal({ perfil: conSave }) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'delegacion');
});

// Un evento sin el modo de la pestaña cuenta como una pestaña sin ventana: si la herramienta deja de mandarlo, la ventana
// no se aprueba sola a nombre del dueño. Lo de rutina va a «hecho y avisado»; lo de nivel 2 pide el click
test('T14 Decidir_NoPermissionMode_FollowsDecision3 @story-8.255 @ac-14', (t) => {
  const sinModo = (cmd) => { const e = evento(cmd, DE_LA_COORD); delete e.permission_mode; return e; };
  const plan = `node ${MARKER} complete-step approve-plan --approved "dale" --for-session ses-a`;
  let casa = casaNueva(t);
  const r = ow.decidir({ plataforma: 'darwin', evento: sinModo(plan), escapes: [], arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION,
    clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones: aprobacionesDePrueba() });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'avisado');
  casa = casaNueva(t);
  const w = ow.decidir({ plataforma: 'darwin', evento: sinModo(`node ${MARKER} waive-critical --rule SEC-C1 --reason "lo cubre otra capa"`), escapes: [], arbol: arbolDelFreno(), pid: 201,
    casa, ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones: aprobacionesDePrueba() });
  assert.strictEqual(w.decision, 'deny', w.texto);
  assert.match(w.texto, /click/);
  assert.strictEqual(registros(casa).length, 0, 'sin registro de ventana');
});

// Lo de nivel 2 en una pestaña sin permisos sigue negado en el freno (la sonda de la auditoría: waive-critical en bypass)
test('T18 Decidir_LevelTwoInBypassTab_StillDenied @story-8.255 @ac-18', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, `node ${MARKER} waive-critical --rule SEC-C1 --reason "lo cubre otra capa"`, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.strictEqual(registros(casa).length, 0);
});

// Lo de rutina en una pestaña sin permisos: se hace y queda «hecho y avisado». El guion pasa por los mismos controles
// que la delegación (el guardado sensible, el plan sin revisión aprobada y el cupo delegado siguen afuera).
// 🔴 rojo con el código de antes: en bypass las tres se negaban y había que firmarlas en la terminal.
test('Freno_PestanaSinPermisos_RutinaHechaYAvisada', (t) => {
  const RUTINA = [
    ['save', SAVE, SAVE_ARGV],
    ['plan-approval', `node ${MARKER} complete-step approve-plan --approved "dale" --for-session ses-a`, [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale', '--for-session', 'ses-a']],
    ['adhoc-lane', `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}' --for-session ses-a`, [MARKER, 'adhoc', 'set', '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}', '--for-session', 'ses-a']],
  ];
  for (const [firma, cmd, argv] of RUTINA) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' } });
    assert.strictEqual(r.decision, 'allow', `${firma}: ${r.texto}`);
    assert.strictEqual(r.via, 'avisado', firma);
    assert.match(r.texto, /hecho y avisado/, firma);
    assert.strictEqual(vigentes(casa).length, 1, `${firma}: deja el registro que consume el guion`);
    // el guion firma con la vía nueva, y lo que comprueba antes lo comprueba como la delegación
    let viaDeAntes = null;
    const avisos = [];
    const e = ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-coord',
      antes: (via) => { viaDeAntes = via; return null; }, notificar: (texto) => avisos.push(texto) });
    assert.strictEqual(e.codigo, 0, `${firma}: ${e.motivo}`);
    assert.strictEqual(e.via, 'avisado', firma);
    assert.strictEqual(viaDeAntes, 'delegacion', `${firma}: los controles de la delegación`);
    // el ok de guardar y el arreglo rápido avisan desde su propio guion (los controles de la delegación); el resto, acá
    assert.strictEqual(avisos.length, ['save', 'adhoc-lane'].includes(firma) ? 0 : 1, `${firma}: avisa una vez`);
    const firmada = gates(casa).find((g) => g.name === `${firma}-signed`);
    assert.strictEqual(firmada && firmada.via, 'avisado', firma);
    const q = ow.quienFirmo(e, 'el-dev');
    assert.strictEqual(q.via, 'hecho y avisado', firma);
    // un control de la delegación que niega vuelve como negado, sin gastar el pedido
    const casa2 = casaNueva(t);
    pedir(casa2, cmd, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' } });
    const n = ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa2, cmd), casa: casa2, ahora: AHORA + 60000, propia: 'ses-coord',
      antes: () => ({ codigo: 2, motivo: 'toca algo sensible' }), notificar: () => {} });
    assert.strictEqual(n.codigo, 2, firma);
    assert.strictEqual(vigentes(casa2).length, 1, `${firma}: el pedido sigue sin gastar`);
  }
  // subir el tope de un arreglo rápido que ya existe sigue siendo una firma
  const casa = casaNueva(t);
  const adhoc = path.join(casa, '.claude', '.tycon-pipeline', 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'arreglo del sp', maxFiles: 3, files: [] }));
  const sube = pedir(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":7}' --for-session ses-a`, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' } });
  assert.strictEqual(sube.decision, 'deny', sube.texto);
  assert.match(sube.texto, /subir el tope/);
  const igual = pedir(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}' --for-session ses-a`, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' } });
  assert.strictEqual(igual.decision, 'allow', igual.texto);
  // y un escape que viaja con la firma de rutina no se hace sin firma
  const conEscape = pedir(casaNueva(t), SAVE, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' }, escapes: ['escape:TYCON_STATUS_GATE'] });
  assert.notStrictEqual(conEscape.decision, 'allow', conEscape.texto);
});

test('ApproveSave_SeisLlaves (T13) @story-8.143 @ac-8', (t) => {
  const conSave = { ...PERFIL, delegated_signing: ['save'] };
  const casa = casaConDesignada(t);
  const r = pedir(casa, SAVE, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: conSave }) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'delegacion');
  const e = ow.exigir({ plataforma: 'darwin', firma: 'save', argv: SAVE_ARGV, pid: 301, arbol: arbolDelGuion(casa, SAVE), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: CONTROL_DEL_GUION });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'delegacion');
  // sin cada llave, por vez: la ventana (o la negación), nunca la delegación
  const sinLlave = [
    ['la firma no está delegada', () => [casaConDesignada(t), PERFIL, DE_LA_COORD, HUELLA]],
    ['la máquina no está', () => [casaConDesignada(t), conSave, DE_LA_COORD, 'otra-huella']],
    ['la designación sin confirmar', () => [casaConDesignada(t, { confirmada: false }), conSave, DE_LA_COORD, HUELLA]],
    ['la sesión no es la designada', () => [casaConDesignada(t), conSave, { session_id: 'ses-otra' }, HUELLA]],
    ['la designada es la destino', () => [casaConDesignada(t, { designada: 'ses-a' }), conSave, { session_id: 'ses-a' }, HUELLA]],
  ];
  for (const [nombre, armar] of sinLlave) {
    const [c, perfil, ev, huella] = armar();
    const x = pedir(c, SAVE, { evento: ev, delegacion: delegacionReal({ perfil, huella }) });
    assert.notStrictEqual(x.via, 'delegacion', nombre);
  }
  // la misma story en la ejecución abierta de la coordinadora
  const misma = casaConDesignada(t);
  fs.writeFileSync(path.join(misma, '.claude', '.tycon-pipeline', 'active', 'ses-coord.json'), JSON.stringify({ sessionId: 'ses-coord', storyId: '9.99' }));
  assert.notStrictEqual(pedir(misma, SAVE, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: conSave }) }).via, 'delegacion', 'la misma story');
});

// --- el arreglo rápido: la firma adhoc-lane -------------------------------------------------------------------------

const ADHOC = `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}'`;
const ADHOC_PARA_A = `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":4}' --for-session ses-a`;
const ADHOC_PARA_A_ARGV = [MARKER, 'adhoc', 'set', '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":4}', '--for-session', 'ses-a'];

// 8.141 T8 OwnerWindow_AdhocSet_PideLaVentana @story-8.141 @ac-3 @ac-4
// 🔴 Falla con: `adhoc set` sin pedir la ventana, la ventana sin el motivo o el cupo, `get`/`clear` pidiendo firma, o
// una forma escondida (`cd … &&`, el subcomando en una variable) que no se niega.
test('8.141 T8 OwnerWindow_AdhocSet_PideLaVentana', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, ADHOC);
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.deepStrictEqual(r.firmas, ['adhoc-lane']);
  assert.match(r.texto, /Firma del dueño: ¿Abrir el arreglo rápido de una sesión, sin historia\? Sesión ses-a\./); // sin la corrida abierta (T-1404)
  assert.match(r.texto, /Qué hace: Abre un arreglo rápido sin historia, con hasta 3 archivos de implementación.*Cita de la sesión: «arreglo del sp»/);
  for (const sub of ['adhoc get', 'adhoc clear', 'adhoc clear-orphan ses-b']) {
    assert.strictEqual(pedir(casaNueva(t), `node ${MARKER} ${sub}`).decision, 'none', sub);
  }
  const conCd = pedir(casaNueva(t), `cd /r && ${ADHOC}`);
  assert.strictEqual(conCd.decision, 'deny');
  assert.match(conCd.texto, /forma exacta/);
  const codex = casaNueva(t);
  const c = pedir(codex, ADHOC, { evento: { turn_id: 'turn-1' } });
  assert.strictEqual(c.decision, 'deny');
  assert.match(c.texto, /en tu terminal: marker\.js adhoc set --reason "<motivo>" \[--max-files N\] --data sin-cambio --file <ruta> --terminal --for-session <id>/);
  assert.strictEqual(registros(codex).length, 0);
  // el subcomando en una variable cuenta como el arreglo que pasa el tope, y la forma lo niega
  const opaca = pedir(casaNueva(t), `S=set; node ${MARKER} adhoc "$S" '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"]}'`);
  assert.deepStrictEqual(opaca.firmas, ['adhoc-lane:sobre-cupo']);
  assert.strictEqual(opaca.decision, 'deny');
  // con el «Sí», el guion firma; sin pedido de la ventana, no
  const v = ow.exigir({ plataforma: 'darwin', firma: 'adhoc-lane', argv: [MARKER, 'adhoc', 'set', '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}'], pid: 301, arbol: arbolDelGuion(casa, ADHOC), casa, ahora: AHORA + 60000, propia: 'ses-a' });
  assert.strictEqual(v.codigo, 0, v.motivo);
  assert.strictEqual(v.via, 'ventana');
  const sin = casaNueva(t);
  assert.strictEqual(ow.exigir({ plataforma: 'darwin', firma: 'adhoc-lane', argv: [MARKER, 'adhoc', 'set', '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"]}'], pid: 301, arbol: arbolDelGuion(sin, ADHOC), casa: sin, ahora: AHORA + 60000, propia: 'ses-a' }).codigo, 1);
});

// El chequeo previo de `adhoc set`: el motivo de más de 200 caracteres y un tope menor que los archivos ya tocados se
// niegan antes de la ventana (o de la terminal), con el guion de verdad en modo de chequeo.
// 🔴 rojo con el código de antes: `adhoc-lane` no tenía chequeo previo, la ventana se abría y el «Sí» se perdía; y el
// tope menor que lo tocado ni siquiera lo frenaba el guion.
test('OwnerWindow_AdhocSet_ChequeoPrevio_MotivoLargoYTopeMenorQueLoTocado', (t) => {
  assert.ok(ow.CON_PRECHEQUEO.has('adhoc-lane'), 'adhoc-lane pasa por el chequeo previo');
  const casa = casaNueva(t);
  const largo = 'x'.repeat(201);
  const motivoLargo = ow.comprobarConElGuion({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', JSON.stringify({ reason: largo })], cwd: casa, sesion: 'ses-a', casa });
  assert.ok(motivoLargo && motivoLargo.niega, JSON.stringify(motivoLargo));
  assert.match(motivoLargo.niega, /hasta 200 caracteres/);
  const adhoc = path.join(casa, '.claude', '.tycon-pipeline', 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  execFileSync('git', ['init', '-q', casa]);
  const tocados = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => { const f = path.join(casa, 'src', `${n}.js`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x\n'); return f; });
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'arreglo del sp', maxFiles: 8, files: tocados }));
  const menor = ow.comprobarConElGuion({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del sp', allowedFiles: ['src/a.js'], maxFiles: 5 })], cwd: casa, sesion: 'ses-a', casa });
  assert.ok(menor && menor.niega, JSON.stringify(menor));
  assert.match(menor.niega, /ya tocó 6 archivos/);
  // el mismo pedido con un tope que alcanza llega a la firma
  const alcanza = ow.comprobarConElGuion({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del sp', allowedFiles: ['src/a.js'], maxFiles: 6 })], cwd: casa, sesion: 'ses-a', casa });
  assert.deepStrictEqual(alcanza, { ok: true });
  // y el freno, con ese chequeo, no abre la ventana
  const r = pedir(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":5}'`, { comprobar: (o) => ow.comprobarConElGuion({ ...o, casa }) });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /No abrí la ventana/);
  assert.strictEqual(vigentes(casa).length, 0);
});

// 8.141 T8b OwnerWindow_AdhocSet_MotivoConFlags_PideLaVentana @story-8.141 @ac-4 @ac-6
// Prueba que confirmó el pase adversarial (false-positive-edge-1): el freno miraba el texto entero del comando, y un
// motivo que nombra un flag o una variable de sesión negaba la ventana y la delegación.
// 🔴 Falla con: un motivo legítimo que nombra `--ok`, `--quote`, `--relayed-by` o CLAUDE_CODE_SESSION_ID negado; o esas
// formas como argumento de verdad (fuera del motivo) que dejan de negarse.
test('8.141 T8b OwnerWindow_AdhocSet_MotivoConFlags_PideLaVentana', (t) => {
  for (const motivo of ['el flag --ok del CLI no anda', 'el parser de --quote rompe con tildes', 'falta --relayed-by en la ayuda', 'on-prompt lee mal CLAUDE_CODE_SESSION_ID']) {
    const cmd = `node ${MARKER} adhoc set '${JSON.stringify({ reason: motivo, allowedFiles: ['src/sp.js'] })}'`;
    const r = pedir(casaNueva(t), cmd);
    assert.strictEqual(r.decision, 'ask', `${motivo}: ${r.texto}`);
    const d = pedir(casaConDesignada(t), `${cmd} --for-session ses-a`, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['adhoc-lane'] } }) });
    assert.strictEqual(d.decision, 'allow', `${motivo} (delegada): ${d.texto}`);
  }
  // como argumentos de verdad siguen negándose
  assert.strictEqual(pedir(casaNueva(t), `${ADHOC} --ok`).decision, 'deny');
  assert.strictEqual(pedir(casaNueva(t), `CLAUDE_CODE_SESSION_ID=ses-z ${ADHOC}`).decision, 'deny');
  assert.strictEqual(pedir(casaNueva(t), `node ${MARKER} complete-step approve-plan --approved "dale" --quote "x"`).decision, 'deny');
});

// 8.141 T10 AdhocSet_ElChatNoAutoriza (la ventana de otro motivo) @story-8.141 @ac-8
// 🔴 Falla con: un motivo copiado del mensaje del dueño que firma con el «Sí» que el dueño dio para otro motivo.
test('8.141 T10 AdhocSet_ElChatNoAutoriza (la ventana de otro motivo)', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, ADHOC).decision, 'ask');
  const copiado = `node ${MARKER} adhoc set '{"reason":"arreglo rápido: el botón de guardar"}'`;
  const e = ow.exigir({ plataforma: 'darwin', firma: 'adhoc-lane', argv: [MARKER, 'adhoc', 'set', '{"reason":"arreglo rápido: el botón de guardar"}'], pid: 301, arbol: arbolDelGuion(casa, copiado), casa, ahora: AHORA + 60000, propia: 'ses-a' });
  assert.strictEqual(e.codigo, 1, 'el «Sí» era para otro motivo');
  assert.strictEqual(gates(casa).filter((x) => x.name === 'adhoc-lane-signed').length, 0);
});

// T-1026 AdhocSet_DeFabrica_SinRiesgoBajo_AbreLaVentana
// 🔴 Falla con: la coordinadora que abre de fábrica (el perfil no nombra adhoc-lane) un carril que no es de riesgo bajo.
test('T-1026 AdhocSet_DeFabrica_SinRiesgoBajo_AbreLaVentana', (t) => {
  const casa = casaConDesignada(t);
  const r = pedir(casa, ADHOC_PARA_A, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: PERFIL }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.notStrictEqual(registroVigente(casa).via, 'delegacion');
  assert.match(r.texto, /riesgo bajo/);
});

// 8.141 T11 AdhocSet_ForSession_Delegada_SinVentana (el freno) @story-8.141 @ac-6
// 🔴 Falla con: la designada, con todas las llaves, frenada en la ventana; o el guion que no firma con via: delegacion.
test('8.141 T11 AdhocSet_ForSession_Delegada_SinVentana', (t) => {
  const casa = casaConDesignada(t);
  const r = pedir(casa, ADHOC_PARA_A, { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['adhoc-lane'] } }) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'delegacion');
  const reg = registroVigente(casa);
  assert.strictEqual(reg.firma, 'adhoc-lane');
  assert.strictEqual(reg.sesion, 'ses-coord');
  assert.strictEqual(reg.destino, 'ses-a');
  const e = ow.exigir({ plataforma: 'darwin', firma: 'adhoc-lane', argv: ADHOC_PARA_A_ARGV, pid: 301, arbol: arbolDelGuion(casa, ADHOC_PARA_A), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: CONTROL_DEL_GUION });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'delegacion');
  assert.strictEqual(e.sesion, 'ses-coord');
});

// 8.141 T12 AdhocSet_ForSession_SinLlaves_AbreLaVentana @story-8.141 @ac-6 @ac-8 @ac-10
// 🔴 Falla con: una designada sin alguna llave que declara sin ventana (sin la clave en el perfil, con otro grupo, con la
// firma sólo del dueño, en otra máquina o sin la designación confirmada).
test('8.141 T12 AdhocSet_ForSession_SinLlaves_AbreLaVentana', (t) => {
  const conAdhoc = { ...PERFIL, delegated_signing: ['adhoc-lane'] };
  const casos = [
    ['sin approvals', casaConDesignada(t), delegacionReal({ perfil: {} }), false],
    ['con escape-phrases', casaConDesignada(t), delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['escape-phrases'] } }), false],
    ['sólo del dueño', casaConDesignada(t), delegacionReal({ perfil: { ...conAdhoc, owner_only: ['adhoc-lane'] } }), false],
    ['máquina fuera de la lista', casaConDesignada(t), delegacionReal({ perfil: conAdhoc, huella: 'ffffffffffffffff' }), true],
    ['designación sin confirmar', casaConDesignada(t, { confirmada: false }), delegacionReal({ perfil: conAdhoc }), true],
  ];
  for (const [nombre, casa, delegacion, motivo] of casos) {
    const r = pedir(casa, ADHOC_PARA_A, { evento: DE_LA_COORD, delegacion });
    assert.strictEqual(r.decision, 'ask', `${nombre}: ${r.texto}`);
    assert.notStrictEqual(registroVigente(casa).via, 'delegacion', nombre);
    if (motivo) assert.match(r.texto, /No se firmó por delegación: /, nombre);
  }
});

// 8.141 T13 AdhocSet_ForSession_ParaSiMisma @story-8.141 @ac-6 @ac-8
// 🔴 Falla con: la designada que se declara el atajo a sí misma sin ventana.
test('8.141 T13 AdhocSet_ForSession_ParaSiMisma', (t) => {
  const casa = casaConDesignada(t);
  const r = pedir(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"]}' --for-session ses-coord`,
    { evento: DE_LA_COORD, delegacion: delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['adhoc-lane'] } }) });
  assert.notStrictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.decision, 'ask');
});

// --- la salida de una ejecución perdida: la sesión que se cierra es la que nombra el comando ------------------------

/** La salida de ses-a pedida por ses-coord, cuya ejecución es otra story: el dueño lee y firma la de ses-a. */
function salidaDeOtraSesion(t, cmd, argv) {
  const casa = casaNueva(t);
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-coord.json'), JSON.stringify({ sessionId: 'ses-coord', storyId: '9.92', storyPath: '/r/specs/story-9.92.md' }));
  const r = pedir(casa, cmd, { evento: DE_LA_COORD });
  assert.strictEqual(r.decision, 'ask', `${cmd}: ${r.texto}`);
  assert.match(r.texto, /Historia 9\.99 \(sin título en su archivo\), sesión ses-a\./, `${cmd}: la story y la sesión que se cierran`);
  assert.doesNotMatch(r.texto, /9\.92/, `${cmd}: no la de quien pide`);
  const reg = registroVigente(casa);
  assert.strictEqual(reg.sesion, 'ses-coord', cmd);
  assert.strictEqual(reg.destino, 'ses-a', cmd);
  const e = ow.exigir({ plataforma: 'darwin', firma: 'lost-run', argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-coord' });
  assert.strictEqual(e.codigo, 0, `${cmd}: ${e.motivo}`);
  assert.strictEqual(e.destino, 'ses-a', cmd);
  const g = gates(casa).filter((x) => x.name === 'lost-run-signed');
  assert.strictEqual(g.length, 1, cmd);
  assert.strictEqual(g[0].sesion, 'ses-coord', cmd);
  assert.strictEqual(g[0].destino, 'ses-a', cmd);
}

test('OwnerWindow_SalidaPerdidaSinForSession_MuestraLaSesionQueCierra', (t) => {
  salidaDeOtraSesion(t, `node ${MARKER} clear-session ses-a --lost`, [MARKER, 'clear-session', 'ses-a', '--lost']);
});

test('OwnerWindow_SalidaPerdidaConForSessionIgual_MuestraLaSesionQueCierra', (t) => {
  salidaDeOtraSesion(t, `node ${MARKER} clear-session ses-a --lost --for-session=ses-a`, [MARKER, 'clear-session', 'ses-a', '--lost', '--for-session=ses-a']);
});

test('OwnerWindow_SalidaPerdidaConDosSesiones_NoSePide', (t) => {
  const casa = casaNueva(t);
  for (const cmd of [`node ${MARKER} clear-session ses-a --lost --for-session ses-b`, `node ${MARKER} clear-session ses-a --lost --for-session=ses-b`]) {
    const r = pedir(casa, cmd, { evento: DE_LA_COORD });
    assert.strictEqual(r.decision, 'deny', `${cmd}: ${r.texto}`);
    assert.match(r.texto, /nombra la sesión ses-a/, cmd);
  }
  assert.strictEqual(vigentes(casa).length, 0, 'no quedó ningún pedido');
});

test('OwnerWindow_RestoreDeOtraSesion_FirmaParaQuienLoTrae', (t) => {
  // restore rearma la ejecución perdida de ses-b en la sesión que corre el comando: ése es el destino que se firma
  const casa = casaNueva(t);
  const cmd = `node ${MARKER} restore ses-b`;
  const r = pedir(casa, cmd);
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.match(r.texto, /sesión ses-a\./);
  assert.strictEqual(registroVigente(casa).destino, 'ses-a');
  const e = ow.exigir({ plataforma: 'darwin', firma: 'lost-run', argv: [MARKER, 'restore', 'ses-b'], pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-a' });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.destino, 'ses-a');
});

// --- quién aprueba: el dueño en los repos del arnés, vos en los demás -----------------------------------------------

// aprobador T5 OwnerWindow_RepoDeProducto_LoAprobasVos
// 🔴 Falla con: la ventana de un repo de producto que dice «Firma del dueño», o el freno que no mira la carpeta del
// evento para decidirlo.
test('aprobador T5 OwnerWindow_RepoDeProducto_LoAprobasVos', (t) => {
  const vistas = [];
  const r = pedir(casaNueva(t), ADHOC, { evento: { cwd: '/repos/producto' }, aprobador: (cwd) => { vistas.push(cwd); return APPROVERS.dev; } });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.match(r.texto, /^Lo aprobás vos: ¿Abrir el arreglo rápido de una sesión, sin historia\? Sesión ses-a\./); // sin la corrida abierta (T-1404)
  assert.doesNotMatch(r.texto, /dueño/);
  assert.doesNotMatch(r.texto, /terminal/);
  assert.deepStrictEqual(vistas, ['/repos/producto'], 'decide con la carpeta del evento');
  // en el repo del arnés, el dueño
  assert.match(pedir(casaNueva(t), ADHOC).texto, /^Firma del dueño: /);
});

// aprobador T6 OwnerWindow_Terminal_LoAprobasVos
// 🔴 Falla con: la firma en la terminal o la ventana nueva de Windows de un repo de producto que dicen «el dueño».
test('aprobador T6 OwnerWindow_Terminal_LoAprobasVos', (t) => {
  const casa = casaNueva(t);
  const argv = [MARKER, 'complete-step', 'approve-plan', '--terminal', '--for-session', 'ses-a'];
  const DEV = () => APPROVERS.dev;
  let pregunta = null;
  const r = ow.exigir({ firma: 'plan-approval', argv, propia: '_nosession', casa, ahora: AHORA, aprobador: DEV,
    tty: { windows: false, hay: () => true, preguntar: (p) => { pregunta = p; return 'no'; } } });
  assert.strictEqual(r.codigo, 1);
  assert.match(pregunta, /Lo aprobás vos: aprobar el plan de una story, sesión ses-a\./);
  const sinTerminal = ow.exigir({ firma: 'plan-approval', argv, propia: '_nosession', casa, ahora: AHORA, aprobador: DEV, tty: { windows: false, hay: () => false } });
  assert.strictEqual(sinTerminal.codigo, 2);
  assert.match(sinTerminal.motivo, /en tu terminal/);
  let titulo = null;
  ow.exigir({ firma: 'plan-approval', argv, propia: '_nosession', casa, ahora: AHORA, aprobador: DEV, salir: () => {},
    tty: { windows: true, enVentana: () => false, abrir: (o) => { titulo = o.titulo; return { estado: 'cerrada', codigo: 1 }; } } });
  assert.strictEqual(titulo, 'Lo aprobás vos');
});

// --- la designación de la coordinadora ---------------------------------------------------------------------------

/** Un repo de git de prueba, con su ruta real (la que devuelve git). */
function repoDePrueba(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pendiente-repo-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q', d]);
  return fs.realpathSync(d);
}

test('Plan_ForSession_DesignacionDeOtraSesion_Ventana: la confirmación de una designación vieja no delega a la sesión nueva', (t) => {
  // la designada es otra sesión (la de hace días), confirmada: la coordinadora de hoy firma con ventana
  const casa = casaConDesignada(t, { designada: 'ses-coord-vieja' });
  const r = pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal() });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.match(r.texto, /No se firmó por delegación: la sesión del pedido no es la designada/);
});

// --- el chequeo antes de la ventana -----------------------------------------------------------------------------------
//
// Una ventana que el guion rechaza después del «Sí» es una firma perdida: el freno corre antes el guion en modo de
// chequeo y, si se negaría, no la abre.

const EXTRA = GUIONES.find((g) => g[0] === 'extra-round');

// 🔴 Falla con: la ventana abierta (o su registro escrito) para un comando que el guion iba a rechazar.
test('Precheck_GuionQueSeNegaria_NoAbreLaVentana', (t) => {
  for (const [firma, cmd] of GUIONES.filter((g) => ow.CON_PRECHEQUEO.has(g[0]))) {
    const casa = casaNueva(t);
    let visto = null;
    const r = pedir(casa, cmd, { comprobar: (o) => { visto = o; return { niega: '🛑 falta la nota de la tercera vuelta' }; } });
    assert.strictEqual(r.decision, 'deny', `${cmd}: ${r.texto}`);
    assert.match(r.texto, /No abrí la ventana/);
    assert.match(r.texto, /falta la nota de la tercera vuelta/, 'dice lo que contestó el guion');
    assert.strictEqual(vigentes(casa).length, 0, `${cmd}: sin registro`);
    assert.strictEqual(visto.firma, firma);
    assert.strictEqual(visto.sesion, 'ses-a');
    assert.strictEqual(visto.casa, casa);
    assert.deepStrictEqual(visto.palabras, ow.canonica(cmd));
  }
});

// 🔴 Falla con: un chequeo que no contesta (o se cae) cerrando la ventana: ante la duda se abre como siempre.
test('Precheck_GuionEnRegla_SinRespuestaOCaido_AbreLaVentana', (t) => {
  for (const comprobar of [() => ({ ok: true }), () => null, () => { throw new Error('se cayó'); }]) {
    const casa = casaNueva(t);
    const r = pedir(casa, EXTRA[1], { comprobar });
    assert.strictEqual(r.decision, 'ask', r.texto);
    assert.strictEqual(vigentes(casa).length, 1);
  }
});

// 🔴 Falla con: el chequeo corrido para una firma sin chequeo o para la que ya delegó el perfil.
test('Precheck_SoloParaSusFirmasYSinDelegar', (t) => {
  let llamado = 0;
  const comprobar = () => { llamado++; return { niega: 'no' }; };
  // (el arreglo rápido tiene chequeo previo desde que el motivo largo y el tope menor se niegan antes de la ventana)
  for (const cmd of [SIGN_FILE('dod_runtime_exempt', '/r/specs/story-9.99.md')]) {
    const r = pedir(casaNueva(t), cmd, { comprobar });
    assert.strictEqual(r.decision, 'ask', `${cmd}: ${r.texto}`);
  }
  const casa = casaConDesignada(t);
  const r = pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal(), comprobar });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(llamado, 0);
});

// 🔴 Falla con: el guion en modo de chequeo que firma, gasta el pedido o no lo dice por la salida.
test('Precheck_ExigirEnModoDeChequeo_NoFirmaNiGasta', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, PLAN, { evento: DE_LA_COORD }).decision, 'ask');
  let salida = '';
  let codigo = null;
  const base = { firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: 'ses-coord',
    env: { [ow.PRECHEQUEO]: '1' }, escribir: (s) => { salida += s; }, salir: (c) => { codigo = c; } };
  const e = ow.exigir(base);
  assert.strictEqual(codigo, 0);
  assert.strictEqual(e.prechequeo, true);
  assert.ok(salida.split('\n').includes(ow.PRECHEQUEO_OK), salida);
  assert.strictEqual(vigentes(casa).length, 1, 'el pedido sigue sin gastar');
  assert.strictEqual(gates(casa).length, 0, 'sin renglón de firma');
  // lo que el guion comprueba antes de la firma corre también en el chequeo, y su negativa vuelve tal cual
  salida = '';
  codigo = null;
  let via = null;
  const n = ow.exigir({ ...base, antes: (v) => { via = v; return { codigo: 2, motivo: 'la corrida no está limpia' }; } });
  assert.deepStrictEqual([n.codigo, n.motivo, via, codigo, salida], [2, 'la corrida no está limpia', 'ventana', null, '']);
  assert.strictEqual(vigentes(casa).length, 1);
  // con --terminal, el chequeo no pregunta nada en la terminal
  const tty = { windows: false, hay: () => { throw new Error('preguntó'); }, preguntar: () => { throw new Error('preguntó'); } };
  ow.exigir({ ...base, argv: [...PLAN_ARGV, '--terminal'], tty, antes: (v) => { via = v; return null; } });
  assert.strictEqual(via, 'terminal');
  assert.strictEqual(codigo, 0);
  assert.strictEqual(gates(casa).length, 0);
});

// 🔴 Falla con: el chequeo de verdad que no corre el guion, o que lo deja escribir.
test('Precheck_ElGuionDeVerdad_NiegaSinCorridaYNoEscribe', (t) => {
  const casa = casaNueva(t);
  const rd = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-pre-'));
  t.after(() => fs.rmSync(rd, { recursive: true, force: true }));
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const foto = () => fs.readdirSync(estado, { recursive: true }).sort();
  const antes = foto();
  for (const cmd of [`node ${MARKER} approve-save`, `node ${MARKER} complete-step approve-plan --approved "dale"`]) {
    const c = ow.comprobarConElGuion({ palabras: ow.canonica(cmd), cwd: rd, sesion: 'ses-sin-corrida', casa });
    assert.ok(c && c.niega, `${cmd}: ${JSON.stringify(c)}`);
    assert.match(c.niega, /ses-sin-corrida|ejecución|marker/i, cmd);
  }
  assert.deepStrictEqual(foto(), antes, 'las negativas no escribieron nada en la casa');
  // con la corrida abierta, el ok de guardar llega a la firma: el chequeo dice que sí, sin firmar ni escribir
  const git = (...a) => spawnSync('git', ['-C', rd, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
  fs.writeFileSync(path.join(rd, 'story.md'), '---\nstory: 9.99\n---\n');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
  fs.writeFileSync(path.join(estado, 'active', 'ses-ok.json'), JSON.stringify({ sessionId: 'ses-ok', storyId: '9.99', storyPath: path.join(rd, 'story.md'), repoPath: rd,
    startedAt: new Date(AHORA).toISOString() }));
  const antesDelOk = foto();
  const ok = ow.comprobarConElGuion({ palabras: ow.canonica(`node ${MARKER} approve-save`), cwd: rd, sesion: 'ses-ok', casa });
  assert.deepStrictEqual(ok, { ok: true });
  assert.deepStrictEqual(foto(), antesDelOk, 'el chequeo no escribió nada en la casa');
  assert.ok(!fs.readFileSync(path.join(estado, 'active', 'ses-ok.json'), 'utf8').includes('saveOk'), 'ni el ok en el marcador');
});

// 🔴 Falla con: aprobar el plan fuera de orden con la ventana abierta, o el chequeo que deja su renglón cuando pasa.
test('Precheck_AprobarElPlan_FueraDeOrdenNiegaYEnOrdenNoEscribe', (t) => {
  const casa = casaNueva(t);
  const rd = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-plan-'));
  t.after(() => fs.rmSync(rd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(rd, 'story.md'), '---\nstory: 9.99\n---\n\n## Acceptance Criteria\n- AC1: x\n');
  planEscrito(rd, '9.99', path.join(rd, 'story.md'));
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const marcador = (pendientes) => fs.writeFileSync(path.join(estado, 'active', 'ses-p.json'), JSON.stringify({ sessionId: 'ses-p', storyId: '9.99',
    storyPath: path.join(rd, 'story.md'), repoPath: rd, startedAt: new Date(AHORA).toISOString(), stepScheme: 2, stepsCompleted: ['validate-story', 'plan'].filter((s) => !pendientes.includes(s)),
    stepsPending: [...pendientes, 'approve-plan', 'implement'] }));
  const palabras = ow.canonica(`node ${MARKER} complete-step approve-plan --approved "dale, seguí"`);
  const gatesLog = path.join(estado, 'gates.log');
  const renglones = () => { try { return fs.readFileSync(gatesLog, 'utf8').split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; } };
  marcador(['plan']);
  const no = ow.comprobarConElGuion({ palabras, cwd: rd, sesion: 'ses-p', casa });
  assert.ok(no && no.niega, JSON.stringify(no));
  assert.match(no.niega, /pendiente/);
  assert.strictEqual(renglones().filter((g) => g.name === 'step-order' && g.status === 'blocked').length, 1, 'la negativa queda anotada una vez');
  // fuera de orden a conciencia: el chequeo pasa y el renglón del desvío lo deja el comando de verdad, no el chequeo
  const desvio = ow.comprobarConElGuion({ palabras: [...palabras, '--out-of-order'], cwd: rd, sesion: 'ses-p', casa });
  assert.deepStrictEqual(desvio, { ok: true });
  assert.ok(!fs.existsSync(path.join(estado, 'bypass.log')), 'el chequeo no anotó el desvío');
  marcador([]);
  const antes = fs.readFileSync(path.join(estado, 'active', 'ses-p.json'), 'utf8');
  const n = renglones().length;
  const si = ow.comprobarConElGuion({ palabras, cwd: rd, sesion: 'ses-p', casa });
  assert.deepStrictEqual(si, { ok: true });
  assert.strictEqual(renglones().length, n, 'el chequeo que pasa no anota nada');
  assert.strictEqual(fs.readFileSync(path.join(estado, 'active', 'ses-p.json'), 'utf8'), antes, 'ni aprueba el plan');
});

// Las otras firmas de guion con requisitos propios pasan por el mismo chequeo. Quedan sin chequeo el carril, que no
// tiene requisitos antes de la firma, y las cuatro firmas sobre un archivo.
const CON_REQUISITOS = ['plan-approval', 'extra-round', 'save', 'atdd-skip', 'control-change', 'refresh-after-main', 'critical-waiver', 'runtime-waiver',
  'manual-test', 'lost-run', 'adversarial-skip', 'review-skip', 'escape:force-manual', 'escape:trust-ran', 'adhoc-lane', 'adhoc-lane:sobre-cupo',
  'designation-set', 'designation-withdraw', 'adhoc-lane:datos', 'adhoc-lane:guardado-ajeno', 'autonomy-resume', 'lost-run:particion', 'escape:no-mutation',
  'escape:cerrar-como-deuda', 'escape:rojo-esperado-de-la-matriz', 'escape:set-autonomous'];

// 🔴 Falla con: una firma de guion con requisitos que abre la ventana sin preguntarle antes al guion.
test('Precheck_LasFirmasConRequisitos_NoAbrenLaVentanaSiElGuionSeNiega', (t) => {
  assert.deepStrictEqual([...ow.CON_PRECHEQUEO].sort(), [...CON_REQUISITOS].sort());
  const otras = [
    ['adversarial-skip', `node ${MARKER} sign-adversarial-skip --story /r/specs/story-9.99.md --reason "sin código"`],
    ['atdd-skip', `node ${MARKER} sign-atdd-skip --story /r/specs/story-9.99.md --reason "sólo guías"`],
    ['escape:force-manual', `node ${MARKER} set-check dod green --force-manual`],
    ['escape:trust-ran', `node ${PIPELINE} check-count --repo /r --story /r/specs/story-9.99.md --trust-ran --ran a`],
    ['adhoc-lane', ADHOC],
    // nombrar y retirar a la coordinadora: el chequeo corre antes de dar el cuadro de sólo click
    ['designation-set', `node ${MARKER} designate-relay`],
    ['designation-withdraw', `node ${MARKER} withdraw-relay`],
    // dejar pasar el freno de los datos: también antes de dar el cuadro
    ['adhoc-lane:datos', `node ${MARKER} adhoc allow-data-change --changed "el botón pide al proceso" --recommends pasar --why "el proceso tiene su seguridad"`],
    // dejar pasar un guardado ajeno: también antes de dar el cuadro
    ['adhoc-lane:guardado-ajeno', `node ${MARKER} adhoc allow-foreign-save`],
    // cerrar una ejecución reemplazada por una partición: la bandera mal puesta se niega antes del cuadro
    ['lost-run:particion', `node ${MARKER} clear-session ses-a --lost --partition`],
    // cerrar las pruebas sin los mutantes: sin motivo o en un paso que no las corre, el guion se niega antes de la firma
    ['escape:no-mutation', `node ${MARKER} complete-step run-tests --no-mutation --reason "refactor sin código nuevo"`],
    // volver al modo autónomo: sin detención, con el botón de pánico o con el «No» del dueño se niega antes del cuadro
    ['autonomy-resume', `node ${MARKER} resume-autonomy`],
    // contestar «skip» a la pregunta del pase del código: sin pregunta o sin diff legible, el guion se niega antes del cuadro
    ['review-skip', `node ${MARKER} review-answer --kind code --choice skip`],
    // cerrar como deuda, el rojo esperado de la matriz y apagar el modo autónomo (8.323): una deuda sin anotar, un rojo
    // esperado sin ejecución en deuda o una ejecución que no hay se niegan antes de la ventana
    ['escape:cerrar-como-deuda', `node ${MARKER} close-as-debt --reason "falta la prueba en vivo" --debt DEF-9.99-a`],
    ['escape:rojo-esperado-de-la-matriz', `node ${MARKER} expect-red acmatrix --tests T1 --until 2026-11-30`],
  ];
  const vistas = new Set();
  for (const [firma, cmd] of [...GUIONES, ...otras]) {
    const casa = casaNueva(t);
    let visto = null;
    // el reloj de la prueba es de octubre: la firma con fecha de corte se mira como ya vigente
    const r = pedir(casa, cmd, { comprobar: (o) => { visto = o; return { niega: 'falta un requisito' }; }, antesDelCorte: () => false });
    assert.strictEqual(r.decision, 'deny', `${cmd}: ${r.texto}`);
    assert.match(r.texto, /No abrí la ventana.*falta un requisito/);
    assert.strictEqual(vigentes(casa).length, 0, `${cmd}: sin registro`);
    assert.strictEqual(visto && visto.firma, firma, cmd);
    vistas.add(firma);
  }
  // la refirma tras traer main ya no se firma (T-949): el freno no llega a su chequeo
  let visto = null;
  const r = pedir(casaNueva(t), `bash ${CONTROLES} approve --base origin/main`, { clasificar: () => ({ clase: 'refresh-after-main', refirma_de: 'abc' }),
    comprobar: (o) => { visto = o; return { niega: 'falta un requisito' }; } });
  assert.deepStrictEqual([r.decision, visto], ['none', null], r.texto);
  // apagar el modo autónomo (8.323) pide firma sólo con la ejecución prendida: su casa la trae
  const conAutonomo = casaNueva(t);
  const activos = path.join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(conAutonomo), 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', autonomous: true }));
  visto = null;
  const ra = pedir(conAutonomo, `node ${MARKER} set-autonomous false --for-session ses-a`, { comprobar: (o) => { visto = o; return { niega: 'falta un requisito' }; }, antesDelCorte: () => false });
  assert.strictEqual(ra.decision, 'deny', ra.texto);
  assert.match(ra.texto, /No abrí la ventana.*falta un requisito/);
  assert.strictEqual(visto && visto.firma, 'escape:set-autonomous');
  vistas.add(visto.firma);
  // el ok de guardar tiene sus pruebas arriba; pasar el tope, la suya: su chequeo corre después del click
  assert.deepStrictEqual(CON_REQUISITOS.filter((f) => !vistas.has(f)).sort(), ['adhoc-lane:sobre-cupo', 'refresh-after-main', 'save'], 'cada firma con su comando');
});

/** Una foto de lo que hay en las carpetas: cada archivo con su contenido. */
function fotoDe(...carpetas) {
  const out = {};
  for (const c of carpetas) {
    let lista = [];
    try { lista = fs.readdirSync(c, { recursive: true }); } catch (_) { /* no existe */ }
    for (const f of lista.sort()) {
      const p = path.join(c, String(f));
      if (p.includes(`${path.sep}.git${path.sep}`)) continue;
      try { out[p] = fs.statSync(p).isDirectory() ? 'carpeta' : fs.readFileSync(p, 'utf8'); } catch (_) { out[p] = '?'; }
    }
  }
  return out;
}

// 🔴 Falla con: un requisito que el guion mira después de la firma (el «Sí» se pierde), o el chequeo que escribe.
test('Precheck_LosGuionesDeVerdad_NieganLoQueAntesNegabanDespuesDeLaFirma', (t) => {
  const casa = casaNueva(t);
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const rd = repoDePrueba(t);
  const git = (...a) => spawnSync('git', ['-C', rd, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
  fs.writeFileSync(path.join(rd, 'a.txt'), 'a\n');
  fs.mkdirSync(path.join(rd, 'specs'));
  fs.writeFileSync(path.join(rd, 'specs', 'story-9.97.md'), '---\nstory: "9.97"\n---\n\n# Story 9.97\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const blob = git('rev-parse', 'HEAD:a.txt').stdout.trim();
  const chequear = (cmd, sesion = 'ses-a') => ow.comprobarConElGuion({ palabras: ow.canonica(cmd), cwd: rd, sesion, casa });
  const niega = (cmd, re, sesion) => {
    const antes = fotoDe(estado, rd);
    const c = chequear(cmd, sesion);
    assert.ok(c && c.niega, `${cmd}: ${JSON.stringify(c)}`);
    assert.match(c.niega, re, cmd);
    assert.deepStrictEqual(fotoDe(estado, rd), antes, `${cmd}: la negativa no escribió nada`);
  };
  // el guion de los controles es de la consola: corre con bash, y lo que niega es suyo. En Windows esa firma entra por su
  // entrada de node (windows-signature-routes.test.js, T3), que corre el mismo guion
  const CONTROL = process.platform === 'win32' ? `node ${shellPath(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls-window.js'))}` : `bash ${CONTROLES}`;
  niega(`${CONTROL} approve --root ${shellPath(rd)} --entries '[{"path":"a.txt","blob":"0000000"}]'`, /no coinciden con la punta/);
  // la constancia que ya está en la carpeta: igual o distinta, firmar de nuevo no escribe nada
  const carpeta = path.join(rd, '.github', 'control-changes');
  fs.mkdirSync(carpeta, { recursive: true });
  const hash = crypto.createHash('sha256').update(`a.txt\t${blob}\n`).digest('hex');
  fs.writeFileSync(path.join(carpeta, `${hash}.json`), '{"no":"es esta firma"}\n');
  niega(`${CONTROL} approve --root ${shellPath(rd)} --out .github/control-changes/ --entries '[{"path":"a.txt","blob":"${blob}"}]'`, /ya existe/);
  fs.rmSync(path.join(rd, '.github'), { recursive: true, force: true });
  // contar sin la constancia de que corrieron los revisores, sin la lista que se confía: no cuenta nada
  niega(`node ${PIPELINE} check-count --repo ${shellPath(rd)} --story ${shellPath(path.join(rd, 'specs', 'story-9.97.md'))} --trust-ran`, /--ran/);
  // preparar la prueba con navegador con una dirección que no sirve
  niega(`node ${E2E} prepare --repo ${shellPath(rd)} --story specs/story-9.97.md --url ftp://x`, /no es una dirección http/);
  // eximir un crítico en una corrida sin carpeta: el chequeo llega a la firma sin crearla
  fs.writeFileSync(path.join(estado, 'active', 'ses-w.json'), JSON.stringify({ sessionId: 'ses-w', storyId: '9.97', storyPath: path.join(rd, 'specs', 'story-9.97.md'),
    repoPath: rd, startedAt: new Date(AHORA).toISOString() }));
  const antes = fotoDe(estado, rd);
  assert.deepStrictEqual(chequear(`node ${MARKER} waive-critical --rule SEC-C1 --reason "lo cubre otra capa"`, 'ses-w'), { ok: true });
  assert.deepStrictEqual(fotoDe(estado, rd), antes, 'el chequeo no creó la carpeta de la corrida');
});

// --- la aprobación explícita: un click en el cuadro o un «aprobado» escrito (owner-approvals.js) ---------------------
// Donde la ventana no llega (una pestaña sin permisos, una sesión de fondo) la firma la da la persona sin terminal. Se
// prueba lo que tiene que pasar y lo que no: sin aprobación se niega y dice cómo aprobar; una aprobación sirve para una
// sola firma; la de otra sesión que no es la coordinadora no vale; lo irreversible sigue en la terminal.
const oaReal = require('../lib/owner-approvals.js');
// la transcripción y los ganchos se prueban en owner-approvals.test.js: acá se dan por buenos
const aprobacionesDePrueba = ({ coordinadora = null } = {}) => ({
  buscar: (o) => oaReal.buscar({ ...o, validar: () => ({ ok: true }) }),
  consumir: oaReal.consumir,
  devolver: oaReal.devolver,
  coordinadoraConfirmada: () => coordinadora,
});
const pedirSinVentana = (casa, cmd, o = {}) => ow.decidir({ plataforma: o.plataforma || 'darwin', evento: evento(cmd, { ...DE_LA_COORD, permission_mode: 'bypassPermissions', ...(o.evento || {}) }),
  escapes: o.escapes || [], arbol: o.arbol || arbolDelFreno(), pid: 201, casa, ahora: o.ahora || AHORA, delegacion: o.delegacion || SIN_DELEGACION,
  clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones: o.aprobaciones || aprobacionesDePrueba(o), topes: o.topes, lanzarAviso: o.lanzarAviso,
  ...(o.env ? { env: o.env } : {}) });
const anotarAprobacion = (casa, sesion, extra = {}) => oaReal.anotar(casa, { tipo: 'mensaje', sesion, ts: new Date(AHORA - 60000).toISOString(), texto: 'Aprobado',
  herramienta: { pid: 100, inicio: INICIO }, ...extra });
const PERDIDA = `node ${MARKER} clear-session ses-a --lost`;
const PERDIDA_ARGV = [MARKER, 'clear-session', 'ses-a', '--lost'];
const LA_RUTINA_DEL_PLAN = () => `node ${MARKER} complete-step approve-plan --approved "dale" --for-session ses-a`;

test('Aprobacion_SinClickNiMensaje_SeNiegaYDiceComoAprobarSinTerminal', (t) => {
  const casa = casaNueva(t);
  const r = pedirSinVentana(casa, PERDIDA);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /cuadro de opciones/);
  assert.match(r.texto, /«aprobado»/);
  assert.match(r.texto, /Si sale mal: la ejecución se cierra/);
  assert.doesNotMatch(r.texto, /terminal/, 'la sesión no recibe la terminal como salida (T-453)');
  assert.strictEqual(registros(casa).length, 0);
  // el cuadro va primero, armado: el chat queda para cuando no se puede mostrar
  assert.ok(r.cuadro && r.texto.includes(r.cuadro.pregunta), 'trae la pregunta entera');
  assert.match(r.cuadro.sello, /^firma lost-run · sesión ses-a · código [0-9a-f]{8}$/);
  assert.ok(r.texto.indexOf('AskUserQuestion') < r.texto.lastIndexOf('«aprobado»'), 'el «aprobado» escrito va después del cuadro');
  assert.match(r.texto, /No se lo pidas por el chat salvo/);
});

// 🔴 Falla con: un cambio de control por --entries cuyas huellas no son las de la punta que recibe el cuadro igual (el
//    dueño clickea, el comando se repite y el guion la niega: el click se perdió). Se mira antes de armar el cuadro,
//    también sin la ventana y sin el chequeo del guion (T-976)
test('ControlChange_EntriesQueNoSonLaPunta_SinCuadro (T-976)', (t) => {
  const casa = casaNueva(t);
  const rd = repoDePrueba(t);
  const git = (...a) => spawnSync('git', ['-C', rd, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8' });
  fs.mkdirSync(path.join(rd, 'scripts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(rd, 'scripts', 'ci', 'ctl.sh'), 'a=1\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const vieja = git('rev-parse', 'HEAD:scripts/ci/ctl.sh').stdout.trim();
  fs.writeFileSync(path.join(rd, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=2\n');
  git('commit', '-qam', 'cambio');
  const punta = git('rev-parse', 'HEAD:scripts/ci/ctl.sh').stdout.trim();
  const pide = (blob) => pedirSinVentana(casa, `bash ${CONTROLES} approve --root ${shellPath(rd)} --entries '${JSON.stringify([{ path: 'scripts/ci/ctl.sh', blob }])}'`, { evento: { session_id: 'ses-a' } });
  for (const blob of [vieja, 'borrado']) {
    const r = pide(blob);
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.ok(!r.cuadro, `sin cuadro: ${r.texto}`);
    assert.match(r.texto, /no coinciden con la punta/, r.texto);
    assert.match(r.texto, new RegExp(`scripts/ci/ctl\\.sh \\(firma ${blob.slice(0, 12)}, la punta tiene ${punta.slice(0, 12)}\\)`), r.texto);
    assert.doesNotMatch(r.texto, /AskUserQuestion/, r.texto);
    // el texto lleva a los dos comandos que arman la lista de nuevo: la de los controles y la del banco de la base
    assert.match(r.texto, /pending/, r.texto);
    assert.match(r.texto, /bench-against-base\.js/, r.texto);
  }
  // una ruta con «./» adelante el guion no la busca (no está en la punta): con el blob de verdad se niega, con «borrado» no
  const conPunto = (blob) => pedirSinVentana(casa, `bash ${CONTROLES} approve --root ${shellPath(rd)} --entries '${JSON.stringify([{ path: './scripts/ci/ctl.sh', blob }])}'`, { evento: { session_id: 'ses-a' } });
  assert.match(conPunto(punta).texto, /no coinciden con la punta/);
  assert.ok(conPunto('borrado').cuadro, conPunto('borrado').texto);
  // con las huellas de la punta, el cuadro sale como siempre
  const bien = pide(punta);
  assert.strictEqual(bien.decision, 'deny', bien.texto);
  assert.ok(bien.cuadro && bien.texto.includes(bien.cuadro.pregunta), bien.texto);
});

// T-1404: el dueño aprobó juntos cerrar la corrida y el camino corto; la sesión cerró primero y el click del carril quedó
// viejo, porque la pregunta nombraba la historia de la corrida abierta. El camino corto es sin historia: su pregunta no
// depende de la corrida, y el sello sigue atado al pedido y a sus archivos
test('Cuadro_CaminoCorto_NoCambiaAlCerrarLaCorrida_OtroPedidoSigueSiendoOtro (T-1404)', (t) => {
  const casa = casaNueva(t);
  const marcador = path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-a.json');
  const pedido = (json) => [MARKER, 'adhoc', 'set', json];
  const JSON1 = '{"reason":"arreglar el aviso del carril","maxFiles":3}';
  for (const firma of ['adhoc-lane', 'adhoc-lane:sobre-cupo']) {
    fs.writeFileSync(marcador, JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
    const conCorrida = ow.cuadroPara({ firma, palabras: pedido(JSON1), destino: 'ses-a', casa, sesion: 'ses-a' });
    assert.ok(!conCorrida.error, conCorrida.error);
    assert.doesNotMatch(conCorrida.pregunta, /Historia 9\.99/, `${firma}: el camino corto no nombra la corrida abierta`);
    const otroConCorrida = ow.cuadroPara({ firma, palabras: pedido('{"reason":"otra cosa distinta","maxFiles":3}'), destino: 'ses-a', casa, sesion: 'ses-a' });
    // cerrar la corrida deja el marcador sin historia: la pregunta y el sello son los mismos
    fs.writeFileSync(marcador, JSON.stringify({ sessionId: 'ses-a' }));
    const sinCorrida = ow.cuadroPara({ firma, palabras: pedido(JSON1), destino: 'ses-a', casa, sesion: 'ses-a' });
    assert.strictEqual(sinCorrida.pregunta, conCorrida.pregunta, firma);
    assert.strictEqual(sinCorrida.sello, conCorrida.sello, firma);
    // otro pedido, con o sin corrida, sigue siendo otra pregunta y otro sello
    assert.notStrictEqual(otroConCorrida.sello, sinCorrida.sello, `${firma}: otro pedido es otra aprobación`);
    assert.notStrictEqual(otroConCorrida.pregunta, sinCorrida.pregunta, firma);
  }
  // otros archivos: otro sello aunque el motivo sea el mismo
  fs.mkdirSync(path.join(casa, 'trabajo', 'scripts'), { recursive: true });
  const conArchivos = (lista) => ow.cuadroPara({ firma: 'adhoc-lane', palabras: pedido(JSON.stringify({ reason: 'arreglar el aviso del carril', datos: 'sin-cambio', allowedFiles: lista })), cwd: path.join(casa, 'trabajo'), destino: 'ses-a', casa, sesion: 'ses-a' });
  assert.notStrictEqual(conArchivos(['scripts/a.js']).sello, conArchivos(['scripts/b.js']).sello, 'otros archivos son otra aprobación');
  // una firma sobre la corrida sigue nombrando su historia
  fs.writeFileSync(marcador, JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  const deLaCorrida = ow.cuadroPara({ firma: 'escape:cerrar-la-ejecucion', palabras: [MARKER, 'clear'], destino: 'ses-a', casa, sesion: 'ses-a' });
  assert.ok(!deLaCorrida.error, deLaCorrida.error);
  assert.match(deLaCorrida.pregunta, /Historia 9\.99/, deLaCorrida.pregunta);
  // ninguna firma del camino corto nombra la corrida: las que se arman sin más estado que el marcador, todas
  const { SIGNATURES } = require('../lib/signatures.js');
  const delCarril = SIGNATURES.map((x) => x.id).filter((id) => id === 'adhoc-lane' || id.startsWith('adhoc-lane:'));
  assert.ok(delCarril.length >= 5, delCarril.join(' '));
  let armadas = 0;
  for (const firma of delCarril) {
    const q = ow.cuadroPara({ firma, palabras: pedido(JSON1), destino: 'ses-a', casa, sesion: 'ses-a' });
    if (q.error) continue;
    armadas += 1;
    assert.doesNotMatch(q.pregunta, /Historia 9\.99/, `${firma}: ${q.pregunta}`);
  }
  assert.ok(armadas >= 2, `se armaron ${armadas} cuadros del camino corto`);
});

// 🔴 Falla con (T-1408): la huella del arreglo rápido lleva la raíz resuelta sólo con repos hermanos; con una lista
// relativa de un solo repo, el mismo pedido desde otro repo daba el mismo sello y el click dado en uno servía en el otro
test('Cuadro_CaminoCorto_ListaDeUnSoloRepo_OtroRepoEsOtroSello (T-1408)', (t) => {
  const casa = casaNueva(t);
  const repo = (nombre) => {
    const raiz = path.join(casa, nombre);
    fs.mkdirSync(path.join(raiz, 'scripts'), { recursive: true });
    execFileSync('git', ['init', '-q', raiz], { windowsHide: true });
    return raiz;
  };
  const json = JSON.stringify({ reason: 'arreglar el aviso del carril', datos: 'sin-cambio', allowedFiles: ['scripts/a.js'] });
  const desde = (cwd) => ow.cuadroPara({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', json], cwd, destino: 'ses-a', casa, sesion: 'ses-a' });
  const a = desde(repo('repo-a'));
  const b = desde(repo('repo-b'));
  assert.ok(!a.error && !b.error, a.error || b.error);
  assert.notStrictEqual(a.sello, b.sello, 'el mismo pedido en otro repo es otra aprobación');
  // el mismo repo, el mismo sello
  assert.strictEqual(desde(path.join(casa, 'repo-a')).sello, a.sello);
  // otra carpeta del mismo repo abre otros archivos: otro sello (Fable)
  fs.mkdirSync(path.join(casa, 'repo-a', 'paquete', 'scripts'), { recursive: true });
  assert.notStrictEqual(desde(path.join(casa, 'repo-a', 'paquete')).sello, a.sello, 'otra carpeta es otra aprobación');
  // con --repo, la lista se resuelve contra ese repo, como en el guion: el cwd no cambia el sello (Fable)
  const conRepo = (cwd) => ow.cuadroPara({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', json, '--repo', path.join(casa, 'repo-b')], cwd, destino: 'ses-a', casa, sesion: 'ses-a' });
  assert.strictEqual(conRepo(path.join(casa, 'repo-a')).sello, conRepo(path.join(casa, 'repo-b')).sello);
  assert.notStrictEqual(conRepo(path.join(casa, 'repo-a')).sello, a.sello, '--repo de otro repo es otra aprobación');
  // --for-session de la propia sesión, sin su carpeta ubicada: se resuelve contra la del pedido, como el guion (Fable)
  fs.rmSync(path.join(casa, '.claude', 'projects'), { recursive: true, force: true });
  const propia = (cwd) => ow.cuadroPara({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', json, '--for-session', 'ses-a'], cwd, destino: 'ses-a', casa, sesion: 'ses-a' });
  assert.notStrictEqual(propia(path.join(casa, 'repo-a')).sello, propia(path.join(casa, 'repo-b')).sello, '--for-session propio en otro repo es otra aprobación');
});

test('Cuadro_ElMismoComandoDaElMismoCuadro_DesdeLaSesionODesdeLaCoordinadora', (t) => {
  const casa = casaNueva(t);
  const JSON1 = '{"reason":"arreglar el aviso","maxFiles":3}';
  const palabras = (...r) => [MARKER, 'adhoc', 'set', JSON1, ...r];
  const propia = ow.cuadroPara({ firma: 'adhoc-lane', palabras: palabras(), destino: 'ses-a', casa, sesion: 'ses-a' });
  const ajena = ow.cuadroPara({ firma: 'adhoc-lane', palabras: palabras('--for-session', 'ses-a'), destino: 'ses-a', casa, sesion: 'ses-coord' });
  assert.deepStrictEqual(propia, ajena);
  assert.match(propia.pregunta, /Qué hace: Abre un arreglo rápido sin historia, con hasta 3 archivos.*Cita de la sesión: «arreglar el aviso»/);
  const otro = ow.cuadroPara({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', '{"reason":"otra cosa distinta","maxFiles":3}'], destino: 'ses-a', casa, sesion: 'ses-a' });
  assert.notStrictEqual(otro.sello, propia.sello, 'otro comando es otra aprobación');
  // el cambio de control muestra los archivos en cantidad y zonas (8.275), no el JSON ni las rutas
  const c = ow.cuadroPara({ firma: 'control-change', palabras: [`${MARKER}/../run-base-controls.sh`, 'approve', '--root', '/r', '--entries', '[{"path":"scripts/a.js","blob":"b1"},{"path":"scripts/b.js","blob":"b2"}]'], destino: 'ses-a', casa, sesion: 'ses-a' });
  // T-615: las zonas sin los nombres en la pregunta; los nombres, en el detalle
  assert.match(c.pregunta, /Archivos: 2 archivos: 2 de código\./);
  assert.ok(c.detalle.includes('Archivos: 2 archivos: 2 de código (a y b)'), JSON.stringify(c.detalle));
  // toda firma del catálogo dice qué pasa si sale mal
  const { SIGNATURES } = require('../lib/signatures.js');
  for (const s of SIGNATURES) assert.ok(s.ifWrong && s.ifWrong.length > 10, s.id);
});

test('Aprobacion_NoContoYFirmoLaDelegacion_ElComandoLoDice', (t) => {
  const casa = casaConDesignada(t);
  const noVale = { ...aprobacionesDePrueba(), buscar: () => ({ ok: false, motivo: 'la aprobación no vale: la pregunta no es la del guion' }) };
  assert.strictEqual(pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal(), aprobaciones: noVale }).via, 'delegacion');
  const dichos = [];
  const e = ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: () => null, avisarSinAprobacion: (x) => dichos.push(x) });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.match(dichos.join(''), /no contó la aprobación de la persona, y esto se firmó por delegacion: la aprobación no vale: la pregunta no es la del guion/);
  // sin aprobación ninguna es lo normal de la delegación: no hay nada que avisar
  const casa2 = casaConDesignada(t);
  const nada = { ...aprobacionesDePrueba(), buscar: () => ({ ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo' }) };
  pedir(casa2, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal(), aprobaciones: nada });
  const otros = [];
  ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa2, PLAN), casa: casa2, ahora: AHORA + 60000, propia: 'ses-coord', antes: () => null, avisarSinAprobacion: (x) => otros.push(x) });
  assert.deepStrictEqual(otros, []);
});

test('Aprobacion_SaltearElPaseYaNoEsDeLaTerminal', (t) => {
  const casa = casaNueva(t);
  const CMD = `node ${MARKER} sign-adversarial-skip --story 9.99 --reason "el cambio es sólo un texto"`;
  const r = pedirSinVentana(casa, CMD);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /AskUserQuestion/);
  anotarAprobacion(casa, 'ses-coord');
  const con = pedirSinVentana(casa, CMD);
  assert.deepStrictEqual([con.decision, con.via], ['allow', 'mensaje'], con.texto);
});

test('Aprobacion_ConfirmarLaCoordinadora_ConUnClickEnSuPestana', (t) => {
  const casa = casaNueva(t);
  const CMD = `node ${shellPath(path.join(__dirname, '..', 'lib', 'delegated-signing.js'))} confirm-designation`;
  assert.deepStrictEqual([...ow.firmasDelComando(CMD)], ['designation-confirm']);
  assert.deepStrictEqual([...ow.firmasDelComando(`node /x/delegated-signing.js otra-cosa`)], []);
  const sin = pedirSinVentana(casa, CMD);
  assert.strictEqual(sin.decision, 'deny', sin.texto);
  assert.match(sin.texto, /firma designation-confirm/);
  anotarAprobacion(casa, 'ses-coord', { tipo: 'click', tool_use_id: 'toolu_1' });
  assert.strictEqual(pedirSinVentana(casa, CMD).via, 'click');
  // no se corre para otra sesión: la confirma la designada en su pestaña
  const otra = pedirSinVentana(casaNueva(t), `${CMD} --for-session ses-a`);
  assert.strictEqual(otra.decision, 'deny');
  assert.match(otra.texto, /no se corre desde la pestaña de otra sesión/);
});

// Una firma delegada corre sin negar, y el cuadro sólo lo da el freno al negar: pedir más que el cupo y recortarlo callado
// dejaba a la coordinadora sin cuadro que mostrar, y a la persona con un arreglo que no pidió.
const ADHOC_GRANDE = `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":7}' --for-session ses-a`;
const pedirConDelegacion = (casa, cmd, o = {}) => pedirSinVentana(casa, cmd, { ...o, coordinadora: 'ses-coord', delegacion: () => ({ ok: true, maquina: 'm' }) });

test('Adhoc_PideMasQueElCupoDelegado_NoDelega_DaElCuadro', (t) => {
  const casa = casaNueva(t);
  const r = pedirConDelegacion(casa, ADHOC_GRANDE);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /supera los 5 archivos/);
  assert.match(r.texto, /firma adhoc-lane · sesión ses-a · código /, 'el cuadro va armado');
  assert.strictEqual(registros(casa).length, 0);
});

test('Adhoc_DentroDelCupo_SigueDelegando', (t) => {
  const casa = casaNueva(t);
  const r = pedirConDelegacion(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":5}' --for-session ses-a`);
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'delegacion'], r.texto);
});

// 🔴 Falla con: la coordinadora nombrándose con otras mayúsculas (`--for-session SES-COORD`) entraba por el camino de
// «otra sesión», y «_NOSESSION» pasaba como una sesión. En un disco que no distingue mayúsculas son el mismo marcador
// (T-1006): se niega y se pide el nombre escrito igual.
test('Destino_LaPropiaSesionConOtrasMayusculas_SeNiega (T-1006)', (t) => {
  const casa = casaNueva(t);
  const propia = pedirConDelegacion(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":5}' --for-session SES-COORD`);
  assert.strictEqual(propia.decision, 'deny', propia.texto);
  assert.match(propia.texto, /es la tuya \(ses-coord\) escrita con otras mayúsculas/);
  const sinSesion = pedirConDelegacion(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":5}' --for-session _NOSESSION`);
  assert.strictEqual(sinSesion.decision, 'deny', sinSesion.texto);
  assert.match(sinSesion.texto, /«_nosession» es el nombre de «sin sesión»/);
  assert.strictEqual(registros(casa).length, 0);
  // el guion, igual: la propia con otras mayúsculas y «_NOSESSION» no se firman
  const enElGuion = (pedida) => ow.exigir({ firma: 'adhoc-lane', argv: [MARKER, 'adhoc', 'set', '{}', '--for-session', pedida], propia: 'ses-coord', casa, ahora: AHORA, salir: () => {} });
  assert.deepStrictEqual([enElGuion('SES-COORD').codigo, /otras mayúsculas/.test(enElGuion('SES-COORD').motivo)], [1, true]);
  assert.deepStrictEqual([enElGuion('_NOSESSION').codigo, /«_nosession» es el nombre/.test(enElGuion('_NOSESSION').motivo)], [1, true]);
  // (Fable) la sesión que nombra el comando, sin --for-session: en el freno, en el guion y al fijar el destino
  const nombrada = pedirConDelegacion(casa, `node ${MARKER} clear-session SES-COORD --lost`);
  assert.strictEqual(nombrada.decision, 'deny', nombrada.texto);
  assert.match(nombrada.texto, /es la tuya \(ses-coord\) escrita con otras mayúsculas/);
  const guionNombrada = (sid) => ow.exigir({ firma: 'lost-run', argv: [MARKER, 'clear-session', sid, '--lost'], propia: 'ses-coord', casa, ahora: AHORA, salir: () => {} });
  assert.deepStrictEqual([guionNombrada('SES-COORD').codigo, /otras mayúsculas/.test(guionNombrada('SES-COORD').motivo)], [1, true]);
  assert.deepStrictEqual([guionNombrada('_NOSESSION').codigo, /«_nosession» es el nombre/.test(guionNombrada('_NOSESSION').motivo)], [1, true]);
  assert.deepStrictEqual(ow.fijarDestino({ r: { via: 'terminal', destino: '_NOSESSION' }, propia: null, leerMarcador: () => null, env: {} }).codigo, 2);
});

// 🔴 Falla con: un camino corto pedido para una sesión cuya carpeta no se conoce (sin transcripción), delegado o hecho y
// avisado sin medir si su lista es de riesgo alto (T-901): sin la carpeta lo abre una persona, por las dos vías.
test('Adhoc_SesionPedidaSinCarpeta_LoAbreUnaPersona (T-901)', (t) => {
  const casa = casaNueva(t);
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-b.json'), JSON.stringify({ sessionId: 'ses-b', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  const cmd = `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}' --for-session ses-b`;
  const d = pedirConDelegacion(casa, cmd);
  assert.notStrictEqual(d.via, 'delegacion', d.texto);
  assert.match(d.texto, /sin la carpeta del pedido/);
  const p = pedir(casa, cmd, { evento: { ...DE_LA_COORD, permission_mode: 'bypassPermissions' } });
  assert.notStrictEqual(p.via, 'avisado', p.texto);
  assert.match(p.texto, /sin la carpeta del pedido/);
});

test('Adhoc_ClickConElCuadroDelFreno_DejaElCupoPedido', (t) => {
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-coord', { tipo: 'click', tool_use_id: 'toolu_1' });
  const r = pedirConDelegacion(casa, ADHOC_GRANDE);
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
});

// La exención de comparación con main en una sesión de fondo de una historia delicada (Producto A, 20/11): el perfil la
// delega, pero el guion niega la delegación en una historia delicada y pide el click del dueño. Con el click anotado, el
// freno lo toma antes que la delegación, desde su sesión o con la sesión de fondo pidiéndola para sí.
const EXIMIR = `node ${MARKER} compare-waiver --story /r/stories/story-9.99.md --command ProdForms/build-form.js --reason "usa la red"`;

test('T1 CompareWaiver_ClickDelDuenoEnSesionDeFondo_GanaALaDelegacion — el click se toma; sin click, delegación', (t) => {
  const casa = casaNueva(t);
  const deFondo = { session_id: 'ses-a', permission_mode: 'bypassPermissions' };
  const sin = pedirConDelegacion(casa, EXIMIR, { evento: deFondo });
  assert.deepStrictEqual([sin.decision, sin.via], ['allow', 'delegacion'], sin.texto);
  const conClick = casaNueva(t);
  anotarAprobacion(conClick, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_1' });
  const r = pedirConDelegacion(conClick, EXIMIR, { evento: deFondo });
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
});

test('Adhoc_PestanaSinPermisos_PideMasQueElCupo_NoSeHaceAvisado', (t) => {
  const casa = casaNueva(t);
  const r = pedirSinVentana(casa, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":7}'`, { evento: { session_id: 'ses-a' } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /supera los 5 archivos/);
  // la carpeta del pedido es la de la casa, fuera de todo repo: sin ella sería la del proceso, el clon que corre la suite,
  // y el riesgo mediría lo que su rama ya cambió (T-1279) y daría otro veredicto en cada rama
  const casaChica = casaNueva(t);
  const chico = pedirSinVentana(casaChica, `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":5}'`, { evento: { session_id: 'ses-a', cwd: path.join(casaChica, 'trabajo') } });
  assert.deepStrictEqual([chico.decision, chico.via], ['allow', 'avisado'], chico.texto);
});

// --- pasar el tope del camino corto: lo elige la persona, con su click, en la pestaña que trabaja ---------------------
const SOBRE_CUPO = 'adhoc-lane:sobre-cupo';
const pedidoDe = (cupo, resto = '') => `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":${cupo}}'${resto}`;
const DE_LA_PROPIA = { session_id: 'ses-a' };

test('T1 AdhocSet_MasDeOcho_PideLaFirmaDeSobreCupo @story-8.181 @ac-1', (t) => {
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(9)), [SOBRE_CUPO]);
  assert.deepStrictEqual(pedir(casaNueva(t), pedidoDe(9)).firmas, [SOBRE_CUPO]);
});

// ── los topes del camino corto configurados por la organización (@story-8.182) ──────────────────────────────────────
// 🔴 Falla con: un freno que sigue con el 5 o el 8 escritos aunque el perfil diga otro tope, o que nombra otro número.
const TOPES_3_10 = { delegado: 3, maximo: 10 };

test('T12 Ventana_DelegadoConfigurado_NiegaNombrandoElValor @story-8.182 @ac-13 @ac-18 — tope delegado 3: pedir 4 se niega y dice 3', (t) => {
  const pide4 = `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":4}' --for-session ses-a`;
  const r = pedirConDelegacion(casaNueva(t), pide4, { topes: TOPES_3_10 });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /supera los 3 archivos/);
  // pedir 3 sigue delegando
  const tres = pedirConDelegacion(casaNueva(t), `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":3}' --for-session ses-a`, { topes: TOPES_3_10 });
  assert.notStrictEqual(tres.decision, 'deny', tres.texto);
  // una pestaña sin permisos, «hecho y avisado»: lo mismo
  const avisado = pedirSinVentana(casaNueva(t), `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":4}'`, { evento: { session_id: 'ses-a' }, topes: TOPES_3_10 });
  assert.strictEqual(avisado.decision, 'deny', avisado.texto);
  assert.match(avisado.texto, /supera los 3 archivos/);
  // un perfil leído de verdad: la misma lectura que usa el freno
  const { copiaConPerfil } = require('./lib/profile-harness-copy.js');
  const io = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js'));
  const arbol = copiaConPerfil(t, { short_path: { coordinator_max_files: 3, max_files: 10 } });
  assert.deepStrictEqual((({ delegado, maximo }) => ({ delegado, maximo }))(io.topesDelCaminoCorto({ arnes: arbol.raiz })), TOPES_3_10);
});

test('T13 Ventana_SobreCupoConfigurado_PideElClick @story-8.182 @ac-14 — tope 10: pedir 10 es la firma común, 11 el sobre cupo', (t) => {
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(10), TOPES_3_10), ['adhoc-lane']);
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(11), TOPES_3_10), [SOBRE_CUPO]);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"]}'`, TOPES_3_10), ['adhoc-lane'], 'sin número, la común');
  assert.deepStrictEqual(pedir(casaNueva(t), pedidoDe(11), { topes: TOPES_3_10 }).firmas, [SOBRE_CUPO]);
  assert.deepStrictEqual(pedir(casaNueva(t), pedidoDe(10), { topes: TOPES_3_10 }).firmas, ['adhoc-lane']);
  // el techo técnico no cambia: 51 sigue siendo sobre cupo para el freno y el guion lo niega
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(51), TOPES_3_10), [SOBRE_CUPO]);
  // sin topes configurados, los de fábrica: 8 común, 9 sobre cupo
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(8), { delegado: 5, maximo: 8 }), ['adhoc-lane']);
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(9), { delegado: 5, maximo: 8 }), [SOBRE_CUPO]);
});

test('T14 Ventana_SinNumero_DiceElValorConfigurado @story-8.182 @ac-18 — tope 10 y un pedido sin número: el resumen de la firma dice 10', (t) => {
  const { copiaConPerfil } = require('./lib/profile-harness-copy.js');
  const { conVentana } = require('./lib/window-passed.js');
  const arbol = copiaConPerfil(t, { short_path: { max_files: 10 } });
  const casa = casaNueva(t);
  const r = spawnSync(process.execPath, [arbol.marker, 'adhoc', 'set', '{"reason":"arreglo del sp de deudas","datos":"sin-cambio","allowedFiles":["src/sp.js"]}'],
    { encoding: 'utf8', cwd: casa, env: conVentana({ ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: 'ses-a' }) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).maxFiles, 10);
  const firma = gates(casa).find((g) => g.name === 'adhoc-lane-signed');
  assert.ok(firma, JSON.stringify(gates(casa)));
  assert.match(firma.resumen, /10 archivos/);
  assert.doesNotMatch(firma.resumen, /\b8 archivos/);
  // el cuadro que firma el dueño (la ventana, el cuadro de opciones y la lista de firmas) dice el mismo número
  const fuentes = require('../lib/signature-sources.js');
  const sinNumero = ['marker.js', 'adhoc', 'set', '{"reason":"arreglo del sp de deudas","datos":"sin-cambio"}'];
  const cuadro = fuentes.partesDe({ firma: 'adhoc-lane', palabras: sinNumero, topes: { delegado: 5, maximo: 10 } }).queHace[0];
  assert.match(cuadro, /10 archivos/);
  assert.doesNotMatch(cuadro, /\b8 archivos/);
  // y leído del perfil de un arnés copiado, sin pasarle los topes
  const r2 = spawnSync(process.execPath, ['-e', `const f=require(${JSON.stringify(path.join(arbol.raiz, 'scripts', 'lib', 'signature-sources.js'))});process.stdout.write(f.partesDe({firma:'adhoc-lane',palabras:${JSON.stringify(sinNumero)}}).queHace[0])`],
    { encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa } });
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /10 archivos/);
  // el cuadro que arma el freno (cuadroPara) le pasa a la fuente los topes con que decide
  const owCopia = JSON.stringify(path.join(arbol.raiz, 'scripts', 'lib', 'owner-window.js'));
  const r3 = spawnSync(process.execPath, ['-e', `const ow=require(${owCopia});process.stdout.write(JSON.stringify(ow.cuadroPara({firma:'adhoc-lane',comando:${JSON.stringify(sinNumero.join(' '))},palabras:${JSON.stringify(sinNumero)},cwd:process.cwd(),casa:${JSON.stringify(casa)}})))`],
    { encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa } });
  assert.strictEqual(r3.status, 0, r3.stderr);
  assert.match(r3.stdout, /10 archivos/);
  assert.doesNotMatch(r3.stdout, /\b8 archivos/);
  // si la lectura de los topes no carga, la fuente cae a los de fábrica: nunca a uno más alto
  fs.writeFileSync(path.join(arbol.raiz, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js'), "throw new Error('lectura rota');\n");
  const r4 = spawnSync(process.execPath, ['-e', `const f=require(${JSON.stringify(path.join(arbol.raiz, 'scripts', 'lib', 'signature-sources.js'))});process.stdout.write(f.partesDe({firma:'adhoc-lane',palabras:${JSON.stringify(sinNumero)}}).queHace[0])`],
    { encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa } });
  assert.strictEqual(r4.status, 0, r4.stderr);
  assert.match(r4.stdout, /\b8 archivos/);
});

test('T2 AdhocSet_OchoJustos_SiguePidiendoLaFirmaComun @story-8.181 @ac-1', () => {
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(8)), ['adhoc-lane']);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} adhoc set --reason "arreglo del sp" --max-files 8 --terminal`), ['adhoc-lane']);
});

test('T3 AdhocSet_SinCupoNiTecho_FirmaComunY51SeNiega @story-8.181 @ac-1', (t) => {
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"]}'`), ['adhoc-lane']);
  assert.deepStrictEqual(ow.firmasDelComando(`node ${MARKER} adhoc set --reason "arreglo del sp" --terminal`), ['adhoc-lane']);
  assert.deepStrictEqual(ow.firmasDelComando(pedidoDe(50)), [SOBRE_CUPO]);
  const casa = casaNueva(t);
  const r = require('child_process').spawnSync(process.execPath, [MARKER, 'adhoc', 'set', '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":51}'],
    { encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: 'ses-a' } });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /de 1 a 50/);
});

test('T4 AdhocSet_AgrandarPasandoDeOcho_PideLaFirmaDeSobreCupo @story-8.181 @ac-1', (t) => {
  const casa = casaNueva(t);
  const adhoc = path.join(casa, '.claude', '.tycon-pipeline', 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'arreglo del sp', maxFiles: 8, files: [] }));
  const r = pedir(casa, pedidoDe(9));
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.deepStrictEqual(r.firmas, [SOBRE_CUPO]);
});

test('T5 OwnerWindow_CupoQueNoSePuedeLeer_CuentaComoSobreCupo @story-8.181 @ac-2', (t) => {
  for (const cmd of [`node ${MARKER} adhoc set "$PEDIDO"`, `node ${MARKER} adhoc "$QUE"`, `node ${MARKER} adhoc set '{"reason":"roto"'`, `node ${MARKER} adhoc set`,
    `node ${MARKER} adhoc set --reason "arreglo del sp" --max-files "$N" --terminal`, `node ${MARKER} adhoc set --reason "arreglo del sp" --max-files=9 --terminal`,
    `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":"nueve"}'`]) {
    assert.deepStrictEqual(ow.firmasDelComando(cmd), [SOBRE_CUPO], cmd);
    assert.deepStrictEqual(pedir(casaNueva(t), cmd).firmas, [SOBRE_CUPO], cmd);
  }
  // un `$` dentro del motivo, entre comillas simples, no es una variable: el freno y el guion ven la misma firma
  const conPesos = `node ${MARKER} adhoc set '{"reason":"el total en $ sale mal","maxFiles":3}'`;
  assert.deepStrictEqual(ow.firmasDelComando(conPesos), ['adhoc-lane']);
  assert.strictEqual(ow.canonicaDe(conPesos).id, 'adhoc-lane');
});

// Pasar el tope lo elige el dueño con su click (en la pestaña que trabaja o en la de la coordinadora) o su terminal, como el
// freno de los datos: nunca la delegación, aunque el perfil la nombre.
test('T6 AdhocSet_SobreCupo_NuncaDelegada_ElCuadroDelClickDelDueno @story-8.181 @ac-3', (t) => {
  const delegacion = () => ({ ok: true, maquina: 'm' });
  const casa = casaNueva(t);
  const r = pedir(casa, pedidoDe(9), { delegacion });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(r.cuadro && r.cuadro.clickDelDueno, 'trae el cuadro del click del dueño');
  assert.match(r.texto, /sólo el click del dueño/);
  assert.strictEqual(registros(casa).length, 0);
  // pedida para otra sesión, con la delegación del perfil: tampoco se delega
  const otra = casaNueva(t);
  const delegada = pedir(otra, pedidoDe(9, ' --for-session ses-b'), { delegacion });
  assert.strictEqual(delegada.decision, 'deny', delegada.texto);
  assert.notStrictEqual(delegada.via, 'delegacion');
  assert.strictEqual(registros(otra).length, 0);
  // con el click del dueño, firma por click
  const conElClick = pedir(casaNueva(t), pedidoDe(9), { aprobaciones: conClick() });
  assert.deepStrictEqual([conElClick.decision, conElClick.via], ['allow', 'click'], conElClick.texto);
});

// 🔴 Falla con: una excepción de trámite que el perfil delega y el freno igual manda a la ventana; o una que no es de
// trámite firmada por delegación.
test('ExcepcionesDeTramite_ParaOtraSesion_FirmanPorDelegacion', (t) => {
  const delegacion = (o) => (o.destino !== o.sesion ? { ok: true, maquina: 'm' } : { ok: false, motivo: 'la sesión que implementa no se firma sola sin ventana' });
  const casos = [
    ['escape:red-control-test-edit', `node ${MARKER} sign-file red-control-test-edit /r/scripts/tests/x.test.js --for-session ses-b`],
    ['escape:cambiar-el-estado', `node ${MARKER} sign-file cambiar-el-estado /r/sprint-status.yaml --for-session ses-b`],
    ['escape:ALLOW_DOD_EVIDENCE_WRITE', `node ${MARKER} sign-file ALLOW_DOD_EVIDENCE_WRITE /r/.advisors/dod.json --for-session ses-b`],
    ['critical-waiver', `node ${MARKER} waive-critical --rule SEC-C1 --reason "lo cubre otra capa" --for-session ses-b`],
    ['manual-test', `node ${MARKER} mark-tested --acs 3 --for-session ses-b`],
    ['escape:force-manual', `node ${MARKER} set-check tests green --force-manual --for-session ses-b`],
  ];
  for (const [firma, cmd] of casos) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd, { delegacion });
    assert.deepStrictEqual([r.decision, r.via, r.firmas], ['allow', 'delegacion', [firma]], `${cmd}: ${r.texto}`);
    const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), vigentes(casa)[0]), 'utf8'));
    assert.deepStrictEqual([reg.firma, reg.via, reg.destino], [firma, 'delegacion', 'ses-b'], cmd);
  }
  // las firmas sobre un archivo que no son de trámite se piden desde otra pestaña, pero nunca por delegación: van a la
  // ventana de quien las pide (Exencion_*)
  for (const nombre of ['story-skill-bypass', 'dod_runtime_exempt']) {
    const r = pedir(casaNueva(t), `node ${MARKER} sign-file ${nombre} /r/x.md --for-session ses-b`, { delegacion });
    assert.strictEqual(r.decision, 'ask', `${nombre}: ${r.texto}`);
    assert.notStrictEqual(r.via, 'delegacion', nombre);
  }
});

// 🔴 Falla con: la negativa desde otra pestaña sólo en el freno: el guion correría si el freno no lo mira.
test('AdhocSet_SobreCupo_ParaOtraSesion_ElGuionTambienLoNiega @story-8.181 @ac-3', () => {
  // sin el pedido que deja el freno (la delegación del perfil), el guion no firma para otra sesión
  const r = ow.exigir({ firma: SOBRE_CUPO, argv: [MARKER, 'adhoc', 'set', '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":9}', '--for-session', 'ses-b'], propia: 'ses-a' });
  assert.notStrictEqual(r.codigo, 0, JSON.stringify(r));
  assert.match(r.motivo, /no pasó por la ventana/);
  // la del freno de los datos se pide desde otra pestaña, pero sin el click del dueño el guion tampoco la firma
  const datos = ow.exigir({ firma: 'adhoc-lane:datos', argv: [MARKER, 'adhoc', 'allow-data-change', '--changed', 'x', '--recommends', 'pasar', '--why', 'y', '--for-session', 'ses-b'], propia: 'ses-a' });
  assert.notStrictEqual(datos.codigo, 0, JSON.stringify(datos));
});

// 🔴 Falla con: la lista cruda, con pruebas y sondas, que niega un cupo que alcanza y empuja a la firma de sobre cupo.
test('AdhocSet_ChequeoPrevio_PruebasYSondasNoCuentanContraElCupo @story-8.181 @ac-10', (t) => {
  const casa = casaNueva(t);
  execFileSync('git', ['init', '-q', casa]);
  const real = path.join(casa, 'src', 'a.js');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, 'x\n');
  const adhoc = path.join(casa, '.claude', '.tycon-pipeline', 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  const crudos = [real, ...Array.from({ length: 9 }, (_, i) => path.join(casa, 'src', `a${i}.test.js`)), '/tmp/sonda.js', '$L/p.js'];
  for (const f of crudos.slice(1, 10)) fs.writeFileSync(f, 'x\n');
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'arreglo del sp', maxFiles: 8, files: crudos }));
  const pedido = (cupo) => ow.comprobarConElGuion({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del sp', allowedFiles: ['src/a.js'], maxFiles: cupo })], cwd: casa, sesion: 'ses-a', casa });
  assert.deepStrictEqual(pedido(8), { ok: true });
  assert.deepStrictEqual(pedido(1), { ok: true }, 'un archivo de verdad entra en un cupo de 1');
});

test('T7 AdhocSet_SobreCupo_NoSaleConHechoYAvisado @story-8.181 @ac-3', (t) => {
  const casa = casaNueva(t);
  const r = pedirSinVentana(casa, pedidoDe(9), { evento: DE_LA_PROPIA });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(r.cuadro && r.cuadro.clickDelDueno && r.texto.includes(r.cuadro.pregunta), 'trae el cuadro entero del click del dueño');
  assert.match(r.texto, /sólo el click del dueño/, 'no ofrece el mensaje escrito ni la delegación');
  assert.doesNotMatch(r.texto, /terminal/, 'no ofrece la terminal (T-453)');
  assert.strictEqual(registros(casa).length, 0);
});

test('T8 AdhocSet_SobreCupo_AprobadoEscrito_NoVale @story-8.181 @ac-4', (t) => {
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-a');
  const r = pedirSinVentana(casa, pedidoDe(9), { evento: DE_LA_PROPIA });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.strictEqual(oaReal.leerSesion(casa, 'ses-a').filter((a) => !oaReal.usada || !oaReal.usada(casa, a.id)).length, 1, 'el mensaje no se gastó');
});

test('T9 AdhocSet_SobreCupo_ClickEnLaCoordinadora_NoVale @story-8.181 @ac-4', (t) => {
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-coord', { tipo: 'click', tool_use_id: 'toolu_1' });
  const r = pedirSinVentana(casa, pedidoDe(9), { evento: DE_LA_PROPIA, coordinadora: 'ses-coord' });
  assert.strictEqual(r.decision, 'deny', r.texto);
  // el click en la pestaña que trabaja, sí
  const propia = casaNueva(t);
  anotarAprobacion(propia, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_2' });
  const v = pedirSinVentana(propia, pedidoDe(9), { evento: DE_LA_PROPIA, coordinadora: 'ses-coord' });
  assert.deepStrictEqual([v.decision, v.via], ['allow', 'click'], v.texto);
});

test('T10 AdhocSet_SobreCupo_ConPermisos_VaPorElCuadro @story-8.181 @ac-4', (t) => {
  for (const evento of [undefined, { permission_mode: 'default' }, { permission_mode: 'acceptEdits' }]) {
    const casa = casaNueva(t);
    const r = pedir(casa, pedidoDe(9), { evento, aprobaciones: aprobacionesDePrueba() });
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.ok(r.cuadro && r.cuadro.clickDelDueno, 'el cuadro del click del dueño');
    assert.strictEqual(registros(casa).length, 0);
  }
  // con el click, sale sin ventana: el renglón queda con su vía
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_1' });
  const r = pedir(casa, pedidoDe(9), { aprobaciones: aprobacionesDePrueba() });
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
  // la firma común sigue por la ventana
  assert.strictEqual(pedir(casaNueva(t), pedidoDe(8)).decision, 'ask');
});

test('Precheck_SobreCupo_ConElClick_NoLoGastaSiElGuionSeNiega @story-8.181 @ac-4', (t) => {
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_1' });
  let visto = null;
  const r = pedir(casa, pedidoDe(9), { aprobaciones: aprobacionesDePrueba(), comprobar: (o) => { visto = o; return { niega: 'falta un requisito' }; } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.strictEqual(visto.firma, SOBRE_CUPO);
  // el click sigue sin gastar: vale para el pedido corregido
  const otra = pedir(casa, pedidoDe(9), { aprobaciones: aprobacionesDePrueba() });
  assert.deepStrictEqual([otra.decision, otra.via], ['allow', 'click'], otra.texto);
});

test('T11 AdhocSet_SobreCupo_Codex_VaALaTerminal @story-8.181 @ac-4', (t) => {
  const r = pedir(casaNueva(t), pedidoDe(9), { evento: { turn_id: 'turn-1' } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /--terminal/);
  assert.ok(!r.cuadro, 'en Codex no hay cuadro');
});

test('HechoYAvisado_MandaPorLosCanalesDeLaSesion', (t) => {
  const casa = casaNueva(t);
  const notify = require('../lib/notify.js');
  const orig = { canalesDeLaSesion: notify.canalesDeLaSesion, avisar: notify.avisar };
  const llamadas = [];
  notify.canalesDeLaSesion = () => ({ canales: ['telegram'], mail: null, chat: 'c1', origen: 'perfil', problema: null });
  notify.avisar = (o) => { llamadas.push(o); return { resultados: [], entregado: true }; };
  t.after(() => Object.assign(notify, orig));
  const pedido = pedirSinVentana(casa, LA_RUTINA_DEL_PLAN());
  assert.strictEqual(pedido.via, 'avisado', pedido.texto);
  const r = ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv: [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale', '--for-session', 'ses-a'], pid: 301, arbol: arbolDelGuion(casa, LA_RUTINA_DEL_PLAN()), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: () => null });
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.strictEqual(llamadas.length, 1, 'el aviso salió');
  assert.deepStrictEqual(llamadas[0].canales, ['telegram'], 'la lista de canales, no el objeto entero');
  assert.strictEqual(llamadas[0].chat, 'c1');
  assert.match(llamadas[0].texto, /Hecho y avisado/);
});

test('T4 Aprobacion_SinTiempoParaContestar_NoLaGasta', (t) => {
  // 🔴 Falla con: gastar la aprobación cuando al freno de seguridad casi no le queda tiempo. Su reloj lo corta antes de
  //    contestar, el comando no corre, y el click quedó usado: la persona tiene que aprobar de nuevo, y se repite.
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-coord');
  const enSegundos = (s) => ({ TYCON_SAFETY_DEADLINE_S: String(Math.floor(AHORA / 1000) + s) });
  const corto = pedirSinVentana(casa, PERDIDA, { env: enSegundos(1) });
  assert.strictEqual(corto.decision, 'deny', corto.texto);
  assert.match(corto.texto, /sin usar/, 'dice que la aprobación sigue sin usar');
  // la salida: con el reloj de fábrica (50, el máximo) no manda a subirlo; con uno más corto, sí
  assert.match(corto.texto, /Si se repite, abrí una sesión nueva/, 'y la salida');
  assert.doesNotMatch(corto.texto, /TYCON_SAFETY_TIMEOUT_S/, 'el reloj ya está en su máximo');
  const conRelojCorto = pedirSinVentana(casa, PERDIDA, { env: { ...enSegundos(1), TYCON_SAFETY_TIMEOUT_S: '20' } });
  assert.match(conRelojCorto.texto, /subí TYCON_SAFETY_TIMEOUT_S \(hasta 50\)/);
  assert.strictEqual(vigentes(casa).length, 0, 'sin pedido escrito');
  // con tiempo, la misma aprobación firma
  const con = pedirSinVentana(casa, PERDIDA, { env: enSegundos(15) });
  assert.deepStrictEqual([con.decision, con.via], ['allow', 'mensaje'], con.texto);
});

test('Aprobacion_MensajeAnotado_FirmaUnaVezYElGuionLaUsa', (t) => {
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-coord');
  const r = pedirSinVentana(casa, PERDIDA);
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'mensaje');
  assert.match(r.texto, /tu mensaje «Aprobado»/);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), vigentes(casa)[0]), 'utf8'));
  assert.strictEqual(reg.via, 'mensaje');
  // el guion firma con la vía de la aprobación, con los controles de la ventana
  let viaDeAntes = null;
  const firmas = [];
  const e = ow.exigir({ plataforma: 'darwin', firma: 'lost-run', argv: PERDIDA_ARGV, pid: 301, arbol: arbolDelGuion(casa, PERDIDA), casa, ahora: AHORA + 60000, propia: 'ses-coord',
    antes: (via) => { viaDeAntes = via; return null; }, notificar: () => {} });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'mensaje');
  assert.strictEqual(viaDeAntes, 'ventana');
  assert.strictEqual(gates(casa).find((g) => g.name === 'lost-run-signed').via, 'mensaje');
  assert.strictEqual(ow.quienFirmo(e, 'el-dev').tipo, 'manual');
  void firmas;
  // la misma aprobación no sirve para otra firma
  const otra = pedirSinVentana(casa, PERDIDA);
  assert.strictEqual(otra.decision, 'deny', otra.texto);
});

// 🔴 Falla con: el renglón `-signed` llevaba sólo la hora en que el guion usó la aprobación. Un click dado antes de que
// el dueño se fuera, usado tarde por la sesión, borraba la marca de ausente puesta en el medio (T-766).
test('Aprobacion_ElRenglonDeLaFirmaLlevaLaHoraDelClick_YUnUsoTardioNoBorraLaMarca @T-766', (t) => {
  const casa = casaNueva(t);
  const OA = require('../lib/owner-away.js');
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const clickAt = AHORA - 60000;
  anotarAprobacion(casa, 'ses-coord', { tipo: 'click', tool_use_id: 'toolu_1' });
  // el dueño se va después del click y antes de que la sesión repita el comando
  assert.strictEqual(OA.set({ estado, quien: 'coordinadora', frase: 'hasta mañana', ahora: AHORA - 30000 }).codigo, 0);
  const r = pedirSinVentana(casa, PERDIDA);
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'click');
  const e = ow.exigir({ plataforma: 'darwin', firma: 'lost-run', argv: PERDIDA_ARGV, pid: 301, arbol: arbolDelGuion(casa, PERDIDA), casa, ahora: AHORA + 60000, propia: 'ses-coord',
    antes: () => null, notificar: () => {} });
  assert.strictEqual(e.codigo, 0, e.motivo);
  const firmado = gates(casa).find((g) => g.name === 'lost-run-signed');
  assert.strictEqual(firmado.via, 'click');
  assert.strictEqual(firmado.ts, new Date(AHORA + 60000).toISOString(), 'el renglón sigue con la hora del uso');
  assert.strictEqual(firmado.aprobada_ts, new Date(clickAt).toISOString(), 'y lleva la hora del click');
  assert.ok(OA.get({ estado, ahora: AHORA + 90000 }).mark, 'el click de antes de irse no borra la marca');
  assert.strictEqual(OA.ultimaFirmaDelDueno(estado), clickAt, 'la presencia se mide con la hora del click');
});

test('Aprobacion_DeOtraSesionNoCoordinadora_SeNiega', (t) => {
  const ajena = casaNueva(t);
  anotarAprobacion(ajena, 'ses-otra');
  assert.strictEqual(pedirSinVentana(ajena, PERDIDA).decision, 'deny', 'otra sesión sin coordinadora');
  assert.strictEqual(pedirSinVentana(ajena, PERDIDA, { coordinadora: 'ses-tercera' }).decision, 'deny', 'otra sesión que no es la coordinadora');
  fs.mkdirSync(path.join(ajena, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(ajena, '.claude', 'sessions', '100.json'), JSON.stringify({ pid: 100, sessionId: 'ses-otra' }));
  const r = pedirSinVentana(ajena, PERDIDA, { coordinadora: 'ses-otra' });
  assert.strictEqual(r.decision, 'allow', `en la pestaña de la coordinadora sí: ${r.texto}`);
});


test('Aprobacion_SesionDeFondo_SinAprobacionSeNiega_ConAprobacionFirma', (t) => {
  const fondo = [...BASE,
    // como lo lee `ps` en la Mac: los dos de abajo se renombran y su ejecutable trae el subcomando
    { pid: 50, ppid: 1, inicio: INICIO, ejecutable: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe', comando: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe daemon run --origin transient' },
    { pid: 60, ppid: 50, inicio: INICIO, ejecutable: 'claude bg-pty-host', comando: 'claude bg-pty-host --bg-pty-host /tmp/x.pty.sock 200 50 -- /u/claude' },
    { pid: 100, ppid: 60, inicio: INICIO, ejecutable: 'claude bg-spare', comando: 'claude bg-spare --bg-spare /tmp/x.claim.sock' },
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const casa = casaNueva(t);
  // aun en un modo que pregunta: la ventana de una sesión de fondo no le llega a nadie seguro
  const sin = pedirSinVentana(casa, SAVE, { arbol: fondo, evento: { permission_mode: 'default' } });
  assert.strictEqual(sin.decision, 'deny', sin.texto);
  assert.match(sin.texto, /corre de fondo/);
  anotarAprobacion(casa, 'ses-coord');
  const con = pedirSinVentana(casa, SAVE, { arbol: fondo, evento: { permission_mode: 'default' } });
  assert.strictEqual(con.decision, 'allow', con.texto);
  assert.strictEqual(con.via, 'mensaje');
  // el guion de la firma, lanzado por la consola de la sesión de fondo, la reconoce como la herramienta y firma
  const guion = [...fondo.slice(0, 4),
    { pid: 300, ppid: 100, inicio: INICIO, comando: envolver(casa, SAVE) },
    { pid: 301, ppid: 300, inicio: INICIO, comando: SAVE }];
  const e = ow.exigir({ plataforma: 'darwin', firma: 'save', argv: SAVE_ARGV, pid: 301, arbol: guion, casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: () => null, notificar: () => {} });
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'mensaje');
  // otra herramienta de verdad por arriba sigue negando
  const anidada = [...BASE, { pid: 90, ppid: 1, inicio: INICIO, comando: 'claude --print algo' }, { ...herramienta(), ppid: 90 },
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const casa2 = casaNueva(t);
  anotarAprobacion(casa2, 'ses-coord');
  assert.match(pedirSinVentana(casa2, SAVE, { arbol: anidada }).texto, /la lanzó otra herramienta/);
});

// T-607 Aprobacion_SesionDeFondoDesdeElBinarioDeVersion
// Desde Claude Code 2.1.337 la sesión de fondo corre directo desde el binario de su versión
// (`~/.local/share/claude/versions/2.1.337`, lanzado con --session-id) debajo de la terminal virtual y del daemon, y ya no
// como `claude bg-spare`. El freno tiene que reconocerla igual que a la de siempre, en las máquinas con y sin la
// actualización; y lo que no reconoce lo dice por su nombre, sin argumentos.
// 🔴 Falla con: reconocer la herramienta sólo por `claude` o `claude bg-spare` (la sesión nueva queda como «la lanzó otra
// herramienta» y la firma sólo se ofrece en la terminal), o aceptar un número de versión fuera de la carpeta de claude.
test('Aprobacion_SesionDeFondoDesdeElBinarioDeVersion @fix-T-607', (t) => {
  const VERSION = '/Users/u/.local/share/claude/versions/2.1.337';
  const arriba = [
    { pid: 50, ppid: 1, inicio: INICIO, ejecutable: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe', comando: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe daemon run --origin transient' },
    { pid: 60, ppid: 50, inicio: INICIO, ejecutable: '/Applications/ClaudeCode.app/Contents/MacOS/claude', comando: 'claude --bg-pty-host /tmp/x.pty.sock 200 50 -- /u/claude' }];
  const debajo = [
    { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const sesion = (ejecutable, comando) => [...BASE, ...arriba, { pid: 100, ppid: 60, inicio: INICIO, ejecutable, comando }, ...debajo];
  const formas = {
    // la de Tero-2: el binario de la versión, con su ruta en la línea y como ejecutable
    'binario de la versión': sesion(VERSION, `${VERSION} --session-id 0b6c --bg`),
    // la misma, con la línea que conserva el nombre `claude`
    'binario con la línea claude': sesion(VERSION, 'claude --session-id 0b6c --bg'),
    // la de Halcon: la sesión de reserva de siempre
    'claude bg-spare': sesion('claude bg-spare', 'claude bg-spare --bg-spare /tmp/x.claim.sock'),
    // el daemon y la terminal virtual también corriendo desde el binario de la versión
    'todo desde el binario': [...BASE,
      { pid: 50, ppid: 1, inicio: INICIO, ejecutable: VERSION, comando: `${VERSION} daemon run --origin transient` },
      { pid: 60, ppid: 50, inicio: INICIO, ejecutable: VERSION, comando: `${VERSION} --bg-pty-host /tmp/x.pty.sock 200 50 -- /u/claude` },
      { pid: 100, ppid: 60, inicio: INICIO, ejecutable: VERSION, comando: `${VERSION} --session-id 0b6c --bg` }, ...debajo],
  };
  for (const [nombre, arbol] of Object.entries(formas)) {
    const casa = casaNueva(t);
    const sin = pedirSinVentana(casa, SAVE, { arbol, evento: { permission_mode: 'default' } });
    assert.strictEqual(sin.decision, 'deny', `${nombre}: ${sin.texto}`);
    assert.match(sin.texto, /corre de fondo/, nombre);
    assert.doesNotMatch(sin.texto, /otra herramienta|no encontré el proceso/, nombre);
    anotarAprobacion(casa, 'ses-coord');
    const con = pedirSinVentana(casa, SAVE, { arbol, evento: { permission_mode: 'default' } });
    assert.strictEqual(con.decision, 'allow', `${nombre}: ${con.texto}`);
    assert.strictEqual(con.via, 'mensaje', nombre);
  }
  // un número de versión fuera de la carpeta de claude no es la herramienta, y el motivo nombra los procesos sin sus
  // argumentos
  for (const ajeno of ['/Users/u/otro/versions/2.1.337', '/Users/u/.local/share/claude/2.1.337']) {
    const casa = casaNueva(t);
    anotarAprobacion(casa, 'ses-coord');
    const r = pedirSinVentana(casa, SAVE, { arbol: sesion(ajeno, `${ajeno} --session-id 0b6c --bg`), evento: { permission_mode: 'default' } });
    assert.strictEqual(r.decision, 'deny', `${ajeno}: ${r.texto}`);
    assert.match(r.texto, /otra herramienta|no encontré el proceso/, ajeno);
    assert.match(r.texto, /2\.1\.337/, `${ajeno}: el motivo no nombra el proceso`);
    assert.doesNotMatch(r.texto, /--session-id|0b6c/, `${ajeno}: el motivo trae argumentos`);
  }
  assert.strictEqual(ow.esHerramienta({ ejecutable: 'C:\\Users\\u\\.local\\share\\claude\\versions\\2.1.337.exe', comando: 'x' }), true, 'Windows');
});

test('Aprobacion_RutinaSinAprobacion_SigueHechaYAvisada_ConAprobacionEsDeLaPersona', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedirSinVentana(casa, SAVE).via, 'avisado');
  const casa2 = casaNueva(t);
  anotarAprobacion(casa2, 'ses-coord', { tipo: 'click', tool_use_id: 'toolu_9' });
  const r = pedirSinVentana(casa2, SAVE);
  assert.strictEqual(r.via, 'click');
  assert.match(r.texto, /tu click en el cuadro de opciones/);
});

test('Aprobacion_GanaALaDelegacion_LaFirmaEsDeLaPersonaYSeUsaUnaVez', (t) => {
  const delegaTodo = delegacionReal({ perfil: { ...PERFIL, delegated_signing: ['plan-approval', 'save', 'escape:force-manual'] } });
  const FORZADO = `node ${MARKER} set-check dod green --force-manual --for-session ses-a`;
  const casos = [['plan-approval', PLAN, PLAN_ARGV], ['save', SAVE, SAVE_ARGV],
    ['escape:force-manual', FORZADO, [MARKER, 'set-check', 'dod', 'green', '--force-manual', '--for-session', 'ses-a']]];
  for (const [firma, cmd, argv] of casos) {
    const casa = casaConDesignada(t);
    if (firma === 'escape:force-manual') tresParaOtra(casa);
    const pide = (modo) => pedir(casa, cmd, { evento: { ...DE_LA_COORD, ...(modo ? { permission_mode: modo } : {}) }, delegacion: delegaTodo, aprobaciones: aprobacionesDePrueba() });
    // sin aprobación, la delegación como siempre: el guion decide con sus controles
    assert.strictEqual(pide('bypassPermissions').via, 'delegacion', firma);
    // el «aprobado» vale también en una pestaña que pregunta: lo que la delegación firmaría, ahora lo firma la persona
    anotarAprobacion(casa, 'ses-coord');
    const r = pide('default');
    assert.deepStrictEqual([r.decision, r.via], ['allow', 'mensaje'], `${firma}: ${r.texto}`);
    // el guion ya no pasa por los controles de la delegación: los de una persona en la ventana
    const vistas = [];
    const e = ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-coord', notificar: () => {},
      antes: (via) => { vistas.push(via); return via === 'delegacion' ? { codigo: 2, motivo: 'esto es delicado' } : null; } });
    assert.strictEqual(e.codigo, 0, `${firma}: ${e.motivo}`);
    assert.strictEqual(e.via, 'mensaje', firma);
    assert.deepStrictEqual(vistas, ['ventana'], firma);
    assert.strictEqual(ow.quienFirmo(e, 'el-dev').quien, 'el-dev', firma);
    // la aprobación se gastó: el siguiente pedido vuelve a la delegación, y lo delicado se frena
    const otra = pide();
    assert.strictEqual(otra.via, 'delegacion', firma);
    const frena = ow.exigir({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: () => ({ codigo: 2, motivo: 'esto es delicado' }) });
    assert.strictEqual(frena.codigo, 2, firma);
    assert.match(frena.motivo, /^esto es delicado\. Si lo que frena es que no firma una persona: /, firma);
    assert.match(frena.motivo, new RegExp(`firma ${firma} · sesión ses-a · código [0-9a-f]{8}`), firma);
    assert.match(frena.motivo, /sin usar\)$/, firma);
  }
});

test('Aprobacion_SinRegistroNoSeGasta_SiOtraLaGanoNoQuedaPedido', (t) => {
  // el registro no se puede escribir: se niega y la aprobación sigue sin usar
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-coord');
  fs.mkdirSync(path.dirname(ow.carpeta(casa)), { recursive: true });
  fs.writeFileSync(ow.carpeta(casa), 'no es una carpeta');
  const r = pedirSinVentana(casa, PERDIDA);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /no se pudo escribir el registro/);
  fs.rmSync(ow.carpeta(casa));
  assert.strictEqual(pedirSinVentana(casa, PERDIDA).via, 'mensaje', 'la aprobación se puede usar todavía');
  // otra firma la gastó en el medio: se niega y no queda un pedido vigente que el guion pueda usar
  const casa2 = casaNueva(t);
  anotarAprobacion(casa2, 'ses-coord');
  const ganada = { ...aprobacionesDePrueba(), consumir: () => ({ ok: false, motivo: 'esa aprobación ya la usó otra firma' }) };
  const n = pedirSinVentana(casa2, PERDIDA, { aprobaciones: ganada });
  assert.strictEqual(n.decision, 'deny', n.texto);
  assert.match(n.texto, /ya la usó otra firma/);
  assert.deepStrictEqual(vigentes(casa2), []);
});

test('Aprobacion_QueNoValeConDelegacion_NoLaGastaYFirmaLaDelegacion', (t) => {
  const casa = casaConDesignada(t);
  anotarAprobacion(casa, 'ses-coord');
  const consumidas = [];
  const noVale = { ...aprobacionesDePrueba(), buscar: () => ({ ok: false, motivo: 'no nombra la firma' }), consumir: (...a) => { consumidas.push(a); return { ok: true }; } };
  const r = pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal(), aprobaciones: noVale });
  assert.strictEqual(r.via, 'delegacion', r.texto);
  assert.deepStrictEqual(consumidas, []);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), vigentes(casa)[0]), 'utf8'));
  assert.strictEqual(reg.sin_aprobacion, 'no nombra la firma');
});

test('Aprobacion_DeOtraCopiaDeLaSesion_NoVale', (t) => {
  // un agente abre la misma sesión en otro proceso (`claude --resume`) y escribe «aprobado»: lo anota otro proceso
  const casa = casaNueva(t);
  anotarAprobacion(casa, 'ses-coord', { herramienta: { pid: 777, inicio: INICIO } });
  assert.strictEqual(pedirSinVentana(casa, PERDIDA).decision, 'deny');
});

// --- Windows: sólo el click o el «aprobado», sólo por la consola Bash ------------------------------------------------
// Líneas inventadas con la forma medida en una máquina (extensión 2.1.289, Git Bash): tres niveles de bash con el mismo texto
// entre el guion y la herramienta. La lectura de verdad se mide en la CI de Windows (scripts/tests/windows/waiver-probe.js).
// 🔴 Falla con: una firma por la ventana o por delegación en Windows, una imitación por otra consola que firma, un click
// gastado en un comando que el guion no puede comprobar.
const W_INICIO = (min) => `2026-10-27T1${min < 60 ? '0' : '1'}:${String(min % 60).padStart(2, '0')}:00.0000000Z`;
const W_GIT = 'C:\\Program Files\\Git';
const W_BIN = `${W_GIT}\\bin\\bash.exe`;
const W_USR = `${W_GIT}\\bin\\..\\usr\\bin\\bash.exe`;
const W_CLAUDE = 'C:\\Users\\dev\\.vscode\\extensions\\anthropic.claude-code-win32-x64\\resources\\native-binary\\claude.exe';
const W_TOOL = { pid: 100, ppid: 40, inicio: W_INICIO(0), ejecutable: W_CLAUDE, comando: `${W_CLAUDE} --output-format stream-json --verbose` };
const W_VSCODE = { pid: 40, ppid: 30, inicio: '2026-10-27T09:00:00.0000000Z', ejecutable: 'C:\\Code\\Code.exe', comando: '"C:\\Code\\Code.exe" --type=utility' };
const msysDe = (casa) => String(casa).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
// el texto de `-c` con las reglas de Windows: la comilla con barra, y las barras antes de ella o del cierre, dobles
const citarWin = (s) => `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
function guionWin(casa, cmd, { temp = `${casa}\\AppData\\Local\\Temp`, cwd = `${msysDe(casa)}/AppData/Local/Temp/claude-0ab1-cwd` } = {}) {
  return `source ${msysDe(casa)}/.claude/shell-snapshots/snapshot-bash-1793-ab12.sh 2>/dev/null || true && export TEMP='${temp}' TMP='${temp}'`
    + " && shopt -u extglob 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true"
    + ` && eval '${cmd.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| ${cwd}`;
}
const lineaWin = (programa, texto) => `"${programa}" -c ${citarWin(texto)}`;
/** El árbol del guion: `niveles` son los procesos de la consola, de arriba hacia abajo, y el último es el padre del guion. */
function arbolGuionWin(casa, cmd, { texto = guionWin(casa, cmd), niveles, tool = W_TOOL, guion = {}, extra = [] } = {}) {
  const lista = niveles || [[W_BIN, texto], [W_USR, texto], [W_USR, texto]];
  const procesos = lista.map(([programa, t], k) => ({ pid: 300 + k, ppid: k ? 299 + k : tool.pid, inicio: W_INICIO(5 + k), ejecutable: programa, comando: lineaWin(programa, t) }));
  return [W_VSCODE, tool, ...procesos, { pid: 400, ppid: 299 + lista.length, inicio: W_INICIO(10), ejecutable: 'C:\\Program Files\\nodejs\\node.exe', comando: `"C:\\Program Files\\nodejs\\node.exe" ${cmd}`, ...guion }, ...extra];
}
const arbolFrenoWin = ({ tool = W_TOOL, extra = [] } = {}) => [W_VSCODE, tool,
  { pid: 200, ppid: tool.pid, inicio: W_INICIO(5), ejecutable: W_BIN, comando: `"${W_BIN}" -c "bash /c/h/safety-guard-pre.sh"` },
  { pid: 201, ppid: 200, inicio: W_INICIO(6), ejecutable: W_USR, comando: `"${W_USR}" -c "bash /c/h/safety-guard-pre.sh"` },
  { pid: 202, ppid: 201, inicio: W_INICIO(7), ejecutable: 'C:\\Program Files\\nodejs\\node.exe', comando: '"C:\\Program Files\\nodejs\\node.exe" /c/h/owner-window.js gate' }, ...extra];
const W_APROBADA = { id: 'a1', sesion: 'ses-a', tipo: 'click' };
const conClick = (usos = []) => ({ buscar: () => ({ ok: true, aprobacion: W_APROBADA, via: 'click' }), consumir: (c, a) => { usos.push(a.id); return { ok: true }; }, devolver: () => {}, coordinadoraConfirmada: () => null });
// un «aprobado» escrito: el guion sigue mirando su consola (con un click, no)
const conMensaje = (usos = []) => ({ buscar: () => ({ ok: true, aprobacion: { ...W_APROBADA, tipo: 'mensaje' }, via: 'mensaje' }), consumir: (c, a) => { usos.push(a.id); return { ok: true }; }, devolver: () => {}, coordinadoraConfirmada: () => null });
const sinClick = { buscar: () => ({ ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo de los últimos 30 minutos sin usar' }), consumir: () => assert.fail('no se gasta'), devolver: () => {}, coordinadoraConfirmada: () => null };
const CON_GIT = () => ({ path: W_BIN });
const SIN_GIT = () => ({ path: null, reason: 'no está' });
const pedirWin = (casa, cmd, o = {}) => ow.decidir({ plataforma: 'win32', evento: evento(cmd, o.evento), escapes: o.escapes || [], arbol: o.arbol || arbolFrenoWin(), pid: 202, casa, ahora: AHORA,
  delegacion: o.delegacion || (() => assert.fail('en Windows no se consulta la delegación')), clasificar: () => null, comprobar: o.comprobar || (() => null), aprobador: DEL_ARNES, aprobaciones: o.aprobaciones || sinClick, gitBash: o.gitBash || CON_GIT });
const verificarWin = (casa, firma, argv, arbol, o = {}) => ow.verificar({ plataforma: 'win32', firma, argv, pid: 400, arbol, casa, ahora: AHORA + 1000, gitBash: CON_GIT, ...o });
const W_ADHOC = `node ${MARKER} adhoc set '{"reason":"subir el tope ñandú","maxFiles":3}' --for-session ses-a`;
const W_ADHOC_ARGV = [MARKER, 'adhoc', 'set', '{"reason":"subir el tope ñandú","maxFiles":3}', '--for-session', 'ses-a'];

test('Windows_Palabras_ConLasReglasDeWindows', () => {
  assert.deepStrictEqual(ow.palabrasDeWindows('"C:\\Program Files\\a.exe" -c "x \\"y\\" z"'), ['C:\\Program Files\\a.exe', '-c', 'x "y" z']);
  assert.deepStrictEqual(ow.palabrasDeWindows('a\\b c\\\\d'), ['a\\b', 'c\\\\d'], 'una barra que no va antes de una comilla queda como está');
  assert.deepStrictEqual(ow.palabrasDeWindows('"a\\\\" b'), ['a\\', 'b'], 'dos barras antes de la comilla: una barra, y la comilla cierra');
  assert.deepStrictEqual(ow.palabrasDeWindows('"a\\\\\\"b"'), ['a\\"b'], 'tres barras: una barra y una comilla');
  assert.strictEqual(ow.palabrasDeWindows('"sin cerrar'), null);
  assert.strictEqual(ow.palabrasDeWindows('"a""b"'), null, 'dos comillas seguidas: cada programa las lee a su modo');
});

test('Windows_Desenvolver_SoloLaFormaMedida', () => {
  const casa = 'C:\\Users\\dev';
  const cmd = `node "C:/h/marker.js" adhoc set '{"reason":"motivo"}' --for-session abc`;
  assert.strictEqual(ow.desenvolverWindows(lineaWin(W_USR, guionWin(casa, cmd)), casa), cmd);
  assert.strictEqual(ow.desenvolverWindows(lineaWin(W_BIN, guionWin(casa, cmd)), casa), cmd);
  const noVale = {
    'otra casa': lineaWin(W_USR, guionWin('C:\\Users\\otro', cmd)),
    'otra carpeta temporal': lineaWin(W_USR, guionWin(casa, cmd, { temp: 'C:\\Temp' })),
    'el archivo temporal en otro lado': lineaWin(W_USR, guionWin(casa, cmd, { cwd: '/tmp/claude-0ab1-cwd' })),
    'otro bash': lineaWin('C:\\msys64\\usr\\bin\\bash.exe', guionWin(casa, cmd)),
    'el bash de Windows': lineaWin('C:\\Windows\\System32\\bash.exe', guionWin(casa, cmd)),
    'una consola de la Mac': `/bin/zsh -c source ${casa}/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && eval 'x' < /dev/null && pwd -P >| /tmp/claude-ab12-cwd`,
    'sin -c': `"${W_USR}" ${citarWin(guionWin(casa, cmd))}`,
    'una palabra de más': `${lineaWin(W_USR, guionWin(casa, cmd))} otra`,
    'algo después de la envoltura': lineaWin(W_USR, `${guionWin(casa, cmd)}; node marker.js`),
    'una comilla suelta adentro': lineaWin(W_USR, guionWin(casa, 'x').replace("eval 'x'", "eval 'x'y'")),
    'comillas sin cerrar': `"${W_USR}" -c "source`,
  };
  for (const [que, linea] of Object.entries(noVale)) assert.strictEqual(ow.desenvolverWindows(linea, casa), null, que);
  // la forma de Windows no vale en la Mac
  assert.strictEqual(ow.desenvolver(lineaWin(W_USR, guionWin(casa, cmd)), casa), null);
});

// La línea real de la consola, medida en una máquina Windows, con la casa y el comando puestos por la prueba. Trae dos
// bloques que borran nombres de atajos; cuántos trae depende de la máquina.
const lineaMedida = (casa, cmd) => String.raw`source <msys>/.claude/shell-snapshots/snapshot-bash-1793640180323-vwupfx.sh 2>/dev/null || true && export TEMP='<casa>\AppData\Local\Temp' TMP='<casa>\AppData\Local\Temp' && shopt -u extglob 2>/dev/null || true && { \builtin unalias -- 'which'; \builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && { \builtin unalias -- 'unsetenv'; \builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<cmd>' < /dev/null && pwd -P >| <msys>/AppData/Local/Temp/claude-e33b-cwd`
  .split('<msys>').join(msysDe(casa)).split('<casa>').join(casa).split('<cmd>').join(cmd.replace(/'/g, `'"'"'`));

// 🔴 Falla con: la forma que acepta un solo bloque, que en esa máquina deja la firma sin reconocer a su consola.
test('Windows_LineaMedidaCon2Bloques_Firma', (t) => {
  // con un «aprobado» escrito, que sigue con la revisión de la consola (con un click, el guion no la mira)
  const casa = casaNueva(t);
  const r = pedirWin(casa, W_ADHOC, { aprobaciones: conMensaje() });
  assert.strictEqual(r.decision, 'allow', r.texto);
  const v = verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC, { texto: lineaMedida(casa, W_ADHOC) }));
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'mensaje');
  const dev = 'C:\\Users\\dev';
  assert.strictEqual(ow.desenvolverWindows(lineaWin(W_USR, lineaMedida(dev, W_ADHOC)), dev), W_ADHOC);
});

// 🔴 Falla con: una forma que acepta cualquier cosa entre los bloques: la consola correría otro comando que el aprobado.
test('Windows_LineaMedida_OtroTextoEntreLosBloques_NoSeReconoce', () => {
  const dev = 'C:\\Users\\dev';
  const buena = lineaMedida(dev, W_ADHOC);
  const bloque = String.raw`{ \builtin unalias -- 'which'; \builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && `;
  const noVale = {
    'un comando antes de un bloque': buena.replace(bloque, `otro.exe && ${bloque}`),
    'otro comando adentro del bloque': buena.replace(String.raw`\builtin unset -f -- 'which';`, 'otro.exe;'),
    'un bloque sin su cierre': buena.replace(bloque, String.raw`{ \builtin unalias -- 'which'; } && `),
    'un nombre que no es un nombre': buena.replace(String.raw`-- 'which'; \builtin unset`, String.raw`-- 'a b'; \builtin unset`),
  };
  for (const [que, texto] of Object.entries(noVale)) assert.strictEqual(ow.desenvolverWindows(lineaWin(W_USR, texto), dev), null, que);
  // sin bloques, con uno o con muchos, el comando que se firma es el mismo
  const otro = String.raw`{ \builtin unalias -- 'unsetenv'; \builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && `;
  for (const texto of [buena.replace(bloque, '').replace(otro, ''), buena.replace(bloque, ''), buena.replace(bloque, bloque.repeat(5))]) {
    assert.strictEqual(ow.desenvolverWindows(lineaWin(W_USR, texto), dev), W_ADHOC);
  }
  // en la Mac, el mismo tope
  const mac = (bloques) => `/bin/zsh -c source /Users/dev/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && ${bloques}eval 'x' < /dev/null && pwd -P >| /tmp/claude-ab12-cwd`;
  assert.strictEqual(ow.desenvolver(mac(bloque + bloque), '/Users/dev'), 'x');
  assert.strictEqual(ow.desenvolver(mac(`otro.exe && ${bloque}`), '/Users/dev'), null);
});

// 🔴 Falla con: pasar el tope del camino corto saliendo en Windows por otro camino que el de una firma común.
test('Windows_SobreCupo_ConElClick_Firma_SinElClick_NiegaConSuCuadro @story-8.181 @ac-4', (t) => {
  // con un «aprobado» escrito, que sigue con la revisión de la consola (con un click, el guion no la mira)
  const pedido = '{"reason":"subir el tope ñandú","maxFiles":9}';
  const cmd = `node ${MARKER} adhoc set '${pedido}' --for-session ses-a`;
  const casaSin = casaNueva(t);
  const sin = pedirWin(casaSin, cmd, { evento: DE_LA_PROPIA });
  assert.strictEqual(sin.decision, 'deny', sin.texto);
  assert.deepStrictEqual(sin.firmas, [SOBRE_CUPO]);
  assert.ok(sin.cuadro && sin.cuadro.clickDelDueno && sin.texto.includes(sin.cuadro.pregunta), 'trae el cuadro entero');
  assert.doesNotMatch(sin.texto, /--terminal/, 'la primera vez, sólo el cuadro');
  // el mismo cuadro otra vez: el cuadro de nuevo, con el intento, y sin la terminal (decisión 285)
  const otraVez = pedirWin(casaSin, cmd, { evento: DE_LA_PROPIA }).texto;
  assert.match(otraVez, /El click anterior no se pudo comprobar[^]*intento 2 de 3/, otraVez);
  assert.doesNotMatch(otraVez, /--terminal/, otraVez);
  const casa = casaNueva(t);
  const r = pedirWin(casa, cmd, { evento: DE_LA_PROPIA, aprobaciones: conMensaje() });
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'mensaje'], r.texto);
  const v = verificarWin(casa, SOBRE_CUPO, [MARKER, 'adhoc', 'set', pedido, '--for-session', 'ses-a'], arbolGuionWin(casa, cmd, { texto: lineaMedida(casa, cmd) }));
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'mensaje');
});

test('Windows_SinAprobacion_NiegaConElCuadro_SinTerminal_NuncaLaVentana', (t) => {
  const casa = casaNueva(t);
  // el mismo cuadro pedido otra vez en la misma casa: sale de nuevo, contando el intento, y nunca la terminal (decisión
  // 285); al cuarto, la ejecución espera
  for (const [vez, modo] of ['default', 'acceptEdits', 'plan'].entries()) {
    const r = pedirWin(casa, W_ADHOC, { evento: { permission_mode: modo } });
    assert.strictEqual(r.decision, 'deny', `${modo}: ni ventana ni hecho y avisado`);
    assert.match(r.texto, /en Windows la ventana de permiso no firma/);
    assert.ok(r.cuadro && r.texto.includes(r.cuadro.pregunta), 'da el cuadro');
    const terminal = /adhoc set --reason "<motivo>" \[--max-files N\] --data sin-cambio --file <ruta> --terminal --for-session <id>/;
    assert.doesNotMatch(r.texto, terminal, `vez ${vez + 1}: sin la terminal`);
    if (vez > 0) assert.match(r.texto, new RegExp(`intento ${vez + 1} de 3`), r.texto);
  }
  const espera = pedirWin(casa, W_ADHOC, { evento: { permission_mode: 'bypassPermissions' } });
  assert.strictEqual(espera.decision, 'deny');
  assert.match(espera.texto, /queda esperando la firma: no se firma por la terminal ni la da la coordinadora/);
  assert.strictEqual(espera.cuadro, undefined, 'sin cuadro');
  assert.strictEqual(vigentes(casa).length, 0, 'no queda un pedido escrito');
});

test('Windows_ConClick_ElPedidoSeEscribeDespues_YElGuionLoConsume', (t) => {
  const casa = casaNueva(t);
  const usos = [];
  const r = pedirWin(casa, W_ADHOC, { aprobaciones: conClick(usos) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'click');
  assert.deepStrictEqual(usos, ['a1'], 'la aprobación se gasta una vez');
  const [archivo] = vigentes(casa);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), archivo), 'utf8'));
  assert.strictEqual(reg.via, 'click');
  const v = verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC));
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'click');
  assert.strictEqual(vigentes(casa).length, 0, 'consumido');
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC)).ok, 'una sola vez');
});

test('Windows_PorPowerShell_NiegaSinGastarLaAprobacion', (t) => {
  const casa = casaNueva(t);
  const nunca = { buscar: () => assert.fail('no se mira'), consumir: () => assert.fail('no se gasta'), devolver: () => {}, coordinadoraConfirmada: () => null };
  const r = pedirWin(casa, W_ADHOC, { evento: { tool_name: 'PowerShell' }, aprobaciones: nunca });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /por la consola Bash de la herramienta: ahí sale el cuadro[^]*como último recurso/);
  assert.strictEqual(vigentes(casa).length, 0);
});

test('Windows_SinGitBash_DiceComoSeguir', (t) => {
  const casa = casaNueva(t);
  const nunca = { buscar: () => assert.fail('no se mira'), consumir: () => assert.fail('no se gasta'), devolver: () => {}, coordinadoraConfirmada: () => null };
  const r = pedirWin(casa, W_ADHOC, { evento: { tool_name: 'PowerShell' }, aprobaciones: nunca, gitBash: SIN_GIT });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /instale Git para Windows/);
  assert.match(r.texto, /como último recurso/);
  assert.doesNotMatch(r.texto, /corré la firma por la consola Bash/, 'sin Git no hay consola Bash a la que mandarlo');
  // sin Git, el guion lanzado por PowerShell tampoco firma, y dice lo mismo
  const ps = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const arbol = [W_VSCODE, W_TOOL, { pid: 300, ppid: 100, inicio: W_INICIO(5), ejecutable: ps, comando: `"${ps}" -Command x` },
    { pid: 400, ppid: 300, inicio: W_INICIO(10), ejecutable: 'C:\\node.exe', comando: `C:\\node.exe ${W_ADHOC}` }];
  const v = verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbol, { gitBash: SIN_GIT });
  assert.ok(!v.ok);
  assert.match(v.motivo, /instale Git para Windows/);
  assert.doesNotMatch(verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbol).motivo, /instale Git para Windows/);
});

test('Windows_ConsolaViva_NoFrena', (t) => {
  const casa = casaNueva(t);
  const psCmd = 'C:\\WINDOWS\\System32\\cmd.exe /d /s /c ""C:\\WINDOWS\\System32\\chcp.com" 65001 >nul & "C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT; Invoke-Expression -Command $__claudeCodeScript""';
  const vivas = {
    'Bash de fondo': { ejecutable: W_BIN, comando: lineaWin(W_BIN, guionWin(casa, 'sleep 100')) },
    'Bash de otra forma': { ejecutable: W_BIN, comando: `"${W_BIN}" -c "source /c/x/.claude/shell-snapshots/snapshot-bash-1-a.sh && sleep 100"` },
    'PowerShell medida': { ejecutable: 'C:\\WINDOWS\\System32\\cmd.exe', comando: psCmd },
    'PowerShell con otra variable': { ejecutable: 'C:\\WINDOWS\\System32\\cmd.exe', comando: 'C:\\WINDOWS\\System32\\cmd.exe /d /s /c "pwsh.exe -Command x"' },
    'PowerShell directa': { ejecutable: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', comando: '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command x' },
  };
  for (const [que, p] of Object.entries(vivas)) {
    const r = pedirWin(casa, W_ADHOC, { arbol: arbolFrenoWin({ extra: [{ pid: 500, ppid: 100, inicio: W_INICIO(8), ...p }] }), aprobaciones: conClick() });
    assert.strictEqual(r.decision, 'allow', `${que}: ${r.texto}`);
  }
  const mcp = { pid: 500, ppid: 100, inicio: W_INICIO(8), ejecutable: 'C:\\WINDOWS\\System32\\cmd.exe', comando: 'C:\\WINDOWS\\System32\\cmd.exe /c npx -y servidor-mcp' };
  assert.strictEqual(pedirWin(casa, W_ADHOC, { arbol: arbolFrenoWin({ extra: [mcp] }), aprobaciones: conClick() }).decision, 'allow', 'un servidor MCP no es una consola');
});

test('Windows_Herramienta_SinPantalla_OLanzadaPorUnaConsola_Niega', (t) => {
  const casa = casaNueva(t);
  const sinPantalla = { ...W_TOOL, comando: `${W_CLAUDE} -p hola` };
  assert.match(pedirWin(casa, W_ADHOC, { arbol: arbolFrenoWin({ tool: sinPantalla }), aprobaciones: conClick() }).texto, /no tiene pantalla/);
  const ps = { pid: 40, ppid: 30, inicio: '2026-10-27T09:00:00.0000000Z', ejecutable: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', comando: '"pwsh.exe" -Command "$__claudeCodeScript = 1"' };
  const r = pedirWin(casa, W_ADHOC, { arbol: arbolFrenoWin().map((p) => (p.pid === 40 ? ps : p)), aprobaciones: conClick() });
  assert.match(r.texto, /la lanzó otra herramienta o su consola/);
});

test('Windows_UnEscapeYUnGuionDeConsola_VanALaTerminal', (t) => {
  const casa = casaNueva(t);
  const escape = pedirWin(casa, 'TYCON_TEST_GATE=1 ls', { escapes: ['escape:TYCON_TEST_GATE'], aprobaciones: conClick() });
  assert.strictEqual(escape.decision, 'deny');
  assert.match(escape.texto, /en Windows un escape no se aprueba en la pestaña/);
  const sh = pedirWin(casa, `bash ${CONTROLES} approve`, { aprobaciones: conClick() });
  assert.strictEqual(sh.decision, 'deny');
  assert.match(sh.texto, /en Windows un guion de consola no se puede comprobar en la pestaña/);
  assert.strictEqual(vigentes(casa).length, 0);
});

test('Windows_ForceManualEnSuFormaExacta_FirmaConElClick_YElGuionLoConsume', (t) => {
  // con un «aprobado» escrito, que sigue con la revisión de la consola (con un click, el guion no la mira)
  // En su forma exacta, `set-check --force-manual` es una firma de guion: el freno no la pasa como escape, y en Windows se
  // firma con el click o el «aprobado», como las otras. 🔴 Falla con: tratarla como un escape, que va sólo por la terminal.
  const casa = casaNueva(t);
  const usos = [];
  const cmd = `node ${MARKER} set-check tests green --force-manual`;
  const r = pedirWin(casa, cmd, { aprobaciones: conMensaje(usos) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'mensaje');
  assert.deepStrictEqual(usos, ['a1'], 'la aprobación se gasta una vez');
  const v = verificarWin(casa, 'escape:force-manual', [MARKER, 'set-check', 'tests', 'green', '--force-manual'], arbolGuionWin(casa, cmd));
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'mensaje');
  assert.strictEqual(vigentes(casa).length, 0, 'consumido');
});

test('Windows_ForceManualFueraDeSuForma_PideLaFormaExacta_SinMandarALaTerminal', (t) => {
  // Fuera de su forma exacta (con un tubo atrás, `2>&1 | tail`), el freno la pasa como escape. Se niega sin gastar la
  // aprobación, y lo que le ofrece es correrla sola y en su forma exacta, donde el click firma.
  // 🔴 Falla con: decirle que un escape va sólo por la terminal: el agente no la repite en su forma, y la persona, que ya
  //    aprobó en el cuadro, tiene que ir a la terminal.
  const casa = casaNueva(t);
  const usos = [];
  const cmd = `node ${MARKER} set-check tests green --force-manual 2>&1 | tail -15`;
  const escapes = ['escape:force-manual'];
  const r = pedirWin(casa, cmd, { escapes, aprobaciones: conClick(usos) });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /la firma va en su forma exacta, sola/, r.texto);
  assert.deepStrictEqual(usos, [], 'la aprobación no se gasta');
  const ofrece = (tool_name) => ow.ofreceTrasDecidir(r, { evento: evento(cmd, { tool_name }), escapes, plataforma: 'win32', gitBash: CON_GIT });
  assert.strictEqual(ofrece('Bash'), '', 'desde la consola Bash de Git, el texto de siempre: con el cuadro');
  const ps = ofrece('PowerShell');
  assert.match(ps, /solo y en su forma exacta, por la consola Bash de Git/, ps);
  assert.doesNotMatch(ps, /un escape no se aprueba en la pestaña/, ps);
});

test('Windows_UnEscapeSinGuionQueLoCompruebe_SigueEnLaTerminal', (t) => {
  // Un escape que ningún guion comprueba (el de una variable, o uno de marker.js que sólo mira el freno, como
  // `marker.js clear`) sigue sólo en la terminal. 🔴 Falla con: dejarlo pasar con el click, o no decir la terminal.
  const casa = casaNueva(t);
  for (const [cmd, id] of [['TYCON_TEST_GATE=1 ls', 'escape:TYCON_TEST_GATE'], [`node ${MARKER} clear`, 'escape:cerrar-la-ejecucion']]) {
    const r = pedirWin(casa, cmd, { escapes: [id], aprobaciones: conClick() });
    assert.strictEqual(r.decision, 'deny', id);
    assert.match(r.texto, /en Windows un escape no se aprueba en la pestaña/, id);
    assert.match(ow.ofreceTrasDecidir(r, { evento: evento(cmd), escapes: [id], plataforma: 'win32', gitBash: CON_GIT }), /va sólo en la terminal/, id);
  }
  assert.strictEqual(vigentes(casa).length, 0);
});

// Con un click, el guion no vuelve a recorrer los procesos. La cadena la miran el gancho
// que anota el click y el freno que deja el pedido; el pedido del click vale para el comando exacto, la sesión y el
// destino, una sola vez y por 10 minutos. Un «aprobado» escrito y la ventana siguen con la revisión de la consola
test('Windows_ConClick_ElGuionNoRecorreLosProcesos_YElPedidoEsDeLaSesionYUnaVez', (t) => {
  const casa = casaNueva(t);
  const aca = fs.realpathSync(casa);
  assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conClick(), evento: { cwd: aca } }).decision, 'allow');
  // sin árbol (`arbol: null`, en cualquier máquina): los procesos no se pueden leer, y con el click no hace falta
  const sinLeer = (o = {}) => ow.verificar({ plataforma: 'win32', firma: 'adhoc-lane', argv: W_ADHOC_ARGV, pid: 400, arbol: null, casa, ahora: AHORA + 1000, gitBash: CON_GIT, sesion: 'ses-a', cwd: aca, ...o });
  // otra sesión no usa el pedido del click
  assert.ok(!sinLeer({ sesion: 'ses-b' }).ok, 'atado a la sesión');
  // otra carpeta que la que vio el freno: otro repo con el mismo comando no usa el click
  assert.ok(!sinLeer({ cwd: os.tmpdir() }).ok, 'la carpeta');
  // sin la sesión del guion no hay camino del click: sigue la revisión de la consola, que acá no se puede leer
  assert.match(sinLeer({ sesion: undefined }).motivo, /no pude leer los procesos de la máquina/);
  // otros argumentos que los del comando
  assert.ok(!sinLeer({ argv: [MARKER, 'adhoc', 'set', '{"reason":"otro"}', '--for-session', 'ses-a'] }).ok, 'el comando exacto');
  // firma sin leer los procesos aunque pase el tiempo (no vence), una sola vez
  const v = sinLeer({ ahora: AHORA + 3 * 3600000 });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'click');
  assert.ok(!sinLeer().ok, 'una sola vez');
  // con un «aprobado» escrito, sin poder leer los procesos, no firma: el guion sigue mirando su consola
  assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conMensaje(), evento: { cwd: aca } }).decision, 'allow');
  assert.match(sinLeer().motivo, /no pude leer los procesos de la máquina/);
});

// En Windows la carpeta puede llegar en la forma de Git Bash (`/c/…`) de un lado y en la de Windows (`C:\\…`) del otro:
// es la misma, sin distinguir mayúsculas
test('Windows_ConClick_LaCarpetaDeGitBashEsLaMisma', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conClick(), evento: { cwd: '/c/Users/dev/repo' } }).decision, 'allow');
  const base = { plataforma: 'win32', firma: 'adhoc-lane', argv: W_ADHOC_ARGV, pid: 400, arbol: null, casa, ahora: AHORA + 1000, gitBash: CON_GIT };
  // otra carpeta no
  assert.ok(!ow.verificar({ ...base, sesion: 'ses-a', cwd: 'C:\\Users\\dev\\otro' }).ok, 'otra carpeta');
  // sin sesión ni la del click, sigue la consola (que acá no se lee)
  assert.match(ow.verificar({ ...base, cwd: 'C:\\Users\\Dev\\Repo\\' }).motivo, /no pude leer los procesos/);
  // la misma carpeta escrita de otra forma
  const v = ow.verificar({ ...base, sesion: 'ses-a', cwd: 'C:\\Users\\Dev\\Repo\\' });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'click');
});

// Con un agente corriendo de fondo en la pestaña, el guion corre debajo de la herramienta del agente y no de la que dejó
// el pedido. Si el guion comparara los procesos, no encontraría el pedido y no firmaría; con un click no los compara, así
// que el pedido del click vale igual con un agente vivo en la sesión. Prueba el guion; que el freno deje el pedido con
// un agente vivo lo prueban las del freno
test('Mac_ConUnAgenteDeFondoVivo_ElClickFirmaIgual', (t) => {
  const casa = casaNueva(t);
  const cmd = W_ADHOC;
  const I = 'Mon Dec  7 22:00:00 2026';
  fs.mkdirSync(ow.carpeta(casa), { recursive: true });
  const sha = require('crypto').createHash('sha256').update(cmd).digest('hex');
  // el pedido que dejó el freno con el click, atado a la herramienta de la pestaña (pid 100)
  const aca = fs.realpathSync(casa);
  fs.writeFileSync(path.join(ow.carpeta(casa), 'adhoc-lane--ses-a--ses-a.json'), JSON.stringify({ firma: 'adhoc-lane', sesion: 'ses-a', destino: 'ses-a', sha256: sha, comando: cmd,
    herramienta: { pid: 100, inicio: I }, ts: new Date(AHORA).toISOString(), via: 'click', cwd: aca }));
  // los procesos con el agente de fondo: el guion corre debajo de otra herramienta (la del agente, pid 200)
  const arbol = [{ pid: 1, ppid: 0, inicio: I, comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: I, comando: '/Applications/x/claude --output-format stream-json' },
    { pid: 200, ppid: 100, inicio: I, comando: '/Applications/x/claude --output-format stream-json --agent' },
    { pid: 300, ppid: 200, inicio: I, comando: envolver(casa, cmd) },
    { pid: 400, ppid: 300, inicio: I, comando: `node ${W_ADHOC_ARGV.join(' ')}` }];
  const v = ow.verificar({ plataforma: 'darwin', firma: 'adhoc-lane', argv: W_ADHOC_ARGV, pid: 400, arbol, casa, sesion: 'ses-a', cwd: aca, ahora: AHORA + 1000 });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'click');
});

// Las entradas que la herramienta le manda a un gancho antes de un comando: una de la conversación principal y una de un
// agente de fondo. Guardan las claves y la forma de las de verdad; las rutas, los identificadores y el texto del comando
// son de laboratorio. Acá sólo se les pone la sesión de estas pruebas
const HOOK_EVENTS = fs.readFileSync(path.join(__dirname, 'fixtures', 'hook-events-subagent-2.1.332.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const hookEvent = ({ fromSubagent }) => ({ ...HOOK_EVENTS.find((e) => Boolean(e.agent_id) === fromSubagent), session_id: 'ses-a' });

// El comando de un agente de fondo llega al freno con la sesión de la pestaña que lo lanzó. El freno deja el pedido del
// click unos segundos antes de que el guion de la firma lo busque: en ese rato, los comandos del agente pasan por el freno.
// El pedido es de un «sí» de la persona, así que esos comandos no lo vencen, y el guion firma
test('Mac_ConClick_LosComandosDeUnAgenteDeFondoNoVencenElPedido', (t) => {
  // 🔴 rojo si: un comando de un agente de fondo vence el pedido que el freno dejó con el click antes de que el guion lo
  // use; el click queda gastado y nada se firma
  const casa = casaNueva(t);
  const cmd = W_ADHOC;
  const I = 'Mon Dec  7 22:00:00 2026';
  const approval = 'c'.repeat(64);
  const approvals = require('../lib/owner-approvals.js');
  const used = path.join(approvals.carpeta(casa), 'usadas', approval);
  fs.mkdirSync(path.dirname(used), { recursive: true });
  fs.writeFileSync(used, '{}\n');
  fs.mkdirSync(ow.carpeta(casa), { recursive: true });
  const aca = fs.realpathSync(casa);
  const request = path.join(ow.carpeta(casa), 'adhoc-lane--ses-a--ses-a.json');
  fs.writeFileSync(request, JSON.stringify({ firma: 'adhoc-lane', sesion: 'ses-a', destino: 'ses-a', tool_use_id: 'toolu_01LabSignatureCommand001',
    sha256: require('crypto').createHash('sha256').update(cmd).digest('hex'), comando: cmd, herramienta: { pid: 100, inicio: I },
    ts: new Date(AHORA).toISOString(), via: 'click', aprobacion: approval, cwd: aca }));
  const fromSubagent = hookEvent({ fromSubagent: true });
  assert.ok(fromSubagent.agent_id, 'la entrada de un agente trae su identificador');
  assert.strictEqual(hookEvent({ fromSubagent: false }).agent_id, undefined, 'la de la conversación principal no lo trae');
  // dos comandos de agentes de fondo pasan por el freno con el pedido ya escrito
  assert.strictEqual(ow.vencerPorComando(fromSubagent, { casa, ahora: AHORA + 500 }), 0);
  assert.strictEqual(ow.vencerPorComando({ ...fromSubagent, agent_id: 'afedcba9876543210', tool_use_id: 'toolu_01LabBackgroundAgent00002' }, { casa, ahora: AHORA + 800 }), 0);
  assert.ok(fs.existsSync(request), 'el pedido del click sigue en pie');
  const arbol = [{ pid: 1, ppid: 0, inicio: I, comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: I, comando: '/Applications/x/claude --output-format stream-json' },
    { pid: 200, ppid: 100, inicio: I, comando: '/Applications/x/claude --output-format stream-json --agent' },
    { pid: 300, ppid: 200, inicio: I, comando: envolver(casa, cmd) },
    { pid: 400, ppid: 300, inicio: I, comando: `node ${W_ADHOC_ARGV.join(' ')}` }];
  const v = ow.verificar({ plataforma: 'darwin', firma: 'adhoc-lane', argv: W_ADHOC_ARGV, pid: 400, arbol, casa, sesion: 'ses-a', cwd: aca, ahora: AHORA + 1000 });
  assert.ok(v.ok, v.motivo);
  assert.strictEqual(v.registro.via, 'click');
  assert.ok(fs.existsSync(used), 'el click queda gastado en la firma que salió: no vuelve');
  // con el pedido ya usado, el comando siguiente de la conversación principal no tiene nada que vencer ni que devolver
  assert.strictEqual(ow.vencerPorComando(hookEvent({ fromSubagent: false }), { casa, ahora: AHORA + 2000 }), 0);
  assert.ok(fs.existsSync(used));
});

// La excepción del agente dura lo que tarda el guion en usar el pedido. Si el comando aprobado no llegó a correr, el pedido
// del click no queda en pie para que un agente firme con él más tarde: pasado un minuto, su comando lo vence como cualquier
// otro, y el click vuelve para quien pase de nuevo por el freno
test('Mac_ConClick_PasadoUnMinutoElComandoDeUnAgenteVenceElPedido', (t) => {
  // 🔴 rojo si: minutos después del click, un guion lanzado por un agente todavía encuentra el pedido y firma sin que el
  // freno haya vuelto a decidir
  const casa = casaNueva(t);
  const cmd = W_ADHOC;
  const I = 'Mon Dec  7 22:00:00 2026';
  const approval = 'd'.repeat(64);
  const used = path.join(require('../lib/owner-approvals.js').carpeta(casa), 'usadas', approval);
  fs.mkdirSync(path.dirname(used), { recursive: true });
  fs.writeFileSync(used, '{}\n');
  fs.mkdirSync(ow.carpeta(casa), { recursive: true });
  const aca = fs.realpathSync(casa);
  fs.writeFileSync(path.join(ow.carpeta(casa), 'adhoc-lane--ses-a--ses-a.json'), JSON.stringify({ firma: 'adhoc-lane', sesion: 'ses-a', destino: 'ses-a',
    tool_use_id: 'toolu_01LabSignatureCommand001', sha256: require('crypto').createHash('sha256').update(cmd).digest('hex'), comando: cmd,
    herramienta: { pid: 100, inicio: I }, ts: new Date(AHORA).toISOString(), via: 'click', aprobacion: approval, cwd: aca }));
  const late = AHORA + 61000;
  assert.strictEqual(ow.vencerPorComando(hookEvent({ fromSubagent: true }), { casa, ahora: late }), 1);
  const arbol = [{ pid: 1, ppid: 0, inicio: I, comando: '/sbin/launchd' },
    { pid: 100, ppid: 1, inicio: I, comando: '/Applications/x/claude --output-format stream-json' },
    { pid: 200, ppid: 100, inicio: I, comando: '/Applications/x/claude --output-format stream-json --agent' },
    { pid: 300, ppid: 200, inicio: I, comando: envolver(casa, cmd) },
    { pid: 400, ppid: 300, inicio: I, comando: `node ${W_ADHOC_ARGV.join(' ')}` }];
  const v = ow.verificar({ plataforma: 'darwin', firma: 'adhoc-lane', argv: W_ADHOC_ARGV, pid: 400, arbol, casa, sesion: 'ses-a', cwd: aca, ahora: late + 1000 });
  assert.strictEqual(v.ok, false, 'el guion ya no encuentra el pedido');
  assert.match(v.motivo, /no hay un pedido vigente/);
  assert.ok(!fs.existsSync(used), 'el click vuelve');
});

// Después de un «no», el pedido de la ventana queda sin la aprobación de la persona. Ese pedido lo vence cualquier comando,
// también el de un agente de fondo: un agente no consigue la firma repitiendo el comando
test('OwnerWindow_DespuesDeUnNo_ElComandoDeUnAgenteDeFondoTambienVenceElPedido', (t) => {
  // 🔴 rojo si: el comando de un agente de fondo deja vivo el pedido que la persona no aprobó, y un guion lanzado después
  // lo toma por el «sí»
  const [firma, cmd, argv] = GUIONES[0];
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, cmd).decision, 'ask');
  assert.strictEqual(ow.vencerPorComando(hookEvent({ fromSubagent: true }), { casa, ahora: AHORA + 1000 }), 1);
  const v = ow.verificar({ plataforma: 'darwin', firma, argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 2000 });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /no hay un pedido vigente/);
  assert.strictEqual(gates(casa).length, 0, 'nada firmado');
});

// Un programa que contesta los cuadros abriendo otra sesión (una herramienta debajo de otra herramienta) sigue frenado:
// el gancho que anota el click no lo anota
test('Windows_UnProgramaQueContestaPorOtraSesion_SigueFrenado', (t) => {
  const casa = casaNueva(t);
  const PS_CONSOLA = W_USR;
  const anidada = { pid: 150, ppid: 140, inicio: W_INICIO(3), ejecutable: W_TOOL.ejecutable, comando: `${W_TOOL.ejecutable} --resume ses-a` };
  const consolaDelAgente = { pid: 140, ppid: 100, inicio: W_INICIO(2), ejecutable: PS_CONSOLA, comando: `"${PS_CONSOLA}" -c "claude --resume ses-a"` };
  const gancho = { pid: 500, ppid: 150, inicio: W_INICIO(4), ejecutable: 'C:\\Program Files\\nodejs\\node.exe', comando: 'node owner-approval-record.js' };
  const h = oaReal.lanzadoPorLaHerramienta({ pid: 500, casa, plataforma: 'win32', leerAncestros: () => [gancho, anidada, consolaDelAgente, W_TOOL, W_VSCODE] });
  assert.ok(!h.ok, 'el click de la sesión anidada no se anota');
  assert.ok(!h.noLeida, 'no es una lectura fallida: lo frena');
});

test('Windows_Verificar_NoAceptaUnaImitacion', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conMensaje() }).decision, 'allow');
  const texto = guionWin(casa, W_ADHOC);
  const otroTexto = guionWin(casa, `${W_ADHOC} --terminal`);
  const PS = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  const imitaciones = {
    'otro texto en un nivel': { niveles: [[W_BIN, otroTexto], [W_USR, texto], [W_USR, texto]] },
    'otro texto en el nivel de abajo': { niveles: [[W_BIN, texto], [W_USR, texto], [W_USR, otroTexto]] },
    'dos de bin': { niveles: [[W_BIN, texto], [W_BIN, texto], [W_USR, texto], [W_USR, texto]] },
    'los niveles al revés': { niveles: [[W_USR, texto], [W_USR, texto], [W_BIN, texto]] },
    'otra carpeta de Git': { niveles: [['D:\\Git\\bin\\bash.exe', texto], [W_USR, texto], [W_USR, texto]] },
    'otro programa': { niveles: [['C:\\tmp\\bash.exe', texto], [W_USR, texto], [W_USR, texto]] },
    'otra casa': { texto: guionWin('C:\\Users\\otro', W_ADHOC) },
    'la herramienta no está arriba': { tool: { ...W_TOOL, ejecutable: PS, comando: `"${PS}" -NoProfile` } },
  };
  for (const [que, o] of Object.entries(imitaciones)) {
    const v = verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC, o));
    assert.ok(!v.ok, que);
  }
  // el ejecutable de un nivel no es el que dice su línea
  const mentira = arbolGuionWin(casa, W_ADHOC).map((p) => (p.pid === 301 ? { ...p, ejecutable: 'C:\\tmp\\falso.exe' } : p));
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, mentira).ok, 'el ejecutable');
  // la consola PowerShell: su línea no dice qué comando corre
  const porPs = [W_VSCODE, W_TOOL, { pid: 300, ppid: 100, inicio: W_INICIO(5), ejecutable: PS, comando: `"${PS}" -NoProfile -Command "$__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT"` },
    { pid: 400, ppid: 300, inicio: W_INICIO(10), ejecutable: 'C:\\node.exe', comando: `C:\\node.exe ${W_ADHOC}` }];
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, porPs).ok, 'PowerShell');
  // otros argumentos que los del comando
  assert.ok(!verificarWin(casa, 'adhoc-lane', [MARKER, 'adhoc', 'set', '{"reason":"otro motivo cualquiera"}', '--for-session', 'ses-a'], arbolGuionWin(casa, W_ADHOC)).ok, 'los argumentos');
  // nada de lo anterior gastó el pedido: el de verdad sigue sirviendo
  assert.ok(verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC)).ok);
});

// 🔴 Falla con: la cuenta de niveles fija en tres (la forma de una versión). Con un nivel de menos, o con `usr\bin`
//    directo (la extensión 2.1.337), la firma por la ventana no se reconocía. No es una imitación: un agente no puede poner
//    niveles con el mismo texto justo debajo de la herramienta sin su consola, que dice otra cosa, en el medio.
test('Windows_Verificar_ConsolaDeOtraVersion', (t) => {
  const USR_DIRECTO = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
  const formas = { 'un nivel de menos': (texto) => [[W_USR, texto], [W_USR, texto]], 'usr\\bin directo': (texto) => [[USR_DIRECTO, texto]] };
  for (const [que, niveles] of Object.entries(formas)) {
    // cada forma con su pedido: verificar uno lo gasta
    const casa = casaNueva(t);
    assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conMensaje() }).decision, 'allow');
    const v = verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC, { niveles: niveles(guionWin(casa, W_ADHOC)) }));
    assert.ok(v.ok, `${que}: ${v.motivo}`);
  }
});

test('Windows_UnPadreQueArrancoDespues_NoEsElPadre', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conMensaje() }).decision, 'allow');
  // la consola arrancó después que el guion: tiene el número de su padre muerto, y nada más
  const reusado = arbolGuionWin(casa, W_ADHOC).map((p) => (p.pid === 302 ? { ...p, inicio: W_INICIO(30) } : p));
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, reusado).ok, 'un nivel');
  const herramientaNueva = arbolGuionWin(casa, W_ADHOC).map((p) => (p.pid === 100 ? { ...p, inicio: W_INICIO(30) } : p));
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, herramientaNueva).ok, 'la herramienta');
  const sinHora = arbolGuionWin(casa, W_ADHOC).map((p) => (p.pid === 301 ? { ...p, inicio: '' } : p));
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, sinHora).ok, 'sin la hora no se sabe');
  // el freno tampoco encuentra la herramienta por ese camino
  const frenoReusado = arbolFrenoWin().map((p) => (p.pid === 100 ? { ...p, inicio: W_INICIO(30) } : p));
  assert.match(pedirWin(casa, W_ADHOC, { arbol: frenoReusado, aprobaciones: conMensaje() }).texto, /no encontré el proceso de la herramienta/);
  assert.ok(verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC)).ok, 'con los horarios en orden, sí');
  const igual = ow.conPadresValidos([{ pid: 1, ppid: 0, inicio: W_INICIO(0) }, { pid: 2, ppid: 1, inicio: W_INICIO(0) }]);
  assert.strictEqual(igual[1].ppid, 1, 'a la misma hora puede ser: el reloj de Windows no llega a separarlos');
});

test('Windows_UnPedidoDeLaVentana_NoFirma', (t) => {
  // el pedido sin aprobación es el que dejaría la ventana: escrito antes de que la persona conteste
  const casa = casaNueva(t);
  assert.strictEqual(ow.decidir({ plataforma: 'darwin', evento: evento(W_ADHOC), arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES }).decision, 'ask');
  const [archivo] = vigentes(casa);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), archivo), 'utf8'));
  assert.strictEqual(reg.via, undefined);
  const herramienta = { pid: W_TOOL.pid, inicio: W_TOOL.inicio };
  fs.writeFileSync(path.join(ow.carpeta(casa), archivo), JSON.stringify({ ...reg, herramienta }));
  assert.ok(!verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC)).ok);
  // con la vía de una aprobación, ese mismo pedido sí
  fs.writeFileSync(path.join(ow.carpeta(casa), archivo), JSON.stringify({ ...reg, herramienta, via: 'mensaje' }));
  assert.ok(verificarWin(casa, 'adhoc-lane', W_ADHOC_ARGV, arbolGuionWin(casa, W_ADHOC)).ok);
});

test('Windows_LasRutasQueCambiaGitBash_CuentanComoLaMisma', (t) => {
  const casa = casaNueva(t);
  const cmd = `node /c/h/scripts/marker.js adhoc set '{"reason":"motivo largo del arreglo"}' --for-session ses-a`;
  const argv = ['C:\\h\\scripts\\marker.js', 'adhoc', 'set', '{"reason":"motivo largo del arreglo"}', '--for-session', 'ses-a'];
  assert.strictEqual(pedirWin(casa, cmd, { aprobaciones: conMensaje() }).decision, 'allow');
  assert.ok(!verificarWin(casa, 'adhoc-lane', ['C:\\otra\\marker.js', ...argv.slice(1)], arbolGuionWin(casa, cmd)).ok, 'otro guion');
  assert.ok(verificarWin(casa, 'adhoc-lane', argv, arbolGuionWin(casa, cmd)).ok);
  // el piso de Node relanza el guion: su padre es el mismo guion, y la consola está arriba de él
  assert.strictEqual(pedirWin(casa, cmd, { aprobaciones: conMensaje() }).decision, 'allow');
  const nodo = 'C:\\Program Files\\nodejs\\node.exe';
  const hijo = { pid: 401, ppid: 400, inicio: W_INICIO(11), ejecutable: nodo, comando: `"${nodo}" C:\\h\\scripts\\marker.js adhoc set "{\\"reason\\":\\"motivo largo del arreglo\\"}" --for-session ses-a` };
  const padre = { comando: `"${nodo}" /c/h/scripts/marker.js adhoc set "{\\"reason\\":\\"motivo largo del arreglo\\"}" --for-session ses-a` };
  assert.ok(verificarWin(casa, 'adhoc-lane', argv, arbolGuionWin(casa, cmd, { guion: padre, extra: [hijo] }), { pid: 401 }).ok, 'relanzado');
});

test('Windows_LeerLosProcesos_RutaFijaSinModulosYSinTocarLaEmergencia', () => {
  let visto = null;
  const salida = JSON.stringify([
    { pid: 10, ppid: 0, inicio: W_INICIO(0), ejecutable: W_CLAUDE, comando: 'claude.exe ñandú' },
    { pid: 11, ppid: 10, inicio: W_INICIO(1), ejecutable: null, comando: null },
    { pid: 12, ppid: 99, inicio: W_INICIO(1), comando: 'padre muerto' },
    { pid: 'x', ppid: 1, comando: 'no se entiende' },
  ]);
  const previo = process.env.PSModulePath;
  process.env.PSModulePath = 'C:\\agente\\modulos';
  process.env.COR_PROFILER = '{agente}';
  let a;
  try { a = ow.leerArbolWindows({ spawnSync: (cmd, args, o) => { visto = { cmd, args, o }; return { status: 0, stdout: `\uFEFF${salida}` }; } }); } finally {
    if (previo === undefined) delete process.env.PSModulePath; else process.env.PSModulePath = previo;
    delete process.env.COR_PROFILER;
  }
  assert.strictEqual(visto.cmd, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.ok(visto.args.includes('-NoProfile'));
  assert.strictEqual(visto.o.env.PSModulePath, undefined, 'de dónde se carga la consulta no lo decide el ambiente');
  assert.strictEqual(visto.o.env.COR_PROFILER, undefined, 'ni qué código carga .NET en el proceso');
  assert.strictEqual(a.length, 3);
  assert.strictEqual(a[0].comando, 'claude.exe ñandú');
  assert.strictEqual(a[0].ejecutable, W_CLAUDE);
  assert.strictEqual(a[1].ejecutable, undefined);
  assert.strictEqual(a[2].ppid, 99, 'un padre que ya no está sigue diciendo su número');
  for (const r of [{ status: 1, stdout: salida }, { status: 0, stdout: '' }, { status: 0, stdout: 'no es json' }, { error: new Error('x') }, null]) {
    assert.strictEqual(ow.leerArbolWindows({ spawnSync: () => r }), null, JSON.stringify(r));
  }
  assert.strictEqual(ow.leerArbolWindows({ spawnSync: () => { throw new Error('x'); } }), null);
  assert.strictEqual(ow.leerArbol({ plataforma: 'win32', spawnSync: () => assert.fail('no lee') }), null, 'la lectura de la emergencia queda como estaba');
});

// --- la lectura de procesos de Windows: sus dos módulos, por su ruta fija y sin buscarlos ------------------------------

const PS_MODULES = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules';
const ON_WINDOWS = process.platform === 'win32';
const MODULE_NOT_LOADED = { status: 1, stdout: '', stderr: "Import-Module : The specified module 'CimCmdlets.psd1' was not loaded because no valid module file was found in any module directory." };

test('Windows_LeerLosProcesos_CargaSusDosModulosPorSuRutaYNoLosBusca', () => {
  const queries = [];
  const spy = (cmd, args, o) => { queries.push({ cmd, query: args[args.length - 1], o }); return { status: 0, stdout: '[]' }; };
  ow.leerArbolWindows({ spawnSync: spy });
  ow.leerCercanosWindows({ pid: 500, hijos: true, herramientas: true, spawnSync: spy });
  ow.leerAncestrosWindows({ pid: 500, spawnSync: spy });
  assert.strictEqual(queries.length, 3);
  for (const { cmd, query, o } of queries) {
    assert.strictEqual(cmd, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.ok(query.startsWith("$ErrorActionPreference='Stop'; $PSModuleAutoLoadingPreference='None'; Import-Module "), query.slice(0, 100));
    assert.ok(query.includes(`'${PS_MODULES}\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1'`), 'el de Select-Object y ConvertTo-Json');
    assert.ok(query.includes(`'${PS_MODULES}\\CimCmdlets\\CimCmdlets.psd1'`), 'el de Get-CimInstance');
    assert.ok(query.indexOf('Import-Module') < query.indexOf('Get-CimInstance'), 'los módulos se cargan antes de la consulta');
    assert.strictEqual(o.timeout, 15000, 'el tope no cambia');
  }
});

test('Windows_UnModuloQueNoCarga_NoLeeLosProcesosYElClickNoSeAnota', () => {
  assert.strictEqual(ow.leerArbolWindows({ spawnSync: () => MODULE_NOT_LOADED }), null);
  assert.strictEqual(ow.leerCercanosWindows({ pid: 500, herramientas: true, spawnSync: () => MODULE_NOT_LOADED }), null);
  // el gancho que anota el click lee los padres con la misma lectura: sin ella, no reconoce a la herramienta y no anota
  const h = oaReal.lanzadoPorLaHerramienta({ pid: 500, casa: 'C:\\Users\\dev', plataforma: 'win32',
    leerAncestros: ({ pid }) => ow.leerAncestrosWindows({ pid, spawnSync: () => MODULE_NOT_LOADED }) });
  assert.strictEqual(h.ok, false);
  assert.strictEqual(h.noLeida, true);
  assert.match(require('../hooks/owner-approval-record.js').sinProcesos(h, [{ tipo: 'click' }]), /no aprobó nada/);
});

// En Windows de verdad: la lectura con PowerShell 5.1, también en una máquina con PowerShell 7 y sus módulos en el ambiente.
// Una lectura que pasa su tope de 15 s da null: leer es haber terminado a tiempo
test('Windows_LecturaReal_LeeSusProcesosAntesDelTope', { skip: !ON_WINDOWS && 'sólo en Windows' }, () => {
  const previous = process.env.PSModulePath;
  process.env.PSModulePath = ['C:\\Program Files\\PowerShell\\7\\Modules', path.join(os.homedir(), 'Documents', 'PowerShell', 'Modules'), previous].filter(Boolean).join(';');
  let read;
  try {
    read = owDelArnes.leerCercanosWindows({ pid: process.pid, herramientas: true });
  } finally {
    if (previous === undefined) delete process.env.PSModulePath; else process.env.PSModulePath = previous;
  }
  assert.ok(read, 'leyó los procesos');
  assert.ok(read.some((p) => p.pid === process.pid), 'con este proceso');
});

// En Windows de verdad: un módulo que no está en su ruta fija, o un comando de un módulo que no se cargó, no se buscan
// en otra carpeta: la lectura falla entera
test('Windows_LecturaReal_SinElModuloEnSuRutaNoLee', { skip: !ON_WINDOWS && 'sólo en Windows' }, () => {
  const elsewhere = (cmd, args, o) => spawnSync(cmd, [...args.slice(0, -1), args[args.length - 1].split(`${PS_MODULES}\\CimCmdlets\\`).join(`${PS_MODULES}\\NoEstaAca\\`)], o);
  assert.strictEqual(owDelArnes.leerCercanosWindows({ pid: process.pid, spawnSync: elsewhere }), null, 'el módulo fuera de su ruta');
  // Get-Item vive en otro módulo: con la búsqueda prendida se cargaría solo y esta consulta daría un proceso
  const asProcess = "Select-Object @{n='pid';e={1}},@{n='ppid';e={0}} | ConvertTo-Json -Compress";
  assert.ok(owDelArnes.leerArbolWindows({ consulta: `[pscustomobject]@{x=1} | ${asProcess}` }), 'la misma consulta, sin ese comando, lee');
  assert.strictEqual(owDelArnes.leerArbolWindows({ consulta: `Get-Item C:\\ | ${asProcess}` }), null, 'un comando de un módulo que no se cargó');
});

// En Windows de verdad: un proceso lanzado desde una carpeta con espacios y acentos llega con su línea entera
test('Windows_LecturaReal_UnaCarpetaConEspaciosYAcentos_LlegaEntera', { skip: !ON_WINDOWS && 'sólo en Windows' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carpeta con ñandú '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'espera acá.js');
  fs.writeFileSync(script, 'setTimeout(() => {}, 60000);\n');
  const child = require('child_process').spawn(process.execPath, [script], { stdio: 'ignore', windowsHide: true });
  t.after(() => { try { child.kill(); } catch (_) { /* ya terminó */ } });
  const read = owDelArnes.leerArbolWindows();
  assert.ok(read, 'leyó los procesos');
  const found = read.find((p) => p.pid === child.pid);
  assert.ok(found, 'el proceso está');
  assert.ok(found.comando.includes(script), found.comando);
});

// --- despertar PowerShell al mostrar un cuadro: el click lo encuentra tibio (owner-window.js `despertarPowerShell`) ------
// Un `spawn` de mentira que anota lo que le piden y devuelve un hijo con `on` y `unref`
function fakeSpawn() {
  const calls = [];
  const spawn = (program, args, options) => {
    const child = new (require('events'))();
    child.unref = () => { child.unrefCalled = true; };
    calls.push({ program, args, options, child });
    return child;
  };
  return { calls, spawn };
}
const SESSION_ENV = { CLAUDECODE: '1', PATH: 'C:\\Windows', PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules', DOTNET_STARTUP_HOOKS: 'C:\\x.dll' };
// la marca con la hora del último PowerShell preparado, en la carpeta de la ventana de esa casa
const marcaDespertar = (casa) => path.join(require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa), 'owner-window', 'powershell-despertado');

test('Windows_Despertar_FueraDeWindows_NoLanzaNada', () => {
  const { calls, spawn } = fakeSpawn();
  assert.strictEqual(owDelArnes.despertarPowerShell({ plataforma: 'darwin', env: SESSION_ENV, spawn }), 'sin-windows');
  assert.strictEqual(calls.length, 0);
});

test('Windows_Despertar_SinLaMarcaDeClaudeCode_NoLanzaNada', () => {
  // la CI y las casas de prueba sacan la marca del ambiente; Codex no la pone: firma por la terminal
  const { calls, spawn } = fakeSpawn();
  assert.strictEqual(owDelArnes.despertarPowerShell({ plataforma: 'win32', env: { PATH: 'C:\\Windows' }, spawn }), 'sin-sesion');
  assert.strictEqual(owDelArnes.despertarPowerShell({ plataforma: 'win32', env: { CLAUDECODE: '0' }, spawn }), 'sin-sesion');
  assert.strictEqual(calls.length, 0);
});

test('Windows_Despertar_EnUnaSesion_LanzaAparteSinEsperarlo', (t) => {
  const { calls, spawn } = fakeSpawn();
  assert.strictEqual(owDelArnes.despertarPowerShell({ plataforma: 'win32', env: SESSION_ENV, spawn, casa: casaNueva(t) }), 'lanzado');
  assert.strictEqual(calls.length, 1);
  const [call] = calls;
  assert.strictEqual(call.program, process.execPath, 'un node aparte');
  assert.strictEqual(call.args[0], '-e');
  const [psPath, psArgs, cap] = JSON.parse(call.args[2]);
  assert.match(psPath, /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/, 'el PowerShell de su ruta fija');
  assert.deepStrictEqual(psArgs.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.match(psArgs[3], /PSModuleAutoLoadingPreference='None'; Import-Module .*CimCmdlets\.psd1'; Get-CimInstance Win32_Process -Filter "ProcessId=\$PID"/, 'los mismos módulos y un solo proceso');
  assert.strictEqual(cap, 30000, 'con tope');
  assert.strictEqual(call.options.detached, true);
  assert.strictEqual(call.options.stdio, 'ignore');
  assert.strictEqual(call.options.windowsHide, true);
  assert.strictEqual(call.options.env.PSModulePath, undefined, 'sin los módulos de otro PowerShell');
  assert.strictEqual(call.options.env.DOTNET_STARTUP_HOOKS, undefined, 'sin las variables de .NET');
  assert.strictEqual(call.options.env.PATH, 'C:\\Windows');
  assert.strictEqual(call.child.unrefCalled, true, 'no lo espera');
  assert.doesNotThrow(() => call.child.emit('error', new Error('ENOENT')), 'un error al lanzarlo no tira abajo al freno');
});

test('Windows_Despertar_SiNoSePuedeLanzar_ElFrenoSigue', (t) => {
  const spawn = () => { throw new Error('EAGAIN'); };
  const casa = casaNueva(t);
  assert.strictEqual(owDelArnes.despertarPowerShell({ plataforma: 'win32', env: SESSION_ENV, spawn, casa }), 'no-se-pudo');
  assert.strictEqual(fs.existsSync(marcaDespertar(casa)), false, 'sin lanzar no deja marca: el próximo cuadro prepara');
});

// tres preparaciones seguidas no mejoraban el click: con uno de hace menos de 30 s, no prepara otro
test('Windows_Despertar_ConUnoDeHaceMenosDe30s_NoPreparaOtro', (t) => {
  const { calls, spawn } = fakeSpawn();
  const casa = casaNueva(t);
  const opts = (ahora) => ({ plataforma: 'win32', env: SESSION_ENV, spawn, casa, ahora });
  const T = 1767000000000;
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(T)), 'lanzado');
  assert.strictEqual(fs.readFileSync(marcaDespertar(casa), 'utf8'), String(T), 'la marca guarda su hora');
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(T + 29999)), 'reciente');
  assert.strictEqual(calls.length, 1, 'el reciente sigue tibio o arrancando: no lanza otro');
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(T + 30000)), 'lanzado', 'a los 30 s prepara otro');
  assert.strictEqual(calls.length, 2);
  assert.strictEqual(fs.readFileSync(marcaDespertar(casa), 'utf8'), String(T + 30000));
});

// la marca es una ayuda: si no se puede leer o escribir, o dice algo raro, prepara igual y nada se traba
test('Windows_Despertar_SinPoderUsarLaMarca_PreparaIgual', (t) => {
  const T = 1767000000000;
  const opts = (casa, spawn, ahora = T) => ({ plataforma: 'win32', env: SESSION_ENV, spawn, casa, ahora });
  // la carpeta de la ventana es un archivo: no se puede leer ni escribir la marca
  const bloqueada = casaNueva(t);
  const ventana = path.dirname(marcaDespertar(bloqueada));
  fs.mkdirSync(path.dirname(ventana), { recursive: true });
  fs.writeFileSync(ventana, 'no soy una carpeta');
  const a = fakeSpawn();
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(bloqueada, a.spawn)), 'lanzado');
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(bloqueada, a.spawn, T + 1000)), 'lanzado', 'sin marca, prepara cada vez');
  assert.strictEqual(a.calls.length, 2);
  // una casa con la que no se arma la ruta de la marca: prepara igual y no escribe nada
  const sinRuta = fakeSpawn();
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(42, sinRuta.spawn)), 'lanzado');
  assert.strictEqual(owDelArnes.despertarPowerShell(opts(42, sinRuta.spawn, T + 1000)), 'lanzado');
  assert.strictEqual(sinRuta.calls.length, 2);
  // una marca que no es una hora, o una hora del futuro, no frena la preparación
  for (const contenido of ['no es una hora', '', String(T + 60000)]) {
    const casa = casaNueva(t);
    fs.mkdirSync(path.dirname(marcaDespertar(casa)), { recursive: true });
    fs.writeFileSync(marcaDespertar(casa), contenido);
    const b = fakeSpawn();
    assert.strictEqual(owDelArnes.despertarPowerShell(opts(casa, b.spawn)), 'lanzado', JSON.stringify(contenido));
    assert.strictEqual(b.calls.length, 1);
  }
});

test('Windows_Despertar_SoloCuandoElFrenoEsperaUnClick', (t) => {
  const opts = () => ({ plataforma: 'win32', env: SESSION_ENV, spawn: fakeSpawn().spawn, casa: casaNueva(t) });
  assert.strictEqual(owDelArnes.despertarSiPideClick({ decision: 'ask', firmas: ['adhoc-lane'] }, opts()), 'lanzado');
  assert.strictEqual(owDelArnes.despertarSiPideClick({ decision: 'deny', firmas: ['adhoc-lane'] }, opts()), 'lanzado');
  assert.strictEqual(owDelArnes.despertarSiPideClick({ decision: 'deny', firmas: [] }, opts()), 'sin-click', 'una negativa sin firma no tiene cuadro');
  assert.strictEqual(owDelArnes.despertarSiPideClick({ decision: 'allow', firmas: ['adhoc-lane'] }, opts()), 'sin-click');
  assert.strictEqual(owDelArnes.despertarSiPideClick({ decision: 'none' }, opts()), 'sin-click');
  assert.strictEqual(owDelArnes.despertarSiPideClick(null, opts()), 'sin-click');
});

// El proceso aparte de verdad: con un programa que no termina, lo corta al tope y termina; no queda nada vivo
test('Windows_Despertar_AlVencerCortaASuHijoYTermina', (t) => {
  const { calls, spawn } = fakeSpawn();
  owDelArnes.despertarPowerShell({ plataforma: 'win32', env: SESSION_ENV, spawn, casa: casaNueva(t) });
  const code = calls[0].args[1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'despertar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pidFile = path.join(dir, 'pid');
  const hang = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`;
  const started = performance.now();
  const r = spawnSync(process.execPath, ['-e', code, JSON.stringify([process.execPath, ['-e', hang], 1500])], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const elapsed = performance.now() - started;
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(elapsed < 20000, `terminó al tope: ${Math.round(elapsed)} ms`);
  const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
  let alive = true;
  try { process.kill(childPid, 0); } catch (e) { alive = e.code !== 'ESRCH'; }
  assert.strictEqual(alive, false, 'el hijo quedó cortado');
});

test('Windows_FueraDeWindows_LaFormaDeWindowsNoFirma', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedirWin(casa, W_ADHOC, { aprobaciones: conMensaje() }).decision, 'allow');
  const v = ow.verificar({ plataforma: 'darwin', firma: 'adhoc-lane', argv: W_ADHOC_ARGV, pid: 400, arbol: arbolGuionWin(casa, W_ADHOC), casa, ahora: AHORA + 1000 });
  assert.ok(!v.ok);
});

// --- la lista de firmas: lo que el freno anota al negar con su cuadro (signature-list.js) ------------------------------

const sl = require('../lib/signature-list.js');
const { appendSignature } = require('../lib/signature-log.js');
const ARBOL_DE_FONDO = [...BASE,
  { pid: 50, ppid: 1, inicio: INICIO, ejecutable: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe', comando: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe daemon run --origin transient' },
  { pid: 60, ppid: 50, inicio: INICIO, ejecutable: 'claude bg-pty-host', comando: 'claude bg-pty-host --bg-pty-host /tmp/x.pty.sock 200 50 -- /u/claude' },
  { pid: 100, ppid: 60, inicio: INICIO, ejecutable: 'claude bg-spare', comando: 'claude bg-spare --bg-spare /tmp/x.claim.sock' },
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
const MANUAL_T = `node ${MARKER} mark-tested --acs 3`;
const SKIP_T = `node ${MARKER} sign-adversarial-skip --story s --reason porque`;
const AVISAN = /Cuando te avisen, repetí el mismo comando/;

/** Una casa con la llave encendida, ses-a viva y, según se pida, la coordinadora designada y viva. */
function casaDeLista(t, { llave = 'on', coord = 'viva', confirmada = true } = {}) {
  const casa = coord ? casaConDesignada(t, { confirmada }) : casaNueva(t);
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  if (llave) fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: llave } }));
  const sesion = (sid, pid = process.pid) => fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid, sessionId: sid, name: sid, status: 'idle', cwd: '/r' }));
  sesion('ses-a');
  if (coord === 'viva') sesion('ses-coord');
  if (coord === 'muerta') sesion('ses-coord', 999999);
  return casa;
}
const SIN_PERFIL = (casa) => { const a = path.join(casa, 'arnes-vacio'); fs.mkdirSync(a, { recursive: true }); return { arnes: a, env: {} }; };
const pedirConLista = (casa, cmd, o = {}) => ow.decidir({ plataforma: 'darwin', evento: evento(cmd, o.evento), escapes: o.escapes || [], arbol: o.arbol || ARBOL_DE_FONDO, pid: 201, casa, ahora: o.ahora || AHORA,
  delegacion: o.delegacion || SIN_DELEGACION, tramite: o.tramite || SIN_TRAMITE, clasificar: () => null, comprobar: o.comprobar || (() => null), aprobador: DEL_ARNES, aprobaciones: o.aprobaciones, lista: SIN_PERFIL(casa) });
const renglones = (casa) => { try { return JSON.parse(fs.readFileSync(sl.archivo(casa), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };

test('Freno_NiegaConCuadro_DejaUnRenglon (T1) — @story-8.153 @ac-1', (t) => {
  // sesión de fondo, sin coordinadora: renglón con sus campos y el título del catálogo; el texto, el de hoy
  let casa = casaDeLista(t, { coord: null });
  let r = pedirConLista(casa, MANUAL_T, { evento: { cwd: '/r/proyecto' } });
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, /AskUserQuestion/);
  assert.doesNotMatch(r.texto, AVISAN);
  const [f] = renglones(casa);
  assert.strictEqual(f.tipo, 'firma');
  assert.strictEqual(f.firma, 'manual-test');
  assert.strictEqual(f.sesion, 'ses-a');
  assert.strictEqual(f.destino, 'ses-a');
  assert.strictEqual(f.comando, MANUAL_T);
  assert.strictEqual(f.cwd, '/r/proyecto');
  assert.strictEqual(f.at, AHORA);
  assert.strictEqual(f.title, 'marcar un criterio como probado a mano');
  assert.ok(f.id);

  // pestaña sin permisos: también
  casa = casaDeLista(t, { coord: null });
  r = pedirConLista(casa, MANUAL_T, { arbol: arbolDelFreno(), evento: { permission_mode: 'bypassPermissions' } });
  assert.strictEqual(r.decision, 'deny');
  assert.strictEqual(renglones(casa).length, 1);

  // el mismo dos veces: uno solo. Con el anterior ya firmado y todavía en el archivo: uno nuevo
  casa = casaDeLista(t, { coord: null });
  pedirConLista(casa, MANUAL_T);
  pedirConLista(casa, MANUAL_T, { ahora: AHORA + 60000 });
  assert.strictEqual(renglones(casa).length, 1, 'el mismo pedido no suma otro');
  // el mismo con --for-session propio tampoco: no cuenta para la clave
  pedirConLista(casa, `${MANUAL_T} --for-session ses-a`, { ahora: AHORA + 90000 });
  assert.strictEqual(renglones(casa).length, 1, '--for-session no cuenta para la clave');
  const primero = renglones(casa)[0].id;
  appendSignature({ signature: 'manual-test', via: 'click', target: 'ses-a', home: casa, now: AHORA + 120000, huella: () => ({ huella: 'h' }) });
  pedirConLista(casa, MANUAL_T, { ahora: AHORA + 180000 });
  assert.strictEqual(renglones(casa).length, 1);
  assert.notStrictEqual(renglones(casa)[0].id, primero, 'uno cerrado no se traga el pedido nuevo');

  // de fondo con coordinadora viva y renglón, con otherSession `yes` y con otro: frase nueva, sin pedir el cuadro ni el mensaje
  for (const cmd of [MANUAL_T, SKIP_T]) {
    casa = casaDeLista(t);
    r = pedirConLista(casa, cmd);
    assert.strictEqual(r.decision, 'deny');
    assert.match(r.texto, AVISAN, cmd);
    assert.doesNotMatch(r.texto, /AskUserQuestion|pasale el texto|contesta «aprobado»/, cmd);
    assert.doesNotMatch(r.texto, /terminal/, 'sin la forma por terminal (T-453)');
    assert.strictEqual(renglones(casa).length, 1, cmd);
    // la repetición, con el renglón ya abierto: la misma frase y un solo renglón
    r = pedirConLista(casa, cmd, { ahora: AHORA + 60000 });
    assert.match(r.texto, AVISAN, `${cmd}, repetido`);
    assert.strictEqual(renglones(casa).length, 1, `${cmd}, repetido`);
  }

  // la propia coordinadora de fondo: el texto de hoy
  casa = casaDeLista(t);
  r = pedirConLista(casa, MANUAL_T, { evento: DE_LA_COORD });
  assert.match(r.texto, /AskUserQuestion/);
  assert.doesNotMatch(r.texto, AVISAN);

  // cerrada, sin confirmar, o sin dato de si vive: el texto de hoy, y el renglón igual
  const hoy = (c) => { const x = pedirConLista(c, MANUAL_T); assert.match(x.texto, /AskUserQuestion/); assert.doesNotMatch(x.texto, AVISAN); assert.strictEqual(renglones(c).length, 1); };
  hoy(casaDeLista(t, { coord: 'muerta' }));
  hoy(casaDeLista(t, { confirmada: false }));
  casa = casaDeLista(t);
  fs.rmSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  hoy(casa);
});

// T-1829: una sesión de fondo pidió la vuelta extra antes del aviso del tope; el chequeo del guion no contestó a tiempo
// (smart-reloop calcula el set antes de mirar el tope), el pedido quedó en la lista de la coordinadora, el dueño hizo
// click y la firma no sirvió, porque el guion la iba a negar. Lo que se comprueba antes del cuadro y no se pudo
// comprobar no se anota en una lista que nadie mira desde la sesión: la sesión recibe el motivo.
// 🔴 Falla con: el renglón anotado para un pedido de fondo cuyo chequeo no llegó a contestar.
test('ListaDeFondo_ChequeoAntesDelCuadroSinRespuesta_NoSeAnota (T-1829)', (t) => {
  for (const [firma, cmd] of GUIONES.filter((g) => ow.CHEQUEO_ANTES_DEL_CUADRO.has(g[0]))) {
    const casa = casaDeLista(t);
    const r = pedirConLista(casa, cmd, { comprobar: () => ({ sinRespuesta: 'el chequeo del guion no terminó en 12 s' }) });
    assert.strictEqual(r.decision, 'deny', `${cmd}: ${r.texto}`);
    assert.strictEqual(renglones(casa).length, 0, `${firma}: sin renglón en la lista (${r.texto})`);
    assert.doesNotMatch(r.texto, AVISAN, `${firma}: no manda a esperar el aviso de la coordinadora`);
    assert.match(r.texto, /no terminó en 12 s/, `${firma}: dice por qué`);
  }
});

// T-1832: la familia. De fondo, las demás firmas con chequeo del guion (salvo guardar) se comprueban antes de anotarse:
// lo que el guion negaría no deja renglón. Guardar sigue como hoy (T14).
// 🔴 Falla con: el renglón anotado de fondo para un pedido que el guion niega.
test('ListaDeFondo_PedidoQueElGuionNegaria_NoSeAnota (T-1832)', (t) => {
  for (const [firma, cmd] of GUIONES.filter((g) => ow.CON_PRECHEQUEO.has(g[0]) && g[0] !== 'save')) {
    const casa = casaDeLista(t);
    let visto = null;
    const r = pedirConLista(casa, cmd, { comprobar: (o) => { visto = o; return { niega: '🛑 falta un requisito del guion' }; } });
    assert.strictEqual(r.decision, 'deny', `${cmd}: ${r.texto}`);
    assert.strictEqual(renglones(casa).length, 0, `${firma}: sin renglón en la lista (${r.texto})`);
    assert.doesNotMatch(r.texto, AVISAN, `${firma}: no manda a esperar el aviso de la coordinadora`);
    // el cambio de control con huellas fuera de la punta se niega antes, sin consultar al guion (T-976)
    if (visto) {
      assert.strictEqual(visto.firma, firma, cmd);
      assert.match(r.texto, /falta un requisito del guion/, `${firma}: dice lo que contestó el guion`);
    }
  }
  // sin respuesta del chequeo, la que no se comprueba antes del cuadro se anota como hoy
  const casa = casaDeLista(t);
  const r = pedirConLista(casa, MANUAL_T, { comprobar: () => ({ sinRespuesta: 'el chequeo del guion no terminó en 12 s' }) });
  assert.match(r.texto, AVISAN, r.texto);
  assert.strictEqual(renglones(casa).length, 1);
});

test('ListaDeFondo_VueltaExtraSinRespuestaDelChequeo_NoSeAnota (T-1829)', (t) => {
  const casa = casaDeLista(t);
  const r = pedirConLista(casa, EXTRA[1], { comprobar: () => ({ sinRespuesta: 'el chequeo del guion no terminó en 12 s' }) });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.strictEqual(renglones(casa).length, 0, r.texto);
  assert.doesNotMatch(r.texto, AVISAN);
  assert.match(r.texto, /no terminó en 12 s/, 'dice por qué no se anotó');
  assert.match(r.texto, /mismo comando/, 'dice cómo seguir');
  // de fondo sin coordinadora: tampoco, y el texto no nombra una coordinadora que no hay
  const sola = casaDeLista(t, { coord: null });
  const rs = pedirConLista(sola, EXTRA[1], { comprobar: () => ({ sinRespuesta: 'el chequeo del guion no terminó en 12 s' }) });
  assert.strictEqual(rs.decision, 'deny', rs.texto);
  assert.strictEqual(renglones(sola).length, 0, rs.texto);
  assert.match(rs.texto, /No anoté el pedido en la lista ni te doy el cuadro/);
  assert.doesNotMatch(rs.texto, /coordinadora/);
  // una pestaña que pregunta, de una sesión que abrió la coordinadora (su firma va a ella): tampoco
  const abierta = casaDeLista(t);
  fs.writeFileSync(path.join(abierta, '.claude', 'sessions', 'ses-a.json'), JSON.stringify({ pid: process.pid, sessionId: 'ses-a', name: 'ses-a', status: 'idle', cwd: '/r', kind: 'bg', startedAt: 1796000003000 }));
  fs.mkdirSync(path.dirname(require('../tools/coordination.js').launchedFile(abierta)), { recursive: true });
  fs.writeFileSync(require('../tools/coordination.js').launchedFile(abierta), JSON.stringify([{ name: 'ses-a', cwd: '/r', at: 1796000000000, por: 'ses-coord' }]));
  const ra = pedirConLista(abierta, EXTRA[1], { arbol: [...arbolDelFreno(), COORD_VIVA], evento: { permission_mode: 'default' }, comprobar: () => ({ sinRespuesta: 'el chequeo del guion no terminó en 12 s' }) });
  assert.strictEqual(ra.decision, 'deny', ra.texto);
  assert.match(ra.texto, /no terminó en 12 s/);
  assert.strictEqual(renglones(abierta).length, 0, ra.texto);
  // la pestaña sin permisos, con la persona delante y sin coordinadora: el renglón de siempre
  const delante = casaDeLista(t, { coord: null });
  const rd = pedirConLista(delante, EXTRA[1], { arbol: arbolDelFreno(), evento: { permission_mode: 'bypassPermissions' }, comprobar: () => ({ sinRespuesta: 'el chequeo del guion no terminó en 12 s' }) });
  assert.strictEqual(rd.decision, 'deny', rd.texto);
  assert.strictEqual(renglones(delante).length, 1, rd.texto);
  // con el chequeo en regla, el renglón de siempre
  const bien = casaDeLista(t);
  const ok = pedirConLista(bien, EXTRA[1], { comprobar: () => ({ ok: true }) });
  assert.strictEqual(ok.decision, 'deny');
  assert.match(ok.texto, AVISAN);
  assert.strictEqual(renglones(bien).length, 1);
});

test('Freno_LoQueNoEntra (T2) — @story-8.153 @ac-2', (t) => {
  const nada = (casa, r) => { assert.strictEqual(renglones(casa).length, 0, r.texto); assert.doesNotMatch(r.texto, AVISAN); };
  // el destino distinto de la sesión del evento: lo corre otra sesión, ya frente a la persona
  let casa = casaDeLista(t);
  nada(casa, pedirConLista(casa, `${MANUAL_T} --for-session ses-b`));
  // lo delegado y lo «hecho y avisado» pasan sin la persona
  casa = casaDeLista(t);
  const delegada = pedirConLista(casa, MANUAL_T, { delegacion: () => ({ ok: true, maquina: 'm' }) });
  assert.strictEqual(delegada.decision, 'allow');
  nada(casa, delegada);
  casa = casaDeLista(t);
  const avisada = pedirConLista(casa, `node ${MARKER} approve-save`, { arbol: arbolDelFreno(), evento: { permission_mode: 'bypassPermissions' } });
  assert.strictEqual(avisada.via, 'avisado');
  nada(casa, avisada);
  // una pestaña del dueño que pregunta, con la coordinadora viva: abre su ventana y no va a la lista (T-807)
  casa = casaDeLista(t);
  const ventana = pedirConLista(casa, MANUAL_T, { arbol: arbolDelFreno() });
  assert.strictEqual(ventana.decision, 'ask', ventana.texto);
  assert.doesNotMatch(String(ventana.texto || ''), /ya quedó anotado/);
  assert.strictEqual(renglones(casa).length, 0);
  // sin la forma exacta, `designation-confirm`, un escape, lo irreversible y Codex
  casa = casaDeLista(t);
  nada(casa, pedirConLista(casa, `cd /r && ${MANUAL_T}`));
  casa = casaDeLista(t);
  nada(casa, pedirConLista(casa, `node ${shellPath(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'))} confirm-designation`));
  casa = casaDeLista(t);
  nada(casa, pedirConLista(casa, 'DOD_BYPASS=1 git commit -m x', { escapes: ['escape:DOD_BYPASS'] }));
  casa = casaDeLista(t);
  nada(casa, pedirConLista(casa, 'TYCON_NEW_NAMES=0 git commit -m x', { escapes: ['escape:TYCON_NEW_NAMES'] }));
  casa = casaDeLista(t);
  nada(casa, pedirConLista(casa, MANUAL_T, { evento: { turn_id: 't1' } }));
  // una sesión que pasa --for-session con su propio id sí lo deja
  casa = casaDeLista(t);
  const propio = pedirConLista(casa, `${MANUAL_T} --for-session ses-a`);
  assert.match(propio.texto, AVISAN);
  assert.strictEqual(renglones(casa).length, 1);
});

// una sesión de fondo retomada (`claude --resume` debajo de `claude.exe --bg-pty-host`), como la leyó `ps` en la Mac
const EXE = '/u/claude.exe';
const pr = (pid, ppid, comando, ejecutable) => ({ pid, ppid, inicio: INICIO, comando, ...(ejecutable ? { ejecutable } : {}) });
const RETOMADA = [...BASE, pr(50, 1, `${EXE} daemon run`, EXE), pr(60, 50, `${EXE} --bg-pty-host /tmp/a.sock 120 30 -- ${EXE} --resume /h/a`, EXE),
  pr(100, 60, `${EXE} --resume /h/a.jsonl -n Enzo`, EXE)];
const FRENO = (pid, padre = 100) => [pr(pid, padre, '/bin/bash /h/scripts/hooks/safety-guard-pre.sh'), pr(pid + 1, pid, 'node /h/scripts/lib/owner-window.js gate')];

test('Freno_SesionDeFondoRetomada_LaVueltaExtraVaALaListaYValeConElClick', (t) => {
  const extra = `node ${PIPELINE} smart-reloop --iter 3 --extra-round`;
  const pide = (casa, arbol, pid = 201, o = {}) => ow.decidir({ plataforma: 'darwin', evento: evento(extra), arbol, pid, casa, ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones: o.aprobaciones || aprobacionesDePrueba(), lista: SIN_PERFIL(casa) });
  // sin click: no va a la terminal por «otra herramienta»; queda en la lista del dueño
  let casa = casaDeLista(t);
  const sin = pide(casa, [...RETOMADA, ...FRENO(200)]);
  assert.strictEqual(sin.decision, 'deny');
  assert.match(sin.texto, /corre de fondo/);
  assert.match(sin.texto, AVISAN);
  assert.strictEqual(renglones(casa)[0].firma, 'extra-round');
  // con el click de la persona, pasa
  casa = casaDeLista(t);
  anotarAprobacion(casa, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_9' });
  const con = pide(casa, [...RETOMADA, ...FRENO(200)]);
  assert.deepStrictEqual([con.decision, con.via], ['allow', 'click'], con.texto);
  // sigue siendo «otra herramienta»: un claude abierto por su consola, una terminal virtual falsa colgando de esa
  // consola, y una herramienta común con `claude --bg-pty-host` en un argumento
  const consola = pr(300, 100, envolver(casa, 'claude'));
  for (const arbol of [[...RETOMADA, consola, pr(310, 300, `${EXE} --permission-mode default`, EXE), ...FRENO(320, 310)],
    [...RETOMADA, consola, pr(305, 300, `${EXE} --bg-pty-host /tmp/f.sock -- ${EXE}`, EXE), pr(310, 305, EXE, EXE), ...FRENO(320, 310)],
    [...BASE, pr(60, 1, '/A/claude --resume /h/p --add-dir /tmp/claude --bg-pty-host /tmp/x'), pr(100, 60, `${EXE} --resume /h/a`, EXE), ...FRENO(200)]]) {
    const pid = arbol[arbol.length - 1].pid;
    assert.match(pide(casa, arbol, pid).texto, /la lanzó otra herramienta/, JSON.stringify(arbol.slice(-3)));
  }
  // la ruta de Windows entre comillas, con espacios
  const W = 'C:\\Program Files\\Claude\\claude.exe';
  assert.ok(ow.esAnfitrionDeFondoDe(pr(1, 2, `"${W}" --resume a`, W), pr(3, 4, `"${W}" daemon run`, W), pr(2, 3, `"${W}" --bg-pty-host C:\\t.sock`, W)));
  // el gancho que anota el click también la reconoce: el click no se pierde
  const g = oaReal.lanzadoPorLaHerramienta({ arbol: [...RETOMADA, ...FRENO(400)], pid: 401, casa, plataforma: 'darwin' });
  assert.deepStrictEqual([g.ok, g.herramienta && g.herramienta.pid], [true, 100], g.motivo);
});

// la vuelta extra pide sus requisitos (el aviso del tope, la nota de repensar) antes de anotar el renglón: si la sesión
// los agrega después del click, el cuadro cambia y la firma vence
const PIDE_EXTRA = (casa, comprobar, o = {}) => ow.decidir({ plataforma: 'darwin', evento: evento(`node ${PIPELINE} smart-reloop --iter 5 --extra-round`), arbol: [...RETOMADA, ...FRENO(200)], pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar, aprobador: DEL_ARNES, aprobaciones: o.aprobaciones || aprobacionesDePrueba(), lista: SIN_PERFIL(casa) });

test('T12 OwnerWindow_ExtraRoundMissingRequirement_NoRow @story-8.272 @ac-14', (t) => {
  const casa = casaDeLista(t);
  let visto = null;
  const r = PIDE_EXTRA(casa, (o) => { visto = o; return { niega: 'falta la nota de repensar de la vuelta 5' }; });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /ni te doy el cuadro.*falta la nota de repensar/);
  assert.strictEqual(visto && visto.firma, 'extra-round', 'el chequeo corre antes del cuadro');
  assert.strictEqual(renglones(casa).length, 0, 'sin renglón: el click se gastaría en un cuadro que va a cambiar');
});

test('T13 OwnerWindow_ExtraRoundReady_SameFingerprintAfterClick @story-8.272 @ac-15', (t) => {
  const casa = casaDeLista(t);
  const listo = () => ({ ok: true });
  const sin = PIDE_EXTRA(casa, listo);
  assert.strictEqual(sin.decision, 'deny');
  assert.match(sin.texto, AVISAN);
  assert.strictEqual(renglones(casa).length, 1);
  assert.strictEqual(renglones(casa)[0].firma, 'extra-round');
  // nada cambió entre las dos pasadas: el click de la persona vale para la repetición
  anotarAprobacion(casa, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_13' });
  const con = PIDE_EXTRA(casa, listo);
  assert.deepStrictEqual([con.decision, con.via], ['allow', 'click'], con.texto);
});

test('T14 OwnerWindow_ExtraRoundPrecheckTimeout_RowAsToday + OwnerWindow_OtherSignatures_NoPrecheckAsToday @story-8.272 @ac-16 @ac-27', (t) => {
  // el chequeo no dio nada que leer: el renglón se anota como hoy, y el guion vuelve a comprobar al firmar. El que no
  // terminó en su plazo ya no deja renglón de fondo (T-1829, ListaDeFondo_ChequeoAntesDelCuadroSinRespuesta_NoSeAnota)
  let casa = casaDeLista(t);
  const r = PIDE_EXTRA(casa, () => null);
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, AVISAN);
  assert.strictEqual(renglones(casa)[0].firma, 'extra-round');
  // la lista sólo suma la vuelta extra
  assert.ok(ow.CHEQUEO_ANTES_DEL_CUADRO.has('extra-round'));
  for (const otra of ['save', 'plan-approval', 'critical-waiver', 'control-change']) assert.ok(!ow.CHEQUEO_ANTES_DEL_CUADRO.has(otra), otra);
  // y una firma que no está en la lista no consulta al guion antes del cuadro, aunque el guion la negaría
  casa = casaDeLista(t);
  let consultado = false;
  const otra = ow.decidir({ plataforma: 'darwin', evento: evento(`node ${MARKER} approve-save`), arbol: [...RETOMADA, ...FRENO(200)], pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => { consultado = true; return { niega: 'x' }; }, aprobador: DEL_ARNES, aprobaciones: aprobacionesDePrueba(), lista: SIN_PERFIL(casa) });
  assert.strictEqual(otra.decision, 'deny');
  assert.strictEqual(consultado, false, otra.texto);
});

// el camino corto también se comprueba antes del cuadro: un pedido que el guion niega (sin «datos», un motivo en dos
// renglones, una lista inválida, un cupo menor que lo tocado) no le gasta un click al dueño
const PIDE_ADHOC = (casa, comprobar, o = {}) => ow.decidir({ plataforma: 'darwin', evento: evento(ADHOC), arbol: [...RETOMADA, ...FRENO(200)], pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar, aprobador: DEL_ARNES, aprobaciones: o.aprobaciones || aprobacionesDePrueba(), lista: SIN_PERFIL(casa) });

test('T1 OwnerWindow_AdhocSetWouldBeDenied_NoBoxNoRow @story-8.276 @ac-1 @ac-18', (t) => {
  const casa = casaDeLista(t);
  let visto = null;
  const r = PIDE_ADHOC(casa, (o) => { visto = o; return { niega: 'marker.js adhoc set: falta "datos"' }; });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /ni te doy el cuadro.*falta "datos"/);
  assert.strictEqual(visto && visto.firma, 'adhoc-lane', 'el chequeo corre antes del cuadro');
  assert.strictEqual(renglones(casa).length, 0, 'sin renglón en la lista del dueño');
  // la lista suma el camino corto; las firmas de hoy que no son de camino corto siguen afuera
  assert.ok(ow.CHEQUEO_ANTES_DEL_CUADRO.has('adhoc-lane'));
  for (const otra of ['save', 'plan-approval', 'critical-waiver', 'control-change', 'lost-run']) assert.ok(!ow.CHEQUEO_ANTES_DEL_CUADRO.has(otra), otra);
  // la exención de la prueba en vivo se suma (T-1256): con criterios sin correr, el guion la niega después del click
  assert.ok(ow.CHEQUEO_ANTES_DEL_CUADRO.has('runtime-waiver'));
});

// 🔴 Falla con: el salteo del pase pedido de fondo con una historia sin muestra, que deja el cuadro en la lista del dueño;
// el dueño hace click y el guion lo niega después (T-1526).
test('OwnerWindow_SalteoDelPaseQueElGuionNiega_SinCuadroNiRenglon (T-1526)', (t) => {
  let casa = casaDeLista(t);
  let visto = null;
  const r = pedirConLista(casa, SKIP_T, { comprobar: (o) => { visto = o; return { niega: 'no hay una muestra del pedido para la story s' }; } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /ni te doy el cuadro.*no hay una muestra del pedido para la story s/);
  assert.strictEqual(visto && visto.firma, 'adversarial-skip', 'el chequeo corre antes del cuadro');
  assert.strictEqual(renglones(casa).length, 0, 'sin renglón en la lista del dueño');
  // con la muestra anotada el guion lo acepta: el cuadro y el renglón, como siempre
  casa = casaDeLista(t);
  const pasa = pedirConLista(casa, SKIP_T, { comprobar: () => ({ ok: true }) });
  assert.strictEqual(pasa.decision, 'deny');
  assert.match(pasa.texto, AVISAN);
  assert.strictEqual(renglones(casa)[0].firma, 'adversarial-skip');
});

test('T2 OwnerWindow_AdhocSetAccepted_SameFingerprint + OwnerWindow_AdhocPrecheckTimeout_BoxAsToday @story-8.276 @ac-2 @ac-3', (t) => {
  // el guion lo acepta: el renglón como hoy, y el click vale para la repetición (el cuadro no cambió)
  let casa = casaDeLista(t);
  const listo = () => ({ ok: true });
  const sin = PIDE_ADHOC(casa, listo);
  assert.strictEqual(sin.decision, 'deny');
  assert.match(sin.texto, AVISAN);
  assert.strictEqual(renglones(casa).length, 1);
  assert.strictEqual(renglones(casa)[0].firma, 'adhoc-lane');
  anotarAprobacion(casa, 'ses-a', { tipo: 'click', tool_use_id: 'toolu_276' });
  const con = PIDE_ADHOC(casa, listo);
  assert.deepStrictEqual([con.decision, con.via], ['allow', 'click'], con.texto);
  // el guion no contestó a tiempo: el cuadro y el renglón como hoy, y el guion vuelve a comprobar al firmar
  casa = casaDeLista(t);
  const r = PIDE_ADHOC(casa, () => null);
  assert.strictEqual(r.decision, 'deny');
  assert.match(r.texto, AVISAN);
  assert.strictEqual(renglones(casa)[0].firma, 'adhoc-lane');
});

test('Freno_RegistroRoto_DecideIgual (T3) — @story-8.153 @ac-3', (t) => {
  const conLlaveApagada = pedirConLista(casaDeLista(t, { llave: 'off' }), MANUAL_T);
  // archivo roto: misma decisión y el texto de hoy, y el archivo no se pisa
  let casa = casaDeLista(t);
  fs.mkdirSync(path.dirname(sl.archivo(casa)), { recursive: true });
  fs.writeFileSync(sl.archivo(casa), '{ esto no es una lista');
  let r = pedirConLista(casa, MANUAL_T);
  assert.strictEqual(r.decision, conLlaveApagada.decision);
  assert.strictEqual(r.texto, conLlaveApagada.texto);
  assert.strictEqual(fs.readFileSync(sl.archivo(casa), 'utf8'), '{ esto no es una lista');
  // sin permiso de escritura: misma decisión y el texto de hoy
  if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
    casa = casaDeLista(t);
    const dir = path.dirname(sl.archivo(casa));
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o500);
    try { r = pedirConLista(casa, MANUAL_T); } finally { fs.chmodSync(dir, 0o700); }
    assert.strictEqual(r.decision, conLlaveApagada.decision);
    assert.strictEqual(r.texto, conLlaveApagada.texto);
  }
  // con la llave apagada el freno no anota ni cambia su texto
  casa = casaDeLista(t, { llave: 'off' });
  r = pedirConLista(casa, MANUAL_T);
  assert.strictEqual(fs.existsSync(sl.archivo(casa)), false);
  assert.match(r.texto, /AskUserQuestion/);
  casa = casaDeLista(t, { llave: null });
  pedirConLista(casa, MANUAL_T);
  assert.strictEqual(fs.existsSync(sl.archivo(casa)), false);
});

// --- de a una: la pregunta, el click en la coordinadora y la repetición ---------------------------------------------

/** El click de la coordinadora en su pestaña: su registro y su transcripción, como los dejan el gancho y Claude Code. */
function clickEnLaCoordinadora(casa, pregunta, { ts = AHORA - 60000, fuente = 'user_temporary' } = {}) {
  const dir = path.join(casa, '.claude', 'projects', '-r-coord');
  fs.mkdirSync(dir, { recursive: true });
  const cuando = new Date(ts).toISOString();
  const id = `toolu_${ts}`;
  const filas = [
    { type: 'assistant', timestamp: cuando, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question: pregunta }] } }] } },
    { type: 'user', timestamp: cuando, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, permissionDecision: { decision: 'accept', source: fuente },
      toolUseResult: { questions: [{ question: pregunta, options: [{ label: 'Sí, aprobar' }, { label: 'No' }] }], answers: { [pregunta]: 'Sí, aprobar' } } }];
  fs.writeFileSync(path.join(dir, 'ses-coord.jsonl'), `${filas.map((x) => JSON.stringify(x)).join('\n')}\n`);
  // el proceso de la coordinadora es éste: vivo y con su archivo de sesión
  fs.rmSync(path.join(casa, '.claude', 'sessions', 'ses-coord.json'), { force: true });
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'ses-coord', name: 'Coordinadora', status: 'idle', cwd: '/r/coord' }));
  oaReal.anotar(casa, { tipo: 'click', sesion: 'ses-coord', ts: cuando, tool_use_id: id, pregunta, respuesta: 'Sí, aprobar', herramienta: { pid: process.pid, inicio: 'COORD' } });
}
const COORD_VIVA = { pid: process.pid, ppid: 1, inicio: 'COORD', comando: herramienta().comando };
const CON_COORD = [...ARBOL_DE_FONDO, COORD_VIVA];
// la confirmación contra la transcripción, sin mirar los ganchos de la máquina donde corre la prueba
const VALIDA = (casa) => (a, ctx) => oaReal.clickEnLaTranscripcion(oaReal.transcripcionDe(casa, a.sesion), a, { pregunta: ctx.cuadro.pregunta, opciones: ctx.cuadro.opciones });
const aprobacionesDeLaLista = (casa) => ({ ...oaReal, buscar: (o) => oaReal.buscar({ ...o, validar: VALIDA(casa) }) });
const pasada = (casa, sesion, o = {}) => sl.siguiente({ casa, ...SIN_PERFIL(casa), sesion, ahora: o.ahora || AHORA, arbol: o.arbol || CON_COORD, validar: VALIDA(casa), after: o.after || null });

test('OwnerNext_DaElCuadro_LaSesionRepite (T11) — @story-8.153 @ac-11', (t) => {
  // la pregunta de owner-next es la de `decidir` en la sesión destino, letra por letra, con la coordinadora en otra carpeta
  const carpeta = path.dirname(HISTORIA.story);
  for (const [cmd, firma] of [[MANUAL_T, 'manual-test'], [`node ${MARKER} runtime-waiver ${shellPath(HISTORIA.story)} --acs 1`, 'runtime-waiver'], [SIGN_FILE('dod_runtime_exempt', 'specs/x.md'), 'escape:dod_runtime_exempt']]) {
    const casa = casaDeLista(t);
    const neg = pedirConLista(casa, cmd, { evento: { cwd: carpeta } });
    assert.strictEqual(neg.decision, 'deny', neg.texto);
    assert.deepStrictEqual(neg.firmas, [firma]);
    assert.strictEqual(renglones(casa).length, 1, cmd);
    const r = pasada(casa, 'ses-coord');
    assert.strictEqual(r.tipo, 'firma', JSON.stringify(r));
    assert.strictEqual(r.pregunta, neg.cuadro.pregunta, cmd);
    assert.deepStrictEqual(r.opciones, neg.cuadro.opciones);
    assert.strictEqual(r.rotulo, 'Firma 1/1');
    assert.ok(r.rotulo.length <= 12);
    assert.strictEqual(r.comando, undefined, 'sin comando para correr ahí');
    assert.match(r.aviso, /es un dato/);
  }

  for (const fuente of ['user_temporary', 'bypassPermissions']) {
    const casa = casaDeLista(t);
    const neg = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD });
    assert.strictEqual(neg.decision, 'deny');
    const r = pasada(casa, 'ses-coord');
    clickEnLaCoordinadora(casa, r.pregunta, { fuente });
    // con el click sin usar: lo saltea y dice que falta repetir
    const salteo = pasada(casa, 'ses-coord');
    assert.strictEqual(salteo.tipo, 'nada', JSON.stringify(salteo));
    assert.deepStrictEqual(salteo.faltaRepetir.map((x) => x.id), [r.id]);
    assert.match(salteo.faltaRepetir[0].aviso, /mark-tested/);
    // el click no vence: horas después sigue esperando que la sesión repita
    assert.strictEqual(pasada(casa, 'ses-coord', { ahora: AHORA + 3 * 3600000 }).tipo, 'nada');
    // la repetición firma con `via: click`, en la coordinadora
    const fin = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD, aprobaciones: aprobacionesDeLaLista(casa) });
    assert.strictEqual(fin.decision, 'allow', fin.texto);
    assert.strictEqual(fin.via, 'click');
    const reg = registroVigente(casa);
    assert.strictEqual(reg.via, 'click');
    assert.strictEqual(reg.aprobada_en, 'ses-coord');
  }

  // con el proceso de la coordinadora muerto, la repetición no firma y owner-next lo vuelve a dar
  let casa = casaDeLista(t);
  pedirConLista(casa, MANUAL_T, { arbol: CON_COORD });
  const r = pasada(casa, 'ses-coord');
  clickEnLaCoordinadora(casa, r.pregunta);
  assert.strictEqual(pedirConLista(casa, MANUAL_T, { arbol: ARBOL_DE_FONDO, aprobaciones: aprobacionesDeLaLista(casa) }).decision, 'deny');
  assert.strictEqual(pasada(casa, 'ses-coord', { arbol: ARBOL_DE_FONDO }).tipo, 'firma');

  // en otra sesión da sólo aquellos de los que es destino, y repite ella
  casa = casaDeLista(t, { coord: null });
  pedirConLista(casa, MANUAL_T);
  assert.strictEqual(pasada(casa, 'ses-b').tipo, 'nada');
  const propia = pasada(casa, 'ses-a');
  assert.strictEqual(propia.tipo, 'firma');
  assert.strictEqual(propia.destino, 'ses-a');
});

// --- un cambio de control se completa en la pestaña donde la persona hizo el click (T-2482) ---------------------------

const CONTROL_T = ({ root = '/r', blob = 'b1' } = {}) => `bash ${CONTROLES} approve${root ? ` --root ${root}` : ''} --out .github/control-changes/ --entries '[{"path":"scripts/a.js","blob":"${blob}"}]'`;
// el freno en la pestaña de la coordinadora: su herramienta es la misma que anotó el click
const DESDE_COORD = [...ARBOL_DE_FONDO.filter((p) => p.pid < 200), COORD_VIVA,
  { pid: 200, ppid: process.pid, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
const enLaCoordinadora = (casa, cmd, o = {}) => pedirConLista(casa, cmd, { arbol: DESDE_COORD, aprobaciones: aprobacionesDeLaLista(casa), ...o, evento: { session_id: 'ses-coord', cwd: '/r/coord', permission_mode: 'auto', ...o.evento } });
const repiteLaSesion = (casa, cmd = CONTROL_T(), o = {}) => pedirConLista(casa, cmd, { arbol: CON_COORD, aprobaciones: aprobacionesDeLaLista(casa), ...o });
const clicksUsados = (casa) => { try { return fs.readdirSync(path.join(oaReal.carpeta(casa), 'usadas')).length; } catch { return 0; } };
/** El pedido de ses-a en la lista y el cuadro que pasa la coordinadora, con el click ya dado si se pide. */
function controlEnLaLista(t, { click = true } = {}) {
  const casa = casaDeLista(t);
  const neg = repiteLaSesion(casa);
  const r = pasada(casa, 'ses-coord');
  if (click) clickEnLaCoordinadora(casa, r.pregunta);
  return { casa, neg, r };
}

test('ControlChange_LoCompletaLaCoordinadora_YLaSesionSoloGuarda (T-2482)', (t) => {
  const { casa, neg, r } = controlEnLaLista(t, { click: false });
  // a la sesión: que no repita. El cuadro es el mismo, lo arme el freno o la lista
  assert.strictEqual(neg.decision, 'deny', neg.texto);
  assert.match(neg.texto, /No repitas el comando: la firma la completa la coordinadora/);
  assert.doesNotMatch(neg.texto, AVISAN);
  assert.strictEqual(r.tipo, 'firma', JSON.stringify(r));
  assert.strictEqual(r.pregunta, neg.cuadro.pregunta);
  // a la coordinadora: el comando entero para su pestaña; a la sesión, sólo guardar
  assert.match(r.complete, /approve.*'--root' '\/r'.*--for-session 'ses-a'$/);
  assert.match(r.aviso, /Guardá en un commit la constancia nueva \(en \.github\/control-changes\/\) de \/r/);
  assert.doesNotMatch(r.aviso, /approve/);
  // sin click, tampoco ella
  assert.strictEqual(enLaCoordinadora(casa, r.complete).decision, 'deny');
  clickEnLaCoordinadora(casa, r.pregunta);
  const falta = pasada(casa, 'ses-coord');
  assert.strictEqual(falta.tipo, 'nada', JSON.stringify(falta));
  assert.deepStrictEqual(falta.faltaRepetir.map((x) => [x.id, x.complete]), [[r.id, r.complete]]);
  const fin = enLaCoordinadora(casa, r.complete);
  assert.deepStrictEqual([fin.decision, fin.via], ['allow', 'click'], fin.texto);
  const reg = registroVigente(casa);
  assert.deepStrictEqual([reg.firma, reg.destino, reg.sesion, reg.aprobada_en], ['control-change', 'ses-a', 'ses-coord', 'ses-coord']);
  // un click, una firma: el guion consumió el pedido, y la segunda vez el mismo click no vale
  fs.rmSync(path.join(ow.carpeta(casa), 'control-change--ses-a--ses-coord.json'));
  assert.strictEqual(enLaCoordinadora(casa, r.complete).decision, 'deny');
});

test('ControlChange_ElClickDeLaCoordinadora_NoFirmaEnOtraPestana (T-2482)', (t) => {
  const { casa, r } = controlEnLaLista(t);
  // la sesión que la pidió y una tercera, con el click sin usar en la coordinadora
  const suya = repiteLaSesion(casa);
  assert.strictEqual(suya.decision, 'deny', 'la sesión completó con el click de otra pestaña');
  assert.match(suya.texto, /No repitas el comando/);
  // el motivo habla de su pestaña: el click existe, y está en la otra
  assert.match(suya.texto, /no hay un click del dueño sin usar en el cuadro de esta pestaña\./);
  const tercera = pedirConLista(casa, r.complete, { arbol: CON_COORD, aprobaciones: aprobacionesDeLaLista(casa), evento: { session_id: 'ses-b' } });
  assert.strictEqual(tercera.decision, 'deny', 'una tercera sesión completó con ese click');
  assert.strictEqual(clicksUsados(casa), 0, 'las negativas no gastan el click');
  // al revés: el click dado en la pestaña de la sesión no le sirve a la coordinadora, y a la sesión sí
  const casa2 = casaDeLista(t);
  const q = repiteLaSesion(casa2).cuadro;
  oaReal.anotar(casa2, { tipo: 'click', sesion: 'ses-a', ts: new Date(AHORA - 60000).toISOString(), tool_use_id: 'toolu_a', pregunta: q.pregunta, respuesta: 'Sí, aprobar', herramienta: { pid: 100, inicio: INICIO } });
  const aprobaciones = { ...oaReal, buscar: (o) => oaReal.buscar({ ...o, validar: () => ({ ok: true }) }) };
  const enLista = pasada(casa2, 'ses-coord');
  assert.strictEqual(enLaCoordinadora(casa2, enLista.complete, { aprobaciones }).decision, 'deny');
  assert.strictEqual(repiteLaSesion(casa2, CONTROL_T(), { aprobaciones }).decision, 'allow');
  // y el «No» que anota la coordinadora también anula el «Sí» dado en la pestaña de la sesión
  ow.vencerPedidos(casa2, 'ses-a', AHORA);
  assert.ok(sl.rechazar({ casa: casa2, id: enLista.id, sesion: 'ses-coord', ahora: AHORA }).ok);
  assert.strictEqual(repiteLaSesion(casa2, CONTROL_T(), { aprobaciones, ahora: AHORA + 1000 }).decision, 'deny');
  // también si después ya no hay coordinadora
  const sinCoordinadora = { ...aprobaciones, coordinadoraConfirmada: () => null };
  assert.strictEqual(repiteLaSesion(casa2, CONTROL_T(), { aprobaciones: sinCoordinadora, ahora: AHORA + 1000 }).decision, 'deny');
});

test('ControlChange_ClaudeCodeLoNiegaEnLaCoordinadora_ElClickSigueSoloAhi (T-2482)', (t) => {
  const { casa, r } = controlEnLaLista(t);
  // el freno ya gastó el click; Claude Code niega el comando y el guion no corre. El comando siguiente lo devuelve
  assert.strictEqual(enLaCoordinadora(casa, r.complete).decision, 'allow');
  ow.vencerPedidos(casa, 'ses-coord', AHORA + 1000);
  assert.strictEqual(clicksUsados(casa), 0, 'el click no volvió');
  assert.strictEqual(repiteLaSesion(casa).decision, 'deny', 'la sesión completó lo que se negó en la coordinadora');
  // sigue en la lista, y la pasada da el mismo comando para esa pestaña
  assert.deepStrictEqual(pasada(casa, 'ses-coord').faltaRepetir.map((x) => x.complete), [r.complete]);
  assert.strictEqual(enLaCoordinadora(casa, r.complete).decision, 'allow', 'con la persona ahí, el mismo click sirve');
});

test('ControlChange_UnNoDespuesDelSi_LoAnula (T-2482)', (t) => {
  for (const devuelto of [false, true]) {
    const { casa, r } = controlEnLaLista(t);
    if (devuelto) {
      assert.strictEqual(enLaCoordinadora(casa, r.complete).decision, 'allow');
      assert.strictEqual(ow.vencerPedidos(casa, 'ses-coord', AHORA), 1);
      assert.strictEqual(clicksUsados(casa), 0);
    }
    const no = sl.rechazar({ casa, id: r.id, sesion: 'ses-coord', ahora: AHORA });
    assert.ok(no.ok, no.mensaje);
    assert.match(no.mensaje, /quedó anulado/);
    const despues = enLaCoordinadora(casa, r.complete, { ahora: AHORA + 1000 });
    assert.strictEqual(despues.decision, 'deny', 'el «Sí» de antes del «No» firmó');
    assert.match(despues.texto, /no hay un click del dueño sin usar en el cuadro de esta pestaña, posterior a su último «No» a un cambio de control de la sesión/);
    // un click nuevo, sí
    clickEnLaCoordinadora(casa, r.pregunta, { ts: AHORA + 60000 });
    assert.strictEqual(enLaCoordinadora(casa, r.complete, { ahora: AHORA + 120000 }).decision, 'allow');
  }
  // un «No» con la hora ilegible no se pasa por alto: no se sabe qué «Sí» anuló, y no se firma
  const rota = controlEnLaLista(t);
  oaReal.anotar(rota.casa, { tipo: 'no', sesion: 'ses-a', by: 'ses-coord', firma: 'control-change', ts: 'ayer' });
  const ilegible = enLaCoordinadora(rota.casa, rota.r.complete);
  assert.strictEqual(ilegible.decision, 'deny');
  assert.match(ilegible.texto, /no pude leer la hora de un «No» del dueño/);
  // sin poder anotar el «No», el renglón no sale: no se dice que se anuló algo que sigue valiendo
  const { casa, r } = controlEnLaLista(t, { click: false });
  fs.mkdirSync(path.join(oaReal.carpeta(casa), 'ses-a.jsonl'), { recursive: true });
  assert.strictEqual(sl.rechazar({ casa, id: r.id, sesion: 'ses-coord', ahora: AHORA }).ok, false);
  assert.deepStrictEqual(renglones(casa).map((x) => x.id), [r.id]);
  // las demás firmas, como siempre: su «No» no anota nada en el registro de las aprobaciones
  const otra = casaDeLista(t);
  pedirConLista(otra, MANUAL_T, { arbol: CON_COORD });
  assert.doesNotMatch(sl.rechazar({ casa: otra, id: renglones(otra)[0].id, sesion: 'ses-coord', ahora: AHORA }).mensaje, /anulado/);
  assert.deepStrictEqual(oaReal.leerSesion(otra, 'ses-a'), []);
});

test('ControlChange_EnUnaCoordinadoraQuePidePermisos_UnSoloClick (T-2482)', (t) => {
  const pide = { evento: { permission_mode: 'default' } };
  const { casa, r } = controlEnLaLista(t, { click: false });
  // sin click en el cuadro, la ventana de siempre
  assert.strictEqual(enLaCoordinadora(casa, r.complete, pide).decision, 'ask');
  clickEnLaCoordinadora(casa, r.pregunta);
  const fin = enLaCoordinadora(casa, r.complete, pide);
  assert.deepStrictEqual([fin.decision, fin.via], ['allow', 'click'], 'con el click ya dado, la ventana le pediría otro');
  // gastado, no vuelve a valer; el «No» tampoco lo deja pasar
  fs.rmSync(path.join(ow.carpeta(casa), 'control-change--ses-a--ses-coord.json'));
  assert.strictEqual(enLaCoordinadora(casa, r.complete, pide).decision, 'ask');
  const dicho = controlEnLaLista(t);
  sl.rechazar({ casa: dicho.casa, id: dicho.r.id, sesion: 'ses-coord', ahora: AHORA });
  assert.strictEqual(enLaCoordinadora(dicho.casa, dicho.r.complete, pide).decision, 'ask');
});

test('ControlChange_LaCarpetaDelComando_EsLaDeLaSesion (T-2482)', (t) => {
  // con `--root` relativo, el comando de la coordinadora lleva la carpeta entera: en la suya sería otro repo
  const casa = casaDeLista(t);
  const carpeta = path.join(casa, 'copia');
  fs.mkdirSync(carpeta);
  repiteLaSesion(casa, CONTROL_T({ root: '.' }), { evento: { cwd: carpeta } });
  const r = pasada(casa, 'ses-coord');
  assert.ok(r.complete && r.complete.includes(`'--root' '${carpeta}'`), JSON.stringify(r));
  clickEnLaCoordinadora(casa, r.pregunta);
  assert.strictEqual(enLaCoordinadora(casa, r.complete).decision, 'allow');
  // sin `--root` no hay comando para su pestaña: el cuadro no sale, y se dice cómo pedirla de nuevo
  // (vacío es lo mismo: el guion tomaría la carpeta donde corre, la de la coordinadora)
  for (const sinCarpeta of [CONTROL_T({ root: null }), CONTROL_T({ root: "''" })]) {
    const otra = casaDeLista(t);
    sl.anotarFirma({ casa: otra, firma: 'control-change', titulo: 'un cambio de control', sesion: 'ses-a', destino: 'ses-a', comando: sinCarpeta, palabras: ow.canonica(sinCarpeta), cwd: '/r', ahora: AHORA });
    const sin = pasada(otra, 'ses-coord');
    assert.strictEqual(sin.tipo, 'nada', JSON.stringify(sin));
    assert.match(sin.texto, /que su sesión la pida de nuevo con el comando que da «run-base-controls\.sh pending»/);
  }
  // sin coordinadora, igual que siempre: la sesión muestra su cuadro y repite ella
  const sola = casaDeLista(t, { coord: null });
  const neg = pedirConLista(sola, CONTROL_T());
  assert.match(neg.texto, /AskUserQuestion/);
  const suya = pasada(sola, 'ses-a');
  assert.deepStrictEqual([suya.tipo, suya.complete], ['firma', undefined]);
  assert.match(suya.aviso, /Repetí este comando solo/);
});

// El freno gasta el click al dejar el pedido, antes de saber si el comando va a correr y firmar. Si el pedido vence sin que
// su guion lo use (otro freno negó el comando, o el guion corrió y no firmó), el click no firmó nada: vuelve a valer, una
// sola vez, y sólo contesta la pregunta de ese mismo pedido. Con el registro de aprobaciones de verdad
test('OwnerWindow_ElClickQueNoFirmo_VuelveUnaVezParaElMismoPedido', (t) => {
  // 🔴 rojo si: el click queda gastado sin haber firmado, el devuelto sirve para otro pedido, o vuelve más de una vez
  const casa = casaDeLista(t);
  assert.strictEqual(pedirConLista(casa, MANUAL_T, { arbol: CON_COORD }).decision, 'deny');
  clickEnLaCoordinadora(casa, pasada(casa, 'ses-coord').pregunta);
  const approvals = aprobacionesDeLaLista(casa);
  const first = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD, aprobaciones: approvals });
  assert.strictEqual(first.decision, 'allow', first.texto);
  assert.strictEqual(first.via, 'click');
  const approval = registroVigente(casa).aprobacion;
  assert.match(approval, /^[0-9a-f]{64}$/);
  const used = path.join(oaReal.carpeta(casa), 'usadas', approval);
  assert.ok(fs.existsSync(used), 'el freno gastó el click al dejar el pedido');
  // el guion no usa el pedido, y el comando siguiente de la conversación lo vence: el click vuelve
  assert.strictEqual(ow.vencerPorComando(hookEvent({ fromSubagent: false }), { casa, ahora: AHORA + 1000 }), 1);
  assert.ok(!fs.existsSync(used), 'el click vuelve a valer');
  // el click es de aquel pedido: otra firma de la misma sesión no pasa con él
  const other = pedirConLista(casa, `node ${MARKER} runtime-waiver ${shellPath(HISTORIA.story)} --acs 1`, { evento: { cwd: path.dirname(HISTORIA.story) }, arbol: CON_COORD, aprobaciones: approvals, ahora: AHORA + 1500 });
  assert.strictEqual(other.decision, 'deny', other.texto);
  assert.match(other.texto, /el click reciente es de otra firma/);
  assert.ok(!fs.existsSync(used), 'y el pedido de otra firma no lo gasta');
  // el mismo comando, repetido, pasa sin otro click
  const again = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD, aprobaciones: approvals, ahora: AHORA + 2000 });
  assert.strictEqual(again.decision, 'allow', again.texto);
  assert.strictEqual(again.via, 'click');
  assert.ok(fs.existsSync(used));
  // tampoco se usa esta vez: vence y ya no vuelve
  assert.ok(ow.vencerPorComando(hookEvent({ fromSubagent: false }), { casa, ahora: AHORA + 3000 }) >= 1);
  assert.ok(fs.existsSync(used), 'una sola vez por click');
  const third = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD, aprobaciones: approvals, ahora: AHORA + 4000 });
  assert.strictEqual(third.decision, 'deny', 'hace falta un click nuevo');
});

// Lo mismo con un «aprobado» escrito: el freno gasta esa aprobación al dejar el pedido, y si el pedido vence sin usarse
// vuelve a valer una vez, sólo para la pregunta que el agente mostró antes del «aprobado». Con el registro de verdad
test('OwnerWindow_ElAprobadoEscritoQueNoFirmo_VuelveUnaVezParaElMismoPedido', (t) => {
  // 🔴 rojo si: el «aprobado» queda gastado sin haber firmado, el devuelto sirve para otro pedido, o vuelve más de una vez
  const casa = casaDeLista(t, { coord: null });
  const neg = pedirConLista(casa, MANUAL_T);
  assert.strictEqual(neg.decision, 'deny');
  const dir = path.join(casa, '.claude', 'projects', '-r');
  fs.mkdirSync(dir, { recursive: true });
  const when = new Date(AHORA - 60000).toISOString();
  fs.writeFileSync(path.join(dir, 'ses-a.jsonl'), `${[
    { type: 'assistant', timestamp: when, message: { role: 'assistant', content: [{ type: 'text', text: neg.cuadro.pregunta }] } },
    { type: 'user', timestamp: when, message: { role: 'user', content: 'aprobado' }, origin: { kind: 'human' }, promptSource: 'typed', entrypoint: 'cli' }].map((x) => JSON.stringify(x)).join('\n')}\n`);
  oaReal.anotar(casa, { tipo: 'mensaje', sesion: 'ses-a', ts: when, texto: 'aprobado', herramienta: { pid: 100, inicio: INICIO } });
  const validate = (a, ctx) => oaReal.mensajeEnLaTranscripcion(oaReal.transcripcionDe(casa, a.sesion), a, { sello: ctx.cuadro.sello, destino: ctx.destino, pregunta: ctx.cuadro.pregunta });
  const approvals = { ...oaReal, buscar: (o) => oaReal.buscar({ ...o, validar: validate }) };
  const first = pedirConLista(casa, MANUAL_T, { aprobaciones: approvals });
  assert.strictEqual(first.decision, 'allow', first.texto);
  assert.strictEqual(first.via, 'mensaje');
  const approval = registroVigente(casa).aprobacion;
  assert.match(approval, /^[0-9a-f]{64}$/);
  const used = path.join(oaReal.carpeta(casa), 'usadas', approval);
  assert.ok(fs.existsSync(used));
  // el guion no usa el pedido, y el comando siguiente de la conversación lo vence: la aprobación vuelve
  assert.strictEqual(ow.vencerPorComando(hookEvent({ fromSubagent: false }), { casa, ahora: AHORA + 1000 }), 1);
  assert.ok(!fs.existsSync(used), 'el «aprobado» vuelve a valer');
  // es de aquel pedido: otra firma de la misma sesión no pasa con él
  const other = pedirConLista(casa, `node ${MARKER} runtime-waiver ${shellPath(HISTORIA.story)} --acs 1`, { evento: { cwd: path.dirname(HISTORIA.story) }, aprobaciones: approvals, ahora: AHORA + 1500 });
  assert.strictEqual(other.decision, 'deny', other.texto);
  assert.match(other.texto, /la aprobación no vale/);
  assert.ok(!fs.existsSync(used), 'y el pedido de otra firma no lo gasta');
  // el mismo comando, repetido, pasa sin otro «aprobado»
  const again = pedirConLista(casa, MANUAL_T, { aprobaciones: approvals, ahora: AHORA + 2000 });
  assert.strictEqual(again.decision, 'allow', again.texto);
  assert.strictEqual(again.via, 'mensaje');
  // tampoco se usa esta vez: vence y ya no vuelve
  assert.ok(ow.vencerPorComando(hookEvent({ fromSubagent: false }), { casa, ahora: AHORA + 3000 }) >= 1);
  assert.ok(fs.existsSync(used), 'una sola vez');
  assert.strictEqual(pedirConLista(casa, MANUAL_T, { aprobaciones: approvals, ahora: AHORA + 4000 }).decision, 'deny', 'hace falta otro «aprobado»');
});

test('OwnerNext_OtraSesionNo_SinCuadroSalvoDelegada (T20) — @story-8.319 @ac-4 @ac-15', (t) => {
  // una firma que no se corre desde la pestaña de otra sesión y que esa sesión no repite como firma (un escape): a la
  // coordinadora no le da cuadro, le da la pestaña destino y la forma de la terminal. La que el perfil le delega sigue
  // con su cuadro, como antes. Los salteos con constancia los repite la sesión destino: llevan su cuadro (T-475, abajo)
  const pasadaCon = (casa, delegacion) => sl.siguiente({ casa, ...SIN_PERFIL(casa), sesion: 'ses-coord', ahora: AHORA, arbol: CON_COORD, validar: VALIDA(casa), delegacion });
  const anotar = (casa, firma, cmd, titulo) => sl.anotarFirma({ casa, firma, titulo, sesion: 'ses-a', destino: 'ses-a', comando: cmd, palabras: ow.canonica(cmd), cwd: '/r', ahora: AHORA - 600000 });

  const casa = casaDeLista(t);
  // (cerrar la ejecución sí lleva su cuadro: la sesión repite su comando, T-577; el ejemplo es saltear la revisión de la
  // historia, un escape por variable)
  const escape = sl.viaQueAnda({ id: 'f-e', firma: 'escape:TYCON_STORY_REVIEW', destino: 'ses-a', comando: `TYCON_STORY_REVIEW=0 node ${MARKER} start` }, { casa, sesion: 'ses-coord', nombre: 'ses-a', delegacion: SIN_DELEGACION });
  assert.ok(escape, 'un escape de otra sesión no va por el cuadro');
  assert.strictEqual(escape.delegada, false);
  assert.match(escape.texto, /no se da desde la pestaña de otra sesión: no muestres un cuadro/);
  assert.match(escape.texto, /pestaña de ses-a/);
  // la confirmación de la designación tampoco: no se da desde la pestaña de la coordinadora que se confirma
  const designa = sl.viaQueAnda({ id: 'f-d', firma: 'designation-confirm', destino: 'ses-a', comando: 'node delegated-signing.js confirm-designation' }, { casa, sesion: 'ses-coord', nombre: 'ses-a', delegacion: SIN_DELEGACION });
  assert.ok(designa && designa.delegada === false, JSON.stringify(designa));

  // la delegación es la que se le pasa: con una que dice que el perfil se la delega, el renglón lleva su cuadro
  const otra = casaDeLista(t);
  anotar(otra, 'adversarial-skip', SKIP_T, 'saltear el pase adversarial con constancia');
  const delegada = pasadaCon(otra, () => ({ ok: true }));
  assert.strictEqual(delegada.tipo, 'firma', JSON.stringify(delegada));
  assert.ok(delegada.pregunta, 'el cuadro de siempre');
});

// 🔴 Falla con (T-475): la sesión de fondo pide saltear el pase adversarial; su freno lo anota en la lista del dueño, y
// owner-next le decía a la coordinadora «no se da desde la pestaña de otra sesión: no muestres un cuadro». Nadie lo
// mostraba: el dueño tenía que entrar a la pestaña de la sesión o ir a la terminal. Ahora la coordinadora muestra el
// cuadro, la persona hace click en su pestaña, y la sesión repite el comando y firma
test('OwnerNext_SalteoAdversarial_CuadroEnLaCoordinadora_LaSesionRepite — T-475', (t) => {
  for (const [cmd, firma] of [[SKIP_T, 'adversarial-skip'], [`node ${MARKER} sign-atdd-skip --story s --reason porque`, 'atdd-skip']]) {
    const casa = casaDeLista(t);
    const neg = pedirConLista(casa, cmd, { arbol: CON_COORD });
    assert.strictEqual(neg.decision, 'deny', neg.texto);
    assert.deepStrictEqual(neg.firmas, [firma]);
    assert.strictEqual(renglones(casa).length, 1, cmd);
    const r = pasada(casa, 'ses-coord');
    assert.strictEqual(r.tipo, 'firma', `${firma}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.pregunta, neg.cuadro.pregunta, 'la pregunta de owner-next es la del freno de la sesión');
    assert.match(r.aviso, /Repetí este comando solo/);
    clickEnLaCoordinadora(casa, r.pregunta);
    const fin = pedirConLista(casa, cmd, { arbol: CON_COORD, aprobaciones: aprobacionesDeLaLista(casa) });
    assert.strictEqual(fin.decision, 'allow', `${firma}: ${fin.texto}`);
    assert.strictEqual(fin.via, 'click');
    assert.strictEqual(registroVigente(casa).aprobada_en, 'ses-coord');
  }
});

// 🔴 Falla con (T-546): cambiar a dónde apunta origin no tenía firma: el dueño elegía en un cuadro y nada lo habilitaba.
// Ahora la sesión de fondo lo pide escrito a la vista, el renglón queda en la lista con la dirección en el cuadro, la
// coordinadora lo muestra, la persona hace click en su pestaña y la sesión repite el comando: pasa una vez, y queda en el
// registro común, que cierra el renglón
test('OwnerNext_CambioDeOrigin_CuadroConLaDireccion_LaSesionRepite — T-546', (t) => {
  const URL = 'https://github.com/acme/operaciones.git';
  const cmd = `git remote set-url origin ${URL}`;
  const ORIGIN = ['escape:origin-change'];
  const casa = casaDeLista(t);
  const neg = pedirConLista(casa, cmd, { arbol: CON_COORD, escapes: ORIGIN });
  assert.strictEqual(neg.decision, 'deny', neg.texto);
  assert.deepStrictEqual(neg.firmas, ORIGIN);
  assert.strictEqual(renglones(casa).length, 1);
  const r = pasada(casa, 'ses-coord');
  assert.strictEqual(r.tipo, 'firma', JSON.stringify(r));
  assert.strictEqual(r.pregunta, neg.cuadro.pregunta, 'la pregunta de owner-next es la del freno de la sesión');
  assert.ok(r.pregunta.includes(URL), r.pregunta);
  clickEnLaCoordinadora(casa, r.pregunta);
  // otra dirección no usa ese click
  const otra = pedirConLista(casa, 'git remote set-url origin https://otra.example/r.git', { arbol: CON_COORD, escapes: ORIGIN, aprobaciones: aprobacionesDeLaLista(casa) });
  assert.strictEqual(otra.decision, 'deny', otra.texto);
  const fin = pedirConLista(casa, cmd, { arbol: CON_COORD, escapes: ORIGIN, aprobaciones: aprobacionesDeLaLista(casa) });
  assert.strictEqual(fin.decision, 'allow', fin.texto);
  assert.strictEqual(fin.via, 'click');
  // el click se gastó: repetirlo otra vez pide la firma de nuevo
  assert.strictEqual(pedirConLista(casa, cmd, { arbol: CON_COORD, escapes: ORIGIN, aprobaciones: aprobacionesDeLaLista(casa) }).decision, 'deny');
});

test('Aviso_SinCoordinadora_AprobadoAlCuadroYaMostrado (T10) — @story-8.153 @ac-10', (t) => {
  const casa = casaDeLista(t, { coord: null });
  const neg = pedirConLista(casa, MANUAL_T);
  const dir = path.join(casa, '.claude', 'projects', '-r');
  fs.mkdirSync(dir, { recursive: true });
  const cuando = new Date(AHORA - 60000).toISOString();
  fs.writeFileSync(path.join(dir, 'ses-a.jsonl'), `${[
    { type: 'assistant', timestamp: cuando, message: { role: 'assistant', content: [{ type: 'text', text: neg.cuadro.pregunta }] } },
    { type: 'user', timestamp: cuando, message: { role: 'user', content: 'aprobado' }, origin: { kind: 'human' }, promptSource: 'typed', entrypoint: 'cli' }].map((x) => JSON.stringify(x)).join('\n')}\n`);
  oaReal.anotar(casa, { tipo: 'mensaje', sesion: 'ses-a', ts: cuando, texto: 'aprobado', herramienta: { pid: 100, inicio: INICIO } });
  const valida = (a, ctx) => oaReal.mensajeEnLaTranscripcion(oaReal.transcripcionDe(casa, a.sesion), a, { sello: ctx.cuadro.sello, destino: ctx.destino, pregunta: ctx.cuadro.pregunta });
  // owner-next no pregunta de nuevo
  const r = sl.siguiente({ casa, ...SIN_PERFIL(casa), sesion: 'ses-a', ahora: AHORA, arbol: ARBOL_DE_FONDO, validar: valida });
  assert.strictEqual(r.tipo, 'nada');
  assert.strictEqual(r.faltaRepetir.length, 1);
  // y repetir el comando firma
  const fin = pedirConLista(casa, MANUAL_T, { aprobaciones: { ...oaReal, buscar: (o) => oaReal.buscar({ ...o, validar: valida }) } });
  assert.strictEqual(fin.decision, 'allow', fin.texto);
  assert.strictEqual(fin.via, 'mensaje');
});

test('OwnerNext_PlanAntesDelClick_LaRepeticionNoGastaElClick (T17) — @story-8.153 @ac-17', (t) => {
  const casa = casaDeLista(t);
  const cmd = `node ${MARKER} complete-step approve-plan --approved "aprobado"`;
  pedirConLista(casa, cmd, { arbol: CON_COORD });
  const r = pasada(casa, 'ses-coord');
  assert.strictEqual(r.tipo, 'firma');
  clickEnLaCoordinadora(casa, r.pregunta);
  // el control del plan niega en la sesión destino, antes de gastar el click
  const niega = pedirConLista(casa, cmd, { arbol: CON_COORD, aprobaciones: aprobacionesDeLaLista(casa), comprobar: () => ({ niega: 'el plan no está en lo que vio la persona' }) });
  assert.strictEqual(niega.decision, 'deny');
  assert.match(niega.texto, /el plan no está/);
  // el click sigue sin usar: tras escribirlo, firma con `via: click`
  const fin = pedirConLista(casa, cmd, { arbol: CON_COORD, aprobaciones: aprobacionesDeLaLista(casa) });
  assert.strictEqual(fin.decision, 'allow', fin.texto);
  assert.strictEqual(fin.via, 'click');
});

// La aprobación del plan de una pestaña que pregunta (no de fondo): además de la ventana, el renglón en la lista del
// dueño; el click por la lista firma la repetición sin otra ventana. Un click en un cuadro propio de la coordinadora no vale
test('T17 OwnerWindow_PlanApprovalForegroundSession_RowAndSingleClick @story-8.272 @ac-19 @ac-20', (t) => {
  const cmd = `node ${MARKER} complete-step approve-plan --approved "aprobado"`;
  const DELANTE = [...arbolDelFreno(), COORD_VIVA];
  const pide = (casa, o = {}) => pedirConLista(casa, o.cmd || cmd, { arbol: DELANTE, evento: { permission_mode: 'default' }, ...o });
  const casa = casaDeLista(t);
  // sin click: la pestaña del dueño abre su ventana aunque la coordinadora esté viva (T-807), y el plan deja además su
  // renglón para el click; repetir no suma otro
  const sin = pide(casa);
  assert.strictEqual(sin.decision, 'ask', sin.texto);
  assert.deepStrictEqual(renglones(casa).map((f) => f.firma), ['plan-approval']);
  assert.strictEqual(pide(casa).decision, 'ask');
  assert.strictEqual(renglones(casa).length, 1);
  // owner-next se lo da a la coordinadora
  const r = pasada(casa, 'ses-coord', { arbol: DELANTE });
  assert.strictEqual(r.tipo, 'firma', r.texto);
  // un click en un cuadro propio de la coordinadora, con otra pregunta, no vale: la pestaña vuelve a abrir su ventana
  clickEnLaCoordinadora(casa, 'Pregunta propia de la coordinadora: ¿aprobás el plan?');
  assert.strictEqual(pide(casa, { aprobaciones: aprobacionesDeLaLista(casa) }).decision, 'ask');
  // el click en el cuadro de la lista: la repetición firma sin abrir la ventana
  clickEnLaCoordinadora(casa, r.pregunta);
  const con = pide(casa, { aprobaciones: aprobacionesDeLaLista(casa) });
  assert.deepStrictEqual([con.decision, con.via], ['allow', 'click'], con.texto);
  // el guion firma (lo deja en el registro común) y el renglón se cierra: no queda nada para pasar
  ow.firmar({ firma: 'plan-approval', via: 'click', sesion: 'ses-a', destino: 'ses-a', resumen: 'el plan', casa, ahora: AHORA + 1000, persona: 'el-dueño' });
  assert.deepStrictEqual(sl.abiertos(casa, { ...SIN_PERFIL(casa), ahora: AHORA + 2000 }).filas.filter((f) => f.firma === 'plan-approval'), []);
  // un comando que el guion iba a negar no deja renglón ni ventana
  const casa2 = casaDeLista(t);
  const niega = pide(casa2, { comprobar: () => ({ niega: 'el plan no está escrito' }) });
  assert.strictEqual(niega.decision, 'deny', niega.texto);
  assert.match(niega.texto, /el plan no está escrito/);
  assert.strictEqual(renglones(casa2).length, 0);
  // las demás firmas de la pestaña del dueño, con la coordinadora viva: su ventana, sin renglón en la lista (T-807)
  const casa3 = casaDeLista(t);
  assert.strictEqual(pide(casa3, { cmd: MANUAL_T }).decision, 'ask');
  assert.strictEqual(renglones(casa3).length, 0);
});

// La firma que sólo vale con un click (pasar el tope del camino corto) en la pestaña del dueño, con la coordinadora viva y sin la marca
// de ausente: el cuadro va en esta pestaña, sin mandarle nada a la coordinadora ni dejar renglón (T-807).
// 🔴 Falla con: coordinadoraDeLaSesion dándole la coordinadora a una sesión que no es de fondo.
test('FirmaDeClick_PestanaDelDueno_ConCoordinadoraViva_ElCuadroVaAca — @fix-T-807', (t) => {
  const casa = casaDeLista(t);
  const cmd = `node ${MARKER} adhoc set '{"reason":"arreglo del combo de clientes","maxFiles":12,"datos":"sin-cambio"}'`;
  const r = pedirConLista(casa, cmd, { arbol: [...arbolDelFreno(), COORD_VIVA], evento: { permission_mode: 'default' } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(r.cuadro && (r.cuadro.soloClick || r.cuadro.clickDelDueno), JSON.stringify(r.cuadro));
  assert.match(r.texto, /mostrale AskUserQuestion/);
  assert.doesNotMatch(r.texto, /SendMessage|quedó anotado/);
  assert.strictEqual(renglones(casa).length, 0);
  // lo mismo en la pestaña del dueño con los permisos salteados (sin ventana): el cuadro va acá, sin renglón
  const casa2 = casaDeLista(t);
  const sinVentana = pedirConLista(casa2, MANUAL_T, { arbol: [...arbolDelFreno(), COORD_VIVA], evento: { permission_mode: 'bypassPermissions' } });
  assert.strictEqual(sinVentana.decision, 'deny', sinVentana.texto);
  assert.match(sinVentana.texto, /mostrale AskUserQuestion/);
  assert.doesNotMatch(sinVentana.texto, /SendMessage|quedó anotado/);
  assert.strictEqual(renglones(casa2).length, 0);
});

// Una sola vía por firma (T-864): la firma que quedó en la lista de la coordinadora lo dice entero, y un «aprobado»
// escrito después en la pestaña (tras el sello, sin la pregunta, que el freno dijo no mostrar) contesta que va por el
// cuadro de la coordinadora, no «mostrale la pregunta». 🔴 Falla con: el texto de `anotado` sin la vía, o
// `aprobacionExplicita` sin `lista`, que deja el «mostrale» del lector.
test('UnaSolaVia_FirmaEnLaLista_ElAprobadoEscritoDiceLaCoordinadora — @fix-T-864', (t) => {
  const casa = casaDeLista(t);
  // una sesión de fondo que abrió la coordinadora (su renglón en el registro de las lanzadas): su firma va por la lista
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', 'ses-a.json'), JSON.stringify({ pid: process.pid, sessionId: 'ses-a', name: 'ses-a', status: 'idle', cwd: '/r', kind: 'bg', startedAt: 1796000003000 }));
  fs.mkdirSync(path.dirname(require('../tools/coordination.js').launchedFile(casa)), { recursive: true });
  fs.writeFileSync(require('../tools/coordination.js').launchedFile(casa), JSON.stringify([{ name: 'ses-a', cwd: '/r', at: 1796000000000, por: 'ses-coord' }]));
  const neg = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD });
  assert.strictEqual(neg.decision, 'deny', neg.texto);
  assert.strictEqual(renglones(casa).length, 1);
  assert.match(neg.texto, /con el cuadro de la coordinadora/);
  assert.match(neg.texto, /un «aprobado» escrito en esta pestaña no lo firma/);
  assert.doesNotMatch(neg.texto, /mostrale|«aprobado» tuyo/);
  const dir = path.join(casa, '.claude', 'projects', '-r');
  fs.mkdirSync(dir, { recursive: true });
  const cuando = new Date(AHORA - 60000).toISOString();
  fs.writeFileSync(path.join(dir, 'ses-a.jsonl'), `${[
    { type: 'assistant', timestamp: cuando, message: { role: 'assistant', content: [{ type: 'text', text: `Espero el aviso de la coordinadora. ${neg.cuadro.sello}` }] } },
    { type: 'user', timestamp: cuando, message: { role: 'user', content: 'aprobado' }, origin: { kind: 'human' }, promptSource: 'typed', entrypoint: 'cli' }].map((x) => JSON.stringify(x)).join('\n')}\n`);
  oaReal.anotar(casa, { tipo: 'mensaje', sesion: 'ses-a', ts: cuando, texto: 'aprobado', herramienta: { pid: 100, inicio: INICIO } });
  const valida = (a, ctx) => oaReal.mensajeEnLaTranscripcion(oaReal.transcripcionDe(casa, a.sesion), a, { sello: ctx.cuadro.sello, destino: ctx.destino, pregunta: ctx.cuadro.pregunta });
  const otra = pedirConLista(casa, MANUAL_T, { arbol: CON_COORD, aprobaciones: { ...oaReal, buscar: (o) => oaReal.buscar({ ...o, validar: valida }) } });
  assert.strictEqual(otra.decision, 'deny', otra.texto);
  assert.ok(otra.texto.includes(oaReal.VA_POR_LA_COORDINADORA), otra.texto);
  assert.doesNotMatch(otra.texto, /mostrale/);
  assert.strictEqual(renglones(casa).length, 1, 'repetirlo no suma otro renglón');
  // el lector lo mira solo, así owner-next (que no le dice nada de la lista) juzga igual que el freno: ni un «aprobado»
  // tras la pregunta entera firma. Con la lista descartada a mano, ese mismo «aprobado» valdría
  const despues = new Date(AHORA - 30000).toISOString();
  fs.appendFileSync(path.join(dir, 'ses-a.jsonl'), `${[
    { type: 'assistant', timestamp: despues, message: { role: 'assistant', content: [{ type: 'text', text: neg.cuadro.pregunta }] } },
    { type: 'user', timestamp: despues, message: { role: 'user', content: 'aprobado' }, origin: { kind: 'human' }, promptSource: 'typed', entrypoint: 'cli' }].map((x) => JSON.stringify(x)).join('\n')}\n`);
  oaReal.anotar(casa, { tipo: 'mensaje', sesion: 'ses-a', ts: despues, texto: 'aprobado', herramienta: { pid: 100, inicio: INICIO } });
  const base = { casa, sesion: 'ses-a', destino: 'ses-a', cuadro: neg.cuadro, coordinadora: 'ses-coord', ahora: AHORA, validar: valida };
  assert.ok(oaReal.buscar({ ...base, enLaLista: false }).ok, 'sin la lista, el «aprobado» tras la pregunta entera vale');
  const solo = oaReal.buscar(base);
  assert.ok(!solo.ok, JSON.stringify(solo));
  assert.ok(solo.motivo.includes(oaReal.VA_POR_LA_COORDINADORA), solo.motivo);
});

// La aprobación del plan en la pestaña del dueño deja su renglón en la lista, pero ese renglón no le quita al
// dueño presente su «aprobado» escrito: lo que valía antes del primer pedido sigue valiendo después (del pase de T-864).
// 🔴 Falla con: la rama del plan sin `enLaLista: false`, que cuenta el renglón que ella misma dejó.
test('PlanEnLaPestanaDelDueno_SuRenglonNoLeQuitaElAprobado — @fix-T-864', (t) => {
  const cmd = `node ${MARKER} complete-step approve-plan --approved "aprobado"`;
  const pide = (casa) => pedirConLista(casa, cmd, { arbol: [...arbolDelFreno(), COORD_VIVA], evento: { permission_mode: 'default' }, aprobaciones: aprobacionesDePrueba() });
  const casa = casaDeLista(t);
  assert.strictEqual(pide(casa).decision, 'ask');
  assert.deepStrictEqual(renglones(casa).map((f) => f.firma), ['plan-approval']);
  anotarAprobacion(casa, 'ses-a');
  // owner-next (el lector sin que le digan nada de la lista) juzga igual: ese «aprobado» vale, no le pide otro click
  const cuadro = ow.cuadroPara({ firma: 'plan-approval', comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', casa });
  assert.ok(oaReal.buscar({ casa, sesion: 'ses-a', destino: 'ses-a', cuadro, coordinadora: 'ses-coord', ahora: AHORA, validar: () => ({ ok: true }) }).ok, 'owner-next');
  const r = pide(casa);
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'mensaje'], r.texto);
});

// Un renglón viejo de la lista (la sesión pidió la firma de fondo, o con el dueño ausente) no cuenta cuando la pestaña es
// del dueño presente: el freno le da el cuadro en su pestaña, sin nombrar el de la coordinadora (T-864, del pase).
// 🔴 Falla con: el lector contando el renglón viejo en la pestaña del dueño (el motivo nombra el cuadro de la coordinadora).
test('UnaSolaVia_RenglonViejo_LaPestanaDelDuenoNoLoCuenta — @fix-T-864', (t) => {
  const casa = casaDeLista(t);
  assert.strictEqual(pedirConLista(casa, MANUAL_T, { arbol: CON_COORD }).decision, 'deny');
  assert.strictEqual(renglones(casa).length, 1);
  const r = pedirConLista(casa, MANUAL_T, { arbol: [...arbolDelFreno(), COORD_VIVA], evento: { permission_mode: 'bypassPermissions' } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /mostrale AskUserQuestion/);
  assert.doesNotMatch(r.texto, /cuadro de la coordinadora|quedó anotado/);
});

// --- nombrar a la coordinadora con un click --------------------------------------------------------------------------

const DESIGNA = `node ${MARKER} designate-relay`;
const RETIRA = `node ${MARKER} withdraw-relay`;

// 🔴 Falla con: el cuadro de confirmar una designación por click que dice «con la frase undefined».
test('OwnerWindowBoxDetail_ClickDesignation_SaysPorClick (T7)', (t) => {
  const casa = casaNueva(t);
  fs.appendFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'gates.log'),
    `${JSON.stringify({ name: 'relay-designation', status: 'ok', ts: '2026-11-04T10:00:00.000Z', sesion: 'ses-a', rol: 'coordinadora', quien: 'el dueño', via: 'click' })}\n`);
  const cmd = 'node /h/scripts/lib/delegated-signing.js confirm-designation';
  const c = ow.cuadroPara({ firma: 'designation-confirm', comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', casa });
  assert.match(c.pregunta, /la sesión designada: «coordinadora» \(ses-a\), desde 2026-11-04T10:00:00\.000Z, por click/);
  assert.doesNotMatch(c.pregunta, /undefined|null/);
});

// 🔴 Falla con: un click en la pestaña de la coordinadora que nombra o retira a otra sesión.
test('DesignationFirmas_ClickInCoordinatorTab_DoesNotCount (T20)', (t) => {
  for (const [firma, cmd] of [['designation-set', DESIGNA], ['designation-withdraw', RETIRA]]) {
    const casa = casaNueva(t);
    const cuadro = ow.cuadroPara({ firma, comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', casa });
    assert.strictEqual(cuadro.soloClick, true, firma);
    require('../lib/owner-approvals.js').anotar(casa, { tipo: 'click', sesion: 'ses-coord', ts: new Date(AHORA - 60000).toISOString(), tool_use_id: 'toolu_9', pregunta: cuadro.pregunta, respuesta: cuadro.opciones[0] });
    const r = require('../lib/owner-approvals.js').buscar({ casa, sesion: 'ses-a', destino: 'ses-a', cuadro, coordinadora: 'ses-coord', ahora: AHORA, validar: () => ({ ok: true }) });
    assert.strictEqual(r.ok, false, `${firma}: ${JSON.stringify(r)}`);
  }
});

// 🔴 Falla con: un «aprobado» escrito, en la propia pestaña o en la de la coordinadora, que nombra o retira.
test('DesignationFirmas_WrittenApproval_OwnOrCoordinatorTab_DoesNotCount (T21)', (t) => {
  const oaLib = require('../lib/owner-approvals.js');
  for (const [firma, cmd] of [['designation-set', DESIGNA], ['designation-withdraw', RETIRA]]) {
    for (const donde of ['ses-a', 'ses-coord']) {
      const casa = casaNueva(t);
      const cuadro = ow.cuadroPara({ firma, comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', casa });
      oaLib.anotar(casa, { tipo: 'mensaje', sesion: donde, ts: new Date(AHORA - 60000).toISOString(), texto: 'aprobado' });
      const r = oaLib.buscar({ casa, sesion: 'ses-a', destino: 'ses-a', cuadro, coordinadora: 'ses-coord', ahora: AHORA, validar: () => ({ ok: true }) });
      assert.strictEqual(r.ok, false, `${firma} en ${donde}: ${JSON.stringify(r)}`);
    }
  }
});

// Calcular la matriz de una historia grande tarda segundos, y el freno tiene 20 s para todo: la calcula una sola vez por
// consulta, con o sin ventana, y el chequeo del guion (otro proceso, que la calcula otra vez) tiene un plazo propio menor.
test('OwnerWindow_RuntimeWaiver_LaMatrizSeCalculaUnaVezPorConsulta', (t) => {
  const { story } = historiaConCriterio(t);
  const rmx = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'runtime-matrix.js'));
  const original = rmx.compute;
  let veces = 0;
  rmx.compute = (...a) => { veces += 1; return original.apply(rmx, a); };
  t.after(() => { rmx.compute = original; });
  for (const [extra, acs] of [[{}, ''], [{ permission_mode: 'bypassPermissions' }, ''], [{}, ' --acs 1'], [{ permission_mode: 'bypassPermissions' }, ' --acs 1']]) {
    veces = 0;
    const r = pedir(casaNueva(t), `node ${MARKER} runtime-waiver ${shellPath(story)}${acs}`, { evento: extra });
    assert.match(r.texto, /AC 1: .*el criterio: Given un pedido/, `${JSON.stringify(extra)}${acs}`);
    assert.strictEqual(veces, 1, `${JSON.stringify(extra)}${acs}: la matriz se calculó ${veces} veces`);
  }
  // la memoria es de una consulta: la misma historia, editada entre dos consultas con la misma casa, se vuelve a calcular
  // y el cuadro muestra lo que se va a firmar ahora, no lo de la consulta anterior
  const otra = historiaConCriterio(t);
  const casa = casaNueva(t);
  const cmd = `node ${MARKER} runtime-waiver ${shellPath(otra.story)}`;
  assert.match(pedir(casa, cmd).texto, /el aviso queda en el servicio externo\./);
  fs.writeFileSync(otra.story, fs.readFileSync(otra.story, 'utf8').replace('el aviso queda en el servicio externo', 'el pago queda en el banco'));
  veces = 0;
  const r = pedir(casa, cmd);
  assert.match(r.texto, /AC 1: .*el criterio: Given un pedido Then el pago queda en el banco\./, r.texto);
  assert.doesNotMatch(r.texto, /servicio externo\./);
  assert.strictEqual(veces, 1);
});

test('OwnerWindow_Prechequeo_PlazoPropioMenorQueElDelFreno', (t) => {
  const cp = require('child_process');
  const original = cp.spawnSync;
  const plazos = {};
  cp.spawnSync = (cmd, args, o) => { plazos[args[1]] = o.timeout; return { status: 2, stdout: '', stderr: 'no' }; };
  t.after(() => { cp.spawnSync = original; });
  ow.comprobarConElGuion({ firma: 'runtime-waiver', palabras: [MARKER, 'runtime-waiver', '/r/specs/story-9.99.md'], cwd: os.tmpdir(), sesion: 'ses-a' });
  ow.comprobarConElGuion({ firma: 'save', palabras: [MARKER, 'approve-save'], cwd: os.tmpdir(), sesion: 'ses-a' });
  cp.spawnSync = original;
  // el chequeo del guion espera menos que el reloj del freno, y el ok de guardar conserva el suyo. La exención calcula la
  // matriz entera y tiene su plazo propio, que igual acota lo que le queda al freno (T-1208)
  assert.strictEqual(plazos['runtime-waiver'], 30000);
  assert.ok(plazos['runtime-waiver'] < 50000, 'la exención espera menos que el reloj entero del freno');
  assert.ok(ow.PLAZO_DEL_PRECHEQUEO_MS <= 12000, `el chequeo del guion espera ${ow.PLAZO_DEL_PRECHEQUEO_MS} ms`);
  assert.strictEqual(plazos['approve-save'], 240000);
});

// --- dejar pasar el freno de los datos: sólo el click del dueño -------------------------------------------------------
const DATOS = 'adhoc-lane:datos';
const pideDatos = (rec = 'pasar', resto = '') => `node ${MARKER} adhoc allow-data-change --changed "el botón pide al proceso" --recommends ${rec} --why "el proceso tiene su seguridad"${resto}`;
function conFrenoDeDatos(casa) {
  const adhoc = path.join(casa, '.claude', '.tycon-pipeline', 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'el botón', maxFiles: 8, files: [], frenoDatos: { huella: 'h1', hallazgos: [{ id: 'proceso', strength: 'strong', says: 'una llamada a un proceso', file: 'src/a.tsx', line: 3, borrada: false, texto: 'executeQuery(x)' }] } }));
  return casa;
}

// 🔴 Falla con: el freno de los datos que se destraba por la delegación del perfil o por la ventana de permiso.
test('T27 OwnerWindow_ClickDelDueno_NoDelegaNiVentana @story-8.196 @ac-13', (t) => {
  assert.deepStrictEqual(ow.firmasDelComando(pideDatos()), [DATOS]);
  assert.deepStrictEqual(ow.firmasDelComando(pideDatos('historia')), [], 'recomendar la historia no firma');
  assert.deepStrictEqual(ow.firmasDelComando(pideDatos('descartar')), []);
  // por delegación: no se delega, aunque el perfil la nombre, y trae el cuadro
  const delegada = pedir(conFrenoDeDatos(casaNueva(t)), pideDatos(), { delegacion: () => ({ ok: true, maquina: 'm' }) });
  assert.strictEqual(delegada.decision, 'deny', delegada.texto);
  assert.ok(delegada.cuadro && delegada.cuadro.clickDelDueno, 'el cuadro del click del dueño');
  assert.match(delegada.texto, /sólo el click del dueño/);
  // T-615: el cuadro con opciones cabe en el tope; lo que hace (con el archivo y su renglón) va entero al detalle
  assert.ok(delegada.cuadro.pregunta.length <= 600, delegada.cuadro.pregunta);
  assert.ok(!/src\/a\.tsx/.test(delegada.cuadro.pregunta), delegada.cuadro.pregunta);
  assert.ok(delegada.cuadro.detalle.some((l) => l.includes('una llamada a un proceso, src/a.tsx:3')), JSON.stringify(delegada.cuadro.detalle));
  // en una pestaña que pregunta: no abre la ventana
  const casa = conFrenoDeDatos(casaNueva(t));
  const ventana = pedir(casa, pideDatos());
  assert.strictEqual(ventana.decision, 'deny', ventana.texto);
  assert.strictEqual(registros(casa).length, 0, 'no queda un pedido para la ventana');
  // con el click del dueño, firma por click
  const conElClick = pedir(conFrenoDeDatos(casaNueva(t)), pideDatos(), { aprobaciones: conClick() });
  assert.deepStrictEqual([conElClick.decision, conElClick.via], ['allow', 'click'], conElClick.texto);
});

// 🔴 Falla con: el cuadro del click del dueño para un comando que marker.js rechaza después (sin freno anotado, un
// --why demasiado largo): el click se gasta y no destraba nada.
test('T27 OwnerWindow_DatosQueSeNegaria_NoDaElCuadro @story-8.196 @ac-13', (t) => {
  const casa = conFrenoDeDatos(casaNueva(t));
  let visto = null;
  const r = pedir(casa, pideDatos(), { comprobar: (o) => { visto = o; return { niega: 'no hay un freno de datos que destrabar' }; } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /ni te doy el cuadro.*no hay un freno de datos/);
  assert.ok(!r.cuadro, 'sin cuadro: el click se perdería');
  assert.strictEqual(visto && visto.firma, DATOS);
  // si el guion no se niega, el cuadro sale como siempre
  const sigue = pedir(conFrenoDeDatos(casaNueva(t)), pideDatos(), { comprobar: () => ({ ok: true }) });
  assert.ok(sigue.cuadro && sigue.cuadro.clickDelDueno, sigue.texto);
});

test('Freno_ClickDelDuenoDeFondo_DejaRenglon — @fix-T-207', (t) => {
  // pasar el tope se aprueba también con el click del dueño en la pestaña de la coordinadora: de fondo, el renglón queda
  // para que ella le muestre el cuadro al dueño
  let casa = casaDeLista(t);
  const r = pedirConLista(casa, pedidoDe(9));
  assert.strictEqual(r.decision, 'deny');
  assert.deepStrictEqual(r.firmas, [SOBRE_CUPO]);
  assert.strictEqual(renglones(casa).length, 1, r.texto);
  assert.strictEqual(renglones(casa)[0].firma, SOBRE_CUPO);
  // en la pestaña del dueño, que trabaja a la vista, no hay renglón: el cuadro va en su propia pestaña (T-807)
  casa = casaDeLista(t);
  const aLaVista = pedirConLista(casa, pedidoDe(9), { arbol: arbolDelFreno(), evento: { permission_mode: 'bypassPermissions' } });
  assert.strictEqual(renglones(casa).length, 0);
  assert.match(aLaVista.texto, /mostrale AskUserQuestion/);
  // lo de fondo que la coordinadora sí puede pasar, igual que siempre
  casa = casaDeLista(t);
  pedirConLista(casa, pedidoDe(8));
  assert.strictEqual(renglones(casa).length, 1);
});

// ── El vigilante de sólo lectura (@story-8.270, AC 14-17, 21) ──────────────────────────────────────────────────────────
// La coordinadora con el vigilante de fondo que sólo lee el estado de un pedido sigue firmando por delegación. Una sola
// forma exacta; cualquier otra consola de fondo sigue frenando, y el freno nunca muestra su línea de comando.
const COORD_PROPIO = path.join(RAIZ, 'scripts', 'tools', 'coordination.js');
const ADHOC_EN_CUPO = `node ${MARKER} adhoc set '{"reason":"arreglo del sp","allowedFiles":["src/sp.js"],"maxFiles":5}' --for-session ses-a`;
const conVigilante = (casa, linea) => arbolDelFreno({ extra: [{ pid: 400, ppid: 100, inicio: INICIO, comando: envolver(casa, linea, { deFondo: true }) }] });

test('OwnerWindow_ReadOnlyWatcher_DelegatedSignAllowed @story-8.270 @ac-14 — con un vigilante de sólo lectura de fondo, la coordinadora firma por delegación', (t) => {
  for (const linea of [`node "${COORD_PROPIO}" pr-wait --repo acme/arnes --number 6508`, `node ${COORD_PROPIO} pr-wait --repo acme/arnes --number 6508 --interval 60`]) {
    const casa = casaNueva(t);
    const r = pedirConDelegacion(casa, ADHOC_EN_CUPO, { arbol: conVigilante(casa, linea) });
    assert.deepStrictEqual([r.decision, r.via], ['allow', 'delegacion'], `${linea}: ${r.texto}`);
    // y con la ventana, tampoco le quita el click al dueño
    const casa2 = casaNueva(t);
    assert.strictEqual(pedir(casa2, GUIONES[0][1], { arbol: conVigilante(casa2, linea) }).decision, 'ask', linea);
  }
});

test('OwnerWindow_AnyBackgroundConsole_DelegatedSignAllowed @story-8.270 — cualquier consola de fondo deja firmar por delegación', (t) => {
  for (const linea of [
    `node "${COORD_PROPIO}" pr-wait --repo acme/arnes --number 6508 | tee x`,
    'gh pr checks 12 --watch',
    'while az repos pr show --id 7 --query status -o tsv | grep -q active; do sleep 60; done',
    'sleep 100',
  ]) {
    const casa = casaNueva(t);
    const r = pedirConDelegacion(casa, ADHOC_EN_CUPO, { arbol: conVigilante(casa, linea) });
    assert.deepStrictEqual([r.decision, r.via], ['allow', 'delegacion'], `${linea}: ${r.texto}`);
  }
});

// pr-wait --story: la espera de que una historia abra su pedido también es de sólo lectura
test('OwnerWindow_ReadOnlyWatcherStory_DelegatedSignAllowed: con pr-wait --story de fondo, la coordinadora firma por delegación', (t) => {
  for (const linea of [`node "${COORD_PROPIO}" pr-wait --repo acme/arnes --story 8.326`, `node ${COORD_PROPIO} pr-wait --repo acme/arnes --story 25 --interval 60`]) {
    const casa = casaNueva(t);
    const r = pedirConDelegacion(casa, ADHOC_EN_CUPO, { arbol: conVigilante(casa, linea) });
    assert.deepStrictEqual([r.decision, r.via], ['allow', 'delegacion'], `${linea}: ${r.texto}`);
  }
});

// pr-wait con el repo de Azure DevOps escrito entero (<org>/<proyecto>/<repo>) también es de sólo lectura
test('OwnerWindow_ReadOnlyWatcherOrgProjectRepo_DelegatedSignAllowed: con --repo <org>/<proyecto>/<repo> de fondo, la coordinadora firma por delegación', (t) => {
  for (const linea of [`node "${COORD_PROPIO}" pr-wait --repo acme/Seguimiento/seguimiento-backend --number 7`,
    `node "${COORD_PROPIO}" pr-wait --repo "acme/Acme Formularios Propios/formularios-app" --story 2.1 --interval 60`]) {
    const casa = casaNueva(t);
    const r = pedirConDelegacion(casa, ADHOC_EN_CUPO, { arbol: conVigilante(casa, linea) });
    assert.deepStrictEqual([r.decision, r.via], ['allow', 'delegacion'], `${linea}: ${r.texto}`);
  }
});

test('Guide_DelegatedSign_BackgroundConsolesDontBlock @story-8.270 @ac-17 — la guía de las firmas dice que las consolas de fondo no quitan la firma por delegación', () => {
  const guia = fs.readFileSync(path.join(RAIZ, 'guides', 'owner-signatures.md'), 'utf8');
  const inicio = guia.indexOf('## Aprobar en nombre del dueño');
  assert.ok(inicio >= 0, 'falta la sección de la firma por delegación');
  const seccion = guia.slice(inicio, guia.indexOf('\n## ', inicio + 5));
  assert.match(seccion, /Las consolas de fondo no quitan la firma por delegación/);
  assert.doesNotMatch(seccion, /sigue frenando|vigilante de sólo lectura/);
});

test('OwnerWindow_RuntimeWaiver_MeasuredAcShowsBound @story-8.260 @ac-25', () => {
  // el cuadro del dueño, la fuente de la huella de lo que aprueba y el texto de los criterios dicen lo medido y la cota
  const con = (medida) => ({ ac: 1, text: 'responde en menos de 2 s', reason: 'el laboratorio no deja medir', coveredBy: 'T1', ...(medida ? { medida } : {}) });
  const m1 = 'medido 3010 ms; la cota es < 2000 ms';
  const m2 = 'medido 4500 ms; la cota es < 2000 ms';
  assert.match(ow.renglonALaVista(con(m1)), /lo medido: medido 3010 ms; la cota es < 2000 ms/);
  assert.match(ow.textoDeLosCriterios([con(m1)]), /lo medido: medido 3010 ms; la cota es < 2000 ms/);
  assert.match(ow.renglonDeLaExcepcion(con(m1)), /lo medido: medido 3010 ms/);
  assert.notStrictEqual(ow.renglonDeLaExcepcion(con(m1)), ow.renglonDeLaExcepcion(con(m2)));
  // sin marca, los tres como hoy
  assert.strictEqual(ow.renglonDeLaExcepcion(con(null)),
    'AC 1: por qué no se prueba en vivo: el laboratorio no deja medir; lo cubre: T1; el criterio: responde en menos de 2 s');
  assert.doesNotMatch(ow.renglonALaVista(con(null)), /lo medido/);
  assert.doesNotMatch(ow.textoDeLosCriterios([con(null)]), /lo medido/);
});

test('OwnerWindow_Box_ShowsMeasuredWithinCut @story-8.260 @ac-25', () => {
  // el cuadro corta cada renglón: con razón y criterio largos, lo medido y la cota tienen que quedar en la pregunta
  const x = { ac: 1, text: 'responde '.repeat(30), reason: 'el laboratorio no deja medir '.repeat(10), coveredBy: 'T1', medida: 'medido 3010 ms; la cota es < 2000 ms' };
  const q = require('../lib/owner-approvals.js').cuadroDe({ firma: 'runtime-waiver', destino: 's-1', que: 'aceptar sin prueba en vivo el AC 1', criterios: [1], queHace: [ow.renglonALaVista(x)], huella: 'abcd1234' });
  assert.match(q.pregunta, /medido 3010 ms; la cota es < 2000 ms/, q.pregunta);
});

// --- la firma con el control remoto encendido ------------------------------------------------------------------------
// Cada renglón del registro común dice si el proceso donde contestó la persona tenía el control remoto encendido, y se le
// avisa si lo tenía o si no se pudo saber. Nada de lo que se acepta cambia: lo atado a la terminal sigue ahí y la delegación
// no firma lo delicado.

// las firmas del registro común, sin los sucesos (la designación y las respuestas también viven ahí)
const firmasDe = (casa) => { try { return fs.readFileSync(require('../lib/signature-log.js').logPath(casa), 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter((r) => r.event == null); } catch (_) { return []; } };
/** El registro de sesión del proceso, donde Claude Code anota `bridgeSessionId` con el control remoto encendido. */
function conProceso(casa, sesion, { pid = 100, bridge = true } = {}) {
  const dir = path.join(casa, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId: sesion, startedAt: AHORA - 3600000, ...(bridge ? { bridgeSessionId: 'session_x' } : {}) }));
}
const clickCon = (casa, control_remoto) => anotarAprobacion(casa, 'ses-coord', { tipo: 'click', tool_use_id: 'toolu_1', ...(control_remoto === undefined ? {} : { control_remoto }) });
const firmarPlan = (casa, avisos, o = {}) => ow.exigir({ plataforma: 'darwin', firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: 'ses-coord', antes: () => null, notificar: (x) => avisos.push(x), ...o });

test('T5 PlanDelicado_ClickConControlRemoto_FirmaPorClickConRemoteControlTrue @story-8.304 @ac-6 @ac-7', (t) => {
  const casa = casaNueva(t);
  clickCon(casa, true);
  const r = pedirSinVentana(casa, PLAN);
  assert.deepStrictEqual([r.decision, r.via], ['allow', 'click'], r.texto);
  const avisos = [];
  const e = firmarPlan(casa, avisos);
  assert.deepStrictEqual([e.codigo, e.via], [0, 'click'], e.motivo);
  const [f] = firmasDe(casa);
  assert.deepStrictEqual([f.via, f.remote_control], ['click', true]);
  assert.doesNotMatch(String(f.signer), /coordinadora|revisión/, 'a nombre de la persona');
  assert.strictEqual(avisos.length, 1);
  // el mismo camino con el control remoto apagado: el renglón dice false y no se avisa
  const casa2 = casaNueva(t);
  clickCon(casa2, false);
  assert.strictEqual(pedirSinVentana(casa2, PLAN).decision, 'allow');
  const sin = [];
  assert.strictEqual(firmarPlan(casa2, sin).via, 'click');
  assert.strictEqual(firmasDe(casa2)[0].remote_control, false);
  assert.deepStrictEqual(sin, []);
});

test('T6 SoloTerminal_ClickConControlRemoto_NoFirma @story-8.304 @ac-9', (t) => {
  const conClickAnotado = () => {
    const casa = casaNueva(t);
    conProceso(casa, 'ses-coord');
    clickCon(casa, true);
    return casa;
  };
  // los dos escapes que ya no apagaban nada salieron del catálogo: en la lista queda sólo la emergencia
  assert.deepStrictEqual([...require('../lib/signatures.js').ONLY_IN_TERMINAL], ['emergency']);
  // `emergency` está en la lista, pero no es una firma que se pida por la consola
  const emergencia = pedirSinVentana(conClickAnotado(), 'ls', { escapes: ['emergency'] });
  assert.strictEqual(emergencia.decision, 'deny', emergencia.texto);
  assert.match(emergencia.texto, /no es una firma que se pida por consola/);
  // otra firma de nivel 3, fuera de la lista: el click la aprueba, como hoy
  const otra = pedirSinVentana(conClickAnotado(), 'TYCON_NEW_NAMES=0 git commit -m x', { escapes: ['escape:TYCON_NEW_NAMES'], lanzarAviso: () => {} });
  assert.deepStrictEqual([otra.decision, otra.via], ['allow', 'click'], otra.texto);
});

test('T14 FirmasDelFreno_ClickConControlRemoto_AvisanSinRenglon @story-8.304 @ac-13', (t) => {
  const { SIGNATURES, ONLY_IN_TERMINAL } = require('../lib/signatures.js');
  // `escape:rojo-esperado-de-la-matriz` pide además la historia de una corrida para armar su cuadro; pasa por la misma rama.
  // `escape:external-pr` pide un pedido de verdad para su cuadro: lo prueba external-pr.test.js. `escape:origin-change` pide
  // el `set-url` de origin a la vista y, como merge-bypass, queda en el registro común: lo prueba su caso de owner-next (T-546).
  // `escape:global-git-config` pide el `git config --global` a la vista, igual que origin-change (global-git-config.test.js).
  // `escape:cerrar-la-ejecucion` tiene renglón en la lista y, como origin-change, queda en el registro común: lo prueba su
  // caso de owner-next en delegation-routing.test.js (T-577)
  const afuera = new Set(['escape:merge-bypass', 'escape:external-pr', 'escape:origin-change', 'escape:global-git-config', 'escape:cerrar-la-ejecucion', 'escape:rojo-esperado-de-la-matriz', ...ONLY_IN_TERMINAL]);
  const firmas = SIGNATURES.filter((s) => s.kind === 'freno' && !afuera.has(s.id)).map((s) => s.id);
  assert.ok(firmas.includes('escape:DOD_BYPASS') && firmas.includes('escape:TYCON_NEW_NAMES'), firmas.join(' '));
  // cada una con su forma a la vista: la variable delante del comando, o el guion que la pide
  const comandoDe = (firma) => {
    const { command } = SIGNATURES.find((s) => s.id === firma);
    return command.endsWith('<comando>') ? command.replace('<comando>', 'true') : `node ${MARKER} ${firma.slice('escape:'.length)}`;
  };
  const pedirCon = (casa, firma, via, control_remoto, lanzados) => ow.decidir({ plataforma: 'darwin', evento: evento(comandoDe(firma), { ...DE_LA_COORD, permission_mode: 'bypassPermissions' }), escapes: [firma], arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA,
    delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, lanzarAviso: (d) => lanzados.push(d),
    // el reloj de la prueba es de octubre: las firmas con fecha de corte (env-switches.json) se miran como ya vigentes
    antesDelCorte: () => false,
    aprobaciones: { buscar: () => ({ ok: true, via, aprobacion: { id: 'a-1', sesion: 'ses-coord', texto: 'Aprobado', control_remoto } }), consumir: () => ({ ok: true }), devolver: () => {}, coordinadoraConfirmada: () => null } });
  for (const firma of firmas) {
    for (const via of ['click', 'mensaje']) {
      for (const [control, avisos] of [[true, 1], [null, 1], [false, 0]]) {
        const casa = casaNueva(t);
        const lanzados = [];
        const r = pedirCon(casa, firma, via, control, lanzados);
        const caso = `${firma} por ${via}, control remoto ${control}`;
        assert.deepStrictEqual([r.decision, r.via], ['allow', via], `${caso}: ${r.texto}`);
        assert.strictEqual(lanzados.length, avisos, caso);
        if (avisos) assert.deepStrictEqual([lanzados[0].firma, lanzados[0].via, lanzados[0].remoto], [firma, via, control], caso);
        assert.deepStrictEqual(firmasDe(casa), [], `${caso}: no deja renglón`);
      }
    }
  }
});

test('T7 PlanDelicado_AprobadoEscritoConControlRemoto_SeTrataComoHoy @story-8.304 @ac-10', (t) => {
  // el «aprobado» escrito sobre la pregunta del cuadro: el freno decide lo mismo con y sin el control remoto encendido
  const resultado = (control_remoto) => {
    const casa = casaNueva(t);
    anotarAprobacion(casa, 'ses-coord', { control_remoto });
    const r = pedirSinVentana(casa, PLAN);
    const avisos = [];
    const e = firmarPlan(casa, avisos);
    return { decision: r.decision, via: r.via, codigo: e.codigo, firmas: firmasDe(casa), avisos };
  };
  const con = resultado(true);
  const sin = resultado(false);
  assert.deepStrictEqual([con.decision, con.via, con.codigo], ['allow', 'mensaje', 0]);
  assert.deepStrictEqual([sin.decision, sin.via, sin.codigo], ['allow', 'mensaje', 0]);
  assert.deepStrictEqual([con.firmas[0].via, sin.firmas[0].via], ['message', 'message']);
  assert.deepStrictEqual([con.firmas[0].remote_control, sin.firmas[0].remote_control], [true, false]);
  assert.deepStrictEqual([con.avisos.length, sin.avisos.length], [1, 0]);
});

test('T8 PlanDelicado_DelegacionConControlRemoto_SeNiegaComoHoy @story-8.304 @ac-11', (t) => {
  // la coordinadora firma por delegación, sin click del dueño: el guion niega lo delicado igual con el control remoto
  for (const bridge of [true, false]) {
    const casa = casaConDesignada(t);
    conProceso(casa, 'ses-coord', { bridge });
    const r = pedir(casa, PLAN, { evento: DE_LA_COORD, delegacion: delegacionReal() });
    assert.strictEqual(r.via, 'delegacion', r.texto);
    const e = firmarPlan(casa, [], { antes: (via) => (via === 'delegacion' ? { codigo: 2, motivo: 'la historia es delicada: el plan lo aprueba el dueño' } : null), notificar: () => assert.fail('no hay firma que avisar') });
    assert.strictEqual(e.codigo, 2, `control remoto=${bridge}`);
    assert.deepStrictEqual(firmasDe(casa), [], `control remoto=${bridge}: no se firmó nada`);
  }
});

test('T10 FirmaConControlRemoto_MandaAvisoYSinRemotoNo @story-8.304 @ac-13', (t) => {
  const firmaCon = (casa, remotoConocido, o = {}) => {
    const enPantalla = [];
    ow.firmar({ firma: 'plan-approval', via: 'click', sesion: 'ses-p', destino: 'ses-a', remotoConocido, casa, ahora: AHORA, persona: 'acme', avisar: (m) => enPantalla.push(m), ...o });
    return enPantalla;
  };
  // encendido: un aviso que nombra lo firmado, el destino, la vía, la hora y el control remoto
  const avisos = [];
  firmaCon(casaNueva(t), true, { notificar: (x) => avisos.push(x) });
  assert.strictEqual(avisos.length, 1);
  for (const dice of [/aprobar el plan de una story/, /sesión ses-a/, /por click/, /2026-10-27 13:00 UTC/, /control remoto encendido/]) assert.match(avisos[0], dice);
  // no se pudo saber: ante la duda se avisa, y el aviso lo dice
  const duda = [];
  const casaDuda = casaNueva(t);
  firmaCon(casaDuda, null, { notificar: (x) => duda.push(x) });
  assert.strictEqual(firmasDe(casaDuda)[0].remote_control, null);
  assert.strictEqual(duda.length, 1);
  assert.match(duda[0], /no se pudo saber si el control remoto estaba encendido/);
  // apagado, o una herramienta que no lleva ese registro: ninguno
  const nada = [];
  firmaCon(casaNueva(t), false, { notificar: (x) => nada.push(x) });
  firmaCon(casaNueva(t), undefined, { notificar: (x) => nada.push(x) });
  // sin una persona que contestó, tampoco
  firmaCon(casaNueva(t), null, { via: 'delegacion', notificar: (x) => nada.push(x) });
  assert.deepStrictEqual(nada, []);
  // el aviso que no sale: el renglón igual quedó escrito y se dice en pantalla
  const casa4 = casaNueva(t);
  const pantalla = firmaCon(casa4, true, { notificar: () => { throw new Error('sin red'); } });
  assert.strictEqual(firmasDe(casa4)[0].remote_control, true);
  assert.match(pantalla.join('\n'), /el aviso no salió \(sin red\); queda en el registro de firmas/);
  // sin canales, `avisar` de notify.js dice «entregado» sin haber mandado nada: se dice en pantalla
  const notify = require('../lib/notify.js');
  const orig = { canalesDeLaSesion: notify.canalesDeLaSesion, avisar: notify.avisar };
  t.after(() => Object.assign(notify, orig));
  notify.canalesDeLaSesion = () => ({ canales: [], mail: null, chat: null, origen: 'perfil', problema: null });
  notify.avisar = () => assert.fail('sin canales no hay por dónde mandar');
  assert.match(firmaCon(casaNueva(t), true).join('\n'), /el aviso no salió: la sesión no tiene canales; queda en el registro de firmas/);
});

test('T12 MergeBypass_ClickConControlRemoto_AnotaYAvisaDesdeElFreno @story-8.304 @ac-8 @ac-13', (t) => {
  const cmd = 'gh pr merge 5 --admin';
  const pedirMerge = (casa, lanzados, control_remoto) => ow.decidir({ plataforma: 'darwin', evento: evento(cmd, { ...DE_LA_COORD, permission_mode: 'bypassPermissions' }), escapes: ['escape:merge-bypass'], arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA,
    delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, lanzarAviso: (d) => lanzados.push(d),
    aprobaciones: { buscar: () => ({ ok: true, via: 'click', aprobacion: { id: 'a-1', sesion: 'ses-coord', control_remoto } }), consumir: () => ({ ok: true }), devolver: () => {}, coordinadoraConfirmada: () => null } });
  const casa = casaNueva(t);
  const lanzados = [];
  assert.strictEqual(pedirMerge(casa, lanzados, true).decision, 'allow');
  assert.deepStrictEqual([firmasDe(casa)[0].via, firmasDe(casa)[0].remote_control], ['click', true]);
  assert.deepStrictEqual(lanzados.map((d) => [d.firma, d.via, d.remoto]), [['escape:merge-bypass', 'click', true]]);
  // sin el control remoto: el renglón dice false y no se avisa
  const casa2 = casaNueva(t);
  const ninguno = [];
  assert.strictEqual(pedirMerge(casa2, ninguno, false).decision, 'allow');
  assert.strictEqual(firmasDe(casa2)[0].remote_control, false);
  assert.deepStrictEqual(ninguno, []);
  // el proceso del aviso no tiene pantalla: si no arranca, no entiende sus datos o no llega, queda en hook-errors.log
  const estado = (c) => require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(c);
  const conRegistro = () => {
    const c = casaNueva(t);
    fs.mkdirSync(estado(c), { recursive: true });
    return c;
  };
  const errores = (c) => fs.readFileSync(path.join(estado(c), 'hook-errors.log'), 'utf8');
  const sinArrancar = conRegistro();
  const hijo = new (require('events'))();
  hijo.unref = () => {};
  let lanzado;
  ow.lanzarAvisoDeFirma({ firma: 'escape:merge-bypass' }, { casa: sinArrancar, spawn: (...a) => { lanzado = a; return hijo; } });
  assert.ok(lanzado[1].includes('remote-signature-notice'));
  hijo.emit('error', new Error('sin memoria'));
  assert.match(errores(sinArrancar), /el proceso del aviso no arrancó \(sin memoria\)/);
  // el freno sale apenas decide, y el error de arranque llega en el turno siguiente: tiene que alcanzar a anotarse
  const alSalir = conRegistro();
  const guion = `const ow = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))});
    const spawn = () => { const h = new (require('events'))(); h.unref = () => {}; process.nextTick(() => h.emit('error', new Error('sin procesos'))); return h; };
    ow.lanzarAvisoDeFirma({ firma: 'escape:merge-bypass' }, { casa: ${JSON.stringify(alSalir)}, spawn });
    ow.salirTrasElAviso();`;
  const salida = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8' });
  assert.strictEqual(salida.status, 0, salida.stderr);
  assert.match(errores(alSalir), /el proceso del aviso no arrancó \(sin procesos\)/);
  const rotos = conRegistro();
  ow.correrAvisoDeFirma('{ a medio', { casa: rotos });
  assert.match(errores(rotos), /sus datos no se pudieron leer/);
  const sinRed = conRegistro();
  ow.correrAvisoDeFirma(JSON.stringify({ firma: 'escape:merge-bypass', via: 'click', sesion: 'ses-a', destino: 'ses-a', ahora: AHORA, remoto: true }), { casa: sinRed, notificar: () => { throw new Error('sin red'); } });
  assert.match(errores(sinRed), /el aviso no salió \(sin red\)/);
});

test('T11 Firmar_RemoteControlSegunLaVia @story-8.304 @ac-7 @ac-8', (t) => {
  const casa = casaNueva(t);
  conProceso(casa, 'ses-p');
  const callado = () => {};
  const herramienta = { pid: 100 };
  const via = (v, o = {}) => {
    ow.firmar({ firma: 'plan-approval', via: v, sesion: 'ses-p', destino: 'ses-a', casa, ahora: AHORA, persona: 'acme', notificar: callado, ...o });
    return firmasDe(casa).pop().remote_control;
  };
  // el click y el «aprobado»: lo que se anotó al contestar, aunque después cambie
  assert.strictEqual(via('click', { remotoConocido: false }), false);
  assert.strictEqual(via('mensaje', { remotoConocido: true }), true);
  assert.strictEqual(via('click'), null, 'una aprobación anotada sin el dato');
  // la ventana: el proceso de la sesión que firma, a la hora de la firma
  assert.strictEqual(via('ventana', { herramienta }), true);
  conProceso(casa, 'ses-p', { bridge: false });
  assert.strictEqual(via('ventana', { herramienta }), false);
  assert.strictEqual(via('ventana', { remotoConocido: false, herramienta: null }), false, 'la constancia de la terminal de otra herramienta');
  assert.strictEqual(via('terminal', { remotoConocido: true }), false);
  for (const v of ['delegacion', 'revision', 'avisado']) assert.strictEqual(via(v, { remotoConocido: true, herramienta }), null, v);
  // la vía de un comando (la emergencia) no la contesta nadie en una sesión
  assert.strictEqual(require('../lib/signature-log.js').appendSignature({ signature: 'emergency', via: 'command', home: casa, now: AHORA, huella: () => ({ huella: 'x' }) }).ok, true);
  assert.strictEqual(firmasDe(casa).pop().remote_control, null, 'command');
  // el guion que firma sin `casa` (approve-plan): el registro de sesión se busca en la casa de la cuenta
  conProceso(casa, 'ses-p');
  const anotados = [];
  ow.firmar({ firma: 'plan-approval', via: 'ventana', sesion: 'ses-p', destino: 'ses-a', herramienta, ahora: AHORA, persona: 'acme', notificar: callado,
    casaDeCuenta: () => casa, anotar: () => {}, appendSignature: (o) => { anotados.push(o.remoteControl); return { ok: true }; } });
  assert.deepStrictEqual(anotados, [true]);
});

// ── La exención de la prueba en vivo, desde el cuadro de la coordinadora (renglón 34 de la fila) ─────────────────────
// Eximir una historia de la prueba en vivo es firma sólo del dueño. Hasta ahora se firmaba sólo en la pestaña de la
// sesión que escribe la historia: el dueño tenía que entrar a esa sesión. Ahora la coordinadora la pide para esa sesión
// y le llega al dueño en su pestaña (la ventana o el cuadro); nunca por delegación.
const EXENCION = `node ${MARKER} sign-file dod_runtime_exempt /r/specs/story-9.99.md --for-session ses-a`;

// 🔴 Falla con: la exención negada desde la pestaña de la coordinadora («no se corre desde la pestaña de otra sesión»).
test('Exencion_DesdeLaCoordinadora_VaASuVentanaOSuCuadro', (t) => {
  // con permisos: la ventana en la pestaña de la coordinadora, para la sesión que escribe
  const ventana = pedir(casaConDesignada(t), EXENCION, { evento: DE_LA_COORD });
  assert.strictEqual(ventana.decision, 'ask', ventana.texto);
  assert.match(ventana.texto, /ses-a/);
  // sin permisos y sin la aprobación del dueño: no se firma sola
  const casa = casaConDesignada(t);
  const sola = pedirSinVentana(casa, EXENCION);
  assert.strictEqual(sola.decision, 'deny', sola.texto);
  assert.strictEqual(registros(casa).length, 0);
  // con el click del dueño en el cuadro: firmada para la sesión que escribe la historia
  const casa2 = casaConDesignada(t);
  const click = pedirSinVentana(casa2, EXENCION, { aprobaciones: conClick() });
  assert.deepStrictEqual([click.decision, click.via], ['allow', 'click'], click.texto);
  const reg = registroVigente(casa2);
  assert.deepStrictEqual([reg.firma, reg.destino], ['escape:dod_runtime_exempt', 'ses-a']);
});

// 🔴 Falla con: la exención firmada por delegación, con el perfil que delega el grupo de los escapes o la nombra.
test('Exencion_NuncaPorDelegacion', (t) => {
  const delega = delegacionReal({ perfil: { ...PERFIL, delegated_signing: [...PERFIL.delegated_signing, 'escape-phrases', 'escape:dod_runtime_exempt'] } });
  // la coordinadora, sin permisos y sin la aprobación del dueño
  const casa = casaConDesignada(t);
  const r = pedirSinVentana(casa, EXENCION, { delegacion: delega });
  assert.notStrictEqual(r.via, 'delegacion', r.texto);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.strictEqual(registros(casa).length, 0);
  // la sesión que escribe la historia, en su pestaña: la ventana, no la delegación
  const propia = pedir(casaConDesignada(t), `node ${MARKER} sign-file dod_runtime_exempt /r/specs/story-9.99.md`, { evento: { session_id: 'ses-a' }, delegacion: delega });
  assert.notStrictEqual(propia.via, 'delegacion', propia.texto);
  assert.notStrictEqual(propia.decision, 'allow', propia.texto);
  // la delegación del perfil la rechaza por su nombre
  const d = DS.delegaSinVentana({ firma: 'escape:dod_runtime_exempt', sesion: 'ses-coord', destino: 'ses-a', home: casaConDesignada(t), perfil: () => PERFIL, huella: () => ({ huella: HUELLA }) });
  assert.strictEqual(d.ok, false);
  assert.match(d.motivo, /sólo del dueño/);
});

// 🔴 Falla con: el cartel de la sesión que escribe la historia no dice cómo pedírsela a la coordinadora.
test('Exencion_ElCartelDiceComoPedirlaALaCoordinadora', () => {
  const f = ow.formasDeFirmar('dod_runtime_exempt', '/r/specs/story-9.99.md', 'ses-a');
  assert.strictEqual(f.desdeLaCoordinadora, `${ow.comoSeFirma('dod_runtime_exempt', '/r/specs/story-9.99.md')} --for-session ses-a`);
  // la ventana o el cuadro, y la pestaña de la coordinadora; la terminal no va en el cartel, tampoco en Windows (T-453,
  // decisión 285)
  assert.strictEqual(f.renglones.length, 2);
  assert.match(f.renglones[f.renglones.length - 1], /pestaña de la coordinadora.*nunca por delegación/);
  // la otra sólo del dueño sobre un archivo, también; una de trámite (la pide la coordinadora por delegación), o sin
  // sesión, no lo dice
  assert.strictEqual(ow.formasDeFirmar('story-skill-bypass', '/r/x.md', 'ses-a', { plataforma: 'darwin' }).renglones.length, 2);
  assert.strictEqual(ow.formasDeFirmar('cambiar-el-estado', '/r/x.md', 'ses-a', { plataforma: 'darwin' }).renglones.length, 1);
  assert.strictEqual(ow.formasDeFirmar('dod_runtime_exempt', '/r/x.md', null).desdeLaCoordinadora, null);
});

// 🔴 Falla con: el mismo sello para una ruta relativa desde dos carpetas: el click dado viendo un archivo vale para otro
// si la sesión cambia de carpeta antes de repetir el comando (pase adversarial).
test('Exencion_RutaRelativa_ElSelloAtaElArchivoResuelto', (t) => {
  const casa = casaNueva(t);
  const palabras = (ruta) => [MARKER, 'sign-file', 'dod_runtime_exempt', ruta, '--for-session', 'ses-a'];
  const cuadro = (ruta, cwd) => ow.cuadroPara({ firma: 'escape:dod_runtime_exempt', palabras: palabras(ruta), destino: 'ses-a', cwd, casa, sesion: 'ses-coord' });
  const x = cuadro('specs/story-1.md', '/repoX');
  const y = cuadro('specs/story-1.md', '/repoY');
  assert.ok(x.sello && y.sello, JSON.stringify(x));
  assert.notStrictEqual(x.sello, y.sello, 'otra carpeta, otro archivo: otro sello');
  // la misma ruta absoluta desde cualquier carpeta es el mismo archivo y el mismo sello
  assert.strictEqual(cuadro('/repoX/specs/story-1.md', '/repoX').sello, cuadro('/repoX/specs/story-1.md', '/repoY').sello);
  // la relativa y la absoluta del mismo archivo son dos textos de comando: el click dado a uno no vale para el otro
  assert.notStrictEqual(x.sello, cuadro('/repoX/specs/story-1.md', '/otra').sello);
});

// 🔴 Falla con: una firma sólo del dueño que la coordinadora pide para otra sesión firmada por delegación, con una
// delegación que diga que sí a todo (el freno no la consulta), o negada por ser de otra pestaña.
test('SoloDelDueno_ParaOtraSesion_NuncaPorDelegacion', (t) => {
  const casos = [
    `node ${MARKER} sign-file dod_runtime_exempt /r/specs/story-9.99.md --for-session ses-a`,
    `node ${MARKER} sign-file story-skill-bypass /r/specs/story-9.99.md --for-session ses-a`,
    `node ${MARKER} adhoc allow-data-change --changed "la fuente" --recommends pasar --why "es la misma tabla" --for-session ses-a`,
  ];
  let consultas = 0;
  const siATodo = () => { consultas++; return { ok: true, maquina: 'm' }; };
  for (const cmd of casos) {
    const casa = casaConDesignada(t);
    const r = pedirSinVentana(casa, cmd, { delegacion: siATodo });
    assert.notStrictEqual(r.via, 'delegacion', `${cmd}: ${r.texto}`);
    assert.strictEqual(r.decision, 'deny', `${cmd}: ${r.texto}`);
    assert.doesNotMatch(r.texto, /no se corre desde la pestaña de otra sesión/, cmd);
    assert.strictEqual(registros(casa).length, 0, cmd);
  }
  assert.strictEqual(consultas, 0, 'la delegación no se consulta para ninguna');
  // dicen «sí» en el catálogo, y ninguna es delegable (volver al modo autónomo salió de la lista con T-949: la firma la
  // coordinadora por defecto, y la prueba de eso está en autonomy-resume.test.js T13 y T18b)
  const cat = require('../lib/signatures.js');
  for (const id of cat.PARA_OTRA_SESION_SIN_DELEGAR) {
    assert.strictEqual(cat.SIGNATURES.find((s) => s.id === id).otherSession, 'yes', id);
    assert.strictEqual(DS.delegaSinVentana({ firma: id, sesion: 'ses-coord', destino: 'ses-a', home: casaConDesignada(t), perfil: () => ({ ...PERFIL, delegated_signing: [id, 'escape-phrases'] }), huella: () => ({ huella: HUELLA }) }).ok, false, id);
  }
});

// 🔴 Falla con: sin la carpeta del pedido, el sello de una ruta relativa sale de la carpeta del proceso que dibuja el
// cuadro (la coordinadora, la oficina): el mismo renglón da otro código en cada uno (pase adversarial).
test('Exencion_RutaRelativaSinCarpeta_ElSelloNoDependeDeQuienLoDibuja', (t) => {
  const casa = casaNueva(t);
  const palabras = [MARKER, 'sign-file', 'dod_runtime_exempt', 'notas.md', '--for-session', 'ses-a'];
  const cuadro = () => ow.cuadroPara({ firma: 'escape:dod_runtime_exempt', palabras, destino: 'ses-a', cwd: null, casa, sesion: 'ses-coord' }).sello;
  const antes = process.cwd();
  let enTmp; let enRaiz;
  try { process.chdir(os.tmpdir()); enTmp = cuadro(); process.chdir(path.parse(antes).root); enRaiz = cuadro(); } finally { process.chdir(antes); }
  assert.strictEqual(enTmp, enRaiz);
  // y no es el sello del mismo pedido con carpeta
  assert.notStrictEqual(enTmp, ow.cuadroPara({ firma: 'escape:dod_runtime_exempt', palabras, destino: 'ses-a', cwd: os.tmpdir(), casa, sesion: 'ses-coord' }).sello);
});

// Un guion de consola llamado directo, sin permiso de ejecución, sale 126 sin correr: si el freno gastaba el click
// antes, la persona tenía que darlo otra vez. Se niega antes de la ventana y del gasto, con la forma que sí corre.
// 🔴 rojo con el código de antes: el click se gastaba y el comando no corría.
test('T1 Decidir_ScriptWithoutExecBit_DeniesWithoutSpendingTheClick @fila-263', { skip: process.platform === 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-permiso-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const guion = path.join(dir, 'run-base-controls.sh');
  fs.writeFileSync(guion, '#!/usr/bin/env bash\nexit 0\n');
  fs.chmodSync(guion, 0o644);
  const usos = [];
  const r = pedir(casaNueva(t), `${guion} approve --for-session ses-a`, { aprobaciones: conClick(usos) });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /permiso de ejecución/);
  assert.match(r.texto, new RegExp(`bash ${guion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} approve`));
  assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  // relativo a la carpeta del evento, y con la tilde que expande la consola, se mira el mismo archivo
  const rel = pedir(casaNueva(t), './run-base-controls.sh approve --for-session ses-a', { evento: { cwd: dir }, aprobaciones: conClick(usos) });
  assert.match(rel.texto || '', /permiso de ejecución/, 'relativo al cwd del evento');
  const home = process.env.HOME;
  process.env.HOME = dir;
  try {
    const conTilde = pedir(casaNueva(t), '~/run-base-controls.sh approve --for-session ses-a', { aprobaciones: conClick(usos) });
    assert.match(conTilde.texto || '', /permiso de ejecución/, 'con la tilde');
    // 🔴 rojo sin expandir la tilde: `~/…` no se encontraba y se negaba un guion que sí corre
    fs.chmodSync(guion, 0o755);
    const corre = pedir(casaNueva(t), '~/run-base-controls.sh approve --for-session ses-a', { aprobaciones: conClick([]) });
    assert.doesNotMatch(corre.texto || '', /permiso de ejecución/, 'con la tilde y el permiso puesto');
    fs.chmodSync(guion, 0o644);
  } finally { process.env.HOME = home; }
  assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  // 🔴 rojo con la vuelta anterior: con permiso de ejecución pero sin lectura, bash no lo puede leer y sale 126 igual
  // (root lee igual un archivo sin lectura: ahí el caso no se puede armar)
  if (!(typeof process.getuid === 'function' && process.getuid() === 0)) {
    fs.chmodSync(guion, 0o111);
    try {
      const sinLeer = pedir(casaNueva(t), `${guion} approve --for-session ses-a`, { aprobaciones: conClick(usos) });
      assert.match(sinLeer.texto || '', /permiso de ejecución/, 'ejecutable pero sin lectura');
    } finally { fs.chmodSync(guion, 0o644); }
  }
  // 🔴 rojo con la vuelta anterior: un nombre sin barra la consola lo busca en el PATH; esta negativa no lo mira
  const suelto = pedir(casaNueva(t), 'run-base-controls.sh approve --for-session ses-a', { evento: { cwd: dir }, aprobaciones: conClick([]) });
  assert.doesNotMatch(suelto.texto || '', /permiso de ejecución/, 'un nombre sin barra');
  assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  // un archivo que no está no sale 126: esta negativa no lo dice (el comando falla solo, con su motivo)
  const falta = pedir(casaNueva(t), `${path.join(dir, 'no-esta', 'run-base-controls.sh')} approve --for-session ses-a`, { aprobaciones: conClick([]) });
  assert.doesNotMatch(falta.texto || '', /permiso de ejecución/, 'un archivo que no está');
  // con bash delante, o con el permiso puesto, esta negativa no aparece
  for (const cmd of [`bash ${guion} approve --for-session ses-a`, `${guion} approve --for-session ses-a`]) {
    if (cmd.startsWith(guion)) fs.chmodSync(guion, 0o755);
    const s = pedir(casaNueva(t), cmd, { aprobaciones: conClick([]) });
    assert.doesNotMatch(s.texto || '', /permiso de ejecución/, cmd);
  }
});

// T-582 (el #2382 de la MacBook): la firma de un cambio de control corrida con el guion de una copia de trabajo, en una
// máquina con el arnés instalado. El freno de las escrituras por consola la niega (sólo el instalado escribe una
// constancia), pero corre a la vez que éste: el click del dueño se gastaba en un comando que no corría, y al repetir con
// la ruta del instalado ya no había click. Se niega antes de la ventana y del gasto, con el comando y la ruta del
// instalado. 🔴 rojo con el código de antes: el click se gastaba y el comando no corría.
function casaConArnesInstalado(t) {
  const casa = casaNueva(t);
  const inst = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-instalado-'));
  t.after(() => fs.rmSync(inst, { recursive: true, force: true }));
  fs.mkdirSync(path.join(casa, '.tycon', 'state'), { recursive: true });
  fs.mkdirSync(path.join(inst, 'scripts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(inst, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
  fs.writeFileSync(path.join(inst, 'scripts', 'ci', 'run-base-controls.sh'), '#!/usr/bin/env bash\nexit 0\n');
  fs.symlinkSync(inst, path.join(casa, '.claude', 'tycon-harness'));
  fs.writeFileSync(path.join(casa, '.tycon', 'state', 'harness-state.json'), '{"sources":[{"kind":"release"}]}');
  return { casa, inst: fs.realpathSync(inst) };
}
test('T-582 Decidir_ControlSignatureWithCopyScript_DeniesWithoutSpendingTheClick', { skip: process.platform === 'win32' }, (t) => {
  const { casa, inst } = casaConArnesInstalado(t);
  const instalado = path.join(inst, 'scripts', 'ci', 'run-base-controls.sh');
  const resto = 'approve --root /r --base main --range main...HEAD --out .github/control-changes/ --expect abc --for-session ses-a';
  const usos = [];
  // la ruta entera de una copia: se niega sin pedir la ventana ni gastar el click, y da el comando con el instalado
  const r = pedir(casa, `bash ${CONTROLES} ${resto}`, { aprobaciones: conClick(usos) });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /guion del arnés instalado, no con el de una copia/);
  assert.ok(r.texto.includes(`bash ${instalado} ${resto}`), r.texto);
  assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  // relativa a la carpeta del evento (la copia del repo): igual
  const rel = pedir(casa, `bash scripts/ci/run-base-controls.sh ${resto}`, { evento: { cwd: RAIZ }, aprobaciones: conClick(usos) });
  assert.match(rel.texto || '', /guion del arnés instalado/, 'relativa al cwd del evento');
  // la refirma tras traer main usa el mismo guion: también
  assert.deepStrictEqual(usos, [], 'el click sigue sin usar');
  // el guion del instalado, por su ruta real, por el enlace o con la tilde: esta negativa no aplica
  for (const c of [`bash ${instalado} ${resto}`, `bash ${path.join(casa, '.claude', 'tycon-harness', 'scripts', 'ci', 'run-base-controls.sh')} ${resto}`, `bash ~/.claude/tycon-harness/scripts/ci/run-base-controls.sh ${resto}`]) {
    const ok = pedir(casa, c, { aprobaciones: conClick([]) });
    assert.doesNotMatch(ok.texto || '', /no con el de una copia/, c);
  }
  // sin el arnés instalado (un clon que mantiene el arnés) decide el resto como siempre
  const sin = pedir(casaNueva(t), `bash ${CONTROLES} ${resto}`, { aprobaciones: conClick([]) });
  assert.doesNotMatch(sin.texto || '', /no con el de una copia/);
});

test('T-582 ControlSignatureWithCopyScript_WindowsPaths', () => {
  const raices = ['D:/casa/.tycon/harness'];
  const o = { plataforma: 'win32', raices, existe: () => true, cwd: 'D:/casa/src/tycon-harness', casa: 'D:/casa' };
  const f = (c) => ow.firmaDeControlConGuionDeCopia(c, o);
  // el instalado con la barra invertida, con la letra de unidad, con la ruta de Git Bash o en otra caja: no es copia
  assert.strictEqual(f("bash 'D:\\casa\\.tycon\\harness\\scripts\\ci\\run-base-controls.sh' approve --root x"), null);
  assert.strictEqual(f('bash D:/casa/.tycon/harness/scripts/ci/run-base-controls.sh approve --root x'), null);
  assert.strictEqual(f('bash /d/casa/.tycon/harness/scripts/ci/run-base-controls.sh approve --root x'), null);
  assert.strictEqual(f('bash d:/CASA/.tycon/harness/scripts/ci/run-base-controls.sh approve --root x'), null);
  // la copia, con la barra invertida, con Git Bash o relativa: se niega con el instalado en barras normales
  for (const c of ["bash 'D:\\casa\\src\\tycon-harness\\scripts\\ci\\run-base-controls.sh' approve --root x",
    'bash /d/casa/src/tycon-harness/scripts/ci/run-base-controls.sh approve --root x',
    'bash scripts/ci/run-base-controls.sh approve --root x']) {
    const m = f(c);
    assert.ok(m && m.includes('bash D:/casa/.tycon/harness/scripts/ci/run-base-controls.sh approve --root x'), `${c}: ${m}`);
  }
  // con el fin de renglón de Windows (CRLF): la copia se niega igual, y el instalado pasa
  assert.ok(f('bash scripts/ci/run-base-controls.sh approve --root x\r\n'));
  assert.strictEqual(f('bash D:/casa/.tycon/harness/scripts/ci/run-base-controls.sh approve --root x\r\n'), null);
  // otro guion de firma, u otro subcomando del mismo guion, no le toca
  assert.strictEqual(f('node scripts/ci/marker.js approve --root x'), null);
  // sin el guion en el instalado, no se sabe con qué firmar: decide el resto
  assert.strictEqual(ow.firmaDeControlConGuionDeCopia('bash scripts/ci/run-base-controls.sh approve --root x', { ...o, existe: () => false }), null);
});

// El guion de los controles de la base va ejecutable en el repo: el instalador copia el permiso, y la forma directa corre
test('T2 RunBaseControls_IsExecutableInTheTree @fila-263', { skip: process.platform === 'win32' }, () => {
  const r = spawnSync('git', ['-C', RAIZ, 'ls-files', '-s', 'scripts/ci/run-base-controls.sh'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) { fs.accessSync(CONTROLES, fs.constants.X_OK); return; }
  assert.match(r.stdout, /^100755 /, 'el modo en git es ejecutable');
});

// A315 · 🔴 rojo: una firma sobre un archivo que pidió OTRA sesión, corrida sin --for-session (la coordinadora repite el
//    comando de la fila tal cual), dejaba la constancia a nombre de quien la corre y salía en verde: la escritura de la
//    sesión dueña no la encontraba y el click del dueño se gastaba para nada. Ahora el freno la niega antes de pedir nada,
//    con el comando correcto, y el guion hace lo mismo si llega a correr.
test('A315 SignFile_PedidoDeOtraSesion_SinForSession_NiegaConElComandoCorrecto', (t) => {
  const archivo = '/r/.advisors/dod-runtime/8.203-recorrido.md';
  const cmd = SIGN_FILE('ALLOW_DOD_EVIDENCE_WRITE', archivo);
  const casa = casaDeLista(t);
  const fila = sl.anotarFirma({ casa, firma: 'escape:ALLOW_DOD_EVIDENCE_WRITE', titulo: 'escribir a mano la evidencia', sesion: 'ses-a', destino: 'ses-a',
    comando: cmd, palabras: ow.canonica(cmd), cwd: '/r', ahora: AHORA - 600000 });
  const pedirComo = (sid, c) => ow.decidir({ plataforma: 'darwin', evento: evento(c, { session_id: sid, cwd: '/r' }), escapes: [], arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA,
    delegacion: SIN_DELEGACION, tramite: SIN_TRAMITE, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, lista: SIN_PERFIL(casa) });
  const coord = pedirComo('ses-coord', cmd);
  assert.strictEqual(coord.decision, 'deny', JSON.stringify(coord));
  assert.match(coord.texto, /es de la sesión ses-a/, coord.texto);
  assert.ok(coord.texto.includes(fila.id), 'nombra el renglón');
  assert.match(coord.texto, /--for-session ses-a/, 'da el comando correcto');
  assert.strictEqual(coord.cuadro, undefined, 'sin cuadro: no hay click que gastar');
  assert.strictEqual(vigentes(casa).length, 0, 'no pide la ventana');
  // con --for-session, o corrida por la sesión dueña, sigue como siempre
  for (const [sid, c] of [['ses-coord', `${cmd} --for-session ses-a`], ['ses-a', cmd]]) {
    const r = pedirComo(sid, c);
    assert.doesNotMatch(String(r.texto || ''), /es de la sesión ses-a/, `${sid}: ${c}`);
  }
  // otro archivo, sin fila de nadie: tampoco
  assert.doesNotMatch(String(pedirComo('ses-coord', SIGN_FILE('ALLOW_DOD_EVIDENCE_WRITE', '/r/otro.md')).texto || ''), /es de la sesión/);
  // el mismo control, para el guion: quién es la dueña del pedido
  assert.deepStrictEqual(ow.pedidoDeOtraSesion({ firma: 'escape:ALLOW_DOD_EVIDENCE_WRITE', palabras: ow.canonica(cmd), cwd: '/r', casa, sesion: 'ses-coord', lista: SIN_PERFIL(casa), ahora: AHORA }),
    { destino: 'ses-a', id: fila.id });
  assert.strictEqual(ow.pedidoDeOtraSesion({ firma: 'escape:ALLOW_DOD_EVIDENCE_WRITE', palabras: ow.canonica(cmd), cwd: '/r', casa, sesion: 'ses-a', lista: SIN_PERFIL(casa), ahora: AHORA }), null);
});

// A315 · 🔴 rojo: el mismo pedido, con el guion corriendo (sin el freno delante): salía a pedir la firma a nombre de la
//    coordinadora. Ahora sale 2 antes de pedir nada, con el comando correcto, y no deja constancia.
test('A315b SignFile_Guion_PedidoDeOtraSesion_SinForSession_Sale2', (t) => {
  const archivo = '/r/.advisors/dod-runtime/8.203-recorrido.md';
  const cmd = SIGN_FILE('ALLOW_DOD_EVIDENCE_WRITE', archivo);
  const casa = casaDeLista(t);
  const fila = sl.anotarFirma({ casa, firma: 'escape:ALLOW_DOD_EVIDENCE_WRITE', titulo: 'escribir a mano la evidencia', sesion: 'ses-a', destino: 'ses-a',
    comando: cmd, palabras: ow.canonica(cmd), cwd: '/r', ahora: Date.now() - 60000 });
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: 'ses-coord' };
  for (const k of ['TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  const r = spawnSync(process.execPath, [MARKER, 'sign-file', 'ALLOW_DOD_EVIDENCE_WRITE', archivo], { input: '', encoding: 'utf8', env, cwd: casa });
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /es de la sesión ses-a/, r.stderr);
  assert.ok(r.stderr.includes(fila.id), 'nombra el renglón');
  assert.strictEqual(constanciasVigentes(casa).length, 0, 'no deja constancia');
});

// A315 · el pase adversarial: con una fila propia y otra ajena para la misma firma y el mismo archivo, la sesión dueña
//    de la suya no se niega. Y con dos ajenas, el aviso nombra siempre la misma, sea cual sea el orden de la lista.
test('A315c PedidoDeOtraSesion_ConFilaPropia_NoNiega_YConDosAjenas_Determinista', (t) => {
  const archivo = '/r/.advisors/dod-runtime/8.203-recorrido.md';
  const firma = 'escape:ALLOW_DOD_EVIDENCE_WRITE';
  const cmd = SIGN_FILE('ALLOW_DOD_EVIDENCE_WRITE', archivo);
  const casa = casaDeLista(t);
  const sesionViva = (sid) => fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name: sid, status: 'idle', cwd: '/r' }));
  sesionViva('ses-b');
  const anotar = (destino, ahora) => sl.anotarFirma({ casa, firma, titulo: 'evidencia a mano', sesion: destino, destino, comando: cmd, palabras: ow.canonica(cmd), cwd: '/r', ahora });
  const filaA = anotar('ses-a', AHORA - 600000);
  const filaB = anotar('ses-b', AHORA - 300000);
  const pregunta = (sesion) => ow.pedidoDeOtraSesion({ firma, palabras: ow.canonica(cmd), cwd: '/r', casa, sesion, lista: SIN_PERFIL(casa), ahora: AHORA });
  assert.strictEqual(pregunta('ses-a'), null, 'ses-a tiene su fila: su comando le sirve');
  assert.strictEqual(pregunta('ses-b'), null, 'ses-b también');
  const antes = pregunta('ses-coord');
  // la lista al revés: el aviso nombra la misma fila
  fs.writeFileSync(sl.archivo(casa), JSON.stringify(renglones(casa).slice().reverse()));
  assert.deepStrictEqual(pregunta('ses-coord'), antes, 'no depende del orden de la lista');
  assert.ok([filaA.id, filaB.id].includes(antes.id), JSON.stringify(antes));
  assert.deepStrictEqual(antes, { destino: 'ses-a', id: filaA.id }, 'la más vieja');
});

// «~» en --root (#2518, la MacBook): el freno arma el cuadro leyendo el comando tal como está escrito, y ese «~» no es
// una carpeta. Se niega antes del cuadro, con la ruta absoluta que va. 🔴 Falla con: negar por «spawnSync bash ENOENT»,
// que no dice qué pasa, o mostrar un cuadro que no puede decir qué se firma.
test('OwnerWindow_RootWithTilde_DeniedBeforeTheBoxWithTheAbsolutePath', (t) => {
  const command = (root, out = '.github/control-changes/') => `bash ${CONTROLES} approve --root ${root} --base main --range main...HEAD --out ${out} --expect ${'a'.repeat(64)}`;
  for (const [root, own] of [["'~/repo'", 'repo'], ['~/repo', 'repo'], ['~', ''], ["'~\\repo'", 'repo'], ['~otra/repo', null]]) {
    const home = casaNueva(t);
    const r = pedirSinVentana(home, command(root), { evento: { cwd: process.cwd() } });
    assert.strictEqual(r.decision, 'deny', `${root}: ${r.texto}`);
    assert.match(r.texto, /^.*--root .* empieza con «~»/, root);
    if (own !== null) assert.ok(r.texto.includes(`(${path.join(home, own)})`), `${root}: la ruta absoluta de la cuenta: ${r.texto}`);
    else assert.doesNotMatch(r.texto, /escribí la ruta absoluta \(/, `${root}: la carpeta de otra cuenta no se adivina`);
    assert.doesNotMatch(r.texto, /ENOENT/, root);
    assert.ok(!r.cuadro, `${root}: sin cuadro`);
    assert.strictEqual(vigentes(home).length, 0, root);
  }
  // un «~» en --out llevaría la constancia a una carpeta «~» del repo, que la CI no mira
  const out = pedirSinVentana(casaNueva(t), command('/r', "'~/x/'"), { evento: { cwd: process.cwd() } });
  assert.match(out.texto, /--out .* empieza con «~»/);
  // un «~» que no está al principio no es la carpeta de una cuenta: no se niega por eso
  for (const root of ['/r/~x', './~x']) {
    const r = pedirSinVentana(casaNueva(t), command(root), { evento: { cwd: process.cwd() } });
    assert.doesNotMatch(String(r.texto), /empieza con «~»/, root);
  }
});

test('Windows_RootWithTilde_DeniedBeforeTheBox', (t) => {
  const home = casaNueva(t);
  const cmd = `node ${shellPath(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls-window.js'))} approve --root ~\\repo --base main --range main...HEAD --out .github/control-changes/ --expect ${'a'.repeat(64)}`;
  const r = pedirWin(home, cmd, { aprobaciones: conClick() });
  assert.strictEqual(r.decision, 'deny', r.texto);
  // sin comillas, la consola (bash) se come la barra de «~\\repo»: el freno lee lo mismo que va a correr
  assert.match(r.texto, /--root ~repo empieza con «~»/);
  assert.ok(!r.cuadro, 'sin cuadro');
  assert.strictEqual(vigentes(home).length, 0);
});

// ── la refirma tras traer main y el cambio de control, con el mismo comando ─────────────────────────────────────────────────────────────────
const T700_CMD = `bash ${CONTROLES} approve --root /r --base main --file a.yml --out .tycon/control-changes/ --for-session ses-a`;
const T700_WIN = `node ${shellPath(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls-window.js'))} approve --root /r --base main --file a.yml --out .tycon/control-changes/ --for-session ses-a`;
const noClassT700 = () => null;
const refreshT700 = () => ({ clase: 'refresh-after-main', refirma_de: 'h'.repeat(64) });
// el sí de la persona al cuadro con ese sello, y a ningún otro
const yesToSeal = (seal, { via = 'click', spent = [] } = {}) => ({
  buscar: (o) => (o.cuadro && o.cuadro.sello === seal ? { ok: true, aprobacion: W_APROBADA, via } : { ok: false, motivo: 'la aprobación es de otro cuadro' }),
  consumir: (c, a) => { spent.push(a.id); return { ok: true }; }, devolver: () => {}, coordinadoraConfirmada: () => null });
const noYes = yesToSeal(null);
const askT700 = (home, cmd, o = {}) => ow.decidir({ plataforma: 'darwin', evento: evento(cmd, { ...DE_LA_COORD, permission_mode: 'bypassPermissions', cwd: process.cwd() }),
  escapes: [], arbol: arbolDelFreno(), pid: 201, casa: home, ahora: o.ahora || AHORA, delegacion: SIN_DELEGACION, tramite: SIN_TRAMITE,
  clasificar: o.clasificar, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones: o.aprobaciones });
// el sello del cuadro que el freno le muestra a la persona para ese comando y esa clase
const sealT700 = (t, cmd, clasificar) => {
  const r = askT700(casaNueva(t), cmd, { clasificar, aprobaciones: noYes });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(r.cuadro && r.cuadro.sello, 'el freno muestra un cuadro');
  return r.cuadro.sello;
};

// 🔴 Falla con (T-949): la refirma tras traer main que todavía pide algo. Con la clase «refirma» el freno no pide nada,
// haya o no un click anotado; sin clase sigue siendo un cambio de control, con su cuadro. En Windows, lo mismo.
test('T-949 OwnerWindow_Refirma_NoPideNada_ElCambioDeControlSigueConSuCuadro', (t) => {
  const seal = sealT700(t, T700_CMD, noClassT700);
  assert.match(seal, /control-change/);
  for (const aprobaciones of [noYes, yesToSeal(seal)]) {
    const home = casaNueva(t);
    const r = askT700(home, T700_CMD, { clasificar: refreshT700, aprobaciones });
    assert.deepStrictEqual([r.decision, r.firmas], ['none', []], r.texto);
    assert.strictEqual(vigentes(home).length, 0, 'sin registro');
  }
  const askWin = (home, clasificar, aprobaciones) => ow.decidir({ plataforma: 'win32', evento: evento(T700_WIN, { ...DE_LA_COORD, cwd: process.cwd() }), escapes: [],
    arbol: arbolFrenoWin(), pid: 202, casa: home, ahora: AHORA, delegacion: () => assert.fail('en Windows no se consulta la delegación'), clasificar,
    comprobar: () => null, aprobador: DEL_ARNES, aprobaciones, gitBash: CON_GIT });
  const first = askWin(casaNueva(t), noClassT700, noYes);
  assert.strictEqual(first.decision, 'deny', first.texto);
  assert.ok(first.cuadro && /control-change/.test(first.cuadro.sello), first.texto);
  assert.deepStrictEqual(askWin(casaNueva(t), refreshT700, noYes).decision, 'none');
});

// T-816: en la cuarta vuelta de revisión del plan, el «review» que la sesión se anota a sí misma (sin --for-session, o
// con el suyo) es la vuelta extra y la firma el dueño; el que anota la coordinadora para otra sesión, no. Sin la cuarta
// vuelta pendiente no pide nada.
// 🔴 Falla con: `review-answer --kind plan --choice review` de la propia sesión sin firma en la cuarta vuelta, o una
// firma pedida a la coordinadora que contesta por otra sesión.
test('T-816 ReviewAnswerPlan_CuartaVueltaPropia_PideLaVueltaExtra @fix-T-816', (t) => {
  const casa = casaNueva(t);
  const estado = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(casa);
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  const cmd = (extra = '') => `node ${MARKER} review-answer --kind plan --choice review${extra}`;
  const donde = { casa, sesion: 'ses-a' };
  assert.deepStrictEqual(ow.firmasDelComando(cmd(), null, donde), [], 'sin la cuarta vuelta pendiente no pide firma');
  for (let i = 0; i < 3; i++) fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ name: 'plan-review-launch', story: '9.99', historia: 'story-9.99.md' })}\n`);
  assert.deepStrictEqual(ow.firmasDelComando(cmd(), null, donde), ['extra-round']);
  assert.deepStrictEqual(ow.firmasDelComando(cmd(' --for-session ses-a'), null, donde), ['extra-round'], 'con su propio --for-session también');
  assert.deepStrictEqual(ow.firmasDelComando(cmd(' --for-session ses-b'), null, donde), [], 'la coordinadora que contesta por otra sesión no firma');
  // el cuadro del dueño dice que es la cuarta vuelta del plan, no una vuelta de revisores del código
  const partes = require('../lib/signature-sources.js').partesDe({ firma: 'extra-round', palabras: ['marker', 'review-answer', '--kind', 'plan', '--choice', 'review'], marcador: null });
  assert.match(partes.queHace[0], /cuarta vuelta de la revisión del plan/);
});

test('OwnerWindow_ClickQueYaVolvio_SePierdeAvisado — @fix-T-1315', (t) => {
  // un click vuelve a valer una sola vez: la segunda vez que su pedido vence sin usarse se gasta, y el próximo pedido de
  // firma de esa sesión lo dice, una vez
  const casa = casaNueva(t);
  const dir = ow.carpeta(casa);
  fs.mkdirSync(dir, { recursive: true });
  const aprobacion = 'a'.repeat(64);
  const pedido = (ms) => fs.writeFileSync(path.join(dir, 'manual-test--ses-a--ses-a.json'),
    JSON.stringify({ firma: 'manual-test', destino: 'ses-a', sesion: 'ses-a', via: 'click', aprobacion, ts: new Date(AHORA + ms).toISOString() }));
  pedido(0);
  assert.strictEqual(ow.vencerPedidos(casa, 'ses-a', AHORA + 1000), 1);
  assert.strictEqual(ow.avisoDeClicksPerdidos(casa, 'ses-a', AHORA + 1500), null, 'la primera vez vuelve: no hay nada que avisar');
  pedido(2000);
  assert.strictEqual(ow.vencerPedidos(casa, 'ses-a', AHORA + 3000), 1);
  const aviso = ow.avisoDeClicksPerdidos(casa, 'ses-a', AHORA + 3500);
  assert.match(aviso, /^Una aprobación de la persona se gastó sin firmar nada \(«manual-test»\)/);
  assert.match(aviso, /Decíselo a la persona en una línea: para esa firma hace falta aprobar de nuevo/);
  // a la persona (la ventana que pregunta) se le dice a ella, no a la sesión
  pedido(4000);
  ow.vencerPedidos(casa, 'ses-a', AHORA + 5000);
  assert.match(ow.avisoDeClicksPerdidos(casa, 'ses-a', AHORA + 5500, { paraLaPersona: true }), /^Una aprobación tuya se gastó sin firmar nada .* hace falta aprobar de nuevo\.$/);
  assert.strictEqual(ow.avisoDeClicksPerdidos(casa, 'ses-a', AHORA + 4000), null, 'se dice una vez');
  assert.strictEqual(ow.avisoDeClicksPerdidos(casa, 'ses-b', AHORA + 4000), null, 'otra sesión no tiene nada');
  assert.strictEqual(ow.anotarClickPerdido(casa, '../x', {}), false, 'una sesión con otra forma no se anota');
});

test('Exigir_LaPlataformaQueSePasa_JuzgaElArbolConSusReglas (T-1945)', (t) => {
  // el guion dentro del texto del comando: en Windows, con `/` (lib/shell-path.js)
  const guion = require('./lib/shell-path.js').shellPath(MARKER);
  const cmd = `node ${guion} complete-step approve-plan --for-session ses-a --approved "el plan de 5 pasos"`;
  const argv = [guion, 'complete-step', 'approve-plan', '--for-session', 'ses-a', '--approved', 'el plan de 5 pasos'];
  // el freno arma el pedido con el árbol de Mac y sus reglas; el guion lo verifica con el árbol de Mac y la plataforma dada
  const firmar = (o) => {
    const casa = casaNueva(t);
    const r = ow.decidir({ evento: evento(cmd), escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa, ahora: AHORA, delegacion: SIN_DELEGACION,
      tramite: SIN_TRAMITE, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES });
    assert.strictEqual(r.decision, 'ask', r.texto);
    const e = ow.exigir({ firma: 'plan-approval', argv, pid: 301, arbol: arbolDelGuion(casa, cmd), casa, ahora: AHORA + 60000, propia: 'ses-a', ...o });
    return { e, firmadas: gates(casa).filter((x) => x.name === 'plan-approval-signed') };
  };
  // con la plataforma del árbol firma en cualquier máquina
  const mac = firmar({ plataforma: 'darwin' });
  assert.strictEqual(mac.e.codigo, 0, mac.e.motivo);
  assert.strictEqual(mac.e.via, 'ventana');
  assert.strictEqual(mac.firmadas.length, 1);
  // el mismo árbol de Mac leído con las reglas de Windows no pasa por la ventana, y no firma nada
  const win = firmar({ plataforma: 'win32' });
  assert.notStrictEqual(win.e.codigo, 0, 'un árbol de Mac no tiene la forma de la consola de Windows');
  assert.strictEqual(win.firmadas.length, 0);
  // sin la plataforma, la de la máquina: lo que corre fuera de las pruebas no cambia
  const sin = firmar({});
  assert.strictEqual(sin.e.codigo === 0, process.platform !== 'win32', sin.e.motivo);
});
