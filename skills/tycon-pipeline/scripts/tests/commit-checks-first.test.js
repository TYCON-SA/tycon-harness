#!/usr/bin/env node
'use strict';
/**
 * commit-checks-first.test.js — los controles del commit corren ANTES de lanzar los revisores y el pase.
 *
 * QUÉ CUIDA: que un freno del commit (nombres reales, historia interna, cualquier control del gancho pre-commit) salga
 * antes de revisar, no después: después, arreglarlo cambia la huella y vencen las constancias de revisores y pase, que
 * se vuelven a correr enteros. Y que un árbol que ya pasó no pague los controles otra vez.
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
const { execFileSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'lib');
const ccf = require(path.join(LIB, 'commit-checks-first.js'));

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
// git sin la configuración de la persona (sus ganchos globales no son de la prueba)
const ENV_GIT = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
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
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' });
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

// T6 CierreDeUnPaso_DiceQueNoCierra (T-822)
// 🔴 Falla con: el cierre de «Correr las pruebas» o el camino corto diciendo «no se lanza», que no se entiende ahí.
test('T6 CierreDeUnPaso_DiceQueNoCierra @T-822 — el motivo dice lo que no pasa en quien llama', () => {
  const r = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: '«Correr las pruebas»', accion: 'no cierra',
    huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 1, motivo: 'r: falta el comentario stable-data' }) });
  assert.match(String(r.error), /^«Correr las pruebas» no cierra: r: falta el comentario stable-data/);
  // sin `accion`, lo de siempre
  const v = ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: 'el pase adversarial',
    huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 1, motivo: 'r: x' }) });
  assert.match(String(v.error), /^el pase adversarial no se lanza: /);
});

// 🔴 Falla con: el motivo de un cierre de paso diciendo «volvé a lanzar», cuando ahí no hay nada que lanzar.
test('T7 CierreDeUnPaso_PasaQueHacerDespues @T-822 — `volver` llega a los controles; sin él, lo de siempre', () => {
  let pedido = null;
  ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, quien: '«Correr las pruebas»', accion: 'no cierra',
    volver: 'volvé a cerrar el paso', huella: () => ({ arbol: 'x' }), controles: (o) => { pedido = o; return { codigo: 0 }; } });
  assert.strictEqual(pedido.volver, 'volvé a cerrar el paso');
  pedido = null;
  ccf.antesDeRevisar({ repos: ['/r'], stateDir: tmp('ccf-state-'), sid: 's', env: {}, huella: () => ({ arbol: 'y' }), controles: (o) => { pedido = o; return { codigo: 0 }; } });
  assert.ok(!('volver' in pedido), 'la vuelta de revisores y el pase siguen con «volvé a lanzar»');
});

// T8 SoloCambiaLaHistoria_LosControlesCorrenIgual
// 🔴 Falla con: el atajo «árbol ya visto» comparando la huella sin el papeleo (la historia, los pendientes, la
// evidencia), cuando el commit sí lo lleva: un cambio sólo en la historia daba verde sin correr el gancho, y el freno
// salía recién al guardar.
test('T8 SoloCambiaLaHistoria_LosControlesCorrenIgual @T-822 — el atajo mira el árbol del commit entero, papeleo incluido', () => {
  const repo = repoConGancho();
  const state = tmp('ccf-state-');
  let corridas = 0;
  const op = { repos: [repo], stateDir: state, sid: 's8', env: {}, controles: () => { corridas++; return { codigo: 0 }; } };
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' });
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

// T9 HuellaDeSiempre_SigueSinPapeleo
// 🔴 Falla con: la opción del atajo filtrada a la huella de guardar: la historia y la evidencia cambian después del ok, y
// con ellas adentro la huella de guardar vencería su propia firma.
test('T9 HuellaDeSiempre_SigueSinPapeleo @T-822 — sin la opción, la historia no cambia la huella; con ella, sí', () => {
  const so = require(path.join(LIB, 'save-ok.js'));
  const repo = repoConGancho();
  const viejoEnv = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' });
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
