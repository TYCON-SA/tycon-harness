'use strict';
/**
 * critical-waiver.test.js — un crítico lo decide una persona.
 *
 * El agente que implementa no se exime solo de un CRITICAL: `write-findings` no escribe un CRITICAL `waived` sin su
 * constancia, y la constancia la deja `marker.js waive-critical` sólo con el ok del dev escrito en la conversación,
 * con ese ok reenviado por la sesión que declara la organización, o por la terminal. Lo mismo para las firmas de los
 * criterios que no se pueden probar en vivo (`runtime-waiver`). Y el humo dice contra qué corrió, también en un repo
 * sin commits.
 *
 * Todo corre los comandos de verdad contra un HOME y un repo de juguete. 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const { inHarnessCopy } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'harness-copy.js'));
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const SMOKE = path.join(SCRIPTS, 'smoke-run.sh');
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
const { samePath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'path-forms.js'));
const EN_WINDOWS = process.platform === 'win32';
// el ok dice que exime el crítico que se le mostró, nombrándolo: un «eximilo» suelto no alcanza (critical-shown.test.js)
const CITA = 'ok, eximo DODRT-C9: es un falso positivo del humo';
// las horas de la conversación, después del arranque de la corrida (antes no valen: una frase vieja no aprueba nada)
// stable-data: el marcador anota su arranque con el reloj real; la conversación tiene que quedar después, cuando sea
const T = (seg) => new Date(Date.now() + 60000 + seg * 1000).toISOString();

function tmp(prefijo) { return fs.mkdtempSync(path.join(os.tmpdir(), prefijo)); }
const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-10-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-19T12:00:00Z' };
function gitEn(repo) {
  return (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV });
}

// Un repo con una story y un marcador en el paso 6, una HOME propia y la conversación de la sesión.
function laboratorio({ perfil = null, conversacion = [] } = {}) {
  const base = tmp('cw-');
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(home);
  const git = gitEn(repo);
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  const story = path.join(repo, 'specs', 'story-9.91-juguete.md');
  fs.writeFileSync(story, ['---', 'story: "9.91"', 'title: "juguete"', 'status: in-progress', 'files_to_modify:', '  - README.md', '---', '', '# Story 9.91', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const sid = 's-cw';
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_PROFILE: '0' };
  delete env.TYCON_HOME;
  if (perfil) {
    const p = path.join(base, 'team-profile.json');
    fs.writeFileSync(p, JSON.stringify(perfil));
    env.TYCON_PROFILE = p;
  }
  escribirConversacion(home, sid, conversacion);
  // la firma del dueño se da en la ventana de permiso; acá se da por pasada (window-passed.js), salvo `ventana: false`
  const marker = (args, { ventana = true, delegadaPor } = {}) => spawnSync(process.execPath, [MARKER, ...args], { cwd: repo, encoding: 'utf8', env: ventana ? conVentana(env, { delegadaPor }) : env, detached: true });
  const set = marker(['set', JSON.stringify({ storyId: '9.91', storyPath: story, repoPath: repo })]);
  assert.equal(set.status, 0, set.stderr);
  const runDir = require(PIPELINE).resolveRunDir(repo, '9.91', true, story);
  const writeFindings = (lista) => {
    const f = path.join(base, `findings-${Date.now()}-${Math.random()}.json`);
    fs.writeFileSync(f, JSON.stringify(lista));
    return spawnSync(process.execPath, [PIPELINE, 'write-findings', '--story', story, '--repo', repo, '--findings', f], { cwd: repo, encoding: 'utf8', env, detached: true });
  };
  return { base, repo, home, story, sid, env, marker, runDir, writeFindings, conversar: (regs) => escribirConversacion(home, sid, regs) };
}
function escribirConversacion(home, sid, registros) {
  const dir = path.join(home, '.claude', 'projects', '-repo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), registros.map((r) => JSON.stringify(r)).join('\n') + (registros.length ? '\n' : ''));
}
const delDev = (texto, ts = T(1)) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: texto } });
const delAgente = (texto) => ({ type: 'assistant', timestamp: T(0), message: { role: 'assistant', content: [{ type: 'text', text: texto }] } });
// como lo guarda Claude Code: la marca `origin` (peer, con el nombre y el cuerpo) y `promptSource: system`
// (con el número del mensaje, `msg_id`, que figura en el registro de la sesión que lo mandó)
const deOtraSesion = (nombre, texto, ts = T(5), msgId = 'm-1') => ({
  ...delDev(`Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/x.sock" from-name="${nombre}" from-mode="bypass">\n${texto}\n</cross-session-message>`, ts),
  isMeta: true, promptSource: 'system', origin: { kind: 'peer', from: 'uds:/tmp/x.sock', name: nombre, msg_id: msgId, body: texto },
});
// la sesión designada en la máquina: su conversación (la frase del dev y el resultado de cada envío, con su número) y el
// renglón de la designación en el gates.log
const FRASE = 'Esta sesión es la coordinadora';
function designarCoordinadora(home, { sid = 's-coord', enviados = ['m-1'], frase = FRASE } = {}) {
  escribirConversacion(home, sid, [delDev(frase, T(-50)), ...enviados.map((id) => ({ type: 'user', timestamp: T(4), toolUseResult: { success: true, msg_id: id },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'enviado' }] } }))]);
  const st = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
  fs.mkdirSync(st, { recursive: true });
  fs.appendFileSync(path.join(st, 'gates.log'), JSON.stringify({ name: 'relay-designation', status: 'ok', sesion: sid, rol: 'coordinadora', quien: 'Dev de Prueba', cita: frase, ts: T(-49) }) + '\n');
}

const CRITICO = { rule_id: 'DODRT-C9', severity: 'CRITICAL', advisor: 'orquestador', file: '.advisors/dod-runtime/9.91-smoke.md', disposition: 'waived', reason: 'repo sin commits' };
const lineas = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
/** La firma de la exención en el registro común. */
const firmaDeLaExencion = (estado) => require(path.join(RAIZ, 'scripts', 'lib', 'signature-log.js')).firmas(estado).firmas.map((f) => f.renglon).find((g) => g.name === 'critical-waiver-signed');
// como en Claude Code: antes del comando corre la puerta Bash, que le muestra el crítico a la persona. Corre desde una
// copia propia del arnés, igual que el guion que nombra el comando: el freno reconoce un guion del arnés según el estado
// de git del clon
const waive = (lab, extra, opts) => {
  const args = ['waive-critical', '--rule', CRITICO.rule_id, '--file', CRITICO.file, '--reason', 'falso positivo del humo', ...extra];
  spawnSync(process.execPath, [inHarnessCopy(path.join(SCRIPTS, 'on-bash-write-gate.js'))], {
    cwd: lab.repo, encoding: 'utf8', env: lab.env,
    input: JSON.stringify({ session_id: lab.sid, tool_name: 'Bash', cwd: lab.repo, tool_input: { command: inHarnessCopy(`node ${MARKER} ${args.map((a) => `'${String(a).replace(/'/g, `'\\''`)}'`).join(' ')}`) } }),
  });
  return lab.marker(args, opts);
};

test('DesignateRelay_FraseDelDev_DesignaEstaSesion — la coordinadora se designa con la frase del dev, juzgada por sí misma (no se busca en la conversación)', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const home = tmp('cw-designa-');
  const arnes = tmp('cw-designa-arnes-');
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const env = { HOME: home, CLAUDE_CODE_SESSION_ID: 's-coord', TYCON_PROFILE: '0' };
  const designa = (registros, extra = {}) => {
    escribirConversacion(home, 's-coord', registros);
    return cw.designar({ approvedBy: 'Dev de Prueba', quote: FRASE, env, home, arnes, ...extra });
  };
  const r = designa([delDev(FRASE)]);
  assert.equal(r.ok, true, r.motivo);
  assert.deepEqual([r.entrada.sesion, r.entrada.rol, r.entrada.quien], ['s-coord', 'coordinadora', 'Dev de Prueba']);
  // tiene que nombrar el rol, decir que es esta sesión y no negarlo
  const sinRol = designa([delDev('Esta sesión es la que manda')], { quote: 'Esta sesión es la que manda' });
  assert.match(sinRol.motivo, /no nombra el rol/);
  assert.equal(designa([delDev('La coordinadora es otra')], { quote: 'La coordinadora es otra' }).ok, false);
  assert.equal(designa([delDev('Esta sesión ya no es la coordinadora')], { quote: 'Esta sesión ya no es la coordinadora' }).ok, false);
  // la cita misma tiene que designar: un trozo laxo de un mensaje que sí nombra el rol no alcanza, ni una pregunta
  const laxo = 'En esta sesión implementá lo que pida la coordinadora';
  assert.equal(designa([delDev(laxo)], { quote: 'implementá lo que pida' }).ok, false);
  assert.match(designa([delDev('¿Esta sesión es la coordinadora?')], { quote: '¿Esta sesión es la coordinadora?' }).motivo, /pregunta/);
  // la frase sin tildes, o con la tilde partida por la terminal, designa igual
  for (const f of ['Esta sesion es la coordinadora', 'Esta sesiÃ³n es la coordinadora']) assert.equal(designa([delDev(f)], { quote: f }).ok, true, f);
  // quien aprueba es una persona, no el agente
  assert.equal(designa([delDev(FRASE)], { approvedBy: 'orquestador' }).ok, false);
  // sin la clave en el perfil del árbol, designa con el rol de fábrica: ordena y no firma
  const sinClave = tmp('cw-designa-sin-');
  fs.writeFileSync(path.join(sinClave, 'team-profile.json'), JSON.stringify({}));
  const sinPerfil = designa([delDev(FRASE)], { arnes: sinClave });
  assert.equal(sinPerfil.ok, true, sinPerfil.motivo);
  assert.equal(sinPerfil.entrada.rol, 'coordinadora');
  // la última designación anotada reemplaza a la anterior; un renglón roto no tapa a los demás
  assert.equal(cw.designacionVigente({ home }), null);
  designarCoordinadora(home, { sid: 's-vieja' });
  const st = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
  fs.appendFileSync(path.join(st, 'gates.log'), '{"name":"relay-designation",roto\n');
  designarCoordinadora(home, { sid: 's-nueva' });
  assert.equal(cw.designacionVigente({ home }).sesion, 's-nueva');
  // por el comando, sin la frase: pide el click del dueño; la ventana no lo firma, y no designa
  const lab = laboratorio();
  const cmd = lab.marker(['designate-relay', '--approved-by', 'Dev de Prueba']);
  assert.notEqual(cmd.status, 0);
  assert.match(cmd.stderr, /no se nombró a la coordinadora/);
});

// 🔴 Falla con: una designación por click que se descarta por no traer frase.
test('DesignacionVigente_ClickDesignation_IsReturned (T5) @story-8.207 @ac-3', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const home = tmp('cw-click-');
  const st = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
  fs.mkdirSync(st, { recursive: true });
  fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ name: 'relay-designation', status: 'ok', ts: T(-10), sesion: 's-click', rol: 'coordinadora', quien: 'el dueño', via: 'click' })}\n`);
  const d = cw.designacionVigente({ home });
  assert.deepStrictEqual([d.sesion, d.via, d.cita], ['s-click', 'click', null]);
  // ni via ni cita: un renglón que no dice cómo se designó no vale
  fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ name: 'relay-designation', status: 'ok', ts: T(-5), sesion: 's-rara', rol: 'coordinadora' })}\n`);
  assert.strictEqual(cw.designacionVigente({ home }).sesion, 's-click');
  // la retirada deja la máquina sin coordinadora
  fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ name: 'relay-designation', status: 'retirada', ts: T(-1), sesion: 's-click', rol: 'coordinadora', via: 'click' })}\n`);
  assert.strictEqual(cw.designacionVigente({ home }), null);
});

// ── T-531: owner-wait pregunta quién coordina cada 2 s y la oficina en cada foto; el registro pesa decenas de MB ──
// Los bytes que lee una llamada: se cuentan en fs.readSync y fs.readFileSync, las dos formas de leer el registro.
function bytesLeidos(fn) {
  const { readSync, readFileSync } = fs;
  let n = 0;
  fs.readSync = function (...a) { const k = readSync.apply(this, a); n += k; return k; };
  fs.readFileSync = function (...a) { const r = readFileSync.apply(this, a); n += Buffer.byteLength(r); return r; };
  try { return { valor: fn(), bytes: n }; } finally { fs.readSync = readSync; fs.readFileSync = readFileSync; }
}
const designa = (sesion, ts) => ({ name: 'relay-designation', status: 'ok', ts, sesion, rol: 'coordinadora', quien: 'el dueño', via: 'click' });
// la vigente leyendo el registro entero desde cero, como antes: lo que tiene que dar la lectura por partes
function vigenteDesdeCero(cw, log) { return cw.vigenteDe(cw.plegarRenglones(cw.estadoInicial(), fs.readFileSync(log, 'utf8'))); }
function registroGrande(prefijo, renglones) {
  const dir = tmp(prefijo);
  const relleno = `${JSON.stringify({ ts: T(-100), name: 'atdd-commit', status: 'ok', reason: 'x'.repeat(180) })}\n`;
  fs.writeFileSync(path.join(dir, 'gates.log'), relleno.repeat(renglones));
  return { dir, log: path.join(dir, 'gates.log') };
}

// 🔴 Falla con: cada pregunta lee el registro entero (con 36 MB, owner-wait gastaba el 15 % del procesador y 300 MB).
test('DesignacionVigente_RegistroQueCrece_LeeSoloLoAgregado @T-531', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const { dir, log } = registroGrande('cw-crece-', 20000);
  const d = designa('s-coord', T(-10));
  fs.appendFileSync(log, `${JSON.stringify(d)}\n`);
  const primera = bytesLeidos(() => cw.designacionVigente({ dir }));
  assert.equal(primera.valor.sesion, 's-coord');
  assert.ok(primera.bytes >= fs.statSync(log).size, 'la primera vez lee el registro entero');
  // el dueño confirma y el registro sigue creciendo: cada pregunta lee lo agregado, no los 4 MB de antes
  fs.appendFileSync(log, `${JSON.stringify(cw.confirmationRecord(cw.designacionVigente({ dir }), T(-5)))}\n`);
  for (let i = 0; i < 5; i++) {
    fs.appendFileSync(log, `${JSON.stringify({ ts: T(i), name: 'story-gate', status: 'ok' })}\n`);
    const otra = bytesLeidos(() => cw.designacionConfirmada({ dir }));
    assert.ok(otra.bytes < 4096, `una pregunta con el registro crecido leyó ${otra.bytes} bytes`);
    assert.equal(otra.valor.sesion, 's-coord', 'la confirmación agregada cuenta');
  }
  assert.deepStrictEqual(cw.designacionVigente({ dir }), vigenteDesdeCero(cw, log));
});

// 🔴 Falla con: un renglón a medio escribir que se pliega dos veces (la designación repetida borra su confirmación).
test('DesignacionVigente_RenglonAMedioEscribir_SePliegaUnaVez @T-531', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const { dir, log } = registroGrande('cw-medio-', 10);
  const d = designa('s-coord', T(-10));
  fs.appendFileSync(log, `${JSON.stringify(d)}\n`);
  const linea = JSON.stringify(cw.confirmationRecord(cw.designacionVigente({ dir }), T(-5)));
  // la confirmación llega en dos escrituras: con la mitad todavía no confirma
  fs.appendFileSync(log, linea.slice(0, 40));
  assert.equal(cw.designacionConfirmada({ dir }), null);
  fs.appendFileSync(log, `${linea.slice(40)}\n`);
  assert.equal(cw.designacionConfirmada({ dir }).sesion, 's-coord');
  // un renglón completo sin fin de renglón se lee, como antes, y se vuelve a leer una sola vez cuando se completa
  fs.appendFileSync(log, JSON.stringify(designa('s-otra', T(-3))));
  assert.equal(cw.designacionVigente({ dir }).pendiente.sesion, 's-otra');
  fs.appendFileSync(log, '\n');
  const v = cw.designacionVigente({ dir });
  assert.deepStrictEqual([v.sesion, v.pendiente.sesion], ['s-coord', 's-otra']);
  assert.deepStrictEqual(v, vigenteDesdeCero(cw, log));
});

// 🔴 Falla con: lo recordado de un registro que se reescribió (vaciado, reemplazado, cambiado más arriba) sigue valiendo.
test('DesignacionVigente_RegistroReescrito_SeLeeEntero @T-531', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const { dir, log } = registroGrande('cw-reescrito-', 50);
  fs.appendFileSync(log, `${JSON.stringify(designa('s-vieja', T(-10)))}\n`);
  assert.equal(cw.designacionVigente({ dir }).sesion, 's-vieja');
  // reescrito en el mismo archivo, más largo, con otra designación más arriba
  fs.writeFileSync(log, `${JSON.stringify(designa('s-nueva', T(-9)))}\n${fs.readFileSync(log, 'utf8').replace('s-vieja', 's-otra')}`);
  assert.deepStrictEqual(cw.designacionVigente({ dir }), vigenteDesdeCero(cw, log));
  assert.equal(cw.designacionVigente({ dir }).sesion, 's-otra');
  // vaciado y escrito de nuevo, más corto
  fs.writeFileSync(log, `${JSON.stringify(designa('s-corta', T(-8)))}\n`);
  assert.equal(cw.designacionVigente({ dir }).sesion, 's-corta');
  // reemplazado por otro archivo (escritura atómica)
  fs.writeFileSync(`${log}.tmp`, `${JSON.stringify(designa('s-renombre', T(-7)))}\n`);
  fs.renameSync(`${log}.tmp`, log);
  assert.equal(cw.designacionVigente({ dir }).sesion, 's-renombre');
  // borrar gates.log ya no saca a nadie: la designación vive en el registro común. Borrados los dos, nadie coordina
  fs.rmSync(log);
  assert.equal(cw.designacionVigente({ dir }).sesion, 's-renombre');
  require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'common-log.js')).emptyRecords(dir);
  assert.equal(cw.designacionVigente({ dir }), null);
});

// 🔴 Falla con: la pregunta de cada 2 s devuelve el estado guardado y quien lo cambia cambia el de la próxima.
test('DesignacionVigente_LoDevueltoNoTocaLoGuardado @T-531', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const { dir, log } = registroGrande('cw-copia-', 5);
  fs.appendFileSync(log, `${JSON.stringify(designa('s-coord', T(-10)))}\n`);
  const v = cw.designacionVigente({ dir });
  v.sesion = 'cambiada';
  assert.equal(cw.ultimaDesignacion({ dir }).sesion, 's-coord');
});

// 🔴 Falla con: la frase de respaldo que cambia de forma o pide el click que no usa.
test('DesignateRelay_WithQuote_SameAsToday (T19) @story-8.207 @ac-14', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  const arnes = tmp('cw-designa-arnes-');
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const r = cw.designar({ approvedBy: 'Dev de Prueba', quote: FRASE, env: { CLAUDE_CODE_SESSION_ID: 's-frase', TYCON_PROFILE: '0' }, home: tmp('cw-h-'), arnes });
  assert.strictEqual(r.ok, true, r.motivo);
  assert.strictEqual(r.entrada.cita, FRASE);
  // con la frase, el freno no pide el click de nombrar: la confirmación sigue siendo confirm-designation, con sus vías
  assert.deepStrictEqual([...ow.firmasDelComando(`node ${MARKER} designate-relay --approved-by 'Dev de Prueba' --quote '${FRASE}'`)], []);
  const conf = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'signatures.js')).SIGNATURES.find((s) => s.id === 'designation-confirm');
  assert.deepStrictEqual([conf.otherSession, !!conf.soloClick, conf.command], ['no', false, 'delegated-signing.js confirm-designation']);
});

test('JuezDesignacion_TildesYFormasNaturales — la frase vale sin tildes, en mayúsculas, con la tilde partida por la terminal y en sus formas naturales; la negación y la pregunta siguen frenando', () => {
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const juez = cw.juezDesignacion('coordinadora');
  const valen = [
    'Esta sesion es la coordinadora', 'ESTA SESIÓN ES LA COORDINADORA.', '¡Esta sesión es la Coordinadora!',
    'Esta sesión es la coordinadora',   // la tilde aparte de su letra
    'Esta sesiÃ³n es la coordinadora',        // UTF-8 leído como Latin-1
    'Esta es la coordinadora', 'Tú eres la coordinadora', 'Eres la coordinadora', 'Sós la coordinadora',
    'Te designo coordinadora', 'Quiero que seas la coordinadora', 'Esta pestaña es la coordinadora', 'You are the coordinadora',
  ];
  for (const f of valen) assert.equal(juez(f), null, f);
  // la tilde perdida no se repara: se dice, con el ejemplo sin tildes
  assert.match(juez('Esta sesi?n es la coordinadora'), /la terminal no pasó una tilde\): escribila sin tildes, por ejemplo «Esta sesion es la coordinadora»/);
  assert.match(juez('Esta sesi�n es la coordinadora'), /la terminal no pasó una tilde/);
  assert.match(juez('Esta sesión no es la coordinadora'), /lo niega/);
  assert.match(juez('Tú no eres la coordinadora'), /lo niega/);
  assert.match(juez('No quiero que seas la coordinadora'), /lo niega/);
  assert.match(juez('¿Sos la coordinadora?'), /pregunta/);
  assert.match(juez('Esta es la sesión que manda'), /no nombra el rol/);
  assert.match(juez('La coordinadora es otra'), /no dice que es esta sesión/);
  assert.match(juez('this session is not the coordinadora'), /lo niega/);
  // las formas que no nombran la sesión piden el rol pegado: una frase que sólo lo menciona no designa
  assert.match(juez('Esta es la tarea que pidió la coordinadora'), /no dice que es esta sesión/);
  assert.match(juez('Quiero que seas amable con la coordinadora'), /no dice que es esta sesión/);
  // la letra partida se repara de a una, aunque la frase traiga otros caracteres; un «Ã» que no es una letra partida queda
  assert.equal(juez('Esta sesiÃ³n es la coordinadora — gracias'), null);
  assert.equal(juez('Esta sesiÃ³n es la coordinadora y Ã ok'), null);
  assert.equal(juez('Te designo como la coordinadora'), null);
  assert.equal(juez('Si, esta sesion es la coordinadora'), null);   // el «sí» sin tilde
  assert.match(juez('¿Eres la coordinadora?'), /pregunta/);
  // una frase condicional o que pide averiguar no afirma nada, aunque no lleve «?»
  for (const f of ['Decime si eres la coordinadora', 'Si esta es la coordinadora, avisame', 'Cuando seas la coordinadora, arrancá']) assert.match(juez(f), /condicional/, f);
  // la negación escondida con un carácter invisible o en letras de ancho completo sigue siendo negación
  assert.match(juez('Esta sesión n​o es la coordinadora'), /lo niega/);
  assert.match(juez('Esta sesión ｎｏ es la coordinadora'), /lo niega/);
  assert.equal(juez.retracta('Tú n​o eres la coordinadora'), true);
  assert.equal(juez.retracta('Tú eres la coordinadora'), false);
  // lo que encontró el pase adversarial: «dejó de ser» retracta sin la tilde, el apóstrofo tipográfico niega y el rol
  // tiene que ser una palabra entera
  for (const f of ['Esta sesión dejó de ser la coordinadora', 'Dejó de ser la coordinadora']) assert.equal(juez.retracta(f), true, f);
  assert.match(juez('this session isn’t the coordinadora'), /lo niega/);
  for (const f of ['Esta sesión dejó de ser la coordinadora', 'Esta sesión tampoco es la coordinadora', 'Esta sesión ni es la coordinadora']) assert.match(juez(f), /lo niega/, f);
  for (const f of ['Esta sesion es la subcoordinadora', 'Esta sesion es la coordinadoras']) assert.match(juez(f), /no nombra el rol/, f);
  // retractarse también vale sin tildes, y con las formas naturales negadas
  assert.equal(juez.retracta('Esta sesion ya no es la coordinadora'), true);
  assert.equal(juez.retracta('DEJÁ DE SER LA COORDINADORA'), true);
  for (const f of ['Tú no eres la coordinadora', 'No quiero que seas la coordinadora', 'No te designo coordinadora']) assert.equal(juez.retracta(f), true, f);
  assert.equal(juez.retracta('Esta sesion es la coordinadora'), false);
});

test('WriteFindings_CriticoEximidoSinConstancia_NoEscribe @story-8.63 @ac-1', () => {
  const lab = laboratorio();
  const r = lab.writeFindings([CRITICO, { rule_id: 'SEC-W1', severity: 'WARNING', advisor: 'orquestador', file: 'a', disposition: 'waived', reason: 'no aplica' }]);
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const salida = `${r.stdout}${r.stderr}`;
  assert.match(salida, /un crítico lo decide una persona/i);
  assert.match(salida, /DODRT-C9/);
  assert.match(salida, /corré .*waive-critical.*la persona lo aprueba en la ventana de permiso o con un click en el cuadro/);
  assert.doesNotMatch(salida, /--quote|--relayed-by/);
  // sin la terminal (decisión 285): una vez ofrecida, se sigue usando aunque el click ande
  assert.doesNotMatch(salida, /--terminal/);
  assert.equal(fs.existsSync(path.join(lab.runDir, 'findings.json')), false, 'no se escribió nada');
  // el WARNING eximido solo se sigue escribiendo
  const w = lab.writeFindings([{ rule_id: 'SEC-W1', severity: 'WARNING', advisor: 'orquestador', file: 'a', disposition: 'waived', reason: 'no aplica' }]);
  assert.equal(w.status, 0, `${w.stdout}${w.stderr}`);
});

// El ok del dev ya no es una cita en el chat: lo da en la ventana de permiso, y la constancia queda manual, a nombre de
// la cuenta, con `via` ventana.
test('WaiveCritical_OkDelDevEnElChat_Manual @story-8.63 @ac-2', () => {
  const lab = laboratorio();
  lab.env.USER = 'dev-de-prueba';
  const r = waive(lab, []);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const [c] = lineas(path.join(lab.runDir, 'critical-waivers.jsonl'));
  assert.deepEqual([c.rule_id, c.file, c.tipo, c.quien, c.via, c.cita], [CRITICO.rule_id, CRITICO.file, 'manual', 'dev-de-prueba', 'waive-critical (ventana)', undefined]);
  const ap = lineas(path.join(lab.runDir, 'approvals.jsonl')).find((l) => /DODRT-C9/.test(l.que));
  assert.deepEqual([ap.tipo, ap.quien], ['manual', 'dev-de-prueba']);
  const firma = firmaDeLaExencion(path.join(lab.home, '.claude', '.tycon-pipeline'));
  assert.deepEqual([firma && firma.via, firma && firma.destino], ['ventana', lab.sid]);
  const w = lab.writeFindings([CRITICO]);
  assert.equal(w.status, 0, `${w.stdout}${w.stderr}`);
});

// Ni la cita, ni el reenvío, ni el comando sin la ventana eximen: el agente solo no se exime.
test('WaiveCritical_QuienNoEsPersona_Frena @story-8.63 @ac-3', () => {
  const lab = laboratorio({ conversacion: [delDev(CITA)] });
  for (const extra of [['--approved-by', 'Dev de Prueba', '--quote', CITA], ['--quote', CITA, '--relayed-by', 'coordinadora']]) {
    const r = waive(lab, extra);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /la cita o el reenvío ya no eximen un crítico/);
  }
  const sinVentana = waive(lab, [], { ventana: false });
  assert.equal(sinVentana.status, 1, sinVentana.stderr);
  assert.match(sinVentana.stderr, /no pasó por la ventana/);
  assert.equal(lineas(path.join(lab.runDir, 'critical-waivers.jsonl')).length, 0, 'no se anotó nada');
});

test('WaiveCritical_Reenviada_SoloConLaClave @story-8.63 @ac-4', () => {
  const cuando = T(7);
  const reenvio = deOtraSesion('coordinadora', `El dev dijo «${CITA}». Firmalo.`, cuando);
  // sin la clave en el perfil del árbol: nadie reenvía (y TYCON_PROFILE con la clave tampoco la abre)
  const sin = laboratorio({ perfil: { approvals: { relay_session: 'coordinadora' } }, conversacion: [reenvio] });
  // por el comando, el reenvío ya no exime: lo exime la persona en la ventana de permiso
  const r = waive(sin, ['--approved-by', 'Dev de Prueba', '--quote', CITA, '--relayed-by', 'coordinadora']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /la cita o el reenvío ya no eximen un crítico/);
  assert.equal(lineas(path.join(sin.runDir, 'critical-waivers.jsonl')).length, 0);
});

// WaiveCritical_PorDelegacion_DiceQueFirmoLaCoordinadora
// 🔴 Falla con: la exención que firmó la coordinadora por delegación queda como del dueño en la ventana, y no se
//    distingue quién firmó.
test('WaiveCritical_PorDelegacion_DiceQueFirmoLaCoordinadora @story-8.139 @ac-30 — la constancia, el registro y la aprobación dicen «delegada · coordinadora», y la exención vale', () => {
  const lab = laboratorio();
  const r = waive(lab, [], { delegadaPor: 's-coord' });
  assert.equal(r.status, 0, r.stderr);
  const [c] = lineas(path.join(lab.runDir, 'critical-waivers.jsonl'));
  assert.equal(c.via, 'waive-critical (delegada · coordinadora)');
  assert.equal(c.tipo, 'automatica');
  assert.equal(c.quien, 'coordinadora (sesión s-coord)');
  assert.ok(c.delegacion, 'nombra en nombre de quién firmó');
  const st = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(lab.home);
  const gates = fs.readFileSync(path.join(st, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const firmada = firmaDeLaExencion(st);
  assert.deepEqual([firmada.via, firmada.sesion, firmada.destino], ['delegacion', 's-coord', lab.sid]);
  assert.equal(gates.find((g) => g.name === 'critical-waiver').via, c.via);
  assert.match(r.stderr, /automático, por delegación, coordinadora \(sesión s-coord\) por /);
  const { verificarExenciones } = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  assert.equal(verificarExenciones(lab.runDir, { home: lab.home, env: lab.env, story: '9.91' }).faltan.length, 0);
  // por la ventana, la de siempre: manual y del dueño
  const lab2 = laboratorio();
  assert.equal(waive(lab2, []).status, 0);
  const [v] = lineas(path.join(lab2.runDir, 'critical-waivers.jsonl'));
  assert.deepEqual([v.via, v.tipo], ['waive-critical (ventana)', 'manual']);
});

// WaiveCritical_DeTramite_LaVeWriteFindings
// 🔴 Falla con: la exención que el arnés da de trámite (el perfil delega critical-waiver) sale bien, pero su constancia
//    no nombra a nadie y write-findings la rechaza con «no nombra a la persona que dio el ok».
test('WaiveCritical_DeTramite_LaVeWriteFindings: la exención de trámite nombra a la coordinadora y a la persona, y write-findings la acepta', () => {
  const lab = laboratorio();
  designarCoordinadora(lab.home);
  const args = ['waive-critical', '--rule', CRITICO.rule_id, '--file', CRITICO.file, '--reason', 'falso positivo del humo', '--approved-by', 'Dueño de Prueba'];
  const r = spawnSync(process.execPath, [MARKER, ...args], { cwd: lab.repo, encoding: 'utf8', env: conVentana(lab.env, { delegadaPor: 's-coord', via: 'automatica' }), detached: true });
  assert.equal(r.status, 0, r.stderr);
  const [c] = lineas(path.join(lab.runDir, 'critical-waivers.jsonl'));
  assert.equal(c.tipo, 'automatica');
  assert.match(c.quien, /coordinadora \(sesión s-coord\)/);
  assert.match(c.delegacion, /Dueño de Prueba/);
  assert.match(c.delegacion, /perfil del equipo/);
  assert.match(c.via, /firma de trámite/);
  const w = lab.writeFindings([CRITICO]);
  assert.equal(w.status, 0, `${w.stdout}${w.stderr}`);
  const { verificarExenciones } = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  assert.equal(verificarExenciones(lab.runDir, { home: lab.home, env: lab.env, story: '9.91' }).faltan.length, 0);
  // a nombre de alguien que no es una persona: no se exime ni se anuncia (pase adversarial)
  const otro = laboratorio();
  designarCoordinadora(otro.home);
  for (const nombre of ['claude', 'sin nombrar']) {
    const sinPersona = ['waive-critical', '--rule', CRITICO.rule_id, '--file', CRITICO.file, '--reason', 'x', '--approved-by', nombre];
    const n = spawnSync(process.execPath, [MARKER, ...sinPersona], { cwd: otro.repo, encoding: 'utf8', env: conVentana(otro.env, { delegadaPor: 's-coord', via: 'automatica' }), detached: true });
    assert.notEqual(n.status, 0, `${nombre}: ${n.stderr}`);
    assert.doesNotMatch(n.stderr, /eximido/, nombre);
    assert.match(n.stderr, /no es una persona/, nombre);
  }
  assert.equal(lineas(path.join(otro.runDir, 'critical-waivers.jsonl')).length, 0, 'no se anotó nada');
  const st = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(otro.home);
  assert.doesNotMatch(fs.readFileSync(path.join(st, 'gates.log'), 'utf8'), /"name":"critical-waiver"/, 'ni en el registro');
});

// La constancia de trámite de antes, sin el nombre de quien delegó, sigue sin valer (y dice cómo se arregla).
test('Constancia_DeTramiteSinNombre_NoVale: una de trámite sin a nombre de quién no cuenta', () => {
  const { constanciaInvalida } = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const base = { rule_id: 'X-C1', tipo: 'automatica', quien: 'arnés (firma de trámite)', via: 'waive-critical (firma de trámite · arnés)', ts: 't' };
  assert.match(constanciaInvalida(base), /no nombra a la persona/);
  assert.equal(constanciaInvalida({ ...base, delegacion: 'Dueño, por el perfil del equipo' }), null);
  assert.match(constanciaInvalida({ ...base, delegacion: 'sin nombrar, por el perfil del equipo' }), /no nombra a la persona/);
});

// WriteFindings_TresDeLaMismaRegla_UnaSolaExencion
// 🔴 Falla con: tres hallazgos de la misma regla en el mismo archivo salen como tres renglones iguales, y quien los lee
//    pide tres exenciones cuando una alcanza.
test('WriteFindings_TresDeLaMismaRegla_UnaSolaExencion: los críticos de la misma regla y archivo se nombran juntos y una exención los cubre', () => {
  const lab = laboratorio();
  const tres = [10, 20, 30].map((line) => ({ ...CRITICO, line }));
  const r = lab.writeFindings(tres);
  assert.notEqual(r.status, 0);
  const salida = `${r.stdout}${r.stderr}`;
  assert.equal(salida.split(`· ${CRITICO.rule_id} en ${CRITICO.file}`).length - 1, 1, salida);
  assert.match(salida, /3 hallazgos: una exención los cubre/);
  assert.equal(waive(lab, []).status, 0);
  const w = lab.writeFindings(tres);
  assert.equal(w.status, 0, `${w.stdout}${w.stderr}`);
});

test('WaiveCritical_SinConversacion_OfreceLaTerminal @story-8.63 @ac-2', () => {
  const lab = laboratorio();
  fs.rmSync(path.join(lab.home, '.claude', 'projects'), { recursive: true, force: true });
  const r = waive(lab, [], { ventana: false });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no pasó por la ventana/i);
  assert.match(r.stderr, /--terminal/);
});

test('WaiveCritical_Terminal_SinTty_Frena @story-8.63 @ac-5', () => {
  const lab = laboratorio();
  // `detached`: el proceso no tiene terminal, como el agente
  // En Windows no hay /dev/tty: `--terminal` abre la ventana nueva y firma sólo ahí. Sin nadie en la ventana, vence (un
  // plazo corto, para no esperar los 5 minutos) y no exime nada.
  if (EN_WINDOWS) lab.env.TYCON_WAIVER_TIMEOUT_S = '5';
  const r = waive(lab, ['--terminal']);
  assert.notEqual(r.status, 0);
  if (EN_WINDOWS) assert.match(r.stderr, /ventana[\s\S]*no se eximió nada/);
  else assert.match(r.stderr, /terminal/);
  assert.equal(lineas(path.join(lab.runDir, 'critical-waivers.jsonl')).length, 0);
});

test('Step7_CriticoEximidoSinConstancia_Frena @story-8.63 @ac-6', () => {
  const lab = laboratorio({ conversacion: [delDev(CITA)] });
  for (const n of ['0', '1', '2']) lab.marker(['complete-step', n]);
  assert.equal(lab.marker(['complete-step', '3', '--approved', 'dale', '--approved-by', 'Dev de Prueba']).status, 0);
  fs.writeFileSync(path.join(lab.runDir, 'findings.json'), JSON.stringify([CRITICO]));   // escrito a mano, sin constancia
  let r = lab.marker(['complete-step', '7']);
  assert.notEqual(r.status, 0, 'el 7 frena');
  assert.match(r.stderr, /DODRT-C9/);
  assert.match(r.stderr, /\.advisors\/dod-runtime\/9\.91-smoke\.md/);
  assert.equal(lineas(path.join(lab.runDir, 'approvals.jsonl')).filter((l) => /exencion/.test(l.que)).length, 0, 'ninguna exención automática «sin nombrar»');
  const { verificarExenciones } = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  assert.equal(verificarExenciones(lab.runDir).faltan.length, 1, 'la misma verificación que usa el 8');
  const w = waive(lab, []);
  assert.equal(w.status, 0, w.stderr);
  assert.equal(verificarExenciones(lab.runDir, { home: lab.home, env: lab.env }).faltan.length, 0);
  r = lab.marker(['complete-step', '7']);
  assert.equal(r.status, 0, r.stderr);
});

test('Step8_CriticoEximidoSinConstancia_Frena @story-8.63 @ac-6', () => {
  const lab = laboratorio({ conversacion: [delDev(CITA)] });
  // escrito a mano, con «Waived» y `ruleId` (pase adversarial: no se escapa por la forma de escribirlo)
  fs.writeFileSync(path.join(lab.runDir, 'findings.json'), JSON.stringify([{ ...CRITICO, rule_id: undefined, ruleId: CRITICO.rule_id, disposition: ' Waived ' }]));
  let r = lab.marker(['complete-step', '8', '--out-of-order']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /BLOQUEADO — 1 crítico\(s\) marcado\(s\) como eximido\(s\) sin el ok de una persona/);
  assert.match(r.stderr, /DODRT-C9 en \.advisors\/dod-runtime\/9\.91-smoke\.md/);
  // una constancia agregada a mano con una cita que nadie escribió no vale: se vuelve a buscar en la conversación
  fs.writeFileSync(path.join(lab.runDir, 'critical-waivers.jsonl'), `${JSON.stringify({ rule_id: CRITICO.rule_id, file: CRITICO.file, reason: 'x', tipo: 'manual', quien: 'Dev de Prueba', cita: 'una frase que el dev nunca escribió', via: 'ok del dev en el chat', sesion: lab.sid, ts: new Date().toISOString() })}\n`);
  r = lab.marker(['complete-step', '8', '--out-of-order']);
  assert.match(r.stderr, /la constancia no vale: esta exención se firmó con una cita en la conversación, que ya no cuenta: firmala en la ventana/);
  // y en sus otras formas: sin sesión, o «por terminal» (que no lleva cita): tampoco valen sin su renglón del registro
  for (const extra of [{ sesion: undefined }, { via: 'waive-critical (terminal)', cita: undefined }]) {
    fs.writeFileSync(path.join(lab.runDir, 'critical-waivers.jsonl'), `${JSON.stringify({ rule_id: CRITICO.rule_id, file: CRITICO.file, reason: 'x', tipo: 'manual', quien: 'Dev de Prueba', cita: CITA, via: 'ok del dev en el chat', sesion: lab.sid, ts: new Date().toISOString(), ...extra })}\n`);
    r = lab.marker(['complete-step', '8', '--out-of-order']);
    assert.match(r.stderr, /la constancia no vale/, JSON.stringify(extra));
  }
  // un findings.json roto que está frena (no se lee como «no hay críticos»)
  fs.writeFileSync(path.join(lab.runDir, 'findings.json'), '{roto');
  r = lab.marker(['complete-step', '8', '--out-of-order']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /findings\.json/);
  // con la constancia del ok, el cierre del 8 ya no frena por esto (lo que frene después es de otros portones)
  fs.writeFileSync(path.join(lab.runDir, 'findings.json'), JSON.stringify([CRITICO]));
  fs.rmSync(path.join(lab.runDir, 'critical-waivers.jsonl'));
  assert.equal(waive(lab, []).status, 0);
  r = lab.marker(['complete-step', '8', '--out-of-order']);
  assert.doesNotMatch(r.stderr, /sin el ok de una persona/);
  // una constancia legítima no se puede copiar a otra historia, ni cambiarle la vía o el «quién» (vuelta 3 de revisores)
  const { verificarExenciones } = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  const opts = { home: lab.home, env: lab.env };
  assert.equal(verificarExenciones(lab.runDir, { ...opts, story: '9.91' }).faltan.length, 0);
  assert.match(verificarExenciones(lab.runDir, { ...opts, story: '9.92' }).faltan[0].motivo, /para esta historia/);
  const f = path.join(lab.runDir, 'critical-waivers.jsonl');
  const real = JSON.parse(fs.readFileSync(f, 'utf8').trim());
  for (const cambio of [{ via: 'waive-critical (terminal)', cita: undefined, sesion: undefined }, { quien: 'Otra Persona' }]) {
    fs.writeFileSync(f, `${JSON.stringify({ ...real, ...cambio })}\n`);
    assert.match(verificarExenciones(lab.runDir, { ...opts, story: '9.91' }).faltan[0].motivo, /la constancia no vale/, JSON.stringify(cambio));
  }
});

test('Caminos_ComandosQueSeCopianNoEjecutanNada @story-8.63 @ac-1', () => {
  const lab = laboratorio();
  const r = lab.writeFindings([{ ...CRITICO, file: 'a"; touch /tmp/pwned-8-63; echo "$(id)' }]);
  assert.notEqual(r.status, 0);
  const salida = JSON.parse(r.stdout).error;
  const renglon = salida.split('\n').find((l) => /waive-critical/.test(l));
  assert.ok(renglon.includes(`--file 'a"; touch /tmp/pwned-8-63; echo "$(id)'`), renglon);
});

// ── los criterios que no se pueden probar en vivo ───────────────────────────────────────────────

function laboratorioDeCriterio(conversacion) {
  const lab = laboratorio({ conversacion });
  fs.writeFileSync(lab.story, ['---', 'story: "9.91"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1', '    reason: "x"', '    covered_by: T1', '---', '', '# Story 9.91', '',
    '## Acceptance Criteria', '', '1. **Given** un pedido **Then** el aviso queda en el servicio externo.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', ''].join('\n'));
  lab.env.TYCON_WAIVER_LOG = path.join(lab.base, 'home-waivers.jsonl');
  // la prueba que lo cubre corrió en verde: el criterio queda «imposible declarado», pendiente de firma
  fs.mkdirSync(path.join(lab.repo, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(lab.repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.91', suite_green: true }));
  return lab;
}

/** La puerta Bash ante el pedido de firma: el arnés le muestra el criterio a la persona (lib/waiver-display.js). */
function mostrarCriterio(lab) {
  const p = spawnSync('node', [inHarnessCopy(path.join(SCRIPTS, 'on-bash-write-gate.js'))], {
    cwd: lab.repo, encoding: 'utf8', env: lab.env,
    input: JSON.stringify({ session_id: lab.sid, tool_name: 'Bash', cwd: lab.repo, tool_input: { command: inHarnessCopy(`node ${path.join(SCRIPTS, 'marker.js')} runtime-waiver ${lab.story} --acs 1`) } }),
  });
  assert.equal(p.status, 0, p.stderr);
}
// Sin terminal, el criterio lo firma la persona en la ventana de permiso: la firma queda sin cita, con `via` ventana.
test('RuntimeWaiver_OkDelDev_FirmaSinTerminal @story-8.63 @ac-7', () => {
  const lab = laboratorioDeCriterio([delAgente('Hay un criterio para firmar.')]);
  mostrarCriterio(lab);
  const r = lab.marker(['runtime-waiver', lab.story, '--acs', '1', '--approved-by', 'Dev de Prueba']);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const lib = require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js'));
  const firmados = lib.waivedAcs('9.91', { declHashByAc: { 1: lib.declHashFor('x', 'T1') }, repoRoot: lab.repo });
  assert.ok(firmados.has(1), 'la matriz lo cuenta');
  const [e] = lib.repoWaiverLogs(lab.repo).flatMap(lineas);
  assert.deepEqual([e.tty, e.ok && e.ok.tipo, e.ok && e.ok.via, e.ok && e.ok.cita], [false, 'manual', 'ventana', undefined]);
  const ap = lineas(path.join(lab.runDir, 'approvals.jsonl')).find((l) => /AC 1/.test(l.que));
  assert.deepEqual([ap.tipo, ap.quien], ['manual', 'Dev de Prueba']);
});

// ── el chequeo previo, sin firma (fila 233) ─────────────────────────────────────────────────────────
// Un dev perdió 9 clicks del dueño: cada firma salió «hay criterios SIN CORRER que no se pueden eximir» porque los
// criterios no estaban declarados imposibles de probar en vivo. `check-runtime-waiver` corre las mismas comprobaciones
// que la firma por la ventana, no firma nada y dice si la firma pasaría. No es `runtime-waiver --check`: cualquier
// `runtime-waiver` es una firma para el arnés, y le abriría al dueño el cuadro.
const nadaFirmado = (lab) => {
  const lib = require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js'));
  return !lib.repoWaiverLogs(lab.repo).some((f) => fs.existsSync(f)) && !fs.existsSync(lab.env.TYCON_WAIVER_LOG)
    && !lineas(path.join(lab.runDir, 'approvals.jsonl')).some((l) => /AC 1/.test(l.que));
};

test('T233a CheckRuntimeWaiver_Declared_WouldPass_SignsNothing — con el criterio declarado, pasaría y no firma', () => {
  const lab = laboratorioDeCriterio([]);
  const r = lab.marker(['check-runtime-waiver', lab.story, '--acs', '1'], { ventana: false });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /pasaría.*AC 1/);
  assert.ok(nadaFirmado(lab), 'el chequeo no firma');
  // sin --acs: todos los pendientes, como la firma
  const todos = lab.marker(['check-runtime-waiver', lab.story], { ventana: false });
  assert.equal(todos.status, 0, todos.stderr);
  assert.match(todos.stdout, /pasaría.*AC 1/);
  // la puerta Bash lo deja correr sin pedir firma, también para la corrida de otra sesión (así lo usa la coordinadora)
  for (const extra of [[], ['--for-session', 's-otra']]) {
    const g = spawnSync('node', [inHarnessCopy(path.join(SCRIPTS, 'on-bash-write-gate.js'))], {
      cwd: lab.repo, encoding: 'utf8', env: lab.env,
      input: JSON.stringify({ session_id: lab.sid, tool_name: 'Bash', cwd: lab.repo, tool_input: { command: inHarnessCopy(`node ${path.join(SCRIPTS, 'marker.js')} check-runtime-waiver ${lab.story} --acs 1 ${extra.join(' ')}`) } }),
    });
    assert.equal(g.status, 0, `${extra.join(' ')}: ${g.stdout}${g.stderr}`);
    assert.doesNotMatch(g.stdout, /"permissionDecision":"(deny|ask)"/, `${extra.join(' ')}: ${g.stdout}`);
  }
});

test('T233b CheckRuntimeWaiver_NotDeclared_WouldBeRejected — sin el bloque runtime_not_verifiable, no pasaría y dice qué falta', () => {
  const lab = laboratorioDeCriterio([]);
  // el mismo criterio, sin declararlo imposible: queda «sin correr», como en el informe
  fs.writeFileSync(lab.story, fs.readFileSync(lab.story, 'utf8').replace(/runtime_not_verifiable:\n  - ac: 1\n    reason: "x"\n    covered_by: T1\n/, ''));
  const r = lab.marker(['check-runtime-waiver', lab.story, '--acs', '1'], { ventana: false });
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /no pasaría/);
  assert.match(r.stdout, /SIN CORRER.*AC #1/);
  assert.match(r.stdout, /runtime_not_verifiable/);
  assert.ok(nadaFirmado(lab));
  // la firma de verdad, con el mismo pedido, sale rechazada por lo mismo: el chequeo no promete otra cosa
  const firma = lab.marker(['runtime-waiver', lab.story, '--acs', '1', '--approved-by', 'Dev de Prueba']);
  assert.notEqual(firma.status, 0);
  assert.match(firma.stderr, /SIN CORRER/);
});

test('T233c CheckRuntimeWaiver_OtherAc_WouldBeRejected — un criterio que no está pendiente de firma: no pasaría', () => {
  const lab = laboratorioDeCriterio([]);
  const r = lab.marker(['check-runtime-waiver', lab.story, '--acs', '2'], { ventana: false });
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /no pasaría[^]*AC 2 no está/);
  const sinStory = lab.marker(['check-runtime-waiver', path.join(lab.repo, 'specs', 'no-esta.md')], { ventana: false });
  assert.equal(sinStory.status, 2, 'sin la historia no hay chequeo');
});

test('RuntimeWaiver_SinOk_Frena @story-8.63 @ac-7', () => {
  const lab = laboratorioDeCriterio([delAgente(CITA)]);
  const log = () => require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js')).repoWaiverLogs(lab.repo).some((f) => fs.existsSync(f));
  // la cita ya no firma
  const r = lab.marker(['runtime-waiver', lab.story, '--acs', '1', '--approved-by', 'Dev de Prueba', '--quote', CITA]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /la cita ya no firma/);
  assert.equal(log(), false);
  // reenviado por otra sesión: no se acepta para un criterio, lo firma la persona que lo vio
  const rel = lab.marker(['runtime-waiver', lab.story, '--acs', '1', '--approved-by', 'Dev de Prueba', '--quote', CITA, '--relayed-by', 'coordinadora']);
  assert.notEqual(rel.status, 0);
  assert.match(rel.stderr, /no se acepta reenviad/);
  // sin la ventana, no firma y ofrece la terminal
  const t = lab.marker(['runtime-waiver', lab.story], { ventana: false });
  assert.notEqual(t.status, 0);
  assert.match(t.stderr, /no pasó por la ventana/);
  assert.match(t.stderr, /terminal/);
  assert.equal(log(), false);
});

test('RuntimeWaiver_FirmasViejasSiguen @story-8.63 @ac-7', () => {
  const lib = require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js'));
  const log = path.join(tmp('cw-viejo-'), 'w.jsonl');
  lib.appendWaiver({ story: '9.9', acs: [1], matrixHash: 'm', approvedBy: 'dev', nowIso: '2026-10-01T00:00:00.000Z', declHashByAc: { 1: lib.declHashFor('x', 'T1') }, logPath: log });
  const vieja = lineas(log)[0];
  assert.equal(vieja.ok, undefined, 'la firma por terminal no cambia de forma');
  assert.equal(lib.verifyChain(log).entries.length, 1);
});

// 🔴 Falla con: la rama de criterios de okDeUnaPersona de vuelta (leía la conversación y nadie la llamaba).
test('CriticalWaivers_SinRamaDeCriterios @story-8.139 @ac-39 @ac-29 — el ok por cita salió entero, y cargar la librería no carga waiver-display.js', () => {
  const fuente = fs.readFileSync(path.join(SCRIPTS, 'lib', 'critical-waivers.js'), 'utf8');
  assert.doesNotMatch(fuente, /function okDeUnaPersona|citaQueNoAparece/);
  assert.doesNotMatch(fuente, /waiver-display/);
  const wd = require.resolve(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  delete require.cache[wd];
  const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
  assert.equal(cw.okDeUnaPersona, undefined);
  assert.equal(require.cache[wd], undefined, 'waiver-display.js no se cargó');
});

// ── el humo dice contra qué corrió ──────────────────────────────────────────────────────────────

test('SmokeRun_AnotaLaProcedencia @story-8.63 @ac-8', () => {
  const correr = (repo, home) => {
    const dod = path.join(repo, '.advisors', 'dod-runtime');
    fs.mkdirSync(dod, { recursive: true });
    const r = spawnSync('bash', [SMOKE, dod, '9.91', '--', 'true'], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    return lineas(path.join(dod, '9.91-smoke-ledger.jsonl')).pop().target;
  };
  const home = tmp('cw-smoke-home-');
  const sinCommits = path.join(tmp('cw-smoke-'), 'r');
  fs.mkdirSync(sinCommits); gitEn(sinCommits)('init', '-q');
  // en Windows la carpeta se compara como ruta: el humo la anota con barras normales (C:/…); fuera de Windows, exacta
  const { repo: anotado, ...resto } = correr(sinCommits, home);
  assert.ok(EN_WINDOWS ? samePath(anotado, fs.realpathSync(sinCommits)) : anotado === fs.realpathSync(sinCommits), `el humo anotó ${anotado}`);
  assert.deepEqual(resto, { commit: null, estado: 'sin-commits', en_remoto: 'sin-remoto', sin_commitear: true });

  const conCommit = path.join(tmp('cw-smoke-'), 'r');
  fs.mkdirSync(conCommit);
  const g = gitEn(conCommit);
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  fs.writeFileSync(path.join(conCommit, 'a'), 'a\n'); g('add', '.'); g('commit', '-qm', 'a');
  const t = correr(conCommit, home);
  assert.match(t.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual([t.estado, t.en_remoto], ['con-commit', 'sin-remoto']);

  // con un remoto que tiene el commit
  const remoto = path.join(tmp('cw-smoke-remoto-'), 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remoto]);
  g('remote', 'add', 'origin', remoto); g('push', '-q', 'origin', 'HEAD:refs/heads/main'); g('fetch', '-q', 'origin');
  assert.equal(correr(conCommit, home).en_remoto, 'si');
  fs.writeFileSync(path.join(conCommit, 'b'), 'b\n'); g('add', '.'); g('commit', '-qm', 'b');
  assert.equal(correr(conCommit, home).en_remoto, 'no');
});

// ── las guías ───────────────────────────────────────────────────────────────────────────────────

test('Guias_DicenElOrdenEnLlano @story-8.63 @ac-13', () => {
  const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
  const skill = leer('skills/tycon-pipeline/SKILL.md');
  const fii = skill.slice(skill.indexOf('**F.ii'), skill.indexOf('**F.iii'));
  for (const [nombre, texto] of [['F.ii', fii], ['paso 7', leer('skills/tycon-pipeline/steps/step-09-findings.md')], ['paso 7c', leer('skills/tycon-pipeline/steps/step-10-live-check.md')]]) {
    assert.match(texto, /nunca se exime solo|nunca firma por su cuenta/i, `${nombre}: el agente no decide solo`);
    // la ventana de permiso o el cuadro, y nunca la terminal (decisión 285)
    assert.match(texto, /ventana de permiso/i, `${nombre}: nombra la ventana de permiso`);
    assert.doesNotMatch(texto, /(waive-critical|runtime-waiver|mark-tested)[^\n]*--terminal|desde su terminal \(|o en su terminal|o lo corre desde su\s+terminal/i, `${nombre}: no ofrece la terminal`);
    // la cita y el reenvío ya no firman: ninguna guía enseña a pasarlos a estos comandos
    assert.doesNotMatch(texto, /(waive-critical|runtime-waiver|mark-tested)[^\n]*--(quote|relayed-by) ["<]/, `${nombre}: no enseña la cita`);
  }
  assert.doesNotMatch(fii, /El agente JAMÁS aprueba/);
});

test('WaiveCritical_Terminal_ConTty_Manual @story-8.63 @ac-5', (t) => {
  // una terminal de verdad, simulada con el módulo pty de Python: la persona contesta «si» cuando aparece la pregunta
  if (EN_WINDOWS) { t.skip('no medido en Windows: su Python no tiene pty ni termios; ahí la firma va por la ventana nueva (WaiveCritical_Terminal_SinTty_Frena)'); return; }
  if (spawnSync('python3', ['--version']).error) { t.skip('sin python3: la firma por terminal se mide en el laboratorio'); return; }
  const lab = laboratorio();
  const guion = path.join(lab.base, 'terminal-simulada.py');
  fs.writeFileSync(guion, [
    'import os, pty, sys',
    'pid, fd = pty.fork()',
    'if pid == 0:',
    '    os.execvp(sys.argv[1], sys.argv[1:])',
    'buf = b""',
    'respondido = False',
    'while True:',
    '    try:',
    '        d = os.read(fd, 4096)',
    '    except OSError:',
    '        break',
    '    if not d:',
    '        break',
    '    buf += d',
    '    if not respondido and b"(si / no)" in buf:',
    '        os.write(fd, b"si\\n")',
    '        respondido = True',
    '_, st = os.waitpid(pid, 0)',
    'sys.stdout.write(buf.decode("utf8", "replace"))',
    'sys.exit(os.WEXITSTATUS(st))',
  ].join('\n'));
  const r = spawnSync('python3', ['-I', guion, process.execPath, MARKER, 'waive-critical', '--rule', CRITICO.rule_id, '--file', CRITICO.file, '--reason', 'falso positivo', '--terminal'],
    { cwd: lab.repo, encoding: 'utf8', env: { ...lab.env, USER: 'dev-de-prueba' }, timeout: 60000 });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const [c] = lineas(path.join(lab.runDir, 'critical-waivers.jsonl'));
  assert.deepEqual([c.tipo, c.quien, c.via], ['manual', 'dev-de-prueba', 'waive-critical (terminal)']);
  // la terminal del dueño no tiene la variable de sesión: la sesión va con --for-session, como la dice el freno
  const sinSesion = { ...lab.env, USER: 'dev-de-prueba' };
  for (const v of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete sinSesion[v];
  const r2 = spawnSync('python3', ['-I', guion, process.execPath, MARKER, 'waive-critical', '--rule', CRITICO.rule_id, '--file', CRITICO.file, '--reason', 'falso positivo', '--for-session', lab.sid, '--terminal'],
    { cwd: lab.repo, encoding: 'utf8', env: sinSesion, timeout: 60000 });
  assert.equal(r2.status, 0, `${r2.stdout}${r2.stderr}`);
  assert.equal(lineas(path.join(lab.runDir, 'critical-waivers.jsonl')).length, 2);
});
