'use strict';
/**
 * save-brake-other-repo.test.js — un commit con archivos fuera de la lista del camino corto no pasa, los haya escrito el
 * editor o un guion (T-1234, decisión del dueño del 15/12: se frena al guardar, no al escribir). El portón de edición no
 * ve lo que escribe un intérprete; el freno de guardar lo compara con la lista en el repo del carril y también en un repo
 * que el carril no mide.
 * stable-data: la firma del carril es la del momento, para que el freno la lea vigente; ninguna prueba compara la hora.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));

const ENV_GIT = { ...process.env, GIT_AUTHOR_DATE: '2026-12-15T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-15T12:00:00Z' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV_GIT, windowsHide: true }).trim();
const commitear = (dir, msg = 'x') => git(dir, '-c', 'user.email=a@example.com', '-c', 'user.name=a', 'commit', '-qm', msg);

function casa(t) {
  const c = casaDePrueba('save-brake-other-repo');
  t.after(c.limpiar);
  return { raiz: fs.realpathSync(c.repos), home: c.home };
}
function repo(raiz, nombre) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'viejo.test.js'), 'x\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  return dir;
}
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
  return path.join(dir, rel);
}
/** Escribe como un guion: un intérprete aparte, no la herramienta de edición. */
const porGuion = (dir, rel, txt) => spawnSync(process.execPath, ['-e', 'const fs = require("fs"); fs.mkdirSync(require("path").dirname(process.argv[1]), { recursive: true }); fs.writeFileSync(process.argv[1], process.argv[2])', path.join(dir, rel), txt],
  { windowsHide: true });
function conCarril(home, sid, dir, archivo) {
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'arreglo del combo de clientes', maxFiles: 5,
    files: [archivo], allowedFiles: [archivo], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio',
    bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD') } } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
}
const guardar = (dir, sid, home, command = 'git commit -m x') => saveBrake.decidir({ command, cwd: dir, sid, home });
const frena = (g, archivo) => Boolean(g && g.texto && g.texto.includes(archivo) && /lista/.test(g.texto));

test('@ficha-T-1234 Guardar_EscritoPorGuionEnElRepoDelCarril_Frena', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const a = escribir(dir, 'src/a.js');
  conCarril(home, 's1', dir, a);
  porGuion(dir, 'tests/viejo.test.js', 'cambiado por un guion\n');
  git(dir, 'add', '-A');
  const g = guardar(dir, 's1', home);
  assert.ok(frena(g, path.join(dir, 'tests/viejo.test.js')), JSON.stringify(g));
});

test('@ficha-T-1234 Guardar_CommitEnOtroRepoConLoDeUnGuion_Frena', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'vecino');
  const a = escribir(dir, 'src/a.js');
  conCarril(home, 's2', dir, a);
  // lo cambiado con seguimiento y lo nuevo preparado del otro repo, escrito por un guion
  porGuion(otro, 'tests/viejo.test.js', 'cambiado por un guion\n');
  porGuion(otro, 'src/nuevo.js', 'nuevo\n');
  git(otro, 'add', 'src/nuevo.js');
  const g = guardar(otro, 's2', home);
  assert.ok(frena(g, path.join(otro, 'src/nuevo.js')), JSON.stringify(g));
  assert.ok(g.texto.includes(path.join(otro, 'tests/viejo.test.js')), 'lo cambiado sin preparar también: un commit -a lo sube');
});

test('@ficha-T-1234 Guardar_CommitEnOtroRepoSinCambios_NoFrenaPorLaLista', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'vecino');
  conCarril(home, 's3', dir, escribir(dir, 'src/a.js'));
  const g = guardar(otro, 's3', home);
  assert.ok(!g || !g.texto || !/no están en la lista/.test(g.texto), JSON.stringify(g));
});

test('@ficha-T-1234 Guardar_OtroRepoSoloEvidencia_NoFrena', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'vecino');
  conCarril(home, 's4', dir, escribir(dir, 'src/a.js'));
  porGuion(otro, '.advisors/e.json', '{}');
  git(otro, 'add', '-f', '.advisors/e.json');
  const g = guardar(otro, 's4', home);
  assert.ok(!g || !g.texto || !/no están en la lista/.test(g.texto), JSON.stringify(g));
});
