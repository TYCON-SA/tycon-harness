#!/usr/bin/env node
'use strict';
/**
 * marker-complete-step.test.js — el cierre de «Correr las pruebas» corre los controles del commit (T-822).
 *
 * Un control del commit que frena (en la T-794, una prueba que lee el reloj y pide el comentario «stable-data») se veía
 * recién al commitear, después de revisores y pase: el arreglo cambiaba el archivo y vencían sus constancias, que se
 * repetían enteras. Ahora el cierre del paso de pruebas los corre sobre lo que hay en el disco (lib/commit-checks-first.js)
 * y frena con lo que dijeron: el arreglo entra antes de revisar.
 *
 * Nunca toca la casa real: una casa y un repo de juguete, con el arnés enlazado, y git sin la configuración de la persona.
 *
 * stable-data: los commits de prueba llevan fecha fija; el reloj sólo pone la hora de la marca de ausente en la casa de
 * prueba (vence a las 24 h, y la ejecución la lee con la hora de verdad), y ninguna aserción compara contra una fecha.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/marker-complete-step.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { execFileSync, spawnSync } = require('child_process');
const { modoPredeterminado, llave, cuentaDePrueba } = require('./lib/mode-run.js');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const FECHA = '2026-01-01T10:00:00';
// git sin la configuración de la persona (sus ganchos globales no son de la prueba), con fechas fijas
const ENV_GIT = { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA };

/**
 * Una casa con el arnés enlazado y un repo con una historia y un gancho pre-commit que frena `prohibido.txt`. Con
 * `conModo` en false la rama queda sin modo elegido, aunque la llave de los modos esté prendida.
 */
function entorno({ conModo = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-cierre-pruebas-')));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'));
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...a], { stdio: 'ignore', env: { ...process.env, ...ENV_GIT } });
  git('init', '-q', '--template=', '-b', 'feat/x');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  const story = path.join(repo, 'specs', 'story-9.9-pruebas.md');
  fs.writeFileSync(story, ['---', 'story: "9.9"', 'title: "pruebas"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---', '# Story 9.9', '',
    '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '', '## Dev Agent Record', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'inicio');
  // con la llave de los modos prendida, la ejecución abre con el modo predeterminado ya elegido
  const modo = conModo ? modoPredeterminado({ casa: home, dir: repo }) : { env: {} };
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\nif git diff --cached --name-only | grep prohibido >/dev/null; then echo "⛔ falta el comentario stable-data en prohibido.txt" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
  const env = (sid) => ({ ...process.env, ...ENV_GIT, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
    TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_PROFILE: '0', TYCON_COMMIT_CHECKS_FIRST: '', ...modo.env });
  // la casa de prueba es siempre la de la cuenta, con modo o sin él: va al final para que la llave no la pise
  const correr = (script, args, sid, extra = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args],
    { encoding: 'utf8', env: { ...env(sid), ...extra, ...cuentaDePrueba(home, extra.NODE_OPTIONS || process.env.NODE_OPTIONS) }, input: '', cwd: repo });
  const dir = () => [path.join(home, '.tycon', 'state'), path.join(home, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active')));
  const activo = (sid) => path.join(dir(), 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => fs.writeFileSync(activo(sid), JSON.stringify(m));
  const arrancar = (sid) => {
    const r = correr('pipeline.js', ['start', '--story', story, '--repo', repo, '--brief'], sid);
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  };
  return { base, home, repo, story, correr, leer, escribir, arrancar, dir };
}

// 🔴 Falla con: el día que se prenden los modos, una ejecución con historia abierta antes (sin modo) que ya no deja
// cerrar un paso ni terminar, o que pide el cuadro del modo al cerrar. Se abre con la llave apagada y se sigue con la
// llave prendida, como pasa ese día.
test('EjecucionAbiertaAntesDeLosModos_SeSigueYSeCierra @story-9.24', () => {
  const E = entorno({ conModo: false });
  const apagada = llave({ dir: E.base, prendida: false });
  const prendida = llave({ dir: E.base, prendida: true });
  const salida = (r) => `${r.stdout}${r.stderr}`;
  const PIDE_MODO = /modo-sin-elegir|¿Con qué modo de trabajo/;
  // abierta con la llave apagada: sin modo
  const antes = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.repo, '--brief'], 's-924', apagada);
  assert.strictEqual(antes.status, 0, salida(antes));
  assert.strictEqual(E.leer('s-924').workMode, undefined, 'abierta sin modo');
  // la llave prendida sí pide el modo a una ejecución nueva: es lo que esta prueba mira que no le pase a la abierta
  const nueva = entorno({ conModo: false });
  const pide = nueva.correr('pipeline.js', ['start', '--story', nueva.story, '--repo', nueva.repo, '--brief'], 's-924-nueva', llave({ dir: nueva.base, prendida: true }));
  assert.notStrictEqual(pide.status, 0, salida(pide));
  assert.match(salida(pide), PIDE_MODO, 'una ejecución nueva pide el modo');
  // con la llave prendida, un paso cierra como hoy
  E.escribir('s-924', { ...E.leer('s-924'), checks: { tests: 'green', build: 'green' }, checksProvenance: { tests: 'test-gate' } });
  const paso = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-924', prendida);
  assert.strictEqual(paso.status, 0, salida(paso));
  assert.doesNotMatch(salida(paso), PIDE_MODO);
  assert.ok((E.leer('s-924').stepsCompleted || []).includes('run-tests'), 'el paso quedó cerrado');
  // y la ejecución termina: el cierre queda anotado
  const fin = E.correr('marker.js', ['clear'], 's-924', prendida);
  assert.strictEqual(fin.status, 0, salida(fin));
  const cierres = fs.readFileSync(path.join(E.dir(), 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((l) => l.name === 'run-close' && l.sesion === 's-924');
  assert.strictEqual(cierres.length, 1, 'la ejecución se cerró una vez');
});

// 🔴 Falla con: una prueba sin modo que lee y escribe la casa real de la cuenta. Con la marca de ausente de la máquina
// puesta, el modo se registra solo (la prueba esperaba el cuadro) y el registro queda en el estado real. La marca va en
// la casa de prueba: la ejecución tiene que leerla ahí y dejar el registro ahí, nunca en la casa de quien corre la prueba.
test('EjecucionSinModo_LeeYEscribeLaCasaDePrueba @T-2414', () => {
  const E = entorno({ conModo: false });
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(E.home);
  require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).set({ estado, quien: 'coord', frase: 'me voy', ahora: Date.now() });
  const r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.repo, '--brief'], 's-2414', llave({ dir: E.base, prendida: true }));
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const vigentes = path.join(estado, 'work-mode-choices', 'vigentes');
  const registros = fs.existsSync(vigentes) ? fs.readdirSync(vigentes).map((f) => JSON.parse(fs.readFileSync(path.join(vigentes, f), 'utf8'))) : [];
  assert.deepStrictEqual(registros.map((x) => [x.carpeta, x.sesion]), [[E.repo, 's-2414']], 'el registro sin persona quedó en la casa de prueba');
});

test('T-822 CierreDePruebas_ControlDelCommitFrena_NoCierra @T-822', () => {
  const E = entorno();
  E.arrancar('s-822a');
  E.escribir('s-822a', { ...E.leer('s-822a'), checks: { tests: 'green', build: 'green' }, checksProvenance: { tests: 'test-gate' } });
  // lo que el commit frenaría está en el disco y sin preparar, como en el paso de pruebas
  fs.writeFileSync(path.join(E.repo, 'src', 'prohibido.txt'), 'x\n');
  const r = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822a');
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /«Correr las pruebas» no cierra/);
  assert.match(r.stderr, /falta el comentario stable-data en prohibido\.txt/, 'dice qué dijo el control');
  assert.match(r.stderr, /volvé a cerrar el paso/, 'dice qué hacer después: en el cierre de un paso no hay nada que lanzar');
  assert.doesNotMatch(r.stderr, /volvé a lanzar/);
  assert.strictEqual(execFileSync('git', ['-C', E.repo, 'diff', '--cached', '--name-only'], { encoding: 'utf8', env: { ...process.env, ...ENV_GIT } }).trim(), '', 'el índice de la persona queda como estaba');
  // arreglado, cierra
  fs.rmSync(path.join(E.repo, 'src', 'prohibido.txt'));
  const ok = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822a');
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.doesNotMatch(ok.stderr, /no cierra/);
});

// 🔴 Falla con: el chequeo previo de la ventana de permiso (plazo corto) corriendo el gancho entero, o un repo hermano
// declarado que no está en disco frenando el cierre, cuando la vuelta de revisores sigue con los repos de la corrida.
test('T-822 CierreDePruebas_ChequeoPrevioYHermanoAusente: no corre los controles en el chequeo y no frena por el hermano @T-822', () => {
  const E = entorno();
  E.arrancar('s-822b');
  E.escribir('s-822b', { ...E.leer('s-822b'), checks: { tests: 'green', build: 'green' }, checksProvenance: { tests: 'test-gate' } });
  fs.writeFileSync(path.join(E.repo, 'src', 'prohibido.txt'), 'x\n');
  // el chequeo previo sale 0 sin correr el gancho: lo prohibido sigue ahí y no frena
  const previo = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822b', { TYCON_SIGN_PRECHECK: '1' });
  assert.strictEqual(previo.status, 0, previo.stderr);
  assert.doesNotMatch(previo.stderr, /no cierra|stable-data/, 'el chequeo previo no corre los controles del commit');
  // con un hermano declarado que no está en disco, los controles corren sobre los repos de la corrida: lo prohibido frena.
  // Si está o no en la máquina lo dice la raíz de repos: la de la prueba, vacía (sin fijarla, la de la máquina de quien la
  // corre decide el camino: desde ~/SourceCode la encuentra, desde una carpeta temporal no)
  const raiz = { TYCON_REPOS_ROOT: fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-raiz-vacia-')) };
  fs.mkdirSync(path.join(E.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(E.repo, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - ../NoExiste\n');
  // la historia no lo nombra: no está en la máquina, se avisa y el pase sigue sin él (T-837)
  const frena = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822b', raiz);
  assert.strictEqual(frena.status, 1, frena.stderr);
  assert.match(frena.stderr, /el repo hermano \.\.\/NoExiste .* no está en disco y la historia no lo nombra: el pase sigue sin él/);
  assert.match(frena.stderr, /falta el comentario stable-data en prohibido\.txt/, 'los controles corrieron sobre el repo de la corrida');
  // la historia lo nombra: no se lo puede dejar afuera, y los controles corren igual sobre el repo de la corrida
  fs.appendFileSync(E.story, '\nToca también NoExiste.\n');
  const nombrado = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822b', raiz);
  assert.strictEqual(nombrado.status, 1, nombrado.stderr);
  assert.match(nombrado.stderr, /los repos hermanos no se miraron/);
  assert.match(nombrado.stderr, /declara repos hermanos que no están en disco: \.\.\/NoExiste/, 'el motivo: el que la historia nombra');
  assert.match(nombrado.stderr, /falta el comentario stable-data en prohibido\.txt/);
  fs.rmSync(path.join(E.repo, 'src', 'prohibido.txt'));
  const r = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822b', raiz);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /los repos hermanos no se miraron/);
});

// 🔴 Falla con: el cierre de una corrida sin ningún repo de git dando el paso por cerrado sin decir que los controles del
// commit no corrieron.
test('T-822 CierreDePruebas_SinNingunRepo_LoDiceYLoAnota @T-822', () => {
  const E = entorno();
  E.arrancar('s-822c');
  E.escribir('s-822c', { ...E.leer('s-822c'), checks: { tests: 'green', build: 'green' }, checksProvenance: { tests: 'test-gate' } });
  fs.rmSync(path.join(E.repo, '.git'), { recursive: true, force: true });
  const r = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-822c');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /la corrida no tiene ningún repo de git: los controles del commit no se corrieron/);
  const gates = fs.readFileSync(path.join(E.dir(), 'gates.log'), 'utf8');
  assert.match(gates, /"name":"commit-checks-first","status":"not-measured"/, 'queda anotado');
});

// 🔴 Falla con: el cierre dado por bueno cuando no se pudo saber qué repos tiene la corrida: los controles del commit no
// corrieron en ninguno y nadie lo dice.
test('T-897 CierreDePruebas_NoPuedeUbicarLosRepos_NoCierra @T-897', () => {
  const E = entorno();
  E.arrancar('s-897');
  E.escribir('s-897', { ...E.leer('s-897'), checks: { tests: 'green', build: 'green' }, checksProvenance: { tests: 'test-gate' } });
  // git no puede leer el repo: no es «no hay repo», es no poder preguntar
  fs.appendFileSync(path.join(E.repo, '.git', 'config'), '\n[roto\n');
  const r = E.correr('marker.js', ['complete-step', 'run-tests', '--out-of-order'], 's-897');
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /«Correr las pruebas» no cierra: no pude ubicar los repos de la corrida/);
  const gates = fs.readFileSync(path.join(E.dir(), 'gates.log'), 'utf8');
  assert.match(gates, /"name":"commit-checks-first","status":"blocked"/, 'queda anotado');
});

// T-1436: cerrar un paso es una lista ordenada de cierres con nombre; la función principal sólo la recorre. El orden es
// el de antes de partirla: un cierre que cambia de lugar cambia qué frena primero.
test('T-1436 CierreDelPaso_ListaOrdenadaDeCierresConNombre @T-1436', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-cierre-lista-')));
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'marker-complete-step.js'))}).CIERRES_DEL_PASO.map((f) => f.name)))`],
    { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), [
    'cierreOpcionesYEsperaDeMain', 'cierreRojosYDeuda', 'cierreOrdenDelModo', 'cierreAccionesDeAntes', 'cierrePlanEscrito', 'cierreSuposicionesDelPlan',
    'cierreLoRevisadoAntesDelPedido', 'cierreAprobarElPlan', 'cierreRevisoresDeEstaVuelta', 'cierrePruebasAntesDelCodigo',
    'cierreCorrerLasPruebas', 'cierreHallazgosCriticos', 'cierreAntesDelPedido', 'cierreFotoDelPedido', 'cierreAccionesDeDespues',
    'anotarElPasoHecho',
  ]);
  // la principal no vuelve a crecer: arma el contexto y recorre la lista
  const fuente = fs.readFileSync(path.join(SCRIPTS, 'lib', 'marker-complete-step.js'), 'utf8');
  const principal = fuente.slice(fuente.indexOf('function cmdCompleteStep('));
  const cuerpo = principal.slice(0, principal.indexOf('\n}\n'));
  assert.ok(cuerpo.split('\n').length <= 4, `cmdCompleteStep creció:\n${cuerpo}`);
});
