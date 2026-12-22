#!/usr/bin/env node
'use strict';
/**
 * adhoc-tests-and-branch.test.js — las pruebas y la rama del camino corto.
 *
 *   T40 `adhoc test` corre el comando y anota el final de la salida, la hora, el código y la huella; sale con el código
 *       del comando; sin carril no corre nada
 *   T41 sin corrida, o con la corrida en rojo, guardar frena con «faltan las pruebas» y el comando
 *   T42 en verde con la huella de hoy, guardar pasa al sí; editar código después la vence y vuelve a frenar
 *   T43 un carril que sólo tocó guías o datos guarda sin corrida
 *   T44 con `sobreCupo`, en la rama principal del remoto frena con «creá una rama»; sin poder leerla, main y master
 *       frenan con aviso; en otra rama, con las pruebas en verde, commit y push pasan al sí; sin ellas, frena
 *   T45 sin `sobreCupo` (dentro del tope) la rama principal no frena por esta regla; con una corrida abierta, manda ella
 *
 * stable-data: crea repos de git en carpetas temporales con commits propios; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-tests-and-branch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
// Sin arnés instalado (la HOME vacía del agente nocturno) packs.default no se puede leer y, con paquetes instalados en
// el árbol, el freno de paquetes frena todo lo que esta suite lanza. La suite fija el valor del perfil del equipo, en
// este proceso y en todo lo que lanza.
process.env.TYCON_PACKS_DEFAULT = 'all';
// el escenario tiene el paquete que cubre su código de juguete: sin él, el freno de datos lo da por «no medido»
require('./lib/core-signals-pack.js').instalar();
const MARKER = path.join(SCRIPTS, 'marker.js');
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
// el texto del freno nombra cada archivo con su ruta entera: en Windows, con `\`; se compara en la forma con `/`
const { slashText } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'path-forms.js'));

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitear = (dir, msg = 'x') => git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', msg);
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

/** Un repo con su origen y `main` empujada; `origin/HEAD` apunta a la rama por defecto del remoto. */
function repo(raiz, nombre, { rama = 'main' } = {}) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', rama, origen]);
  execFileSync('git', ['init', '-q', '-b', rama, dir]);
  git(dir, 'remote', 'add', 'origin', origen);
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', 'origin', rama);
  git(dir, 'remote', 'set-head', 'origin', rama);
  return dir;
}
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
  return path.join(dir, rel);
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
function conCarril(home, sid, extra = {}) {
  const state = estado(home);
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const a = { reason: 'arreglo del combo de clientes', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', ...extra };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(a));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return state;
}
const leerCarril = (h, sid) => JSON.parse(fs.readFileSync(path.join(estado(h), 'adhoc', `${sid}.json`), 'utf8'));
function marker(h, sid, args, { cwd } = {}) {
  const env = { ...process.env, HOME: h, USERPROFILE: h, CLAUDE_CODE_SESSION_ID: sid };
  delete env.NODE_OPTIONS;
  return spawnSync(process.execPath, [MARKER, ...args], { cwd, encoding: 'utf8', env });
}
const guardar = (dir, sid, home, command = 'git commit -m x') => saveBrake.decidir({ command, cwd: dir, sid, home });
/** Un carril con lista y un archivo de código preparado para el commit. */
function conCodigo(raiz, h, sid, extra = {}) {
  const dir = repo(raiz, 'producto');
  const a = escribir(dir, 'src/a.js');
  git(dir, 'add', '.');
  conCarril(h, sid, { allowedFiles: [a], files: [a], bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD'), traida: true } }, ...extra });
  return { dir, a };
}
const verde = (h, sid, cwd) => marker(h, sid, ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(0)'], { cwd });

test('T40 AdhocTest_CorreYAnota — @story-8.174 @ac-37', () => {
  const raiz = tmp('t40-');
  const h = tmp('home-');
  const { dir } = conCodigo(raiz, h, 's40');
  const r = marker(h, 's40', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ok 1 - el combo"); process.exit(3)'], { cwd: dir });
  assert.equal(r.status, 3, 'sale con el código del comando');
  assert.match(r.stdout, /ok 1 - el combo/);
  const p = leerCarril(h, 's40').pruebas;
  assert.equal(p.codigo, 3);
  assert.match(p.salida, /ok 1 - el combo/);
  assert.ok(Date.parse(p.at) > 0);
  assert.match(p.huella, /^[0-9a-f]{64}$/);
  assert.match(p.comando, /process\.exit\(3\)/);
  // sin carril abierto no corre nada
  const h2 = tmp('home-');
  const marca = path.join(raiz, 'corrio');
  const sin = marker(h2, 'nadie', ['adhoc', 'test', '--', process.execPath, '-e', `require("fs").writeFileSync(${JSON.stringify(marca)}, "x")`], { cwd: dir });
  assert.notEqual(sin.status, 0);
  assert.match(sin.stderr, /no tiene un camino corto abierto/);
  assert.ok(!fs.existsSync(marca), 'no corrió el comando');
});

// 🔴 Falla con: en Windows, `npm` es un .cmd y sin consola no arranca: el carril con código no guardaba nunca (pase de la
// 8.245, clase 17). La CI de Windows de cada pedido es la que la ejercita.
test('T40b AdhocTest_NpmArranca — @story-8.174 @ac-37', () => {
  const raiz = tmp('t40b-');
  const h = tmp('home-');
  const { dir } = conCodigo(raiz, h, 's40b');
  const r = marker(h, 's40b', ['adhoc', 'test', '--', 'npm', '--version'], { cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(leerCarril(h, 's40b').pruebas.codigo, 0);
});

test('T41 Guardar_SinPruebas_Frena — @story-8.174 @ac-38', () => {
  const raiz = tmp('t41-');
  const h = tmp('home-');
  const { dir } = conCodigo(raiz, h, 's41');
  git(dir, 'switch', '-q', '-c', 'arreglo');
  const g = guardar(dir, 's41', h);
  assert.ok(g && g.texto && /faltan las pruebas/.test(g.texto) && /adhoc test --/.test(g.texto), JSON.stringify(g));
  // con la corrida en rojo, también
  marker(h, 's41', ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(1)'], { cwd: dir });
  const g2 = guardar(dir, 's41', h);
  assert.ok(g2 && g2.texto && /faltan las pruebas/.test(g2.texto) && /sali[oó] con 1/.test(g2.texto), JSON.stringify(g2));
});

test('T42 Guardar_ConPruebasDeHoy_Pasa_YVencen — @story-8.174 @ac-39', () => {
  const raiz = tmp('t42-');
  const h = tmp('home-');
  const { dir, a } = conCodigo(raiz, h, 's42');
  git(dir, 'switch', '-q', '-c', 'arreglo');
  assert.equal(verde(h, 's42', dir).status, 0);
  // el commit pasa sin pregunta (la persona aprueba el pull request); el pull request pregunta
  const g = guardar(dir, 's42', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  const pr = guardar(dir, 's42', h, 'gh pr create --fill');
  assert.ok(pr && !pr.texto && typeof pr.pregunta === 'string', JSON.stringify(pr));
  // editar un archivo de código después vence la corrida
  fs.writeFileSync(a, 'y\n');
  const g2 = guardar(dir, 's42', h);
  assert.ok(g2 && g2.texto && /faltan las pruebas/.test(g2.texto) && /cambi[oó] despu[eé]s/.test(g2.texto), JSON.stringify(g2));
});

test('T43 Guardar_SinCodigo_NoPidePruebas — @story-8.174 @ac-40', () => {
  const raiz = tmp('t43-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const guia = escribir(dir, 'docs/guia.md');
  const datos = escribir(dir, 'data/precios.csv', 'a,b\n');
  git(dir, 'add', '.');
  conCarril(h, 's43', { allowedFiles: [guia, datos], files: [guia, datos], bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD'), traida: true } } });
  const g = guardar(dir, 's43', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  const pr = guardar(dir, 's43', h, 'gh pr create --fill');
  assert.ok(pr && !pr.texto && typeof pr.pregunta === 'string', JSON.stringify(pr));
});

test('T44 SobreCupo_RamaPrincipalFrena_OtraPasa — @story-8.174 @ac-41', () => {
  const raiz = tmp('t44-');
  const h = tmp('home-');
  const { dir } = conCodigo(raiz, h, 's44', { sobreCupo: true, cupoPedido: 9, maxFiles: 9, eligio: 'persona' });
  assert.equal(verde(h, 's44', dir).status, 0);
  // en la rama por defecto del remoto: frena con «creá una rama» y el comando, aunque las pruebas estén en verde
  const g = guardar(dir, 's44', h);
  assert.ok(g && g.texto && /creá una rama/.test(g.texto) && /git switch -c/.test(g.texto), JSON.stringify(g));
  const p = guardar(dir, 's44', h, 'git push origin HEAD:main');
  assert.ok(p && p.texto && /creá una rama/.test(p.texto), JSON.stringify(p));
  // la rama por defecto del remoto es la que manda: con `trunk`, `trunk` frena
  const raiz2 = tmp('t44b-');
  const h2 = tmp('home-');
  const otro = repo(raiz2, 'producto', { rama: 'trunk' });
  const b = escribir(otro, 'src/b.js');
  git(otro, 'add', '.');
  conCarril(h2, 's44b', { allowedFiles: [b], files: [b], sobreCupo: true, cupoPedido: 9, maxFiles: 9, bases: { [otro]: { sha: git(otro, 'rev-parse', 'HEAD'), traida: true } } });
  assert.equal(verde(h2, 's44b', otro).status, 0);
  assert.match((guardar(otro, 's44b', h2) || {}).texto || '', /creá una rama.*\(trunk\)/);
  // sin poder leer la del remoto: main y master frenan, con aviso
  git(dir, 'remote', 'set-head', 'origin', '-d');
  const g3 = guardar(dir, 's44', h);
  assert.ok(g3 && g3.texto && /creá una rama/.test(g3.texto), JSON.stringify(g3));
  assert.match(fs.readFileSync(path.join(estado(h), 'gates.log'), 'utf8'), /main y master/);
  // en otra rama, con las pruebas en verde: commit y push a la rama de trabajo pasan sin pregunta; el pull request
  // pregunta
  git(dir, 'switch', '-q', '-c', 'arreglo-grande');
  assert.equal(verde(h, 's44', dir).status, 0);
  for (const command of ['git commit -m x', 'git push origin arreglo-grande']) {
    const d = guardar(dir, 's44', h, command);
    assert.ok(!(d && (d.texto || d.pregunta)), `${command}: ${JSON.stringify(d)}`);
  }
  const pr = guardar(dir, 's44', h, 'gh pr create --fill');
  assert.ok(pr && !pr.texto && typeof pr.pregunta === 'string', JSON.stringify(pr));
  // 🔴 Falla con: un push de todas las ramas desde otra rama, que se llevaba también la principal (pase de la 8.245)
  for (const command of ['git push --all origin', 'git push --mirror origin', 'git push --al origin', 'git push --mir origin', 'git push --bra origin']) {
    assert.match((guardar(dir, 's44', h, command) || {}).texto || '', /creá una rama/, command);
  }
  // 🔴 Falla con: un push sin rama escrita cuyo destino elige la configuración de git (la rama de arriba es main, el
  // remoto es espejo, o push.default=matching): llegaba a main sin que el freno lo viera (pase de la 8.245, clase 5)
  const conConfig = (pares, command) => {
    for (const [k, v] of pares) git(dir, 'config', k, v);
    try { return (guardar(dir, 's44', h, command) || {}).texto || ''; } finally { for (const [k] of pares) git(dir, 'config', '--unset', k); }
  };
  assert.match(conConfig([['push.default', 'upstream'], ['branch.arreglo-grande.remote', 'origin'], ['branch.arreglo-grande.merge', 'refs/heads/main']], 'git push'), /creá una rama/);
  assert.match(conConfig([['remote.origin.mirror', 'true']], 'git push origin'), /creá una rama/);
  assert.match(conConfig([['push.default', 'matching']], 'git push origin'), /creá una rama/);
  assert.match(conConfig([['remote.origin.push', 'refs/heads/*:refs/heads/*']], 'git push origin'), /creá una rama/);
  // la rama de arriba que no es la principal no frena por esta regla
  assert.doesNotMatch(conConfig([['push.default', 'upstream'], ['branch.arreglo-grande.remote', 'origin'], ['branch.arreglo-grande.merge', 'refs/heads/arreglo-grande']], 'git push'), /creá una rama/);
  // sin ellas, frena por las pruebas
  fs.writeFileSync(path.join(dir, 'src/a.js'), 'cambio\n');
  assert.match((guardar(dir, 's44', h) || {}).texto || '', /faltan las pruebas/);
});

test('T45 SinSobreCupo_LaRamaNoFrena — @story-8.174 @ac-43', () => {
  const raiz = tmp('t45-');
  const h = tmp('home-');
  const { dir } = conCodigo(raiz, h, 's45');
  assert.equal(verde(h, 's45', dir).status, 0);
  // dentro del tope, en main: no frena por la rama (el commit pasa sin pregunta)
  const g = guardar(dir, 's45', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  // cerrado con `adhoc clear`: no hay carril, y la rama no frena
  assert.equal(marker(h, 's45', ['adhoc', 'clear'], { cwd: dir }).status, 0);
  assert.ok(!(guardar(dir, 's45', h) || {}).texto);
  // con una corrida de historia abierta manda la corrida: pregunta por la historia, no por la rama
  const h3 = tmp('home-');
  conCodigo(tmp('t45c-'), h3, 's45c', { sobreCupo: true, cupoPedido: 9, maxFiles: 9 });
  const run = path.join(estado(h3), 'runs');
  fs.mkdirSync(run, { recursive: true });
  const markerPath = require(path.join(SCRIPTS, 'lib', 'open-runs.js')).markerPath('s45c', h3);
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  fs.writeFileSync(markerPath, JSON.stringify({ storyId: '9.9', repos: [dir] }));
  const d = guardar(dir, 's45c', h3);
  assert.ok(!d || !d.texto || !/creá una rama/.test(d.texto), JSON.stringify(d));
});

// ── las pruebas por repo (8.316) ────────────────────────────────────────────────────────────────────────────────────

/** R, B y F al lado, declarados entre los tres en la rama principal del remoto. */
function tresRepos(nombre) {
  const raiz = tmp(`${nombre}-`);
  const [R, B, F] = ['R', 'B', 'F'].map((n) => repo(raiz, n));
  const grupo = { R: ['B', 'F'], B: ['R', 'F'], F: ['R', 'B'] };
  for (const [n, d] of [['R', R], ['B', B], ['F', F]]) {
    escribir(d, '.tycon/advisors.yaml', `repo_group: [${grupo[n].join(', ')}]\n`);
    git(d, 'add', '.');
    commitear(d, 'grupo');
    git(d, 'push', '-q', 'origin', 'main');
  }
  return { raiz, R, B, F };
}
/** Un carril con código preparado en B y en F (y una guía en R). */
function conCodigoEnDos(nombre, h, sid) {
  const c = tresRepos(nombre);
  const a = escribir(c.B, 'src/a.js');
  const b = escribir(c.F, 'src/b.js');
  const g = escribir(c.R, 'docs/g.md');
  for (const d of [c.B, c.F, c.R]) git(d, 'add', '.');
  const bases = Object.fromEntries([c.R, c.B, c.F].map((d) => [d, { sha: git(d, 'rev-parse', 'HEAD'), traida: true }]));
  conCarril(h, sid, { allowedFiles: [a, b, g], files: [a, b, g], bases, cwd: c.R });
  return c;
}
const verdeEn = (h, sid, cwd, nombre) => marker(h, sid, ['adhoc', 'test', '--repo', nombre, '--', process.execPath, '-e', 'process.exit(0)'], { cwd });

test('T18 Pruebas_PorRepo_CorrenEnSuCarpeta — @story-8.316 @ac-13', () => {
  const h = tmp('home-');
  const c = conCodigoEnDos('t18-316', h, 's18');
  // corre con la raíz de B como carpeta y anota en pruebasPorRepo, con la huella de B
  const r = marker(h, 's18', ['adhoc', 'test', '--repo', 'B', '--', process.execPath, '-e', 'console.log(process.cwd())'], { cwd: c.R });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.realpathSync(r.stdout.trim()), c.B);
  const a = leerCarril(h, 's18');
  const p = a.pruebasPorRepo[c.B];
  assert.ok(p && p.codigo === 0 && /^[0-9a-f]{64}$/.test(p.huella), JSON.stringify(a.pruebasPorRepo));
  assert.equal(p.huella, require(path.join(SCRIPTS, 'lib', 'adhoc-base.js')).huellaDelCarril(a, undefined, { repo: c.B }));
  // en un carril de varios repos, la corrida de un repo no se anota como la general
  assert.equal(a.pruebas, undefined);
  // un nombre fuera del grupo (o raro) sale 2 y no corre nada
  repo(c.raiz, 'Z');
  const marca = path.join(c.raiz, 'corrio');
  for (const nombre of ['Z', '..', '-x']) {
    const mal = marker(h, 's18', ['adhoc', 'test', '--repo', nombre, '--', process.execPath, '-e', `require("fs").writeFileSync(${JSON.stringify(marca)}, "x")`], { cwd: c.R });
    assert.equal(mal.status, 2, nombre);
    assert.match(mal.stderr, /no corrí nada/);
    assert.ok(!fs.existsSync(marca), nombre);
  }
});

test('T19 Guardar_DosRepos_PruebasPorRepo — @story-8.316 @ac-14', () => {
  const h = tmp('home-');
  const c = conCodigoEnDos('t19-316', h, 's19');
  for (const d of [c.B, c.F]) git(d, 'switch', '-q', '-c', 'arreglo');
  // sin ninguna: frena y nombra un repo
  let g = guardar(c.B, 's19', h);
  assert.ok(g && /faltan las pruebas de (B|F)/.test(g.texto) && /adhoc test --repo (B|F) --/.test(g.texto), JSON.stringify(g));
  // sólo la corrida general: no cuenta en un carril de varios repos
  assert.equal(marker(h, 's19', ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(0)'], { cwd: c.R }).status, 0);
  g = guardar(c.B, 's19', h);
  assert.ok(g && /faltan las pruebas de/.test(g.texto), JSON.stringify(g));
  // verde sólo en B: frena y nombra F
  assert.equal(verdeEn(h, 's19', c.R, 'B').status, 0);
  g = guardar(c.B, 's19', h);
  assert.ok(g && /faltan las pruebas de F/.test(g.texto) && /src\/b\.js/.test(slashText(g.texto)), JSON.stringify(g));
  // verde en los dos: pasa
  assert.equal(verdeEn(h, 's19', c.R, 'F').status, 0);
  g = guardar(c.B, 's19', h);
  assert.ok(!(g && g.texto), JSON.stringify(g));
  // un carril de un solo repo: como hoy, y `--repo R` también escribe `pruebas`
  const h2 = tmp('home-');
  const d = tresRepos('t19b-316');
  const a = escribir(d.R, 'src/a.js');
  git(d.R, 'add', '.');
  conCarril(h2, 's19b', { allowedFiles: [a], files: [a], bases: { [d.R]: { sha: git(d.R, 'rev-parse', 'HEAD'), traida: true } }, cwd: d.R });
  git(d.R, 'switch', '-q', '-c', 'arreglo');
  assert.ok(/faltan las pruebas\./.test((guardar(d.R, 's19b', h2) || {}).texto || ''));
  assert.equal(verdeEn(h2, 's19b', d.R, 'R').status, 0);
  assert.equal(leerCarril(h2, 's19b').pruebas.codigo, 0);
  const g2 = guardar(d.R, 's19b', h2);
  assert.ok(!(g2 && g2.texto), JSON.stringify(g2));
});

// Defecto 14 (21/11, Producto A 2.10): el arreglo tocaba la copia `B--wt-x` de un hermano. El freno pedía
// `adhoc test --repo B`, pero `--repo B` buscaba en la lista la carpeta sin sufijo y decía que no tenía archivos; sin
// `--repo` la corrida no contaba. Ahora `--repo B` es la copia de B que está en la lista, y el freno la cuenta.
test('T1 Pruebas_CopiaWtDeUnHermano_ElNombreDelRepoLaEncuentra — la corrida con --repo B en la copia B--wt-x cuenta', () => {
  const h = tmp('home-');
  const c = tresRepos('t1-d14');
  const BW = path.join(c.raiz, 'B--wt-x');
  git(c.B, 'worktree', 'add', '-q', '-b', 'story/x', BW);
  const a = escribir(BW, 'src/a.js');
  const g = escribir(c.R, 'docs/g.md');
  for (const d of [BW, c.R]) git(d, 'add', '.');
  const bases = Object.fromEntries([c.R, fs.realpathSync(BW)].map((d) => [d, { sha: git(d, 'rev-parse', 'HEAD'), traida: true }]));
  conCarril(h, 'd14', { allowedFiles: [fs.realpathSync(a), g], files: [fs.realpathSync(a), g], bases, cwd: c.R });
  let r = guardar(BW, 'd14', h);
  assert.ok(r && /faltan las pruebas de B/.test(r.texto) && /adhoc test --repo B --/.test(r.texto), JSON.stringify(r));
  const t = marker(h, 'd14', ['adhoc', 'test', '--repo', 'B', '--', process.execPath, '-e', 'console.log(process.cwd())'], { cwd: c.R });
  assert.equal(t.status, 0, t.stderr);
  assert.equal(fs.realpathSync(t.stdout.trim()), fs.realpathSync(BW), 'corre en la copia del arreglo, no en la carpeta sin sufijo');
  r = guardar(BW, 'd14', h);
  assert.ok(!(r && r.texto), JSON.stringify(r));
});

test('P4 Guardar_CodigoEnUnoDeDos_PideLaDeEseRepo — @story-8.316 @ac-14', () => {
  // un carril de dos repos con código sólo en B (R tiene una guía): cuenta la corrida de B con --repo, no la general
  const h = tmp('home-');
  const c = tresRepos('p4-316');
  const a = escribir(c.B, 'src/a.js');
  const g = escribir(c.R, 'docs/g.md');
  for (const d of [c.B, c.R]) git(d, 'add', '.');
  const bases = Object.fromEntries([c.R, c.B].map((d) => [d, { sha: git(d, 'rev-parse', 'HEAD'), traida: true }]));
  conCarril(h, 'p4', { allowedFiles: [a, g], files: [a, g], bases, cwd: c.R });
  git(c.B, 'switch', '-q', '-c', 'arreglo');
  // la general corre en la carpeta de la sesión (R, sin código): avisa que no cuenta, y guardar sigue frenando
  const general = marker(h, 'p4', ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(0)'], { cwd: c.R });
  assert.match(general.stderr, /varios repos.*--repo/);
  let r = guardar(c.B, 'p4', h);
  assert.ok(r && /faltan las pruebas de B/.test(r.texto) && /adhoc test --repo B --/.test(r.texto), JSON.stringify(r));
  // la de B con --repo: pasa
  assert.equal(verdeEn(h, 'p4', c.R, 'B').status, 0);
  r = guardar(c.B, 'p4', h);
  assert.ok(!(r && r.texto), JSON.stringify(r));
  // declararlo de nuevo (ampliar la lista, con el click de la persona) conserva la corrida de cada repo
  const antes = leerCarril(h, 'p4').pruebasPorRepo;
  assert.ok(antes && antes[c.B] && antes[c.B].codigo === 0, JSON.stringify(antes));
  const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
  const env = { ...process.env, HOME: h, USERPROFILE: h, CLAUDE_CODE_SESSION_ID: 'p4' };
  delete env.NODE_OPTIONS;
  const amp = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['docs/g.md', 'docs/h.md', 'B/src/a.js'] })],
    { cwd: c.R, encoding: 'utf8', env: conVentana(env, { via: 'click' }) });
  assert.equal(amp.status, 0, amp.stderr);
  assert.deepStrictEqual(leerCarril(h, 'p4').pruebasPorRepo, antes);
});

// T-846 (11/12): un camino corto con código en dos copias del repo de la sesión (`R--wt-a` y `R--wt-b`). `--repo R`
// corría siempre en la primera copia de la lista, y la ruta o el nombre de la carpeta se negaban: la corrida de la otra
// copia no se podía anotar. Ahora el nombre del repo frena y pide la ruta, y la ruta o la carpeta eligen la copia.
test('T-846 Pruebas_DosCopiasDelRepoPropio_LaRutaEligeLaCopia — el nombre no adivina, la ruta y la carpeta sí', () => {
  const h = tmp('home-');
  const c = tresRepos('t846');
  const WA = path.join(c.raiz, 'R--wt-a');
  const WB = path.join(c.raiz, 'R--wt-b');
  git(c.R, 'worktree', 'add', '-q', '-b', 'arreglo-a', WA);
  git(c.R, 'worktree', 'add', '-q', '-b', 'arreglo-b', WB);
  const a = fs.realpathSync(escribir(WA, 'src/a.js'));
  const b = fs.realpathSync(escribir(WB, 'src/b.js'));
  for (const d of [WA, WB]) git(d, 'add', '.');
  const bases = Object.fromEntries([WA, WB].map((d) => [fs.realpathSync(d), { sha: git(d, 'rev-parse', 'HEAD'), traida: true }]));
  conCarril(h, 't846', { allowedFiles: [a, b], files: [a, b], bases, cwd: c.R });
  // el nombre del repo: frena, nombra las dos copias y pide la ruta, sin correr nada
  const marca = path.join(c.raiz, 'corrio');
  const mal = marker(h, 't846', ['adhoc', 'test', '--repo', 'R', '--', process.execPath, '-e', `require("fs").writeFileSync(${JSON.stringify(marca)}, "x")`], { cwd: c.R });
  assert.equal(mal.status, 2, mal.stderr);
  assert.match(mal.stderr, /más de una copia.*pasá la ruta/);
  assert.ok(!fs.existsSync(marca));
  // guardar pide la corrida de la primera copia que falta (a) con su ruta, no con el nombre del repo
  const g = guardar(WB, 't846', h);
  assert.ok(g && g.texto.includes(`--repo ${fs.realpathSync(WA)} --`), JSON.stringify(g));
  // la ruta de b corre en b y se anota para b
  const porRuta = marker(h, 't846', ['adhoc', 'test', '--repo', WB, '--', process.execPath, '-e', 'console.log(process.cwd())'], { cwd: c.R });
  assert.equal(porRuta.status, 0, porRuta.stderr);
  assert.equal(fs.realpathSync(porRuta.stdout.trim()), fs.realpathSync(WB));
  // el nombre de la carpeta de a corre en a
  const porCarpeta = marker(h, 't846', ['adhoc', 'test', '--repo', 'R--wt-a', '--', process.execPath, '-e', 'console.log(process.cwd())'], { cwd: c.R });
  assert.equal(porCarpeta.status, 0, porCarpeta.stderr);
  assert.equal(fs.realpathSync(porCarpeta.stdout.trim()), fs.realpathSync(WA));
  const corridas = leerCarril(h, 't846').pruebasPorRepo || {};
  assert.ok(corridas[fs.realpathSync(WA)] && corridas[fs.realpathSync(WB)], JSON.stringify(Object.keys(corridas)));
  // una ruta que no es una copia de la lista: frena
  const fuera = marker(h, 't846', ['adhoc', 'test', '--repo', c.B, '--', process.execPath, '-e', 'process.exit(0)'], { cwd: c.R });
  assert.equal(fuera.status, 2);
  assert.match(fuera.stderr, /no es la carpeta de un repo con archivos en la lista/);
  // el checkout principal y una copia suya en la lista: el nombre del repo (que es también su carpeta) frena igual
  const h2 = tmp('home-');
  const p = fs.realpathSync(escribir(c.R, 'src/p.js'));
  git(c.R, 'add', '.');
  conCarril(h2, 't846b', { allowedFiles: [p, a], files: [p, a], bases: { [c.R]: { sha: git(c.R, 'rev-parse', 'HEAD'), traida: true }, [fs.realpathSync(WA)]: bases[fs.realpathSync(WA)] }, cwd: c.R });
  const conPrincipal = marker(h2, 't846b', ['adhoc', 'test', '--repo', 'R', '--', process.execPath, '-e', 'process.exit(0)'], { cwd: c.R });
  assert.equal(conPrincipal.status, 2, conPrincipal.stderr);
  assert.match(conPrincipal.stderr, /más de una copia.*pasá la ruta/);
});
