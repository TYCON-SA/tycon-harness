'use strict';
/**
 * save-brake-replaced-objects.test.js — el freno de guardar mide lo que sale con los objetos de verdad de git (T-1775).
 *
 * Con un reemplazo (`git replace`) o un injerto (`.git/info/grafts`), git lee otro commit en lugar del de verdad: otro
 * árbol u otros padres. El empuje manda los objetos de verdad, pero la lista de archivos que salen se armaba leyendo los
 * reemplazados. Un reemplazo de la punta con el árbol de antes escondía una ruta de riesgo alto, y el empuje salía sin
 * carril. Ahora todo git del freno corre con `objetosDeVerdad` de scripts/lib/clean-git-env.js.
 *
 * Laboratorio por caso: una HOME vacía con la carpeta del estado, un repo con su `origin` (un repo desnudo local) y una
 * rama de trabajo empujada. La ruta de riesgo alto es de producción (`scripts/production/…`), de riesgo alto en cualquier
 * repo, como en save-brake-high-risk-outside.test.js.
 *
 * stable-data: las horas de los commits son fijas; ninguna se compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
process.env.TYCON_PACKS_DEFAULT = 'all';
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const { casaDePrueba } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const { objetosDeVerdad } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
const BRAKE_JS = path.join(SCRIPTS, 'lib', 'save-brake.js');
const BRAKE = () => require(BRAKE_JS);
const SID = 'ses-reemplazos';
const RAMA = 'wt/la-rama';
const RIESGO = path.join('scripts', 'production', 'consulta.js').split(path.sep).join('/');
const FRENA = /riesgo alto/i;
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-21T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-21T10:00:00Z', GIT_CONFIG_NOSYSTEM: '1' };

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'advice.graftFileDeprecated=false', '-C', dir, ...args],
    { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function escribir(repo, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), texto);
}
// el freno de lo que sale sin carril es de los repos del arnés (T-2136): el laboratorio lo es por su remoto, una identidad
// inventada en la variable de identidades, y empuja al repo desnudo local. Con `enElArnes: false`, un producto
const ARNES = 'https://github.com/equipo-de-prueba/arnes-de-prueba';
process.env.TYCON_HARNESS_IDENTITIES = ARNES;
function lab(t, { enElArnes = true } = {}) {
  const casa = casaDePrueba('reemplazos');
  t.after(casa.limpiar);
  const home = fs.realpathSync(casa.home);
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const repos = fs.realpathSync(casa.repos);
  const repo = path.join(repos, 'repo');
  const origen = path.join(repos, 'origen.git');
  fs.mkdirSync(repo);
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', origen]);
  git(repo, 'init', '-q', '-b', 'main');
  escribir(repo, 'app.js', 'module.exports = 1;\n');
  escribir(repo, RIESGO, 'module.exports = "consulta";\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'el primer commit del laboratorio');
  git(repo, 'remote', 'add', 'origin', origen);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'switch', '-q', '-c', RAMA);
  git(repo, 'push', '-q', '-u', 'origin', RAMA);
  if (enElArnes) {
    git(repo, 'remote', 'set-url', 'origin', ARNES);
    git(repo, 'remote', 'set-url', '--push', 'origin', origen);
  }
  return { home, repo };
}
const decide = (L, command) => BRAKE().decidir({ command, cwd: L.repo, sid: SID, home: L.home });
const frena = (d, que) => {
  assert.ok(d && d.texto, `${que}: sale sin carril (${JSON.stringify(d)})`);
  assert.match(d.texto, FRENA, que);
  assert.ok(d.texto.includes('consulta.js'), `${que}: nombra la ruta`);
};
const CMDS = ['git push', `git push -u origin ${RAMA}`, 'gh pr create --fill'];

// T1 Reemplazo_DeLaPunta_NoEscondeElRiesgo @T-1775
// 🔴 Falla con: el freno que arma la lista de archivos que salen con los reemplazos de git: la punta reemplazada por un
// commit con el árbol de antes no lleva la ruta de riesgo alto, y el empuje sale sin carril con el commit de verdad.
test('T1 Reemplazo_DeLaPunta_NoEscondeElRiesgo @T-1775', (t) => {
  const L = lab(t);
  const antes = git(L.repo, 'rev-parse', 'HEAD');
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'add', '-A');
  git(L.repo, 'commit', '-q', '-m', 'cambiar la consulta');
  const punta = git(L.repo, 'rev-parse', 'HEAD');
  // el reemplazo: el mismo cambio de app.js sobre el árbol de antes, con la consulta sin tocar
  const blobApp = git(L.repo, 'rev-parse', `${punta}:app.js`);
  const blobRiesgo = git(L.repo, 'rev-parse', `${antes}:${RIESGO}`);
  const sub = (lineas) => spawnSync('git', ['-C', L.repo, 'mktree'], { input: lineas, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).stdout.trim();
  const produccion = sub(`100644 blob ${blobRiesgo}\tconsulta.js\n`);
  const scripts = sub(`040000 tree ${produccion}\tproduction\n`);
  const arbol = sub(`100644 blob ${blobApp}\tapp.js\n040000 tree ${scripts}\tscripts\n`);
  const falso = git(L.repo, 'commit-tree', arbol, '-p', antes, '-m', 'cambiar la consulta');
  git(L.repo, 'replace', punta, falso);
  // el laboratorio esconde de verdad: con los reemplazos, git ya no ve la consulta entre lo que sale
  assert.doesNotMatch(git(L.repo, 'log', '--name-only', '--format=', `${antes}..HEAD`), /consulta\.js/, 'el reemplazo no esconde nada');
  for (const cmd of CMDS) frena(decide(L, cmd), cmd);
});

// T2 Injerto_NoEscondeUnCommitDelMedio @T-1775
// 🔴 Falla con: el freno que lee los injertos de `.git/info/grafts`: la punta injertada sobre lo ya empujado esconde el
// commit del medio que cambió la ruta de riesgo alto (y la punta que la devolvió), y ese commit sale con el empuje.
test('T2 Injerto_NoEscondeUnCommitDelMedio @T-1775', (t) => {
  const L = lab(t);
  const antes = git(L.repo, 'rev-parse', 'HEAD');
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'commit', '-q', '-am', 'cambiar la consulta');
  escribir(L.repo, RIESGO, 'module.exports = "consulta";\n');
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'volver la consulta y cambiar la app');
  const punta = git(L.repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(L.repo, '.git', 'info', 'grafts'), `${punta} ${antes}\n`);
  assert.doesNotMatch(git(L.repo, 'log', '--name-only', '--format=', `${antes}..HEAD`), /consulta\.js/, 'el injerto no esconde nada');
  for (const cmd of CMDS.slice(0, 2)) frena(decide(L, cmd), cmd);
});

// T3 SinReemplazos_LoDeSiempre @T-1775
// 🔴 Falla con: un ambiente que esconde de más: sin reemplazos ni injertos, el empuje que no lleva la ruta de riesgo alto
// sigue sin frenarse por ella, y el que la lleva sigue frenado.
test('T3 SinReemplazos_LoDeSiempre @T-1775', (t) => {
  const L = lab(t);
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'cambiar la app');
  for (const cmd of CMDS.slice(0, 2)) {
    const d = decide(L, cmd);
    assert.ok(!d || !d.texto || !FRENA.test(d.texto), `${cmd}: ${JSON.stringify(d)}`);
  }
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'commit', '-q', '-am', 'cambiar la consulta');
  for (const cmd of CMDS) frena(decide(L, cmd), cmd);
  // en un producto, lo mismo sale como antes del 14/12: con la ventana de siempre, sin frenar (T-2136)
  const P = lab(t, { enElArnes: false });
  escribir(P.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(P.repo, 'commit', '-q', '-am', 'cambiar la consulta');
  for (const cmd of CMDS.slice(0, 2)) {
    const d = decide(P, cmd);
    assert.ok(d && d.pregunta && !d.texto, `${cmd} en un producto: ${JSON.stringify(d)}`);
  }
});

// T4 ObjetosDeVerdad_ElAmbiente @T-1775
// 🔴 Falla con: un ayudante que no apaga los reemplazos o los injertos, que deja un GIT_REPLACE_REF_BASE de quien lo llama,
// o que cambia el ambiente que recibe.
test('T4 ObjetosDeVerdad_ElAmbiente @T-1775', () => {
  const base = { PATH: '/bin', GIT_REPLACE_REF_BASE: 'refs/otros/', GIT_GRAFT_FILE: '/algun/lado/grafts', GIT_NO_REPLACE_OBJECTS: '0' };
  const copia = { ...base };
  const env = objetosDeVerdad(base, { EXTRA: 'si' });
  assert.deepStrictEqual(base, copia, 'no toca el ambiente que recibe');
  assert.strictEqual(env.GIT_NO_REPLACE_OBJECTS, '1');
  assert.strictEqual(env.GIT_REPLACE_REF_BASE, undefined);
  assert.ok(env.GIT_GRAFT_FILE && env.GIT_GRAFT_FILE !== base.GIT_GRAFT_FILE && !fs.existsSync(env.GIT_GRAFT_FILE), `un archivo de injertos que no existe: ${env.GIT_GRAFT_FILE}`);
  assert.strictEqual(env.PATH, '/bin');
  assert.strictEqual(env.EXTRA, 'si');
  // un extra no vuelve a prender los reemplazos
  assert.strictEqual(objetosDeVerdad(base, { GIT_NO_REPLACE_OBJECTS: '0' }).GIT_NO_REPLACE_OBJECTS, '1');
});

// T5 Freno_TodoGitConObjetosDeVerdad @T-1775
// 🔴 Falla con: un git nuevo del freno de guardar escrito sin el ambiente: la próxima medición vuelve a leer los
// reemplazos. El freno llama a git sólo con la función única, y cada llamada lleva `env: ambienteGit()` en sus opciones.
test('T5 Freno_TodoGitConObjetosDeVerdad @T-1775', () => {
  const s = fs.readFileSync(BRAKE_JS, 'utf8');
  assert.deepStrictEqual(s.match(/\(\s*['"]git['"]\s*,/g) || [], [], 'un git del freno lanzado por fuera de la función única: la prueba no le ve el ambiente');
  // la llamada entera, hasta el paréntesis que la cierra, aunque ocupe varios renglones
  const entera = (desde) => {
    let hondo = 0;
    for (let i = s.indexOf('(', desde); i < s.length; i += 1) {
      if (s[i] === '(') hondo += 1;
      else if (s[i] === ')' && (hondo -= 1) === 0) return s.slice(desde, i + 1);
    }
    return s.slice(desde);
  };
  const llamadasA = (nombres) => [...s.matchAll(new RegExp(`(?<!function )\\b(?:${nombres})\\(`, 'g'))].map((m) => entera(m.index));
  const directas = llamadasA('spawnGit|gitOrThrow|gitOut|runGit');
  // estas dos preguntan dónde vive una referencia: no abren ningún objeto, y un reemplazo no les cambia la respuesta
  const sinObjetos = directas.filter((l) => /\['symbolic-ref', '-q', 'HEAD'\]|'--git-path'/.test(l));
  assert.strictEqual(sinObjetos.length, 2, 'las llamadas que no leen objetos son esas dos, y ninguna más');
  const conObjetos = directas.filter((l) => !sinObjetos.includes(l));
  assert.deepStrictEqual(conObjetos.filter((l) => !/env: ambienteGit\(\)/.test(l)), [], 'llamadas a git del freno de guardar sin el ambiente de los objetos de verdad');
  // `askGit` pone el ambiente por quien la llama: la suya no se cuenta, se cuentan las de quienes la usan
  const cuerpo = s.slice(s.indexOf('function askGit('), s.indexOf('\n}\n', s.indexOf('function askGit(')));
  assert.strictEqual(conObjetos.filter((l) => cuerpo.includes(l)).length, 1, '`askGit` llama a git una vez, con el ambiente');
  // 9 y no 10: la rama principal del remoto la lee save-ok.js `ramaPrincipal`, la lectura común, y el freno la reusa
  // (T-2136). Esa llamada salió del archivo y se cuida abajo
  const llamadas = llamadasA('askGit').length + conObjetos.length - 1;
  assert.ok(llamadas >= 9, `esperaba las llamadas a git del freno, encontré ${llamadas}`);
  // la lectura común de la rama que el freno reusa: cada git suyo lleva los objetos de verdad
  const ok = fs.readFileSync(path.join(SCRIPTS, 'lib', 'save-ok.js'), 'utf8');
  const lectura = ok.slice(ok.indexOf('function ramaPrincipal(repo) {'), ok.indexOf('\n}\n', ok.indexOf('function ramaPrincipal(repo) {')));
  assert.ok(lectura.length > 0 && /objetosDeVerdad\(\)/.test(lectura), 'la lectura común de la rama arma los objetos de verdad');
  const deLaLectura = lectura.match(/\bgit\(repo, \[[^\]]*\][^)]*\)/g) || [];
  assert.ok(deLaLectura.length >= 3, `esperaba las llamadas a git de la lectura común, encontré ${deLaLectura.length}`);
  assert.deepStrictEqual(deLaLectura.filter((l) => !/\], verdad\)$/.test(l)), [], 'una llamada de la lectura común sin los objetos de verdad');
  assert.match(fs.readFileSync(BRAKE_JS, 'utf8'), /require\('\.\/adhoc-base\.js'\)\.ramaPrincipal\(dir\)\.remota/, 'el freno lee la rama con la lectura común');
});
