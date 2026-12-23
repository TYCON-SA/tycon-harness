#!/usr/bin/env node
'use strict';
/**
 * owner-next-same-decider.test.js — owner-next le da a la coordinadora como suya sólo lo que el freno le deja firmar (T-1452).
 *
 * El caso: el #2960 cambiaba un freno, y su constancia (aprobar el cambio de control, `run-base-controls.sh approve`) quedó
 * en la lista de firmas. owner-next la marcó como delegable («firmala vos») porque el perfil la delega; la coordinadora la
 * corrió y el freno la negó (ESC-C7): esa constancia la CI la pide con el cuadro del dueño, y el freno no la delega. Costó
 * una vuelta. Antes pasó lo mismo con el carril (T-1414). La causa: owner-next decidía con su propia regla.
 *
 *   T1 la constancia de un cambio de control de otra sesión, con la CI pidiendo el cuadro, no va como delegada
 *   T2 con la CI en aviso (no pide el cuadro), la misma fila sí va como delegada: la regla es la del freno, no otra
 *   T3 para cada firma que se pide para otra sesión, owner-next y el freno contestan lo mismo (con la delegación a favor)
 *   T4 la refirma tras traer main, que también lleva el cuadro, tampoco va como delegada
 *   T5 en Windows el freno no delega: la lista tampoco le da nada a la coordinadora como suyo
 *   T6 el renglón que el freno desvió a la coordinadora (`delegable`, el que comprueba owner-next) también le pregunta
 *      al freno: la refirma con el cuadro en la CI va a una persona; con la CI en aviso, a la coordinadora
 *   T16a el freno y owner-next dan la respuesta del lugar único (who-signs.js `quienFirma`), diga lo que diga el perfil
 *   T16b el freno contesta lo mismo que antes de preguntarle al lugar único, caso por caso (delegation-before.json)
 *   y la envoltura de modes.js que recuerda las preguntas a git: sólo las de las carpetas de juguete, el resto tal cual
 *
 * Mutaciones que las ponen en rojo: volver a preguntarle sólo al perfil (`delegaSinVentana`) en `viaQueAnda` (T1, T3, T4);
 * no pasarle la plataforma (T5); sacar la pregunta al freno de `delegable` (T6); decidir la delegación en la ventana (T16a);
 * tragarse el error de la delegación o de la medición del camino corto, o preguntar sin `contexto.solo` (T16b).
 *
 * Una HOME de laboratorio y carpetas temporales; nada toca la casa real.
 * Correr: node --test scripts/tests/owner-next-same-decider.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// primero lo de git recordado y el arnés sin el perfil del equipo: las bibliotecas los toman al cargarse
const M = require('./fixtures/who-signs/modes.js');
M.recordarLoDeGit();
require('./lib/without-team-profile.js');

const RAIZ = path.join(__dirname, '..', '..');
const WS = require(path.join(RAIZ, 'scripts', 'lib', 'who-signs.js'));
const sl = require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js'));
const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
const sra = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
const DR = require(path.join(RAIZ, 'scripts', 'lib', 'delegation-routing.js'));
const CW = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
const { SIGNATURES } = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));

const creadas = [];
const tmp = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); creadas.push(d); return d; };
process.on('exit', () => { for (const d of creadas) fs.rmSync(d, { recursive: true, force: true }); });
const CONTROLES = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
// las rutas dentro del texto del comando: en Windows, con `/` (lib/shell-path.js)
const { sh } = require('./lib/shell-path.js');

function escenario(firma = 'control-change') {
  const casa = tmp('owner-next-same-home-');
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  const repo = tmp('owner-next-same-repo-');
  const comando = firma === 'refresh-after-main'
    ? sh`bash ${CONTROLES} approve --root ${repo} --base origin/main`
    : sh`bash ${CONTROLES} approve --root ${repo}`;
  const fila = { id: `firma-${firma}`, firma, destino: 'ses-rattin', comando, cwd: repo, title: 'aprobar el cambio de control' };
  return { casa, repo, comando, fila };
}
// la delegación del perfil a favor: la que en el #2960 dijo que sí
const aFavor = () => ({ ok: true });
const conModo = (m, fn) => {
  const antes = sra.MODO;
  sra.MODO = m;
  try { return fn(); } finally { sra.MODO = antes; }
};

test('T1 ControlChange_DeOtraSesion_ConCuadroEnLaCI_NoVaComoDelegada (T-1452)', () => {
  conModo('freno', () => {
    const E = escenario();
    assert.strictEqual(sra.pideCuadro('control-change'), true, 'la CI en freno pide el cuadro del dueño en esta constancia');
    const v = sl.viaQueAnda(E.fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: aFavor, plataforma: 'darwin' });
    assert.ok(!(v && v.delegada), `la lista no se la da a la coordinadora: el freno se la niega. Salió: ${JSON.stringify(v)}`);
  });
});

test('T2 ControlChange_ConLaCIEnAviso_VaComoDelegada (T-1452)', () => {
  conModo('aviso', () => {
    const E = escenario();
    const v = sl.viaQueAnda(E.fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: aFavor, plataforma: 'darwin' });
    assert.ok(v && v.delegada, `sin el cuadro en la CI, el freno la delega y la lista también: ${JSON.stringify(v)}`);
  });
});

test('T3 OwnerNextYElFreno_ContestanLoMismo_EnCadaFirmaParaOtraSesion (T-1452)', () => {
  const E = escenario();
  const desacuerdos = [];
  for (const s of SIGNATURES.filter((x) => x.kind === 'guion' && x.otherSession === 'yes')) {
    const fila = { ...E.fila, id: `firma-${s.id}`, firma: s.id };
    const v = sl.viaQueAnda(fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: aFavor, plataforma: 'darwin' });
    const delFreno = ow.delegacionDelFreno({ pendientes: [s.id], firmaGuion: s.id, sesion: 'ses-coord', destino: 'ses-rattin', casa: E.casa, delegacion: aFavor });
    const laLista = Boolean(v && v.delegada);
    // la lista puede ser más estricta que el freno (el plan de una historia delicada lo da una persona), nunca menos
    if (laLista && !delFreno.delegada) desacuerdos.push(s.id);
  }
  assert.deepStrictEqual(desacuerdos, [], 'owner-next delega lo que el freno niega');
});

test('T4 Refirma_DeOtraSesion_ConCuadroEnLaCI_NoVaComoDelegada (T-1452)', () => {
  conModo('freno', () => {
    const E = escenario('refresh-after-main');
    const v = sl.viaQueAnda(E.fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: aFavor, plataforma: 'darwin' });
    assert.ok(!(v && v.delegada), `la refirma lleva el cuadro en la CI: ${JSON.stringify(v)}`);
  });
});

test('T5 EnWindows_LaListaNoDelega_ComoElFreno (T-1452)', () => {
  conModo('aviso', () => {
    const E = escenario();
    const v = sl.viaQueAnda(E.fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: aFavor, plataforma: 'win32' });
    assert.ok(!(v && v.delegada), `en Windows el freno no delega: ${JSON.stringify(v)}`);
    const delFreno = ow.delegacionDelFreno({ pendientes: ['control-change'], firmaGuion: 'control-change', sesion: 'ses-coord', destino: 'ses-rattin', casa: E.casa, delegacion: aFavor, enWindows: true });
    assert.strictEqual(delFreno.delegada, null);
  });
});

// la coordinadora designada, confirmada y viva, y las dos sesiones en el mapa: lo que lee `delegable`
function conCoordinadora(E, fn) {
  const antes = { encendida: sl.encendida, sesiones: sl.sesiones, viva: sl.coordinadoraViva, designacion: CW.designacionVigente };
  sl.encendida = () => true;
  sl.sesiones = () => ({ mapa: new Map([['ses-coord', { cwd: E.repo }], ['ses-rattin', { cwd: E.repo }]]), sinDato: false });
  sl.coordinadoraViva = () => 'ses-coord';
  CW.designacionVigente = () => ({ sesion: 'ses-coord' });
  try { return fn(); } finally {
    sl.encendida = antes.encendida; sl.sesiones = antes.sesiones; sl.coordinadoraViva = antes.viva; CW.designacionVigente = antes.designacion;
  }
}

test('T6 RenglonDesviado_LePreguntaAlFreno_ConCuadroVaAUnaPersona (T-1452)', () => {
  const E = escenario('refresh-after-main');
  const palabras = ow.canonica(E.comando);
  assert.ok(palabras, 'el pedido se lee');
  const pregunta = () => DR.delegable({ firma: 'refresh-after-main', destino: 'ses-rattin', casa: E.casa, palabras, cwd: E.repo, delegacion: aFavor, plataforma: 'darwin' });
  conCoordinadora(E, () => {
    const conCuadro = conModo('freno', pregunta);
    assert.strictEqual(conCuadro.ok, false, `con el cuadro en la CI no va a la coordinadora: ${JSON.stringify(conCuadro)}`);
    assert.strictEqual(conCuadro.aLaPersona, true, 'pasa a una persona');
    const sinCuadro = conModo('aviso', pregunta);
    assert.strictEqual(sinCuadro.ok, true, `con la CI en aviso, el freno la delega: ${JSON.stringify(sinCuadro)}`);
  });
});

// corre `fn` con `quienFirma` reemplazada por una que contesta siempre `r`, y devuelve lo que le preguntaron
function conQuienFirma(r, fn) {
  const antes = WS.quienFirma;
  const pedidos = [];
  WS.quienFirma = (p) => { pedidos.push(p); return r; };
  try { fn(); } finally { WS.quienFirma = antes; }
  return pedidos;
}

test('T16a DelegacionDelFreno_PreguntaAlLugarUnico @story-10.35 @ac-16', () => {
  const E = escenario();
  const fila = { ...E.fila, id: 'firma-lost-run', firma: 'lost-run' };
  const pedido = { pendientes: ['lost-run'], firmaGuion: 'lost-run', sesion: 'ses-coord', destino: 'ses-rattin', casa: E.casa };
  const enContra = () => ({ ok: false, motivo: 'el perfil, en contra' });
  // el perfil contesta al revés que el lugar único: si la ventana decidiera por su cuenta, se vería
  const deLaCoordinadora = { quien: 'coordinadora', regla: 'delegacion', motivo: 'de juguete', crudo: 'de juguete', delegacion: { ok: true, maquina: 'juguete' } };
  let pedidos = conQuienFirma(deLaCoordinadora, () => {
    assert.deepStrictEqual(ow.delegacionDelFreno({ ...pedido, delegacion: enContra }).delegada, { ok: true, maquina: 'juguete' }, 'el freno da lo que dijo el lugar único');
    const v = sl.viaQueAnda(fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: enContra });
    assert.ok(v && v.delegada, `owner-next, lo mismo: ${JSON.stringify(v)}`);
  });
  assert.deepStrictEqual(pedidos.map((p) => [p.firma, p.sesion, p.destino]), [['lost-run', 'ses-coord', 'ses-rattin'], ['lost-run', 'ses-coord', 'ses-rattin']]);
  const delDueno = { quien: 'dueno', regla: 'delegacion', motivo: 'de juguete', crudo: 'de juguete', delegacion: { ok: false, motivo: 'lo dice el lugar único' } };
  pedidos = conQuienFirma(delDueno, () => {
    const r = ow.delegacionDelFreno({ ...pedido, delegacion: aFavor });
    assert.strictEqual(r.delegada, null, 'el freno no la delega');
    assert.strictEqual(r.sinDelegar, 'lo dice el lugar único');
    const v = sl.viaQueAnda(fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Rattin', delegacion: aFavor });
    assert.ok(!(v && v.delegada), `owner-next, tampoco: ${JSON.stringify(v)}`);
  });
  assert.strictEqual(pedidos.length, 2);
  // el cuadro de la CI también lo contesta el lugar único
  const antes = WS.pideCuadro;
  WS.pideCuadro = () => true;
  try { assert.strictEqual(ow.pideCuadroDe(['lost-run']), true, 'pideCuadroDe pregunta al lugar único'); } finally { WS.pideCuadro = antes; }
});

test('T16b DelegacionDelFreno_MismaRespuestaAntesYDespues @story-10.35 @ac-16 @ac-26', () => {
  const grabada = M.delegacionGrabada();
  const esc = M.armar();
  creadas.push(path.dirname(esc.repo), ...Object.values(esc.modos).map((m) => m.casa));
  const casos = M.casosDeLaDelegacion(esc);
  assert.deepStrictEqual(casos.map((c) => c.id).filter((id) => !(id in grabada)), [], 'casos sin grabar: node scripts/tests/fixtures/who-signs/modes.js --write-delegation');
  assert.deepStrictEqual(Object.keys(grabada).filter((id) => !casos.some((c) => c.id === id)), [], 'casos grabados de más: se borran a mano');
  const distintos = [];
  for (const caso of casos) {
    const ahora = JSON.stringify(M.delegacionDe(esc, caso));
    const antes = JSON.stringify(grabada[caso.id]);
    if (ahora !== antes) distintos.push(`${caso.id}\n  antes: ${antes}\n  ahora: ${ahora}`);
  }
  assert.deepStrictEqual(distintos, [], `cambió la respuesta de ${distintos.length} casos:\n${distintos.slice(0, 12).join('\n')}`);
});

test('RecordarLoDeGit_RecuerdaSoloElGitDeJuguete_ElRestoPasaTalCual (la envoltura de modes.js)', () => {
  const { execFileSync } = require('child_process');
  // lo que no es el git de juguete pasa con sus argumentos y sus opciones
  assert.strictEqual(execFileSync(process.execPath, ['-e', 'process.stdout.write("tal cual")'], { encoding: 'utf8' }), 'tal cual');
  // el git de una carpeta de juguete se pregunta una vez: borrada la carpeta, contesta lo recordado
  const juguete = tmp('who-signs-envoltura-');
  execFileSync('git', ['init', '-q', juguete], { stdio: 'ignore' });
  const pregunta = ['-C', juguete, 'rev-parse', '--is-inside-work-tree'];
  assert.strictEqual(execFileSync('git', pregunta, { encoding: 'utf8' }).trim(), 'true');
  fs.rmSync(path.join(juguete, '.git'), { recursive: true, force: true });
  assert.strictEqual(execFileSync('git', pregunta, { encoding: 'utf8' }).trim(), 'true');
  // fuera de las carpetas de juguete no recuerda nada: borrado el repo, la misma pregunta vuelve a correr y git dice que no
  const otra = tmp('envoltura-real-');
  execFileSync('git', ['init', '-q', otra], { stdio: 'ignore' });
  const deVerdad = ['-C', otra, 'rev-parse', '--is-inside-work-tree'];
  const sinTecho = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(otra) } };
  assert.strictEqual(execFileSync('git', deVerdad, sinTecho).trim(), 'true');
  fs.rmSync(path.join(otra, '.git'), { recursive: true, force: true });
  assert.throws(() => execFileSync('git', deVerdad, sinTecho));
});
