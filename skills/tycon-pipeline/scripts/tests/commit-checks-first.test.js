#!/usr/bin/env node
'use strict';
// stable-data: la hora del marcador de la otra sesión es relativa al momento de la prueba (vivo con menos de 24 h,
// muerto con 48); ningún resultado depende de la fecha.
/**
 * commit-checks-first.test.js — los controles del commit corren ANTES de lanzar los revisores y el pase.
 *
 * QUÉ CUIDA: que un freno del commit (nombres reales, historia interna, cualquier control del gancho pre-commit) salga
 * antes de revisar, no después: después, arreglarlo cambia la huella y vencen las constancias de revisores y pase, que
 * se vuelven a correr enteros. Y que un árbol que ya pasó no pague el gancho otra vez; los nombres de plataforma se
 * miden siempre.
 *
 * Nunca toca la casa real: la carpeta de estado y los repos son temporales, y git corre sin la configuración global.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/commit-checks-first.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { execFileSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'lib');
const ccf = require(path.join(LIB, 'commit-checks-first.js'));

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
// git sin la configuración de la persona (sus ganchos globales no son de la prueba)
// ni el repo de un gancho que la lance: con GIT_DIR heredado, git escribiría en el repo de verdad
const ENV_GIT = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'].includes(k))),
  GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };

/**
 * Un repo con un commit y un gancho pre-commit que frena si el commit trae un archivo `prohibido.txt`. Sin las plantillas
 * de git (`--template=`): dentro de un empuje, el corredor portable puede tomar un git que no las encuentra, y el repo
 * nace sin `.git/hooks`. La prueba crea la carpeta ella misma.
 */
function repoConGancho() {
  const repo = tmp('ccf-repo-');
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { env: ENV_GIT, encoding: 'utf8' });
  g('init', '-q', '--template=');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  g('add', '-A');
  g('-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'maintenance.auto=false', 'commit', '-qm', 'uno');
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\nif git diff --cached --name-only | grep -q prohibido; then echo "⛔ nombre real en prohibido.txt" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
  return repo;
}

// T1 FrenoDelCommit_NoLanzaLaRevision
// 🔴 Falla con: la vuelta de revisores o el pase lanzados con un cambio que el commit va a frenar.
test('T1 FrenoDelCommit_NoLanzaLaRevision — el gancho frena sobre el cambio entero, sin nada preparado', () => {
  const repo = repoConGancho();
  const state = tmp('ccf-state-');
  // el archivo que frena está en el disco y NO preparado: lo que se revisa es el cambio entero
  fs.writeFileSync(path.join(repo, 'prohibido.txt'), 'x\n');
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' });
  try {
    const r = ccf.antesDeRevisar({ repos: [repo], stateDir: state, sid: 's1', quien: 'el pase adversarial', env: {} });
    assert.match(String(r.error), /el pase adversarial no se lanza/);
    assert.match(String(r.error), /nombre real en prohibido\.txt/);
    assert.match(String(r.error), /vencería las constancias de los revisores y del pase/);
    // el índice de la persona queda como estaba: nada preparado
    assert.equal(execFileSync('git', ['-C', repo, 'diff', '--cached', '--name-only'], { env: ENV_GIT, encoding: 'utf8' }).trim(), '');
    // arreglado, pasa
    fs.rmSync(path.join(repo, 'prohibido.txt'));
    const ok = ccf.antesDeRevisar({ repos: [repo], stateDir: state, sid: 's1', env: {} });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.mirados, [repo]);
  } finally {
    for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) { if (k in viejoEnv) process.env[k] = viejoEnv[k]; else delete process.env[k]; }
  }
});

// T2 MismoArbol_NoPagaDosVeces
// 🔴 Falla con: los controles corridos de nuevo en cada vuelta y en el pase sobre el mismo árbol.
test('T2 MismoArbol_NoPagaDosVeces — una vuelta sobre el mismo árbol no los corre; un árbol nuevo sí', () => {
  const state = tmp('ccf-state-');
  let corridas = 0;
  let arbol = 'a1';
  const op = { repos: ['/r'], stateDir: state, sid: 's2', env: {}, huella: () => ({ arbol }), controles: () => { corridas++; return { codigo: 0 }; } };
  assert.equal(ccf.antesDeRevisar(op).ok, true);
  assert.deepEqual(ccf.antesDeRevisar(op).salteados, ['/r']);
  assert.equal(corridas, 1);
  arbol = 'a2';
  ccf.antesDeRevisar(op);
  assert.equal(corridas, 2);
  // otra sesión no hereda lo visto
  ccf.antesDeRevisar({ ...op, sid: 's3' });
  assert.equal(corridas, 3);
});

// T3 NoPoderMirar_NoEsVerde
// 🔴 Falla con: unos controles que no contestan leídos como «pasa», o un repo sin huella (sin commits) que se lanza sin
// correrlos o que deja de lanzarse.
test('T3 NoPoderMirar_NoEsVerde — sin respuesta no se lanza; sin huella los controles corren igual y no se anota', () => {
  const state = tmp('ccf-state-');
  let corridas = 0;
  const sinHuella = ccf.antesDeRevisar({ repos: ['/r'], stateDir: state, sid: 's', env: {}, huella: () => ({ error: 'sin commits' }), controles: () => { corridas++; return { codigo: 0 }; } });
  assert.equal(sinHuella.ok, true);
  assert.equal(corridas, 1);
  const sinHuellaFrena = ccf.antesDeRevisar({ repos: ['/r'], stateDir: state, sid: 's', env: {}, huella: () => ({ error: 'sin commits' }), controles: () => ({ codigo: 2, motivo: 'r: lo frenarían' }) });
  assert.match(String(sinHuellaFrena.error), /lo frenarían/);
  const mudo = ccf.antesDeRevisar({ repos: ['/r'], stateDir: state, sid: 's', env: {}, huella: () => ({ arbol: 'x' }), controles: () => null });
  assert.match(String(mudo.error), /no contestaron/);
  const frena = ccf.antesDeRevisar({ repos: ['/r'], stateDir: state, sid: 's', env: {}, huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 2, motivo: 'r: lo frenarían' }) });
  assert.match(String(frena.error), /lo frenarían/);
  // lo que frenó no queda anotado como visto
  assert.deepEqual(JSON.parse(fs.existsSync(ccf.ARCHIVO(state, 's')) ? fs.readFileSync(ccf.ARCHIVO(state, 's'), 'utf8') : '{}'), {});
});

// T4 Apagado_LoDice
// 🔴 Falla con: un apagado callado.
test('T4 Apagado_LoDice — TYCON_COMMIT_CHECKS_FIRST=0 no corre nada y lo dice', () => {
  let corridas = 0;
  const r = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: { TYCON_COMMIT_CHECKS_FIRST: '0' }, huella: () => ({ arbol: 'x' }), controles: () => { corridas++; return { codigo: 0 }; } });
  assert.equal(r.apagado, true);
  assert.equal(corridas, 0);
});

// T5 RepoSinCommits_SeDiceYSigue
// 🔴 Falla con: un repo recién creado, sin commits, que traba la vuelta de revisores o el pase.
test('T5 RepoSinCommits_SeDiceYSigue — no corre los controles ni frena; sus controles corren en el primer commit', () => {
  const repo = tmp('ccf-vacio-');
  execFileSync('git', ['init', '-q', repo], { env: ENV_GIT });
  let corridas = 0;
  const r = ccf.antesDeRevisar({ repos: [repo], stateDir: tmp('ccf-state-'), sid: 's', env: {}, controles: () => { corridas++; return { codigo: 2 }; } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.salteados, [repo]);
  assert.equal(corridas, 0);
});

// T6 NombresDePlataforma_AntesDeRevisar
// 🔴 Falla con: la prueba de la CI que frena nombres de plataforma nuevos en el núcleo corre recién en el pedido; los
//    revisores aprueban el cambio y la CI lo frena después, con otra vuelta y otra firma.
test('T6 NombresDePlataforma_AntesDeRevisar @T-755 — en el repo del arnés corre la prueba de la CI; si frena, no se lanza', () => {
  const conPrueba = (cuerpo) => {
    const repo = tmp('ccf-nombres-');
    fs.mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'nightly-sources.test.js'),
      `const { test } = require('node:test');\nconst assert = require('node:assert');\ntest('T16 otra', () => { throw new Error('no corre'); });\ntest('T17 Nucleo_SinNombresNuevos', (t) => {\n${cuerpo}\n});\n`);
    return repo;
  };
  // como la de verdad: un renglón por línea que suma un nombre
  const frena = conPrueba("  assert.deepStrictEqual([1], [], ['scripts/lib/x.js: nombra la plataforma', 'guides/y.md: también'].join('\\n'));");
  const r = ccf.nombresDePlataforma(frena, { ...process.env, NODE_TEST_CONTEXT: 'child-v8' });
  assert.match(r.error || '', /suma nombres de plataforma al núcleo/);
  assert.match(r.error, /: scripts\/lib\/x\.js: nombra la plataforma · guides\/y\.md: también$/, 'el motivo trae las líneas, sin la comparación');
  const enUnaLinea = ccf.nombresDePlataforma(conPrueba("  assert.ok(false, 'scripts/lib/z.js: una sola');"), process.env);
  assert.match(enUnaLinea.error || '', /: scripts\/lib\/z\.js: una sola$/, 'el mensaje de una línea también');
  assert.deepEqual(ccf.nombresDePlataforma(conPrueba('  assert.ok(true);'), process.env), { ok: true }, 'sólo corre el caso de los nombres');
  assert.deepEqual(ccf.nombresDePlataforma(conPrueba("  t.skip('no medido: sin base');"), process.env), { ok: true }, 'salteada (sin base): no frena, lo dice');
  assert.deepEqual(ccf.nombresDePlataforma(tmp('ccf-producto-'), process.env), { ok: true, sinPrueba: true }, 'un repo sin la prueba no es el arnés');
  // la prueba no carga: frena igual, pero no dice que el cambio suma nombres
  const rota = tmp('ccf-rota-');
  fs.mkdirSync(path.join(rota, 'scripts', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(rota, 'scripts', 'tests', 'nightly-sources.test.js'), "const { test } = require('node:test');\ntest('T17 x', () => { ;\n");
  const noCarga = ccf.nombresDePlataforma(rota, process.env);
  assert.match(noCarga.error || '', /^la prueba de los nombres de plataforma no pudo correr .*SyntaxError/, 'el motivo es el real');
  // el caso cambió de nombre: la prueba sale 0 sin correr nada, y eso no es haber medido
  const renombrada = tmp('ccf-renombrada-');
  fs.mkdirSync(path.join(renombrada, 'scripts', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(renombrada, 'scripts', 'tests', 'nightly-sources.test.js'),
    "const { test } = require('node:test');\ntest('T99 Nucleo_OtroNombre', () => {});\n");
  assert.deepEqual(ccf.nombresDePlataforma(renombrada, process.env), { ok: true, sinMedir: true }, 'sin caso elegido: no midió');
  // dentro de la vuelta: frena aunque los controles del commit pasen
  const state = tmp('ccf-state-');
  let corridas = 0;
  const op = { repos: ['/r'], stateDir: state, sid: 's', quien: 'los revisores', env: {}, huella: () => ({ arbol: 'x' }), controles: () => { corridas++; return { codigo: 0 }; } };
  const vuelta = ccf.antesDeRevisar({ ...op, neutralidad: () => ({ error: 'el cambio suma nombres de plataforma al núcleo' }) });
  assert.match(vuelta.error || '', /^los revisores no se lanza: el cambio suma nombres de plataforma/);
  assert.equal(ccf.antesDeRevisar({ ...op, neutralidad: () => ({ ok: true }) }).ok, true, 'arreglado, pasa');
  // el mismo árbol: el gancho no se paga otra vez, los nombres se miden siempre (T-897)
  let medidas = 0;
  assert.deepEqual(ccf.antesDeRevisar({ ...op, neutralidad: () => { medidas++; return { ok: true }; } }).salteados, ['/r']);
  assert.equal(corridas, 1, 'el gancho corrió una sola vez, también después de que frenaran los nombres');
  assert.equal(medidas, 1, 'los nombres se midieron aunque el árbol ya estuviera visto');
});

// T7 CierreDeUnPaso_DiceQueNoCierra (T-822)
// 🔴 Falla con: el cierre de «Correr las pruebas» o el camino corto diciendo «no se lanza», que no se entiende ahí.
test('T7 CierreDeUnPaso_DiceQueNoCierra @T-822 — el motivo dice lo que no pasa en quien llama', () => {
  const r = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: '«Correr las pruebas»', accion: 'no cierra',
    huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 1, motivo: 'r: falta el comentario stable-data' }) });
  assert.match(String(r.error), /^«Correr las pruebas» no cierra: r: falta el comentario stable-data/);
  // sin `accion`, lo de siempre
  const v = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: 'el pase adversarial',
    huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 1, motivo: 'r: x' }) });
  assert.match(String(v.error), /^el pase adversarial no se lanza: /);
  // el control de los nombres de plataforma dice lo mismo que los del commit: en un cierre de paso, «no cierra»
  const n = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: '«Correr las pruebas»', accion: 'no cierra',
    huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 0 }), neutralidad: () => ({ error: 'el cambio suma nombres de plataforma al núcleo' }) });
  assert.match(String(n.error), /^«Correr las pruebas» no cierra: el cambio suma nombres de plataforma/);
  assert.match(String(n.error), /Arreglalo y volvé a lanzar/, 'sin `volver`, lo de siempre');
  // y dice cómo volver, como los controles del commit (T-897)
  const v2 = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: '«Correr las pruebas»', accion: 'no cierra', volver: 'volvé a cerrar el paso',
    huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 0 }), neutralidad: () => ({ error: 'el cambio suma nombres de plataforma al núcleo' }) });
  assert.match(String(v2.error), /Arreglalo y volvé a cerrar el paso/);
  assert.doesNotMatch(String(v2.error), /volvé a lanzar/);
});

// 🔴 Falla con: el motivo de un cierre de paso diciendo «volvé a lanzar», cuando ahí no hay nada que lanzar.
test('T8 CierreDeUnPaso_PasaQueHacerDespues @T-822 — `volver` llega a los controles; sin él, lo de siempre', () => {
  let pedido = null;
  ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: '«Correr las pruebas»', accion: 'no cierra',
    volver: 'volvé a cerrar el paso', huella: () => ({ arbol: 'x' }), controles: (o) => { pedido = o; return { codigo: 0 }; } });
  assert.strictEqual(pedido.volver, 'volvé a cerrar el paso');
  pedido = null;
  ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, huella: () => ({ arbol: 'y' }), controles: (o) => { pedido = o; return { codigo: 0 }; } });
  assert.ok(!('volver' in pedido), 'la vuelta de revisores y el pase siguen con «volvé a lanzar»');
});

// T9 SoloCambiaLaHistoria_LosControlesCorrenIgual
// 🔴 Falla con: el atajo «árbol ya visto» comparando la huella sin el papeleo (la historia, los pendientes, la
// evidencia), cuando el commit sí lo lleva: un cambio sólo en la historia daba verde sin correr el gancho, y el freno
// salía recién al guardar.
test('T9 SoloCambiaLaHistoria_LosControlesCorrenIgual @T-822 — el atajo mira el árbol del commit entero, papeleo incluido', () => {
  const repo = repoConGancho();
  const state = tmp('ccf-state-');
  let corridas = 0;
  const op = { repos: [repo], stateDir: state, sid: 's9', env: {}, controles: () => { corridas++; return { codigo: 0 }; } };
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' });
  try {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a2\n');
    assert.equal(ccf.antesDeRevisar(op).ok, true);
    assert.equal(corridas, 1);
    // el mismo árbol no paga dos veces
    assert.deepEqual(ccf.antesDeRevisar(op).salteados, [repo]);
    assert.equal(corridas, 1);
    // sólo cambia la historia: el commit la lleva, así que los controles vuelven a correr
    fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specs', 'story-1.md'), '# historia\n');
    const r = ccf.antesDeRevisar(op);
    assert.deepEqual(r.mirados, [repo]);
    assert.equal(corridas, 2);
  } finally {
    for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) { if (k in viejoEnv) process.env[k] = viejoEnv[k]; else delete process.env[k]; }
  }
});

// T10 HuellaDeSiempre_SigueSinPapeleo
// 🔴 Falla con: la opción del atajo filtrada a la huella de guardar: la historia y la evidencia cambian después del ok, y
// con ellas adentro la huella de guardar vencería su propia firma.
test('T10 HuellaDeSiempre_SigueSinPapeleo @T-822 — sin la opción, la historia no cambia la huella; con ella, sí', () => {
  const so = require(path.join(LIB, 'save-ok.js'));
  const repo = repoConGancho();
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' });
  try {
    const antes = so.huella(repo);
    const antesEntera = so.huella(repo, { conPapeleo: true });
    fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specs', 'story-1.md'), '# historia\n');
    assert.ok(antes.arbol && antesEntera.arbol, 'las dos huellas tienen árbol');
    assert.equal(so.huella(repo).arbol, antes.arbol, 'la huella de siempre deja afuera el papeleo');
    assert.notEqual(so.huella(repo, { conPapeleo: true }).arbol, antesEntera.arbol, 'con la opción, la historia cuenta');
    // `huellas` pasa el índice de map como segundo argumento: no activa la opción
    assert.equal(so.huellas([repo, repo])[1].arbol, antes.arbol);
  } finally {
    for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) { if (k in viejoEnv) process.env[k] = viejoEnv[k]; else delete process.env[k]; }
  }
});

// T11 CambiaLaBase_LosNombresSeMidenDeNuevo
// 🔴 Falla con: la medición de los nombres guardada junto al árbol. La prueba compara con una base, que puede cambiar con
//    el mismo árbol (la rama de abajo de una apilada se borra): se reusaba un «pasa» viejo y lo frenaba recién la CI.
test('T11 CambiaLaBase_LosNombresSeMidenDeNuevo @T-897 — el mismo árbol con otra base frena, sin volver a pagar el gancho', () => {
  let corridas = 0;
  let nombres = { ok: true };
  const op = { repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's11', env: {}, huella: () => ({ arbol: 'x' }),
    controles: () => { corridas++; return { codigo: 0 }; }, neutralidad: () => nombres };
  assert.equal(ccf.antesDeRevisar(op).ok, true);
  nombres = { error: 'el cambio suma nombres de plataforma al núcleo' };
  assert.match(String(ccf.antesDeRevisar(op).error), /suma nombres de plataforma/);
  assert.match(String(ccf.antesDeRevisar(op).error), /suma nombres de plataforma/, 'sigue frenando mientras no se arregle');
  assert.equal(corridas, 1);
});

// T12 NoMedido_NoQuedaComoVisto
// 🔴 Falla con: un «no medido» anotado como visto. Sin el pedido de contar los archivos nuevos, la prueba de los nombres
//    no mide un cambio de sólo archivos nuevos hasta su commit; el commit deja el mismo árbol, y la vuelta siguiente ya
//    no lo miraba (T-897).
// 🔴 Y con: los controles sin pedirle a la prueba que cuente los archivos nuevos: antes del commit, pasaba sin medirse
//    (T-917). Con esta prueba de juguete sólo se ve que el pedido viaja; la de verdad la ejerce T13.
test('T12 NoMedido_NoQuedaComoVisto @T-897 @T-917 — un cambio de sólo archivos nuevos se mide antes y después del commit', () => {
  const repo = repoConGancho();
  const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'maintenance.auto=false', ...a], { env: ENV_GIT, encoding: 'utf8' });
  fs.mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true });
  // como la de verdad: con la rama en su base no mide; con un commit más, sí (los renglones del registro de HEAD)
  fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'nightly-sources.test.js'),
    "const { test } = require('node:test');\nconst assert = require('node:assert');\nconst fs = require('fs');\nconst path = require('path');\n"
    + "test('T17 Nucleo_SinNombresNuevos', (t) => {\n"
    + "  const commits = fs.readFileSync(path.join(__dirname, '..', '..', '.git', 'logs', 'HEAD'), 'utf8').trim().split('\\n').length;\n"
    + "  if (commits < 3 && process.env.TYCON_DIFF_UNTRACKED !== '1') { t.skip('no medido: la base del diff es la punta'); return; }\n"
    + "  assert.ok(false, 'nuevo.js: nombra la plataforma');\n});\n");
  g('add', '-A');
  g('commit', '-qm', 'la prueba');
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' });
  try {
    let corridas = 0;
    const op = { repos: [repo], stateDir: tmp('ccf-state-'), sid: 's12', env: {}, controles: () => { corridas++; return { codigo: 0 }; } };
    fs.writeFileSync(path.join(repo, 'nuevo.js'), '// nombra la plataforma\n');
    assert.match(String(ccf.antesDeRevisar(op).error), /nuevo\.js: nombra la plataforma/, 'sólo archivos nuevos, sin commit: se mide y frena');
    g('add', '-A');
    g('commit', '-qm', 'nuevo');
    assert.match(String(ccf.antesDeRevisar(op).error), /nuevo\.js: nombra la plataforma/);
    assert.equal(corridas, 1, 'el commit dejó el mismo árbol: el gancho no volvió a correr');
  } finally {
    for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) { if (k in viejoEnv) process.env[k] = viejoEnv[k]; else delete process.env[k]; }
  }
});

// T13 ArchivoNuevo_LaPruebaDeVerdadLoMide
// 🔴 Falla con: un cambio de sólo archivos nuevos, con la rama en su base, que pasa sin medirse con la prueba de los
//    nombres de verdad (T-917). T11 y T12 usan una de juguete: si el pedido de contar los archivos nuevos cambiara de
//    nombre de un lado, o la prueba dejara de leerlo, las dos seguirían en verde. Ésta corre la de este repo.
test('T13 ArchivoNuevo_LaPruebaDeVerdadLoMide @T-917 — un archivo nuevo que nombra una plataforma frena antes del commit', (t) => {
  const raiz = path.join(__dirname, '..', '..', '..', '..');
  const enGit = (...a) => require('child_process').spawnSync('git', a, { cwd: raiz, env: ENV_GIT, encoding: 'utf8' });
  const punta = enGit('rev-parse', 'HEAD');
  if (punta.status !== 0) { t.skip(`no medido: no pude leer el repo de esta copia (${String(punta.stderr || punta.error || '').trim().split('\n')[0]})`); return; }
  // el clon pesa unos 100 MB: se borra al terminar
  const carpeta = tmp('ccf-t13-');
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  const clon = path.join(carpeta, 'clon');
  const c = enGit('clone', '-q', '--shared', '--no-checkout', raiz, clon);
  if (c.status !== 0) { t.skip(`no medido: no pude clonar esta copia (${c.stderr.trim().split('\n')[0]})`); return; }
  const g = (...a) => execFileSync('git', ['-C', clon, '-c', 'user.name=x', '-c', 'user.email=x@x', ...a], { env: ENV_GIT, encoding: 'utf8' });
  g('checkout', '-q', '--detach', punta.stdout.trim());
  // la prueba de los nombres como está en el disco, commiteada: sin commit, el cambio en lo seguido la haría medir sola
  const prueba = path.join('scripts', 'tests', 'nightly-sources.test.js');
  fs.copyFileSync(path.join(raiz, prueba), path.join(clon, prueba));
  if (spawnSyncGit(clon, ['diff', '--quiet', 'HEAD']) !== 0) g('commit', '-qam', 'la prueba del disco');
  // la rama en su base: lo que tiene quien empieza un arreglo y todavía no commiteó nada
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const env = { ...process.env };
  for (const k of ['TYCON_DIFF_BASE', 'TYCON_DIFF_UNTRACKED', 'NODE_TEST_CONTEXT']) delete env[k];
  const antes = process.env.TYCON_DIFF_UNTRACKED;
  assert.equal(ccf.nombresDePlataforma(clon, env).ok, true, 'sin cambios, no hay qué medir');
  fs.writeFileSync(path.join(clon, 'scripts', 'lib', 'zz-t917.js'), "const p = 'github';\n");
  const r = ccf.nombresDePlataforma(clon, env);
  assert.match(String(r.error), /scripts\/lib\/zz-t917\.js/, JSON.stringify(r));
  assert.equal(process.env.TYCON_DIFF_UNTRACKED, antes, 'el pedido va sólo al proceso de la prueba');
  // 🔴 y sin el pedido, la T17 de verdad no cuenta ese archivo nuevo: es lo que corre de noche, sobre un árbol armado que
  //    puede traer sueltos que no son de nadie. Si T17 los contara siempre, acá saldría roja
  const sinPedido = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/.test(k)));
  const noche = require('child_process').spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', '^T17 ', path.join(clon, prueba)],
    { cwd: clon, env: sinPedido, encoding: 'utf8', timeout: 180000 });
  assert.equal(noche.status, 0, noche.stdout.slice(-1500));
  assert.match(noche.stdout, /# SKIP no medido: la base del diff es la punta/, noche.stdout.slice(-1500));
});

function spawnSyncGit(cwd, args) {
  return require('child_process').spawnSync('git', ['-C', cwd, ...args], { env: ENV_GIT }).status;
}

// T15 MismoArbol_OtraEntrada @fix-T-918
// 🔴 Falla con: un «pasó» guardado que se reusa aunque cambió algo que los controles leen fuera del árbol: la base
// contra la que comparan (origin/main) o la lista de términos de la máquina.
test('T15 MismoArbol_OtraEntrada @fix-T-918 — con el mismo árbol, otra base u otra lista de términos vuelven a correr los controles', () => {
  const origen = tmp('ccf-origin-');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { env: ENV_GIT });
  const repo = repoConGancho();
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'maintenance.auto=false', ...a], { env: ENV_GIT, encoding: 'utf8' });
  g(repo, 'branch', '-M', 'main');
  g(repo, 'remote', 'add', 'origin', origen);
  g(repo, 'push', '-q', 'origin', 'main');
  g(repo, 'fetch', '-q', 'origin');
  g(repo, 'checkout', '-q', '-b', 'wt/x');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'cambio sin commitear\n');
  const lista = path.join(tmp('ccf-lista-'), 'denylist.json');
  fs.writeFileSync(lista, JSON.stringify({ cliente: ['uno'] }));
  const state = tmp('ccf-state-');
  let corridas = 0;
  const op = { repos: [repo], stateDir: state, sid: 's7', env: { TYCON_PUBLISH_DENYLIST: lista }, controles: () => { corridas++; return { codigo: 0 }; }, neutralidad: () => ({ ok: true }) };
  assert.equal(ccf.antesDeRevisar(op).ok, true);
  assert.equal(ccf.antesDeRevisar(op).salteados.length, 1, 'mismo árbol y mismas entradas: no paga dos veces');
  assert.equal(corridas, 1);
  // la base avanza (otro pedido entró a main) y se trae; el árbol y la rama quedan iguales
  const otro = tmp('ccf-otro-');
  execFileSync('git', ['clone', '-q', origen, otro], { env: ENV_GIT });
  fs.writeFileSync(path.join(otro, 'c.txt'), 'de otro pedido\n');
  g(otro, 'add', '-A');
  g(otro, 'commit', '-qm', 'otro');
  g(otro, 'push', '-q', 'origin', 'HEAD:main');
  g(repo, 'fetch', '-q', 'origin');
  ccf.antesDeRevisar(op);
  assert.equal(corridas, 2, 'otra base: los controles que comparan contra ella vuelven a correr');
  // la lista de términos de la máquina suma uno: el árbol es el mismo, el veredicto puede no serlo
  fs.writeFileSync(lista, JSON.stringify({ cliente: ['uno', 'dos'] }));
  ccf.antesDeRevisar(op);
  assert.equal(corridas, 3, 'otra lista de términos: vuelven a correr');
});

// T16 OtroArnes_OEntradaIlegible @fix-T-918
// 🔴 Falla con: un «pasó» reusado con otra versión del arnés (el gancho que corre es otro), o anotado sin saber qué
//    leyó el gancho fuera del árbol: la vuelta siguiente lo saltearía sin poder comparar.
test('T16 OtroArnes_OEntradaIlegible @fix-T-918 — otra versión del arnés u otra cabeza vuelven a correr; sin poder leer una entrada, corre y no anota', () => {
  let corridas = 0;
  let ent = { base: 'b', cabeza: 'c', lista: 'l', arnes: 'v1' };
  const op = { repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's14', env: {}, huella: () => ({ arbol: 'x' }),
    controles: () => { corridas++; return { codigo: 0 }; }, neutralidad: () => ({ ok: true }), lasEntradas: () => ent };
  ccf.antesDeRevisar(op);
  assert.equal(ccf.antesDeRevisar(op).salteados.length, 1, 'mismo árbol y mismas entradas: no paga dos veces');
  ent = { ...ent, arnes: 'v2' };
  ccf.antesDeRevisar(op);
  assert.equal(corridas, 2, 'otra versión del arnés: vuelven a correr');
  ent = { ...ent, cabeza: 'otra' };
  ccf.antesDeRevisar(op);
  assert.equal(corridas, 3, 'otra cabeza que no es el árbol mirado: vuelven a correr');
  ent = null;
  ccf.antesDeRevisar(op);
  ccf.antesDeRevisar(op);
  assert.equal(corridas, 5, 'sin poder leer una entrada, el atajo no vale');
  ent = { base: 'b', cabeza: 'otra', lista: 'l', arnes: 'v2' };
  assert.equal(ccf.antesDeRevisar(op).salteados.length, 1, 'lo anotado antes de la entrada ilegible sigue valiendo');
  assert.equal(corridas, 5);
});

// Una casa de juguete con el marcador de la ejecución de otra sesión sobre `repo`: la historia `story`, `files` (rutas
// del repo) como sus archivos, y `lastTouch` hace `horas` horas (vivo con menos de 24).
function casaConOtraSesion(repo, { sid = 'otra', story = '9.26', files = [], horas = 0, storyPath = null } = {}) {
  const home = tmp('ccf-home-');
  const H = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const activos = path.join(H.stateDir(home), 'active');
  fs.mkdirSync(activos, { recursive: true });
  const marcador = (s, st, fs_, sp) => ({ sessionId: s, storyId: st, repoPath: repo, lastTouch: new Date(Date.now() - horas * 3600000).toISOString(),
    filesTouched: fs_.map((f) => path.join(repo, f)), ...(sp ? { storyPath: sp } : {}) });
  fs.writeFileSync(path.join(activos, `${sid}.json`), JSON.stringify(marcador(sid, story, files, storyPath)));
  return { home, activos, marcador: (s, st, fs_, sp) => fs.writeFileSync(path.join(activos, `${s}.json`), JSON.stringify({ ...marcador(s, st, fs_, sp), lastTouch: new Date().toISOString() })) };
}
// Un repo cuyo gancho frena si lo que se guardaría dice «prohibido» en el nombre o en el contenido.
function repoConGanchoDeContenido() {
  const repo = repoConGancho();
  fs.writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\nif git diff --cached HEAD | grep -q prohibido; then echo "⛔ dice prohibido: $(git diff --cached --name-only HEAD | tr \'\\n\' \' \')" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
  return repo;
}
function conGitLimpio(fn) {
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' });
  try { return fn(); } finally {
    for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) { if (k in viejoEnv) process.env[k] = viejoEnv[k]; else delete process.env[k]; }
  }
}

// T17 ArchivosDeOtraSesionViva_NoFrenan
// 🔴 Falla con: en un clon compartido, el gancho corría sobre lo sin seguir y lo modificado de otra ejecución, y una
//    historia ajena frenaba la vuelta de revisores de la propia (T-870).
test('T17 ArchivosDeOtraSesionViva_NoFrenan @T-870 — lo que otra sesión viva declara suyo no entra en los controles', () => {
  const repo = repoConGanchoDeContenido();
  // lo de la otra: un archivo nuevo sin seguir, un cambio a uno seguido y su historia (fuera de filesTouched)
  fs.writeFileSync(path.join(repo, 'prohibido-de-la-otra.txt'), 'x\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\nprohibido\n');
  fs.writeFileSync(path.join(repo, 'historia-9.26.md'), 'status: done prohibido\n');
  const casa = casaConOtraSesion(repo, { files: ['prohibido-de-la-otra.txt', 'a.txt'], storyPath: path.join(repo, 'historia-9.26.md') });
  // lo propio, limpio
  fs.writeFileSync(path.join(repo, 'mio.txt'), 'bien\n');
  conGitLimpio(() => {
    const r = ccf.antesDeRevisar({ repos: [repo], stateDir: tmp('ccf-state-'), sid: 's13', env: {}, home: casa.home, quien: 'la vuelta de revisores' });
    assert.equal(r.ok, true, String(r.error));
    assert.deepEqual(r.mirados, [repo]);
    // el índice de la persona queda como estaba
    assert.equal(execFileSync('git', ['-C', repo, 'diff', '--cached', '--name-only'], { env: ENV_GIT, encoding: 'utf8' }).trim(), '');
  });
});

// T18 LoPropio_SeSigueRevisandoEntero
// 🔴 Falla con: lo que declara otra sesión tapa también lo propio, lo de nadie o lo de una sesión que ya no está.
test('T18 LoPropio_SeSigueRevisandoEntero @T-870 — lo propio, lo de nadie y lo de una sesión muerta siguen frenando', () => {
  conGitLimpio(() => {
    // lo de nadie
    const r1 = repoConGanchoDeContenido();
    fs.writeFileSync(path.join(r1, 'prohibido-suelto.txt'), 'x\n');
    const c1 = casaConOtraSesion(r1, { files: ['otro.txt'] });
    assert.match(String(ccf.antesDeRevisar({ repos: [r1], stateDir: tmp('ccf-state-'), sid: 's14', env: {}, home: c1.home }).error), /prohibido-suelto\.txt/);
    // lo que declaran las dos: es propio, se revisa
    const r2 = repoConGanchoDeContenido();
    fs.writeFileSync(path.join(r2, 'prohibido-compartido.txt'), 'x\n');
    const c2 = casaConOtraSesion(r2, { files: ['prohibido-compartido.txt'] });
    c2.marcador('s14', '9.18', ['prohibido-compartido.txt']);
    assert.match(String(ccf.antesDeRevisar({ repos: [r2], stateDir: tmp('ccf-state-'), sid: 's14', env: {}, home: c2.home }).error), /prohibido-compartido\.txt/);
    // la otra sesión ya no vive (su marcador, de hace dos días): lo suyo vuelve a contar
    const r3 = repoConGanchoDeContenido();
    fs.writeFileSync(path.join(r3, 'prohibido-viejo.txt'), 'x\n');
    const c3 = casaConOtraSesion(r3, { files: ['prohibido-viejo.txt'], horas: 48 });
    assert.match(String(ccf.antesDeRevisar({ repos: [r3], stateDir: tmp('ccf-state-'), sid: 's14', env: {}, home: c3.home }).error), /prohibido-viejo\.txt/);
  });
});

// T19 FirmaConLoPreparado_YLaOtraSigueEscribiendo
// 🔴 Falla con: la firma de guardar mira lo que la otra sesión dejó preparado en el índice compartido, o lee como «los
//    controles cambiaron el repo» lo que la otra escribe mientras corren.
test('T19 FirmaConLoPreparado_YLaOtraSigueEscribiendo @T-870 — lo preparado de la otra no entra; su escritura no vence lo mirado', () => {
  const so = require(path.join(LIB, 'save-ok.js'));
  const repo = repoConGanchoDeContenido();
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { env: ENV_GIT, encoding: 'utf8' });
  fs.writeFileSync(path.join(repo, 'mio.txt'), 'bien\n');
  fs.writeFileSync(path.join(repo, 'de-la-otra.txt'), 'prohibido\n');
  g('add', 'mio.txt', 'de-la-otra.txt');
  // el gancho, además, escribe en el archivo de la otra mientras corre (como la otra sesión trabajando)
  const gancho = path.join(repo, '.git', 'hooks', 'pre-commit');
  fs.writeFileSync(gancho, `${fs.readFileSync(gancho, 'utf8').replace(/exit 0\n$/, '')}echo más >> de-la-otra.txt\nexit 0\n`, { mode: 0o755 });
  const casa = casaConOtraSesion(repo, { files: ['de-la-otra.txt'] });
  conGitLimpio(() => {
    const r = so.controlesDelCommit({ repos: [repo], para: 'firma', sesion: 's15', casa: casa.home });
    assert.equal(r.codigo, 0, String(r.motivo));
    // el índice de la persona sigue con lo que tenía preparado
    assert.deepEqual(g('diff', '--cached', '--name-only').trim().split('\n').sort(), ['de-la-otra.txt', 'mio.txt']);
    // sin la otra sesión, lo mismo frena
    fs.rmSync(path.join(casa.activos, 'otra.json'));
    assert.match(String(so.controlesDelCommit({ repos: [repo], para: 'firma', sesion: 's15', casa: casa.home }).motivo), /de-la-otra\.txt/);
  });
});

// T20 FirmaParaOtraSesion_LoFirmadoSeMira
// 🔴 Falla con: la firma de guardar hecha desde otra sesión (o por la coordinadora) toma lo propio del entorno; la
//    ejecución que se firma queda como «otra sesión viva» y lo que se firma sale de los controles.
test('T20 FirmaParaOtraSesion_LoFirmadoSeMira @T-870 — lo propio es lo de la ejecución que se firma, no lo de quien firma', () => {
  const so = require(path.join(LIB, 'save-ok.js'));
  const repo = repoConGanchoDeContenido();
  fs.writeFileSync(path.join(repo, 'prohibido-de-la-firmada.txt'), 'x\n');
  const casa = casaConOtraSesion(repo, { sid: 'firmada', story: '9.18', files: ['prohibido-de-la-firmada.txt'] });
  const controles = (o) => so.controlesDelCommit({ ...o, casa: casa.home });
  conGitLimpio(() => {
    const viaMarcador = so.antesDeFirmar({ via: 'terminal', marker: { sessionId: 'firmada', repoPath: repo }, repos: [repo], controles });
    assert.match(String(viaMarcador.motivo), /prohibido-de-la-firmada\.txt/);
    const viaSesion = so.antesDeFirmar({ via: 'terminal', marker: { repoPath: repo }, repos: [repo], controles, sesion: 'firmada' });
    assert.match(String(viaSesion.motivo), /prohibido-de-la-firmada\.txt/);
  });
});

// T21 CarpetaDeclarada_NoTapaLoDeAdentro
// 🔴 Falla con: una carpeta en los archivos de la otra sesión vuelve a HEAD todo lo que tiene adentro, lo propio también.
test('T21 CarpetaDeclarada_NoTapaLoDeAdentro @T-870 — sólo salen archivos declarados tal cual', () => {
  const repo = repoConGanchoDeContenido();
  fs.mkdirSync(path.join(repo, 'carpeta'));
  fs.writeFileSync(path.join(repo, 'carpeta', 'prohibido-mio.txt'), 'x\n');
  const casa = casaConOtraSesion(repo, { files: ['carpeta'] });
  conGitLimpio(() => {
    const r = ccf.antesDeRevisar({ repos: [repo], stateDir: tmp('ccf-state-'), sid: 's17', env: {}, home: casa.home });
    assert.match(String(r.error), /prohibido-mio\.txt/);
  });
});

// T22 OtraSesionMuere_LosControlesVuelvenACorrer
// 🔴 Falla con: el atajo anota el árbol con lo de la otra sesión adentro; cuando la otra muere sin tocar el disco, el
//    árbol es el mismo y los controles no vuelven a correr antes de revisar.
test('T22 OtraSesionMuere_LosControlesVuelvenACorrer @T-870 — el atajo no salta lo que ya no es de nadie vivo', () => {
  const repo = repoConGanchoDeContenido();
  fs.writeFileSync(path.join(repo, 'prohibido-de-la-otra.txt'), 'x\n');
  const casa = casaConOtraSesion(repo, { files: ['prohibido-de-la-otra.txt'] });
  const state = tmp('ccf-state-');
  conGitLimpio(() => {
    const op = { repos: [repo], stateDir: state, sid: 's18', env: {}, home: casa.home };
    assert.equal(ccf.antesDeRevisar(op).ok, true);
    fs.rmSync(path.join(casa.activos, 'otra.json'));
    assert.match(String(ccf.antesDeRevisar(op).error), /prohibido-de-la-otra\.txt/);
  });
});

// T23 UnaSolaLectura_ElAtajoYLosControlesDejanAfueraLoMismo
// 🔴 Falla con: el atajo y los controles leen los marcadores por separado; lo que otra sesión declara entre las dos
//    lecturas queda anotado como visto sin que los controles lo miren.
test('T23 UnaSolaLectura_ElAtajoYLosControlesDejanAfueraLoMismo @T-870 — los controles usan lo que leyó el atajo', () => {
  const so = require(path.join(LIB, 'save-ok.js'));
  const repo = repoConGanchoDeContenido();
  fs.writeFileSync(path.join(repo, 'prohibido-de-la-otra.txt'), 'x\n');
  // en la casa no hay ningún marcador: sólo la primera lectura (la del atajo) ve a la otra sesión
  const casa = tmp('ccf-home-');
  const original = so.ajenosDe;
  let lecturas = 0;
  so.ajenosDe = (r, o) => (++lecturas === 1 ? { rels: ['prohibido-de-la-otra.txt'], quienes: ['la 9.26 de otra'] } : original(r, o));
  try {
    conGitLimpio(() => {
      const r = ccf.antesDeRevisar({ repos: [repo], stateDir: tmp('ccf-state-'), sid: 's19', env: {}, home: casa });
      assert.equal(r.ok, true, String(r.error));
      assert.equal(lecturas, 1);
    });
  } finally { so.ajenosDe = original; }
});

// T24 LaFirmaYElPedido_PasanLaSesionDeLaEjecucion
// 🔴 Falla con: approve-save o el cierre de «Preparar» sin la sesión de la ejecución: con la firma hecha desde otra
//    sesión, lo propio sale del entorno de quien firma.
test('T24 LaFirmaYElPedido_PasanLaSesionDeLaEjecucion @T-870 — approve-save y «Preparar» nombran la sesión de la ejecución', () => {
  const marker = require('./lib/marker-source.js')(path.join(__dirname, '..'));
  assert.match(marker, /so\.antesDeFirmar\(\{ via, marker: m, repos, sesion: estado\.SID \|\| null, \.\.\.datos \}\)/);
  assert.match(marker, /so\.fotoDelPedido\(\{ repos, story: [^}]*, sesion: estado\.SID \|\| null \}\)/);
});
