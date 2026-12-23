'use strict';
/**
 * save-brake-push-cd-repo.test.js — el freno del riesgo alto sin camino corto juzga el repo donde corre el empuje y sólo
 * lo que ese empuje manda (T-1466).
 *
 * El caso: un dev de Windows, con la sesión abierta en un repo A, corrió
 * `cd <repo B> && git fetch && git add && git commit && git push origin dev`. El freno nombró a A y contó un archivo de
 * A empujado meses antes. Tres fallas juntas:
 *   · en Windows el asistente escribe las rutas con la forma de Git Bash (`/c/a/b`), que Node lee como `C:\c\a\b`: el
 *     `cd` no encontraba la carpeta y el empuje se medía en la de la sesión; con `git -C /c/…` no se medía nada;
 *   · lo que un `add` o un `commit` guardan en un repo se sumaba al empuje de otro repo del mismo comando;
 *   · el empuje medía todo lo que la rama le lleva a main, no los commits que el remoto no tiene.
 *
 * Laboratorio por caso: una casa de prueba vacía, el repo de la sesión con su remoto y, adentro, otro repo con el suyo.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
process.env.TYCON_PACKS_DEFAULT = 'all';
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const BRAKE = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const SESSION = 'ses-otro-repo';
const RISKY = 'scripts/production/consulta.js';
const OLD_RISKY = 'scripts/production/vieja.js';
const INNER = 'RepoAzureDevOps/BaseDeDatos';
const GIT_ENV = { GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-16T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-16T10:00:00Z' };

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...GIT_ENV, GIT_CONFIG_NOSYSTEM: '1' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function write(repo, rel, text) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
}
/** Un repo con su remoto: `main` empujada y una rama `dev` de larga vida que ya empujó una ruta de riesgo alto. */
// the brake for what leaves without a lane belongs to the harness repos (T-2136): the lab repos are harness repos by
// their remote, a made-up identity set in the identities variable, and they push to the local bare repo. With
// `inHarness: false`, a product
const HARNESS = 'https://github.com/equipo-de-prueba/arnes-de-prueba';
process.env.TYCON_HARNESS_IDENTITIES = HARNESS;
function newRepo(dir, remote, ignored, inHarness = true) {
  fs.mkdirSync(dir, { recursive: true });
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', remote], { windowsHide: true });
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, 'leeme.md', 'el repo\n');
  if (ignored) write(dir, '.gitignore', `${ignored}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'el primer commit');
  git(dir, 'remote', 'add', 'origin', remote);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', 'dev');
  write(dir, OLD_RISKY, 'module.exports = "empujada hace meses";\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'lo que dev ya empujó');
  git(dir, 'push', '-q', '-u', 'origin', 'dev');
  if (inHarness) {
    git(dir, 'remote', 'set-url', 'origin', HARNESS);
    git(dir, 'remote', 'set-url', '--push', 'origin', remote);
  }
}
function lab(t, { inHarness = true } = {}) {
  const house = casaDePrueba('otro-repo');
  t.after(house.limpiar);
  const home = fs.realpathSync(house.home);
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const repos = fs.realpathSync(house.repos);
  const outer = path.join(repos, 'Portal');
  newRepo(outer, path.join(repos, 'Portal.git'), 'RepoAzureDevOps/', inHarness);
  const inner = path.join(outer, ...INNER.split('/'));
  newRepo(inner, path.join(repos, 'BaseDeDatos.git'), undefined, inHarness);
  return { home, outer, inner };
}
const decide = (L, command) => BRAKE().decidir({ command, cwd: L.outer, sid: SESSION, home: L.home });
const passes = (d, what) => assert.ok(!d || !d.texto, `${what}: no tenía que frenar (${JSON.stringify(d)})`);
const blocks = (d, what, repoName, file) => {
  assert.ok(d && d.texto, `${what}: tenía que frenar (${JSON.stringify(d)})`);
  assert.match(d.texto, /riesgo alto/i, what);
  assert.ok(d.texto.includes(`(${repoName}, rama dev)`), `${what}: nombra el repo ${repoName}: ${d.texto}`);
  assert.ok(d.texto.includes(file), `${what}: nombra ${file}: ${d.texto}`);
};
/** La ruta con la forma de Git Bash: `C:\a\b` como `/c/a/b`. */
const gitBashPath = (p) => p.replace(/^([A-Za-z]):/, (_, unit) => `/${unit.toLowerCase()}`).replace(/\\/g, '/');

// T1 ComandoDelDev_JuzgaElRepoDelCd_YSoloLoQueSale @T-1466
// 🔴 Falla con: el freno que mide todo lo que la rama le lleva a main: frena el empuje de un commit con un `.md` por un
// archivo que `dev` empujó meses antes y que no sale en este empuje.
test('T1 ComandoDelDev_JuzgaElRepoDelCd_YSoloLoQueSale @T-1466', (t) => {
  const L = lab(t);
  write(L.inner, 'tablas/notas.md', 'una nota\n');
  const exact = `cd ${INNER} && git fetch && git add -A && git commit -m "notas" && git push origin dev`;
  const d = decide(L, exact);
  passes(d, exact);
  // lo que queda es la pregunta de siempre, y nombra el repo del `cd`, no el de la sesión
  assert.ok(d && d.pregunta && d.pregunta.includes('BaseDeDatos') && !d.pregunta.includes('Portal'), JSON.stringify(d));
  for (const cmd of [`pushd ${INNER} && git add -A && git commit -m x && git push origin dev`,
    `git -C ${INNER} add -A && git -C ${INNER} commit -m x && git -C ${INNER} push origin dev`,
    `cd "${L.inner}" && git add -A && git commit -m x && git push origin dev`]) passes(decide(L, cmd), cmd);
  // el empuje suelto de una rama que ya empujó lo suyo tampoco frena: el remoto ya lo tiene
  passes(decide(L, 'git push origin dev'), 'el repo de la sesión, sin nada nuevo');
});

// T2 LoGuardadoEnOtroRepo_NoCuentaEnElDeLaSesion @T-1466
// 🔴 Falla con: el freno que suma lo que guarda cualquier `add` del comando al empuje de otro repo: un `git add -A` en B
// hace contar los archivos sin seguir de A, que nadie agrega.
test('T2 LoGuardadoEnOtroRepo_NoCuentaEnElDeLaSesion @T-1466', (t) => {
  const L = lab(t);
  write(L.inner, 'tablas/notas.md', 'una nota\n');
  write(L.outer, RISKY, 'module.exports = "sin seguir, nadie la agrega";\n');
  for (const cmd of [`git -C ${INNER} add -A && git -C ${INNER} commit -m x && git push origin dev`,
    `cd ${INNER} && git add -A && git commit -m x && cd ../.. && git push origin dev`]) passes(decide(L, cmd), cmd);
  // un `add` en una carpeta que no se puede ubicar cuenta en todos los repos: nunca se descarta lo que no se sabe
  blocks(decide(L, 'git -C no-existe add -A; git push origin dev'), 'un add en una carpeta que no existe', 'Portal', 'consulta.js');
  // el `add` del mismo repo sí cuenta
  blocks(decide(L, 'git add -A && git commit -m x && git push origin dev'), 'el add del repo de la sesión', 'Portal', 'consulta.js');
});

// T3 LoSensibleQueSale_FrenaEnElRepoDelCd @T-1466
// 🔴 Falla con: un arreglo que deja de medir el repo del `cd`, o que mide sólo lo ya commiteado: la ruta de riesgo alto
// que el comando agrega y empuja en B sale sin carril.
test('T3 LoSensibleQueSale_FrenaEnElRepoDelCd @T-1466', (t) => {
  const L = lab(t);
  write(L.inner, RISKY, 'module.exports = "nueva";\n');
  for (const cmd of [`cd ${INNER} && git fetch && git add -A && git commit -m x && git push origin dev`,
    `pushd ${INNER} && git add -A && git commit -m x && git push origin dev`,
    `git -C ${INNER} add -A && git -C ${INNER} commit -m x && git -C ${INNER} push origin dev`]) blocks(decide(L, cmd), cmd, 'BaseDeDatos', 'consulta.js');
  // ya commiteada y sin empujar: está en lo que sale
  git(L.inner, 'add', '-A');
  git(L.inner, 'commit', '-q', '-m', 'la consulta');
  for (const cmd of [`cd ${INNER} && git push origin dev`, `git -C ${INNER} push`, `cd ${INNER} && git push origin HEAD`]) blocks(decide(L, cmd), cmd, 'BaseDeDatos', 'consulta.js');
  // una rama nueva, que el remoto no conoce, manda sólo sus commits nuevos
  git(L.inner, 'switch', '-q', '-c', 'otra');
  const fresh = decide(L, `cd ${INNER} && git push -u origin otra`);
  assert.ok(fresh && fresh.texto && fresh.texto.includes('consulta.js') && !fresh.texto.includes('vieja.js'), JSON.stringify(fresh));
  // el pedido sigue midiendo todo lo que la rama le lleva a main
  git(L.inner, 'push', '-q', '-u', 'origin', 'otra');
  passes(decide(L, `cd ${INNER} && git push origin otra`), 'la rama ya empujada');
  const request = decide(L, `cd ${INNER} && gh pr create --fill`);
  assert.ok(request && request.texto && /riesgo alto/i.test(request.texto), JSON.stringify(request));
  // in a product, the same push leaves as before 14/12: with the usual permission window, no brake (T-2136)
  const P = lab(t, { inHarness: false });
  write(P.inner, RISKY, 'module.exports = "nueva";\n');
  const product = decide(P, `cd ${INNER} && git add -A && git commit -m x && git push origin dev`);
  assert.ok(product && product.pregunta && !product.texto, JSON.stringify(product));
});

// T7 AOtraRamaOAUnaDireccion_CuentaTodoLoQueLleva @T-1466
// 🔴 Falla con: medir el empuje contra todas las ramas del remoto: lo de riesgo alto que `dev` ya empujó llega a `main`
// con `git push origin dev:main`, o sale a otra dirección, sin que cuente.
test('T7 AOtraRamaOAUnaDireccion_CuentaTodoLoQueLleva @T-1466', (t) => {
  const L = lab(t);
  const risky = (d, what) => assert.ok(d && d.texto && /riesgo alto/i.test(d.texto) && d.texto.includes('BaseDeDatos') && d.texto.includes('vieja.js'), `${what}: ${JSON.stringify(d)}`);
  passes(decide(L, `cd ${INNER} && git push origin dev`), 'dev ya empujada a dev');
  risky(decide(L, `cd ${INNER} && git push origin dev:main`), 'dev empujada a main');
  risky(decide(L, `cd ${INNER} && git push ${git(L.inner, 'remote', 'get-url', '--push', 'origin')} dev`), 'a una dirección');
  // la rama principal que trae lo de otra rama del remoto y se empuja: main lo recibe, aunque el remoto ya lo tenga
  git(L.inner, 'switch', '-q', 'main');
  git(L.inner, 'merge', '-q', '--ff-only', 'origin/dev');
  risky(decide(L, `cd ${INNER} && git push origin main`), 'main con lo de dev');
});

// T4 LoPropioDeUnaMezcla_Cuenta @T-1466
// 🔴 Falla con: medir los commits que salen sin mirar las mezclas: una ruta de riesgo alto cambiada al resolver una mezcla
// no está en ningún commit común y saldría sin carril.
test('T4 LoPropioDeUnaMezcla_Cuenta @T-1466', (t) => {
  const L = lab(t);
  // main avanza en el remoto con otro archivo; dev la trae y, al cerrar la mezcla, cambia la ruta de riesgo alto
  git(L.inner, 'switch', '-q', 'main');
  write(L.inner, 'de-main.md', 'lo de main\n');
  git(L.inner, 'add', '-A');
  git(L.inner, 'commit', '-q', '-m', 'main avanza');
  git(L.inner, 'push', '-q', 'origin', 'main');
  git(L.inner, 'switch', '-q', 'dev');
  git(L.inner, 'merge', '-q', '--no-ff', '--no-commit', 'origin/main');
  const cleanTree = git(L.inner, 'write-tree');
  write(L.inner, OLD_RISKY, 'module.exports = "cambiada en la mezcla";\n');
  git(L.inner, 'add', '-A');
  git(L.inner, 'commit', '-q', '-m', 'mezcla con main');
  blocks(decide(L, `cd ${INNER} && git push origin dev`), 'la mezcla que cambia la ruta', 'BaseDeDatos', 'vieja.js');
  // la misma mezcla sin cambio propio: sólo trae lo que el remoto ya tiene
  const parents = git(L.inner, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').slice(1);
  const cleanMerge = git(L.inner, 'commit-tree', cleanTree, '-p', parents[0], '-p', parents[1], '-m', 'mezcla limpia');
  git(L.inner, 'reset', '-q', '--hard', cleanMerge);
  passes(decide(L, `cd ${INNER} && git push origin dev`), 'la mezcla que sólo trae main');
});

// T5 RutaDeGitBash_SeLeeComoLaNativa @T-1466
// 🔴 Falla con: el lector que le pasa a Node la ruta de Git Bash tal cual: `/c/Users/dev/Portal` se lee `C:\c\Users\dev\Portal`,
// una carpeta que no existe.
test('T5 RutaDeGitBash_SeLeeComoLaNativa @T-1466', () => {
  const { rutaEscrita } = BRAKE();
  assert.strictEqual(typeof rutaEscrita, 'function');
  assert.strictEqual(rutaEscrita('/c/Users/dev/Portal', 'win32'), 'C:\\Users\\dev\\Portal');
  assert.strictEqual(rutaEscrita('/cygdrive/d/repos/x', 'win32'), 'D:\\repos\\x');
  assert.strictEqual(rutaEscrita('C:\\Users\\dev\\Portal', 'win32'), 'C:\\Users\\dev\\Portal');
  assert.strictEqual(rutaEscrita('c:/Users/dev/Portal', 'win32'), 'C:\\Users\\dev\\Portal');
  assert.strictEqual(rutaEscrita('RepoAzureDevOps/BaseDeDatos', 'win32'), 'RepoAzureDevOps\\BaseDeDatos');
  // fuera de Windows `/c/a` es una carpeta, no una unidad; y lo que sale de una variable sigue sin saberse
  assert.strictEqual(rutaEscrita('/c/Users/dev/Portal', 'linux'), '/c/Users/dev/Portal');
  assert.strictEqual(rutaEscrita('$REPO/x', 'win32'), null);
});

// T6 @windows-push-repo EnWindows_CdYGitC_ConUnidadYBarras @T-1466 (la corre el Windows de cada pedido: scripts/ci/windows-pr.js)
// 🔴 Falla con: el freno de antes en un Windows de verdad: con `cd /c/…` nombra el repo de la sesión, y con `git -C /c/…`
// no mide nada y la ruta de riesgo alto sale.
test('T6 @windows-push-repo EnWindows_CdYGitC_ConUnidadYBarras @T-1466', { skip: process.platform !== 'win32' && 'las rutas con unidad sólo existen en Windows' }, (t) => {
  const L = lab(t);
  write(L.inner, RISKY, 'module.exports = "nueva";\n');
  git(L.inner, 'add', '-A');
  git(L.inner, 'commit', '-q', '-m', 'la consulta');
  const bash = gitBashPath(L.inner);
  const forward = L.inner.replace(/\\/g, '/');
  assert.match(bash, /^\/[a-z]\//);
  for (const cmd of [`cd ${bash} && git push origin dev`, `git -C ${bash} push origin dev`, `cd "${L.inner}" && git push origin dev`,
    `cd '${L.inner}' && git push origin dev`, `cd ${forward} && git push origin dev`, `git -C "${L.inner}" push origin dev`,
    `pushd ${bash} && git push origin dev`]) blocks(decide(L, cmd), cmd, 'BaseDeDatos', 'consulta.js');
  // y sin nada sensible que salga, el empuje de B no se juzga por lo de la sesión
  git(L.inner, 'push', '-q', 'origin', 'dev');
  write(L.outer, RISKY, 'module.exports = "sin seguir en la sesión";\n');
  write(L.inner, 'tablas/notas.md', 'una nota\n');
  for (const cmd of [`cd ${bash} && git add -A && git commit -m x && git push origin dev`,
    `cd "${L.inner}" && git add -A && git commit -m x && git push origin dev`]) passes(decide(L, cmd), cmd);
});
