'use strict';

/**
 * story-number.test.js — el número de una historia nueva no repite el de otra sesión.
 *
 * Lo que no se puede perder:
 *   - El número sale de `main`, de las ramas remotas y de los worktrees de la máquina, también lo no commiteado.
 *   - Una rama que nombra un número sin historia, o ramas que no se pudieron traer, son duda: sale 3 y no se asigna.
 *   - Sólo cuentan los números de la épica pedida.
 *
 * Todo corre en repos de juguete en una carpeta temporal: nunca toca el árbol ni la casa de quien la corre.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUION = path.resolve(__dirname, '..', 'story-number.js');
const lib = require(GUION);
const { samePath } = require('../../../../scripts/tests/lib/path-forms.js');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `numero-${p}-`));

function entorno() {
  const home = tmp('home');
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@example.invalid',
    GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  for (const k of ['NODE_TEST_CONTEXT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  return env;
}
const ENV = entorno();

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

function escribir(raiz, rel, texto = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
  fs.writeFileSync(path.join(raiz, rel), texto);
}

// un remoto con main (8.1 y 8.2) y un clon de él
function repos() {
  const base = tmp('repos');
  const remoto = path.join(base, 'remoto.git');
  const semilla = path.join(base, 'semilla');
  git(base, 'init', '-q', '--bare', '-b', 'main', remoto);
  git(base, 'init', '-q', '-b', 'main', semilla);
  escribir(semilla, 'specs/story-8.1-uno.md');
  escribir(semilla, 'specs/story-8.2-dos.md');
  escribir(semilla, 'specs/sprint-status.yaml', 'development_status:\n  8-1-uno: done\n  8-2-dos: draft\n  7-40-otra: done\n');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'inicio');
  git(semilla, 'remote', 'add', 'origin', remoto);
  git(semilla, 'push', '-q', 'origin', 'main');
  const clon = path.join(base, 'clon');
  git(base, 'clone', '-q', remoto, clon);
  return { base, remoto, semilla, clon };
}

function correr(repo, ...extra) {
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', repo, '--epic', '8', ...extra], { env: ENV, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* sin JSON: lo dice la línea de abajo */ }
  // con un repo que existe siempre contesta: si no, se cayó, y el rojo dice con qué salió y qué escribió, desde el error
  // (arriba, Node repite el código fuente) y en un renglón
  const why = (/^\w*Error\b[^]*/m.exec(r.stderr || '') || [r.stderr || ''])[0].trim().replace(/\s*\n\s*/g, ' | ').slice(0, 1500);
  assert.ok(json, `la herramienta no contestó (salió ${r.status}, señal ${r.signal}${r.error ? `, ${r.error.code || r.error.message}` : ''}) con ${JSON.stringify(extra)}: ${why || '(nada en el canal de errores)'}${r.stdout ? ` · contestó: ${r.stdout.slice(0, 500)}` : ''}`);
  return { status: r.status, json, stderr: r.stderr };
}

test('NumeroDeMain_ElSiguiente', () => {
  const { clon } = repos();
  const r = correr(clon);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.next, '8.3');
  assert.deepStrictEqual(r.json.doubts, []);
});

test('RamaRemotaConHistoria_CuentaAunqueNoEsteEnMain', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'story/cola');
  escribir(semilla, 'specs/story-8.7-cola.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'cola');
  git(semilla, 'push', '-q', 'origin', 'story/cola');
  const r = correr(clon);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.next, '8.8');
});

test('WorktreeSinCommitear_Cuenta', () => {
  const { base, clon } = repos();
  const otro = path.join(base, 'otro-worktree');
  git(clon, 'worktree', 'add', '-q', '-b', 'story/otra', otro);
  escribir(otro, 'specs/story-8.5-sin-empujar.md');
  const r = correr(clon, '--no-fetch');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.next, '8.6');
  // la ruta de la copia como ruta, no como texto: git la da `C:/…` y node `C:\…`
  assert.ok(r.json.used.some((u) => u.n === 5 && [otro, fs.realpathSync(otro), fs.realpathSync.native(otro)].some((p) => samePath(u.where, p))), JSON.stringify(r.json.used));
});

test('RenglonDeSprintStatusEnUnWorktree_Cuenta', () => {
  const { base, clon } = repos();
  const otro = path.join(base, 'otro');
  git(clon, 'worktree', 'add', '-q', '-b', 'story/renglon', otro);
  escribir(otro, 'specs/sprint-status.yaml', 'development_status:\n  8-1-uno: done\n  8-9-reservada: draft\n');
  const r = correr(clon, '--no-fetch');
  assert.strictEqual(r.json.next, '8.10');
});

test('RamaQueNombraUnNumeroSinHistoria_EsDuda', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'docs/historia-8.4-borrador');
  git(semilla, 'push', '-q', 'origin', 'docs/historia-8.4-borrador');
  const r = correr(clon);
  assert.strictEqual(r.status, 3);
  assert.strictEqual(r.json.next, '8.5');
  assert.ok(r.json.doubts.some((d) => d.includes('8.4')), JSON.stringify(r.json.doubts));
});

test('SinPoderTraerLasRamas_EsDuda', () => {
  const { clon } = repos();
  git(clon, 'remote', 'set-url', 'origin', path.join(os.tmpdir(), 'no-existe-este-remoto.git'));
  const r = correr(clon);
  assert.strictEqual(r.status, 3);
  assert.ok(r.json.doubts.some((d) => d.includes('no pude traer')));
});

test('OtraEpica_NoCuenta', () => {
  assert.strictEqual(lib.numberOfFile('story-7.40-otra.md', 8), null);
  assert.strictEqual(lib.numberOfFile('story-8.40-esta.md', 8), 40);
  assert.strictEqual(lib.numberOfFile('8-41-bmad.md', 8), 41);
  assert.strictEqual(lib.numberOfFile('story-18.3-otra.md', 8), null);
  assert.deepStrictEqual(lib.numbersOfBranch('story/18.3-x', 8), []);
  assert.deepStrictEqual(lib.numbersOfBranch('story/8.153-cola', 8), [153]);
  assert.deepStrictEqual(lib.numbersOfSprintStatus('  7-40-x: done\n  8-12-y: draft\n', 8), [12]);
});

test('LlamadaMal_Sale2', () => {
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', os.tmpdir()], { env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 2);
});

test('EpicaQueNoEsNumero_NoEntraALaExpresion', () => {
  // la épica va dentro de una expresión regular: un texto con comodines o un patrón que cuelga no llega a armarla
  for (const malo of ['.*', '(a+)+$', '8|9', '', ' ', null, undefined, '8.1', '-1']) {
    assert.throws(() => lib.numbersOfBranch('story/8.12-x', malo), /la épica tiene que ser un número/, String(malo));
    assert.throws(() => lib.numbersOfSprintStatus('8-1-x: draft', malo), /la épica tiene que ser un número/, String(malo));
    assert.throws(() => lib.collect({ repo: os.tmpdir(), epic: malo, fetch: false }), /la épica tiene que ser un número/, String(malo));
  }
  // un número sigue andando, también como número
  assert.deepStrictEqual(lib.numbersOfBranch('story/8.12-x', 8), [12]);
  assert.deepStrictEqual(lib.numbersOfSprintStatus('  8-3-titulo: draft\n9-4-otro: done', '8'), [3]);
  // y la entrada del guion la rechaza sin tirar: sale 2 con el uso
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', os.tmpdir(), '--epic', '.*', '--no-fetch'], { env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /uso:/);
});

test('Workflow_LlamaAlGuionYPreguntaConDuda', () => {
  const wf = fs.readFileSync(path.resolve(__dirname, '..', '..', 'workflow.md'), 'utf8');
  assert.match(wf, /scripts\/story-number\.js next/);
  assert.match(wf, /sale 3/);
});

// 🔴 Falla con: tomar por un número de historia el número de otra historia pegado al nombre de una sesión con número
//    (`wt/Aimar-4-8276-review` es la sesión Aimar-4 con la historia 8.276, no la 4.8276): el siguiente salía 4.8277 con duda.
test('RamaDeSesionConNumero_NoEsHistoriaDeEsaEpica — un número de cuatro cifras o más no es un número de historia', () => {
  assert.deepStrictEqual(lib.numbersOfBranch('wt/Aimar-4-8276-review', 4), []);
  assert.deepStrictEqual(lib.numbersOfBranch('wt/Aimar-4-8289-lista', 4), []);
  assert.deepStrictEqual(lib.numbersOfBranch('wt/4-15-algo', 4), [15], 'una historia de verdad sigue contando');
  assert.deepStrictEqual(lib.numbersOfBranch('story/4.123-x', 4), [123]);
});

// 🔴 Falla con: la fecha o la versión del nombre de una rama leída como una historia: cada rama fechada es una duda en la épica
//    que coincide con su mes, y no sale número.
test('FechaOVersionEnLaRama_NoEsUnaHistoria — la que nombra una historia sigue contando', () => {
  for (const [rama, epica] of [['rescate/x-2026-12-14', 12], ['rescate/x-2026-12-14', 14], ['copia/2026.11.08-tarde', 11], ['wt/x-2026-12-14-3', 14],
    ['dependabot/npm_and_yarn/axios-1.7.4', 1], ['renovate/axios-1.7', 1], ['release/v1.5', 1], ['wt/app-V1.5.3-algo', 5]]) {
    assert.deepStrictEqual(lib.numbersOfBranch(rama, epica), [], `${rama} no nombra una historia de la ${epica}`);
  }
  for (const [rama, epica, n] of [['wt/12-14-algo', 12, 14], ['story/12.14-x', 12, 14], ['wt/x-2026-12-14-12.3', 12, 3], ['wt/12.3-2026-12-14', 12, 3],
    ['release/1.4', 1, 4], ['wt/v2.1-historia-8.4', 8, 4], ['wt/rev1.4', 1, 4], ['story-1.4.1-subtarea', 1, 4], ['wt/1.4.2026-12-14', 1, 4],
    // un pedido de trabajo con número de cuatro cifras no es un año
    ['wt/ABC-2031-1-4-login', 1, 4], ['fix/2045-1-3', 1, 3], ['wt/2026-8-153', 8, 153]]) {
    assert.deepStrictEqual(lib.numbersOfBranch(rama, epica), [n], `${rama} nombra la ${epica}.${n}`);
  }
  const { semilla, clon } = repos();
  git(semilla, 'push', '-q', 'origin', 'main:rescate/x-2026-08-14', 'main:rescate/x-2026-08-15');
  const r = correr(clon);
  assert.strictEqual(r.status, 0, JSON.stringify(r.json));
  assert.strictEqual(r.json.next, '8.3');
});

test('SubcarpetaDeOtraCopia_Cuenta — una historia sin commitear en la carpeta de un tema, en otro worktree, reserva su número', () => {
  const { base, clon } = repos();
  const otro = path.join(base, 'otro-tema');
  git(clon, 'worktree', 'add', '-q', '-b', 'story/tema', otro);
  escribir(otro, 'specs/cobros/a/b/c/d/story-8.6-honda.md');
  // en una subcarpeta sólo cuentan los .md: una captura o un .pyc no son una historia
  escribir(otro, 'specs/evidence/8-30-captura.png');
  const r = correr(clon, '--no-fetch');
  assert.strictEqual(r.status, 0, JSON.stringify(r.json));
  assert.strictEqual(r.json.next, '8.7');
});

// 🔴 Falla con: leer el estado del sprint sólo en la carpeta de historias: un renglón sin archivo en el de una subcarpeta no
//    reserva su número, y se da dos veces.
test('EstadoDelSprintEnUnaSubcarpeta_Cuenta — el de otra rama y el de una copia en disco reservan sus números', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'wt/planes');
  escribir(semilla, 'specs/planes/a/sprint-status.yaml', 'development_status:\n  8-20-reservada: draft\n');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'planes');
  git(semilla, 'push', '-q', 'origin', 'wt/planes');
  const r = correr(clon);
  assert.deepStrictEqual([r.status, r.json.next], [0, '8.21'], JSON.stringify(r.json));
  // con otras mayúsculas es el mismo archivo en Mac y en Windows
  escribir(clon, 'specs/planes/b/Sprint-Status.yaml', 'development_status:\n  8-30-reservada: draft\n');
  const enDisco = correr(clon, '--no-fetch');
  assert.deepStrictEqual([enDisco.status, enDisco.json.next], [0, '8.31'], JSON.stringify(enDisco.json));
});

test('VariasCarpetas_UnSoloNumero — con una lista de carpetas, una rama que nombra la historia de cualquiera de ellas no es duda', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'story/8.5-otra');
  escribir(semilla, '.specs/tema/story-8.5-otra.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'otra carpeta');
  git(semilla, 'push', '-q', 'origin', 'story/8.5-otra');
  git(clon, 'fetch', '-q', 'origin');
  const r = lib.collect({ repo: clon, epic: 8, specs: ['.specs', 'specs', 'stories'], known: [{ n: 4, where: 'adentro de un .md' }], fetch: false });
  assert.deepStrictEqual([r.next, r.doubts], ['8.6', []]);
  assert.ok(r.used.some((u) => u.n === 4 && u.where === 'adentro de un .md'), JSON.stringify(r.used));
});

test('SinNingunRemoto_NoEsDuda — un repo que vive sólo en esta máquina no tiene ramas que traer', () => {
  const { clon } = repos();
  git(clon, 'remote', 'remove', 'origin');
  const r = correr(clon);
  assert.strictEqual(r.status, 0, JSON.stringify(r.json));
  assert.strictEqual(r.json.next, '8.3');
});

// 🔴 Falla con: un archivo que está y no se puede leer tomado por «no hay»: los números que reserva se dan como libres.
test('EstadoDelSprintIlegible_EsDuda — el de otra copia que está y no se puede leer no es lo mismo que no tenerlo', () => {
  const { base, clon } = repos();
  const otro = path.join(base, 'otro-ilegible');
  git(clon, 'worktree', 'add', '-q', '-b', 'story/ilegible', otro);
  fs.rmSync(path.join(otro, 'specs', 'sprint-status.yaml'));
  assert.strictEqual(correr(clon, '--no-fetch').status, 0, 'sin el archivo no hay duda');
  // una carpeta con ese nombre: está, y leerla da error en los tres sistemas
  fs.mkdirSync(path.join(otro, 'specs', 'sprint-status.yaml'));
  const r = correr(clon, '--no-fetch');
  assert.strictEqual(r.status, 3, JSON.stringify(r.json));
  assert.ok(r.json.doubts.some((d) => /no pude leer .*sprint-status\.yaml/.test(d)), JSON.stringify(r.json.doubts));
});

// 🔴 Falla con: la ruta de un mapa con un salto de línea pegada al pedido a git: la respuesta de más corre las que siguen, el
//    mapa de otra rama se lee mal y su número sale como libre.
test('RutaDeMapaConSaltoDeLinea_NoCorreLasRespuestas', () => {
  const { semilla, clon } = repos();
  const conMapa = (rama, ruta, archivo) => {
    git(semilla, 'checkout', '-q', '-b', rama, 'main');
    if (archivo) escribir(semilla, archivo, '# x\n\n## Epic 8: Pagos\n\n### Story 8.5: Cobro\n');
    escribir(semilla, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: ruta, sprint_status: null, stories_dir: 'specs' })}\n`);
    git(semilla, 'add', '-A');
    git(semilla, 'commit', '-q', '-m', rama);
    git(semilla, 'push', '-q', 'origin', rama);
  };
  conMapa('wt/a-mala', 'specs/no-esta.md\norigin/main:specs/story-8.1-uno.md');
  conMapa('wt/b-buena', 'specs/mapa.md', 'specs/mapa.md');
  const r = correr(clon);
  assert.strictEqual(r.json.next, '8.6', JSON.stringify(r.json));
  // tampoco la carpeta que se pasa con `--specs`
  const conSalto = correr(clon, '--no-fetch', '--specs', 'specs\norigin/main:specs');
  assert.strictEqual(conSalto.json.next, '8.6', JSON.stringify(conSalto.json));
});

// 🔴 Falla con: saltear callado un renglón roto del registro de mapas: los números de ese mapa se dan como libres.
test('RenglonRotoDelRegistroDeMapas_EsDuda — el de una rama y el de este clon salen en una sola duda, y los demás renglones cuentan', () => {
  const { semilla, clon } = repos();
  const registro = `{"epic_map": "specs/otro.md", "sprint\n\n${JSON.stringify({ epic_map: 'specs/mapa.md' })}\n`;
  git(semilla, 'checkout', '-q', '-b', 'wt/mapas');
  escribir(semilla, 'specs/mapa.md', '# x\n\n## Epic 8: Pagos\n\n### Story 8.5: Cobro\n');
  escribir(semilla, '.tycon/epic-maps.jsonl', registro);
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'mapas');
  git(semilla, 'push', '-q', 'origin', 'wt/mapas');
  escribir(clon, '.tycon/epic-maps.jsonl', registro);
  const r = correr(clon);
  assert.deepStrictEqual([r.status, r.json.next, r.json.doubts.length], [3, '8.6', 1], JSON.stringify(r.json));
  assert.match(r.json.doubts[0], /un renglón de \.tycon\/epic-maps\.jsonl en origin\/wt\/mapas y 1 más/);
});

test('RemotoConOtroNombre_TraeSusRamas — sin uno llamado origin, no es duda ni se pierde lo de otra máquina', () => {
  const { semilla, clon } = repos();
  git(clon, 'remote', 'rename', 'origin', 'upstream');
  git(semilla, 'checkout', '-q', '-b', 'story/cola');
  escribir(semilla, 'specs/story-8.7-cola.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'cola');
  git(semilla, 'push', '-q', 'origin', 'story/cola');
  const r = correr(clon);
  assert.strictEqual(r.status, 0, JSON.stringify(r.json));
  assert.strictEqual(r.json.next, '8.8');
});

test('CarpetaQueNoExiste_EsDuda — `--specs` con una carpeta que no está en el clon no da un número callado', () => {
  const { clon } = repos();
  for (const specs of ['specs/historias-mal-escrita', path.join(path.parse(process.cwd()).root, 'otra-carpeta', 'specs'), 'specs\\stories']) {
    const r = correr(clon, '--no-fetch', '--specs', specs);
    assert.equal(r.status, 3, `${specs}: ${JSON.stringify(r.json)}`);
    assert.ok(r.json.doubts.some((d) => /no existe|no está|escrita con/.test(d)), `${specs}: ${JSON.stringify(r.json.doubts)}`);
  }
  // la carpeta de siempre, aunque falte (un producto nuevo), sigue sin duda
  const r = correr(clon, '--no-fetch');
  assert.equal(r.status, 0, JSON.stringify(r.json));
});

test('MapaDeEpicasEnOtraRama_Cuenta — con índice generado, las historias que otra rama dejó sólo en su mapa reservan número', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'wt/otra-sesion');
  escribir(semilla, 'specs/planning-artifacts/epic-map-pagos.md', '# x\n\n## Epic 8: Pagos\n\n### Story 8.5: Cobro\n\n### Story 8.6: Reintegro\n');
  escribir(semilla, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: 'specs/planning-artifacts/epic-map-pagos.md', sprint_status: null, stories_dir: 'specs' })}\n`);
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'mapa');
  git(semilla, 'push', '-q', 'origin', 'wt/otra-sesion');
  const r = correr(clon);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.next, '8.7', JSON.stringify(r.json));
  // y en un worktree de la máquina, sin commitear
  const { clon: otro } = repos();
  escribir(otro, 'specs/planning-artifacts/epics.md', '# x\n\n## Epic 8: Pagos\n\n### Story 8.9: Cobro\n');
  escribir(otro, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: null, stories_dir: 'specs' })}\n`);
  assert.strictEqual(correr(otro, '--no-fetch').json.next, '8.10');
});

test('MapaEnWorktreeSinCarpetaDeHistorias_Cuenta — con índice generado la carpeta aparece con la primera historia; el mapa ya reserva', () => {
  const base = tmp('sin-specs');
  const solo = path.join(base, 'solo');
  git(base, 'init', '-q', '-b', 'main', solo);
  escribir(solo, 'README.md');
  git(solo, 'add', '-A');
  git(solo, 'commit', '-q', '-m', 'inicio');
  escribir(solo, 'specs/planning-artifacts/epic-map-pagos.md', '# x\n\n## Epic 8: Pagos\n\n### Story 8.5: Cobro\n');
  escribir(solo, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: 'specs/planning-artifacts/epic-map-pagos.md', sprint_status: null, stories_dir: 'specs/stories' })}\n`);
  const r = correr(solo, '--no-fetch', '--specs', 'specs/stories');
  assert.strictEqual(r.json.next, '8.6', JSON.stringify(r.json));
});

test('EpicaSinHistoriasEnElMapa_Cuenta — un «## Epic N» de un mapa o de epics-intro.md reserva la épica, aunque no tenga historias', () => {
  const { clon } = repos();
  escribir(clon, 'specs/planning-artifacts/epic-map-pagos.md', '# x\n\n## Epic 8: Pagos\n');
  escribir(clon, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: 'specs/planning-artifacts/epic-map-pagos.md', sprint_status: null, stories_dir: 'specs' })}\n`);
  const conMapa = spawnSync(process.execPath, [GUION, 'next', '--repo', clon, '--epic', '9', '--no-fetch'], { env: ENV, encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(conMapa.stdout).used.map((u) => u.n), [], 'la 9 no la nombra nadie');
  const ocho = correr(clon, '--no-fetch');
  assert.ok(ocho.json.epic_in_use, JSON.stringify(ocho.json));
  const { clon: otro } = repos();
  escribir(otro, 'specs/epics-intro.md', '## Épica 12 — Reportes\n\nTexto.\n');
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', otro, '--epic', '12', '--no-fetch'], { env: ENV, encoding: 'utf8' });
  assert.ok(JSON.parse(r.stdout).epic_in_use, r.stdout);
});

test('ProcesosPorRama_NoCrecen — con muchas ramas remotas, los procesos de git no crecen con la cantidad de ramas', (t) => {
  if (process.platform === 'win32') { t.skip('el git de paso es un guion de sh'); return; }
  const contar = (ramas) => {
    const { semilla, clon } = repos();
    for (let i = 0; i < ramas; i++) {
      git(semilla, 'checkout', '-q', '-b', `wt/sesion-${i}`, 'main');
      escribir(semilla, `specs/nota-${i}.md`, `${i}\n`);
      git(semilla, 'add', '-A');
      git(semilla, 'commit', '-q', '-m', `nota ${i}`);
      git(semilla, 'push', '-q', 'origin', `wt/sesion-${i}`);
    }
    git(clon, 'fetch', '-q', 'origin');
    // un git de paso que anota cada llamada
    const bin = tmp('bin');
    const log = path.join(bin, 'llamadas.txt');
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho x >> "${log}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [GUION, 'next', '--repo', clon, '--epic', '8', '--no-fetch'], { env: { ...ENV, PATH: `${bin}${path.delimiter}${ENV.PATH || process.env.PATH}` }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(JSON.parse(r.stdout).next, '8.3');
    return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
  };
  const pocas = contar(2);
  const muchas = contar(12);
  assert.ok(muchas - pocas <= 2, `con 2 ramas ${pocas} llamadas, con 12 ramas ${muchas}`);
});

test('CarpetaMuyHonda_Cuenta — una historia en una rama remota, diez carpetas adentro, reserva su número', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'wt/honda');
  escribir(semilla, 'specs/a/b/c/d/e/f/g/h/i/j/story-8.9-honda.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'honda');
  git(semilla, 'push', '-q', 'origin', 'wt/honda');
  const r = correr(clon);
  assert.strictEqual(r.json.next, '8.10', JSON.stringify(r.json));
});

test('LoteQueFalla_EsDuda — si git no puede leer las ramas de una vez, sale con duda, nunca con un número seguro', (t) => {
  if (process.platform === 'win32') { t.skip('el git de paso es un guion de sh'); return; }
  const { clon } = repos();
  const bin = tmp('bin-roto');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = cat-file ] && exit 128; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', clon, '--epic', '8', '--no-fetch'], { env: { ...ENV, PATH: `${bin}${path.delimiter}${ENV.PATH || process.env.PATH}` }, encoding: 'utf8' });
  assert.strictEqual(r.status, 3, r.stdout);
  assert.ok(JSON.parse(r.stdout).doubts.some((d) => /no pude leer las ramas/.test(d)), r.stdout);
});

test('ObjetoQueFalta_EsDuda — una rama con un árbol que falta en el repo termina y sale con duda, sin colgarse', () => {
  const { clon } = repos();
  // una rama remota de juguete con una subcarpeta de historias cuyo árbol se borra del repo
  escribir(clon, 'specs/sub/story-8.4-rota.md');
  git(clon, 'add', '-A');
  git(clon, 'commit', '-q', '-m', 'rota');
  const sub = git(clon, 'rev-parse', 'HEAD:specs/sub').trim();
  git(clon, 'update-ref', 'refs/remotes/origin/rota', 'HEAD');
  git(clon, 'reset', '-q', '--hard', 'HEAD~1');
  fs.rmSync(path.join(clon, '.git', 'objects', sub.slice(0, 2), sub.slice(2)));
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', clon, '--epic', '8', '--no-fetch'], { env: ENV, encoding: 'utf8', timeout: 20000 });
  assert.notStrictEqual(r.error && r.error.code, 'ETIMEDOUT', 'se colgó');
  assert.strictEqual(r.status, 3, r.stdout);
  assert.ok(JSON.parse(r.stdout).doubts.some((d) => /falta/.test(d)), r.stdout);
});

test('CarpetaDeHistoriasQueFalta_EsDuda — si falta el árbol de la carpeta de historias de una rama, es duda; si la rama no la tiene, no', () => {
  const { clon } = repos();
  escribir(clon, 'specs/story-8.4-rota.md');
  git(clon, 'add', '-A');
  git(clon, 'commit', '-q', '-m', 'rota');
  const raiz = git(clon, 'rev-parse', 'HEAD:specs').trim();
  git(clon, 'update-ref', 'refs/remotes/origin/rota', 'HEAD');
  git(clon, 'reset', '-q', '--hard', 'HEAD~1');
  fs.rmSync(path.join(clon, '.git', 'objects', raiz.slice(0, 2), raiz.slice(2)));
  const r = spawnSync(process.execPath, [GUION, 'next', '--repo', clon, '--epic', '8', '--no-fetch'], { env: ENV, encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 3, r.stdout);
  assert.ok(JSON.parse(r.stdout).doubts.some((d) => /falta/.test(d)), r.stdout);
  // una rama sin carpeta de historias es normal: sin duda
  const { semilla, clon: otro } = repos();
  git(semilla, 'checkout', '-q', '--orphan', 'wt/sin-specs');
  git(semilla, 'rm', '-rq', '--cached', '.');
  fs.rmSync(path.join(semilla, 'specs'), { recursive: true });
  escribir(semilla, 'README.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'sin specs');
  git(semilla, 'push', '-q', 'origin', 'wt/sin-specs');
  const r2 = correr(otro);
  assert.strictEqual(r2.status, 0, JSON.stringify(r2.json));
});

test('CarpetaEscritaConPuntoOBarra_EsLaMisma — «./specs», «specs/», «./docs/specs» y «.» miran la carpeta de verdad', () => {
  const casos = [['./specs', 'specs'], ['specs/', 'specs'], ['./docs/specs', 'docs/specs'], ['.', '.']];
  for (const [dada, real] of casos) {
    const { semilla, clon } = repos();
    git(semilla, 'checkout', '-q', '-b', 'wt/otra');
    escribir(semilla, real === '.' ? 'story-8.7-raiz.md' : `${real}/story-8.7-cola.md`);
    git(semilla, 'add', '-A');
    git(semilla, 'commit', '-q', '-m', 'cola');
    git(semilla, 'push', '-q', 'origin', 'wt/otra');
    const r = correr(clon, '--specs', dada);
    assert.ok(r.json, `${dada}: ${r.stderr}`);
    assert.strictEqual(r.json.next, '8.8', `${dada}: ${JSON.stringify(r.json)}`);
  }
});

test('CarpetaEnCualquierForma_RelativaAlRepo — absoluta adentro, con «..» que vuelve al repo o con «\\» es la misma; afuera es duda', () => {
  const { semilla, clon } = repos();
  git(semilla, 'checkout', '-q', '-b', 'wt/otra');
  escribir(semilla, 'specs/story-8.7-cola.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'cola');
  git(semilla, 'push', '-q', 'origin', 'wt/otra');
  for (const dada of [path.join(clon, 'specs'), `../${path.basename(clon)}/specs`, 'specs\\', '.\\specs']) {
    const r = correr(clon, '--specs', dada);
    assert.strictEqual(r.status, 0, `${dada}: ${JSON.stringify(r.json)}`);
    assert.strictEqual(r.json.next, '8.8', `${dada}: ${JSON.stringify(r.json)}`);
  }
  for (const dada of ['..', '../afuera/specs', path.join(path.parse(clon).root, 'afuera', 'specs')]) {
    const r = correr(clon, '--specs', dada);
    assert.strictEqual(r.status, 3, `${dada}: ${JSON.stringify(r.json)}`);
    assert.ok(r.json.doubts.some((d) => /fuera del repo/.test(d)), `${dada}: ${JSON.stringify(r.json.doubts)}`);
  }
});

test('CarpetaConPuntoQueElClonNoTiene_SinDudaFalsa — «./specs» y «specs/» valen lo mismo que «specs», que puede faltar todavía', () => {
  const { clon } = repos();
  fs.rmSync(path.join(clon, 'specs'), { recursive: true });
  for (const dada of ['./specs', 'specs/']) {
    const r = correr(clon, '--no-fetch', '--specs', dada);
    assert.strictEqual(r.status, 0, `${dada}: ${JSON.stringify(r.json)}`);
  }
});

test('CarpetaQueEsUnEnlace — un enlace a otra carpeta del repo mira las ramas por su nombre; uno que sale del repo es duda', (t) => {
  const conRama = () => {
    const { semilla, clon } = repos();
    git(semilla, 'checkout', '-q', '-b', 'wt/otra');
    escribir(semilla, 'specs/story-8.7-cola.md');
    git(semilla, 'add', '-A');
    git(semilla, 'commit', '-q', '-m', 'cola');
    git(semilla, 'push', '-q', 'origin', 'wt/otra');
    return clon;
  };
  const enlazar = (clon, destino) => {
    fs.renameSync(path.join(clon, 'specs'), destino);
    try { fs.symlinkSync(destino, path.join(clon, 'specs'), 'dir'); return true; } catch (_) { return false; }
  };
  const adentro = conRama();
  if (!enlazar(adentro, path.join(adentro, 'real-specs'))) { t.skip('esta máquina no deja crear enlaces'); return; }
  const r = correr(adentro, '--specs', 'specs');
  assert.strictEqual(r.status, 0, JSON.stringify(r.json));
  assert.strictEqual(r.json.next, '8.8', JSON.stringify(r.json));
  const afuera = conRama();
  enlazar(afuera, path.join(tmp('compartida'), 'specs'));
  const r2 = correr(afuera, '--specs', 'specs');
  assert.strictEqual(r2.status, 3, JSON.stringify(r2.json));
  assert.strictEqual(r2.json.next, '8.8', 'el número sigue siendo el de las ramas');
  assert.ok(r2.json.doubts.some((d) => /enlace/.test(d) && /fuera del repo/.test(d)), JSON.stringify(r2.json.doubts));
});

test('CarpetaQueEmpiezaConDosPuntos_EsDelRepo — «..notas/specs» es una carpeta del repo, no la de arriba', () => {
  const { semilla, clon } = repos();
  escribir(semilla, '..notas/specs/story-8.7-cola.md');
  git(semilla, 'add', '-A');
  git(semilla, 'commit', '-q', '-m', 'notas');
  git(semilla, 'push', '-q', 'origin', 'main');
  git(clon, 'pull', '-q');
  const r = correr(clon, '--specs', '..notas/specs');
  assert.strictEqual(r.status, 0, JSON.stringify(r.json));
  assert.strictEqual(r.json.next, '8.8', JSON.stringify(r.json));
});

test('CarpetaQueEsUnEnlaceRoto_EsDuda — un enlace cuyo destino no existe es duda, apunte adentro o afuera', (t) => {
  for (const destino of [(clon) => path.join(tmp('afuera'), 'no-existe'), (clon) => path.join(clon, 'no-existe')]) {
    const { clon } = repos();
    fs.rmSync(path.join(clon, 'specs'), { recursive: true });
    try { fs.symlinkSync(destino(clon), path.join(clon, 'specs'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
    const r = correr(clon, '--no-fetch', '--specs', 'specs');
    assert.strictEqual(r.status, 3, JSON.stringify(r.json));
    assert.ok(r.json.doubts.some((d) => /enlace/.test(d)), JSON.stringify(r.json.doubts));
  }
});
