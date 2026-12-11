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
  // dentro de la vuelta: frena aunque los controles del commit pasen, y no anota el árbol
  const state = tmp('ccf-state-');
  const op = { repos: ['/r'], stateDir: state, sid: 's', quien: 'los revisores', env: {}, huella: () => ({ arbol: 'x' }), controles: () => ({ codigo: 0 }) };
  const vuelta = ccf.antesDeRevisar({ ...op, neutralidad: () => ({ error: 'el cambio suma nombres de plataforma al núcleo' }) });
  assert.match(vuelta.error || '', /^los revisores no se lanza: el cambio suma nombres de plataforma/);
  assert.equal(ccf.antesDeRevisar({ ...op, neutralidad: () => ({ ok: true }) }).ok, true, 'arreglado, pasa');
  assert.deepEqual(ccf.antesDeRevisar({ ...op, neutralidad: () => { throw new Error('no debería correr'); } }).salteados, ['/r'], 'el mismo árbol ya pasó: no la vuelve a correr');
});
