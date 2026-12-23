#!/usr/bin/env node
'use strict';
/**
 * owner-key.test.js — la llave del dueño (T-1275): la suspensión puesta en esta máquina con un click del dueño, sin pedido
 * al perfil.
 *
 *   T1 deLaLlave: sin llave, con una vencida o mal escrita no rige; con una a 7 días o menos, rige en sus repos
 *   T2 delPerfil junta el perfil y la llave: rige si rige una; los repos de las dos; la fecha de cada repo
 *   T2b hastaEn: la fecha del repo de la carpeta, no la más lejana de las dos
 *   T3 rigeAqui: la llave sola suspende en la carpeta de un repo de su lista, y no en otro
 *   T4 owner-key.js pedido: fecha a más de 7 días, ya pasada o sin repos, no vale; la que vale lleva el motivo; el cuadro
 *      de la decisión dice la fecha, los repos y lo que queda afuera
 *   T5 on con el click del dueño escribe la llave, la anota y avisa; por la delegación o lo hecho y avisado, no escribe
 *   T6 on con un pedido que no vale no pide la firma; off la saca y la anota; status dice lo que hay
 *   T7 la firma owner-key: nivel 3, sólo del dueño, nunca delegable, tampoco con la suspensión puesta
 *   T8 la delegación lee la llave: con la llave en la casa, la coordinadora firma lo que firma suspendida, y no owner-key
 *
 * stable-data: casas y repos en carpetas temporales; nunca toca la casa real, el perfil instalado ni la red.
 * Correr: node --test scripts/tests/owner-key.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const S = require(path.join(RAIZ, 'scripts', 'lib', 'suspension.js'));
const K = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'owner-key.js'));
const CAT = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));

const tmp = (t, p) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* es temporal */ } });
  return d;
};
const dia = (n, base = new Date()) => {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ponerLlave = (home, llave) => {
  const ruta = S.rutaDeLaLlave(home);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, JSON.stringify(llave));
  return ruta;
};
const repoCon = (t, nombre) => {
  const repo = tmp(t, 'llave-repo-');
  execFileSync('git', ['init', '-q', repo], { windowsHide: true });
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://example.invalid/org/${nombre}.git`], { windowsHide: true });
  return repo;
};
// los avisos del guion: nunca por los canales reales de la sesión
const avisos = [];
// lo que escribe y avisa el guion, capturado sin tocar la consola de la prueba
const capturar = (fn) => {
  const dicho = [];
  const [log, err] = [console.log, console.error];
  console.log = (...a) => dicho.push(a.join(' '));
  console.error = (...a) => dicho.push(a.join(' '));
  try { return { r: fn(), dicho: dicho.join('\n') }; } finally { console.log = log; console.error = err; }
};

test('T1 OwnerKey_DeLaLlave_RigeSoloLaQueVale', (t) => {
  const home = tmp(t, 'llave-casa-');
  assert.deepStrictEqual(S.deLaLlave({ home }), { activa: false });
  ponerLlave(home, { until: dia(-1), repos: ['tycon-harness'] });
  assert.strictEqual(S.deLaLlave({ home }).activa, false, 'vencida no rige');
  ponerLlave(home, { until: dia(9), repos: ['tycon-harness'] });
  assert.strictEqual(S.deLaLlave({ home }).activa, false, 'a más de 7 días no rige');
  fs.writeFileSync(S.rutaDeLaLlave(home), '{ roto');
  assert.strictEqual(S.deLaLlave({ home }).activa, false, 'ilegible no rige');
  ponerLlave(home, { until: dia(2), repos: [' tycon-harness '] });
  assert.deepStrictEqual(S.deLaLlave({ home }), { activa: true, hasta: dia(2), repos: ['tycon-harness'], origen: 'llave' });
});

test('T2 OwnerKey_Juntar_PerfilYLlave', () => {
  const no = { activa: false };
  const perfil = { activa: true, hasta: dia(1), repos: ['a'] };
  const llave = { activa: true, hasta: dia(3), repos: ['b', 'a'], origen: 'llave' };
  assert.deepStrictEqual(S.juntar(no, no), no);
  assert.strictEqual(S.juntar(no, llave), llave);
  assert.strictEqual(S.juntar(perfil, no), perfil);
  const ambas = S.juntar(perfil, llave);
  assert.strictEqual(ambas.activa, true);
  assert.strictEqual(ambas.hasta, dia(3));
  assert.deepStrictEqual(ambas.repos.sort(), ['a', 'b']);
  // cada repo con su fecha: «a» lo nombran las dos y vale la más lejana; con el perfil hasta mañana y la llave en otro
  // repo, el del perfil dice mañana
  assert.deepStrictEqual(ambas.porRepo, { a: dia(3), b: dia(3) });
  const separadas = S.juntar(perfil, { activa: true, hasta: dia(3), repos: ['b'], origen: 'llave' });
  assert.deepStrictEqual(separadas.porRepo, { a: dia(1), b: dia(3) });
});

test('T2b OwnerKey_HastaEn_LaFechaDeSuRepo', (t) => {
  const a = repoCon(t, 'a');
  const otro = repoCon(t, 'c');
  const susp = S.juntar({ activa: true, hasta: dia(1), repos: ['a'] }, { activa: true, hasta: dia(3), repos: ['b'], origen: 'llave' });
  assert.strictEqual(S.hastaEn(susp, a), dia(1));
  assert.strictEqual(S.hastaEn(susp, otro), dia(3), 'fuera de la lista, la fecha general');
  assert.strictEqual(S.hastaEn({ activa: true, hasta: dia(2), repos: ['a'] }, a), dia(2), 'una sola fuente');
});

test('T3 OwnerKey_RigeAqui_SoloEnSusRepos', (t) => {
  const home = tmp(t, 'llave-casa-');
  const arnes = repoCon(t, 'tycon-harness');
  const producto = repoCon(t, 'producto-x');
  // ni la casa ni el arnés de prueba traen perfil del equipo: rige sólo la llave. Sin `arnes`, el perfil sería el del
  // árbol que corre la prueba, y una suspensión vigente en él (la del árbol armado de la noche) la ponía en rojo.
  const sinPerfil = tmp(t, 'llave-arnes-');
  assert.strictEqual(S.rigeAqui({ cwd: arnes, home, arnes: sinPerfil }), null);
  ponerLlave(home, { until: dia(1), repos: ['tycon-harness'] });
  assert.deepStrictEqual(S.rigeAqui({ cwd: arnes, home, arnes: sinPerfil }), { hasta: dia(1) });
  assert.strictEqual(S.rigeAqui({ cwd: producto, home, arnes: sinPerfil }), null);
});

test('T4 OwnerKey_Pedido_ValidaLaFechaYLosRepos', () => {
  assert.match(K.pedido(['--until', dia(8), '--repos', 'x']).problema, /7 días/);
  assert.match(K.pedido(['--until', dia(-1), '--repos', 'x']).problema, /ya pasó/);
  assert.match(K.pedido(['--until', dia(1)]).problema, /repos/);
  assert.match(K.pedido(['--until', 'mañana', '--repos', 'x']).problema, /AAAA-MM-DD/);
  assert.deepStrictEqual(K.pedido(['--until', dia(0), '--repos', 'a, b', '--reason', 'la  suspensión\ntardó']).valor,
    { until: dia(0), repos: ['a', 'b'], reason: 'la suspensión tardó' });
  assert.match(K.resumenDe({ until: dia(1), repos: ['a'] }), /hasta el .* en a$/);
  // el cuadro de la decisión: sólo `on`, con un pedido que vale
  assert.match(K.cuerpoDelCuadro(['on', '--until', dia(1), '--repos', 'tycon-harness']).texto, /^¿Pongo la llave en esta máquina hasta el .* en tycon-harness\? .*no producción, borrado ni forzado/);
  assert.ok(K.cuerpoDelCuadro(['off']).problema);
  assert.match(K.cuerpoDelCuadro(['on', '--until', dia(8), '--repos', 'x']).problema, /7 días/);
});

test('T5 OwnerKey_On_SoloConElClickDelDueno', (t) => {
  const argv = ['--until', dia(1), '--repos', 'tycon-harness'];
  for (const via of ['delegacion', 'revision', 'avisado', 'ventana', 'mensaje']) {
    const home = tmp(t, 'llave-casa-');
    const { r, dicho } = capturar(() => K.on(argv, { aviso: avisos.push.bind(avisos), home, propia: 's-1', exigir: () => ({ codigo: 0, via, sesion: 'COORD' }) }));
    assert.strictEqual(r, 1, via);
    assert.match(dicho, /sólo una persona/);
    assert.strictEqual(fs.existsSync(S.rutaDeLaLlave(home)), false, `${via}: no escribe la llave`);
  }
  const home = tmp(t, 'llave-casa-');
  let pedida;
  const { r, dicho } = capturar(() => K.on(argv, { aviso: avisos.push.bind(avisos), home, propia: 's-1', exigir: (o) => { pedida = o; return { codigo: 0, via: 'click', sesion: 's-1', registro: { decision: 'abcdef012345' } }; } }));
  assert.strictEqual(r, 0, dicho);
  assert.strictEqual(pedida.firma, 'owner-key');
  // lo que comprueba antes: sin persona, no; con el click, sí
  assert.strictEqual(pedida.antes('delegacion', null).codigo, 1);
  assert.strictEqual(pedida.antes('ventana', { via: 'avisado' }).codigo, 1);
  assert.strictEqual(pedida.antes('ventana', { via: 'click' }), null);
  const llave = JSON.parse(fs.readFileSync(S.rutaDeLaLlave(home), 'utf8'));
  assert.strictEqual(llave.until, dia(1));
  assert.deepStrictEqual(llave.repos, ['tycon-harness']);
  assert.strictEqual(llave.via, 'click');
  assert.strictEqual(llave.decision, 'abcdef012345');
  assert.match(dicho, /La llave puesta/);
  assert.match(avisos[avisos.length - 1], /La llave puesta .* tycon-harness/);
  const historial = fs.readFileSync(path.join(S.carpeta(home), 'llave.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(historial.length, 1);
  assert.strictEqual(historial[0].accion, 'on');
  assert.strictEqual(S.deLaLlave({ home }).activa, true);
  // la firma que no salió no escribe nada
  const otra = tmp(t, 'llave-casa-');
  assert.strictEqual(capturar(() => K.on(argv, { aviso: avisos.push.bind(avisos), home: otra, exigir: () => ({ codigo: 1, motivo: 'no hay click' }) })).r, 1);
  assert.strictEqual(fs.existsSync(S.rutaDeLaLlave(otra)), false);
});

test('T6 OwnerKey_OffYStatus', (t) => {
  const home = tmp(t, 'llave-casa-');
  let pedida = false;
  const mal = capturar(() => K.on(['--until', dia(30), '--repos', 'x'], { aviso: avisos.push.bind(avisos), home, exigir: () => { pedida = true; return { codigo: 0, via: 'click' }; } }));
  assert.strictEqual(mal.r, 2);
  assert.strictEqual(pedida, false, 'un pedido que no vale no pide la firma');
  assert.match(capturar(() => K.status({ home })).dicho, /Sin llave/);
  assert.match(capturar(() => K.off({ home, aviso: avisos.push.bind(avisos) })).dicho, /No hay llave/);
  ponerLlave(home, { until: dia(1), repos: ['tycon-harness'], puesta: 'x', via: 'click' });
  assert.match(capturar(() => K.status({ home })).dicho, /puesta hasta el .* en tycon-harness/);
  const r = capturar(() => K.off({ home, propia: 's-2', aviso: avisos.push.bind(avisos) }));
  assert.strictEqual(r.r, 0);
  assert.match(r.dicho, /sacada/);
  assert.strictEqual(fs.existsSync(S.rutaDeLaLlave(home)), false);
  const fila = JSON.parse(fs.readFileSync(path.join(S.carpeta(home), 'llave.jsonl'), 'utf8').trim());
  assert.strictEqual(fila.accion, 'off');
  assert.strictEqual(fila.era.until, dia(1));
});

test('T7 OwnerKey_Firma_SoloDelDueno', () => {
  const s = CAT.SIGNATURES.find((x) => x.id === 'owner-key');
  assert.ok(s, 'la firma está en el catálogo');
  assert.strictEqual(s.level, 3);
  assert.strictEqual(s.clickDelDueno, true);
  assert.strictEqual(s.otherSession, 'no');
  assert.strictEqual(CAT.delegable('owner-key'), false);
  assert.ok(S.SIGUEN_DEL_DUENO.includes('owner-key'), 'sigue del dueño con la suspensión puesta');
});

test('T8 OwnerKey_Delegacion_LeeLaLlave', (t) => {
  const DSC = require(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'));
  const home = tmp(t, 'llave-casa-');
  const arnes = repoCon(t, 'tycon-harness');
  const pedir = (firma) => DSC.delegaSinVentana({ firma, sesion: 'COORD', destino: 'OTRA', home, estado: path.join(home, 'estado'), repo: arnes,
    perfil: () => ({}), huella: () => ({ huella: 'ffffffffffffffff' }) });
  // sin llave, una firma sólo del dueño no se delega por la suspensión
  assert.doesNotMatch(String(pedir('control-change').motivo || ''), /modo suspendido/);
  ponerLlave(home, { until: dia(1), repos: ['tycon-harness'] });
  assert.match(pedir('owner-key').motivo, /sólo del dueño también en el modo suspendido/);
  // con la llave, control-change deja de ser «sólo del dueño» por su nivel: lo que la frena después es otra llave
  // (la máquina o la designación, que esta casa no tiene), no el nivel
  assert.doesNotMatch(String(pedir('control-change').motivo || ''), /es sólo del dueño: no se delega/);
});
