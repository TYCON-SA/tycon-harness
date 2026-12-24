'use strict';
require('./lib/own-tmp.js');
/**
 * save-brake-git-reading.test.js — el freno de guardar lee bien cada `git` del comando (T-1896, resto de T-1775).
 *
 * El freno decide con lo que lee del comando, sin correrlo. Cuatro lecturas daban otra cosa que lo que git hace:
 * (1) un git que «sólo mira» (log, diff, show, status, fetch) con un `-c`, una variable que corre un programa
 *     (`GIT_EXTERNAL_DIFF`, `GIT_TRACE`…), `--output` o un fetch que mueve una rama contaba como sólo mirar, y el
 *     comando valía como «sólo empuja» (el atajo de la mezcla con main, lo sin seguir del carril);
 * (2) una rama del empuje escrita con una variable se medía como la rama actual, y salían los commits de otra rama;
 * (3) `--git-dir`/`GIT_DIR` con la carpeta de git de un árbol de trabajo o de un repo desnudo no daba un repo, y el
 *     empuje salía sin medir;
 * (4) `--tags` manda las etiquetas, y sus commits quedaban fuera de lo medido;
 * (5) un git que puede empujar y no se lee (`git -C "$X" push`) salía sin preguntar fuera de una ejecución (T-1906).
 *
 * Laboratorio por caso: una HOME de prueba (casaDePrueba) con la carpeta del estado, un repo con su `origin` (un repo
 * desnudo local) y una rama de trabajo empujada. La ruta de riesgo alto es de producción (`scripts/production/…`), como en
 * save-brake-replaced-objects.test.js.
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
const { slashPath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'path-forms.js'));
const BRAKE_JS = path.join(SCRIPTS, 'lib', 'save-brake.js');
const BRAKE = () => require(BRAKE_JS);
const SID = 'ses-lectura-git';
const RAMA = 'wt/la-rama';
const RIESGO = path.join('scripts', 'production', 'consulta.js').split(path.sep).join('/');
const FRENA = /riesgo alto/i;
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-21T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-21T10:00:00Z', GIT_CONFIG_NOSYSTEM: '1' };

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function escribir(repo, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), texto);
}
// el freno de lo que sale sin carril y la pregunta del git que no se lee son de los repos del arnés (T-2136): el
// laboratorio lo es por su remoto, una identidad inventada en la variable de identidades, y empuja al repo desnudo local.
// Con `enElArnes: false`, un producto
const ARNES = 'https://github.com/equipo-de-prueba/arnes-de-prueba';
process.env.TYCON_HARNESS_IDENTITIES = ARNES;
function lab(t, { enElArnes = true } = {}) {
  const casa = casaDePrueba('lectura-git');
  t.after(casa.limpiar);
  const home = fs.realpathSync(casa.home);
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const repos = fs.realpathSync(casa.repos);
  const repo = path.join(repos, 'repo');
  const origen = path.join(repos, 'origen.git');
  fs.mkdirSync(repo);
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', origen], { windowsHide: true });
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
  return { home, repo, repos };
}
// un commit que cambia la ruta de riesgo alto, en la rama `rama` nueva (sin empujar), y vuelta a la rama de trabajo
function ramaConRiesgo(L, rama) {
  git(L.repo, 'switch', '-q', '-c', rama);
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'commit', '-q', '-am', 'cambiar la consulta');
  git(L.repo, 'switch', '-q', RAMA);
}
const decide = (L, command, cwd = L.repo) => BRAKE().decidir({ command, cwd, sid: SID, home: L.home });
const frena = (d, que, motivo = /consulta\.js/) => {
  assert.ok(d && d.texto, `${que}: sale sin medir (${JSON.stringify(d)})`);
  assert.match(d.texto, FRENA, que);
  assert.match(d.texto, motivo, que);
};
const noFrenaPorRiesgo = (d, que) => assert.ok(!d || !d.texto || !FRENA.test(d.texto), `${que}: ${JSON.stringify(d)}`);

// T1 GitQueMiraConOpcionQueCorre_NoEsSoloEmpujar @T-1896
// 🔴 Falla con: el freno que juzga un git por el nombre del subcomando: `git -c core.pager=… log && git push` (o con
// `GIT_EXTERNAL_DIFF`, `--output`, un fetch con refspec de destino) cuenta como «sólo empuja», y el programa que corre
// o la rama que mueve cambia lo que sale después de medirlo.
test('T1 GitQueMiraConOpcionQueCorre_NoEsSoloEmpujar @T-1896', (t) => {
  const L = lab(t);
  const solo = (cmd) => {
    const { cs } = BRAKE().leerComando(cmd, L.repo, 0, [], L.home);
    return BRAKE().esSoloEmpujar(cmd, cs, L.home, L.repo);
  };
  const corren = [
    `git -c core.pager=./x.sh log && git push origin ${RAMA}`,
    `git -c diff.external=./x.sh diff; git push origin ${RAMA}`,
    `git --config-env=core.pager=P show HEAD; git push origin ${RAMA}`,
    `git -c core.fsmonitor=./x.sh status && git push origin ${RAMA}`,
    `GIT_EXTERNAL_DIFF=./x.sh git diff; git push origin ${RAMA}`,
    `GIT_TRACE=/algun/archivo git status && git push origin ${RAMA}`,
    `export GIT_SSH_COMMAND=./x.sh; git fetch origin && git push origin ${RAMA}`,
    `git log --output=x.txt; git push origin ${RAMA}`,
    // la opción acortada, como la acepta git (`--outp`)
    `git diff ${'--output'.slice(0, 6)}=x.txt; git push origin ${RAMA}`,
    `git fetch origin main:${RAMA} && git push origin ${RAMA}`,
    `git fetch --upload-pack=./x.sh origin && git push origin ${RAMA}`,
    `git -c core.sshCommand=./x.sh push origin ${RAMA}`,
    // un git que escribe por una redirección, como cualquier otro programa
    `git show HEAD:app.js > copia.js; git push origin ${RAMA}`,
    `git fetch --refmap=refs/heads/*:refs/heads/* origin main; git push origin ${RAMA}`,
    `git fetch --refmap 'refs/heads/*:refs/heads/*' origin main; git push origin ${RAMA}`,
    `git fetch -- origin main:${RAMA}; git push origin ${RAMA}`,
    `git fetch git@example.invalid:org/repo.git main:${RAMA}; git push origin ${RAMA}`,
  ];
  for (const cmd of corren) assert.strictEqual(solo(cmd), false, cmd);
  const miran = [
    `git push origin ${RAMA}`,
    `git status && git push origin ${RAMA}`,
    `git fetch origin && git push origin ${RAMA}`,
    `git log --oneline -3; git push origin ${RAMA}`,
    `GIT_PAGER=cat git log -1; git push origin ${RAMA}`,
    // las variables que no corren nada ni escriben un archivo, y la dirección de un remoto, que lleva `:`
    `GIT_TERMINAL_PROMPT=0 git push origin ${RAMA}`,
    `GIT_TRACE=1 git push origin ${RAMA}`,
    `git fetch git@example.invalid:org/repo.git main && git push origin ${RAMA}`,
  ];
  for (const cmd of miran) assert.strictEqual(solo(cmd), true, cmd);
});

// T2 RamaConVariable_NoSeMideComoLaActual @T-1896
// 🔴 Falla con: el freno que mide como HEAD una rama escrita con una variable: la rama actual está limpia, la de la
// variable cambia la ruta de riesgo alto, y el empuje sale sin carril.
test('T2 RamaConVariable_NoSeMideComoLaActual @T-1896', (t) => {
  const L = lab(t);
  ramaConRiesgo(L, 'wt/otra');
  for (const cmd of ['git push origin "$B"', `git push origin "$B":${RAMA}`, 'git push origin `cat rama.txt`:wt/otra']) {
    frena(decide(L, cmd), cmd, /escrita con una variable/);
  }
  // la rama actual dicha por otro comando sigue siendo la actual, y la variable sólo en el destino no cambia lo que sale
  for (const cmd of ['git push origin "$(git branch --show-current)"', `git push origin HEAD:"$B"`]) noFrenaPorRiesgo(decide(L, cmd), cmd);
});

// T3 CarpetaDeGit_DeUnArbolODesnuda_SeMide @T-1896
// 🔴 Falla con: el freno que no ve un repo en la carpeta de git de un árbol de trabajo (`.git/worktrees/<x>`) ni en la
// de un repo desnudo: «una carpeta que no es un repo no manda nada», y el empuje con `--git-dir`/`GIT_DIR` sale sin medir.
test('T3 CarpetaDeGit_DeUnArbolODesnuda_SeMide @T-1896', (t) => {
  const L = lab(t);
  const arbol = path.join(L.repos, 'arbol');
  git(L.repo, 'worktree', 'add', '-q', '-b', 'wt/arbol', arbol);
  escribir(arbol, RIESGO, 'module.exports = "consulta del arbol";\n');
  git(arbol, 'commit', '-q', '-am', 'cambiar la consulta en el árbol');
  const admin = path.join(L.repo, '.git', 'worktrees', 'arbol');
  assert.ok(fs.existsSync(path.join(admin, 'gitdir')), 'el laboratorio no armó la carpeta de git del árbol');
  // en el texto del comando, con barras normales: la `\` de Windows sin comillas, bash se la come
  const adminCmd = slashPath(admin);
  for (const cmd of [`git --git-dir=${adminCmd} push origin HEAD:wt/arbol`, `git --git-dir ${adminCmd} push origin wt/arbol`,
    `GIT_DIR=${adminCmd} git push origin HEAD:wt/arbol`, `export GIT_DIR=${adminCmd}; git push origin HEAD:wt/arbol`]) {
    frena(decide(L, cmd), cmd);
  }
  // un repo desnudo con la rama: es un repo, y no sale sin medir (sin árbol, las reglas de riesgo pueden no poder
  // medirlo: entonces tampoco sale)
  const desnudo = path.join(L.repos, 'copia.git');
  git(L.repos, 'clone', '-q', '--bare', arbol, desnudo);
  frena(decide(L, `git --git-dir=${slashPath(desnudo)} push origin wt/arbol`), 'repo desnudo', /./);
  // el árbol con un cambio que no es de riesgo alto: se mide y no frena por riesgo
  git(arbol, 'reset', '-q', '--hard', 'HEAD~1');
  escribir(arbol, 'app.js', 'module.exports = 3;\n');
  git(arbol, 'commit', '-q', '-am', 'cambiar la app en el árbol');
  noFrenaPorRiesgo(decide(L, `git --git-dir=${adminCmd} push origin HEAD:wt/arbol`), 'árbol sin riesgo');
});

// T4 Etiquetas_MandanSusCommits @T-1896
// 🔴 Falla con: el freno que lee `--tags` como una opción más: mide la rama actual (limpia) y la etiqueta, que apunta a
// un commit que cambia la ruta de riesgo alto, sale sin carril.
test('T4 Etiquetas_MandanSusCommits @T-1896', (t) => {
  const L = lab(t);
  ramaConRiesgo(L, 'wt/etiquetada');
  git(L.repo, 'tag', 'v-consulta', 'wt/etiquetada');
  git(L.repo, 'branch', '-q', '-D', 'wt/etiquetada');
  noFrenaPorRiesgo(decide(L, `git push origin ${RAMA}`), 'sin etiquetas');
  for (const cmd of ['git push origin --tags', `git push origin ${RAMA} --tags`, 'git push --tag origin']) frena(decide(L, cmd), cmd);
  // las etiquetas se miden solas: una rama local sin empujar que cambia la ruta de riesgo alto no sale con `--tags`
  git(L.repo, 'tag', '-d', 'v-consulta');
  ramaConRiesgo(L, 'wt/sin-empujar');
  git(L.repo, 'tag', 'v-limpia', RAMA);
  noFrenaPorRiesgo(decide(L, 'git push origin --tags'), 'etiqueta limpia con una rama local de riesgo');
  // la lectura: sin ramas escritas, sólo las etiquetas; con una rama, las dos
  const cs = (cmd) => BRAKE().leerComando(cmd, L.repo, 0, [], L.home).cs.filter((c) => c.tipo === 'push');
  assert.strictEqual(cs('git push origin --tags').length, 1);
  assert.strictEqual(cs(`git push origin ${RAMA} --tags`).length, 2);
  assert.strictEqual(BRAKE().destinoDelEmpuje(cs('git push origin --tags')[0]).compartida, true, 'las etiquetas no son la rama de trabajo');
});

// T5 CarrilSobreCupo_RamaConVariable_NoGuarda @T-1896
// 🔴 Falla con: el freno de la rama del carril sobre el tope que toma `$B` como el nombre de una rama: no es la
// principal, y el empuje a la rama que diga la variable (main incluida) sale.
test('T5 CarrilSobreCupo_RamaConVariable_NoGuarda @T-1896', (t) => {
  const L = lab(t);
  const estado = path.join(L.home, '.claude', '.tycon-pipeline');
  const ahora = new Date().toISOString();
  fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
  const a = { reason: 'el combo muestra el nombre completo', maxFiles: 8, files: [], declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora,
    allowedFiles: ['app.js'], sobreCupo: true };
  fs.writeFileSync(path.join(estado, 'adhoc', `${SID}.json`), JSON.stringify(a));
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: SID, ts: ahora })}\n`);
  // el tope y la lista, medidos en blanco: sólo decide la rama
  const base = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const medida = base.medirLoPropio(a, { repos: [L.repo] });
  for (const [nombre, fn] of [['medirLoPropio', () => medida], ['cuentaDelCarril', () => ({ archivos: [], avisos: [], fallas: [] })]]) {
    const orig = base[nombre];
    base[nombre] = fn;
    t.after(() => { base[nombre] = orig; });
  }
  const d = decide(L, 'git push origin HEAD:"$B"');
  assert.match((d || {}).texto || '', /escrita con una variable/, JSON.stringify(d));
  const escrita = decide(L, `git push origin HEAD:${RAMA}`);
  assert.doesNotMatch((escrita || {}).texto || '', /escrita con una variable/, JSON.stringify(escrita));
});

// T6 EmpujeQueNoSeLee_FueraDeUnaEjecucion_Pregunta @T-1906
// 🔴 Falla con: el freno que fuera de una ejecución y sin carril mira sólo los empujes que leyó: `git -C "$X" push` (la
// carpeta en una variable) no se mide ni pregunta, y sale sin el sí de la persona, mientras uno legible pregunta.
test('T6 EmpujeQueNoSeLee_FueraDeUnaEjecucion_Pregunta @T-1906', (t) => {
  const L = lab(t);
  for (const cmd of [`git -C "$X" push origin ${RAMA}`, 'S=push; git $S origin HEAD', `cd "$X" && git push origin ${RAMA}`,
    "find . -name .git -execdir git push \\;", 'watch -n 60 git push', "watch -n5 'git push'", "trap 'git push' EXIT",
    "find . -maxdepth 0 -exec sh -c 'git push' \\;"]) {
    const d = decide(L, cmd);
    assert.ok(d && (d.pregunta || d.texto), `${cmd}: sale sin preguntar (${JSON.stringify(d)})`);
  }
  // lo que no empuja sigue igual: un commit que no se lee (fuera de una ejecución, sin pregunta), un empuje de prueba,
  // una función que envuelve a git llamada para un commit, y un programa que sólo nombra `git push` en un texto (el
  // detalle de una ficha)
  for (const cmd of ['git -C "$X" commit -m "un cambio"', 'cd "$X" && git push --dry-run', 'git -C "$X" push -n origin HEAD',
    'g(){ git "$@"; }; g commit -m x', 'node -e "console.log(\'git push\')"',
    'node pending.js create --title "el freno deja pasar git push" --detail "git -C $X push"']) {
    const d = decide(L, cmd);
    assert.ok(!d || (!d.pregunta && !d.texto), `${cmd}: ${JSON.stringify(d)}`);
  }
  // en un producto, el git que no se lee no pregunta, como antes del 14/12 (T-2136)
  const P = lab(t, { enElArnes: false });
  for (const cmd of [`git -C "$X" push origin ${RAMA}`, 'watch -n 60 git push']) {
    const d = decide(P, cmd);
    assert.ok(!d || (!d.pregunta && !d.texto), `${cmd} en un producto: ${JSON.stringify(d)}`);
  }
});
