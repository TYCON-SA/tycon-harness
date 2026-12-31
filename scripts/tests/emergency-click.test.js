'use strict';
/**
 * emergency-click.test.js — la emergencia (nivel 3) con un click en el cuadro (owner-decisions.js, tipo `emergency`;
 * lib/harness-sign.js `cuadroDeLaEmergencia` y `porLaDecision`). La pregunta empieza diciendo que es una emergencia y qué
 * suspende; al click de la persona deja el mismo permiso que la firma en la terminal, y sin la decisión tomada por el
 * gancho, sin el click o con otro pedido no firma nada. El registro común es un doble: no se firma nada de verdad. Sin
 * red, con casas de prueba.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const od = require('../lib/owner-decisions.js');
const oa = require('../lib/owner-approvals.js');
const ow = require('../lib/owner-window.js');
const hs = require('../lib/harness-sign.js');
const { casaDePrueba } = require('../lib/lab-home.js');

const SES = 'ses-emergencia-1';
// el proceso de la prueba hace de la herramienta: el pase lo busca entre los procesos vivos, como el freno. La lista de
// procesos es de mentira: la de verdad, en Windows, la da un PowerShell, que con la máquina cargada pasa su plazo de 15 s
// (esa lectura la prueba owner-decisions.test.js). `procesos` en null es la lista que no se pudo leer
const HERRAMIENTA = { pid: process.pid, nombre: 'claude' };
let procesos = [{ pid: process.pid, ppid: 1, comando: 'claude', ejecutable: '/usr/local/bin/claude' }];
ow.arbolDeLaPlataforma = () => procesos;
const TS = '2026-12-16T03:00:00.000Z';
const MOTIVO = 'borrar la carpeta de pruebas colgada';
const GUION = path.join(__dirname, '..', 'lib', 'harness-sign.js');

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'emergency-click-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  return casa;
}
// el registro común de mentira: guarda los renglones, como appendSignature
function registro() {
  const renglones = [];
  return { renglones, append: (r) => { renglones.push(r); return { ok: true, path: '/registro/signatures.jsonl' }; } };
}
const numeroDe = (casa, comando) => { const p = hs.pedir({ casa, comando }); assert.equal(p.ok, true, p.error); return p.numero; };
const argsDe = (numero, motivo = MOTIVO) => ['emergency', '--reason', motivo, '--request', numero];
const pedir = (casa, args) => od.pedir({ casa, tipo: 'emergency', args, cwd: casa, sesion: SES });
// el click como lo anota el gancho, y la conversación de la sesión como la escribe Claude Code: quién contestó el cuadro
// (`source`: la persona, o un gancho). El click de una decisión se comprueba con ella, igual que el de una firma
function anotarClick(casa, pregunta, { source = 'user_temporary' } = {}) {
  oa.anotar(casa, { tipo: 'click', sesion: SES, ts: TS, tool_use_id: 't1', pregunta, respuesta: oa.APRUEBA, herramienta: HERRAMIENTA });
  const q = od.cuadroDe(pregunta).questions[0];
  const dir = path.join(casa, '.claude', 'projects', 'proyecto');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${SES}.jsonl`), [
    { type: 'assistant', timestamp: TS, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: { questions: [q] } }] } },
    { type: 'user', timestamp: TS, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      toolUseResult: { questions: [q], answers: { [pregunta]: oa.APRUEBA } }, permissionDecision: { decision: 'accept', source } },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
}
// el gancho del click, con el guion corrido en el proceso: lo mismo que lanza correrElGuion, con su pase y su sesión
function clickConElGuion(casa, r, reg) {
  const corridas = [];
  const avisos = od.alClick({ casa, sesion: SES, salida: { answers: { [r.pregunta]: oa.APRUEBA } }, herramienta: HERRAMIENTA, correr: ({ d }) => {
    const x = hs.porLaDecision({ argv: [GUION, ...d.args], env: { [od.PASE]: d.codigo, CLAUDE_CODE_SESSION_ID: d.sesion }, casa, cwd: d.cwd, append: reg.append, signer: 'el-dev' });
    corridas.push(x);
    return { ok: x.code === 0, status: x.code, salida: x.lines.join('\n') };
  } });
  return { avisos, corridas };
}

test('el cuadro empieza diciendo que es una emergencia, qué suspende y por cuánto; el comando entero va al detalle', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, argsDe(numeroDe(casa, 'rm -rf /tmp/x')));
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.pregunta, /^⚠️ EMERGENCIA \(nivel 3\): suspende el freno de seguridad para este comando: rm -rf \/tmp\/x, una sola vez y por 30 minutos\. Motivo: «borrar la carpeta de pruebas colgada»\./);
  assert.ok(r.pregunta.endsWith(`(decisión ${r.codigo} · sesión ${SES})`));
  const [si, no] = r.cuadro.questions[0].options;
  assert.deepEqual([si.label, no.label], [oa.APRUEBA, oa.NIEGA]);
  assert.match(si.preview, /Comando entero:\nrm -rf \/tmp\/x/);
});

test('la del commit dice que suspende el control del catálogo de producción y en qué repo', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, ['emergency', '--reason', 'el catálogo tiene un servidor de baja', '--commit']);
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.pregunta, /^⚠️ EMERGENCIA \(nivel 3\): suspende el control del catálogo de producción para el próximo commit en .+, una sola vez y por 30 minutos\./);
});

test('un comando con caracteres que no se ven los muestra escritos y lo avisa en la pregunta', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, argsDe(numeroDe(casa, 'rm -rf /tmp/x\nrm -rf ~')));
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.pregunta, /rm -rf \/tmp\/x\\u\{a\}rm -rf ~/);
  assert.match(r.pregunta, /caracteres que no se ven/);
});

test('la pregunta lleva el comando y el motivo enteros; lo que no entra entero no se pregunta', (t) => {
  const casa = casaNueva(t);
  const largo = `echo ${'a'.repeat(300)} ; rm -rf ~`;
  const r = pedir(casa, argsDe(numeroDe(casa, largo)));
  assert.equal(r.ok, true, r.motivo);
  assert.ok(r.pregunta.includes(largo));
  const enorme = pedir(casa, argsDe(numeroDe(casa, `echo ${'a'.repeat(700)} ; rm -rf ~`)));
  assert.equal(enorme.ok, false);
  assert.match(enorme.motivo, /se firma en la terminal/);
  const motivoLargo = pedir(casa, argsDe(numeroDe(casa, 'rm -rf /tmp/z'), 'm'.repeat(400)));
  assert.equal(motivoLargo.ok, false);
  assert.match(motivoLargo.motivo, /acortalo/);
});

test('si el pedido cambió después de la pregunta, el click no firma el comando nuevo', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const n = numeroDe(casa, 'rm -rf /tmp/x');
  const r = pedir(casa, argsDe(n));
  anotarClick(casa, r.pregunta);
  const archivo = path.join(hs.carpetaPedidos(casa), `${n}.json`);
  const p = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  fs.writeFileSync(archivo, JSON.stringify({ ...p, comando: 'rm -rf ~' }));
  const { corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 1);
  assert.match(corridas[0].lines[0], /no es lo que mostró el cuadro/);
  assert.equal(reg.renglones.length, 0);
  assert.equal(hs.permisos(casa).length, 0);
});

test('no se pregunta sin motivo, sin pedido o con los dos, con opciones de más, con un pedido que no está o vencido', (t) => {
  const casa = casaNueva(t);
  const n = numeroDe(casa, 'rm -rf /tmp/x');
  const viejo = hs.pedir({ casa, comando: 'rm -rf /tmp/y', ahora: Date.parse('2020-01-01T00:00:00Z') }).numero;
  for (const [args, motivo] of [
    [['emergency', '--request', n], /pide un motivo/],
    [['emergency', '--reason', '   ', '--request', n], /pide un motivo/],
    [['emergency', '--reason', MOTIVO], /un solo comando/],
    [['emergency', '--reason', MOTIVO, '--request', n, '--commit'], /un solo comando/],
    [['emergency', '--reason', MOTIVO, '--request', n, '--target', 'x'], /sobra «--target»/],
    [argsDe('0badc0de'), /no hay un pedido 0badc0de/],
    [argsDe(viejo), /venció/],
    [['sign', 'emergency', '--reason', MOTIVO, '--request', n], /es el comando harness-sign\.js emergency/],
  ]) {
    const r = pedir(casa, args);
    assert.equal(r.ok, false, args.join(' '));
    assert.match(r.motivo, motivo, args.join(' '));
  }
  assert.equal(fs.existsSync(od.carpeta(casa)), false);
});

test('con el click de la persona deja el mismo permiso que la terminal, anotado como click, y el freno lo gasta una vez', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const r = pedir(casa, argsDe(numeroDe(casa, 'rm -rf /tmp/x')));
  anotarClick(casa, r.pregunta);
  const { avisos, corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 0, corridas[0].lines.join('\n'));
  assert.match(avisos[0], /aplicada con el click de la persona/);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  assert.equal(reg.renglones.length, 1);
  assert.deepEqual([reg.renglones[0].signature, reg.renglones[0].via, reg.renglones[0].target, reg.renglones[0].reason], ['emergency', 'click', 'rm -rf /tmp/x', MOTIVO]);
  assert.equal(hs.permisos(casa).length, 1);
  const { click } = hs.permisos(casa)[0];
  assert.equal(click.decision, r.codigo);
  assert.match(String(click.aprobacion), /^[0-9a-f]{64}$/);
  assert.equal(hs.consumir({ casa, comando: 'rm -rf /tmp/x' }).ok, true);
  assert.equal(hs.consumir({ casa, comando: 'rm -rf /tmp/x' }), null);
});

test('el cuadro de la emergencia que contestó un gancho no deja ningún permiso', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const r = pedir(casa, argsDe(numeroDe(casa, 'rm -rf /tmp/x')));
  anotarClick(casa, r.pregunta, { source: 'hook' });
  const { avisos, corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 1);
  assert.match(corridas[0].lines.join('\n'), /lo contestó un gancho, no la persona/);
  assert.match(avisos[0], /no se aplicó/);
  assert.equal(reg.renglones.length, 0);
  assert.equal(hs.permisos(casa).length, 0);
});

test('si la lista de procesos no se pudo leer, el click no deja ningún permiso y dice por qué', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const r = pedir(casa, argsDe(numeroDe(casa, 'rm -rf /tmp/x')));
  anotarClick(casa, r.pregunta);
  const leidos = procesos;
  t.after(() => { procesos = leidos; });
  procesos = null;
  const { avisos, corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 1);
  assert.match(corridas[0].lines.join('\n'), /no pude leer los procesos de la máquina/);
  assert.match(avisos[0], /no se aplicó/);
  assert.equal(reg.renglones.length, 0);
  assert.equal(hs.permisos(casa).length, 0);
});

test('T-1346: con el gancho cortado después del permiso, la emergencia queda aplicada al salir con 0 y no se firma otra vez', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const args = argsDe(numeroDe(casa, 'rm -rf /tmp/y'));
  const r = pedir(casa, args);
  anotarClick(casa, r.pregunta);
  const cuantos = process.listenerCount('exit');
  // el guion deja el permiso, y el gancho se corta antes de marcarla aplicada
  od.alClick({ casa, sesion: SES, salida: { answers: { [r.pregunta]: oa.APRUEBA } }, herramienta: HERRAMIENTA, correr: ({ d }) => {
    const x = hs.porLaDecision({ argv: [GUION, ...d.args], env: { [od.PASE]: d.codigo, CLAUDE_CODE_SESSION_ID: d.sesion }, casa, cwd: d.cwd, append: reg.append, signer: 'el-dev' });
    assert.equal(x.code, 0, x.lines.join('\n'));
    return { ok: false, status: null, salida: 'el gancho se cortó' };
  } });
  assert.equal(hs.permisos(casa).length, 1);
  assert.equal(process.listenerCount('exit'), cuantos + 1);
  const alSalir = process.listeners('exit').pop();
  process.removeListener('exit', alSalir);
  alSalir(0);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  // y no se vuelve a preguntar: el pedido de la emergencia ya se usó, y la decisión ya no es «no sé si se aplicó»
  assert.equal(pedir(casa, args).ok, false);
  assert.equal(od.estado({ casa, codigo: r.codigo, vivo: () => false }).estado, 'aplicada');
});

test('la del commit, con el click, deja el permiso del próximo commit de ese repo', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const r = pedir(casa, ['emergency', '--reason', 'el catálogo tiene un servidor de baja', '--commit']);
  anotarClick(casa, r.pregunta);
  const { corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 0, corridas[0].lines.join('\n'));
  // stable-data: no crea ningún commit; es el texto que la emergencia del commit anota como destino
  assert.equal(reg.renglones[0].target, 'git commit');
  assert.equal(hs.permisos(casa)[0].repo, fs.realpathSync(casa));
});

test('sin el pase de la decisión no firma: ni con un pase sin click, ni con una decisión que no tomó el gancho', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const args = argsDe(numeroDe(casa, 'rm -rf /tmp/x'));
  const argv = [GUION, ...args];
  const sinPase = hs.porLaDecision({ argv, env: { CLAUDE_CODE_SESSION_ID: SES }, casa, cwd: casa, append: reg.append });
  assert.equal(sinPase.code, 2);
  assert.match(sinPase.lines[0], /sólo con el click de la persona/);
  const r = pedir(casa, args);
  // la decisión pedida pero no tomada por el gancho: el pase con su código no alcanza
  const sinTomar = hs.porLaDecision({ argv, env: { [od.PASE]: r.codigo, CLAUDE_CODE_SESSION_ID: SES }, casa, cwd: casa, append: reg.append });
  assert.equal(sinTomar.code, 1);
  assert.match(sinTomar.lines[0], /no la tomó el gancho/);
  // tomada, pero sin el click de la persona anotado por el gancho
  const { corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 1);
  assert.match(corridas[0].lines[0], /no hay un click de la persona/);
  assert.equal(reg.renglones.length, 0);
  assert.equal(hs.permisos(casa).length, 0);
});

test('si el pedido se usó entre la pregunta y el click (la terminal firmó antes), el click no deja otro permiso', (t) => {
  const casa = casaNueva(t);
  const reg = registro();
  const n = numeroDe(casa, 'rm -rf /tmp/x');
  const r = pedir(casa, argsDe(n));
  anotarClick(casa, r.pregunta);
  fs.renameSync(path.join(hs.carpetaPedidos(casa), `${n}.json`), path.join(hs.carpetaPedidos(casa), `${n}.json.usado-1`));
  const { corridas } = clickConElGuion(casa, r, reg);
  assert.equal(corridas[0].code, 1);
  assert.match(corridas[0].lines[0], /no hay un pedido/);
  assert.equal(reg.renglones.length, 0);
  assert.equal(hs.permisos(casa).length, 0);
});

test('el guion de la decisión se lanza por su ruta y, sin el pase, sale 2 sin escribir nada', (t) => {
  assert.equal(od.TIPOS.emergency.ruta, GUION);
  const casa = casaDePrueba('emergency-click');
  t.after(casa.limpiar);
  const env = { ...casa.env };
  delete env[od.PASE];
  const r = spawnSync(process.execPath, [GUION, 'emergency', '--reason', MOTIVO, '--commit'], { cwd: casa.repos, env, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /sólo con el click de la persona/);
  assert.deepEqual(fs.readdirSync(casa.home), []);
});
