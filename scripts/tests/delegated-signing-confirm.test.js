'use strict';
/*
 * delegated-signing-confirm.test.js — `confirm-designation`: qué deja escrito el guion según cómo volvió la firma.
 *
 * El freno que pide la firma se prueba en owner-window.test.js, con un árbol de procesos armado. Acá corre el guion de verdad
 * con la firma reemplazada (`exigir`): lo que se prueba es que sólo una persona confirma, y que el renglón queda atado a
 * esa designación.
 */
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

// La confirmación pide approvals.relay_session en el perfil del árbol del arnés, y el clon de trabajo no
// lo trae: el guion y sus bibliotecas corren desde una copia del arnés con ese perfil.
const COPIA = require('./lib/harness-copy.js').harnessCopy();
fs.writeFileSync(path.join(COPIA, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
const LIB = path.join(COPIA, 'scripts', 'lib');
const GUION = path.join(LIB, 'delegated-signing.js');
const PIPELINE_LIB = path.join(COPIA, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const oa = require(path.join(LIB, 'owner-approvals.js'));

const COORDINADORA = 'ses-coord';

// Se carga antes del guion: la casa de la cuenta sale del sistema, y sin terminal ni firma de verdad el guion no sigue.
const PRECARGA = `
const fs = require('fs');
const os = require('os');
const homedir = process.env.TEST_HOME;
os.userInfo = () => ({ homedir, username: 'prueba', uid: 1, gid: 1, shell: null });
require(process.env.TEST_WAIVER_LIB).hasTty = () => false;
require(process.env.TEST_WINDOW_LIB).exigir = (o) => {
  fs.writeFileSync(process.env.TEST_CALL_FILE, JSON.stringify({ firma: o.firma, propia: o.propia }));
  return JSON.parse(process.env.TEST_SIGNATURE);
};
`;

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'confirmar-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  fs.mkdirSync(path.join(casa, '.tycon', 'state'), { recursive: true });
  return casa;
}
const registro = (casa) => path.join(casa, '.tycon', 'state', 'gates.log');
const renglones = (casa) => {
  let t = '';
  try { t = fs.readFileSync(registro(casa), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return t.split('\n').filter(Boolean).map((l) => JSON.parse(l));
};
const confirmados = (casa) => renglones(casa).filter((l) => l.name === 'relay-designation-confirmed');

function designar(casa, { sesion = COORDINADORA, ts = '2026-11-02T00:00:00.000Z', cita = 'vos coordinás' } = {}) {
  fs.appendFileSync(registro(casa), `${JSON.stringify({ name: 'relay-designation', status: 'ok', sesion, rol: 'coordinadora', cita, ts })}\n`);
}

function confirmar(casa, { firma = { codigo: 0, via: 'click' }, sesion = COORDINADORA } = {}) {
  const precarga = path.join(casa, 'precarga.js');
  const llamada = path.join(casa, 'llamada.json');
  fs.writeFileSync(precarga, PRECARGA);
  const env = { PATH: process.env.PATH, HOME: casa, CLAUDE_CODE_SESSION_ID: sesion, TEST_HOME: casa, TEST_CALL_FILE: llamada, TEST_SIGNATURE: JSON.stringify(firma),
    TEST_WAIVER_LIB: path.join(PIPELINE_LIB, 'runtime-waiver.js'), TEST_WINDOW_LIB: path.join(LIB, 'owner-window.js') };
  const r = spawnSync(process.execPath, ['-r', precarga, GUION, 'confirm-designation'], { env, encoding: 'utf8' });
  return { ...r, llamada: fs.existsSync(llamada) ? JSON.parse(fs.readFileSync(llamada, 'utf8')) : null };
}

for (const via of ['click', 'mensaje', 'ventana']) {
  test(`Confirmar_Con_${via}_EscribeElRenglonYQuedaConfirmada`, (t) => {
    const casa = casaNueva(t);
    designar(casa);
    assert.strictEqual(oa.coordinadoraConfirmada(casa), null, 'antes de confirmar no vale');
    const r = confirmar(casa, { firma: { codigo: 0, via } });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.llamada, { firma: 'designation-confirm', propia: COORDINADORA });
    const [c, ...resto] = confirmados(casa);
    assert.deepStrictEqual(resto, []);
    assert.strictEqual(c.status, 'ok');
    assert.strictEqual(c.sesion, COORDINADORA);
    assert.strictEqual(c.designacion_ts, '2026-11-02T00:00:00.000Z');
    assert.strictEqual(oa.coordinadoraConfirmada(casa), COORDINADORA);
  });
}

for (const via of ['delegacion', 'avisado']) {
  test(`Confirmar_Por_${via}_NoConfirmaNada`, (t) => {
    const casa = casaNueva(t);
    designar(casa);
    const r = confirmar(casa, { firma: { codigo: 0, via } });
    assert.strictEqual(r.status, 1, r.stderr);
    assert.match(r.stderr, /esto lo confirma una persona/);
    assert.deepStrictEqual(confirmados(casa), []);
    assert.strictEqual(oa.coordinadoraConfirmada(casa), null);
  });
}

test('Confirmar_FirmaNegada_NoEscribe', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = confirmar(casa, { firma: { codigo: 1, motivo: 'esta firma no pasó por la ventana' } });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.deepStrictEqual(confirmados(casa), []);
});

test('Confirmar_DesdeOtraSesion_NiPideLaFirma', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = confirmar(casa, { sesion: 'ses-otra' });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /pestaña de la sesión designada/);
  assert.strictEqual(r.llamada, null, 'no se le pide la firma a nadie');
  assert.deepStrictEqual(confirmados(casa), []);
});

test('Confirmar_SinDesignacion_Niega', (t) => {
  const casa = casaNueva(t);
  const r = confirmar(casa);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /ninguna sesión de esta máquina está designada/);
  assert.strictEqual(r.llamada, null);
});

test('Confirmar_DesignacionPosterior_NoQuedaCubiertaPorLaVieja', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  assert.strictEqual(confirmar(casa).status, 0);
  assert.strictEqual(oa.coordinadoraConfirmada(casa), COORDINADORA);
  // la misma sesión, designada de nuevo: el renglón ata sesión, hora y frase
  designar(casa, { ts: '2026-11-02T01:00:00.000Z', cita: 'seguí coordinando' });
  assert.strictEqual(oa.coordinadoraConfirmada(casa), null);
  assert.strictEqual(confirmar(casa).status, 0);
  assert.strictEqual(oa.coordinadoraConfirmada(casa), COORDINADORA);
});

// --- `--terminal` en Windows: la terminal no se lee; el comando se corre otra vez en una ventana nueva y se firma adentro ---

const rw = require(path.join(PIPELINE_LIB, 'runtime-waiver.js'));

// Lo que le pregunta a Windows no corre fuera de Windows: la ventana se reemplaza, y `hasTty` dice si la consola se comprobó.
const PRECARGA_TERMINAL = `
const fs = require('fs');
const os = require('os');
const homedir = process.env.TEST_HOME;
os.userInfo = () => ({ homedir, username: 'prueba', uid: 1, gid: 1, shell: null });
const rw = require(process.env.TEST_WAIVER_LIB);
rw.hasTty = () => process.env.TEST_CONSOLE === 'ok';
rw.confirmarFrase = () => process.env.TEST_PHRASE === 'ok';
rw.dentroDeLaVentana = () => fs.writeFileSync(process.env.TEST_INSIDE_FILE, '1');
rw.abrirVentana = (o) => {
  fs.writeFileSync(process.env.TEST_OPEN_FILE, JSON.stringify({ script: o.script, args: o.args }));
  return JSON.parse(process.env.TEST_WINDOW);
};
require(process.env.TEST_WINDOW_LIB).exigir = () => { fs.writeFileSync(process.env.TEST_CALL_FILE, '1'); return { codigo: 1, motivo: 'sin firma' }; };
`;

function porTerminal(casa, { args = ['--terminal'], plataforma = 'win32', ventana = { estado: 'cerrada', codigo: 0 }, adentro = false, consola = false, frase = false } = {}) {
  const precarga = path.join(casa, 'precarga-terminal.js');
  const abrio = path.join(casa, 'abrio.json');
  const dentro = path.join(casa, 'dentro');
  const exigio = path.join(casa, 'exigio');
  fs.writeFileSync(precarga, PRECARGA_TERMINAL);
  const env = { PATH: process.env.PATH, HOME: casa, CLAUDE_CODE_SESSION_ID: COORDINADORA, TEST_HOME: casa, TEST_WINDOW: JSON.stringify(ventana), TEST_OPEN_FILE: abrio, TEST_INSIDE_FILE: dentro, TEST_CALL_FILE: exigio,
    TEST_WAIVER_LIB: path.join(PIPELINE_LIB, 'runtime-waiver.js'), TEST_WINDOW_LIB: path.join(LIB, 'owner-window.js'), TYCON_WAIVER_PLATFORM: plataforma,
    ...(adentro ? { [rw.MARCA_VENTANA]: '1' } : {}), ...(consola ? { TEST_CONSOLE: 'ok' } : {}), ...(frase ? { TEST_PHRASE: 'ok' } : {}) };
  const r = spawnSync(process.execPath, ['-r', precarga, GUION, 'confirm-designation', ...args], { env, encoding: 'utf8' });
  return { ...r, abrio: fs.existsSync(abrio) ? JSON.parse(fs.readFileSync(abrio, 'utf8')) : null, dentro: fs.existsSync(dentro), exigio: fs.existsSync(exigio) };
}

test('Terminal_EnWindows_AbreLaVentanaConElMismoComando', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = porTerminal(casa);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(r.abrio, { script: GUION, args: ['confirm-designation', '--terminal'] });
  assert.match(r.stderr, /ventana nueva/);
  assert.deepStrictEqual(confirmados(casa), [], 'el proceso de afuera no confirma: confirma el de la ventana');
});

test('Terminal_EnWindows_DevuelveElCodigoDeLaVentana', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  assert.strictEqual(porTerminal(casa, { ventana: { estado: 'cerrada', codigo: 1 } }).status, 1);
  assert.strictEqual(porTerminal(casa, { ventana: { estado: 'cerrada', codigo: 2 } }).status, 2);
  assert.strictEqual(porTerminal(casa, { ventana: { estado: 'cerrada' } }).status, 1, 'una ventana que cierra sin código no es un sí');
  assert.deepStrictEqual(confirmados(casa), []);
});

for (const [estado, ventana, texto] of [
  ['vencida', { estado: 'vencida', tope: 300 }, /venció/],
  ['no-abrio', { estado: 'no-abrio', motivo: 'sin consola' }, /no pude abrir la ventana \(sin consola\)/],
]) {
  test(`Terminal_EnWindows_Ventana_${estado}_NoConfirma`, (t) => {
    const casa = casaNueva(t);
    designar(casa);
    const r = porTerminal(casa, { ventana });
    assert.strictEqual(r.status, 1, r.stderr);
    assert.match(r.stderr, texto);
    assert.match(r.stderr, /no se confirmó nada/);
    assert.deepStrictEqual(confirmados(casa), []);
  });
}

test('Terminal_EnWindows_SinDesignacion_NoAbreLaVentana', (t) => {
  const casa = casaNueva(t);
  const r = porTerminal(casa);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /ninguna sesión de esta máquina está designada/);
  assert.strictEqual(r.abrio, null);
});

test('Terminal_DentroDeLaVentana_ConLaFrase_Confirma', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = porTerminal(casa, { adentro: true, consola: true, frase: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.abrio, null, 'adentro no abre otra');
  assert.strictEqual(r.dentro, true, 'se anota, para que la cierren al vencer y espere un Enter al salir');
  assert.strictEqual(confirmados(casa).length, 1);
  assert.strictEqual(oa.coordinadoraConfirmada(casa), COORDINADORA);
});

test('Terminal_DentroDeLaVentana_SinLaFrase_NoConfirma', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = porTerminal(casa, { adentro: true, consola: true, frase: false });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.deepStrictEqual(confirmados(casa), []);
});

// 🔴 la marca la puede poner cualquiera: sin la consola comprobada no se pide la frase ni se confirma
test('Terminal_MarcaDeLaVentanaSinSuConsola_NoConfirma', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = porTerminal(casa, { adentro: true, consola: false, frase: true });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.strictEqual(r.abrio, null);
  assert.deepStrictEqual(confirmados(casa), []);
});

test('SinTerminal_EnWindows_NoAbreLaVentana_PideLaFirmaDeLaPestana', (t) => {
  const casa = casaNueva(t);
  designar(casa);
  const r = porTerminal(casa, { args: [] });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.strictEqual(r.abrio, null);
  assert.strictEqual(r.exigio, true);
  assert.deepStrictEqual(confirmados(casa), []);
});

test('Terminal_FueraDeWindows_NoAbreVentana_PideLaTerminal', (t) => {
  if (process.platform === 'win32') { t.skip('en Windows la variable no vuelve a la rama de /dev/tty'); return; }
  const casa = casaNueva(t);
  designar(casa);
  const r = porTerminal(casa, { plataforma: 'linux' });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.strictEqual(r.abrio, null);
  assert.match(r.stderr, /pide la terminal del dueño/);
});

// --- la designación por click -----------------------------------------------------------------------------------------

const ds = require(GUION);
const cwLib = require(path.join(PIPELINE_LIB, 'critical-waivers.js'));
const paths = (casa) => ds.accountPaths(casa);
/** Una designación por click con su confirmación del mismo comando, como la deja marker.js designate-relay. */
function porClick(casa, { sesion = COORDINADORA, ts = '2026-11-04T10:00:00.000Z', confirmada = true } = {}) {
  const d = { name: 'relay-designation', status: 'ok', ts, sesion, rol: 'coordinadora', quien: 'el dueño', via: 'click' };
  fs.appendFileSync(registro(casa), `${JSON.stringify(d)}\n`);
  if (confirmada) fs.appendFileSync(registro(casa), `${JSON.stringify(ds.confirmationRecord({ ...d, cita: null }, ts, { via: 'click' }))}\n`);
  return d;
}

// 🔴 Falla con: las dos lecturas de la confirmación que no coinciden para una designación sin frase.
test('ConfirmedDesignation_And_CoordinadoraConfirmada_ClickDesignation_Agree (T6)', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  assert.strictEqual(ds.confirmedDesignation(paths(casa)).ok, true);
  assert.strictEqual(oa.coordinadoraConfirmada(casa), COORDINADORA);
  const sin = casaNueva(t);
  porClick(sin, { confirmada: false });
  assert.strictEqual(ds.confirmedDesignation(paths(sin)).ok, false);
  assert.strictEqual(oa.coordinadoraConfirmada(sin), null);
});

// 🔴 Falla con: la confirmación de un click viejo que confirma la designación siguiente de la misma sesión.
test('ConfirmedDesignation_ConfirmationOfEarlierClick_DoesNotConfirmLater (T8)', (t) => {
  const casa = casaNueva(t);
  porClick(casa, { ts: '2026-11-04T09:00:00.000Z' });
  porClick(casa, { ts: '2026-11-04T10:00:00.000Z', confirmada: false });
  assert.strictEqual(cwLib.designacionVigente({ dir: paths(casa).state }).ts, '2026-11-04T10:00:00.000Z');
  assert.strictEqual(ds.confirmedDesignation(paths(casa)).ok, false);
  assert.strictEqual(oa.coordinadoraConfirmada(casa), null);
});

// 🔴 Falla con: un perfil que delega nombrar o retirar a la coordinadora, y la delegación que lo deja pasar.
test('DesignationFirmas_InDelegatedSigning_NeverDelegated (T25)', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  const perfil = () => ({ delegated_signing: ['designation-set', 'designation-withdraw', 'plan-approval'], delegated_machines: [{ id: 'm1' }] });
  for (const firma of ['designation-set', 'designation-withdraw']) {
    const r = ds.delegaSinVentana({ firma, sesion: COORDINADORA, destino: 'ses-otra', home: casa, estado: paths(casa).state, perfil, huella: () => ({ huella: 'm1' }) });
    assert.strictEqual(r.ok, false, firma);
    assert.match(r.motivo, /no se delega/, firma);
  }
});

// 🔴 Falla con: una firma que dejó de ser del dueño y que la coordinadora no puede firmar porque el perfil no la nombra;
// un perfil sin forma de devolvérsela al dueño; o una de ésas que sale sola como trámite, sin nadie (T-949).
test('DelegadasPorDefecto_SinNombrarlas_LaCoordinadoraLasFirma (T-949)', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  const cat = require(path.join(LIB, 'signatures.js'));
  const tramite = require(path.join(LIB, 'automatic-signing.js'));
  // en un equipo sin coordinadora acá, la ventana no dice por qué no se delegó: es lo normal para estas cinco
  const DSL = require(path.join(LIB, 'delegated-signing.js'));
  const otraMaquina = (perfil) => DSL.delegaSinVentana({ firma: 'lost-run', sesion: 'coord', destino: 'ses-a', home: casa, estado: paths(casa).state, perfil: () => perfil, huella: () => ({ huella: 'otra' }) });
  const deFabrica = otraMaquina({ relay_session: 'coordinadora', delegated_machines: [{ id: 'm' }] });
  assert.match(deFabrica.motivo, /approvals\.delegated_machines/);
  assert.ok(DSL.callarSinCoordinadora(deFabrica), 'sin nombrarla: la ventana calla');
  const nombrada = otraMaquina({ relay_session: 'coordinadora', delegated_machines: [{ id: 'm' }], delegated_signing: ['lost-run'] });
  assert.ok(!DSL.callarSinCoordinadora(nombrada), 'nombrada en el perfil: la ventana lo dice');
  // la designada misma desde una máquina fuera de la lista: el motivo sirve, se dice
  const laDesignada = DSL.delegaSinVentana({ firma: 'lost-run', sesion: COORDINADORA, destino: 'ses-a', home: casa, estado: paths(casa).state, perfil: () => ({ relay_session: 'coordinadora', delegated_machines: [{ id: 'm' }] }), huella: () => ({ huella: 'otra' }) });
  assert.match(laDesignada.motivo, /approvals\.delegated_machines/);
  assert.ok(!DSL.callarSinCoordinadora(laDesignada), 'la designada desde otra máquina: la ventana lo dice');
  // sin relay_session en el perfil: no hay coordinadora, la ventana calla
  const sinClave = DSL.delegaSinVentana({ firma: 'lost-run', sesion: COORDINADORA, destino: 'ses-a', home: casa, estado: paths(casa).state, perfil: () => ({ delegated_machines: [{ id: 'm' }] }), huella: () => ({ huella: 'm' }) });
  assert.match(sinClave.motivo, /relay_session/);
  assert.ok(DSL.callarSinCoordinadora(sinClave), 'sin relay_session: la ventana calla');
  const base = { relay_session: 'coordinadora', delegated_machines: [{ id: 'm1' }] };
  const pide = (firma, perfil) => ds.delegaSinVentana({ firma, sesion: COORDINADORA, destino: 'ses-otra', home: casa, estado: paths(casa).state, perfil: () => perfil, huella: () => ({ huella: 'm1' }) });
  assert.deepStrictEqual([...cat.DELEGADAS_POR_DEFECTO].sort(), ['adhoc-lane', 'autonomy-resume', 'compare-waiver', 'lost-run', 'lost-run:particion']);
  for (const firma of cat.DELEGADAS_POR_DEFECTO) {
    // el camino corto de fábrica sale marcado: el freno y el guion lo abren sólo con riesgo bajo (T-1026)
    const esperado = firma === 'adhoc-lane' ? { ok: true, maquina: 'm1', soloRiesgoBajo: true } : { ok: true, maquina: 'm1' };
    assert.deepStrictEqual(pide(firma, base), esperado, firma);
    assert.deepStrictEqual(pide(firma, { ...base, delegated_signing: 'off' }), esperado, `${firma}: «off» no la devuelve al dueño`);
    const reservada = pide(firma, { ...base, owner_only: [firma] });
    assert.strictEqual(reservada.ok, false, firma);
    assert.match(reservada.motivo, /approvals\.owner_only/, firma);
    // las llaves de siempre siguen: otra máquina no firma
    assert.strictEqual(pide(firma, { ...base, delegated_machines: [{ id: 'otra' }] }).ok, false, firma);
    assert.strictEqual(tramite.esDeTramite({ firma, perfil: () => ({}) }).ok, false, `${firma}: no sale sola como trámite`);
  }
  // reservar `lost-run` reserva también su forma de la partición
  assert.strictEqual(pide('lost-run:particion', { ...base, owner_only: ['lost-run'] }).ok, false);
  // las demás siguen pidiendo su nombre en el perfil
  const otra = pide('manual-test', base);
  assert.strictEqual(otra.ok, false);
  assert.match(otra.motivo, /no delega «manual-test»/);
});

// 🔴 Falla con: una designación por frase de antes de esta historia que ya no confirma.
test('ConfirmDesignation_QuoteDesignationFromBefore_StillConfirms (T31)', (t) => {
  const casa = casaNueva(t);
  designar(casa, { cita: 'vos coordinás' });
  const d = cwLib.designacionVigente({ dir: paths(casa).state });
  // el renglón que dejaba confirm-designation antes: con la huella de la frase
  fs.appendFileSync(registro(casa), `${JSON.stringify({ name: 'relay-designation-confirmed', status: 'ok', ts: '2026-11-02T00:01:00.000Z', sesion: d.sesion, designacion_ts: d.ts,
    cita_sha: require('crypto').createHash('sha256').update('vos coordinás').digest('hex') })}\n`);
  assert.strictEqual(ds.confirmedDesignation(paths(casa)).ok, true);
  assert.strictEqual(oa.coordinadoraConfirmada(casa), COORDINADORA);
});

// --- historia 8.314: una línea suelta no desplaza a la designación confirmada ------------------------------------------

const vigenteDe = (casa) => cwLib.designacionVigente({ dir: paths(casa).state });
/** Una designación por frase, sin confirmar: lo que dejó la prueba del 18/11 en el registro real. */
function suelta(casa, { sesion = 'ses-falsa', ts = '2026-11-04T11:00:00.000Z', cita = 'Esta sesion es la coordinadora' } = {}) {
  const d = { name: 'relay-designation', status: 'ok', ts, sesion, rol: 'coordinadora', quien: 'el dueño', cita };
  fs.appendFileSync(registro(casa), `${JSON.stringify(d)}\n`);
  return d;
}
const confirmarAMano = (casa, d, ts = '2026-11-04T12:00:00.000Z') => fs.appendFileSync(registro(casa), `${JSON.stringify(ds.confirmationRecord(d, ts))}\n`);
const retirar = (casa, sesion, ts = '2026-11-04T11:30:00.000Z') => fs.appendFileSync(registro(casa),
  `${JSON.stringify({ name: 'relay-designation', status: 'retirada', ts, sesion, rol: 'coordinadora', quien: 'la persona', via: 'click' })}\n`);

test('T10 Designacion_SinConfirmar_NoDesplaza @story-8.314 @ac-7', (t) => {
  const casa = casaNueva(t);
  porClick(casa, { sesion: 'ses-real' });
  const f = suelta(casa);
  const v = vigenteDe(casa);
  assert.strictEqual(v.sesion, 'ses-real');
  assert.deepStrictEqual({ sesion: v.pendiente.sesion, ts: v.pendiente.ts }, { sesion: f.sesion, ts: f.ts });
  assert.strictEqual(oa.coordinadoraConfirmada(casa), 'ses-real', 'la real sigue confirmada');
});

test('T11 Designacion_Confirmada_Reemplaza @story-8.314 @ac-8', (t) => {
  const casa = casaNueva(t);
  porClick(casa, { sesion: 'ses-real' });
  const f = suelta(casa);
  confirmarAMano(casa, f);
  const v = vigenteDe(casa);
  assert.strictEqual(v.sesion, 'ses-falsa');
  assert.strictEqual(v.pendiente, undefined);
  // una confirmación de otra hora o de otra frase no confirma la línea suelta
  for (const otra of [{ ts: '2026-11-04T11:59:00.000Z' }, { cita: 'otra frase' }]) {
    const c = casaNueva(t);
    porClick(c, { sesion: 'ses-real' });
    const g = suelta(c);
    confirmarAMano(c, { ...g, ...otra });
    assert.strictEqual(vigenteDe(c).sesion, 'ses-real', JSON.stringify(otra));
    assert.strictEqual(vigenteDe(c).pendiente.sesion, 'ses-falsa');
  }
});

test('T12 Designacion_SinConfirmadasORetirada @story-8.314 @ac-8 @ac-7', (t) => {
  // sin ninguna confirmada: vale la última, como hoy
  const sin = casaNueva(t);
  suelta(sin, { sesion: 'ses-a', ts: '2026-11-04T10:00:00.000Z' });
  suelta(sin, { sesion: 'ses-b', ts: '2026-11-04T10:05:00.000Z' });
  assert.strictEqual(vigenteDe(sin).sesion, 'ses-b');
  assert.strictEqual(vigenteDe(sin).pendiente, undefined);
  // la confirmada retirada, y después una suelta: la suelta
  const retirada = casaNueva(t);
  porClick(retirada, { sesion: 'ses-real' });
  retirar(retirada, 'ses-real');
  suelta(retirada, { ts: '2026-11-04T11:45:00.000Z' });
  assert.strictEqual(vigenteDe(retirada).sesion, 'ses-falsa');
  // la retirada de otra sesión no toca a la confirmada
  const otra = casaNueva(t);
  porClick(otra, { sesion: 'ses-real' });
  retirar(otra, 'ses-x');
  assert.strictEqual(vigenteDe(otra).sesion, 'ses-real');
  // la misma sesión confirmada, designada otra vez: manda la nueva, sin confirmar y sin pendiente
  const misma = casaNueva(t);
  porClick(misma, { sesion: 'ses-real' });
  suelta(misma, { sesion: 'ses-real', ts: '2026-11-04T12:30:00.000Z' });
  assert.strictEqual(vigenteDe(misma).ts, '2026-11-04T12:30:00.000Z');
  assert.strictEqual(vigenteDe(misma).pendiente, undefined);
  assert.strictEqual(oa.coordinadoraConfirmada(misma), null);
});

test('T13 Confirmar_ConfirmaLaPendiente @story-8.314 @ac-9', (t) => {
  const ow = require(path.join(LIB, 'owner-window.js'));
  for (const desde of ['ses-pend', COORDINADORA]) {
    const casa = casaNueva(t);
    designar(casa);
    assert.strictEqual(confirmar(casa).status, 0);
    const p = suelta(casa, { sesion: 'ses-pend', ts: '2026-11-02T05:00:00.000Z' });
    // el cuadro de la firma nombra a la pendiente, no a la vigente
    const d = ow.detalleDe('designation-confirm', 'node delegated-signing.js confirm-designation', null, casa, casa);
    assert.ok(d.linea.includes('ses-pend') && !d.linea.includes(COORDINADORA), d.linea);
    const r = confirmar(casa, { sesion: desde });
    assert.strictEqual(r.status, 0, `${desde}: ${r.stderr}`);
    assert.strictEqual(r.llamada.propia, desde);
    const ultimo = confirmados(casa).pop();
    assert.deepStrictEqual({ sesion: ultimo.sesion, ts: ultimo.designacion_ts }, { sesion: 'ses-pend', ts: p.ts }, desde);
    assert.strictEqual(vigenteDe(casa).sesion, 'ses-pend');
  }
  const casa = casaNueva(t);
  designar(casa);
  assert.strictEqual(confirmar(casa).status, 0);
  suelta(casa, { sesion: 'ses-pend', ts: '2026-11-02T05:00:00.000Z' });
  const antes = confirmados(casa).length;
  fs.rmSync(path.join(casa, 'llamada.json'), { force: true });   // la de la confirmación anterior
  const tercera = confirmar(casa, { sesion: 'ses-tercera' });
  assert.strictEqual(tercera.status, 1, tercera.stderr);
  assert.strictEqual(tercera.llamada, null, 'a la tercera no se le pide la firma');
  assert.strictEqual(confirmados(casa).length, antes);
});

test('T14 Plegar_MismaReglaQueLaLecturaEntera @story-8.314 @ac-10', (t) => {
  const cwr = require(path.join(LIB, 'coordination-writes.js'));
  const casa = casaNueva(t);
  const estado = paths(casa).state;
  porClick(casa, { sesion: 'ses-real' });
  assert.strictEqual(cwr.currentCoordinator({ stateDir: estado }).session, 'ses-real');
  // lo agregado se lee por partes, con la memoria
  suelta(casa);
  assert.strictEqual(cwr.currentCoordinator({ stateDir: estado }).session, 'ses-real', 'por partes');
  assert.strictEqual(vigenteDe(casa).sesion, 'ses-real', 'entera');
  const f = suelta(casa, { sesion: 'ses-otra', ts: '2026-11-04T11:10:00.000Z' });
  confirmarAMano(casa, f);
  assert.strictEqual(cwr.currentCoordinator({ stateDir: estado }).session, 'ses-otra');
  assert.strictEqual(vigenteDe(casa).sesion, 'ses-otra');
  // una memoria con la forma vieja (sólo la sesión) no se usa
  const log = registro(casa);
  const st = fs.statSync(log);
  const buf = fs.readFileSync(log);
  const vieja = { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, tail: buf.subarray(Math.max(0, st.size - 64)).toString('base64'), session: 'ses-falsa' };
  fs.mkdirSync(path.join(estado, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'coordination', cwr.MEMO), JSON.stringify(vieja));
  assert.strictEqual(cwr.currentCoordinator({ stateDir: estado }).session, 'ses-otra');
});

test('T15 Delegacion_LineaSuelta_NoCambiaQuienFirma @story-8.314 @ac-11', (t) => {
  const perfil = () => ({ relay_session: 'coordinadora', delegated_signing: ['plan-approval'], owner_only: [], delegated_machines: [{ id: 'maquina' }] });
  const huella = () => ({ huella: 'maquina' });
  const pide = (casa, sesion) => ds.delegaSinVentana({ firma: 'plan-approval', sesion, destino: 'ses-destino', estado: paths(casa).state, perfil, huella }).ok;
  // la primera fila: sólo la real, confirmada
  const sola = casaNueva(t);
  porClick(sola, { sesion: 'ses-real' });
  assert.deepStrictEqual([pide(sola, 'ses-real'), pide(sola, 'ses-falsa')], [true, false]);
  // la segunda: la línea suelta después (lo del 18/11): firma la real y no la falsa
  const conLinea = casaNueva(t);
  porClick(conLinea, { sesion: 'ses-real' });
  suelta(conLinea);
  assert.deepStrictEqual([pide(conLinea, 'ses-real'), pide(conLinea, 'ses-falsa')], [true, false]);
  // la tercera: además un renglón de confirmación falso, igual que hoy
  const conConfirmacion = casaNueva(t);
  porClick(conConfirmacion, { sesion: 'ses-real' });
  confirmarAMano(conConfirmacion, suelta(conConfirmacion));
  assert.deepStrictEqual([pide(conConfirmacion, 'ses-real'), pide(conConfirmacion, 'ses-falsa')], [false, true]);
});

// T-1026: el camino corto de riesgo bajo lo firma la coordinadora por delegación, sin que el perfil lo nombre. La
// clasificación la decide la máquina con los archivos de la lista, y queda escrita en el carril.
const LISTA_LIB = () => require(path.join(PIPELINE_LIB, 'adhoc-list.js'));
const sinRiesgo = () => null;

// 🔴 Falla con: un carril de sólo pruebas y documentación que la coordinadora no puede firmar sin que el perfil lo nombre,
// o que sale sin la marca que pide medir el riesgo bajo.
test('CarrilDeRiesgoBajo_LoFirmaLaCoordinadoraPorDelegacion (T-1026)', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  const base = { relay_session: 'coordinadora', delegated_machines: [{ id: 'm1' }] };
  const r = ds.delegaSinVentana({ firma: 'adhoc-lane', sesion: COORDINADORA, destino: 'ses-otra', home: casa, estado: paths(casa).state, perfil: () => base, huella: () => ({ huella: 'm1' }) });
  assert.deepStrictEqual(r, { ok: true, maquina: 'm1', soloRiesgoBajo: true });
  // nombrado en el perfil, la delegación de siempre: sin la marca del riesgo bajo
  const nombrado = ds.delegaSinVentana({ firma: 'adhoc-lane', sesion: COORDINADORA, destino: 'ses-otra', home: casa, estado: paths(casa).state, perfil: () => ({ ...base, delegated_signing: ['adhoc-lane'] }), huella: () => ({ huella: 'm1' }) });
  assert.deepStrictEqual(nombrado, { ok: true, maquina: 'm1' });
  assert.strictEqual(ds.delegadaDeFabrica('adhoc-lane', { perfil: () => base }), true);
  assert.strictEqual(ds.delegadaDeFabrica('adhoc-lane', { perfil: () => ({ delegated_signing: ['adhoc-lane'] }) }), false);
  // sólo pruebas y documentación de un producto, o guiones del arnés, sin cambio de datos: riesgo bajo
  const L = LISTA_LIB();
  const esBajo = (f) => /\/tests\//.test(f) || /\.md$/.test(f);
  const delArnes = (f) => f.startsWith('/arnes/');
  const bajo = L.clasificarCarril({ lista: ['/producto/tests/a.test.js', '/producto/docs/guia.md'], datos: 'sin-cambio', cwd: '/producto', riesgo: sinRiesgo, esBajo, delArnes });
  assert.strictEqual(bajo.nivel, 'bajo', bajo.motivo);
  assert.strictEqual(L.clasificarCarril({ lista: ['/arnes/scripts/lib/aviso.js'], datos: 'sin-cambio', cwd: '/arnes', riesgo: sinRiesgo, esBajo, delArnes }).nivel, 'bajo');
  // código de un producto, o un cambio de datos, no es riesgo bajo
  assert.strictEqual(L.clasificarCarril({ lista: ['/producto/src/sp.js'], datos: 'sin-cambio', cwd: '/producto', riesgo: sinRiesgo, esBajo, delArnes }).nivel, 'comun');
  assert.strictEqual(L.clasificarCarril({ lista: ['/producto/tests/a.test.js'], datos: 'cambia', cwd: '/producto', riesgo: sinRiesgo, esBajo, delArnes }).nivel, 'alto');
  assert.strictEqual(L.clasificarCarril({ lista: ['/producto/tests/a.test.js'], datos: undefined, cwd: '/producto', riesgo: sinRiesgo, esBajo, delArnes }).nivel, 'alto');
});

// 🔴 Falla con: un archivo de freno en la lista que no vuelve riesgo alto al carril, o que la coordinadora abre igual.
test('CarrilConUnArchivoDeFreno_EsRiesgoAlto (T-1026)', (t) => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carril-freno-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  const L = LISTA_LIB();
  const freno = path.join(repo, 'scripts', 'hooks', 'safety-guard.js');
  const c = L.clasificarCarril({ lista: [freno, path.join(repo, 'tests', 'a.test.js')], datos: 'sin-cambio', cwd: repo });
  assert.strictEqual(c.nivel, 'alto', c.motivo);
  assert.ok(c.regla, 'la regla queda escrita para auditarla');
  // el freno de la firma, con la marca de fábrica, no se lo ofrece a la coordinadora
  const ow = require(path.join(LIB, 'owner-window.js'));
  const pedido = JSON.stringify({ reason: 'arreglo del aviso del freno', allowedFiles: ['scripts/hooks/safety-guard.js'], maxFiles: 1, datos: 'sin-cambio' });
  const motivo = ow.pasaDelCupoDelegado(['marker.js', 'adhoc', 'set', pedido], 5, repo, { soloRiesgoBajo: true });
  assert.match(String(motivo), /riesgo alto/);
  // una prueba sola, de fábrica, sí se abre por delegación
  const prueba = JSON.stringify({ reason: 'arreglo de la prueba del aviso', allowedFiles: ['tests/aviso.test.js'], maxFiles: 1, datos: 'sin-cambio' });
  assert.strictEqual(ow.pasaDelCupoDelegado(['marker.js', 'adhoc', 'set', prueba], 5, repo, { soloRiesgoBajo: true }), null);
  // código de un producto, de fábrica, lo abre una persona
  const codigo = JSON.stringify({ reason: 'arreglo del calculo del total', allowedFiles: ['src/total.js'], maxFiles: 1, datos: 'sin-cambio' });
  assert.match(String(ow.pasaDelCupoDelegado(['marker.js', 'adhoc', 'set', codigo], 5, repo, { soloRiesgoBajo: true })), /sólo un camino corto de riesgo bajo/);
  // de un producto, sólo las pruebas y la documentación son de riesgo bajo: infraestructura, SQL, vistas, configuración o
  // dependencias, no (revisión de Fable)
  for (const rel of ['infra/main.tf', 'db/001.sql', 'Views/Index.cshtml', 'deploy.ps1', 'src/estilos.css', 'package.json', 'appsettings.json', 'Dockerfile',
    // dependencias y construcción en un .txt, e instrucciones de un agente en un .md (revisión de Fable del pedido)
    'requirements.txt', 'requirements-dev.txt', 'constraints.txt', 'CMakeLists.txt', 'CLAUDE.md', 'AGENTS.md', 'docs/CLAUDE.md',
    '.claude/commands/x.md', '.claude/agents/y.md', 'skills/z/SKILL.md', '.github/copilot-instructions.md']) {
    assert.notStrictEqual(L.clasificarCarril({ lista: [path.join(repo, rel)], datos: 'sin-cambio', cwd: repo }).nivel, 'bajo', rel);
  }
  assert.strictEqual(L.clasificarCarril({ lista: [path.join(repo, 'docs', 'guia.md'), path.join(repo, 'tests', 'a.test.js')], datos: 'sin-cambio', cwd: repo }).nivel, 'bajo');
  // un carril de riesgo bajo abierto por la coordinadora no se agranda sin firma con algo que ya no lo es
  const actual = { allowedFiles: [path.join(repo, 'tests', 'a.test.js')], via: 'delegacion', reason: 'arreglo de la prueba del aviso', maxFiles: 5, datos: 'sin-cambio', riesgo: { nivel: 'bajo' } };
  const ampliar = (extra) => L.ampliacionSinFirma({ actual, nueva: [...actual.allowedFiles, path.join(repo, extra)], reason: actual.reason, otraSesion: false, firmaVigente: true, riesgo: sinRiesgo });
  const conCodigo = ampliar('src/a.js');
  assert.strictEqual(conCodigo.ok, false);
  assert.match(conCodigo.motivo, /riesgo bajo/);
  assert.strictEqual(ampliar(path.join('tests', 'b.test.js')).ok, true, 'otra prueba sí se suma sin firma');
  // abierto por una persona, la ampliación sigue como siempre
  assert.strictEqual(L.ampliacionSinFirma({ actual: { ...actual, via: 'ventana' }, nueva: [...actual.allowedFiles, path.join(repo, 'src', 'a.js')], reason: actual.reason, otraSesion: false, firmaVigente: true, riesgo: sinRiesgo }).ok, true);
});

// 🔴 Falla con: un perfil que pone el camino corto en approvals.owner_only y la coordinadora que lo firma igual.
test('CarrilDeRiesgoBajo_ElPerfilLoVuelveSoloDelDueno (T-1026)', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  const perfil = () => ({ relay_session: 'coordinadora', delegated_machines: [{ id: 'm1' }], owner_only: ['adhoc-lane'] });
  const r = ds.delegaSinVentana({ firma: 'adhoc-lane', sesion: COORDINADORA, destino: 'ses-otra', home: casa, estado: paths(casa).state, perfil, huella: () => ({ huella: 'm1' }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /approvals\.owner_only/);
});

// 🔴 Falla con: en el repo del arnés, un archivo que decide qué abre el camino corto o quién firma que sale de riesgo
// bajo; un guion común del arnés que no; una carpeta suelta con el nombre del arnés que cuenta como del arnés; o el guion
// del carril que abre de fábrica uno que no es de riesgo bajo.
test('CarrilEnElArnes_LoQueDecideElCarril_EsRiesgoAlto (T-1026)', (t) => {
  // el repo de esta prueba, de verdad (con su git y su origin), y su propio criterio: una copia sin remoto no se reconoce
  // como el arnés
  const REPO = fs.realpathSync(path.resolve(__dirname, '..', '..'));
  const L = require(path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-list.js'));
  const nivel = (rel) => L.clasificarCarril({ lista: [path.join(REPO, rel)], datos: 'sin-cambio', cwd: REPO, riesgo: sinRiesgo }).nivel;
  for (const rel of ['skills/tycon-pipeline/scripts/lib/adhoc-list.js', 'skills/tycon-pipeline/scripts/lib/risk-paths.js', 'skills/tycon-pipeline/scripts/lib/review-rounds.js',
    'skills/tycon-pipeline/scripts/lib/atdd-order.js', 'scripts/lib/harness-repo.js', 'scripts/lib/signatures.js', 'scripts/lib/delegation-routing.js']) {
    assert.strictEqual(nivel(rel), 'alto', rel);
  }
  assert.strictEqual(nivel('scripts/lib/notify.js'), 'bajo', 'un guion común del arnés');
  // fuera de un repo de git, el nombre de la carpeta no lo vuelve del arnés
  const suelta = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-harness-')));
  t.after(() => fs.rmSync(suelta, { recursive: true, force: true }));
  assert.strictEqual(L.clasificarCarril({ lista: [path.join(suelta, 'scripts', 'lib', 'x.js')], datos: 'sin-cambio', cwd: suelta, riesgo: sinRiesgo }).nivel, 'comun');
  // la negativa del guion del carril: de fábrica y por delegación, sólo el de riesgo bajo
  const comun = { nivel: 'comun', motivo: 'src/a.js es de un producto' };
  assert.match(String(L.negativaDeFabrica({ via: 'delegacion', clasificacion: comun, deFabrica: true })), /sólo un camino corto de riesgo bajo/);
  assert.strictEqual(L.negativaDeFabrica({ via: 'delegacion', clasificacion: { nivel: 'bajo' }, deFabrica: true }), null);
  assert.strictEqual(L.negativaDeFabrica({ via: 'delegacion', clasificacion: comun, deFabrica: false }), null, 'con el perfil que lo nombra');
  assert.strictEqual(L.negativaDeFabrica({ via: 'ventana', clasificacion: comun, deFabrica: true }), null, 'con una persona');
});

// 🔴 Falla con: la vuelta extra que en un repo del arnés sigue esperando al dueño, la de un producto (también pedida desde
// una carpeta del arnés) o sin ejecución abierta que firma la coordinadora con el dueño presente, o la que ella firma aunque el perfil la reserve.
test('ExtraRound_HarnessRepo_CoordinatorSigns', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  const { execFileSync } = require('child_process');
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  const arnes = path.join(casa, 'arbol');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const repo = (nombre) => {
    const d = path.join(casa, nombre);
    execFileSync('git', ['init', '-q', d], { windowsHide: true });
    execFileSync('git', ['-C', d, 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    return d;
  };
  const base = { relay_session: 'coordinadora', delegated_machines: [{ id: 'm1' }] };
  const publico = repo('tycon-harness');
  // el repo sale de la ejecución de la sesión que pide; la carpeta desde donde pide es siempre la del arnés
  const estado = path.join(casa, '.tycon', 'state');
  const marcador = path.join(estado, 'active', 'ses-otra.json');
  fs.mkdirSync(path.dirname(marcador), { recursive: true });
  const pide = (donde, perfil = base) => {
    fs.rmSync(marcador, { force: true });
    if (donde) fs.writeFileSync(marcador, JSON.stringify({ storyId: '1.1', repoPath: donde, storyPath: path.join(donde, 'story-1-1.md') }));
    return ds.delegaSinVentana({ firma: 'extra-round', sesion: COORDINADORA, destino: 'ses-otra', home: casa,
      estado, perfil: () => perfil, huella: () => ({ huella: 'm1' }), ausente: false, arnes, repo: publico });
  };
  for (const d of [publico, repo('harness-maintainers')]) assert.deepStrictEqual(pide(d), { ok: true, maquina: 'm1' }, d);
  for (const d of [repo('juguete-producto'), undefined, path.join(casa, 'no-existe')]) assert.strictEqual(pide(d).ok, false, String(d));
  // con un producto entre los repos hermanos que declara, o con un hermano que no está en disco, sigue siendo del dueño
  const perfil = repo('harness-team-profile');
  const declara = (nombre) => {
    fs.mkdirSync(path.join(perfil, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(perfil, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos: [${nombre}]\n`);
    return pide(perfil).ok;
  };
  assert.deepStrictEqual(['tycon-harness', 'juguete-producto', 'no-esta-en-disco'].map(declara), [true, false, false]);
  assert.match(pide(publico, { ...base, owner_only: ['extra-round'] }).motivo, /approvals\.owner_only/);
  assert.match(pide(publico, { ...base, levels: { 'extra-round': 3 } }).motivo, /subió el nivel/);
});

// 🔴 Falla con: la vuelta extra que espera días al dueño ausente, la que firma la coordinadora con el dueño presente, o
// la ausencia que suelta otra firma del dueño (T-1296).
test('ExtraRound_OwnerAway_CoordinatorSigns (T-1296)', (t) => {
  const casa = casaNueva(t);
  porClick(casa);
  const cat = require(path.join(LIB, 'signatures.js'));
  const tramite = require(path.join(LIB, 'automatic-signing.js'));
  const base = { relay_session: 'coordinadora', delegated_machines: [{ id: 'm1' }] };
  const pide = (perfil, ausente, firma = 'extra-round') => ds.delegaSinVentana({ firma, sesion: COORDINADORA, destino: 'ses-otra', home: casa,
    estado: paths(casa).state, perfil: () => perfil, huella: () => ({ huella: 'm1' }), ausente });
  assert.deepStrictEqual(pide(base, true), { ok: true, maquina: 'm1' });
  const presente = pide(base, false);
  assert.strictEqual(presente.ok, false);
  assert.match(presente.motivo, /sólo del dueño/);
  // sin la respuesta inyectada mide la casa: sin marca ni mensajes anotados, el dueño cuenta como presente
  assert.strictEqual(pide(base, undefined).ok, false);
  // con la marca de ausente puesta, la coordinadora firma
  // stable-data: owner-away.js mide la marca contra el reloj real; no se compara con nada guardado
  fs.writeFileSync(path.join(paths(casa).state, 'owner-away.json'), JSON.stringify({ setAt: new Date().toISOString(), quien: COORDINADORA, frase: 'me voy a dormir' }));
  assert.deepStrictEqual(pide(base, undefined), { ok: true, maquina: 'm1' });
  // lo que no se lee cuenta como presente: la respuesta que falla, o la marca rota
  assert.strictEqual(pide(base, () => { throw new Error('roto'); }).ok, false);
  fs.writeFileSync(path.join(paths(casa).state, 'owner-away.json'), '{ roto');
  assert.strictEqual(pide(base, undefined).ok, false);
  // el perfil la sigue reservando al dueño
  assert.match(pide({ ...base, owner_only: ['extra-round'] }, true).motivo, /approvals\.owner_only/);
  assert.match(pide({ ...base, levels: { 'extra-round': 3 } }, true).motivo, /subió el nivel/);
  // la ausencia no suelta otra firma del dueño, ni vuelve trámite a la vuelta extra
  const otra = cat.LEVELS.find((l) => l.level === 2 && l.id !== 'extra-round' && !cat.isForm(l.id) && !cat.delegable(l.id) && !ds.NUNCA_DELEGABLES.has(l.id)).id;
  assert.strictEqual(pide(base, true, otra).ok, false, otra);
  assert.strictEqual(tramite.esDeTramite({ firma: 'extra-round', perfil: () => ({}) }).ok, false);
});
